// Padho — study timer, planner, trackers, live groups, avatars & ads
// Cloudflare Worker + D1 + static assets
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { parseAdUnitCode, normalizeAdScriptUrl } from "./ad-unit.js";

const PBKDF2_ITERATIONS = 100000; // legacy hashes only — upgraded to Argon2id on next login
// Argon2id parameters tuned for the Cloudflare Workers CPU budget (~5–8 ms per verify).
// Higher settings (e.g. OWASP's 19 MiB / t=2) exceed the Worker's per-request CPU time
// and trigger 503s on the edge, breaking login; 2 MiB / t=1 keeps Argon2id reliable.
const ARGON2_PARAMS = { m: 2048, t: 1, p: 1, dkLen: 32 };
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ACTIVE_FRESH_MS = 90 * 1000; // a running timer is "live" if heartbeat is within 90s
const ACTIVE_STALE_MS = 6 * 60 * 60 * 1000; // abandon a running timer after 6h without heartbeat
const MAX_SESSION_MS = 24 * 60 * 60 * 1000;
const NUDGE_COOLDOWN_MS = 3 * 60 * 60 * 1000;
const MIN_MANUAL_MS = 60 * 1000;
const DAY_RESET_HOUR = 5;
const COOKIE_NAME = "padho_session";
const OAUTH_STATE_COOKIE = "padho_oauth_state";
const AD_SESSION_TTL_MS = 30 * 60 * 1000;
const AD_REWARD_COINS = 1;

// Reliability / scale knobs
const MAX_JSON_BYTES = 64 * 1024;
const GOOGLE_FETCH_TIMEOUT_MS = 8000;
const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_OPEN_MS = 30 * 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_MIN_INTERVAL_MS = 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_DEFAULTS = { auth: 60, loginUser: 20, ads: 40, write: 240, chat: 10 }; // per minute (per IP for auth, per user otherwise)
const METRIC_BUCKETS = [10, 25, 50, 100, 200, 400, 800, 1500, 3000, 8000, 30000, 60000];
const METRIC_RETENTION_MS = 24 * 60 * 60 * 1000;
const CONFIG_MEMO_TTL_MS = 60 * 1000;
const CONFIG_CACHE_HEADERS = {
  "cache-control": "public, max-age=30, s-maxage=300",
  "cdn-cache-control": "public, s-maxage=300",
};
const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const GROUP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const TRACKER_PERIODS = new Set(["day", "week", "total"]);

const CATEGORIES = [
  { id: "general", label: "General" },
  { id: "jee-neet", label: "JEE / NEET" },
  { id: "upsc", label: "UPSC / State PSC" },
  { id: "boards", label: "Board Exams" },
  { id: "college", label: "College" },
  { id: "coding", label: "Coding / Tech" },
  { id: "language", label: "Language" },
  { id: "other", label: "Other" },
];
const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));

// Usernames blocked from signup (inappropriate / 18+ words). Additional entries can be
// managed via the admin blocklist API (table `blocked_usernames`, see migrations/0004).
const DEFAULT_BLOCKED_USERNAMES = ["adult", "porn", "xxx", "nsfw", "erotic", "onlyfans", "hentai"];

async function isBlockedUsername(env, username) {
  const name = username.toLowerCase();
  try {
    const row = await env.DB.prepare("SELECT 1 AS hit FROM blocked_usernames WHERE name = ?").bind(name).first();
    if (row) return true;
  } catch {
    /* table not created yet (migration pending) */
  }
  return DEFAULT_BLOCKED_USERNAMES.includes(name);
}

const SUBJECT_COLORS = [
  "#3B82F6",
  "#6366F1",
  "#0EA5E9",
  "#8B5CF6",
  "#14B8A6",
  "#22D3EE",
  "#F59E0B",
  "#EC4899",
];

// Avatar catalogue. `price` comes from the rarity: 1 coin = 1 rewarded ad watched.
const RARITIES = [
  { id: "common", label: "Common", price: 50, color: "#9fb4e8" },
  { id: "rare", label: "Rare", price: 75, color: "#38bdf8" },
  { id: "epic", label: "Epic", price: 100, color: "#a78bfa" },
  { id: "legendary", label: "Legendary", price: 500, color: "#fbbf24" },
];
const RARITY_BY_ID = new Map(RARITIES.map((r) => [r.id, r]));

const AVATARS = [
  { id: "fox", name: "Night Fox", emoji: "🦊", rarity: "common", bg: "linear-gradient(135deg,#1e3a8a,#3b82f6)" },
  { id: "panda", name: "Calm Panda", emoji: "🐼", rarity: "common", bg: "linear-gradient(135deg,#334155,#64748b)" },
  { id: "frog", name: "Focus Frog", emoji: "🐸", rarity: "common", bg: "linear-gradient(135deg,#14532d,#22c55e)" },
  { id: "cat", name: "Study Cat", emoji: "🐱", rarity: "common", bg: "linear-gradient(135deg,#7c2d12,#f59e0b)" },
  { id: "owl", name: "Night Owl", emoji: "🦉", rarity: "rare", bg: "linear-gradient(135deg,#1e3a8a,#38bdf8)" },
  { id: "wolf", name: "Lone Wolf", emoji: "🐺", rarity: "rare", bg: "linear-gradient(135deg,#0f172a,#3b82f6)" },
  { id: "alien", name: "Star Alien", emoji: "👾", rarity: "rare", bg: "linear-gradient(135deg,#4c1d95,#06b6d4)" },
  { id: "octopus", name: "Deep Octo", emoji: "🐙", rarity: "rare", bg: "linear-gradient(135deg,#831843,#2563eb)" },
  { id: "robot", name: "Study Bot", emoji: "🤖", rarity: "epic", bg: "linear-gradient(135deg,#1e40af,#7c3aed)" },
  { id: "ninja", name: "Shadow Ninja", emoji: "🥷", rarity: "epic", bg: "linear-gradient(135deg,#0f172a,#4338ca)" },
  { id: "wizard", name: "Focus Wizard", emoji: "🧙", rarity: "epic", bg: "linear-gradient(135deg,#4c1d95,#8b5cf6)" },
  { id: "tiger", name: "Exam Tiger", emoji: "🐯", rarity: "epic", bg: "linear-gradient(135deg,#9a3412,#f59e0b)" },
  { id: "dragon", name: "Midnight Dragon", emoji: "🐉", rarity: "legendary", bg: "linear-gradient(135deg,#0206de,#22d3ee)" },
  { id: "unicorn", name: "Dream Unicorn", emoji: "🦄", rarity: "legendary", bg: "linear-gradient(135deg,#7e22ce,#f472b6)" },
  { id: "crown", name: "Crowned Scholar", emoji: "👑", rarity: "legendary", bg: "linear-gradient(135deg,#78350f,#fbbf24)" },
  { id: "rocket", name: "Rocket Ranger", emoji: "🚀", rarity: "legendary", bg: "linear-gradient(135deg,#0c4a6e,#2563eb)" },
];
const AVATAR_BY_ID = new Map(AVATARS.map((a) => [a.id, a]));

const USER_SELECT =
  "SELECT u.id, u.username, u.display_name, u.password_hash, u.salt, u.category, u.nudges_enabled, u.coins, u.avatar, u.email, u.google_sub, u.role FROM users u";

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
};

function errorString(err) {
  if (!err) return "unknown";
  return String(err && err.stack ? err.stack : err.message ? err.message : err);
}

// Structured JSON logs — one line per event, ready for Cloudflare Workers Logs / Logpush.
function logEvent(level, msg, fields = {}) {
  try {
    console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }));
  } catch {
    /* logging must never throw */
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function bad(message, status = 400) {
  return json({ error: message }, status);
}

function forbidden(message = "You don't have permission to do that.") {
  return json({ error: message, code: "FORBIDDEN" }, 403);
}

function clampInt(value, min, max, fallback) {
  const n = toInt(value);
  if (n === null) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Never allow raw "%" / "_" in a LIKE search term to act as wildcards.
function likeContains(q) {
  return `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function bytesToHex(buf) {
  const bytes = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Legacy PBKDF2-SHA256 (kept only to verify old hashes, then re-hash with Argon2id).
async function hashPasswordLegacy(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: hexToBytes(saltHex), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return bytesToHex(bits);
}

// Argon2id (RFC 9106) with a per-user random 16-byte salt.
// Stored as: $argon2id$v=19$m=2048,t=1,p=1$<saltHex>$<hashHex>
async function hashPassword(password, saltBytes = null) {
  const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
  const hash = await argon2idAsync(encoder.encode(password), salt, ARGON2_PARAMS);
  return {
    hash: `$argon2id$v=19$m=${ARGON2_PARAMS.m},t=${ARGON2_PARAMS.t},p=${ARGON2_PARAMS.p}$${bytesToHex(salt)}$${bytesToHex(hash)}`,
    salt: bytesToHex(salt),
  };
}

async function verifyPassword(password, storedHash, saltHex) {
  if (typeof storedHash === "string" && storedHash.startsWith("$argon2id$")) {
    try {
      const parts = storedHash.split("$"); // ["", "argon2id", "v=19", "m=..,t=..,p=..", saltHex, hashHex]
      if (parts.length !== 6) return { ok: false, needsRehash: false };
      const params = {};
      for (const kv of parts[3].split(",")) {
        const [k, v] = kv.split("=");
        params[k] = Number(v);
      }
      if (!Number.isFinite(params.m) || !Number.isFinite(params.t) || !Number.isFinite(params.p)) {
        return { ok: false, needsRehash: false };
      }
      const salt = hexToBytes(parts[4]);
      const expected = parts[5];
      const got = bytesToHex(
        await argon2idAsync(encoder.encode(password), salt, {
          m: params.m,
          t: params.t,
          p: params.p,
          dkLen: expected.length / 2,
        }),
      );
      return { ok: safeEqualHex(got, expected), needsRehash: false };
    } catch {
      return { ok: false, needsRehash: false };
    }
  }
  // Legacy PBKDF2 hash (or unusable random hash for OAuth-only accounts).
  const legacy = await hashPasswordLegacy(password, saltHex || "");
  const ok = safeEqualHex(legacy, storedHash);
  return { ok, needsRehash: ok };
}

function parseCookies(request) {
  const out = {};
  const header = request.headers.get("cookie");
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    let value = part.slice(i + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep raw */
    }
    out[key] = value;
  }
  return out;
}

function isHttps(request) {
  return new URL(request.url).protocol === "https:";
}

// On HTTPS use the `__Host-` cookie prefix (browser-enforced: Secure, Path=/, no Domain) + Secure flag.
// Plain-HTTP local dev keeps the unprefixed name so cookies still work on http://127.0.0.1.
function cookieName(request, base) {
  return isHttps(request) ? `__Host-${base}` : base;
}
function readSessionToken(request) {
  const c = parseCookies(request);
  return c[cookieName(request, COOKIE_NAME)] || c[COOKIE_NAME] || "";
}
function readOauthState(request) {
  const c = parseCookies(request);
  return c[cookieName(request, OAUTH_STATE_COOKIE)] || c[OAUTH_STATE_COOKIE] || "";
}

function sessionCookie(token, request, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)) {
  const secure = isHttps(request) ? " Secure;" : "";
  const name = cookieName(request, COOKIE_NAME);
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax;${secure} Max-Age=${maxAgeSec}; Priority=High`;
}

function oauthStateCookie(value, request, maxAgeSec = 600) {
  const secure = isHttps(request) ? " Secure;" : "";
  const name = cookieName(request, OAUTH_STATE_COOKIE);
  return `${name}=${value}; Path=/api/auth/google; HttpOnly; SameSite=Lax;${secure} Max-Age=${maxAgeSec}; Priority=High`;
}

function redirectResponse(location, cookies = []) {
  const headers = new Headers({ location, "cache-control": "no-store", ...SECURITY_HEADERS });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 302, headers });
}

async function readJson(request) {
  try {
    const len = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(len) && len > MAX_JSON_BYTES) return null;
    const text = await request.text();
    if (text.length > MAX_JSON_BYTES) return null;
    if (!text) return {};
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Hardening helpers: cache, tracing, rate limiting, idempotency, metrics
// ---------------------------------------------------------------------------

// Tiny per-isolate TTL memo for hot, rarely-changing data (e.g. /api/config).
// Correctness never depends on it; the Cache API adds a shared edge layer.
const memoCache = new Map();
function memoGet(key, now = Date.now()) {
  const entry = memoCache.get(key);
  if (!entry) return null;
  if (entry.exp <= now) {
    memoCache.delete(key);
    return null;
  }
  return entry.value;
}
function memoSet(key, value, ttlMs, now = Date.now()) {
  if (memoCache.size > 50) memoCache.clear();
  memoCache.set(key, { value, exp: now + ttlMs });
}

// W3C trace context (`traceparent`) — reuse an inbound trace, otherwise start one.
function parseTraceparent(header) {
  if (!header) return null;
  const m = TRACEPARENT_RE.exec(String(header).trim());
  if (!m) return null;
  if (/^0+$/.test(m[2]) || /^0+$/.test(m[3])) return null;
  return { traceId: m[2].toLowerCase(), parentSpanId: m[3].toLowerCase(), flags: m[4].toLowerCase() };
}

function buildRequestMeta(request, startedAt, ctx) {
  const tp = parseTraceparent(request.headers.get("traceparent"));
  const incomingId = request.headers.get("x-request-id") || "";
  const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(incomingId) ? incomingId : randomHex(8);
  return {
    ctx: ctx || null,
    requestId,
    trace: {
      traceId: tp ? tp.traceId : randomHex(16),
      spanId: randomHex(8),
      parentSpanId: tp ? tp.parentSpanId : null,
    },
    startedAt,
  };
}

function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return "unknown";
}

function rateLimits(env) {
  const pick = (name, fallback) => clampInt(env[name], 1, 1000000, fallback);
  return {
    auth: pick("RATE_LIMIT_AUTH", RATE_LIMIT_DEFAULTS.auth),
    loginUser: pick("RATE_LIMIT_LOGIN_USER", RATE_LIMIT_DEFAULTS.loginUser),
    ads: pick("RATE_LIMIT_ADS", RATE_LIMIT_DEFAULTS.ads),
    write: pick("RATE_LIMIT_WRITE", RATE_LIMIT_DEFAULTS.write),
    chat: pick("RATE_LIMIT_CHAT", RATE_LIMIT_DEFAULTS.chat),
  };
}

