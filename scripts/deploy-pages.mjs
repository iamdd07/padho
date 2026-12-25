#!/usr/bin/env node
// Zero-downtime Pages deploy with smoke test + automatic rollback for Padho.
//
//   node scripts/deploy-pages.mjs                 # deploy public/ → padhoapp, smoke test, roll back on failure
//   node scripts/deploy-pages.mjs --skip-deploy   # only run the smoke test against production
//   node scripts/deploy-pages.mjs --no-rollback   # never call the rollback API (still exits non-zero on failure)
//
// Flow:
//   1. Read the latest healthy production deployment id (Cloudflare Pages API).
//   2. `wrangler pages deploy public --project-name padhoapp --branch main`.
//   3. Smoke test https://padhoapp.pages.dev/api/health, /api/config and / (retried while the edge propagates).
//   4. If the smoke test fails, call the Pages rollback API to restore the previous deployment.
//
// Auth: CLOUDFLARE_API_TOKEN (needs "Cloudflare Pages: Edit") or the OAuth token stored by `wrangler login`.
// Account id: CLOUDFLARE_ACCOUNT_ID or the account_id field in wrangler.jsonc.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WRANGLER_BIN = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const API_BASE = "https://api.cloudflare.com/client/v4";

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

const PROJECT = valueOf("--project") || process.env.PADHO_PAGES_PROJECT || "padhoapp";
const BRANCH = valueOf("--branch") || process.env.PADHO_PAGES_BRANCH || "main";
const BASE_URL = (valueOf("--url") || process.env.PADHO_URL || "https://padhoapp.pages.dev").replace(/\/+$/, "");
const SKIP_DEPLOY = has("--skip-deploy");
const NO_ROLLBACK = has("--no-rollback");
const SMOKE_ATTEMPTS = Math.max(1, Number(process.env.SMOKE_ATTEMPTS || 12));
const SMOKE_DELAY_MS = Math.max(0, Number(process.env.SMOKE_DELAY_MS || 2500));

// --- tiny JSONC reader (wrangler.jsonc allows comments + trailing commas) ----
function stripJsonc(text) {
  let out = "";
  let inStr = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (c === "\n") {
        inLine = false;
        out += c;
      }
      continue;
    }
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i++;
      } else if (c === '"') {
        inStr = false;
      }
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === "/" && next === "/") {
      inLine = true;
      i++;
    } else if (c === "/" && next === "*") {
      inBlock = true;
      i++;
    } else {
      out += c;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function readWranglerConfig() {
  try {
    return JSON.parse(stripJsonc(fs.readFileSync(path.join(ROOT, "wrangler.jsonc"), "utf8")));
  } catch {
    return {};
  }
}

function resolveAccountId() {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID;
  const cfg = readWranglerConfig();
  return cfg.account_id || cfg.accountId || "";
}

function resolveApiToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return { token: process.env.CLOUDFLARE_API_TOKEN, source: "CLOUDFLARE_API_TOKEN" };
  const home = os.homedir();
  const candidates = [
    process.env.WRANGLER_OAUTH_CONFIG,
    process.env.XDG_CONFIG_HOME && path.join(process.env.XDG_CONFIG_HOME, ".wrangler", "config", "default.toml"),
    path.join(home, ".config", ".wrangler", "config", "default.toml"),
    process.env.APPDATA && path.join(process.env.APPDATA, "xdg.config", ".wrangler", "config", "default.toml"),
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const m = /oauth_token\s*=\s*"([^"]+)"/.exec(fs.readFileSync(file, "utf8"));
      if (m) return { token: m[1], source: `wrangler oauth (${file})` };
    } catch {
      /* try the next candidate */
    }
  }
  return { token: "", source: "none" };
}

async function cf(method, apiPath, token, body) {
  const res = await fetch(`${API_BASE}${apiPath}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "padho-deploy",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || (data && data.success === false)) {
    const msg = data && data.errors && data.errors.length ? data.errors.map((e) => `${e.code}: ${e.message}`).join("; ") : `HTTP ${res.status}`;
    const err = new Error(`Cloudflare API ${method} ${apiPath} failed (${msg})`);
    err.status = res.status;
    throw err;
  }
  return data ? data.result : null;
}

async function listProductionDeployments(accountId, token) {
  const result = await cf("GET", `/accounts/${accountId}/pages/projects/${PROJECT}/deployments?env=production&per_page=10`, token);
  return (Array.isArray(result) ? result : []).filter((d) => d && d.environment === "production");
}

// --- smoke test --------------------------------------------------------------
async function fetchWithTimeout(url, timeoutMs = 8000) {
  return fetch(url, { headers: { "cache-control": "no-cache", "user-agent": "padho-smoke" }, signal: AbortSignal.timeout(timeoutMs) });
}

async function smokeOnce() {
  const problems = [];
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/health`);
    const body = await res.json().catch(() => null);
    if (res.status !== 200 || !body || body.ok !== true || body.db !== true) {
      problems.push(`/api/health → ${res.status} ${JSON.stringify(body)}`);
    }
  } catch (err) {
    problems.push(`/api/health unreachable: ${err.message}`);
  }
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/config`);
    const body = await res.json().catch(() => null);
    if (res.status !== 200 || !body || !Array.isArray(body.categories)) problems.push(`/api/config → ${res.status}`);
  } catch (err) {
    problems.push(`/api/config unreachable: ${err.message}`);
  }
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/`);
    const html = await res.text();
    if (res.status !== 200 || !html.includes("Padho")) problems.push(`/ → ${res.status}`);
  } catch (err) {
    problems.push(`/ unreachable: ${err.message}`);
  }
  return problems;
}

