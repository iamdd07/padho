#!/usr/bin/env node
// Automated D1 backup for Padho.
//
//   node scripts/backup.mjs                 # export remote padho-db → backups/padho-remote-<ts>.sql.gz (+ .sha256)
//   node scripts/backup.mjs --local         # export the local dev database instead
//   node scripts/backup.mjs --out file.sql  # custom output path (plain .sql or .sql.gz)
//   node scripts/backup.mjs --verify f.sql.gz   # verify checksum + gzip integrity of an existing backup
//   node scripts/backup.mjs --no-prune      # keep every old backup
//
// BACKUP_KEEP (default 14) controls how many backups are retained. Old files are pruned ONLY after
// a new backup has been written and verified, so a failed export never deletes your history.
//
// Restore (into an empty / replacement D1 database):
//   gzip -dc backups/padho-remote-<ts>.sql.gz > restore.sql
//   npx wrangler d1 execute padho-db --remote --file=restore.sql
//
// Schedule it: Windows Task Scheduler / cron, or a GitHub Actions workflow with
// CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID secrets set.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WRANGLER_BIN = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const DB_NAME = process.env.PADHO_DB_NAME || "padho-db";
const BACKUPS_DIR = process.env.PADHO_BACKUPS_DIR || path.join(ROOT, "backups");
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 14));

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

function fail(message) {
  console.error(`\n[backup] FAILED: ${message}`);
  process.exit(1);
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function verifyBackup(file) {
  if (!fs.existsSync(file)) fail(`file not found: ${file}`);
  const raw = fs.readFileSync(file);
  const sumFile = `${file}.sha256`;
  let checksumOk = true;
  if (fs.existsSync(sumFile)) {
    const expected = fs.readFileSync(sumFile, "utf8").trim().split(/\s+/)[0];
    checksumOk = expected === sha256(raw);
  }
  const isGzip = file.endsWith(".gz");
  let sql = raw;
  if (isGzip) {
    try {
      sql = zlib.gunzipSync(raw);
    } catch (err) {
      fail(`gzip stream is corrupt: ${err.message}`);
    }
  }
  const text = sql.toString("utf8");
  const tables = (text.match(/CREATE TABLE/gi) || []).length;
  const inserts = (text.match(/INSERT INTO/gi) || []).length;
  return { file, bytes: raw.length, sqlBytes: sql.length, tables, inserts, checksumOk };
}

function runExport(remote, outFile) {
  if (!fs.existsSync(WRANGLER_BIN)) fail("wrangler is not installed — run `npm install` first.");
  const args = [WRANGLER_BIN, "d1", "export", DB_NAME, remote ? "--remote" : "--local", "--skip-confirmation", "--output", outFile];
  console.log(`[backup] exporting ${DB_NAME} (${remote ? "remote" : "local"}) …`);
  const res = spawnSync(process.execPath, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
  });
  if (res.error) fail(`could not start wrangler: ${res.error.message}`);
  if (res.status !== 0) fail(`wrangler d1 export exited with code ${res.status}`);
}

function prune(dir, keep) {
  let entries = [];
  try {
    entries = fs
      .readdirSync(dir)
      .filter((name) => /^padho-(remote|local)-\d{4}-\d{2}-\d{2}T[\d-]+Z\.sql\.gz$/.test(name))
      .map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return { removed: [] };
  }
  const removed = [];
  for (const entry of entries.slice(keep)) {
    for (const suffix of ["", ".sha256"]) {
      const p = path.join(dir, entry.name + suffix);
      try {
        fs.unlinkSync(p);
      } catch {
        /* already gone */
      }
    }
    removed.push(entry.name);
  }
  return { removed };
}

function main() {
  if (has("--help") || has("-h")) {
    console.log("Usage: node scripts/backup.mjs [--local] [--out <file>] [--no-prune] [--verify <file>]");
    return;
  }

  const verifyTarget = valueOf("--verify");
  if (verifyTarget) {
    const info = verifyBackup(verifyTarget);
    console.log(`[backup] ${info.checksumOk ? "OK" : "CHECKSUM MISMATCH"} ${info.file}`);
    console.log(`[backup] ${info.sqlBytes} bytes of SQL, ${info.tables} table(s), ${info.inserts} insert statement(s)`);
    if (!info.checksumOk) process.exit(1);
    return;
  }

  const local = has("--local");
  const noPrune = has("--no-prune");
  const scope = local ? "local" : "remote";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });

  const customOut = valueOf("--out");
  const finalFile = customOut ? path.resolve(customOut) : path.join(BACKUPS_DIR, `padho-${scope}-${stamp}.sql.gz`);
  fs.mkdirSync(path.dirname(finalFile), { recursive: true });
  const tmpFile = path.join(path.dirname(finalFile), `.padho-export-${process.pid}-${Date.now()}.sql`);

  try {
    runExport(!local, tmpFile);
    if (!fs.existsSync(tmpFile) || fs.statSync(tmpFile).size === 0) fail("wrangler produced an empty export file.");
    const sqlBuf = fs.readFileSync(tmpFile);
    const text = sqlBuf.toString("utf8");
    if (!/CREATE TABLE/i.test(text)) fail("export does not contain any schema — refusing to store it as a backup.");

    let payload = sqlBuf;
    if (finalFile.endsWith(".gz")) payload = zlib.gzipSync(sqlBuf, { level: 9 });
    fs.writeFileSync(finalFile, payload);
    const digest = sha256(payload);
    fs.writeFileSync(`${finalFile}.sha256`, `${digest}  ${path.basename(finalFile)}\n`);

    const check = verifyBackup(finalFile);
    if (!check.checksumOk || check.tables === 0) fail("written backup failed verification.");

    console.log(`[backup] wrote ${path.relative(ROOT, finalFile)} (${(finalFile.endsWith(".gz") ? payload.length : sqlBuf.length)} bytes compressed, ${sqlBuf.length} bytes SQL)`);
    console.log(`[backup] tables=${check.tables} inserts=${check.inserts} sha256=${digest.slice(0, 16)}…`);

    if (!noPrune) {
      const { removed } = prune(path.dirname(finalFile), KEEP);
      if (removed.length) console.log(`[backup] pruned ${removed.length} old backup(s) (keeping newest ${KEEP})`);
    }
    console.log("[backup] done.");
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* nothing to clean */
    }
  }
}

try {
  main();
} catch (err) {
  fail(err && err.message ? err.message : String(err));
}