// Durable fixed-window counter in D1 (atomic UPSERT ... RETURNING, no in-memory state).
async function consumeRateLimit(env, key, limit, windowMs = RATE_WINDOW_MS) {
  const now = Date.now();
  const resetAt = now + windowMs;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
     RETURNING count, reset_at`,
  )
    .bind(key, resetAt, now, now, resetAt)
    .first();
  const count = row ? Number(row.count) : 1;
  const reset = row ? Number(row.reset_at) : resetAt;
  return {
    allowed: count <= limit,
    count,
    limit,
    resetAt: reset,
    retryAfter: Math.max(1, Math.ceil((reset - now) / 1000)),
  };
}

function rateLimited(result) {
  return json(
    {
      error: "Too many requests. Please slow down and try again in a little while.",
      code: "RATE_LIMITED",
      retryAfter: result.retryAfter,
    },
    429,
    {
      "retry-after": String(result.retryAfter),
      "x-ratelimit-limit": String(result.limit),
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(Math.floor(result.resetAt / 1000)),
    },
  );
}

function getIdempotencyKey(request) {
  const raw = request.headers.get("idempotency-key") || request.headers.get("x-idempotency-key") || "";
  return raw.trim().slice(0, 128);
}

async function releaseIdempotency(env, userId, key) {
  try {
    await env.DB.prepare("DELETE FROM idempotency_keys WHERE user_id = ? AND key = ? AND status = 0")
      .bind(userId, key)
      .run();
  } catch {
    /* best-effort release */
  }
}

// Claims an idempotency key for this request. Returns:
//   { fresh: true }                         -> first time seen, run the handler
//   { replay: { status, body } }            -> replay a stored successful response
//   { conflict: "reused" | "progress" }     -> key used for a different request / still in flight
async function claimIdempotency(env, user, request, pathname) {
  const key = getIdempotencyKey(request);
  if (!key) return null;
  const now = Date.now();
  const expiresAt = now + IDEMPOTENCY_TTL_MS;
  const insertSql = `INSERT OR IGNORE INTO idempotency_keys
      (user_id, key, method, path, status, response_body, created_at, expires_at)
      VALUES (?, ?, ?, ?, 0, '', ?, ?)`;
  const ins = await env.DB.prepare(insertSql)
    .bind(user.id, key, request.method, pathname, now, expiresAt)
    .run();
  if (ins.meta.changes) return { key, fresh: true };

  const selectSql =
    "SELECT method, path, status, response_body, expires_at FROM idempotency_keys WHERE user_id = ? AND key = ?";
  let row = await env.DB.prepare(selectSql).bind(user.id, key).first();
  if (!row) {
    const again = await env.DB.prepare(insertSql).bind(user.id, key, request.method, pathname, now, expiresAt).run();
    if (again.meta.changes) return { key, fresh: true };
    row = await env.DB.prepare(selectSql).bind(user.id, key).first();
  }
  if (!row) return { key, fresh: true };

  if (Number(row.expires_at) <= now) {
    const reclaim = await env.DB.prepare(
      `UPDATE idempotency_keys SET method = ?, path = ?, status = 0, response_body = '', created_at = ?, expires_at = ?
       WHERE user_id = ? AND key = ? AND expires_at <= ?`,
    )
      .bind(request.method, pathname, now, expiresAt, user.id, key, now)
      .run();
    if (reclaim.meta.changes) return { key, fresh: true };
    row = await env.DB.prepare(selectSql).bind(user.id, key).first();
    if (!row) return { key, fresh: true };
  }

  if (row.method !== request.method || row.path !== pathname) return { key, conflict: "reused" };
  if (Number(row.status) === 0) return { key, conflict: "progress" };
  return { key, replay: { status: Number(row.status), body: row.response_body } };
}

function metricBucket(durationMs) {
  for (const b of METRIC_BUCKETS) if (durationMs <= b) return b;
  return METRIC_BUCKETS[METRIC_BUCKETS.length - 1];
}

function statusClassOf(status) {
  return `${Math.floor(status / 100)}xx`;
}

// Records one latency sample into a per-minute histogram. Uses the optional
// JOBS queue when bound, otherwise runs as a waitUntil background task.
function recordRequestMetric(env, ctx, sample) {
  const msg = {
    minute: sample.minute,
    route: sample.route,
    sc: statusClassOf(sample.status),
    bucket: metricBucket(sample.durationMs),
  };
  if (env.JOBS && typeof env.JOBS.send === "function") {
    try {
      const p = env.JOBS.send({ type: "metric", ...msg });
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(Promise.resolve(p).catch(() => {}));
    } catch {
      /* metrics are best-effort */
    }
    return;
  }
  const p = env.DB.prepare(
    `INSERT INTO request_metrics (minute, route, status_class, bucket, count) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(minute, route, status_class, bucket) DO UPDATE SET count = count + 1`,
  )
    .bind(msg.minute, msg.route, msg.sc, msg.bucket)
    .run()
    .catch((err) => logEvent("warn", "metric_write_failed", { error: errorString(err) }));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
}

// Background housekeeping (expired sessions, ads, idempotency keys, rate buckets, old metrics).
async function runSweep(env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM ad_sessions WHERE started_at < ?").bind(now - AD_SESSION_TTL_MS),
    env.DB.prepare("DELETE FROM idempotency_keys WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now - RATE_WINDOW_MS),
    env.DB.prepare("DELETE FROM request_metrics WHERE minute < ?").bind(
      Math.floor((now - METRIC_RETENTION_MS) / 60000),
    ),
    env.DB.prepare(
      "UPDATE study_sessions SET ended_at = started_at + ?, last_heartbeat = ? WHERE ended_at IS NULL AND last_heartbeat < ?",
    ).bind(MAX_SESSION_MS, now, now - ACTIVE_STALE_MS),
  ]);
}

let lastSweepAt = 0;
function scheduleSweep(env, ctx) {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_MIN_INTERVAL_MS) return;
  lastSweepAt = now;
  if (env.JOBS && typeof env.JOBS.send === "function") {
    try {
      const p = env.JOBS.send({ type: "sweep", at: now });
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(Promise.resolve(p).catch(() => {}));
    } catch {
      /* best-effort */
    }
    return;
  }
  const p = runSweep(env).catch((err) => logEvent("warn", "sweep_failed", { error: errorString(err) }));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
}

function histogramPercentiles(countsByBucket) {
  let total = 0;
  for (const b of METRIC_BUCKETS) total += countsByBucket.get(b) || 0;
  if (!total) return { p50: null, p95: null, p99: null };
  const pct = (p) => {
    const target = Math.ceil((p / 100) * total);
    let acc = 0;
    for (const b of METRIC_BUCKETS) {
      acc += countsByBucket.get(b) || 0;
      if (acc >= target) return b;
    }
    return METRIC_BUCKETS[METRIC_BUCKETS.length - 1];
  };
  return { p50: pct(50), p95: pct(95), p99: pct(99) };
}

function toInt(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return null;
}

function isValidDayKey(value) {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function dayKeyToUtcMs(key) {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function addDaysKey(key, n) {
  const d = new Date(dayKeyToUtcMs(key) + n * 86400000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

// Monday..Sunday range containing `day`.
function weekRange(day) {
  const dow = (new Date(dayKeyToUtcMs(day)).getUTCDay() + 6) % 7;
  const start = addDaysKey(day, -dow);
  return [start, addDaysKey(start, 6)];
}

function randomGroupCode() {
  let code = "";
  for (let i = 0; i < 6; i++) code += GROUP_CODE_ALPHABET[crypto.getRandomValues(new Uint8Array(1))[0] % GROUP_CODE_ALPHABET.length];
  return code;
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

function mapUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    category: row.category,
    nudgesEnabled: Boolean(row.nudges_enabled),
    coins: Number(row.coins || 0),
    avatar: row.avatar || "",
    email: row.email || null,
    role: row.role === "admin" ? "admin" : "user",
  };
}

function mapSubject(row) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    goalSeconds: Number(row.goal_seconds || 0),
    goalPeriod: row.goal_period === "week" ? "week" : "day",
  };
}

function mapSession(row) {
  return {
    id: row.id,
    subjectId: row.subject_id ?? null,
    subjectName: row.subject_name ?? "Deleted subject",
    subjectColor: row.subject_color ?? "#94a3b8",
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    lastHeartbeat: row.last_heartbeat,
    dayKey: row.day_key,
    manual: Boolean(row.manual),
  };
}

function mapTodo(row) {
  return {
    id: row.id,
    dayKey: row.day_key,
    text: row.text,
    done: Boolean(row.done),
    position: row.position,
  };
}

function mapTracker(row) {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    color: row.color,
    goal: row.goal,
    step: row.step,
    period: row.period,
    position: row.position,
  };
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

async function createSession(env, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?").bind(userId, now),
    env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").bind(
      token,
      userId,
      now + SESSION_TTL_MS,
    ),
  ]);
  return token;
}

async function findUserByToken(env, token) {
  if (!token) return null;
  const row = await env.DB.prepare(
    `${USER_SELECT} JOIN sessions s ON s.user_id = u.id WHERE s.token = ? AND s.expires_at > ?`,
  )
    .bind(token, Date.now())
    .first();
  return row || null;
}

async function getUserById(env, id) {
  return env.DB.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(id).first();
}

// ---------------------------------------------------------------------------
// Timer helpers
// ---------------------------------------------------------------------------

async function getActiveRow(env, userId) {
  return env.DB.prepare(
    `SELECT s.id, s.subject_id, s.started_at, s.ended_at, s.last_heartbeat, s.day_key, s.manual,
            sub.name AS subject_name, sub.color AS subject_color
     FROM study_sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id
     WHERE s.user_id = ? AND s.ended_at IS NULL
     ORDER BY s.id DESC LIMIT 1`,
  )
    .bind(userId)
    .first();
}

// Close running timers whose heartbeat went silent (tab closed / device off).
async function closeStaleForUser(env, userId) {
  const cutoff = Date.now() - ACTIVE_STALE_MS;
  await env.DB.prepare(
    `UPDATE study_sessions SET ended_at = MAX(last_heartbeat, started_at)
     WHERE user_id = ? AND ended_at IS NULL AND last_heartbeat < ?`,
  )
    .bind(userId, cutoff)
    .run();
}

async function closeStaleForAll(env) {
  const cutoff = Date.now() - ACTIVE_STALE_MS;
  await env.DB.prepare(
    `UPDATE study_sessions SET ended_at = MAX(last_heartbeat, started_at)
     WHERE ended_at IS NULL AND last_heartbeat < ?`,
  )
    .bind(cutoff)
    .run();
}

async function activePayload(env, userId) {
  const active = await getActiveRow(env, userId);
  return { active: active ? mapSession(active) : null, now: Date.now() };
}

// Ends the running session (if any) and returns { stopped, active, now }.
async function performStop(env, userId) {
  const active = await getActiveRow(env, userId);
  if (!active) return { stopped: null, active: null, now: Date.now() };
  const now = Date.now();
  const duration = Math.max(0, Math.min(now - active.started_at, MAX_SESSION_MS));
  await env.DB.prepare(
    "UPDATE study_sessions SET ended_at = started_at + ?, last_heartbeat = ? WHERE id = ? AND ended_at IS NULL",
  )
    .bind(duration, now, active.id)
    .run();
  return {
    stopped: {
      id: active.id,
      subjectId: active.subject_id,
      subjectName: active.subject_name || "Deleted subject",
      subjectColor: active.subject_color || "#94a3b8",
      duration,
      dayKey: active.day_key,
    },
    active: null,
    now,
  };
}

// ---------------------------------------------------------------------------
// Rewarded ads configuration (simulated until a real publisher ID is set)
// ---------------------------------------------------------------------------

const ADCASH_LIB_URL = "https://acscdn.com/script/aclib.js";
const ADCASH_ZONE_RE = /^[A-Za-z0-9_-]{4,64}$/;

function adConfig(env) {
  const raw = String(env.AD_PROVIDER || "").trim().toLowerCase();
  const scriptUrl = String(env.AD_SCRIPT_URL || "").trim();
  // AD_UNIT_CODE accepts the full snippet copied from the ad network (e.g. Adsterra).
  // This takes priority over AD_PROVIDER - if a valid unit snippet is configured,
  // it switches the provider to "custom" automatically.
  const unit = parseAdUnitCode(env.AD_UNIT_CODE || env.AD_CUSTOM_UNIT || "");
  const unitValid = unit !== null;
  // Adcash AutoTag zone id (the `rfyikllpr8` part of aclib.runAutoTag({ zoneId })).
  const acZoneRaw = String(env.AD_AC_ZONE || env.AD_ZONE_ID || "").trim();
  const acZone = ADCASH_ZONE_RE.test(acZoneRaw) ? acZoneRaw : "";
  // AD_UNIT_CODE takes highest priority - if a valid ad unit snippet is configured,
  // it switches the provider to "custom" automatically.
  // Otherwise, fall back to the normal AD_PROVIDER priority.
  const provider = unitValid
    ? "custom"
    : ["sim", "adsense", "custom", "adcash"].includes(raw)
      ? raw
      : unit || scriptUrl
        ? "custom"
        : acZone
          ? "adcash"
          : "sim";
  const clampSec = (v, fallback) => {
    const n = toInt(v);
    return Math.min(60, Math.max(3, n === null ? fallback : n));
  };
  return {
    provider,
    client: String(env.AD_CLIENT || "").trim(),
    scriptUrl,
    unit,
    acZone,
    slotBanner: String(env.AD_SLOT_BANNER || "").trim(),
    slotRewarded: String(env.AD_SLOT_REWARDED || "").trim(),
    simSeconds: clampSec(env.AD_SIM_SECONDS, 10),
    watchSeconds: clampSec(env.AD_WATCH_SECONDS, 10),
  };
}

// Structured unit description handed to the browser (never raw HTML): either the parsed
// AD_UNIT_CODE snippet or a plain AD_SCRIPT_URL.
function customAdUnit(cfg) {
  if (cfg.unit && cfg.unit.scriptUrl) return cfg.unit;
  const url = normalizeAdScriptUrl(cfg.scriptUrl);
  return url ? { kind: "script", scriptUrl: url, container: "" } : null;
}

// Falls back to the built-in simulated ad when a real network isn't configured yet.
function effectiveAdProvider(cfg) {
  if (cfg.provider === "adsense" && cfg.client) return "adsense";
  if (cfg.provider === "custom" && customAdUnit(cfg)) return "custom";
  if (cfg.provider === "adcash" && cfg.acZone) return "adcash";
  return "sim";
}

// ---------------------------------------------------------------------------
// Auth handlers
// ---------------------------------------------------------------------------

function adminUsernames(env) {
  return new Set(
    String(env.ADMIN_USERNAMES || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

// Bootstrap: the very first registered account is the site admin, plus any username in ADMIN_USERNAMES.
async function roleForNewUser(env, username) {
  if (adminUsernames(env).has(username.toLowerCase())) return "admin";
  const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM users").first();
  return Number(row && row.c) === 0 ? "admin" : "user";
}

// Circuit breaker around outbound Google calls: timeouts + open circuit after repeated failures.
const googleBreaker = { failures: 0, openedUntil: 0 };
async function googleFetch(url, options = {}) {
  if (googleBreaker.openedUntil > Date.now()) {
    const err = new Error("Google sign-in is temporarily unavailable. Please use username and password.");
    err.circuitOpen = true;
    throw err;
  }
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS) });
    if (res.status >= 500) throw new Error(`Google upstream ${res.status}`);
    googleBreaker.failures = 0;
    return res;
  } catch (err) {
    googleBreaker.failures += 1;
    if (googleBreaker.failures >= CIRCUIT_FAILURE_THRESHOLD) {
      googleBreaker.openedUntil = Date.now() + CIRCUIT_OPEN_MS;
      googleBreaker.failures = 0;
      logEvent("warn", "google_circuit_opened", { openMs: CIRCUIT_OPEN_MS });
    }
    throw err;
  }
}

async function signup({ env, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const username = String(body.username || "").trim();
  const displayName = String(body.displayName || "").trim() || username;
  const password = String(body.password || "");
  const category = CATEGORY_IDS.has(body.category) ? body.category : "general";

  if (!USERNAME_RE.test(username)) return bad("Username must be 3–20 characters: letters, numbers or underscores.");
  if (await isBlockedUsername(env, username)) return bad("That username is blocked.", 409);
  if (displayName.length < 1 || displayName.length > 30) return bad("Display name must be 1–30 characters.");
  if (password.length < 6 || password.length > 100) return bad("Password must be at least 6 characters.");

  const existing = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
  if (existing) return bad("That username is taken. Try another.", 409);

  const { hash, salt } = await hashPassword(password); // Argon2id
  const role = await roleForNewUser(env, username);
  let userId;
  try {
    const res = await env.DB.prepare(
      "INSERT INTO users (username, display_name, password_hash, salt, category, nudges_enabled, created_at, role) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
    )
      .bind(username, displayName, hash, salt, category, Date.now(), role)
      .run();
    userId = res.meta.last_row_id;
  } catch (err) {
    if (String(err && err.message ? err.message : err).includes("UNIQUE")) {
      return bad("That username is taken. Try another.", 409);
    }
    throw err;
  }

  const token = await createSession(env, userId);
  const row = await getUserById(env, userId);
  return json({ user: mapUser(row), active: null, now: Date.now() }, 200, {
    "set-cookie": sessionCookie(token, request),
  });
}

async function login({ env, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  if (!username || !password) return bad("Enter your username and password.");

  // Per-username brute-force guard (complements the per-IP auth bucket in the router).
  const userLimit = await consumeRateLimit(
    env,
    `login:user:${username.toLowerCase()}`,
    rateLimits(env).loginUser,
  );
  if (!userLimit.allowed) return rateLimited(userLimit);

  const row = await env.DB.prepare(`${USER_SELECT} WHERE u.username = ?`).bind(username).first();
  if (!row) return bad("Incorrect username or password.", 401);

  const check = await verifyPassword(password, row.password_hash, row.salt);
  if (!check.ok) return bad("Incorrect username or password.", 401);

  // Transparent upgrade: legacy PBKDF2 hash → Argon2id on successful login.
  if (check.needsRehash) {
    try {
      const { hash, salt } = await hashPassword(password);
      await env.DB.prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?").bind(hash, salt, row.id).run();
      row.password_hash = hash;
      row.salt = salt;
    } catch (err) {
      logEvent("warn", "password_rehash_failed", { error: errorString(err) });
    }
  }
  if (row.role !== "admin" && adminUsernames(env).has(row.username.toLowerCase())) {
    await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(row.id).run();
    row.role = "admin";
  }

  const token = await createSession(env, row.id);
  return json({ user: mapUser(row), active: null, now: Date.now() }, 200, {
    "set-cookie": sessionCookie(token, request),
  });
}

async function logout({ env, request }) {
  const token = readSessionToken(request);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
  return json({ ok: true }, 200, { "set-cookie": sessionCookie("", request, 0) });
}

// --- Google OAuth (authorization code flow) ---------------------------------

function googleRedirectUri(url) {
  return `${url.origin}/api/auth/google/callback`;
}

function decodeJwtPayload(jwt) {
  const parts = String(jwt || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "===".slice(0, (4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function googleStart({ env, request, url }) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return redirectResponse("/?authError=google_not_configured");

  const state = randomHex(16);
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", googleRedirectUri(url));
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");
  return redirectResponse(authUrl.toString(), [oauthStateCookie(state, request)]);
}

async function googleCallback({ env, request, url }) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const clearState = oauthStateCookie("", request, 0);
  const fail = (code) => redirectResponse(`/?authError=${code}`, [clearState]);
  if (!clientId || !clientSecret) return fail("google_not_configured");

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";
  const cookieState = readOauthState(request);
  if (url.searchParams.get("error") || !code) return fail("google_cancelled");
  if (!state || !cookieState || state !== cookieState) return fail("google_state");

  let tokenData = null;
  try {
    // Outbound call goes through the timeout + circuit-breaker wrapper.
    const res = await googleFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: googleRedirectUri(url),
        grant_type: "authorization_code",
      }).toString(),
    });
    tokenData = await res.json().catch(() => null);
  } catch (err) {
    logEvent("warn", "google_token_exchange_failed", {
      circuit_open: Boolean(err && err.circuitOpen),
      error: errorString(err),
    });
    tokenData = null;
  }
  if (!tokenData || !tokenData.id_token) return fail("google_failed");

  const claims = decodeJwtPayload(tokenData.id_token);
  const now = Date.now();
  const validIss = claims && (claims.iss === "accounts.google.com" || claims.iss === "https://accounts.google.com");
  if (!claims || !validIss || claims.aud !== clientId || !claims.sub || (claims.exp && claims.exp * 1000 < now)) {
    return fail("google_failed");
  }
  if (claims.email && claims.email_verified === false) return fail("google_email");

  let row = await env.DB.prepare(`${USER_SELECT} WHERE u.google_sub = ?`).bind(claims.sub).first();
  if (!row) {
    const displayName = String(claims.name || claims.given_name || "Learner").trim().slice(0, 30) || "Learner";
    const email = claims.email ? String(claims.email).toLowerCase().slice(0, 200) : null;
    const local = email ? email.split("@")[0] : "user";
    let root = local
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (root.length < 3) root = `user_${root || "padho"}`;
    root = root.slice(0, 16);

    const salt = randomHex(16);
    const hash = randomHex(32); // Google accounts get an unusable random password hash
    const newRole = await roleForNewUser(env, root);
    for (let attempt = 0; attempt < 8 && !row; attempt++) {
      const candidate = attempt === 0 ? root : `${root.slice(0, 15)}_${1000 + Math.floor(Math.random() * 9000)}`;
      try {
        const res = await env.DB.prepare(
          "INSERT INTO users (username, display_name, password_hash, salt, category, nudges_enabled, created_at, google_sub, email, role) VALUES (?, ?, ?, ?, 'general', 1, ?, ?, ?, ?)",
        )
          .bind(candidate, displayName, hash, salt, now, claims.sub, email, newRole)
          .run();
        row = await getUserById(env, res.meta.last_row_id);
      } catch (err) {
        if (!String(err && err.message ? err.message : err).includes("UNIQUE")) throw err;
        row = await env.DB.prepare(`${USER_SELECT} WHERE u.google_sub = ?`).bind(claims.sub).first();
      }
    }
    if (!row) return fail("google_failed");
  }

  const token = await createSession(env, row.id);
  return redirectResponse("/?auth=google", [sessionCookie(token, request), clearState]);
}

// ---------------------------------------------------------------------------
// Config & account
// ---------------------------------------------------------------------------

export function buildConfig(env) {
  const cfg = adConfig(env);
  const provider = effectiveAdProvider(cfg);
  const custom = provider === "custom" ? customAdUnit(cfg) : null;
  return {
    categories: CATEGORIES,
    colors: SUBJECT_COLORS,
    dayResetHour: DAY_RESET_HOUR,
    nudgeCooldownMs: NUDGE_COOLDOWN_MS,
    googleEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    ads: {
      provider,
      simSeconds: cfg.simSeconds,
      watchSeconds: provider === "sim" ? cfg.simSeconds : cfg.watchSeconds,
      client: provider === "adsense" ? cfg.client : "",
      scriptUrl: custom ? custom.scriptUrl : "",
      unit: custom,
      zoneId: provider === "adcash" ? cfg.acZone : "",
      libUrl: provider === "adcash" ? ADCASH_LIB_URL : "",
      slotBanner: provider === "adsense" || provider === "custom" ? cfg.slotBanner : "",
      slotRewarded: provider === "adsense" ? cfg.slotRewarded : "",
      coinPerAd: AD_REWARD_COINS,
    },
    avatars: AVATARS,
    rarities: RARITIES,
  };
}

// Fingerprint of env values that shape /api/config. Used in the memo and edge-cache
// keys so changing an ad env var (and redeploying) is visible immediately instead of
// waiting for a stale cache entry to expire.
export function configVersion(env) {
  const material = [
    env.AD_PROVIDER,
    env.AD_CLIENT,
    env.AD_SLOT_BANNER,
    env.AD_SLOT_REWARDED,
    env.AD_SCRIPT_URL,
    env.AD_UNIT_CODE,
    env.AD_CUSTOM_UNIT,
    env.AD_AC_ZONE,
    env.AD_ZONE_ID,
    env.AD_SIM_SECONDS,
    env.AD_WATCH_SECONDS,
    env.GOOGLE_CLIENT_ID ? "g1" : "g0",
    env.GOOGLE_CLIENT_SECRET ? "s1" : "s0",
    RARITIES.map((r) => `${r.id}:${r.price}`).join(","),
  ]
    .map((v) => String(v == null ? "" : v))
    .join("\u0001");
  let h = 2166136261;
  for (let i = 0; i < material.length; i++) {
    h ^= material.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// Public config is cached: per-isolate memo (60s) + Cache API + browser/CDN headers.
async function getConfig({ env }) {
  const now = Date.now();
  const memoKey = `config:${configVersion(env)}`;
  const hit = memoGet(memoKey, now);
  if (hit) return json(hit, 200, { ...CONFIG_CACHE_HEADERS, "x-padho-cache": "MEMORY-HIT" });
  const config = buildConfig(env);
  memoSet(memoKey, config, CONFIG_MEMO_TTL_MS, now);
  return json(config, 200, { ...CONFIG_CACHE_HEADERS, "x-padho-cache": "MEMORY-MISS" });
}

// Lightweight liveness/readiness probe for deploys, smoke tests and uptime monitors.
async function health({ env }) {
  try {
    const row = await env.DB.prepare("SELECT 1 AS ok").first();
    if (!row || Number(row.ok) !== 1) return json({ ok: false, db: false, now: Date.now() }, 503);
    return json({ ok: true, db: true, service: "padho", now: Date.now() }, 200, { "cache-control": "no-store" });
  } catch {
    return json({ ok: false, db: false, service: "padho", now: Date.now() }, 503);
  }
}

async function me({ env, user }) {
  await closeStaleForUser(env, user.id);
  return json({ user: mapUser(user), ...(await activePayload(env, user.id)) });
}

async function updateMe({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const sets = [];
  const binds = [];
  if (body.displayName !== undefined) {
    const name = String(body.displayName).trim();
    if (name.length < 1 || name.length > 30) return bad("Display name must be 1–30 characters.");
    sets.push("display_name = ?");
    binds.push(name);
  }
  if (body.category !== undefined) {
    if (!CATEGORY_IDS.has(body.category)) return bad("Unknown category.");
    sets.push("category = ?");
    binds.push(body.category);
  }
  if (body.nudgesEnabled !== undefined) {
    sets.push("nudges_enabled = ?");
    binds.push(body.nudgesEnabled ? 1 : 0);
  }
  if (sets.length === 0) return bad("Nothing to update.");
  binds.push(user.id);
  await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...binds)
    .run();
  const row = await getUserById(env, user.id);
  return json({ user: mapUser(row) });
}

// --- Subjects ---------------------------------------------------------------

async function listSubjects({ env, user }) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, color, goal_seconds, goal_period FROM subjects WHERE user_id = ? ORDER BY id ASC",
  )
    .bind(user.id)
    .all();
  return json({ subjects: (results || []).map(mapSubject) });
}

function applyGoalFields(body, sets, binds) {
  if (body.goalSeconds !== undefined) {
    const g = toInt(body.goalSeconds);
    if (g === null || g < 0 || g > 7 * 24 * 3600) return "Goal must be between 0 and 168 hours.";
    sets.push("goal_seconds = ?");
    binds.push(g);
  }
  if (body.goalPeriod !== undefined) {
    if (body.goalPeriod !== "day" && body.goalPeriod !== "week") return "Goal period must be day or week.";
    sets.push("goal_period = ?");
    binds.push(body.goalPeriod);
  }
  return null;
}

async function createSubject({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const name = String(body.name || "").trim();
  const color = String(body.color || "");
  if (name.length < 1 || name.length > 30) return bad("Subject name must be 1–30 characters.");
  if (!COLOR_RE.test(color)) return bad("Pick a valid color.");
  const sets = [];
  const binds = [];
  const goalErr = applyGoalFields(body, sets, binds);
  if (goalErr) return bad(goalErr);
  let goalSeconds = 0;
  let goalPeriod = "day";
  if (body.goalSeconds !== undefined) goalSeconds = toInt(body.goalSeconds);
  if (body.goalPeriod !== undefined) goalPeriod = body.goalPeriod;
  const res = await env.DB.prepare(
    "INSERT INTO subjects (user_id, name, color, goal_seconds, goal_period, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(user.id, name, color.toLowerCase(), goalSeconds, goalPeriod, Date.now())
    .run();
  return json(
    { subject: { id: res.meta.last_row_id, name, color: color.toLowerCase(), goalSeconds, goalPeriod } },
    201,
  );
}

async function updateSubject({ env, user, request, params }) {
  const id = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const sets = [];
  const binds = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 1 || name.length > 30) return bad("Subject name must be 1–30 characters.");
    sets.push("name = ?");
    binds.push(name);
  }
  if (body.color !== undefined) {
    const color = String(body.color);
    if (!COLOR_RE.test(color)) return bad("Pick a valid color.");
    sets.push("color = ?");
    binds.push(color.toLowerCase());
  }
  const goalErr = applyGoalFields(body, sets, binds);
  if (goalErr) return bad(goalErr);
  if (sets.length === 0) return bad("Nothing to update.");
  binds.push(id, user.id);
  const res = await env.DB.prepare(`UPDATE subjects SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .bind(...binds)
    .run();
  if (!res.meta.changes) return bad("Subject not found.", 404);
  const row = await env.DB.prepare("SELECT id, name, color, goal_seconds, goal_period FROM subjects WHERE id = ?")
    .bind(id)
    .first();
  return json({ subject: mapSubject(row) });
}