async function runSmoke(label, attempts = SMOKE_ATTEMPTS, delayMs = SMOKE_DELAY_MS) {
  let problems = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    problems = await smokeOnce();
    if (problems.length === 0) {
      console.log(`[deploy] smoke test passed (${label}, attempt ${attempt}/${attempts})`);
      return true;
    }
    if (attempt < attempts && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  }
  console.error(`[deploy] smoke test FAILED (${label}):`);
  for (const p of problems) console.error(`  - ${p}`);
  return false;
}

// --- main -------------------------------------------------------------------
async function main() {
  if (has("--help") || has("-h")) {
    console.log("Usage: node scripts/deploy-pages.mjs [--skip-deploy] [--no-rollback] [--branch <branch>] [--project <name>] [--url <baseUrl>]");
    return;
  }

  if (SKIP_DEPLOY) {
    const ok = await runSmoke("current production", 3, 1000);
    process.exit(ok ? 0 : 1);
  }

  const accountId = resolveAccountId();
  const { token, source } = resolveApiToken();
  const canRollback = Boolean(accountId && token && !NO_ROLLBACK);
  if (!accountId) console.warn("[deploy] no account id (CLOUDFLARE_ACCOUNT_ID / wrangler.jsonc) — automatic rollback disabled.");
  if (!token) console.warn("[deploy] no Cloudflare API token found (CLOUDFLARE_API_TOKEN / wrangler login) — automatic rollback disabled.");

  let previousId = null;
  if (canRollback) {
    try {
      const deployments = await listProductionDeployments(accountId, token);
      previousId = deployments.length ? deployments[0].id : null;
      console.log(`[deploy] auth: ${source}; previous production deployment: ${previousId || "(none)"}`);
    } catch (err) {
      console.warn(`[deploy] could not list existing deployments (${err.message}) — automatic rollback disabled.`);
    }
  }

  if (!fs.existsSync(WRANGLER_BIN)) {
    console.error("[deploy] wrangler is not installed — run `npm install` first.");
    process.exit(1);
  }
  const deployArgs = [WRANGLER_BIN, "pages", "deploy", "public", "--project-name", PROJECT, "--branch", BRANCH, "--commit-dirty=true"];
  console.log(`[deploy] wrangler pages deploy public → ${PROJECT} (${BRANCH}) …`);
  const res = spawnSync(process.execPath, deployArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
  if (res.error) {
    console.error(`[deploy] could not start wrangler: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[deploy] deploy command failed (exit ${res.status}). The previous deployment was never replaced.`);
    process.exit(1);
  }

  const healthy = await runSmoke("new deployment");
  if (healthy) {
    console.log(`[deploy] live: ${BASE_URL} — deployment healthy ✅`);
    return;
  }

  // --- automated rollback ---
  if (!canRollback || !previousId) {
    console.error("[deploy] smoke test failed and automatic rollback is unavailable. Roll back manually from the Cloudflare Pages dashboard.");
    process.exit(1);
  }
  console.error(`[deploy] rolling back to previous deployment ${previousId} …`);
  try {
    await cf("POST", `/accounts/${accountId}/pages/projects/${PROJECT}/deployments/${previousId}/rollback`, token, {});
  } catch (err) {
    console.error(`[deploy] ROLLBACK FAILED: ${err.message}`);
    console.error("[deploy] Roll back manually: Cloudflare Dashboard → Workers & Pages → padhoapp → Deployments → choose the previous deployment → Rollback.");
    process.exit(1);
  }
  const recovered = await runSmoke("rolled-back deployment", 8, 2500);
  console.error(
    recovered
      ? `[deploy] rolled back to ${previousId}; production is healthy again. The new release was NOT kept.`
      : `[deploy] rollback API accepted ${previousId}, but production still fails the smoke test — investigate immediately.`,
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(`[deploy] unexpected error: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