async function deleteSubject({ env, user, params }) {
  const id = toInt(params[0]);
  const active = await env.DB.prepare(
    "SELECT id FROM study_sessions WHERE user_id = ? AND ended_at IS NULL AND subject_id = ?",
  )
    .bind(user.id, id)
    .first();
  if (active) return bad("Stop the timer on this subject before deleting it.", 409);
  const res = await env.DB.prepare("DELETE FROM subjects WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (!res.meta.changes) return bad("Subject not found.", 404);
  return json({ ok: true });
}

// --- Timer ------------------------------------------------------------------

async function getActive({ env, user }) {
  await closeStaleForUser(env, user.id);
  return json(await activePayload(env, user.id));
}

async function startTimer({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const subjectId = toInt(body.subjectId);
  const dayKey = body.dayKey;
  if (subjectId === null) return bad("Pick a subject first.");
  if (!isValidDayKey(dayKey)) return bad("Invalid day.");

  const subject = await env.DB.prepare("SELECT id FROM subjects WHERE id = ? AND user_id = ?")
    .bind(subjectId, user.id)
    .first();
  if (!subject) return bad("Subject not found.", 404);

  await closeStaleForUser(env, user.id);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE study_sessions SET ended_at = ?, last_heartbeat = ? WHERE user_id = ? AND ended_at IS NULL").bind(
      now,
      now,
      user.id,
    ),
    env.DB.prepare(
      "INSERT INTO study_sessions (user_id, subject_id, started_at, ended_at, day_key, last_heartbeat, manual) VALUES (?, ?, ?, NULL, ?, ?, 0)",
    ).bind(user.id, subjectId, now, dayKey, now),
  ]);
  return json(await activePayload(env, user.id));
}

async function heartbeat({ env, user }) {
  const now = Date.now();
  await env.DB.prepare("UPDATE study_sessions SET last_heartbeat = ? WHERE user_id = ? AND ended_at IS NULL")
    .bind(now, user.id)
    .run();
  return json({ ok: true, now });
}

// Stopping the timer requires finishing a rewarded ad: POST /api/ads/start {reason:"stop_timer"}
// followed by POST /api/ads/claim {adSessionId}, which performs the stop.
async function stopTimer() {
  return json({ error: "Watch a short ad to stop the timer.", code: "AD_REQUIRED" }, 402);
}

async function addManualSession({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const subjectId = toInt(body.subjectId);
  const dayKey = body.dayKey;
  const startedAt = toInt(body.startedAt);
  const endedAt = toInt(body.endedAt);
  if (subjectId === null) return bad("Pick a subject.");
  if (!isValidDayKey(dayKey)) return bad("Invalid day.");
  if (startedAt === null || endedAt === null) return bad("Enter a valid start and end time.");
  const duration = endedAt - startedAt;
  if (duration < MIN_MANUAL_MS) return bad("A session must be at least 1 minute long.");
  if (duration > MAX_SESSION_MS) return bad("A session can't be longer than 24 hours.");
  if (endedAt > Date.now() + 2 * 60 * 1000) return bad("You can't log time in the future.");
  if (startedAt < Date.now() - 400 * 24 * 60 * 60 * 1000) return bad("That date is too far in the past.");

  const subject = await env.DB.prepare("SELECT id FROM subjects WHERE id = ? AND user_id = ?")
    .bind(subjectId, user.id)
    .first();
  if (!subject) return bad("Subject not found.", 404);

  const res = await env.DB.prepare(
    "INSERT INTO study_sessions (user_id, subject_id, started_at, ended_at, day_key, last_heartbeat, manual) VALUES (?, ?, ?, ?, ?, ?, 1)",
  )
    .bind(user.id, subjectId, startedAt, endedAt, dayKey, endedAt)
    .run();
  return json({ id: res.meta.last_row_id, duration }, 201);
}

async function listSessions({ env, user, url }) {
  const day = url.searchParams.get("day");
  if (!isValidDayKey(day)) return bad("Invalid day.");
  const limit = clampInt(url.searchParams.get("limit"), 1, 200, 50);
  const offset = clampInt(url.searchParams.get("offset"), 0, 1000000, 0);
  const newestFirst = url.searchParams.get("order") === "desc";

  await closeStaleForUser(env, user.id);
  const now = Date.now();
  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM study_sessions WHERE user_id = ? AND day_key = ? AND ended_at IS NOT NULL",
  )
    .bind(user.id, day)
    .first();
  const endedCount = Number(countRow && countRow.c ? countRow.c : 0);
  const active = await getActiveRow(env, user.id);
  const activeMatches = Boolean(active && active.day_key === day);
  const total = endedCount + (activeMatches ? 1 : 0);
  const activeRow = () => ({
    id: active.id,
    subjectId: active.subject_id ?? null,
    startedAt: active.started_at,
    endedAt: Math.min(now, active.started_at + MAX_SESSION_MS),
    manual: false,
  });
  const mapRow = (r) => ({
    id: r.id,
    subjectId: r.subject_id ?? null,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    manual: Boolean(r.manual),
  });

  let sessions = [];
  if (newestFirst) {
    // "Newest first" feed (used by the timer's session log): the live session leads page 1.
    let endedOffset = offset;
    if (activeMatches) {
      if (offset === 0) sessions.push(activeRow());
      else endedOffset = Math.max(0, offset - 1);
    }
    const take = Math.min(limit - sessions.length, Math.max(0, endedCount - endedOffset));
    if (take > 0) {
      const { results } = await env.DB.prepare(
        `SELECT id, subject_id, started_at, ended_at, manual FROM study_sessions
         WHERE user_id = ? AND day_key = ? AND ended_at IS NOT NULL
         ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
        .bind(user.id, day, take, endedOffset)
        .all();
      sessions = sessions.concat((results || []).map(mapRow));
    }
  } else {
    if (offset < endedCount) {
      const take = Math.min(limit, endedCount - offset);
      const { results } = await env.DB.prepare(
        `SELECT id, subject_id, started_at, ended_at, manual FROM study_sessions
         WHERE user_id = ? AND day_key = ? AND ended_at IS NOT NULL
         ORDER BY started_at ASC, id ASC LIMIT ? OFFSET ?`,
      )
        .bind(user.id, day, take, offset)
        .all();
      sessions = (results || []).map(mapRow);
    }
    // The live session is logically the newest entry, so it only appears on the page that reaches the end.
    if (activeMatches && sessions.length < limit && offset <= endedCount) sessions.push(activeRow());
  }
  return json({
    day,
    sessions,
    total,
    limit,
    offset,
    hasMore: offset + sessions.length < total,
    now,
  });
}

async function getStats({ env, user, url }) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!isValidDayKey(from) || !isValidDayKey(to)) return bad("Invalid date range.");
  if (dayKeyToUtcMs(from) > dayKeyToUtcMs(to)) return bad("Start date must be before end date.");
  if (dayKeyToUtcMs(to) - dayKeyToUtcMs(from) > 400 * 24 * 60 * 60 * 1000) return bad("Range is too large.");

  await closeStaleForUser(env, user.id);
  const now = Date.now();

  const { results } = await env.DB.prepare(
    `SELECT s.day_key, s.subject_id, sub.name AS subject_name, sub.color AS subject_color,
            SUM(s.ended_at - s.started_at) AS seconds
     FROM study_sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id
     WHERE s.user_id = ? AND s.ended_at IS NOT NULL AND s.day_key >= ? AND s.day_key <= ?
     GROUP BY s.day_key, s.subject_id`,
  )
    .bind(user.id, from, to)
    .all();

  const map = new Map();
  const add = (dayKey, subjectId, subjectName, subjectColor, seconds) => {
    const key = `${dayKey}|${subjectId ?? "none"}`;
    const existing = map.get(key);
    if (existing) existing.seconds += seconds;
    else map.set(key, { dayKey, subjectId: subjectId ?? null, subjectName, subjectColor, seconds });
  };
  for (const r of results || []) {
    add(r.day_key, r.subject_id, r.subject_name || "Deleted subject", r.subject_color || "#94a3b8", r.seconds);
  }

  const active = await getActiveRow(env, user.id);
  if (active && active.day_key >= from && active.day_key <= to) {
    const seconds = Math.max(0, Math.min(now - active.started_at, MAX_SESSION_MS));
    add(active.day_key, active.subject_id, active.subject_name || "Deleted subject", active.subject_color || "#94a3b8", seconds);
  }

  const days = [...map.values()]
    .filter((d) => d.seconds > 0)
    .map((d) => ({ ...d, seconds: Math.round(d.seconds / 1000) }));
  return json({ from, to, days, now });
}

// --- Todos ------------------------------------------------------------------

async function listTodos({ env, user, url }) {
  const day = url.searchParams.get("day");
  if (!isValidDayKey(day)) return bad("Invalid day.");
  const { results } = await env.DB.prepare(
    "SELECT id, day_key, text, done, position FROM todos WHERE user_id = ? AND day_key = ? ORDER BY done ASC, position ASC, id ASC",
  )
    .bind(user.id, day)
    .all();
  return json({ day, todos: (results || []).map(mapTodo) });
}

async function createTodo({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const dayKey = body.dayKey;
  const text = String(body.text || "").trim();
  if (!isValidDayKey(dayKey)) return bad("Invalid day.");
  if (text.length < 1 || text.length > 200) return bad("Task must be 1–200 characters.");
  const maxRow = await env.DB.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM todos WHERE user_id = ? AND day_key = ?")
    .bind(user.id, dayKey)
    .first();
  const position = (maxRow ? maxRow.m : 0) + 1;
  const res = await env.DB.prepare(
    "INSERT INTO todos (user_id, day_key, text, done, position, created_at) VALUES (?, ?, ?, 0, ?, ?)",
  )
    .bind(user.id, dayKey, text, position, Date.now())
    .run();
  return json({ todo: { id: res.meta.last_row_id, dayKey, text, done: false, position } }, 201);
}

async function updateTodo({ env, user, request, params }) {
  const id = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const sets = [];
  const binds = [];
  if (body.done !== undefined) {
    sets.push("done = ?");
    binds.push(body.done ? 1 : 0);
  }
  if (body.text !== undefined) {
    const text = String(body.text).trim();
    if (text.length < 1 || text.length > 200) return bad("Task must be 1–200 characters.");
    sets.push("text = ?");
    binds.push(text);
  }
  if (sets.length === 0) return bad("Nothing to update.");
  binds.push(id, user.id);
  const res = await env.DB.prepare(`UPDATE todos SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .bind(...binds)
    .run();
  if (!res.meta.changes) return bad("Task not found.", 404);
  const row = await env.DB.prepare("SELECT id, day_key, text, done, position FROM todos WHERE id = ?").bind(id).first();
  return json({ todo: mapTodo(row) });
}

async function deleteTodo({ env, user, params }) {
  const id = toInt(params[0]);
  const res = await env.DB.prepare("DELETE FROM todos WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (!res.meta.changes) return bad("Task not found.", 404);
  return json({ ok: true });
}

async function carryTodos({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const from = body.from;
  const to = body.to;
  if (!isValidDayKey(from) || !isValidDayKey(to)) return bad("Invalid days.");
  if (from === to) return bad("Pick a different destination day.");
  const maxRow = await env.DB.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM todos WHERE user_id = ? AND day_key = ?")
    .bind(user.id, to)
    .first();
  const offset = maxRow ? maxRow.m : 0;
  const res = await env.DB.prepare(
    "UPDATE todos SET day_key = ?, position = position + ? WHERE user_id = ? AND day_key = ? AND done = 0",
  )
    .bind(to, offset, user.id, from)
    .run();
  return json({ ok: true, moved: res.meta.changes || 0 });
}

// --- Trackers (custom habit / revision counters) ----------------------------

async function trackerPayload(env, userId, day) {
  const { results: rows } = await env.DB.prepare(
    "SELECT id, name, icon, color, goal, step, period, position FROM trackers WHERE user_id = ? ORDER BY position ASC, id ASC",
  )
    .bind(userId)
    .all();
  const [weekStart, weekEnd] = weekRange(day);
  const { results: logs } = await env.DB.prepare(
    `SELECT tracker_id,
            COALESCE(SUM(CASE WHEN day_key = ? THEN delta ELSE 0 END), 0) AS day_val,
            COALESCE(SUM(CASE WHEN day_key >= ? AND day_key <= ? THEN delta ELSE 0 END), 0) AS week_val,
            COALESCE(SUM(delta), 0) AS total_val
     FROM tracker_logs WHERE user_id = ? GROUP BY tracker_id`,
  )
    .bind(day, weekStart, weekEnd, userId)
    .all();
  const byId = new Map((logs || []).map((l) => [l.tracker_id, l]));
  const trackers = (rows || []).map((r) => {
    const l = byId.get(r.id) || { day_val: 0, week_val: 0, total_val: 0 };
    const rawValue = r.period === "week" ? l.week_val : r.period === "total" ? l.total_val : l.day_val;
    const value = Math.max(0, rawValue);
    return {
      id: r.id,
      name: r.name,
      icon: r.icon,
      color: r.color,
      goal: r.goal,
      step: r.step,
      period: r.period,
      position: r.position,
      value,
      todayValue: Math.max(0, l.day_val),
      weekValue: Math.max(0, l.week_val),
      totalValue: Math.max(0, l.total_val),
      done: value >= r.goal,
    };
  });
  return { day, weekStart, weekEnd, trackers };
}

function applyTrackerFields(body, sets, binds) {
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 1 || name.length > 40) return "Tracker name must be 1–40 characters.";
    sets.push("name = ?");
    binds.push(name);
  }
  if (body.icon !== undefined) {
    const icon = String(body.icon).trim();
    if (icon.length < 1 || icon.length > 8) return "Pick a shorter icon.";
    sets.push("icon = ?");
    binds.push(icon);
  }
  if (body.color !== undefined) {
    const color = String(body.color);
    if (!COLOR_RE.test(color)) return "Pick a valid colour.";
    sets.push("color = ?");
    binds.push(color.toLowerCase());
  }
  if (body.goal !== undefined) {
    const goal = toInt(body.goal);
    if (goal === null || goal < 1 || goal > 100000) return "Target must be between 1 and 100000.";
    sets.push("goal = ?");
    binds.push(goal);
  }
  if (body.step !== undefined) {
    const step = toInt(body.step);
    if (step === null || step < 1 || step > 10000) return "Step must be between 1 and 10000.";
    sets.push("step = ?");
    binds.push(step);
  }
  if (body.period !== undefined) {
    if (!TRACKER_PERIODS.has(body.period)) return "Period must be day, week or total.";
    sets.push("period = ?");
    binds.push(body.period);
  }
  return null;
}

async function listTrackers({ env, user, url }) {
  const day = url.searchParams.get("day");
  if (!isValidDayKey(day)) return bad("Invalid day.");
  return json({ ...(await trackerPayload(env, user.id, day)), now: Date.now() });
}

async function createTracker({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const name = String(body.name || "").trim();
  const icon = String(body.icon === undefined ? "🎯" : body.icon).trim() || "🎯";
  const color = String(body.color === undefined ? "#3b82f6" : body.color);
  const goal = toInt(body.goal);
  const step = body.step === undefined ? 1 : toInt(body.step);
  const period = body.period === undefined ? "day" : body.period;
  if (name.length < 1 || name.length > 40) return bad("Tracker name must be 1–40 characters.");
  if (icon.length > 8) return bad("Pick a shorter icon.");
  if (!COLOR_RE.test(color)) return bad("Pick a valid colour.");
  if (goal === null || goal < 1 || goal > 100000) return bad("Target must be between 1 and 100000.");
  if (step === null || step < 1 || step > 10000) return bad("Step must be between 1 and 10000.");
  if (!TRACKER_PERIODS.has(period)) return bad("Period must be day, week or total.");
  const maxRow = await env.DB.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM trackers WHERE user_id = ?")
    .bind(user.id)
    .first();
  const position = (maxRow ? maxRow.m : 0) + 1;
  const res = await env.DB.prepare(
    "INSERT INTO trackers (user_id, name, icon, color, goal, step, period, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(user.id, name, icon, color.toLowerCase(), goal, step, period, position, Date.now())
    .run();
  return json(
    { tracker: mapTracker({ id: res.meta.last_row_id, name, icon, color: color.toLowerCase(), goal, step, period, position }) },
    201,
  );
}

async function updateTracker({ env, user, request, params }) {
  const id = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const sets = [];
  const binds = [];
  const err = applyTrackerFields(body, sets, binds);
  if (err) return bad(err);
  if (sets.length === 0) return bad("Nothing to update.");
  binds.push(id, user.id);
  const res = await env.DB.prepare(`UPDATE trackers SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .bind(...binds)
    .run();
  if (!res.meta.changes) return bad("Tracker not found.", 404);
  const row = await env.DB.prepare(
    "SELECT id, name, icon, color, goal, step, period, position FROM trackers WHERE id = ?",
  )
    .bind(id)
    .first();
  return json({ tracker: mapTracker(row) });
}

async function deleteTracker({ env, user, params }) {
  const id = toInt(params[0]);
  const res = await env.DB.prepare("DELETE FROM trackers WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (!res.meta.changes) return bad("Tracker not found.", 404);
  return json({ ok: true });
}

async function incrementTracker({ env, user, request, params }) {
  const id = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const delta = toInt(body.delta);
  const dayKey = body.dayKey;
  if (!isValidDayKey(dayKey)) return bad("Invalid day.");
  if (delta === null || delta === 0) return bad("Nothing to add.");
  if (Math.abs(delta) > 100000) return bad("That's too large a change.");
  const t = await env.DB.prepare("SELECT id, period FROM trackers WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!t) return bad("Tracker not found.", 404);

  const [weekStart, weekEnd] = weekRange(dayKey);
  const sums = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN day_key = ? THEN delta ELSE 0 END), 0) AS d,
            COALESCE(SUM(CASE WHEN day_key >= ? AND day_key <= ? THEN delta ELSE 0 END), 0) AS w,
            COALESCE(SUM(delta), 0) AS t
     FROM tracker_logs WHERE tracker_id = ?`,
  )
    .bind(dayKey, weekStart, weekEnd, id)
    .first();
  const current = t.period === "week" ? sums.w : t.period === "total" ? sums.t : sums.d;
  let applied = delta;
  if (applied < 0 && current + applied < 0) applied = -Math.max(0, current); // never go below zero
  if (applied !== 0) {
    await env.DB.prepare("INSERT INTO tracker_logs (tracker_id, user_id, day_key, delta, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, user.id, dayKey, applied, Date.now())
      .run();
  }
  return json({ ...(await trackerPayload(env, user.id, dayKey)), applied, now: Date.now() });
}

// --- Groups -----------------------------------------------------------------

async function listGroups({ env, user }) {
  // Single aggregate query — no per-group member-count round trips.
  const { results } = await env.DB.prepare(
    `SELECT g.id, g.name, g.code, g.owner_id, g.created_at, g.member_limit, m.role AS my_role,
            COUNT(am.user_id) AS member_count
     FROM groups g
     JOIN group_members m ON m.group_id = g.id AND m.user_id = ?
     LEFT JOIN group_members am ON am.group_id = g.id
     GROUP BY g.id
     ORDER BY m.joined_at DESC, g.id DESC`,
  )
    .bind(user.id)
    .all();
  return json({
    groups: (results || []).map((g) => ({
      id: g.id,
      name: g.name,
      code: g.code,
      ownerId: g.owner_id,
      memberLimit: Number(g.member_limit || 0),
      memberCount: Number(g.member_count || 0),
      createdAt: g.created_at,
      isOwner: g.owner_id === user.id,
      role: g.owner_id === user.id ? "owner" : g.my_role === "admin" ? "admin" : "member",
    })),
  });
}

async function createGroup({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const name = String(body.name || "").trim();
  if (name.length < 1 || name.length > 40) return bad("Group name must be 1–40 characters.");
  const memberLimit = body.memberLimit === "" || body.memberLimit === undefined || body.memberLimit === null
    ? 0
    : toInt(body.memberLimit);
  if (memberLimit === null || (memberLimit !== 0 && (memberLimit < 2 || memberLimit > 200))) {
    return bad("Member limit must be 0 (no limit) or between 2 and 200.");
  }

  let code = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = randomGroupCode();
    const existing = await env.DB.prepare("SELECT id FROM groups WHERE code = ?").bind(candidate).first();
    if (!existing) {
      code = candidate;
      break;
    }
  }
  if (!code) return bad("Couldn't create a group right now. Try again.", 503);

  const now = Date.now();
  const res = await env.DB.prepare(
    "INSERT INTO groups (name, code, owner_id, member_limit, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(name, code, user.id, memberLimit, now)
    .run();
  const groupId = res.meta.last_row_id;
  await env.DB.prepare("INSERT INTO group_members (group_id, user_id, joined_at, role) VALUES (?, ?, ?, 'owner')")
    .bind(groupId, user.id, now)
    .run();
  return json(
    {
      group: {
        id: groupId,
        name,
        code,
        ownerId: user.id,
        memberLimit,
        memberCount: 1,
        isOwner: true,
        role: "owner",
      },
    },
    201,
  );
}

async function joinGroup({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const code = String(body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(code)) return bad("Enter a valid invite code.");
  const group = await env.DB.prepare("SELECT id, name, code, owner_id, member_limit FROM groups WHERE code = ?")
    .bind(code)
    .first();
  if (!group) return bad("No group found with that code.", 404);
  const already = await requireMembership(env, group.id, user.id);
  if (!already && Number(group.member_limit || 0) > 0 && user.role !== "admin") {
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?")
      .bind(group.id)
      .first();
    if (Number(cnt && cnt.c) >= Number(group.member_limit)) {
      return bad("This group has reached its member limit.", 409);
    }
  }
  await env.DB.prepare("INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at, role) VALUES (?, ?, ?, 'member')")
    .bind(group.id, user.id, Date.now())
    .run();
  return json({ group: { id: group.id, name: group.name, code: group.code } });
}

async function requireMembership(env, groupId, userId) {
  const member = await env.DB.prepare("SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .first();
  return Boolean(member);
}

async function getGroup({ env, user, params, url }) {
  const groupId = toInt(params[0]);
  const day = url.searchParams.get("day");
  if (!isValidDayKey(day)) return bad("Invalid day.");
  if (!(await requireMembership(env, groupId, user.id))) return bad("Group not found or you're not a member.", 404);

  await closeStaleForAll(env);
  const now = Date.now();

  const group = await env.DB.prepare("SELECT id, name, code, owner_id, member_limit, created_at FROM groups WHERE id = ?")
    .bind(groupId)
    .first();
  if (!group) return bad("Group not found.", 404);

  const { results: memberRows } = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.category, u.nudges_enabled, u.avatar, m.joined_at, m.role AS member_role
     FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ? ORDER BY m.joined_at ASC, u.id ASC`,
  )
    .bind(groupId)
    .all();
  const members = memberRows || [];
  const ids = members.map((m) => m.id);
  const myMember = members.find((m) => m.id === user.id);
  const isSiteAdmin = user.role === "admin";
  const myRole = isSiteAdmin || group.owner_id === user.id
    ? "owner"
    : myMember && myMember.member_role === "admin"
      ? "admin"
      : "member";
  const canManage = isSiteAdmin || myRole === "owner" || myRole === "admin";
  const groupOut = {
    id: group.id,
    name: group.name,
    code: group.code,
    ownerId: group.owner_id,
    memberLimit: Number(group.member_limit || 0),
    isOwner: group.owner_id === user.id,
    isSiteAdmin,
    myRole,
    canManage,
  };
  if (ids.length === 0) return json({ group: groupOut, members: [], nudgesToMe: [], now });

  const placeholders = ids.map(() => "?").join(",");

  const { results: totals } = await env.DB.prepare(
    `SELECT user_id, SUM(ended_at - started_at) AS seconds FROM study_sessions
     WHERE user_id IN (${placeholders}) AND day_key = ? AND ended_at IS NOT NULL GROUP BY user_id`,
  )
    .bind(...ids, day)
    .all();
  const totalByUser = new Map((totals || []).map((t) => [t.user_id, t.seconds]));

  const { results: activeRows } = await env.DB.prepare(
    `SELECT s.user_id, s.subject_id, s.started_at, s.last_heartbeat, s.day_key, sub.name AS subject_name, sub.color AS subject_color
     FROM study_sessions s LEFT JOIN subjects sub ON sub.id = s.subject_id
     WHERE s.user_id IN (${placeholders}) AND s.ended_at IS NULL`,
  )
    .bind(...ids)
    .all();
  const activeByUser = new Map((activeRows || []).map((a) => [a.user_id, a]));

  const { results: myNudges } = await env.DB.prepare(
    "SELECT to_user, MAX(created_at) AS last_at FROM nudges WHERE group_id = ? AND from_user = ? GROUP BY to_user",
  )
    .bind(groupId, user.id)
    .all();
  const lastNudgeByTarget = new Map((myNudges || []).map((n) => [n.to_user, n.last_at]));

  const { results: incoming } = await env.DB.prepare(
    `SELECT n.id, n.from_user, u.display_name AS from_name, n.created_at
     FROM nudges n JOIN users u ON u.id = n.from_user
     WHERE n.group_id = ? AND n.to_user = ? AND n.created_at > ? ORDER BY n.id DESC LIMIT 5`,
  )
    .bind(groupId, user.id, now - 5 * 60 * 1000)
    .all();

  const outMembers = members.map((m) => {
    const active = activeByUser.get(m.id) || null;
    let seconds = totalByUser.get(m.id) || 0;
    let status = "resting";
    let activeInfo = null;
    if (active) {
      const elapsed = Math.max(0, Math.min(now - active.started_at, MAX_SESSION_MS));
      if (active.day_key === day) seconds += elapsed;
      const fresh = now - active.last_heartbeat <= ACTIVE_FRESH_MS;
      status = fresh ? "studying" : "away";
      activeInfo = {
        subjectName: active.subject_name || "Deleted subject",
        subjectColor: active.subject_color || "#94a3b8",
        startedAt: active.started_at,
        elapsed,
      };
    }
    const lastNudge = lastNudgeByTarget.get(m.id) || 0;
    const cooldownLeft = Math.max(0, lastNudge + NUDGE_COOLDOWN_MS - now);
    const isSelf = m.id === user.id;
    const role = m.id === group.owner_id ? "owner" : m.member_role === "admin" ? "admin" : "member";
    const canNudge =
      !isSelf && Boolean(m.nudges_enabled) && status !== "studying" && cooldownLeft === 0;
    return {
      userId: m.id,
      username: m.username,
      displayName: m.display_name,
      avatar: m.avatar || "",
      category: m.category,
      isSelf,
      isOwner: m.id === group.owner_id,
      role,
      nudgesEnabled: Boolean(m.nudges_enabled),
      todaySeconds: Math.max(0, Math.round(seconds / 1000)),
      status,
      active: activeInfo,
      canNudge,
      cooldownLeftMs: cooldownLeft,
      // Whether the viewer may remove this member. Site admins can remove anyone (including the
      // group owner); owners can remove any other member; group admins can remove any non-owner member.
      canKick:
        !isSelf &&
        (isSiteAdmin ||
          myRole === "owner" ||
          (myRole === "admin" && role !== "owner")),
    };
  });

  return json({
    group: groupOut,
    day,
    members: outMembers,
    nudgesToMe: (incoming || []).map((n) => ({
      id: n.id,
      fromUserId: n.from_user,
      fromName: n.from_name,
      createdAt: n.created_at,
    })),
    now,
  });
}

// Resolves a group + the caller's role ('owner' | 'admin' | 'member' | null).
async function groupRoleOf(env, groupId, userId) {
  if (groupId === null) return { group: null, role: null };
  const row = await env.DB.prepare(
    `SELECT g.id, g.name, g.code, g.owner_id, m.role AS member_role
     FROM groups g LEFT JOIN group_members m ON m.group_id = g.id AND m.user_id = ?
     WHERE g.id = ?`,
  )
    .bind(userId, groupId)
    .first();
  if (!row || !row.member_role) return { group: null, role: null };
  const role = row.owner_id === userId ? "owner" : row.member_role === "admin" ? "admin" : "member";
  return { group: row, role };
}

async function deleteGroupRows(env, groupId) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM nudges WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_messages WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_members WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM groups WHERE id = ?").bind(groupId),
  ]);
}

async function leaveGroup({ env, user, params }) {
  const groupId = toInt(params[0]);
  const { group, role } = await groupRoleOf(env, groupId, user.id);
  if (!group || !role) return bad("Group not found.", 404);

  if (role === "owner") {
    // Ownership passes to an admin if there is one, otherwise the earliest joined member.
    const next = await env.DB.prepare(
      `SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ?
       ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at ASC, user_id ASC LIMIT 1`,
    )
      .bind(groupId, user.id)
      .first();
    if (next) {
      await env.DB.batch([
        env.DB.prepare("UPDATE groups SET owner_id = ? WHERE id = ?").bind(next.user_id, groupId),
        env.DB.prepare("UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").bind(
          groupId,
          next.user_id,
        ),
        env.DB.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").bind(groupId, user.id),
        env.DB.prepare("DELETE FROM nudges WHERE group_id = ? AND (from_user = ? OR to_user = ?)").bind(
          groupId,
          user.id,
          user.id,
        ),
      ]);
      return json({ ok: true, deleted: false, transferredTo: next.user_id, now: Date.now() });
    }
    await deleteGroupRows(env, groupId);
    return json({ ok: true, deleted: true, now: Date.now() });
  }

  await env.DB.batch([
    env.DB.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").bind(groupId, user.id),
    env.DB.prepare("DELETE FROM nudges WHERE group_id = ? AND (from_user = ? OR to_user = ?)").bind(
      groupId,
      user.id,
      user.id,
    ),
  ]);
  return json({ ok: true, deleted: false, now: Date.now() });
}

// RBAC: remove a member (site admin can remove anyone; owner can remove anyone but themself;
// group admins can remove any non-owner member; the owner is protected from non-site-admins).
async function kickGroupMember({ env, user, params, request }) {
  const groupId = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const targetId = toInt(body.userId);
  if (targetId === null) return bad("Pick a member to remove.");
  const isSiteAdmin = user.role === "admin";
  const { group, role } = await groupRoleOf(env, groupId, user.id);
  if (!group) return bad("Group not found.", 404);
  if (!isSiteAdmin && !role) return bad("Group not found or you're not a member.", 404);
  const effectiveRole = isSiteAdmin ? "owner" : role;
  if (effectiveRole !== "owner" && effectiveRole !== "admin") {
    return forbidden("Only the group owner or an admin can remove members.");
  }
  if (targetId === user.id) return bad("Use Leave group to remove yourself.");
  const target = await env.DB.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, targetId)
    .first();
  if (!target) return bad("That person isn't in this group.", 404);
  if (group.owner_id === targetId && !isSiteAdmin) {
    return bad("The group owner can't be removed. Transfer ownership first.", 409);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").bind(groupId, targetId),
    env.DB.prepare("DELETE FROM nudges WHERE group_id = ? AND (from_user = ? OR to_user = ?)").bind(
      groupId,
      targetId,
      targetId,
    ),
  ]);
  return json({ ok: true, removed: targetId, now: Date.now() });
}

// RBAC: promote a member to group admin or demote an admin back to member (owner only).
async function setGroupMemberRole({ env, user, params, request }) {
  const groupId = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const targetId = toInt(body.userId);
  const newRole = body.role;
  if (targetId === null) return bad("Pick a member.");
  if (newRole !== "admin" && newRole !== "member") return bad("Role must be admin or member.");
  const isSiteAdmin = user.role === "admin";
  const { group, role } = await groupRoleOf(env, groupId, user.id);
  if (!group) return bad("Group not found.", 404);
  if (!isSiteAdmin && !role) return bad("Group not found or you're not a member.", 404);
  if (!isSiteAdmin && role !== "owner") return forbidden("Only the group owner can change member roles.");
  if (targetId === user.id) return bad("You can't change your own role. Transfer ownership instead.");
  const target = await env.DB.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, targetId)
    .first();
  if (!target) return bad("That person isn't in this group.", 404);
  if (group.owner_id === targetId) return bad("The owner's role can't be changed.", 409);
  await env.DB.prepare("UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?")
    .bind(newRole, groupId, targetId)
    .run();
  return json({ ok: true, userId: targetId, role: newRole, now: Date.now() });
}

// RBAC: hand the group to another member; the previous owner stays on as a group admin.
async function transferGroupOwnership({ env, user, params, request }) {
  const groupId = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const newOwnerId = toInt(body.userId);
  const isSiteAdmin = user.role === "admin";
  const { group, role } = await groupRoleOf(env, groupId, user.id);
  if (!group) return bad("Group not found.", 404);
  if (!isSiteAdmin && !role) return bad("Group not found or you're not a member.", 404);
  if (!isSiteAdmin && role !== "owner") return forbidden("Only the group owner can transfer ownership.");
  if (newOwnerId === null || newOwnerId === user.id) return bad("Pick another member to become the new owner.");
  const target = await env.DB.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, newOwnerId)
    .first();
  if (!target) return bad("That person isn't in this group.", 404);
  await env.DB.batch([
    env.DB.prepare("UPDATE groups SET owner_id = ? WHERE id = ?").bind(newOwnerId, groupId),
    env.DB.prepare("UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").bind(
      groupId,
      newOwnerId,
    ),
    env.DB.prepare("UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?").bind(groupId, user.id),
  ]);
  return json({ ok: true, ownerId: newOwnerId, now: Date.now() });
}

// ---------------------------------------------------------------------------
// Group chat: 10 messages/min for plain members; group/site admins are unlimited.
// ---------------------------------------------------------------------------

async function chatAccess(env, groupId, user) {
  const group = await env.DB.prepare("SELECT id, owner_id FROM groups WHERE id = ?").bind(groupId).first();
  if (!group) return { group: null, role: null, canPost: false };
  const member = await env.DB.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, user.id)
    .first();
  const isSiteAdmin = user.role === "admin";
  const role = isSiteAdmin || group.owner_id === user.id
    ? "owner"
    : member && member.role === "admin"
      ? "admin"
      : member
        ? "member"
        : null;
  return { group, role, isSiteAdmin, canPost: Boolean(role) };
}

async function getGroupMessages({ env, user, params, url }) {
  const groupId = toInt(params[0]);
  const access = await chatAccess(env, groupId, user);
  if (!access.canPost) return bad("Group not found or you're not a member.", 404);
  const before = toInt(url.searchParams.get("before"));
  const limit = clampInt(url.searchParams.get("limit"), 1, 100, 50);
  const base = `SELECT m.id, m.user_id, m.body, m.created_at, u.display_name, u.avatar, u.username
                FROM group_messages m JOIN users u ON u.id = m.user_id
                WHERE m.group_id = ?`;
  const rows = before
    ? await env.DB.prepare(`${base} AND m.id < ? ORDER BY m.id DESC LIMIT ?`).bind(groupId, before, limit).all()
    : await env.DB.prepare(`${base} ORDER BY m.id DESC LIMIT ?`).bind(groupId, limit).all();
  const messages = (rows.results || []).reverse().map((m) => ({
    id: m.id,
    userId: m.user_id,
    username: m.username,
    displayName: m.display_name,
    avatar: m.avatar || "",
    body: m.body,
    createdAt: m.created_at,
  }));
  return json({
    messages,
    chatLimit: rateLimits(env).chat,
    canBypassLimit: access.role === "owner" || access.role === "admin",
    now: Date.now(),
  });
}

async function postGroupMessage({ env, user, params, request }) {
  const groupId = toInt(params[0]);
  const access = await chatAccess(env, groupId, user);
  if (!access.canPost) return bad("Group not found or you're not a member.", 404);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const text = String(body.text || "").trim();
  if (!text) return bad("Write a message first.");
  if (text.length > 500) return bad("Message must be 500 characters or fewer.");
  // Group owners/admins and site admins have no message limit.
  if (access.role !== "owner" && access.role !== "admin") {
    const rl = await consumeRateLimit(env, `chat:group:${groupId}:user:${user.id}`, rateLimits(env).chat);
    if (!rl.allowed) return rateLimited(rl);
  }
  const now = Date.now();
  const res = await env.DB.prepare("INSERT INTO group_messages (group_id, user_id, body, created_at) VALUES (?, ?, ?, ?)")
    .bind(groupId, user.id, text, now)
    .run();
  return json(
    {
      message: {
        id: res.meta.last_row_id,
        userId: user.id,
        username: user.username,
        displayName: user.display_name,
        avatar: user.avatar || "",
        body: text,
        createdAt: now,
      },
      now,
    },
    201,
  );
}

// ---------------------------------------------------------------------------
// Reports (any signed-in user; site admins review and act on them)
// ---------------------------------------------------------------------------

async function createReport({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const targetType = body.targetType;
  if (!["user", "group", "message"].includes(targetType)) return bad("Invalid report type.");
  const targetId = toInt(body.targetId);
  if (targetId === null) return bad("Invalid report target.");
  const reason = String(body.reason || "").trim();
  if (reason.length < 3 || reason.length > 300) return bad("Give a reason (3–300 characters).");
  const table = targetType === "user" ? "users" : targetType === "group" ? "groups" : "group_messages";
  const target = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(targetId).first();
  if (!target) return bad("Reported item not found.", 404);
  const dup = await env.DB.prepare(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'",
  )
    .bind(user.id, targetType, targetId)
    .first();
  if (dup) return json({ ok: true, alreadyReported: true, id: dup.id });
  const now = Date.now();
  const res = await env.DB.prepare(
    "INSERT INTO reports (reporter_id, target_type, target_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)",
  )
    .bind(user.id, targetType, targetId, reason, now)
    .run();
  return json({ ok: true, id: res.meta.last_row_id }, 201);
}

async function listReports({ env, url }) {
  const status = url.searchParams.get("status") === "resolved" ? "resolved" : "open";
  const { results } = await env.DB.prepare(
    `SELECT r.*, u.username AS reporter_name
     FROM reports r JOIN users u ON u.id = r.reporter_id
     WHERE r.status = ? ORDER BY r.id DESC LIMIT 100`,
  )
    .bind(status)
    .all();
  return json({ reports: results || [] });
}

async function resolveReport({ env, user, params, request }) {
  const reportId = toInt(params[0]);
  if (reportId === null) return bad("Invalid report id.");
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const action = body.action === "delete" ? "delete" : "dismiss";
  const row = await env.DB.prepare("SELECT * FROM reports WHERE id = ?").bind(reportId).first();
  if (!row) return bad("Report not found.", 404);
  if (action === "delete") {
    if (row.target_type === "message") {
      await env.DB.prepare("DELETE FROM group_messages WHERE id = ?").bind(row.target_id).run();
    } else if (row.target_type === "group") {
      await deleteGroupRows(env, row.target_id);
    } else if (row.target_type === "user" && row.target_id !== user.id) {
      const owned = await env.DB.prepare("SELECT id FROM groups WHERE owner_id = ?").bind(row.target_id).all();
      for (const g of owned.results) await deleteGroupRows(env, g.id);
      await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(row.target_id).run();
    }
  }
  await env.DB.prepare("UPDATE reports SET status = 'resolved', resolved_at = ? WHERE id = ?")
    .bind(Date.now(), reportId)
    .run();
  return json({ ok: true, action, now: Date.now() });
}

// ---------------------------------------------------------------------------
// Admin-only: full user management (list, inspect, edit, reset password, delete)
// ---------------------------------------------------------------------------

const ADMIN_USER_SELECT = `SELECT u.id, u.username, u.display_name, u.email, u.google_sub, u.password_hash,
    u.category, u.nudges_enabled, u.coins, u.avatar, u.role, u.created_at,
    (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions,
    (SELECT COUNT(*) FROM group_members gm WHERE gm.user_id = u.id) AS group_count,
    (SELECT COALESCE(SUM(CASE WHEN ss.ended_at IS NOT NULL THEN ss.ended_at - ss.started_at ELSE 0 END), 0)
       FROM study_sessions ss WHERE ss.user_id = u.id) AS study_ms
  FROM users u`;

function mapAdminUser(r) {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    email: r.email || null,
    category: r.category,
    nudgesEnabled: Boolean(r.nudges_enabled),
    coins: Number(r.coins || 0),
    avatar: r.avatar || "",
    role: r.role === "admin" ? "admin" : "user",
    createdAt: Number(r.created_at || 0),
    activeSessions: Number(r.active_sessions || 0),
    groupCount: Number(r.group_count || 0),
    studySeconds: Math.max(0, Math.round(Number(r.study_ms || 0) / 1000)),
    hasGoogle: Boolean(r.google_sub),
    hasPassword: Boolean(r.password_hash),
  };
}

async function adminListUsers({ env, url }) {
  const now = Date.now();
  const q = String(url.searchParams.get("q") || "").trim().slice(0, 40);
  const limit = clampInt(url.searchParams.get("limit"), 1, 200, 200);
  let rows;
  if (q) {
    const pat = likeContains(q);
    const res = await env.DB.prepare(
      `${ADMIN_USER_SELECT} WHERE u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' ORDER BY u.id ASC LIMIT ?`,
    )
      .bind(now, pat, pat, limit)
      .all();
    rows = res.results;
  } else {
    const res = await env.DB.prepare(`${ADMIN_USER_SELECT} ORDER BY u.id ASC LIMIT ?`).bind(now, limit).all();
    rows = res.results;
  }
  const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first();
  return json({ users: (rows || []).map(mapAdminUser), total: Number(total.n || 0), queried: q, now });
}

async function adminGetUser({ env, params }) {
  const id = toInt(params[0]);
  if (id === null) return bad("Invalid user id.");
  const now = Date.now();
  const row = await env.DB.prepare(`${ADMIN_USER_SELECT} WHERE u.id = ?`).bind(now, id).first();
  if (!row) return bad("User not found.", 404);
  const groups = await env.DB.prepare(
    `SELECT g.id, g.name, g.code, g.owner_id, g.member_limit,
       (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS member_count
     FROM groups g JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = ? ORDER BY g.id ASC`,
  )
    .bind(id)
    .all();
  const msgCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM group_messages WHERE user_id = ?").bind(id).first();
  const unlocked = await env.DB.prepare("SELECT avatar_id FROM user_avatars WHERE user_id = ? ORDER BY unlocked_at ASC")
    .bind(id)
    .all();
  return json({
    user: mapAdminUser(row),
    groups: (groups.results || []).map((g) => ({
      id: g.id,
      name: g.name,
      code: g.code,
      memberCount: Number(g.member_count || 0),
      isOwner: g.owner_id === id,
    })),
    messageCount: Number(msgCount.n || 0),
    ownedAvatars: (unlocked.results || []).map((a) => a.avatar_id),
    now,
  });
}

async function adminUpdateUser({ env, user, params, request }) {
  const targetId = toInt(params[0]);
  if (targetId === null) return bad("Invalid user id.");
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const target = await env.DB.prepare("SELECT id, username, role, avatar FROM users WHERE id = ?").bind(targetId).first();
  if (!target) return bad("User not found.", 404);
  const isAdminTarget = target.role === "admin";
  if (body.role !== undefined && body.role !== (isAdminTarget ? "admin" : "user")) {
    return bad("Admin roles can't be changed here.", 403);
  }

  const sets = [];
  const binds = [];
  if (body.username !== undefined) {
    const username = String(body.username).trim();
    if (!USERNAME_RE.test(username)) return bad("Username must be 3–20 characters: letters, numbers or underscores.");
    if (isAdminTarget && username !== target.username) return bad("The admin username can't be changed.", 403);
    if (username.toLowerCase() !== String(target.username).toLowerCase()) {
      if (await isBlockedUsername(env, username)) return bad("That username is blocked.", 409);
      const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND id <> ?")
        .bind(username, targetId)
        .first();
      if (taken) return bad("That username is taken. Try another.", 409);
    }
    sets.push("username = ?");
    binds.push(username);
  }
  if (body.displayName !== undefined) {
    const name = String(body.displayName).trim();
    if (name.length < 1 || name.length > 30) return bad("Display name must be 1–30 characters.");
    sets.push("display_name = ?");
    binds.push(name);
  }
  if (body.category !== undefined) {
    if (!CATEGORY_IDS.has(body.category)) return bad("Unknown category.");
    sets.push("category = ?");
    binds.push(body.category);
  }
  if (body.coins !== undefined) {
    const coins = toInt(body.coins);
    if (coins === null || coins < 0 || coins > 1000000000) {
      return bad("Coins must be a whole number between 0 and 1,000,000,000.");
    }
    sets.push("coins = ?");
    binds.push(coins);
  }
  if (body.avatar !== undefined) {
    const avatar = String(body.avatar || "").trim();
    if (avatar && !AVATAR_BY_ID.has(avatar)) return bad("Avatar not found.");
    sets.push("avatar = ?");
    binds.push(avatar);
  }
  if (body.nudgesEnabled !== undefined) {
    sets.push("nudges_enabled = ?");
    binds.push(body.nudgesEnabled ? 1 : 0);
  }
  let passwordChanged = false;
  if (body.password !== undefined && body.password !== null && body.password !== "") {
    const pw = String(body.password);
    if (pw.length < 6 || pw.length > 100) return bad("Password must be 6–100 characters.");
    const { hash, salt } = await hashPassword(pw);
    sets.push("password_hash = ?", "salt = ?");
    binds.push(hash, salt);
    passwordChanged = true;
  }
  const revokeSessions = passwordChanged || body.signOutAll === true;
  if (sets.length === 0 && !revokeSessions) return bad("Nothing to update.");

  if (sets.length) {
    binds.push(targetId);
    try {
      await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`)
        .bind(...binds)
        .run();
    } catch (err) {
      if (String(err && err.message ? err.message : err).includes("UNIQUE")) {
        return bad("That username is taken. Try another.", 409);
      }
      throw err;
    }
  }
  if (body.avatar) {
    // Admin-granted avatar: mark it owned so the user keeps it after equip.
    await env.DB.prepare("INSERT OR IGNORE INTO user_avatars (user_id, avatar_id, unlocked_at) VALUES (?, ?, ?)")
      .bind(targetId, String(body.avatar), Date.now())
      .run();
  }
  let sessionsRevoked = 0;
  if (revokeSessions) {
    const currentToken = targetId === user.id ? readSessionToken(request) : null;
    const res = currentToken
      ? await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token <> ?").bind(targetId, currentToken).run()
      : await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
    sessionsRevoked = res.meta.changes || 0;
  }
  const updated = await env.DB.prepare(`${ADMIN_USER_SELECT} WHERE u.id = ?`).bind(Date.now(), targetId).first();
  return json({ ok: true, user: mapAdminUser(updated), sessionsRevoked, now: Date.now() });
}

// ---------------------------------------------------------------------------
// Admin-only: delete any user; manage the blocked-username list
// ---------------------------------------------------------------------------

async function deleteUser({ env, user, params }) {
  const targetId = toInt(params[0]);
  if (targetId === null) return bad("Invalid user id.");
  if (targetId === user.id) return bad("You can't delete your own account.", 400);
  const row = await env.DB.prepare("SELECT id, role FROM users WHERE id = ?").bind(targetId).first();
  if (!row) return bad("User not found.", 404);
  if (row.role === "admin") return bad("Admin accounts can't be deleted.", 403);
  // groups.owner_id has no ON DELETE action, so remove groups this user owns first.
  const owned = await env.DB.prepare("SELECT id FROM groups WHERE owner_id = ?").bind(targetId).all();
  for (const g of owned.results) await deleteGroupRows(env, g.id);
  // Other user_id references (sessions, subjects, study_sessions, todos, trackers,
  // tracker_logs, user_avatars, ad_sessions, group_members, nudges) cascade on delete.
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(targetId).run();
  return json({ ok: true, deleted: true, now: Date.now() });
}

async function listBlockedUsernames({ env }) {
  const rows = await env.DB.prepare("SELECT name FROM blocked_usernames ORDER BY name").all();
  return json({ names: rows.results.map((r) => r.name) });
}

async function setBlockedUsernames({ env, request }) {
  const body = await readJson(request);
  if (!body || !Array.isArray(body.names)) return bad("Expected { names: [...] }.");
  const names = [...new Set(body.names.map((n) => String(n).trim().toLowerCase()).filter(Boolean))];
  await env.DB.batch([
    env.DB.prepare("DELETE FROM blocked_usernames"),
    ...names.map((n) => env.DB.prepare("INSERT OR IGNORE INTO blocked_usernames (name) VALUES (?)").bind(n)),
  ]);
  return json({ ok: true, names, now: Date.now() });
}

async function removeBlockedUsername({ env, params }) {
  const name = String(params[0] || "").trim().toLowerCase();
  if (!name) return bad("Invalid username.");
  await env.DB.prepare("DELETE FROM blocked_usernames WHERE name = ?").bind(name).run();
  return json({ ok: true, removed: name, now: Date.now() });
}

async function deleteGroup({ env, user, params }) {
  const groupId = toInt(params[0]);
  if (groupId === null) return bad("Invalid group id.");
  // Admins can delete any group, even ones they don't belong to.
  if (user.role === "admin") {
    const g = await env.DB.prepare("SELECT id FROM groups WHERE id = ?").bind(groupId).first();
    if (!g) return bad("Group not found.", 404);
    await deleteGroupRows(env, groupId);
    return json({ ok: true, deleted: true, now: Date.now() });
  }
  const { group, role } = await groupRoleOf(env, groupId, user.id);
  if (!group || !role) return bad("Group not found or you're not a member.", 404);
  if (role !== "owner") return forbidden("Only the group owner can delete the group.");
  await deleteGroupRows(env, groupId);
  return json({ ok: true, deleted: true, now: Date.now() });
}

async function nudgeMember({ env, user, params, request }) {
  const groupId = toInt(params[0]);
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const toUserId = toInt(body.toUserId);
  if (toUserId === null) return bad("Pick a member to nudge.");
  if (toUserId === user.id) return bad("You can't nudge yourself — just start a timer!");
  if (!(await requireMembership(env, groupId, user.id))) return bad("Group not found.", 404);
  if (!(await requireMembership(env, groupId, toUserId))) return bad("That person isn't in this group.", 404);

  const target = await env.DB.prepare("SELECT id, display_name, nudges_enabled FROM users WHERE id = ?")
    .bind(toUserId)
    .first();
  if (!target) return bad("Member not found.", 404);
  if (!target.nudges_enabled) return bad(`${target.display_name} has nudges turned off.`, 403);

  const now = Date.now();
  const active = await env.DB.prepare(
    "SELECT id, last_heartbeat FROM study_sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1",
  )
    .bind(toUserId)
    .first();
  if (active && now - active.last_heartbeat <= ACTIVE_FRESH_MS) {
    return bad(`${target.display_name} is already studying — no nudge needed!`, 409);
  }

  const last = await env.DB.prepare(
    "SELECT MAX(created_at) AS last_at FROM nudges WHERE group_id = ? AND from_user = ? AND to_user = ?",
  )
    .bind(groupId, user.id, toUserId)
    .first();
  if (last && last.last_at) {
    const left = last.last_at + NUDGE_COOLDOWN_MS - now;
    if (left > 0) {
      const mins = Math.ceil(left / 60000);
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      const pretty = hrs > 0 ? `${hrs}h ${rem}m` : `${mins}m`;
      return bad(`You can nudge ${target.display_name} again in ${pretty}.`, 429);
    }
  }

  const res = await env.DB.prepare("INSERT INTO nudges (group_id, from_user, to_user, created_at) VALUES (?, ?, ?, ?)")
    .bind(groupId, user.id, toUserId, now)
    .run();
  return json({ ok: true, id: res.meta.last_row_id, message: `Nudge sent to ${target.display_name} 👋` });
}

// --- Ranking ----------------------------------------------------------------

// Leaderboard: one aggregate query for page rows + one for total/me (no per-user subqueries).
const LEADERBOARD_CTE = `WITH ended AS (
     SELECT user_id, SUM(ended_at - started_at) AS seconds FROM study_sessions
     WHERE day_key = ? AND ended_at IS NOT NULL GROUP BY user_id
   ), running AS (
     SELECT user_id, SUM(MIN(? - started_at, ?)) AS seconds FROM study_sessions
     WHERE day_key = ? AND ended_at IS NULL AND started_at < ? GROUP BY user_id
   ), totals AS (
     SELECT u.id, u.display_name, u.username, u.category, u.avatar,
            COALESCE(e.seconds, 0) + COALESCE(r.seconds, 0) AS seconds
     FROM users u
     LEFT JOIN ended e ON e.user_id = u.id
     LEFT JOIN running r ON r.user_id = u.id
     WHERE (? = 'all' OR u.category = ?)
   ), ranked AS (
     SELECT id, display_name, username, category, avatar, seconds,
            ROW_NUMBER() OVER (ORDER BY seconds DESC, id ASC) AS pos
     FROM totals WHERE seconds > 0
   )`;
const LEADERBOARD_PAGE_SQL = `${LEADERBOARD_CTE}
  SELECT id, display_name, username, category, avatar, seconds, pos
  FROM ranked WHERE pos > ? AND pos <= ? ORDER BY pos ASC`;
const LEADERBOARD_META_SQL = `${LEADERBOARD_CTE}
  SELECT (SELECT COUNT(*) FROM ranked) AS total,
         (SELECT pos FROM ranked WHERE id = ?) AS me_pos,
         (SELECT seconds FROM ranked WHERE id = ?) AS me_seconds`;

async function leaderboard({ env, user, url }) {
  const day = url.searchParams.get("day");
  const category = url.searchParams.get("category") || "all";
  if (!isValidDayKey(day)) return bad("Invalid day.");
  if (category !== "all" && !CATEGORY_IDS.has(category)) return bad("Unknown category.");
  const limit = clampInt(url.searchParams.get("limit"), 1, 100, 50);
  const offset = clampInt(url.searchParams.get("offset"), 0, 1000000, 0);

  await closeStaleForAll(env);
  const now = Date.now();
  const cteBinds = [day, now, MAX_SESSION_MS, day, now, category, category];

  const pageRes = await env.DB.prepare(LEADERBOARD_PAGE_SQL)
    .bind(...cteBinds, offset, offset + limit)
    .all();
  const meta = await env.DB.prepare(LEADERBOARD_META_SQL).bind(...cteBinds, user.id, user.id).first();

  const rows = (pageRes.results || []).map((r) => ({
    rank: r.pos,
    userId: r.id,
    displayName: r.display_name,
    username: r.username,
    avatar: r.avatar || "",
    category: r.category,
    seconds: Math.max(0, Math.round(r.seconds / 1000)),
    isMe: r.id === user.id,
  }));
  const total = Number(meta && meta.total ? meta.total : 0);
  const me =
    meta && meta.me_pos != null
      ? {
          rank: Number(meta.me_pos),
          userId: user.id,
          displayName: user.display_name,
          username: user.username,
          avatar: user.avatar || "",
          category: user.category,
          seconds: Math.max(0, Math.round(Number(meta.me_seconds || 0) / 1000)),
          isMe: true,
        }
      : null;
  return json({
    day,
    category,
    rows,
    me,
    total,
    limit,
    offset,
    hasMore: offset + rows.length < total,
    now,
  });
}

// --- Avatars & coins --------------------------------------------------------

async function avatarsOverview({ env, user }) {
  // One query instead of two: wallet + owned avatars in a single row.
  const u = await env.DB.prepare(
    `SELECT u.coins, u.avatar, GROUP_CONCAT(ua.avatar_id) AS owned_ids
     FROM users u LEFT JOIN user_avatars ua ON ua.user_id = u.id
     WHERE u.id = ? GROUP BY u.id`,
  )
    .bind(user.id)
    .first();
  return json({
    coins: u ? Number(u.coins || 0) : 0,
    avatar: (u && u.avatar) || "",
    owned: u && u.owned_ids ? String(u.owned_ids).split(",").filter(Boolean) : [],
    avatars: AVATARS,
    rarities: RARITIES,
    now: Date.now(),
  });
}

async function unlockAvatar({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const id = String(body.id || "");
  const av = AVATAR_BY_ID.get(id);
  if (!av) return bad("Avatar not found.", 404);
  const rarity = RARITY_BY_ID.get(av.rarity);
  const price = rarity.price;

  const owned = await env.DB.prepare("SELECT 1 AS ok FROM user_avatars WHERE user_id = ? AND avatar_id = ?")
    .bind(user.id, id)
    .first();
  if (owned) return bad("You already own this avatar.", 409);

  const u = await env.DB.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first();
  const coins = u ? Number(u.coins || 0) : 0;
  if (coins < price) {
    const need = price - coins;
    return json(
      {
        error: `You need ${need} more coin${need === 1 ? "" : "s"} to unlock ${av.name}. Watch an ad to earn one.`,
        code: "NOT_ENOUGH_COINS",
        need,
        coins,
      },
      402,
    );
  }

  const now = Date.now();
  const upd = await env.DB.prepare("UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?")
    .bind(price, user.id, price)
    .run();
  if (!upd.meta.changes) {
    const fresh = await env.DB.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first();
    const nowCoins = fresh ? Number(fresh.coins || 0) : 0;
    const need = Math.max(1, price - nowCoins);
    return json({ error: "Not enough coins. Watch an ad to earn more.", code: "NOT_ENOUGH_COINS", need, coins: nowCoins }, 402);
  }
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO user_avatars (user_id, avatar_id, unlocked_at) VALUES (?, ?, ?)").bind(user.id, id, now),
    env.DB.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(id, user.id),
  ]);
  const after = await env.DB.prepare("SELECT coins, avatar FROM users WHERE id = ?").bind(user.id).first();
  return json({
    ok: true,
    coins: Number(after.coins || 0),
    avatar: after.avatar || "",
    id,
    message: `Unlocked ${av.name} ${av.emoji}`,
  });
}

async function equipAvatar({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const id = String(body.id ?? "");
  if (id === "") {
    await env.DB.prepare("UPDATE users SET avatar = '' WHERE id = ?").bind(user.id).run();
    return json({ ok: true, avatar: "" });
  }
  if (!AVATAR_BY_ID.has(id)) return bad("Avatar not found.", 404);
  const owned = await env.DB.prepare("SELECT 1 AS ok FROM user_avatars WHERE user_id = ? AND avatar_id = ?")
    .bind(user.id, id)
    .first();
  if (!owned) return bad("Unlock this avatar first.", 403);
  await env.DB.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(id, user.id).run();
  return json({ ok: true, avatar: id });
}

// --- Rewarded ads -----------------------------------------------------------

async function startAd({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const reason = body.reason === "avatar" || body.reason === "stop_timer" ? body.reason : null;
  if (!reason) return bad("Unknown ad request.");
  if (reason === "stop_timer") {
    await closeStaleForUser(env, user.id);
    const active = await getActiveRow(env, user.id);
    if (!active) return bad("No timer is running.", 409);
  }
  const cfg = adConfig(env);
  const provider = effectiveAdProvider(cfg);
  const watchMs = (provider === "sim" ? cfg.simSeconds : cfg.watchSeconds) * 1000;
  const now = Date.now();
  const res = await env.DB.prepare(
    "INSERT INTO ad_sessions (user_id, reason, provider, started_at, duration_ms) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(user.id, reason, provider, now, watchMs)
    .run();
  const adSessionId = res.meta.last_row_id;
  const ad = { adSessionId, reason, provider, watchMs, now };
  // Optional real-network details (AdSense ad unit / custom script tag) for the client player.
  if (provider === "adsense") {
    ad.client = cfg.client;
    ad.slot = cfg.slotRewarded || cfg.slotBanner || "";
  } else if (provider === "custom") {
    const unit = customAdUnit(cfg);
    ad.scriptUrl = unit ? unit.scriptUrl : "";
    ad.custom = unit;
  } else if (provider === "adcash") {
    ad.zoneId = cfg.acZone;
    ad.libUrl = ADCASH_LIB_URL;
  }
  return json(ad);
}

async function claimAd({ env, user, request }) {
  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const sessionId = toInt(body.adSessionId);
  if (sessionId === null) return bad("Missing ad session.");
  const row = await env.DB.prepare("SELECT * FROM ad_sessions WHERE id = ? AND user_id = ?")
    .bind(sessionId, user.id)
    .first();
  if (!row) return bad("Ad session not found.", 404);
  if (row.claimed_at) return bad("This ad reward was already claimed.", 409);
  const now = Date.now();
  if (now < row.started_at + row.duration_ms) {
    return json({ error: "Finish watching the ad to claim your reward.", code: "AD_NOT_FINISHED" }, 409);
  }
  if (now - row.started_at > AD_SESSION_TTL_MS) {
    return json({ error: "This ad expired. Please watch it again.", code: "AD_EXPIRED" }, 410);
  }

  const claimMark = await env.DB.prepare(
    "UPDATE ad_sessions SET claimed_at = ?, reward_coins = ? WHERE id = ? AND claimed_at IS NULL",
  )
    .bind(now, AD_REWARD_COINS, row.id)
    .run();
  if (!claimMark.meta.changes) return bad("This ad reward was already claimed.", 409);

  await env.DB.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").bind(AD_REWARD_COINS, user.id).run();

  let stopResult = { stopped: null, active: null };
  if (row.reason === "stop_timer") {
    await closeStaleForUser(env, user.id);
    stopResult = await performStop(env, user.id);
  }
  const u = await env.DB.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first();
  return json({
    ok: true,
    reward: AD_REWARD_COINS,
    coins: u ? Number(u.coins || 0) : 0,
    stopped: stopResult.stopped,
    active: null,
    now,
  });
}

// --- First-party traffic analytics ------------------------------------------
// Cookie-less: the SPA generates a random visitor id in localStorage and a
// per-tab session id in sessionStorage, then beacons each route change here.

function cleanAnalyticsPath(raw) {
  let s = String(raw || "").trim().slice(0, 160);
  if (!s) return "/";
  if (!s.startsWith("/")) s = "/" + s.replace(/^#?\/?/, "");
  // Collapse numeric ids (e.g. /group/12) so the path dimension stays small.
  return s.replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 160);
}

function deviceFromUa(ua) {
  const s = String(ua || "").toLowerCase();
  if (!s) return "unknown";
  if (/ipad|tablet|kindle|playbook|silk/.test(s)) return "tablet";
  if (/mobi|android|iphone|ipod|windows phone/.test(s)) return "mobile";
  return "desktop";
}

async function trackPageview({ request, env, url }) {
  const ipLimit = await consumeRateLimit(env, `pv:ip:${clientIp(request)}`, 120);
  if (!ipLimit.allowed) return rateLimited(ipLimit);

  const body = await readJson(request);
  if (!body) return bad("Invalid request body.");
  const path = cleanAnalyticsPath(body.path);
  const visitorId = String(body.visitorId || "").trim().slice(0, 64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(visitorId)) return bad("Missing visitor id.");
  const sessionId = /^[A-Za-z0-9_-]{8,64}$/.test(String(body.sessionId || "")) ? String(body.sessionId).slice(0, 64) : null;

  // External referrer only, stripped to hostname (never store full URLs/paths).
  let referrer = null;
  const refRaw = String(body.referrer || "").trim().slice(0, 400);
  if (refRaw) {
    try {
      const r = new URL(refRaw);
      if (r.hostname && r.hostname !== url.hostname && !r.hostname.endsWith(".pages.dev")) {
        referrer = r.hostname.slice(0, 120);
      }
    } catch {
      referrer = null;
    }
  }

  const token = readSessionToken(request);
  const user = token ? await findUserByToken(env, token).catch(() => null) : null;
  const cf = request.cf && typeof request.cf === "object" ? request.cf : null;
  const country = cf && cf.country ? String(cf.country).slice(0, 8) : null;
  const device = deviceFromUa(request.headers.get("user-agent"));

  await env.DB.prepare(
    "INSERT INTO page_views (path, referrer, visitor_id, session_id, user_id, country, device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(path, referrer, visitorId, sessionId, user ? user.id : null, country, device, Date.now())
    .run();
  return json({ ok: true }, 201);
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

async function adminAnalytics({ env, url }) {
  const days = clampInt(url.searchParams.get("days"), 1, 90, 7);
  const now = Date.now();
  const istNow = new Date(now + IST_OFFSET_MS);
  const todayStartIst = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS;
  const rangeStart = todayStartIst - (days - 1) * 86400000;
  // Site admins browsing their own app shouldn't inflate real-user traffic.
  const human = "(user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE role = 'admin'))";

  const totals = await env.DB.prepare(
    `SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors, COUNT(DISTINCT session_id) AS sessions FROM page_views WHERE created_at >= ? AND ${human}`,
  )
    .bind(rangeStart)
    .first();
  const today = await env.DB.prepare(
    `SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors FROM page_views WHERE created_at >= ? AND ${human}`,
  )
    .bind(todayStartIst)
    .first();
  const allTime = await env.DB.prepare(
    `SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors FROM page_views WHERE ${human}`,
  ).first();

  const dayExpr = "date((created_at + 19800000) / 1000, 'unixepoch')";
  const { results: seriesRows } = await env.DB.prepare(
    `SELECT ${dayExpr} AS day, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
     FROM page_views WHERE created_at >= ? AND ${human} GROUP BY day ORDER BY day`,
  )
    .bind(rangeStart)
    .all();
  const seriesMap = new Map((seriesRows || []).map((r) => [String(r.day), r]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(todayStartIst - i * 86400000 + IST_OFFSET_MS).toISOString().slice(0, 10);
    const r = seriesMap.get(d);
    series.push({ day: d, views: r ? Number(r.views) : 0, visitors: r ? Number(r.visitors) : 0 });
  }

  const { results: routeRows } = await env.DB.prepare(
    `SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors FROM page_views WHERE created_at >= ? AND ${human} GROUP BY path ORDER BY views DESC LIMIT 12`,
  )
    .bind(rangeStart)
    .all();
  const { results: refRows } = await env.DB.prepare(
    `SELECT referrer, COUNT(*) AS views FROM page_views WHERE created_at >= ? AND referrer IS NOT NULL AND referrer <> '' AND ${human} GROUP BY referrer ORDER BY views DESC LIMIT 8`,
  )
    .bind(rangeStart)
    .all();
  const { results: countryRows } = await env.DB.prepare(
    `SELECT COALESCE(country, '??') AS country, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors FROM page_views WHERE created_at >= ? AND ${human} GROUP BY country ORDER BY views DESC LIMIT 8`,
  )
    .bind(rangeStart)
    .all();

  const usersTotal = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first();
  const usersNew = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?").bind(rangeStart).first();

  return json({
    days,
    timezone: "IST",
    since: new Date(rangeStart).toISOString(),
    generatedAt: now,
    totals: {
      views: Number(totals.views || 0),
      visitors: Number(totals.visitors || 0),
      sessions: Number(totals.sessions || 0),
      todayViews: Number(today.views || 0),
      todayVisitors: Number(today.visitors || 0),
      allTimeViews: Number(allTime.views || 0),
      allTimeVisitors: Number(allTime.visitors || 0),
    },
    users: { total: Number(usersTotal.n || 0), new: Number(usersNew.n || 0) },
    series,
    topRoutes: (routeRows || []).map((r) => ({ path: r.path, views: Number(r.views), visitors: Number(r.visitors) })),
    referrers: (refRows || []).map((r) => ({ host: r.referrer, views: Number(r.views) })),
    countries: (countryRows || []).map((r) => ({ country: r.country, views: Number(r.views), visitors: Number(r.visitors) })),
  });
}

// --- Admin observability -----------------------------------------------------

async function adminMetrics({ env, url }) {
  const minutes = clampInt(url.searchParams.get("minutes"), 5, 1440, 60);
  const now = Date.now();
  const nowMinute = Math.floor(now / 60000);
  const sinceMinute = nowMinute - minutes + 1;
  const { results } = await env.DB.prepare(
    "SELECT minute, route, status_class, bucket, count FROM request_metrics WHERE minute >= ? ORDER BY minute ASC",
  )
    .bind(sinceMinute)
    .all();

  const overall = new Map();
  const routeMap = new Map();
  const seriesMap = new Map();
  let requests = 0;
  let clientErrors = 0;
  let serverErrors = 0;
  let errors = 0;
  for (const r of results || []) {
    const count = Number(r.count || 0);
    const bucket = Number(r.bucket);
    const statusClass = String(r.status_class || "2xx");
    const isErr = statusClass === "4xx" || statusClass === "5xx";
    requests += count;
    if (statusClass === "4xx") {
      clientErrors += count;
      errors += count;
    }
    if (statusClass === "5xx") {
      serverErrors += count;
      errors += count;
    }
    overall.set(bucket, (overall.get(bucket) || 0) + count);

    let rt = routeMap.get(r.route);
    if (!rt) {
      rt = { route: r.route, requests: 0, errors: 0, hist: new Map() };
      routeMap.set(r.route, rt);
    }
    rt.requests += count;
    if (isErr) rt.errors += count;
    rt.hist.set(bucket, (rt.hist.get(bucket) || 0) + count);

    let sm = seriesMap.get(r.minute);
    if (!sm) {
      sm = { minute: Number(r.minute), requests: 0, errors: 0, hist: new Map() };
      seriesMap.set(r.minute, sm);
    }
    sm.requests += count;
    if (isErr) sm.errors += count;
    sm.hist.set(bucket, (sm.hist.get(bucket) || 0) + count);
  }

  const byRoute = [...routeMap.values()]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 25)
    .map((rt) => ({
      route: rt.route,
      requests: rt.requests,
      errors: rt.errors,
      latencyMs: histogramPercentiles(rt.hist),
    }));
  const series = [...seriesMap.values()]
    .sort((a, b) => a.minute - b.minute)
    .map((m) => ({
      minute: m.minute,
      at: new Date(m.minute * 60000).toISOString(),
      requests: m.requests,
      errors: m.errors,
      ...histogramPercentiles(m.hist),
    }));

  return json({
    windowMinutes: minutes,
    since: new Date(sinceMinute * 60000).toISOString(),
    until: new Date(now).toISOString(),
    requests,
    errors,
    clientErrors,
    serverErrors,
    errorRate: requests ? Math.round((errors / requests) * 10000) / 10000 : 0,
    rps: Math.round((requests / (minutes * 60)) * 1000) / 1000,
    latencyMs: { ...histogramPercentiles(overall), unit: "ms", method: "histogram upper-bound bucket" },
    byRoute,
    series,
    generatedAt: now,
    now,
  });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const ROUTES = [
  { method: "GET", pattern: /^\/api\/health$/, handler: health, public: true },
  { method: "GET", pattern: /^\/api\/config$/, handler: getConfig, public: true },
  { method: "POST", pattern: /^\/api\/auth\/signup$/, handler: signup, public: true, authLimit: true },
  { method: "POST", pattern: /^\/api\/auth\/login$/, handler: login, public: true, authLimit: true },
  { method: "POST", pattern: /^\/api\/auth\/logout$/, handler: logout, public: true },
  { method: "GET", pattern: /^\/api\/auth\/google$/, handler: googleStart, public: true },
  { method: "GET", pattern: /^\/api\/auth\/google\/callback$/, handler: googleCallback, public: true },
  { method: "GET", pattern: /^\/api\/me$/, handler: me },
  { method: "PATCH", pattern: /^\/api\/me$/, handler: updateMe },

  { method: "GET", pattern: /^\/api\/subjects$/, handler: listSubjects },
  { method: "POST", pattern: /^\/api\/subjects$/, handler: createSubject },
  { method: "PATCH", pattern: /^\/api\/subjects\/(\d+)$/, handler: updateSubject },
  { method: "DELETE", pattern: /^\/api\/subjects\/(\d+)$/, handler: deleteSubject },

  { method: "GET", pattern: /^\/api\/active$/, handler: getActive },
  { method: "POST", pattern: /^\/api\/timer\/start$/, handler: startTimer },
  { method: "POST", pattern: /^\/api\/timer\/heartbeat$/, handler: heartbeat },
  { method: "POST", pattern: /^\/api\/timer\/stop$/, handler: stopTimer },
  { method: "POST", pattern: /^\/api\/sessions$/, handler: addManualSession },
  { method: "GET", pattern: /^\/api\/sessions$/, handler: listSessions },
  { method: "GET", pattern: /^\/api\/stats$/, handler: getStats },

  { method: "GET", pattern: /^\/api\/todos$/, handler: listTodos },
  { method: "POST", pattern: /^\/api\/todos$/, handler: createTodo },
  { method: "POST", pattern: /^\/api\/todos\/carry$/, handler: carryTodos },
  { method: "PATCH", pattern: /^\/api\/todos\/(\d+)$/, handler: updateTodo },
  { method: "DELETE", pattern: /^\/api\/todos\/(\d+)$/, handler: deleteTodo },

  { method: "GET", pattern: /^\/api\/trackers$/, handler: listTrackers },
  { method: "POST", pattern: /^\/api\/trackers$/, handler: createTracker },
  { method: "PATCH", pattern: /^\/api\/trackers\/(\d+)$/, handler: updateTracker },
  { method: "DELETE", pattern: /^\/api\/trackers\/(\d+)$/, handler: deleteTracker },
  { method: "POST", pattern: /^\/api\/trackers\/(\d+)\/increment$/, handler: incrementTracker },

  { method: "GET", pattern: /^\/api\/groups$/, handler: listGroups },
  { method: "POST", pattern: /^\/api\/groups$/, handler: createGroup },
  { method: "POST", pattern: /^\/api\/groups\/join$/, handler: joinGroup },
  { method: "GET", pattern: /^\/api\/groups\/(\d+)$/, handler: getGroup },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/leave$/, handler: leaveGroup },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/nudge$/, handler: nudgeMember },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/kick$/, handler: kickGroupMember },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/role$/, handler: setGroupMemberRole },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/transfer$/, handler: transferGroupOwnership },
  { method: "DELETE", pattern: /^\/api\/groups\/(\d+)$/, handler: deleteGroup },
  { method: "GET", pattern: /^\/api\/groups\/(\d+)\/messages$/, handler: getGroupMessages },
  { method: "POST", pattern: /^\/api\/groups\/(\d+)\/messages$/, handler: postGroupMessage },
  { method: "POST", pattern: /^\/api\/reports$/, handler: createReport },

  { method: "GET", pattern: /^\/api\/leaderboard$/, handler: leaderboard },

  { method: "GET", pattern: /^\/api\/avatars$/, handler: avatarsOverview },
  { method: "POST", pattern: /^\/api\/avatars\/unlock$/, handler: unlockAvatar },
  { method: "POST", pattern: /^\/api\/avatars\/equip$/, handler: equipAvatar },
  { method: "POST", pattern: /^\/api\/ads\/start$/, handler: startAd },
  { method: "POST", pattern: /^\/api\/ads\/claim$/, handler: claimAd },

  { method: "POST", pattern: /^\/api\/analytics\/pageview$/, handler: trackPageview, public: true },

  { method: "GET", pattern: /^\/api\/admin\/metrics$/, handler: adminMetrics, admin: true },
  { method: "GET", pattern: /^\/api\/admin\/analytics$/, handler: adminAnalytics, admin: true },

  // Admin-only: full user management, blocked-username list.
  { method: "GET", pattern: /^\/api\/admin\/users$/, handler: adminListUsers, admin: true },
  { method: "GET", pattern: /^\/api\/admin\/users\/(\d+)$/, handler: adminGetUser, admin: true },
  { method: "PATCH", pattern: /^\/api\/admin\/users\/(\d+)$/, handler: adminUpdateUser, admin: true },
  { method: "DELETE", pattern: /^\/api\/users\/(\d+)$/, handler: deleteUser, admin: true },
  { method: "GET", pattern: /^\/api\/admin\/blocklist$/, handler: listBlockedUsernames, admin: true },
  { method: "PUT", pattern: /^\/api\/admin\/blocklist$/, handler: setBlockedUsernames, admin: true },
  { method: "DELETE", pattern: /^\/api\/admin\/blocklist\/(\w+)$/, handler: removeBlockedUsername, admin: true },
  { method: "GET", pattern: /^\/api\/admin\/reports$/, handler: listReports, admin: true },
  { method: "POST", pattern: /^\/api\/admin\/reports\/(\d+)\/resolve$/, handler: resolveReport, admin: true },
];

// Runs the matched route with auth, RBAC, rate limiting and idempotency applied.
async function dispatchApi(request, env, url, pathname, meta, logCtx) {
  let matched = null;
  let params = [];
  for (const route of ROUTES) {
    if (route.method !== request.method) continue;
    const m = route.pattern.exec(pathname);
    if (m) {
      matched = route;
      params = m.slice(1);
      break;
    }
  }
  if (!matched) return bad("Not found.", 404);
  // Normalised route label for logs/metrics (numeric ids collapse to :id).
  logCtx.route = `${request.method} ${pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`;

  const limits = rateLimits(env);
  const isAuthAttempt = matched.authLimit === true || pathname === "/api/auth/google/callback";
  if (isAuthAttempt) {
    const rl = await consumeRateLimit(env, `auth:ip:${clientIp(request)}`, limits.auth);
    if (!rl.allowed) return rateLimited(rl);
  }

  const user = matched.public ? null : await findUserByToken(env, readSessionToken(request));
  if (!matched.public && !user) return bad("Please sign in first.", 401);
  if (user) logCtx.userId = user.id;

  // RBAC: site-admin routes require users.role = 'admin'.
  if (matched.admin && (!user || user.role !== "admin")) {
    return forbidden("Admin access required.");
  }

  if (request.method === "POST" || request.method === "PATCH") {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) return bad("Expected a JSON request body.", 415);
  }

  // Per-user budgets: every write, plus a tighter bucket for rewarded-ad endpoints.
  if (user) {
    if (request.method !== "GET") {
      const wl = await consumeRateLimit(env, `write:user:${user.id}`, limits.write);
      if (!wl.allowed) return rateLimited(wl);
    }
    if (pathname === "/api/ads/start" || pathname === "/api/ads/claim") {
      const al = await consumeRateLimit(env, `ads:user:${user.id}`, limits.ads);
      if (!al.allowed) return rateLimited(al);
    }
  }

  // Idempotency-Key support for authenticated mutations (safe client retries).
  const isMutation = request.method === "POST" || request.method === "PATCH" || request.method === "DELETE";
  let idem = null;
  if (user && isMutation && getIdempotencyKey(request)) {
    try {
      idem = await claimIdempotency(env, user, request, pathname);
    } catch (err) {
      logEvent("warn", "idempotency_claim_failed", {
        request_id: meta.requestId,
        trace_id: meta.trace.traceId,
        error: errorString(err),
      });
      idem = null;
    }
    if (idem && idem.conflict === "reused") {
      return json(
        {
          error: "This Idempotency-Key was already used for a different request.",
          code: "IDEMPOTENCY_KEY_REUSED",
        },
        409,
      );
    }
    if (idem && idem.conflict === "progress") {
      return json(
        {
          error: "A request with this Idempotency-Key is still being processed. Retry shortly.",
          code: "IDEMPOTENCY_IN_PROGRESS",
        },
        409,
        { "retry-after": "1" },
      );
    }
    if (idem && idem.replay) {
      return new Response(idem.replay.body, {
        status: idem.replay.status,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "idempotency-replayed": "true",
          "x-idempotency-key": idem.key,
        },
      });
    }
  }

  const ctx = { request, env, url, params, user };
  let result;
  try {
    result = await matched.handler(ctx);
  } catch (err) {
    if (idem && idem.fresh && user) await releaseIdempotency(env, user.id, idem.key);
    throw err;
  }

  if (idem && idem.fresh && user) {
    if (result.status >= 200 && result.status < 300) {
      try {
        // Store the successful response so retries with the same key replay it verbatim.
        const text = await result.clone().text();
        await env.DB.prepare(
          "UPDATE idempotency_keys SET status = ?, response_body = ? WHERE user_id = ? AND key = ? AND status = 0",
        )
          .bind(result.status, text, user.id, idem.key)
          .run();
        result.headers.set("idempotency-key", idem.key);
      } catch (err) {
        logEvent("warn", "idempotency_store_failed", {
          request_id: meta.requestId,
          trace_id: meta.trace.traceId,
          error: errorString(err),
        });
        await releaseIdempotency(env, user.id, idem.key);
      }
    } else {
      // Failed requests release the key so the caller can safely retry.
      await releaseIdempotency(env, user.id, idem.key);
    }
  }
  return result;
}

async function handleApi(request, env, url, meta) {
  const { ctx, requestId, trace, startedAt } = meta;
  let pathname = url.pathname;
  if (pathname.length > 5 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  const logCtx = { route: `${request.method} /api/unmatched`, userId: null };

  let response;
  try {
    response = await dispatchApi(request, env, url, pathname, meta, logCtx);
  } catch (err) {
    logEvent("error", "handler_failed", {
      request_id: requestId,
      trace_id: trace.traceId,
      span_id: trace.spanId,
      parent_span_id: trace.parentSpanId || undefined,
      route: logCtx.route,
      user_id: logCtx.userId || undefined,
      error: errorString(err),
    });
    response = bad("Something went wrong on our side. Please try again.", 500);
  }

  const durationMs = Math.max(0, Date.now() - startedAt);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  headers.set("x-request-id", requestId);
  headers.set("traceparent", `00-${trace.traceId}-${trace.spanId}-01`);
  headers.set("server-timing", `app;dur=${durationMs}`);
  const out = new Response(response.body, { status: response.status, statusText: response.statusText, headers });

  // One structured JSON log line per request (trace-correlated, OTel-style field names).
  logEvent(out.status >= 500 ? "error" : out.status >= 400 ? "warn" : "info", "http_request", {
    request_id: requestId,
    trace_id: trace.traceId,
    span_id: trace.spanId,
    parent_span_id: trace.parentSpanId || undefined,
    method: request.method,
    route: logCtx.route,
    path: url.pathname,
    status: out.status,
    duration_ms: durationMs,
    user_id: logCtx.userId || undefined,
    ip: clientIp(request),
    cf_ray: request.headers.get("cf-ray") || undefined,
    user_agent: (request.headers.get("user-agent") || "").slice(0, 160) || undefined,
  });
  recordRequestMetric(env, ctx, {
    minute: Math.floor(startedAt / 60000),
    route: logCtx.route,
    status: out.status,
    durationMs,
  });
  scheduleSweep(env, ctx);
  return out;
}

function edgeCache() {
  try {
    return typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const startedAt = Date.now();
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    const meta = buildRequestMeta(request, startedAt, ctx);

    // Edge cache layer (Cache API) for the rarely-changing public config.
    // The cache key carries an env fingerprint so config changes after a deploy are instant.
    const edgeable = request.method === "GET" && url.pathname === "/api/config";
    let configCacheKey = null;
    if (edgeable) {
      const cache = edgeCache();
      if (cache) {
        try {
          const cacheUrl = new URL(request.url);
          cacheUrl.searchParams.set("__cfg", configVersion(env));
          configCacheKey = new Request(cacheUrl.toString(), { method: "GET" });
          const hit = await cache.match(configCacheKey);
          if (hit) {
            const durationMs = Math.max(0, Date.now() - startedAt);
            const res = new Response(hit.body, hit);
            res.headers.set("x-padho-cache", "EDGE-HIT");
            res.headers.set("x-request-id", meta.requestId);
            res.headers.set("traceparent", `00-${meta.trace.traceId}-${meta.trace.spanId}-01`);
            logEvent("info", "http_request", {
              request_id: meta.requestId,
              trace_id: meta.trace.traceId,
              span_id: meta.trace.spanId,
              method: "GET",
              route: "GET /api/config",
              path: "/api/config",
              status: res.status,
              duration_ms: durationMs,
              cache: "edge-hit",
            });
            recordRequestMetric(env, meta.ctx, {
              minute: Math.floor(startedAt / 60000),
              route: "GET /api/config",
              status: res.status,
              durationMs,
            });
            return res;
          }
        } catch {
          /* cache unavailable (e.g. some local runtimes) — fall through */
        }
      }
    }

    let response;
    try {
      response = await handleApi(request, env, url, meta);
    } catch (err) {
      logEvent("error", "unhandled", {
        request_id: meta.requestId,
        trace_id: meta.trace.traceId,
        span_id: meta.trace.spanId,
        route: url.pathname,
        error: errorString(err),
      });
      response = bad("Something went wrong on our side. Please try again.", 500);
    }

    if (edgeable && configCacheKey && response.status === 200) {
      const cache = edgeCache();
      if (cache) {
        try {
          const put = cache.put(configCacheKey, response.clone()).catch(() => {});
          if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put);
        } catch {
          /* best-effort cache write */
        }
      }
    }
    return response;
  },

  // Optional Cloudflare Queue consumer (bind as JOBS) for off-request metrics + housekeeping.
  async queue(batch, env) {
    const metricTotals = new Map();
    const sweepMsgs = [];
    const metricMsgs = [];
    for (const msg of batch.messages || []) {
      const body = msg.body || {};
      if (body.type === "metric") {
        metricMsgs.push(msg);
        const key = `${body.minute}|${body.route}|${body.sc}|${body.bucket}`;
        const cur = metricTotals.get(key);
        if (cur) cur.count += 1;
        else {
          metricTotals.set(key, {
            minute: Number(body.minute),
            route: String(body.route),
            sc: String(body.sc),
            bucket: Number(body.bucket),
            count: 1,
          });
        }
      } else if (body.type === "sweep") {
        sweepMsgs.push(msg);
      } else {
        msg.ack();
      }
    }

    if (metricTotals.size) {
      try {
        // Aggregate every message in the batch into one upsert per histogram key.
        await env.DB.batch(
          [...metricTotals.values()].map((m) =>
            env.DB.prepare(
              `INSERT INTO request_metrics (minute, route, status_class, bucket, count) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(minute, route, status_class, bucket) DO UPDATE SET count = count + excluded.count`,
            ).bind(m.minute, m.route, m.sc, m.bucket, m.count),
          ),
        );
        for (const msg of metricMsgs) msg.ack();
      } catch (err) {
        logEvent("warn", "queue_metric_batch_failed", { error: errorString(err) });
        for (const msg of metricMsgs) msg.retry();
      }
    }

    if (sweepMsgs.length) {
      try {
        await runSweep(env);
        for (const msg of sweepMsgs) msg.ack();
      } catch (err) {
        logEvent("warn", "queue_sweep_failed", { error: errorString(err) });
        for (const msg of sweepMsgs) msg.retry();
      }
    }
  },
};
