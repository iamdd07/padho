// Padho — frontend (vanilla JS single-page app)

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad2 = (n) => String(n).padStart(2, "0");

// Client-side request guards: a hung API call never blocks the UI forever, and
// every mutation carries an Idempotency-Key so a retry can't double-apply.
const API_TIMEOUT_MS = 15000;
const API_RETRY_DELAY_MS = 400;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  config: {
    categories: [],
    colors: [],
    dayResetHour: 5,
    nudgeCooldownMs: 3 * 60 * 60 * 1000,
    googleEnabled: false,
    ads: null,
    avatars: [],
    rarities: [],
  },
  user: null,
  active: null,
  clockOffset: 0,
  subjects: [],
  pageTimers: [],
  seenNudges: new Set(),
  adTimer: null,
  ui: {
    authTab: "login",
    authError: "",
    planDay: null,
    statsRange: "week",
    rankCategory: "all",
    groupCache: null,
    trackers: null,
    rankLimit: 50,
    sessionLimit: 8,
    sessionDay: null,
    timerTodayTotal: 0,
    shopQuery: "",
    analyticsDays: 7,
    trackerPending: {},
    lastSeg: null,
    lastId: null,
  },
};

let routeSeq = 0;

function resetPageState() {
  state.ui.planDay = null;
  state.ui.statsRange = "week";
  state.ui.rankCategory = "all";
  state.ui.rankLimit = 50;
  state.ui.sessionLimit = 8;
  state.ui.sessionDay = null;
  state.ui.timerTodayTotal = 0;
  state.ui.shopQuery = "";
  state.ui.trackerPending = {};
  state.ui.groupCache = null;
  state.ui.trackers = null;
  state.ui.lastSeg = null;
  state.ui.lastId = null;
  state.seenNudges.clear();
}

// ---------------------------------------------------------------------------
// Icons & brand
// ---------------------------------------------------------------------------

const ICONS = {
  timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.4 2.2"/><path d="M9.5 3h5"/>',
  stats: '<path d="M5 20v-9"/><path d="M12 20V4"/><path d="M19 20v-6"/>',
  plan: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12 2.4 2.4 4.6-5"/>',
  groups:
    '<circle cx="9" cy="8.5" r="3.2"/><path d="M2.8 19.5c.6-3.3 3-5.2 6.2-5.2s5.6 1.9 6.2 5.2"/><circle cx="17" cy="9.5" r="2.4"/><path d="M16.3 14.6c2.4.4 4.2 1.9 4.8 4.6"/>',
  rank: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5.5H4.6a3.4 3.4 0 0 0 3.4 3.8"/><path d="M16 5.5h3.4a3.4 3.4 0 0 1-3.4 3.8"/><path d="M12 13v4"/><path d="M8.5 20h7"/><path d="M9.5 17h5"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="3"/><path d="M5 15V7a3 3 0 0 1 3-3h8"/>',
  trash:
    '<path d="M4 7h16"/><path d="M9 7V5.2A1.7 1.7 0 0 1 10.7 3.5h2.6A1.7 1.7 0 0 1 15 5.2V7"/><path d="M6.6 7l.7 11.6a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.4 7"/>',
  edit: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 7.5 3 3"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
};

const GOOGLE_G =
  '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.3 35.1 26.8 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5.1C9.6 39.6 16.3 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.1 5.6l6.2 5.2C37 41 44 36 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

function svgIcon(name, size = 20) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

let logoSeq = 0;
function logoHtml() {
  const id = `lg${++logoSeq}`;
  return `<svg viewBox="0 0 48 48" class="logo-svg" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse"><stop stop-color="#1E3A8A"/><stop offset=".55" stop-color="#2563EB"/><stop offset="1" stop-color="#60A5FA"/></linearGradient></defs><rect width="48" height="48" rx="14" fill="url(#${id})"/><circle cx="24" cy="26" r="10.5" fill="none" stroke="#fff" stroke-width="3.5"/><path d="M24 20v6l4 3" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 9.5h10" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>`;
}

const AVATAR_COLORS = ["#3B82F6", "#6366F1", "#0EA5E9", "#8B5CF6", "#14B8A6", "#F59E0B", "#EC4899", "#64748B"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function avatarColor(name) {
  const str = String(name || "?");
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

// --- Avatars & coins -------------------------------------------------------

function avatarOf(id) {
  return (state.config.avatars || []).find((a) => a.id === id) || null;
}

function rarityOf(id) {
  return (state.config.rarities || []).find((r) => r.id === id) || { id, label: id, price: 1, color: "#9fb4e8" };
}

function avBody(name, avatarId) {
  const av = avatarId ? avatarOf(avatarId) : null;
  if (av) return { html: av.emoji, bg: av.bg, emoji: true, av };
  const initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
  return { html: esc(initial), bg: avatarColor(name), emoji: false, av: null };
}

// Visible avatar span (emoji avatar or coloured initial) for lists & cards.
function avSpan(name, avatarId, cls = "member-avatar") {
  const v = avBody(name, avatarId);
  return `<span class="${cls}${v.emoji ? " av-emoji" : ""}" style="background:${v.bg}"${v.av ? ` title="${esc(v.av.name)}"` : ""}>${v.html}</span>`;
}

function updateCoinChips() {
  const coins = state.user ? state.user.coins || 0 : 0;
  $$("[data-coin-count]").forEach((el) => {
    el.textContent = String(coins);
  });
}

function authErrorText(code) {
  switch (code) {
    case "google_not_configured":
      return "Google sign-in isn't configured on this deployment yet. Use your username and password.";
    case "google_cancelled":
      return "Google sign-in was cancelled. Try again whenever you're ready.";
    case "google_state":
      return "Google sign-in session expired. Please try again.";
    case "google_email":
      return "That Google account's email isn't verified, so we couldn't sign you in.";
    case "google_failed":
    default:
      return "Google sign-in didn't work. Please try again.";
  }
}

function catLabel(id) {
  const c = (state.config.categories || []).find((c) => c.id === id);
  return c ? c.label : "General";
}

function studyDayKey(date = new Date()) {
  const reset = (state.config.dayResetHour ?? 5) * 3600000;
  const shifted = new Date(date.getTime() - reset);
  return `${shifted.getFullYear()}-${pad2(shifted.getMonth() + 1)}-${pad2(shifted.getDate())}`;
}

function keyToDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDaysKey(key, n) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fmtDayLong(key) {
  return keyToDate(key).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

function fmtDayShort(key) {
  return keyToDate(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function fmtClock(ts) {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function fmtHMS(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}

function fmtHM(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0 && m === 0 && s > 0) return "<1m";
  if (h === 0) return `${m}m`;
  return `${h}h ${pad2(m)}m`;
}

function fmtHMExact(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

function fmtShortHours(totalSeconds) {
  if (totalSeconds >= 3600) {
    const h = totalSeconds / 3600;
    return `${h >= 10 ? Math.round(h) : h.toFixed(1).replace(/\.0$/, "")}h`;
  }
  return `${Math.floor(totalSeconds / 60)}m`;
}

function dayTotalsFromStats(days) {
  const totals = {};
  for (const d of days || []) totals[d.dayKey] = (totals[d.dayKey] || 0) + d.seconds;
  return totals;
}

function calcStreak(totals, todayKey) {
  let key = (totals[todayKey] || 0) > 0 ? todayKey : addDaysKey(todayKey, -1);
  let streak = 0;
  while ((totals[key] || 0) > 0) {
    streak++;
    key = addDaysKey(key, -1);
  }
  return streak;
}

function dayOfWeekMon(key) {
  return (keyToDate(key).getDay() + 6) % 7; // Monday = 0
}

function formError(form, message) {
  const el = form.querySelector("[data-form-error]");
  if (el) el.textContent = message || "";
  if (message) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function setBusy(btn, busy) {
  if (!btn) return;
  btn.disabled = busy;
  btn.classList.toggle("busy", busy);
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

function makeIdempotencyKey() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return globalThis.crypto.randomUUID();
  } catch {
    /* fall through to a random key */
  }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function apiError(message, extra = {}) {
  const err = new Error(message);
  Object.assign(err, extra);
  return err;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// All API calls go through here: hard timeout via AbortController, an
// Idempotency-Key on every mutation, and one safe retry on network/5xx errors
// (reusing the same key so a retried write is never applied twice).
async function api(path, { method = "GET", body, timeoutMs = API_TIMEOUT_MS, retries = 1 } = {}) {
  const mutating = method !== "GET" && method !== "HEAD";
  const idemKey = mutating ? makeIdempotencyKey() : "";
  let lastErr = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const opts = { method, credentials: "same-origin", headers: {} };
    if (controller) opts.signal = controller.signal;
    if (mutating) {
      opts.headers["Content-Type"] = "application/json";
      opts.headers["Idempotency-Key"] = idemKey;
      opts.body = JSON.stringify(body ?? {});
    }

    let res;
    try {
      res = await fetch(path, opts);
    } catch (err) {
      const aborted = Boolean(err && (err.name === "AbortError" || err.name === "TimeoutError"));
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      lastErr = apiError(
        aborted
          ? "That took too long to respond. Check your connection and try again."
          : offline
            ? "You appear to be offline. Reconnect and try again."
            : "Network hiccup — check your connection and try again.",
        { code: aborted ? "TIMEOUT" : "NETWORK", retryable: true },
      );
      if (attempt < retries) {
        await sleep(API_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      throw lastErr;
    } finally {
      if (timer) clearTimeout(timer);
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      /* ignore non-JSON */
    }

    if (!res.ok) {
      const err = apiError((data && data.error) || `Request failed (${res.status})`, {
        status: res.status,
        code: data && data.code,
        data,
      });
      if (res.status === 401 && state.user && !path.startsWith("/api/auth/")) {
        onSessionExpired();
      }
      // 5xx is retried with the same idempotency key; only GETs are always safe,
      // and for mutations the server releases the key on any non-2xx response.
      if (res.status >= 500 && attempt < retries) {
        lastErr = err;
        await sleep(API_RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      throw err;
    }

    if (data && typeof data.now === "number") state.clockOffset = data.now - Date.now();
    return data;
  }
  throw lastErr || apiError("Request failed. Please try again.", { retryable: true });
}

async function loadSubjects() {
  try {
    const data = await api("/api/subjects");
    state.subjects = data.subjects || [];
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Toasts & modals
// ---------------------------------------------------------------------------

function toast(message, type = "info") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 280);
  }, 3200);
}

function openModal(html) {
  const root = document.getElementById("modal-root");
  if (!root) return;
  root.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const first = root.querySelector("input:not([type=radio]), select, textarea");
  if (first) setTimeout(() => first.focus(), 40);
}

function closeModal() {
  if (state.adTimer) {
    clearInterval(state.adTimer.intervalId);
    state.adTimer = null;
  }
  const root = document.getElementById("modal-root");
  if (root) root.innerHTML = "";
}

// ---------------------------------------------------------------------------
// Timers (clock tick + heartbeat)
// ---------------------------------------------------------------------------

function registerInterval(fn, ms) {
  const id = setInterval(fn, ms);
  state.pageTimers.push(id);
  return id;
}

function clearPageTimers() {
  for (const id of state.pageTimers) clearInterval(id);
  state.pageTimers = [];
}

function globalTick() {
  const now = Date.now() + state.clockOffset;
  $$("[data-since]").forEach((el) => {
    const since = Number(el.dataset.since);
    if (!Number.isFinite(since)) return;
    el.textContent = fmtHMS((now - since) / 1000);
  });
  if (!state.active) return;
  const ring = document.querySelector("[data-live-ring]");
  if (ring) {
    const elapsed = Math.max(0, Math.floor((now - state.active.startedAt) / 1000));
    const frac = (elapsed % 3600) / 3600;
    const C = 2 * Math.PI * 86;
    ring.style.strokeDashoffset = String(C * (1 - frac));
  }
}

async function globalHeartbeat() {
  if (!state.user || !state.active) return;
  try {
    await api("/api/timer/heartbeat", { method: "POST", body: {} });
  } catch {
    /* ignore transient errors */
  }
}

function liveChipHtml() {
  if (!state.active) return "";
  return `<a class="live-chip-in" href="#/timer" title="Currently studying"><span class="pulse-dot"></span><span class="live-subject">${esc(state.active.subjectName || "Studying")}</span><span class="live-time" data-since="${state.active.startedAt}">00:00:00</span></a>`;
}

function updateLiveChip() {
  const chip = document.getElementById("live-chip");
  if (chip) chip.innerHTML = liveChipHtml();
}

async function refreshActive() {
  if (!state.user) return;
  try {
    const before = state.active ? state.active.id : null;
    const data = await api("/api/active");
    state.active = data.active;
    updateLiveChip();
    const after = state.active ? state.active.id : null;
    if (before !== after) await onRoute();
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Routing / shell
// ---------------------------------------------------------------------------

const TABS = [
  { id: "timer", label: "Timer", short: "Timer", icon: "timer" },
  { id: "stats", label: "Stats", short: "Stats", icon: "stats" },
  { id: "plan", label: "Planner", short: "Plan", icon: "plan" },
  { id: "groups", label: "Groups", short: "Groups", icon: "groups" },
  { id: "rank", label: "Ranking", short: "Rank", icon: "rank" },
];

function renderShell(activeTab) {
  const app = document.getElementById("app");
  const u = state.user;
  const av = avBody(u.displayName, u.avatar);
  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-in">
          <a class="brand" href="#/timer"><span class="logo">${logoHtml()}</span><span class="brand-name">Padho</span></a>
          <nav class="topnav" aria-label="Main navigation">
            ${TABS.map((t) => `<a class="nav-pill ${t.id === activeTab ? "active" : ""}" href="#/${t.id}">${svgIcon(t.icon, 17)}<span>${t.label}</span></a>`).join("")}
          </nav>
          <div class="topbar-right">
            <div id="live-chip" class="live-chip">${liveChipHtml()}</div>
            <a class="coin-chip" href="#/shop" title="Avatar shop — earn coins by watching rewarded ads"><span aria-hidden="true">🪙</span><b data-coin-count>${u.coins || 0}</b></a>
            <button class="avatar${av.emoji ? " av-emoji" : ""}" style="background:${av.bg}" data-action="open-account" aria-label="Account settings" title="${av.av ? esc(av.av.name) : "Account"}">${av.html}</button>
          </div>
        </div>
      </header>
      <main id="page" class="page"></main>
      <nav class="bottomnav" aria-label="Main navigation">
        ${TABS.map((t) => `<a class="bottom-tab ${t.id === activeTab ? "active" : ""}" href="#/${t.id}">${svgIcon(t.icon, 21)}<span>${t.short}</span></a>`).join("")}
      </nav>
    </div>`;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [seg, id] = raw.split("/");
  return { seg: seg || "timer", id: id || null };
}

// --- First-party traffic analytics (cookie-less, no third-party scripts) ----

let analyticsFirstFire = true;
let lastTracked = { path: "", at: 0 };

function analyticsStorageId(kind) {
  const store = kind === "visitor" ? window.localStorage : window.sessionStorage;
  const key = kind === "visitor" ? "padho_vid" : "padho_sid";
  try {
    let id = store.getItem(key);
    if (id && /^[A-Za-z0-9_-]{8,64}$/.test(id)) return id;
    id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");
    store.setItem(key, id);
    return id;
  } catch {
    return "";
  }
}

function trackPageview(path) {
  const now = Date.now();
  if (lastTracked.path === path && now - lastTracked.at < 4000) return;
  lastTracked = { path, at: now };
  try {
    const visitorId = analyticsStorageId("visitor");
    if (!visitorId) return;
    const payload = JSON.stringify({
      path,
      visitorId,
      sessionId: analyticsStorageId("session"),
      referrer: analyticsFirstFire ? document.referrer || "" : "",
    });
    analyticsFirstFire = false;
    fetch("/api/analytics/pageview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* analytics must never break the app */
  }
}

function skLine(w = "w60", cls = "") {
  return `<span class="sk sk-line ${w}${cls ? ` ${cls}` : ""}"></span>`;
}

function skRowHtml(n, compact = false) {
  return `<div class="sk-rows">${Array.from(
    { length: n },
    () =>
      `<div class="sk-row${compact ? " compact" : ""}"><span class="sk sk-avatar"></span><span class="sk-row-lines">${skLine("w40")}${skLine("w60", "xs")}</span>${skLine("w16")}</div>`,
  ).join("")}</div>`;
}

// Content-shaped loading placeholders (same grid/card footprints as the real
// pages) so navigation never flashes an empty page or shifts layout.
function pageSkeletonHtml(seg) {
  const head = `<section class="page-head"><div class="sk-head">${skLine("w20", "xs")}${skLine("w45", "title")}${skLine("w65")}</div></section>`;
  const cards = (n, cols = "") =>
    `<div class="sk-cards ${cols}">${Array.from(
      { length: n },
      () => `<div class="card sk-card">${skLine("w30", "xs")}${skLine("w55", "lg")}${skLine("w75")}</div>`,
    ).join("")}</div>`;
  const panel = (inner, cls = "") => `<section class="card sk-panel ${cls}">${inner}</section>`;
  let body = "";
  if (seg === "timer") {
    body = `<div class="timer-grid">
      <div class="card sk-panel sk-hero"><span class="sk sk-circle"></span>${skLine("w40", "center")}<span class="sk sk-pill"></span></div>
      <div class="card sk-panel">${skLine("w30")}<div class="sk-tiles">${Array.from({ length: 4 }, () => `<span class="sk sk-tile"></span>`).join("")}</div></div>
    </div>${panel(skRowHtml(4))}`;
  } else if (seg === "stats") {
    body = `${cards(6, "sk-six")}
      <div class="dash-row"><div class="card sk-panel"><span class="sk sk-chartbox"></span></div><div class="card sk-panel"><span class="sk sk-chartbox sm"></span></div></div>
      ${cards(2, "sk-two")}${panel(skRowHtml(4))}`;
  } else if (seg === "groups") {
    body = `<div class="group-forms">
        <div class="card sk-panel">${skLine("w40", "lg")}${skLine("w80")}<span class="sk sk-pill wide"></span></div>
        <div class="card sk-panel">${skLine("w40", "lg")}${skLine("w80")}<span class="sk sk-pill wide"></span></div>
      </div>${panel(skRowHtml(3))}`;
  } else if (seg === "group") {
    body = `${panel(skRowHtml(4))}`;
  } else if (seg === "rank") {
    body = `<div class="sk-chips">${Array.from({ length: 5 }, () => `<span class="sk sk-chip"></span>`).join("")}</div>
      ${panel(skRowHtml(1))}<div class="card sk-panel">${skRowHtml(5, true)}</div>`;
  } else if (seg === "shop") {
    body = `<div class="sk-chips">${Array.from({ length: 4 }, () => `<span class="sk sk-chip"></span>`).join("")}</div>
      <div class="sk-cards sk-shop">${Array.from({ length: 8 }, () => `<div class="sk sk-shopcard"></div>`).join("")}</div>`;
  } else {
    body = `${panel(skRowHtml(4))}`;
  }
  return `<div class="skeleton-page" role="status" aria-live="polite" aria-busy="true"><span class="sr-only">Loading…</span>${head}${body}</div>`;
}

async function onRoute() {
  clearPageTimers();
  closeModal();
  const token = ++routeSeq;
  const { seg, id } = parseHash();
  if (!state.user) {
    trackPageview("/welcome");
    state.ui.lastSeg = null;
    state.ui.lastId = null;
    renderWelcome();
    return;
  }
  trackPageview(seg === "group" && id ? `/group/${id}` : `/${seg}`);
  const routes = {
    timer: renderTimer,
    stats: renderStats,
    plan: renderPlan,
    groups: renderGroups,
    group: renderGroupDetail,
    rank: renderRank,
    shop: renderShop,
  };
  const fn = routes[seg];
  if (!fn || (seg === "group" && !id)) {
    location.hash = "#/timer";
    return;
  }
  const tab = seg === "group" ? "groups" : seg;
  // Filter toggles / day navigation on the same screen keep the current DOM
  // until the refreshed content arrives; real page changes get a skeleton.
  const sameView = state.ui.lastSeg === seg && state.ui.lastId === (id || null);
  state.ui.lastSeg = seg;
  state.ui.lastId = id || null;
  renderShell(tab);
  const page = document.getElementById("page");
  if (!sameView && page) page.innerHTML = pageSkeletonHtml(seg);
  try {
    await fn(id, token);
    if (token !== routeSeq) return;
    const el = document.getElementById("page");
    if (el) {
      el.classList.remove("page-enter");
      void el.offsetWidth;
      el.classList.add("page-enter");
    }
  } catch (err) {
    if (token !== routeSeq) return;
    const el = document.getElementById("page");
    if (el) {
      el.innerHTML = `<div class="card empty-state"><div class="empty-emoji">😵</div><h3>Couldn't load this page</h3><p class="muted">${esc(err.message)}</p><button class="btn btn-primary" data-action="retry-route">Try again</button></div>`;
      el.classList.remove("page-enter");
      void el.offsetWidth;
      el.classList.add("page-enter");
    }
  }
}

// ---------------------------------------------------------------------------
// Welcome / auth
// ---------------------------------------------------------------------------

function renderWelcome() {
  const tab = state.ui.authTab || "login";
  const app = document.getElementById("app");
  app.innerHTML = `
  <div class="auth-wrap">
    <section class="auth-hero">
      <div class="auth-hero-top">
        <span class="logo big">${logoHtml()}</span>
        <span class="brand-name light">Padho</span>
      </div>
      <div class="auth-hero-mid">
        <h1>Study together.<br/>Stay consistent.</h1>
        <p class="auth-sub">A study stopwatch, daily planner and live study groups — so every focused minute counts, and your friends keep you honest.</p>
        <ul class="auth-features">
          <li><span class="feat-ic">⏱</span><div><strong>Timer by subject</strong><small>One tap to start. Every minute saved automatically.</small></div></li>
          <li><span class="feat-ic">📊</span><div><strong>Stats that motivate</strong><small>Heatmap, 10-minute planner and subject breakdown.</small></div></li>
          <li><span class="feat-ic">👥</span><div><strong>Live groups &amp; ranking</strong><small>See who's studying now, nudge friends, climb the daily board.</small></div></li>
        </ul>
      </div>
      <p class="auth-foot">Your study day resets at ${state.config.dayResetHour ?? 5}:00 AM — late-night sessions still count for the day you started. · <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
    </section>
    <section class="auth-panel">
      <div class="auth-card">
        ${state.ui.authError ? `<p class="auth-error" role="alert">${esc(state.ui.authError)}</p>` : ""}
        <div class="auth-tabs" role="tablist">
          <button class="auth-tab ${tab === "login" ? "active" : ""}" data-action="auth-tab" data-tab="login" role="tab">Sign in</button>
          <button class="auth-tab ${tab === "signup" ? "active" : ""}" data-action="auth-tab" data-tab="signup" role="tab">Create account</button>
        </div>
        ${
          state.config.googleEnabled
            ? `<a class="btn btn-google btn-block" href="/api/auth/google">${GOOGLE_G}<span>Continue with Google</span></a><div class="auth-divider"><span>or continue with username</span></div>`
            : ""
        }
        ${tab === "login" ? loginFormHtml() : signupFormHtml()}
      </div>
    </section>
  </div>`;
}

function loginFormHtml() {
  return `
  <form class="auth-form" data-form="login" novalidate>
    <div class="field"><label for="login-username">Username</label><input id="login-username" name="username" autocomplete="username" autocapitalize="none" placeholder="your_username" required /></div>
    <div class="field"><label for="login-password">Password</label><input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required /></div>
    <p class="form-error" data-form-error></p>
    <button class="btn btn-primary btn-block" type="submit">Sign in</button>
  </form>`;
}

function signupFormHtml() {
  return `
  <form class="auth-form" data-form="signup" novalidate>
    <div class="field"><label for="su-name">Display name</label><input id="su-name" name="displayName" maxlength="30" autocomplete="name" placeholder="e.g. Asha" required /></div>
    <div class="field"><label for="su-username">Username</label><input id="su-username" name="username" maxlength="20" autocomplete="username" autocapitalize="none" placeholder="letters, numbers, underscores" required /></div>
    <div class="field"><label for="su-password">Password</label><input id="su-password" name="password" type="password" autocomplete="new-password" placeholder="At least 6 characters" required /></div>
    <div class="field"><label for="su-cat">What are you preparing for?</label>
      <select id="su-cat" name="category">${(state.config.categories || []).map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("")}</select>
    </div>
    <p class="form-error" data-form-error></p>
    <button class="btn btn-primary btn-block" type="submit">Create account</button>
  </form>`;
}

async function handleAuthSubmit(form, mode) {
  const fd = new FormData(form);
  const btn = form.querySelector('button[type="submit"]');
  setupBusy(form, btn, true);
  try {
    const body =
      mode === "login"
        ? { username: String(fd.get("username") || "").trim(), password: String(fd.get("password") || "") }
        : {
            displayName: String(fd.get("displayName") || "").trim(),
            username: String(fd.get("username") || "").trim(),
            password: String(fd.get("password") || ""),
            category: String(fd.get("category") || "general"),
          };
    const data = await api(`/api/auth/${mode}`, { method: "POST", body });
    await afterAuth(data, mode === "signup");
  } catch (err) {
    formError(form, err.message);
  } finally {
    setupBusy(form, btn, false);
  }
}

function setupBusy(form, btn, busy) {
  const el = form.querySelector("[data-form-error]");
  if (busy && el) el.textContent = "";
  setBusy(btn, busy);
}

async function afterAuth(data, isNew) {
  state.user = data.user;
  state.active = null;
  state.clockOffset = typeof data.now === "number" ? data.now - Date.now() : 0;
  state.ui.authError = "";
  resetPageState();
  await loadSubjects();
  try {
    const a = await api("/api/active");
    state.active = a.active;
  } catch {
    /* ignore */
  }
  history.replaceState(null, "", "#/timer");
  await onRoute();
  toast(isNew ? `Welcome to Padho, ${data.user.displayName}! 🎉` : `Welcome back, ${data.user.displayName}! 👋`, "success");
}

async function doLogout() {
  try {
    await api("/api/auth/logout", { method: "POST", body: {} });
  } catch {
    /* ignore */
  }
  state.user = null;
  state.active = null;
  state.subjects = [];
  resetPageState();
  state.ui.authTab = "login";
  closeModal();
  clearPageTimers();
  routeSeq++;
  history.replaceState(null, "", "#/");
  renderWelcome();
  toast("Signed out");
}

function onSessionExpired() {
  if (!state.user) return;
  state.user = null;
  state.active = null;
  state.subjects = [];
  resetPageState();
  state.ui.authTab = "login";
  closeModal();
  clearPageTimers();
  routeSeq++;
  history.replaceState(null, "", "#/");
  renderWelcome();
  toast("Your session expired. Please sign in again.", "error");
}

// ---------------------------------------------------------------------------
// Timer page
// ---------------------------------------------------------------------------

async function renderTimer(id, token) {
  const page = document.getElementById("page");
  const todayKey = studyDayKey();
  if (state.ui.sessionDay !== todayKey) {
    state.ui.sessionDay = todayKey;
    state.ui.sessionLimit = 8;
  }
  const [subjectsData, statsData, sessionsData] = await Promise.all([
    api("/api/subjects"),
    api(`/api/stats?from=${addDaysKey(todayKey, -60)}&to=${todayKey}`),
    api(`/api/sessions?day=${todayKey}&order=desc&limit=${state.ui.sessionLimit}`),
  ]);
  if (token !== routeSeq) return;

  state.subjects = subjectsData.subjects || [];
  const dayTotals = dayTotalsFromStats(statsData.days || []);
  const bySubject = {};
  const weekBySubject = {};
  const weekStart = addDaysKey(todayKey, -dayOfWeekMon(todayKey));
  for (const d of statsData.days || []) {
    if (d.dayKey === todayKey) bySubject[d.subjectId ?? "none"] = (bySubject[d.subjectId ?? "none"] || 0) + d.seconds;
    if (d.dayKey >= weekStart && d.dayKey <= todayKey) weekBySubject[d.subjectId ?? "none"] = (weekBySubject[d.subjectId ?? "none"] || 0) + d.seconds;
  }
  const todayTotal = dayTotals[todayKey] || 0;
  state.ui.timerTodayTotal = todayTotal;
  const streak = calcStreak(dayTotals, todayKey);
  const active = state.active;
  const activeColor = active ? active.subjectColor || "#3b82f6" : "#3b82f6";
  const ringColor = active ? activeColor : "#3b82f6";

  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Late night grind" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : hour < 22 ? "Good evening" : "Late night grind";

  const C = 2 * Math.PI * 86;
  let ringProgress;
  let ringCenter;
  if (active) {
    const now = Date.now() + state.clockOffset;
    const elapsed = Math.max(0, Math.floor((now - active.startedAt) / 1000));
    const frac = (elapsed % 3600) / 3600;
    ringProgress = `<circle cx="100" cy="100" r="86" class="ring-progress" data-live-ring style="stroke:${esc(ringColor)};stroke-dasharray:${C};stroke-dashoffset:${C * (1 - frac)}"></circle>`;
    ringCenter = `
      <p class="ring-subject" style="color:${esc(ringColor)}">${esc(active.subjectName || "Studying")}</p>
      <p class="ring-time" data-since="${active.startedAt}">00:00:00</p>
      <p class="ring-label"><span class="pulse-dot"></span> Studying now</p>`;
  } else {
    ringProgress = "";
    ringCenter = `
      <p class="ring-subject" style="color:${esc(ringColor)}">${todayTotal > 0 ? "Today" : "Ready?"}</p>
      <p class="ring-time">${fmtHMS(todayTotal)}</p>
      <p class="ring-label">${todayTotal > 0 ? "Pick a subject to keep going" : "Pick a subject to start"}</p>`;
  }

  let subjectsHtml = "";
  if (state.subjects.length === 0) {
    const suggestions = ["Math", "Physics", "Chemistry", "Biology", "English", "Reasoning", "Revision"];
    subjectsHtml = `
      <div class="quick-add">
        <p class="muted small">No subjects yet. Start with a ready-made one — you can rename or add your own anytime:</p>
        <div class="chips">${suggestions.map((n) => `<button class="chip-btn" data-action="quick-subject" data-name="${esc(n)}">+ ${esc(n)}</button>`).join("")}</div>
      </div>`;
  } else {
    subjectsHtml = `<div class="subject-grid">
      ${state.subjects
        .map((s) => subjectCardHtml(s, bySubject[s.id] || 0, active && active.subjectId === s.id, weekBySubject[s.id] || 0))
        .join("")}
      <button class="subject-add" data-action="add-subject"><span class="plus">+</span><span>Add subject</span></button>
    </div>`;
  }

  const sessions = sessionsData.sessions || [];

  page.innerHTML = `
    <section class="page-head">
      <div>
        <p class="eyebrow">${esc(fmtDayLong(todayKey))}</p>
        <h1>${greeting}, ${esc(state.user.displayName)}</h1>
      </div>
      <div class="streak-pill" title="Consecutive days with study time">🔥 ${streak} day${streak === 1 ? "" : "s"} streak</div>
    </section>
    <div class="timer-grid">
      <section class="card timer-card">
        <div class="ring-wrap">
          <svg class="ring-svg" viewBox="0 0 200 200">
            <circle cx="100" cy="100" r="86" class="ring-track"></circle>
            ${ringProgress}
          </svg>
          <div class="ring-center">${ringCenter}</div>
        </div>
        <p class="timer-meta">${active ? `Started at ${esc(fmtClock(active.startedAt))} · ` : ""}Today's total: <strong>${fmtHM(todayTotal)}</strong></p>
        <div class="timer-actions">
          ${
            active
              ? `<button class="btn btn-stop btn-lg" data-action="stop-timer">${svgIcon("stop", 16)} Stop &amp; save</button>
                 <p class="timer-hint">Stopping plays a short ad · earn +1 coin 🪙</p>`
              : `<p class="timer-hint">Tap a subject below to start the stopwatch.<br/>It keeps running even if you close the tab.</p>`
          }
        </div>
      </section>
      <section class="card subjects-panel">
        <div class="panel-head">
          <h2>Subjects</h2>
          ${state.subjects.length ? `<button class="btn btn-ghost btn-sm" data-action="add-subject">${svgIcon("plus", 15)} Add subject</button>` : ""}
        </div>
        ${subjectsHtml}
        <div class="panel-foot">
          <button class="link-btn" data-action="manual-session">Forgot to start the timer? Add time manually →</button>
        </div>
      </section>
    </div>
    ${sessionsLogHtml(sessionsData, todayKey, todayTotal)}`;

  globalTick();
}

// Today's session log with "show more" pagination (API returns newest first).
function sessionsLogHtml(data, dayKey, todayTotal) {
  const sessions = data.sessions || [];
  const total = typeof data.total === "number" ? data.total : sessions.length;
  const hasMore = Boolean(data.hasMore) && sessions.length < total && sessions.length < 200;
  if (!sessions.length) {
    return `<section class="card today-log" id="today-log">
      <div class="card-head"><h2>Today's sessions</h2></div>
      <div class="empty-inline"><p>No sessions logged today yet.</p><p class="small">Pick a subject above to start the stopwatch — or log past study time manually.</p><div class="goal-empty-actions"><button class="btn btn-soft btn-sm" data-action="manual-session">+ Add time manually</button></div></div>
    </section>`;
  }
  return `<section class="card today-log" id="today-log">
    <div class="card-head"><h2>Today's sessions</h2><span class="muted small">${sessions.length} of ${total} shown · ${fmtHM(todayTotal)}</span></div>
    ${sessions.map((s) => sessionRowHtml(s, dayKey)).join("")}
    ${
      hasMore
        ? `<div class="load-more-row"><button class="btn btn-ghost btn-sm" data-action="sessions-more">Show more sessions (${total - sessions.length} more)</button></div>`
        : total > sessions.length
          ? `<div class="load-more-row"><span class="muted small">Showing the newest ${sessions.length} of ${total} sessions today.</span></div>`
          : ""
    }
  </section>`;
}

async function actionLoadMoreSessions() {
  const day = studyDayKey();
  const prevLimit = state.ui.sessionLimit;
  const nextLimit = Math.min(200, prevLimit + 8);
  try {
    const data = await api(`/api/sessions?day=${day}&order=desc&limit=${nextLimit}`);
    if (parseHash().seg !== "timer") return;
    state.ui.sessionLimit = nextLimit;
    const el = document.getElementById("today-log");
    if (el) el.outerHTML = sessionsLogHtml(data, day, state.ui.timerTodayTotal);
  } catch (err) {
    state.ui.sessionLimit = prevLimit;
    toast(err.message || "Couldn't load more sessions", "error");
  }
}

function subjectCardHtml(s, secs, isActive, weekSecs = 0) {
  const goal = Number(s.goalSeconds || 0);
  let goalHtml = "";
  if (goal > 0) {
    const cur = s.goalPeriod === "week" ? weekSecs : secs;
    const pct = Math.min(100, Math.round((cur / goal) * 100));
    const hit = cur >= goal;
    goalHtml = `<span class="subject-goal ${hit ? "hit" : ""}">${hit ? "🎯 Goal hit" : `${fmtHM(cur)} / ${fmtHM(goal)} ${s.goalPeriod === "week" ? "wk" : "today"}`}<span class="subject-goalbar"><i style="width:${pct}%;background:${esc(s.color)}"></i></span></span>`;
  }
  return `<div class="subject-card ${isActive ? "active" : ""}" style="--c:${esc(s.color)}">
    <button class="subject-main" data-action="start-subject" data-id="${s.id}">
      <span class="subject-dot"></span>
      <span class="subject-name">${esc(s.name)}</span>
      <span class="subject-time">${secs > 0 ? fmtHM(secs) + " today" : "No time yet"}</span>
      ${goalHtml}
    </button>
    <span class="subject-cta" aria-hidden="true">▶</span>
    <span class="subject-live" aria-hidden="true">Live</span>
    <button class="subject-more" data-action="edit-subject" data-id="${s.id}" aria-label="Edit ${esc(s.name)}" title="Edit subject">${svgIcon("edit", 15)}</button>
  </div>`;
}

function sessionRowHtml(s, dayKey) {
  const sub = s.subjectId != null ? state.subjects.find((x) => x.id === s.subjectId) : null;
  const color = sub ? sub.color : "#94a3b8";
  const name = sub ? sub.name : "Deleted subject";
  const running = s.endedAt == null || (state.active != null && state.active.id === s.id);
  const dur = Math.max(0, ((running ? Date.now() + state.clockOffset : s.endedAt) - s.startedAt) / 1000);
  const when = `${fmtClock(s.startedAt)} – ${running ? "now" : fmtClock(s.endedAt)}`;
  return `<div class="session-row">
    <span class="session-dot" style="background:${esc(color)}"></span>
    <span class="session-name">${esc(name)}</span>
    <span class="session-when">${esc(when)}${s.manual ? " · manual" : ""}</span>
    <span class="session-dur">${running ? `<span data-since="${s.startedAt}">${fmtHMS(dur)}</span>` : fmtHM(dur)}</span>
  </div>`;
}

async function actionStartSubject(subjectId) {
  if (state.active && state.active.subjectId === subjectId) {
    toast(`${state.active.subjectName} is already running ⏱`);
    return;
  }
  const data = await api("/api/timer/start", {
    method: "POST",
    body: { subjectId, dayKey: studyDayKey() },
  });
  state.active = data.active;
  updateLiveChip();
  toast(`Timer started — ${data.active.subjectName}`, "success");
  await onRoute();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// --- Rewarded ad flow (stop timer + avatar coins) ---------------------------

async function startAdFlow(reason, pendingUnlockId = null) {
  let ad;
  try {
    ad = await api("/api/ads/start", { method: "POST", body: { reason } });
  } catch (err) {
    toast(err.message || "Could not start the ad", "error");
    return;
  }
  openAdModal(ad, reason, pendingUnlockId);
}

const loadedScripts = new Map();
function loadScriptOnce(src) {
  if (!src) return Promise.resolve(false);
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const p = new Promise((resolve) => {
    const s = document.createElement("script");
    s.async = true;
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  loadedScripts.set(src, p);
  return p;
}

// Structured custom ad unit from the API: { kind: "atoptions" | "atasync" | "script", scriptUrl, ... }.
// Falls back to a plain scriptUrl for older cached responses.
function adCustomUnit(ad) {
  if (ad && ad.unit) return ad.unit;
  if (ad && ad.custom && ad.custom.scriptUrl) return ad.custom;
  if (ad && ad.scriptUrl) return { kind: "script", scriptUrl: ad.scriptUrl, container: "" };
  return null;
}

// --- Adcash AutoTag (aclib.runAutoTag) --------------------------------------
// One library load per page; the zone id comes from /api/config (`ads.zoneId`).
const ADCASH_LIB_URL = "https://acscdn.com/script/aclib.js";
let adcashBooted = false;

function runAdcashAutoTag(zoneId, libUrl) {
  if (!zoneId) return Promise.resolve(false);
  return loadScriptOnce(libUrl || ADCASH_LIB_URL).then((ok) => {
    if (!ok) return false;
    try {
      if (window.aclib && typeof window.aclib.runAutoTag === "function") {
        window.aclib.runAutoTag({ zoneId });
        return true;
      }
    } catch {
      /* ignore ad library errors — the reward countdown still applies */
    }
    return false;
  });
}

// Site-wide AutoTag: Adcash rotates pop-under / interstitial / in-page push / video
// slider according to the zone's monetization goal.
function initSiteAds() {
  const ads = state.config && state.config.ads;
  if (ads && ads.provider === "adcash" && ads.zoneId && !adcashBooted) {
    adcashBooted = true;
    runAdcashAutoTag(ads.zoneId, ads.libUrl);
  }
}

function adProviderMarkup(ad) {
  if (ad.provider === "adsense" && ad.client) {
    return `<div class="ad-provider-box"><ins class="adsbygoogle" style="display:block;width:100%;min-height:180px" data-ad-client="${esc(ad.client)}" data-ad-slot="${esc(ad.slot || "")}" data-ad-format="rectangle" data-full-width-responsive="true"></ins></div>`;
  }
  if (ad.provider === "adcash") {
    return `<div class="ad-provider-box ad-provider-custom" id="ad-custom-slot">
      <div class="ad-sim">
        <span class="ad-sim-ic" aria-hidden="true">🎬</span>
        <p class="ad-sim-title">Sponsored break in progress</p>
        <p class="ad-sim-text">Ads by Adcash play during this break. Keep this window open — your reward unlocks when the countdown ends.</p>
        <span class="ad-sim-brand">Sponsored · Adcash</span>
      </div>
    </div>`;
  }
  const unit = ad.provider === "custom" ? adCustomUnit(ad) : null;
  if (!unit) return null;
  if (unit.kind === "atoptions") {
    const w = Math.max(120, Math.min(600, Number(unit.width) || 300));
    const h = Math.max(50, Math.min(600, Number(unit.height) || 250));
    return `<div class="ad-provider-box ad-provider-custom" id="ad-custom-slot"><div class="ad-unit-frame" style="width:${w}px;height:${h}px"></div></div>`;
  }
  if (unit.kind === "atasync" || unit.container) {
    const container = esc(unit.container || "");
    return `<div class="ad-provider-box ad-provider-custom" id="ad-custom-slot"><div id="${container}"></div></div>`;
  }
  return `<div class="ad-provider-box ad-provider-custom" id="ad-custom-slot">Loading sponsored content…</div>`;
}

function mountAdProvider(ad) {
  if (ad.provider === "adsense" && ad.client) {
    loadScriptOnce(`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(ad.client)}`).then((ok) => {
      if (!ok) return;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        /* ignore ad script errors */
      }
    });
    return;
  }
  const slot = document.getElementById("ad-custom-slot");
  const fail = () => {
    if (slot && slot.isConnected) {
      slot.innerHTML = `<div class="ad-provider-fallback">Sponsored content unavailable — the countdown still applies.</div>`;
    }
  };
  if (ad.provider === "adcash") {
    const zoneId = ad.zoneId || (state.config && state.config.ads && state.config.ads.zoneId) || "";
    runAdcashAutoTag(zoneId, ad.libUrl).then((ok) => {
      if (!ok) fail();
    });
    return;
  }
  if (ad.provider !== "custom") return;
  const unit = adCustomUnit(ad);
  if (!unit || !slot) return;
  const appendScript = (parent, src, onError) => {
    const s = document.createElement("script");
    s.type = "text/javascript";
    s.async = true;
    s.src = src;
    if (onError) s.onerror = onError;
    parent.appendChild(s);
    return s;
  };
  try {
    if (unit.kind === "atoptions") {
      // Adsterra-style banner: window.atOptions must exist before invoke.js runs.
      const target = slot.querySelector(".ad-unit-frame") || slot;
      target.innerHTML = "";
      const conf = document.createElement("script");
      conf.type = "text/javascript";
      conf.text = `window.atOptions = ${JSON.stringify({
        key: unit.key,
        format: unit.format || "iframe",
        height: Number(unit.height) || 250,
        width: Number(unit.width) || 300,
        params: unit.params || {},
      })};`;
      target.appendChild(conf);
      appendScript(target, unit.scriptUrl, fail);
    } else if (unit.kind === "atasync") {
      // Adsterra-style JS async: the options are pushed into a queue and the network
      // renders into the container element that the markup already placed in the slot.
      const conf = document.createElement("script");
      conf.type = "text/javascript";
      conf.text = `window.atAsyncOptions = window.atAsyncOptions || []; window.atAsyncOptions.push(${JSON.stringify({
        key: unit.key,
        format: unit.format || "js",
        async: true,
        container: unit.container,
        params: unit.params || {},
      })});`;
      slot.insertBefore(conf, slot.firstChild);
      appendScript(slot, unit.scriptUrl, fail);
    } else {
      if (!unit.container) slot.textContent = "";
      appendScript(slot, unit.scriptUrl, fail);
    }
  } catch {
    fail();
  }
}

function openAdModal(ad, reason, pendingUnlockId) {
  const watchMs = Math.max(1000, Number(ad.watchMs) || 10000);
  const secs = Math.ceil(watchMs / 1000);
  const isStop = reason === "stop_timer";
  const providerHtml = adProviderMarkup(ad);
  const stageHtml =
    providerHtml ||
    `<div class="ad-sim">
      <span class="ad-sim-ic" aria-hidden="true">${isStop ? "📘" : "🪙"}</span>
      <p class="ad-sim-title">${isStop ? "Your focus session is almost saved" : "A coin is on its way"}</p>
      <p class="ad-sim-text">${
        isStop
          ? "Padho is built for students. This short sponsored break keeps the timers, groups and leaderboards free for everyone."
          : "Watch this short sponsored card to earn 1 coin and spend it on a new avatar in the Avatar studio."
      }</p>
      <span class="ad-sim-brand">Padho · Sponsored</span>
    </div>`;
  openModal(`
    <div class="modal-head">
      <h3>${isStop ? "One short ad to stop the timer" : "Watch an ad · earn 1 coin"}</h3>
      <button class="icon-btn" data-action="close-ad-modal" data-reason="${esc(reason)}" aria-label="Close">✕</button>
    </div>
    <div class="ad-stage">
      <div class="ad-label"><span>Sponsored</span><span>Rewarded ad${ad.provider === "sim" ? " · demo" : ""}</span></div>
      ${stageHtml}
      <div class="ad-progress"><i data-ad-bar></i></div>
    </div>
    <div class="ad-countdown" data-ad-countdown><span>${isStop ? "Timer stops & reward unlocks in" : "Your reward unlocks in"}</span><b data-ad-left>${secs}</b><span>s</span></div>
    <button class="btn btn-primary btn-block ad-claim" data-action="claim-ad" data-ad="${ad.adSessionId}" data-reason="${esc(reason)}"${pendingUnlockId ? ` data-unlock="${esc(pendingUnlockId)}"` : ""} disabled>${isStop ? "Claim reward & stop timer" : "Claim +1 coin 🪙"}</button>
    <p class="ad-note">${
      isStop
        ? "Your timer keeps running while the ad plays — closing this window keeps it running too."
        : "You earn 1 coin for every completed ad. Coins unlock avatars by rarity."
    }</p>`);
  mountAdProvider(ad);

  const endAt = (typeof ad.now === "number" ? ad.now : Date.now()) + watchMs;
  const tick = () => {
    const root = document.getElementById("modal-root");
    if (!root) return;
    const left = Math.max(0, endAt - (Date.now() + state.clockOffset));
    const bar = root.querySelector("[data-ad-bar]");
    if (bar) bar.style.width = `${Math.min(100, ((watchMs - left) / watchMs) * 100)}%`;
    const btn = root.querySelector('[data-action="claim-ad"]');
    if (left <= 0) {
      if (btn) btn.disabled = false;
      const countdown = root.querySelector("[data-ad-countdown]");
      if (countdown && !countdown.classList.contains("ready")) {
        countdown.classList.add("ready");
        countdown.innerHTML = `<span class="goal-badge">Ready ✓</span><span>${isStop ? "Claim below to stop your timer" : "Claim your coin below"}</span>`;
      }
      if (state.adTimer && state.adTimer.intervalId) {
        clearInterval(state.adTimer.intervalId);
        state.adTimer.intervalId = null;
      }
      return;
    }
    const leftEl = root.querySelector("[data-ad-left]");
    if (leftEl) leftEl.textContent = String(Math.ceil(left / 1000));
  };
  state.adTimer = { endAt, watchMs, intervalId: null };
  tick();
  if (state.adTimer && state.adTimer.intervalId === null && endAt - (Date.now() + state.clockOffset) > 0) {
    state.adTimer.intervalId = setInterval(tick, 200);
  }
}

async function claimAd(btn) {
  const adSessionId = Number(btn.dataset.ad);
  const reason = btn.dataset.reason || "stop_timer";
  const pendingUnlock = btn.dataset.unlock || null;
  if (state.adTimer && state.adTimer.intervalId) {
    clearInterval(state.adTimer.intervalId);
    state.adTimer.intervalId = null;
  }
  setBusy(btn, true);
  try {
    const data = await api("/api/ads/claim", { method: "POST", body: { adSessionId } });
    if (data.coins !== undefined && state.user) state.user.coins = data.coins;
    updateCoinChips();
    if (reason === "avatar") {
      closeModal();
      toast("+1 coin earned 🪙", "success");
      if (pendingUnlock) await actionUnlockAvatar(pendingUnlock);
      else if (parseHash().seg === "shop") await onRoute();
    } else {
      state.active = data.active || null;
      updateLiveChip();
      closeModal();
      if (data.stopped && data.stopped.duration >= 1000) {
        toast(`Saved ${fmtHMExact(data.stopped.duration / 1000)} of ${data.stopped.subjectName} · +1 coin 🪙`, "success");
      } else {
        toast("Timer stopped · +1 coin 🪙", "success");
      }
      await onRoute();
    }
  } catch (err) {
    setBusy(btn, false);
    if (err.code === "AD_NOT_FINISHED") {
      toast(err.message, "info");
      return;
    }
    closeModal();
    toast(err.message || "Could not claim the reward", "error");
    if (reason === "stop_timer") await onRoute();
  }
}

async function actionStopTimer() {
  await startAdFlow("stop_timer");
}

async function actionQuickSubject(name) {
  if (!name) return;
  const colors = state.config.colors || ["#F0523F"];
  const color = colors[state.subjects.length % colors.length];
  const data = await api("/api/subjects", { method: "POST", body: { name, color } });
  state.subjects.push(data.subject);
  toast(`Added ${name} — tap it to start studying`, "success");
  await onRoute();
}

function openSubjectModal(subject) {
  const editing = Boolean(subject);
  const colors = state.config.colors || ["#3B82F6"];
  const current = (subject && subject.color) || colors[state.subjects.length % colors.length];
  const goalSecs = Number((subject && subject.goalSeconds) || 0);
  const gh = Math.floor(goalSecs / 3600);
  const gm = Math.floor((goalSecs % 3600) / 60);
  const gp = subject && subject.goalPeriod === "week" ? "week" : "day";
  openModal(`
    <div class="modal-head"><h3>${editing ? "Edit subject" : "New subject"}</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <form data-form="${editing ? "edit-subject" : "add-subject"}" data-id="${subject ? subject.id : ""}" novalidate>
      <div class="field"><label for="subj-name">Subject name</label><input id="subj-name" name="name" maxlength="30" placeholder="e.g. Organic Chemistry" value="${esc(subject ? subject.name : "")}" required /></div>
      <div class="field"><label>Colour</label>
        <div class="swatches">${colors.map((c) => `<label class="swatch" style="--c:${esc(c)}" title="${esc(c)}"><input type="radio" name="color" value="${esc(c)}" aria-label="Colour ${esc(c)}" ${c.toLowerCase() === String(current).toLowerCase() ? "checked" : ""} /></label>`).join("")}</div>
      </div>
      <div class="field">
        <label for="subj-goal-h">Study goal <span class="lbl-note">(optional — leave blank for no goal)</span></label>
        <div class="goal-input-row">
          <div class="goal-input"><input id="subj-goal-h" name="goalHours" type="number" min="0" max="168" step="1" inputmode="numeric" placeholder="0" value="${goalSecs ? gh : ""}" aria-label="Goal hours" /><span>h</span></div>
          <div class="goal-input"><input id="subj-goal-m" name="goalMinutes" type="number" min="0" max="59" step="5" inputmode="numeric" placeholder="0" value="${goalSecs && gm ? gm : ""}" aria-label="Goal minutes" /><span>m</span></div>
          <select name="goalPeriod" aria-label="Goal period">
            <option value="day" ${gp === "day" ? "selected" : ""}>per day</option>
            <option value="week" ${gp === "week" ? "selected" : ""}>per week</option>
          </select>
        </div>
        <p class="hint" style="margin-top:6px">Shown as a progress bar on your timer cards and Dashboard.</p>
      </div>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        ${editing ? `<button type="button" class="btn btn-danger-soft" data-action="delete-subject" data-id="${subject.id}">Delete</button>` : `<button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>`}
        <button type="submit" class="btn btn-primary">${editing ? "Save changes" : "Add subject"}</button>
      </div>
    </form>`);
}

function readGoalFromForm(fd) {
  const rawH = String(fd.get("goalHours") ?? "").trim();
  const rawM = String(fd.get("goalMinutes") ?? "").trim();
  const gh = rawH === "" ? 0 : Number(rawH);
  const gm = rawM === "" ? 0 : Number(rawM);
  if (!Number.isFinite(gh) || !Number.isFinite(gm) || gh < 0 || gm < 0) throw new Error("Goal hours and minutes must be positive numbers.");
  if (gm > 59) throw new Error("Goal minutes must be between 0 and 59.");
  if (!Number.isInteger(gh) && gh % 1 !== 0) throw new Error("Use whole hours for the goal.");
  const goalPeriod = fd.get("goalPeriod") === "week" ? "week" : "day";
  const goalSeconds = Math.round(gh * 3600 + gm * 60);
  if (goalSeconds > 0 && goalSeconds < 300) throw new Error("A study goal must be at least 5 minutes (or leave it empty).");
  if (goalSeconds > 0 && goalPeriod === "day" && goalSeconds > 86400) throw new Error("A daily goal can't be more than 24 hours.");
  if (goalSeconds > 604800) throw new Error("A goal can't be more than 168 hours per week.");
  return { goalSeconds, goalPeriod };
}

async function submitSubjectForm(form, id) {
  const fd = new FormData(form);
  const name = String(fd.get("name") || "").trim();
  const color = String(fd.get("color") || "");
  if (!name) throw new Error("Give your subject a name.");
  const { goalSeconds, goalPeriod } = readGoalFromForm(fd);
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    if (id === null) {
      const data = await api("/api/subjects", { method: "POST", body: { name, color, goalSeconds, goalPeriod } });
      state.subjects.push(data.subject);
      toast(`Added ${name}`, "success");
    } else {
      const data = await api(`/api/subjects/${id}`, { method: "PATCH", body: { name, color, goalSeconds, goalPeriod } });
      const idx = state.subjects.findIndex((s) => s.id === id);
      if (idx >= 0) state.subjects[idx] = data.subject;
      toast("Subject updated", "success");
    }
    const a = await api("/api/active").catch(() => null);
    if (a) {
      state.active = a.active;
      updateLiveChip();
    }
    closeModal();
    await onRoute();
  } finally {
    setBusy(btn, false);
  }
}

async function actionDeleteSubject(id) {
  await api(`/api/subjects/${id}`, { method: "DELETE" });
  state.subjects = state.subjects.filter((s) => s.id !== id);
  closeModal();
  toast("Subject deleted");
  await onRoute();
}

function toDateInputValue(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toTimeInputValue(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function openManualModal() {
  if (state.subjects.length === 0) {
    openModal(`
      <div class="modal-head"><h3>Add study time</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
      <p class="muted">You'll need a subject before you can log study time.</p>
      <div class="modal-actions"><button class="btn btn-ghost" data-action="close-modal">Cancel</button><button class="btn btn-primary" data-action="add-subject">Add a subject</button></div>`);
    return;
  }
  const now = new Date();
  const end = new Date(now.getTime());
  end.setSeconds(0, 0);
  const start = new Date(end.getTime() - 60 * 60 * 1000);
  openModal(`
    <div class="modal-head"><h3>Add study time</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <form data-form="manual-session" novalidate>
      <div class="field"><label for="ms-subject">Subject</label>
        <select id="ms-subject" name="subjectId">${state.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select>
      </div>
      <div class="field"><label for="ms-date">Date</label><input id="ms-date" name="date" type="date" value="${toDateInputValue(start)}" max="${toDateInputValue(now)}" required /></div>
      <div class="time-row">
        <div class="field"><label for="ms-start">Start time</label><input id="ms-start" name="start" type="time" value="${toTimeInputValue(start)}" required /></div>
        <div class="field"><label for="ms-end">End time</label><input id="ms-end" name="end" type="time" value="${toTimeInputValue(end)}" required /></div>
      </div>
      <p class="hint">Times before ${state.config.dayResetHour ?? 5}:00 AM count toward the previous study day.</p>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-primary">Add time</button>
      </div>
    </form>`);
}

async function submitManualForm(form) {
  const fd = new FormData(form);
  const subjectId = Number(fd.get("subjectId"));
  const dateStr = String(fd.get("date") || "");
  const startStr = String(fd.get("start") || "");
  const endStr = String(fd.get("end") || "");
  if (!dateStr || !startStr || !endStr) throw new Error("Fill in the date and both times.");
  const [y, m, d] = dateStr.split("-").map(Number);
  const [sh, sm] = startStr.split(":").map(Number);
  const [eh, em] = endStr.split(":").map(Number);
  const startDate = new Date(y, m - 1, d, sh, sm, 0, 0);
  const endDate = new Date(y, m - 1, d, eh, em, 0, 0);
  if (!(endDate.getTime() > startDate.getTime())) throw new Error("End time must be after start time (same day).");
  const dayKey = studyDayKey(startDate);
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const data = await api("/api/sessions", {
      method: "POST",
      body: {
        subjectId,
        dayKey,
        startedAt: startDate.getTime(),
        endedAt: endDate.getTime(),
      },
    });
    closeModal();
    toast(`Added ${fmtHMExact(data.duration / 1000)} of study time`, "success");
    await onRoute();
  } finally {
    setBusy(btn, false);
  }
}

// ---------------------------------------------------------------------------
// Stats page
// ---------------------------------------------------------------------------

const TRACKER_PRESETS = [
  { name: "Revision rounds", icon: "🔁", color: "#3b82f6", goal: 2, step: 1, period: "day" },
  { name: "Questions solved", icon: "✏️", color: "#22d3ee", goal: 30, step: 5, period: "day" },
  { name: "Mock tests", icon: "📝", color: "#a78bfa", goal: 1, step: 1, period: "week" },
  { name: "Lectures watched", icon: "🎧", color: "#34d399", goal: 2, step: 1, period: "day" },
];

const TRACKER_PERIOD_LABEL = { day: "per day", week: "per week", total: "all time" };
const TRACKER_ICON_SUGGESTIONS = ["📚", "✏️", "🔁", "🎯", "📝", "🧪", "🎧", "💧", "🏋️", "🧘", "🧠", "⏳"];

function areaChartHtml(points) {
  const W = 720;
  const H = 230;
  const padL = 46;
  const padR = 14;
  const padT = 18;
  const padB = 32;
  const maxRaw = Math.max(...points.map((p) => p.secs), 0);
  const max = Math.max(3600, Math.ceil((maxRaw * 1.12) / 3600) * 3600);
  const x = (i) => padL + (i * (W - padL - padR)) / (points.length - 1);
  const y = (s) => padT + (1 - Math.min(s, max) / max) * (H - padT - padB);
  const coords = points.map((p, i) => [x(i), y(p.secs)]);
  let line = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const [px, py] = coords[i - 1];
    const [cx, cy] = coords[i];
    const mx = (px + cx) / 2;
    line += ` C ${mx.toFixed(1)} ${py.toFixed(1)}, ${mx.toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`;
  }
  const baseY = H - padB;
  const area = `${line} L ${x(points.length - 1).toFixed(1)} ${baseY} L ${x(0).toFixed(1)} ${baseY} Z`;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const gy = y(max * f);
      return `<line x1="${padL}" x2="${W - padR}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}" class="ac-grid"/><text x="${padL - 9}" y="${(gy + 4).toFixed(1)}" text-anchor="end" class="ac-axis">${f === 0 ? "0" : fmtShortHours(max * f)}</text>`;
    })
    .join("");
  const n = points.length;
  const labels = points
    .map((p, i) => {
      if (i !== n - 1 && i % 2 !== 0) return "";
      const label = i === n - 1 ? "Today" : keyToDate(p.key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
      return `<text x="${x(i).toFixed(1)}" y="${H - 9}" text-anchor="middle" class="ac-axis">${esc(label)}</text>`;
    })
    .join("");
  const dots = points
    .map(
      (p, i) =>
        `<circle cx="${x(i).toFixed(1)}" cy="${y(p.secs).toFixed(1)}" r="${p.secs > 0 ? 3.6 : 2.2}" class="ac-dot${p.secs > 0 ? " on" : ""}"><title>${esc(fmtDayShort(p.key))}: ${fmtHM(p.secs)}</title></circle>`,
    )
    .join("");
  return `<div class="area-wrap"><svg viewBox="0 0 ${W} ${H}" class="area-svg" role="img" aria-label="Study time over the last ${n} days" preserveAspectRatio="xMidYMid meet">
    <defs>
      <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#60a5fa" stop-opacity="0.48"/><stop offset="1" stop-color="#3b82f6" stop-opacity="0.02"/></linearGradient>
      <linearGradient id="areaLine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient>
    </defs>
    ${grid}
    <path d="${area}" fill="url(#areaFill)"/>
    <path d="${line}" fill="none" stroke="url(#areaLine)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    ${dots}${labels}
  </svg></div>`;
}

function donutHtml(items, total, rangeLabel) {
  const R = 52;
  let acc = 0;
  const segs = items
    .map((it) => {
      const frac = total > 0 ? it.seconds / total : 0;
      if (frac <= 0) return "";
      const seg = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${esc(it.color)}" stroke-width="19" pathLength="100" stroke-dasharray="${(frac * 100).toFixed(3)} ${(100 - frac * 100).toFixed(3)}" stroke-dashoffset="${(-acc * 100).toFixed(3)}"><title>${esc(it.name)}: ${fmtHM(it.seconds)}</title></circle>`;
      acc += frac;
      return seg;
    })
    .join("");
  return `<div class="donut-wrap">
    <svg viewBox="0 0 140 140" class="donut-svg" role="img" aria-label="Study time by subject">
      <circle cx="70" cy="70" r="${R}" fill="none" stroke="rgba(120,155,255,0.13)" stroke-width="19"/>
      ${segs}
    </svg>
    <div class="donut-center"><b>${fmtHM(total)}</b><span>${esc(rangeLabel)}</span></div>
  </div>`;
}

function goalsSectionHtml(goals) {
  if (!goals.length) {
    return `<div class="empty-inline"><p>No subject goals yet.</p><p class="small">Open a subject and give it a daily or weekly hour target.</p><div class="goal-empty-actions"><button class="btn btn-soft btn-sm" data-action="add-subject">+ Add a subject with a goal</button></div></div>`;
  }
  return `<div class="goal-list">${goals
    .map((g) => {
      const pct = Math.min(100, Math.round((g.current / g.goalSeconds) * 100));
      const left = Math.max(0, g.goalSeconds - g.current);
      const periodLabel = g.goalPeriod === "week" ? "This week" : "Today";
      return `<div class="goal-row">
        <div class="goal-top">
          <span class="goal-name"><i style="background:${esc(g.color)}"></i><span class="goal-title">${esc(g.name)}</span><span class="goal-period">${g.goalPeriod === "week" ? "Weekly" : "Daily"}</span></span>
          <span class="goal-val"><b>${fmtHM(g.current)}</b> / ${fmtHM(g.goalSeconds)}</span>
          <button class="goal-edit" data-action="edit-subject" data-id="${g.id}" aria-label="Edit goal for ${esc(g.name)}" title="Edit goal">${svgIcon("edit", 14)}</button>
        </div>
        <div class="goal-bar" title="${esc(periodLabel)}: ${fmtHM(g.current)} of ${fmtHM(g.goalSeconds)}"><i style="width:${pct}%;background:${esc(g.color)}"></i></div>
        <div class="goal-top">
          <span class="muted small" style="flex:1">${g.met ? `${periodLabel}: goal complete — nice work!` : `${fmtHM(left)} to go ${g.goalPeriod === "week" ? "this week" : "today"}`}</span>
          <span class="goal-badge${g.met ? "" : " miss"}">${g.met ? "✓ Hit" : pct + "%"}</span>
        </div>
      </div>`;
    })
    .join("")}</div>`;
}

function trackersSectionHtml(trackers) {
  if (!trackers.length) {
    return `<div class="empty-inline"><p>No trackers yet.</p><p class="small">Track habits and revision counts — tap a step button as you go.</p></div>
      <div class="tracker-presets"><p>Start with a ready-made tracker:</p><div class="chips">${TRACKER_PRESETS.map((p, i) => `<button class="chip-btn" data-action="preset-tracker" data-preset="${i}">${esc(p.icon)} ${esc(p.name)} · ${p.goal}${p.period === "week" ? "/wk" : ""}</button>`).join("")}</div></div>`;
  }
  return `<div class="tracker-grid">${trackers.map(trackerCardHtml).join("")}</div>`;
}

function trackerCardHtml(t) {
  const pct = Math.min(100, Math.round((t.value / Math.max(1, t.goal)) * 100));
  return `<div class="tracker-card${t.done ? " done" : ""}" style="--tc:${esc(t.color)}" data-tracker-id="${t.id}">
    <div class="tracker-top">
      <span class="tracker-icon" aria-hidden="true">${esc(t.icon)}</span>
      <button class="icon-btn tracker-edit" data-action="edit-tracker" data-id="${t.id}" aria-label="Edit ${esc(t.name)}" title="Edit tracker">${svgIcon("edit", 15)}</button>
    </div>
    <p class="tracker-name">${esc(t.name)}</p>
    <p class="tracker-value"><b>${t.value}</b><span>/ ${t.goal}</span>${t.done ? '<em class="goal-badge">✓ Done</em>' : ""}</p>
    <div class="tracker-bar"><i style="width:${pct}%"></i></div>
    <div class="tracker-foot">
      <span class="tracker-period">${TRACKER_PERIOD_LABEL[t.period] || esc(t.period)}</span>
      <div class="tracker-actions">
        <button class="tracker-step minus" data-action="tracker-inc" data-id="${t.id}" data-delta="${-t.step}" aria-label="Remove ${t.step}" ${t.value <= 0 ? "disabled" : ""}>−${t.step}</button>
        <button class="tracker-step plus" data-action="tracker-inc" data-id="${t.id}" data-delta="${t.step}" aria-label="Add ${t.step}">+${t.step}</button>
      </div>
    </div>
  </div>`;
}

function swapTrackerCard(t) {
  const card = document.querySelector(`.tracker-card[data-tracker-id="${t.id}"]`);
  if (card) card.outerHTML = trackerCardHtml(t);
}

async function renderStats(id, token) {
  const page = document.getElementById("page");
  const todayKey = studyDayKey();
  const from = addDaysKey(todayKey, -139);
  const [statsData, sessionsData, subjectsData, trackersData, todosData] = await Promise.all([
    api(`/api/stats?from=${from}&to=${todayKey}`),
    api(`/api/sessions?day=${todayKey}`),
    api("/api/subjects"),
    api(`/api/trackers?day=${todayKey}`),
    api(`/api/todos?day=${todayKey}`),
  ]);
  if (token !== routeSeq) return;

  state.subjects = subjectsData.subjects || [];
  const trackers = trackersData.trackers || [];
  state.ui.trackers = trackers;
  const todos = todosData.todos || [];
  const doneTodos = todos.filter((t) => t.done).length;

  const days = statsData.days || [];
  const dayTotals = dayTotalsFromStats(days);
  const todayTotal = dayTotals[todayKey] || 0;

  const weekStart = addDaysKey(todayKey, -dayOfWeekMon(todayKey));
  const monthStart = `${todayKey.slice(0, 8)}01`;
  let weekTotal = 0;
  let monthTotal = 0;
  for (const [k, v] of Object.entries(dayTotals)) {
    if (k >= weekStart && k <= todayKey) weekTotal += v;
    if (k >= monthStart && k <= todayKey) monthTotal += v;
  }
  const streak = calcStreak(dayTotals, todayKey);

  // per-subject totals for today & this week
  const subjToday = {};
  const subjWeek = {};
  for (const d of days) {
    const key = d.subjectId ?? "none";
    if (d.dayKey === todayKey) subjToday[key] = (subjToday[key] || 0) + d.seconds;
    if (d.dayKey >= weekStart && d.dayKey <= todayKey) subjWeek[key] = (subjWeek[key] || 0) + d.seconds;
  }
  const goals = state.subjects
    .filter((s) => Number(s.goalSeconds) > 0)
    .map((s) => {
      const current = s.goalPeriod === "week" ? subjWeek[s.id] || 0 : subjToday[s.id] || 0;
      return {
        id: s.id,
        name: s.name,
        color: s.color,
        goalSeconds: Number(s.goalSeconds),
        goalPeriod: s.goalPeriod === "week" ? "week" : "day",
        current,
        met: current >= Number(s.goalSeconds),
      };
    });
  const dailySubjectGoals = goals.filter((g) => g.goalPeriod === "day");
  const goalsHit = dailySubjectGoals.filter((g) => g.met).length + trackers.filter((t) => t.done).length;
  const goalsTotal = dailySubjectGoals.length + trackers.length;

  // last 14 days for the area chart
  const last14 = [];
  for (let i = 13; i >= 0; i--) {
    const k = addDaysKey(todayKey, -i);
    last14.push({ key: k, secs: dayTotals[k] || 0 });
  }
  const last14Total = last14.reduce((a, d) => a + d.secs, 0);
  const activeDays14 = last14.filter((d) => d.secs > 0).length;

  // last 7 days bars
  const last7 = last14.slice(-7);
  const last7Total = last7.reduce((a, d) => a + d.secs, 0);

  // heatmap: 20 weeks ending with the current week
  const gridStart = addDaysKey(weekStart, -19 * 7);
  let heatCells = "";
  const dowNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  for (let row = 0; row < 7; row++) {
    if (row % 2 === 0) {
      heatCells += `<span class="hm-dow" style="grid-column:1;grid-row:${row + 2}">${dowNames[row]}</span>`;
    }
    for (let col = 0; col < 20; col++) {
      const key = addDaysKey(gridStart, col * 7 + row);
      if (key > todayKey) continue;
      const secs = dayTotals[key] || 0;
      const lvl = secs === 0 ? 0 : secs < 3600 ? 1 : secs < 7200 ? 2 : secs < 14400 ? 3 : 4;
      heatCells += `<i class="hm-cell l${lvl}${key === todayKey ? " today" : ""}" style="grid-column:${col + 2};grid-row:${row + 2}" title="${esc(fmtDayShort(key))}: ${fmtHM(secs)}"></i>`;
    }
  }

  // subject split for selected range (donut + legend)
  const range = state.ui.statsRange === "month" ? "month" : "week";
  const rangeStart = range === "month" ? monthStart : weekStart;
  const map = new Map();
  for (const d of days) {
    if (d.dayKey < rangeStart || d.dayKey > todayKey) continue;
    const k = d.subjectId ?? "none";
    const cur = map.get(k) || { name: d.subjectName || "Deleted subject", color: d.subjectColor || "#94a3b8", seconds: 0 };
    cur.seconds += d.seconds;
    map.set(k, cur);
  }
  const breakdown = [...map.values()].sort((a, b) => b.seconds - a.seconds);
  const breakdownTotal = breakdown.reduce((a, d) => a + d.seconds, 0);
  const rangeLabel = range === "month" ? "this month" : "this week";

  const legendHtml = breakdown.length
    ? breakdown
        .map((d) => {
          const pct = breakdownTotal > 0 ? Math.round((d.seconds / breakdownTotal) * 100) : 0;
          return `<div class="dl-row"><span class="dl-dot" style="background:${esc(d.color)}"></span><span class="dl-name">${esc(d.name)}</span><span class="dl-val"><b>${fmtHM(d.seconds)}</b> · ${pct}%</span></div>`;
        })
        .join("")
    : `<div class="empty-inline"><p>No study time yet</p><p class="small">Start a timer and your subjects will show up here.</p></div>`;

  page.innerHTML = `
    <section class="page-head">
      <div>
        <p class="eyebrow">Dashboard · ${esc(fmtDayLong(todayKey))}</p>
        <h1>Your study dashboard</h1>
        <p class="muted">Goals, trackers and charts — everything you've logged, at a glance.</p>
      </div>
    </section>
    <div class="summary-grid dash-summary">
      <div class="card stat-card highlight"><span class="stat-emoji" aria-hidden="true">⏱</span><p class="stat-label">Today</p><p class="stat-value">${fmtHM(todayTotal)}</p><p class="stat-sub">${todayTotal > 0 ? "Keep the momentum going" : "Nothing logged yet — start a timer"}</p></div>
      <div class="card stat-card"><span class="stat-emoji" aria-hidden="true">📅</span><p class="stat-label">This week</p><p class="stat-value">${fmtHM(weekTotal)}</p><p class="stat-sub">Since Monday</p></div>
      <div class="card stat-card"><span class="stat-emoji" aria-hidden="true">🗓</span><p class="stat-label">This month</p><p class="stat-value">${fmtHM(monthTotal)}</p><p class="stat-sub">Since ${esc(fmtDayShort(monthStart))}</p></div>
      <div class="card stat-card"><span class="stat-emoji" aria-hidden="true">🔥</span><p class="stat-label">Current streak</p><p class="stat-value">${streak} <span class="stat-unit">day${streak === 1 ? "" : "s"}</span></p><p class="stat-sub">${streak > 0 ? "Don't break the chain 🔥" : "Study today to start one"}</p></div>
      <div class="card stat-card"><span class="stat-emoji" aria-hidden="true">🎯</span><p class="stat-label">Goals met today</p><p class="stat-value">${goalsTotal ? `${goalsHit}<span class="stat-unit"> / ${goalsTotal}</span>` : "—"}</p><p class="stat-sub">${goalsTotal ? "Daily subject goals + trackers" : "Set a subject goal or a tracker below"}</p></div>
      <div class="card stat-card"><span class="stat-emoji" aria-hidden="true">✅</span><p class="stat-label">To-dos done</p><p class="stat-value">${todos.length ? `${doneTodos}<span class="stat-unit"> / ${todos.length}</span>` : "—"}</p><p class="stat-sub">${todos.length ? (doneTodos === todos.length ? "All done for today 🎉" : "From today's planner") : "Nothing planned for today"}</p></div>
    </div>

    <div class="dash-row">
      <section class="card chart-card">
        <div class="card-head"><h2>Last 14 days</h2><span class="muted small">${fmtHM(last14Total)} total · ${activeDays14} active day${activeDays14 === 1 ? "" : "s"}</span></div>
        ${areaChartHtml(last14)}
      </section>
      <section class="card breakdown-card">
        <div class="card-head">
          <h2>By subject</h2>
          <div class="seg" role="tablist">
            <button class="${range === "week" ? "active" : ""}" data-action="stats-range" data-range="week">Week</button>
            <button class="${range === "month" ? "active" : ""}" data-action="stats-range" data-range="month">Month</button>
          </div>
        </div>
        <div class="donut-layout">
          ${donutHtml(breakdown, breakdownTotal, rangeLabel)}
          <div class="donut-legend">${legendHtml}</div>
        </div>
      </section>
    </div>

    <div class="dash-row even">
      <section class="card chart-card">
        <div class="card-head"><h2>This week</h2><span class="muted small">Last 7 days · ${fmtHM(last7Total)} total</span></div>
        ${barChartHtml(last7, todayKey)}
      </section>
      <section class="card goals-card">
        <div class="card-head"><h2>Subject goals</h2><button class="btn btn-ghost btn-sm" data-action="add-subject">${svgIcon("plus", 15)} New goal</button></div>
        ${goalsSectionHtml(goals)}
      </section>
    </div>

    <section class="card trackers-card">
      <div class="card-head"><h2>Trackers</h2><button class="btn btn-ghost btn-sm" data-action="new-tracker">${svgIcon("plus", 15)} New tracker</button></div>
      ${trackersSectionHtml(trackers)}
    </section>

    <section class="card heatmap-card">
      <div class="card-head">
        <h2>Study heatmap</h2>
        <div class="heat-legend"><span>Less</span><i class="lg0"></i><i class="lg1"></i><i class="lg2"></i><i class="lg3"></i><i class="lg4"></i><span>More</span></div>
      </div>
      <div class="heat-scroll"><div class="heat-grid">${heatCells}</div></div>
    </section>

    <section class="card planner-timeline-card">
      <div class="card-head">
        <h2>10-minute planner · Today</h2>
        <span class="muted small">Each block = 10 minutes · ${state.config.dayResetHour ?? 5}:00 AM to ${state.config.dayResetHour ?? 5}:00 AM</span>
      </div>
      ${plannerGridHtml(sessionsData.sessions || [], todayKey)}
    </section>`;

  globalTick();
}

function barChartHtml(days, todayKey) {
  const max = Math.max(...days.map((d) => d.secs), 1);
  return `<div class="bars">${days
    .map((d) => {
      const pct = d.secs > 0 ? Math.max(4, Math.round((d.secs / max) * 100)) : 0;
      const dow = keyToDate(d.key).toLocaleDateString(undefined, { weekday: "short" });
      return `<div class="bar-col ${d.key === todayKey ? "today" : ""}" title="${esc(fmtDayShort(d.key))}: ${fmtHM(d.secs)}">
        <span class="bar-val">${d.secs > 0 ? fmtShortHours(d.secs) : ""}</span>
        <div class="bar-track"><div class="bar-fill" style="height:${pct}%"></div></div>
        <span class="bar-label">${d.key === todayKey ? "Today" : esc(dow)}</span>
      </div>`;
    })
    .join("")}</div>`;
}

function plannerGridHtml(sessions, dayKey) {
  const [y, m, d] = dayKey.split("-").map(Number);
  const resetHour = state.config.dayResetHour ?? 5;
  const dayStart = new Date(y, m - 1, d, resetHour, 0, 0, 0).getTime();
  const SLICE = 10 * 60 * 1000;
  const subjectById = new Map(state.subjects.map((s) => [s.id, s]));
  const rows = [];
  for (let hour = 0; hour < 24; hour++) {
    let cells = "";
    for (let q = 0; q < 6; q++) {
      const sliceStart = dayStart + (hour * 6 + q) * SLICE;
      const sliceEnd = sliceStart + SLICE;
      let best = null;
      let bestOverlap = 0;
      for (const s of sessions) {
        const overlap = Math.min(s.endedAt, sliceEnd) - Math.max(s.startedAt, sliceStart);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          best = s;
        }
      }
      const covered = best && bestOverlap >= 3 * 60 * 1000;
      const sub = best && best.subjectId != null ? subjectById.get(best.subjectId) : null;
      const color = sub ? sub.color : "#94a3b8";
      const name = sub ? sub.name : "Deleted subject";
      const label = `${fmtClock(sliceStart)}–${fmtClock(sliceEnd)}`;
      cells += covered
        ? `<i class="pg-cell filled" style="background:${esc(color)}" title="${esc(label)} · ${esc(name)}"></i>`
        : `<i class="pg-cell" title="${esc(label)}"></i>`;
    }
    const hourLabel = new Date(dayStart + hour * 3600000).toLocaleTimeString(undefined, { hour: "numeric" });
    rows.push(`<div class="pg-row"><span class="pg-hour">${esc(hourLabel)}</span><div class="pg-cells">${cells}</div></div>`);
  }
  return `<div class="pg-grid">${rows.join("")}</div>`;
}

// ---------------------------------------------------------------------------
// Trackers (custom counters: modals & actions)
// ---------------------------------------------------------------------------

function openTrackerModal(tracker) {
  const editing = Boolean(tracker);
  const colors = ["#3b82f6", "#22d3ee", "#a78bfa", "#34d399", "#fbbf24", "#f472b6", "#fb7185", "#94a3b8"];
  const current = (tracker && tracker.color) || colors[0];
  openModal(`
    <div class="modal-head"><h3>${editing ? "Edit tracker" : "New tracker"}</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <form data-form="${editing ? "edit-tracker" : "add-tracker"}" data-id="${tracker ? tracker.id : ""}" novalidate>
      <div class="two-col">
        <div class="field"><label for="trk-icon">Icon</label><input id="trk-icon" name="icon" maxlength="8" value="${esc(tracker ? tracker.icon : "🎯")}" placeholder="🎯" /></div>
        <div class="field"><label for="trk-name">Name</label><input id="trk-name" name="name" maxlength="40" value="${esc(tracker ? tracker.name : "")}" placeholder="e.g. Revision rounds" required /></div>
      </div>
      <div class="icon-suggest">${TRACKER_ICON_SUGGESTIONS.map((ic) => `<button type="button" data-action="set-tracker-icon" data-icon="${esc(ic)}" aria-label="Use icon ${esc(ic)}">${esc(ic)}</button>`).join("")}</div>
      <div class="field" style="margin-top:14px"><label>Colour</label>
        <div class="swatches">${colors.map((c) => `<label class="swatch" style="--c:${esc(c)}" title="${esc(c)}"><input type="radio" name="color" value="${esc(c)}" aria-label="Colour ${esc(c)}" ${c === current ? "checked" : ""} /></label>`).join("")}</div>
      </div>
      <div class="two-col">
        <div class="field"><label for="trk-goal">Target</label><input id="trk-goal" name="goal" type="number" min="1" max="100000" step="1" inputmode="numeric" value="${tracker ? tracker.goal : 2}" required /></div>
        <div class="field"><label for="trk-step">Step per tap</label><input id="trk-step" name="step" type="number" min="1" max="10000" step="1" inputmode="numeric" value="${tracker ? tracker.step : 1}" required /></div>
      </div>
      <div class="field"><label for="trk-period">Resets</label>
        <select id="trk-period" name="period">
          <option value="day" ${!tracker || tracker.period === "day" ? "selected" : ""}>Every day</option>
          <option value="week" ${tracker && tracker.period === "week" ? "selected" : ""}>Every week</option>
          <option value="total" ${tracker && tracker.period === "total" ? "selected" : ""}>Never — running total</option>
        </select>
      </div>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        ${editing ? `<button type="button" class="btn btn-danger-soft" data-action="delete-tracker" data-id="${tracker.id}">Delete</button>` : `<button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>`}
        <button type="submit" class="btn btn-primary">${editing ? "Save tracker" : "Add tracker"}</button>
      </div>
    </form>`);
}

async function submitTrackerForm(form, id) {
  const fd = new FormData(form);
  const name = String(fd.get("name") || "").trim();
  const icon = String(fd.get("icon") || "").trim() || "🎯";
  const color = String(fd.get("color") || "#3b82f6");
  const goal = Number(fd.get("goal"));
  const step = Number(fd.get("step"));
  const period = String(fd.get("period") || "day");
  if (!name) throw new Error("Give your tracker a name.");
  if (!Number.isFinite(goal) || goal < 1 || Math.floor(goal) !== goal) throw new Error("Target must be a whole number of at least 1.");
  if (!Number.isFinite(step) || step < 1 || Math.floor(step) !== step) throw new Error("Step must be a whole number of at least 1.");
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const body = { name, icon, color, goal, step, period };
    if (id === null) await api("/api/trackers", { method: "POST", body });
    else await api(`/api/trackers/${id}`, { method: "PATCH", body });
    closeModal();
    toast(id === null ? `Tracker "${name}" added` : "Tracker updated", "success");
    await onRoute();
  } finally {
    setBusy(btn, false);
  }
}

// Optimistic tracker step: the card updates the instant it's tapped, then a
// background GET reconciles with server truth once all in-flight taps settle.
async function actionTrackerIncrement(id, delta) {
  const list = state.ui.trackers || [];
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const current = list[idx];
  const optimistic = {
    ...current,
    value: Math.max(0, Number(current.value || 0) + delta),
  };
  optimistic.done = optimistic.value >= optimistic.goal;
  state.ui.trackers[idx] = optimistic;
  swapTrackerCard(optimistic);

  state.ui.trackerPending[id] = (state.ui.trackerPending[id] || 0) + 1;
  try {
    await api(`/api/trackers/${id}/increment`, { method: "POST", body: { delta, dayKey: studyDayKey() } });
  } catch (err) {
    toast(err.message || "Couldn't update tracker", "error");
  } finally {
    state.ui.trackerPending[id] = Math.max(0, (state.ui.trackerPending[id] || 1) - 1);
    if (state.ui.trackerPending[id] === 0) {
      delete state.ui.trackerPending[id];
      reconcileTracker(id);
    }
  }
}

async function reconcileTracker(id) {
  try {
    const data = await api(`/api/trackers?day=${studyDayKey()}`);
    if ((state.ui.trackerPending[id] || 0) > 0) return; // newer tap in flight — let it settle first
    const fresh = data.trackers || [];
    state.ui.trackers = fresh;
    const t = fresh.find((x) => x.id === id);
    if (t) swapTrackerCard(t);
  } catch {
    /* keep the optimistic card if the reconcile call fails */
  }
}

async function actionDeleteTracker(id) {
  await api(`/api/trackers/${id}`, { method: "DELETE" });
  closeModal();
  toast("Tracker deleted");
  await onRoute();
}

async function actionPresetTracker(index) {
  const p = TRACKER_PRESETS[index];
  if (!p) return;
  await api("/api/trackers", { method: "POST", body: { ...p } });
  toast(`Tracker "${p.name}" added — tap +${p.step} as you go`, "success");
  await onRoute();
}

// ---------------------------------------------------------------------------
// Avatar shop, coins & rewarded ads for avatars
// ---------------------------------------------------------------------------

function openEarnCoinsModal(av, coins, price) {
  const rarity = rarityOf(av.rarity);
  const need = Math.max(1, price - coins);
  openModal(`
    <div class="modal-head"><h3>Need ${need} more coin${need === 1 ? "" : "s"}</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <div class="account-head">
      <span class="shop-avatar" style="background:${av.bg}" role="img" aria-label="${esc(av.name)}">${av.emoji}</span>
      <div>
        <p class="account-name">${esc(av.name)}</p>
        <p class="small" style="color:var(--ink-2)">${esc(rarity.label)} · ${price} coin${price === 1 ? "" : "s"}</p>
        <p class="small" style="color:var(--ink-2)">You have <b data-coin-count>${coins}</b> coin${coins === 1 ? "" : "s"}</p>
      </div>
    </div>
    <p class="muted">You earn <strong>1 coin for every rewarded ad</strong> you watch. Watch an ad now — once you have enough coins, ${esc(av.name)} unlocks and equips automatically.</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
      <button class="btn btn-primary" data-action="earn-and-unlock" data-id="${esc(av.id)}">Watch ad · +1 coin 🪙</button>
    </div>`);
}

async function actionUnlockAvatar(id) {
  const av = avatarOf(id);
  if (!av) return;
  try {
    const data = await api("/api/avatars/unlock", { method: "POST", body: { id } });
    if (state.user) {
      state.user.coins = data.coins;
      state.user.avatar = data.avatar || id;
    }
    updateCoinChips();
    closeModal();
    toast(`${data.message || `Unlocked ${av.name}`} — equipped!`, "success");
    await onRoute();
  } catch (err) {
    if (err.status === 402 && err.code === "NOT_ENOUGH_COINS") {
      const price = rarityOf(av.rarity).price;
      const coins = err.data && typeof err.data.coins === "number" ? err.data.coins : state.user ? state.user.coins || 0 : 0;
      openEarnCoinsModal(av, coins, price);
      return;
    }
    throw err;
  }
}

async function actionEquipAvatar(id) {
  const data = await api("/api/avatars/equip", { method: "POST", body: { id: id || "" } });
  if (state.user) state.user.avatar = data.avatar || "";
  toast(data.avatar ? "Avatar equipped" : "Avatar removed", "success");
  await onRoute();
}

async function renderShop(id, token) {
  const page = document.getElementById("page");
  const data = await api("/api/avatars");
  if (token !== routeSeq) return;
  if (state.user) {
    state.user.coins = Number(data.coins || 0);
    state.user.avatar = data.avatar || "";
  }
  const owned = new Set(data.owned || []);
  const avatars = data.avatars || state.config.avatars || [];
  const rarities = data.rarities || state.config.rarities || [];
  const rarityById = new Map(rarities.map((r) => [r.id, r]));
  const coins = Number(data.coins || 0);
  const equippedId = data.avatar || "";
  const order = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const sorted = avatars.slice().sort((a, b) => (order[a.rarity] ?? 9) - (order[b.rarity] ?? 9));

  const cards = sorted
    .map((av) => {
      const r = rarityById.get(av.rarity) || { label: av.rarity, price: 1, color: "#9fb4e8" };
      const isOwned = owned.has(av.id);
      const isEquipped = equippedId === av.id;
      let actionHtml = "";
      let stateTag = "";
      if (isEquipped) {
        stateTag = '<span class="tag shop-state">Equipped</span>';
        actionHtml = `<button class="btn btn-ghost btn-sm" data-action="unequip-avatar">Remove avatar</button>`;
      } else if (isOwned) {
        actionHtml = `<button class="btn btn-primary btn-sm" data-action="equip-avatar" data-id="${esc(av.id)}">Equip</button>`;
      } else {
        const short = coins < r.price;
        actionHtml = `<button class="btn btn-soft btn-sm" data-action="unlock-avatar" data-id="${esc(av.id)}">Unlock · ${r.price} 🪙${short ? " · earn" : ""}</button>`;
      }
      return `<div class="shop-card${isEquipped ? " equipped" : ""} ${isOwned ? "owned" : "locked"}" style="--r:${esc(r.color)}" data-av-name="${esc(av.name.toLowerCase())}" data-av-rarity="${esc(av.rarity)}">
        ${stateTag}
        <span class="shop-avatar" style="background:${av.bg}" role="img" aria-label="${esc(av.name)}">${av.emoji}</span>
        <p class="shop-name">${esc(av.name)}</p>
        <span class="rarity-badge shop-rar" style="--r:${esc(r.color)}">${esc(r.label)} · ${r.price} 🪙</span>
        <div class="shop-actions">${actionHtml}</div>
      </div>`;
    })
    .join("");

  page.innerHTML = `
    <a class="back-link" href="#/timer">← Back to timer</a>
    <section class="page-head shop-head">
      <div>
        <p class="eyebrow">Avatar studio</p>
        <h1>Avatar shop</h1>
        <p class="muted">Watch a rewarded ad to earn 1 coin, then unlock avatars by rarity. Your avatar shows up across Padho — in groups, on the leaderboard and on your profile.</p>
      </div>
      <div class="coin-balance">
        <span aria-hidden="true">🪙</span><b data-coin-count>${coins}</b><small>coins</small>
        <button class="btn btn-primary btn-sm" data-action="earn-coins">Watch ad · +1 coin</button>
      </div>
    </section>
    <div class="rarity-legend">
      ${rarities.map((r) => `<span class="rarity-badge" style="--r:${esc(r.color)}">${esc(r.label)} · ${r.price} 🪙</span>`).join("")}
      <span class="muted small" style="align-self:center">1 ad = 1 coin</span>
    </div>
    <div class="shop-toolbar">
      <label class="shop-search-wrap" for="shop-search">
        <span class="shop-search-ico" aria-hidden="true">${svgIcon("search", 17)}</span>
        <input id="shop-search" class="input shop-search" type="search" data-shop-search value="${esc(state.ui.shopQuery || "")}" placeholder="Search avatars by name or rarity…" aria-label="Search avatars" autocomplete="off" />
      </label>
      <span class="muted small shop-count" id="shop-count" aria-live="polite">${sorted.length} avatar${sorted.length === 1 ? "" : "s"}</span>
    </div>
    <div class="shop-grid" id="shop-grid">${cards}</div>
    <div class="card empty-state shop-empty" id="shop-empty" hidden>
      <div class="empty-emoji">🔍</div>
      <h3>No avatars match</h3>
      <p class="muted" data-shop-empty-text>Try a different name or rarity.</p>
      <button class="btn btn-soft btn-sm" data-action="clear-shop-search">Clear search</button>
    </div>`;
  if (state.ui.shopQuery) filterShopCards(state.ui.shopQuery);
}

// Client-side avatar filter (debounced from the search box).
function filterShopCards(raw) {
  const q = String(raw || "").trim().toLowerCase();
  state.ui.shopQuery = String(raw || "");
  const grid = document.getElementById("shop-grid");
  if (!grid) return;
  let visible = 0;
  let total = 0;
  $$(".shop-card", grid).forEach((card) => {
    total++;
    const rarity = card.dataset.avRarity || "";
    const r = rarityOf(rarity);
    const hay = `${card.dataset.avName || ""} ${rarity} ${r.label || ""} ${r.id || ""}`.toLowerCase();
    const show = !q || hay.includes(q);
    card.hidden = !show;
    if (show) visible++;
  });
  const empty = document.getElementById("shop-empty");
  if (empty) {
    empty.hidden = visible > 0;
    const text = empty.querySelector("[data-shop-empty-text]");
    if (text) text.textContent = `No avatars match “${q}”. Try a name, or a rarity like common, rare, epic or legendary.`;
  }
  const count = document.getElementById("shop-count");
  if (count) count.textContent = q ? `${visible} of ${total} avatar${total === 1 ? "" : "s"}` : `${total} avatar${total === 1 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// Planner (todos) page
// ---------------------------------------------------------------------------

async function renderPlan(id, token) {
  const page = document.getElementById("page");
  if (!state.ui.planDay) state.ui.planDay = studyDayKey();
  const day = state.ui.planDay;
  const todayKey = studyDayKey();
  const [todosData, statsData] = await Promise.all([
    api(`/api/todos?day=${day}`),
    api(`/api/stats?from=${day}&to=${day}`),
  ]);
  if (token !== routeSeq) return;

  const todos = todosData.todos || [];
  const doneCount = todos.filter((t) => t.done).length;
  const undoneCount = todos.length - doneCount;
  const pct = todos.length ? Math.round((doneCount / todos.length) * 100) : 0;
  const totalSecs = (statsData.days || []).reduce((a, d) => a + d.seconds, 0);
  const isToday = day === todayKey;
  const dayTitle = isToday ? "Today" : keyToDate(day).toLocaleDateString(undefined, { weekday: "long" });

  page.innerHTML = `
    <section class="page-head">
      <div>
        <p class="eyebrow">Daily planner</p>
        <h1>To-dos</h1>
      </div>
    </section>
    <div class="card plan-card">
      <div class="plan-nav">
        <button class="icon-btn" data-action="plan-prev" aria-label="Previous day">‹</button>
        <div class="plan-date">
          <strong>${esc(dayTitle)}</strong>
          <span>${esc(fmtDayShort(day))} · studied ${fmtHM(totalSecs)}</span>
        </div>
        <button class="icon-btn" data-action="plan-next" aria-label="Next day">›</button>
      </div>
      ${!isToday ? `<div class="plan-today-row"><button class="btn btn-soft btn-sm" data-action="plan-today">Jump to today</button></div>` : ""}
      <form class="todo-form" data-form="add-todo" novalidate>
        <input class="input" name="text" maxlength="200" placeholder="What will you study next?" autocomplete="off" required />
        <button class="btn btn-primary" type="submit">Add task</button>
      </form>
      ${
        todos.length
          ? `<div class="todo-progress"><div class="progress"><div class="progress-fill" style="width:${pct}%"></div></div><span>${doneCount} of ${todos.length} done</span></div>
             <ul class="todo-list">${todos
               .map(
                 (t) => `<li class="todo-item ${t.done ? "done" : ""}">
                   <button class="todo-check" data-action="toggle-todo" data-id="${t.id}" data-done="${t.done ? "1" : "0"}" aria-label="${t.done ? "Mark as not done" : "Mark as done"}">${t.done ? svgIcon("check", 15) : ""}</button>
                   <span class="todo-text">${esc(t.text)}</span>
                   <button class="icon-btn todo-del" data-action="delete-todo" data-id="${t.id}" aria-label="Delete task">${svgIcon("trash", 16)}</button>
                 </li>`,
               )
               .join("")}</ul>
             <div class="todo-foot">
               <button class="btn btn-ghost btn-sm" data-action="carry-todos" ${undoneCount === 0 ? "disabled" : ""}>Move ${undoneCount} unfinished to next day →</button>
             </div>`
          : `<div class="empty-inline"><p>No tasks for this day yet.</p><p class="small">Break your study into small, checkable tasks.</p></div>`
      }
    </div>`;
}

async function submitAddTodo(form) {
  const fd = new FormData(form);
  const text = String(fd.get("text") || "").trim();
  if (!text) return;
  const day = state.ui.planDay || studyDayKey();
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    await api("/api/todos", { method: "POST", body: { dayKey: day, text } });
    await onRoute();
  } finally {
    setBusy(btn, false);
  }
}

async function actionCarryTodos() {
  const day = state.ui.planDay || studyDayKey();
  const next = addDaysKey(day, 1);
  const data = await api("/api/todos/carry", { method: "POST", body: { from: day, to: next } });
  if (data.moved > 0) {
    toast(`Moved ${data.moved} task${data.moved === 1 ? "" : "s"} to ${fmtDayShort(next)}`, "success");
    state.ui.planDay = next;
  } else {
    toast("No unfinished tasks to move");
  }
  await onRoute();
}

// Optimistic to-do toggle: the checkbox, progress bar and carry button update
// immediately, then roll back if the server rejects the change.
function updateTodoProgressDom() {
  const list = document.querySelector(".todo-list");
  if (!list) return;
  const items = $$(".todo-item", list);
  const done = items.filter((li) => li.classList.contains("done")).length;
  const total = items.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const prog = document.querySelector(".todo-progress");
  if (prog) {
    const fill = prog.querySelector(".progress-fill");
    const label = prog.querySelector("span");
    if (fill) fill.style.width = `${pct}%`;
    if (label) label.textContent = `${done} of ${total} done`;
  }
  const carry = document.querySelector('[data-action="carry-todos"]');
  if (carry) {
    const undone = total - done;
    carry.disabled = undone === 0;
    carry.textContent = `Move ${undone} unfinished to next day →`;
  }
}

function paintTodoItem(li, btn, done) {
  li.classList.toggle("done", done);
  btn.dataset.done = done ? "1" : "0";
  btn.setAttribute("aria-label", done ? "Mark as not done" : "Mark as done");
  btn.innerHTML = done ? svgIcon("check", 15) : "";
}

async function actionToggleTodo(btn) {
  const li = btn.closest(".todo-item");
  if (!li) return;
  const wasDone = btn.dataset.done === "1";
  const nextDone = !wasDone;
  paintTodoItem(li, btn, nextDone);
  updateTodoProgressDom();
  try {
    const data = await api(`/api/todos/${btn.dataset.id}`, { method: "PATCH", body: { done: nextDone } });
    const truth = data && data.todo && typeof data.todo.done === "boolean" ? data.todo.done : nextDone;
    if (truth !== nextDone) {
      paintTodoItem(li, btn, truth);
      updateTodoProgressDom();
    }
  } catch (err) {
    paintTodoItem(li, btn, wasDone);
    updateTodoProgressDom();
    toast(err.message || "Couldn't update task", "error");
  }
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

async function renderGroups(id, token) {
  const page = document.getElementById("page");
  const data = await api("/api/groups");
  if (token !== routeSeq) return;
  const groups = data.groups || [];

  page.innerHTML = `
    <section class="page-head">
      <div>
        <p class="eyebrow">Study together</p>
        <h1>Study groups</h1>
        <p class="muted">See who's studying live, nudge friends who are resting, and keep each other honest.</p>
      </div>
    </section>
    <div class="group-forms">
      <form class="card group-form" data-form="create-group" novalidate>
        <h2>Create a group</h2>
        <p class="muted small">Start a room, set an optional member limit, and invite friends with a code.</p>
        <div class="inline-form">
          <input class="input" name="name" maxlength="40" placeholder="e.g. UPSC 2027 Squad" required />
          <select class="input" name="memberLimit" aria-label="Member limit">
            <option value="0">No member limit</option>
            <option value="10">Max 10 members</option>
            <option value="25">Max 25 members</option>
            <option value="50">Max 50 members</option>
            <option value="100">Max 100 members</option>
          </select>
          <button class="btn btn-primary" type="submit">Create</button>
        </div>
        <p class="form-error" data-form-error></p>
      </form>
      <form class="card group-form" data-form="join-group" novalidate>
        <h2>Join with a code</h2>
        <p class="muted small">Got an invite code? Enter it here.</p>
        <div class="inline-form"><input class="input code-input" name="code" maxlength="10" placeholder="ABC123" autocapitalize="characters" autocomplete="off" required /><button class="btn btn-dark" type="submit">Join</button></div>
        <p class="form-error" data-form-error></p>
      </form>
    </div>
    ${
      groups.length
        ? `<section class="group-list">${groups
            .map(
              (g) => `<a class="card group-card" href="#/group/${g.id}">
                <div class="group-avatar">${esc((g.name.trim().charAt(0) || "G").toUpperCase())}</div>
                <div class="group-card-body">
                  <h3>${esc(g.name)}</h3>
                  <p class="muted small">${g.memberCount} member${g.memberCount === 1 ? "" : "s"}${g.memberLimit ? ` / ${g.memberLimit} max` : ""} · Code <span class="code-chip">${esc(g.code)}</span>${g.role === "owner" || g.isOwner ? " · You're the owner" : g.role === "admin" ? " · You're an admin" : ""}</p>
                </div>
                <span class="group-arrow">→</span>
              </a>`,
            )
            .join("")}</section>`
        : `<div class="card empty-state"><div class="empty-emoji">👥</div><h3>No groups yet</h3><p class="muted">Create one above, or join a friend's group with their invite code.</p></div>`
    }`;
}

async function submitCreateGroup(form) {
  const fd = new FormData(form);
  const name = String(fd.get("name") || "").trim();
  if (!name) throw new Error("Give your group a name.");
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const data = await api("/api/groups", {
      method: "POST",
      body: { name, memberLimit: Number(fd.get("memberLimit") || 0) },
    });
    toast(`Group "${data.group.name}" created 🎉`, "success");
    location.hash = `#/group/${data.group.id}`;
  } finally {
    setBusy(btn, false);
  }
}

async function submitJoinGroup(form) {
  const fd = new FormData(form);
  const code = String(fd.get("code") || "").trim().toUpperCase();
  if (!code) throw new Error("Enter an invite code.");
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const data = await api("/api/groups/join", { method: "POST", body: { code } });
    toast(`Joined ${data.group.name}! 🎉`, "success");
    location.hash = `#/group/${data.group.id}`;
  } finally {
    setBusy(btn, false);
  }
}

async function renderGroupDetail(groupId, token) {
  state.ui.chatMessages = [];
  state.ui.chatGroupId = groupId;
  const data = await api(`/api/groups/${groupId}?day=${studyDayKey()}`);
  if (token !== routeSeq) return;
  state.ui.groupCache = data;
  drawGroupDetail(data);
  loadGroupChat(groupId);
  handleIncomingNudges(data.nudgesToMe || []);

  registerInterval(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const fresh = await api(`/api/groups/${groupId}?day=${studyDayKey()}`);
      if (token !== routeSeq) return;
      state.ui.groupCache = fresh;
      drawGroupDetail(fresh);
      handleIncomingNudges(fresh.nudgesToMe || []);
      loadGroupChat(groupId);
    } catch {
      /* keep last snapshot */
    }
  }, 10000);
}

function roleTagHtml(role) {
  if (role === "owner") return '<span class="tag owner">Owner</span>';
  if (role === "admin") return '<span class="tag admin">Admin</span>';
  return '<span class="tag role-member">Member</span>';
}

function drawGroupDetail(data) {
  const page = document.getElementById("page");
  if (!page) return;
  const { group, members } = data;
  const myRole = group.myRole || (group.isOwner ? "owner" : "member");
  const canManage = Boolean(group.canManage);
  const roleNote =
    group.isSiteAdmin
      ? "Site admin — full access: remove any member, manage roles, chat without limits, and review reports."
      : myRole === "owner"
        ? "You own this group — promote admins, remove members, chat without limits, transfer ownership or delete it."
        : myRole === "admin"
          ? "You're a group admin — remove any non-owner member, chat without limits, and report abuse."
          : "Invite friends with the code above. Chat is limited to 10 messages/min unless you're a group admin.";
  page.innerHTML = `
    <a class="back-link" href="#/groups">← All groups</a>
    <section class="page-head">
      <div>
        <p class="eyebrow">Live study group</p>
        <h1>${esc(group.name)}</h1>
        <p class="muted small role-line">Your role: ${roleTagHtml(myRole)} <span class="role-note-text">${esc(roleNote)}</span></p>
      </div>
      <div class="invite-box">
        <span class="muted small">Invite code</span>
        <button class="code-copy" data-action="copy-code" data-code="${esc(group.code)}" title="Copy invite code">
          <span class="code-chip big">${esc(group.code)}</span>${svgIcon("copy", 15)}
        </button>
      </div>
    </section>
    <div class="card members-card">
      <div class="card-head">
        <h2>Members (${members.length}${group.memberLimit ? ` / ${group.memberLimit}` : ""})</h2>
        <span class="live-note"><span class="pulse-dot"></span> Live · updates every 10s</span>
      </div>
      <ul class="member-list">${members.map((m) => memberRowHtml(m, group)).join("")}</ul>
    </div>
    <div class="card chat-card">
      <div class="card-head">
        <h2>Group chat</h2>
        <div class="chat-head-side">
          <span class="muted small" data-chat-note>Loading…</span>
          <button class="mini-btn" data-action="report-group" data-group="${group.id}" data-name="${esc(group.name)}" title="Report this group">Report</button>
        </div>
      </div>
      <div class="chat-messages" data-chat-list>${(state.ui.chatMessages || []).map(chatMessageHtml).join("")}</div>
      <form class="chat-form" data-form="group-chat" data-group="${group.id}" novalidate>
        <input class="input" name="text" maxlength="500" placeholder="Message the group…" autocomplete="off" required />
        <button class="btn btn-primary btn-sm" type="submit">Send</button>
      </form>
    </div>
    <div class="group-foot">
      <p class="muted small">Statuses refresh automatically. You can nudge a resting friend once every 3 hours — and you can turn nudges off in your account settings.${canManage ? " Management controls appear next to the people you can manage." : ""}</p>
      <div class="group-foot-actions">
        ${myRole === "owner" ? `<button class="btn btn-danger-soft btn-sm" data-action="delete-group" data-id="${group.id}" data-name="${esc(group.name)}">Delete group</button>` : ""}
        <button class="btn btn-danger-soft btn-sm" data-action="leave-group" data-id="${group.id}" data-name="${esc(group.name)}">Leave group</button>
      </div>
    </div>`;
  globalTick();
}

function isSiteAdmin() {
  return Boolean(state.user && state.user.role === "admin");
}

// When the viewer is the site admin, any user name/row becomes a shortcut to
// the full user-management modal. Non-admins get plain HTML as before.
function adminUserAttrs(userId) {
  const id = Number(userId);
  if (!isSiteAdmin() || !Number.isFinite(id) || id <= 0) return "";
  return ` data-action="admin-view-user" data-id="${id}"`;
}

function chatMessageHtml(m) {
  const mine = state.user && m.userId === state.user.id;
  const adminAttr = !mine ? adminUserAttrs(m.userId) : "";
  return `<div class="chat-msg ${mine ? "mine" : ""}">
    <div class="chat-msg-head">
      <strong${adminAttr ? ` class="admin-clickable"${adminAttr} title="Site admin: manage this user"` : ""}>${esc(m.displayName)}</strong>
      <span class="muted small">${fmtClock(m.createdAt)}</span>
      ${!mine ? `<button class="chat-report" data-action="report-message" data-msg="${m.id}" data-name="${esc(m.displayName)}" title="Report message">⚑</button>` : ""}
    </div>
    <p>${esc(m.body)}</p>
  </div>`;
}

async function loadGroupChat(groupId) {
  try {
    const data = await api(`/api/groups/${groupId}/messages`);
    if (state.ui.chatGroupId !== groupId) return;
    state.ui.chatMessages = data.messages || [];
    const list = document.querySelector("[data-chat-list]");
    if (list) {
      list.innerHTML = state.ui.chatMessages.length
        ? state.ui.chatMessages.map(chatMessageHtml).join("")
        : '<p class="muted small chat-empty">No messages yet — say hello 👋</p>';
      list.scrollTop = list.scrollHeight;
    }
    const note = document.querySelector("[data-chat-note]");
    if (note) {
      note.textContent = data.canBypassLimit
        ? "Admin · no message limit"
        : `${data.chatLimit || 10} msgs/min limit · admins unlimited`;
    }
  } catch {
    /* keep last chat snapshot */
  }
}

async function submitGroupChat(form) {
  const groupId = Number(form.dataset.group);
  const fd = new FormData(form);
  const text = String(fd.get("text") || "").trim();
  if (!text) return;
  const input = form.querySelector('input[name="text"]');
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    await api(`/api/groups/${groupId}/messages`, { method: "POST", body: { text } });
    if (input) input.value = "";
    await loadGroupChat(groupId);
  } catch (err) {
    toast(err.message || "Couldn't send message", "error");
  } finally {
    setBusy(btn, false);
    if (input && input.isConnected) input.focus();
  }
}

function openReportModal(targetType, targetId, label) {
  openModal(`
    <div class="modal-head"><h3>Report ${esc(label)}</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <p class="muted small">Tell the site admin what's wrong (inappropriate name, chat abuse, spam, etc.). Reports are reviewed by the site admin.</p>
    <form data-form="report-form" novalidate>
      <div class="field"><label for="report-reason">Reason</label>
        <textarea id="report-reason" name="reason" class="input" rows="3" maxlength="300" placeholder="Describe the issue…" required></textarea></div>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-danger" data-type="${esc(targetType)}" data-id="${esc(targetId)}">Submit report</button>
      </div>
    </form>`);
}

async function submitReportForm(form) {
  const btn = form.querySelector('button[type="submit"]');
  const reason = String(new FormData(form).get("reason") || "").trim();
  if (reason.length < 3) throw new Error("Give a short reason (at least 3 characters).");
  setBusy(btn, true);
  try {
    await api("/api/reports", {
      method: "POST",
      body: { targetType: btn.dataset.type, targetId: Number(btn.dataset.id), reason },
    });
    closeModal();
    toast("Report sent to the site admin 🛡", "success");
  } finally {
    setBusy(btn, false);
  }
}

async function openAdminReports() {
  const data = await api("/api/admin/reports");
  const reports = data.reports || [];
  openModal(`
    <div class="modal-head"><h3>🛡 Reports (${reports.length})</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    ${
      reports.length
        ? `<div class="report-list">${reports
            .map(
              (r) => `<div class="report-item">
                <p><span class="tag owner">${esc(r.target_type)} #${r.target_id}</span> <span class="muted small">by <button type="button" class="admin-user-link" data-action="admin-view-user" data-id="${Number(r.reporter_id) || 0}">@${esc(r.reporter_name)}</button></span></p>
                <p>${esc(r.reason)}</p>
                <div class="report-actions">
                  ${r.target_type === "user" ? `<button class="mini-btn" data-action="admin-view-user" data-id="${Number(r.target_id) || 0}">Open user</button>` : ""}
                  <button class="mini-btn" data-action="dismiss-report" data-id="${r.id}">Dismiss</button>
                  <button class="mini-btn danger" data-action="delete-report" data-id="${r.id}">Delete content</button>
                </div>
              </div>`,
            )
            .join("")}</div>`
        : '<p class="muted">No open reports. All clear ✅</p>'
    }
    <div class="modal-actions"><button class="btn btn-ghost" data-action="close-modal">Close</button></div>`);
}

async function resolveAdminReport(reportId, action) {
  await api(`/api/admin/reports/${reportId}/resolve`, { method: "POST", body: { action } });
  toast(action === "delete" ? "Reported content deleted" : "Report dismissed", "success");
  await openAdminReports();
}

async function openAdminAnalytics() {
  const days = state.ui.analyticsDays || 7;
  const data = await api(`/api/admin/analytics?days=${days}`);
  const t = data.totals || {};
  const users = data.users || {};
  const series = data.series || [];
  const maxViews = Math.max(1, ...series.map((d) => d.views || 0));
  const bars = series
    .map(
      (d) =>
        `<div class="traffic-bar" title="${esc(d.day)} · ${d.views} views · ${d.visitors} visitors"><i style="height:${Math.max(2, Math.round(((d.views || 0) / maxViews) * 100))}%"></i><b>${d.views || 0}</b><span>${esc(String(d.day).slice(8))}</span></div>`,
    )
    .join("");
  const topRoutes = (data.topRoutes || [])
    .map(
      (r) =>
        `<div class="traffic-row"><code>${esc(r.path)}</code><span>${r.views} views · ${r.visitors} visitors</span></div>`,
    )
    .join("");
  const refs = (data.referrers || []).map((r) => `<div class="traffic-row"><span>${esc(r.host)}</span><span>${r.views}</span></div>`).join("");
  const countries = (data.countries || [])
    .map((c) => `<div class="traffic-row"><span>${esc(c.country === "??" ? "Unknown" : c.country)}</span><span>${c.visitors} visitors · ${c.views} views</span></div>`)
    .join("");
  openModal(`
    <div class="modal-head"><h3>📊 Traffic</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <div class="traffic-tabs">
      ${[7, 30, 90]
        .map(
          (n) =>
            `<button type="button" class="mini-btn${n === days ? " active" : ""}" data-action="analytics-days" data-days="${n}">Last ${n} days</button>`,
        )
        .join("")}
    </div>
    <div class="traffic-stats">
      <div class="traffic-stat"><span>Page views</span><strong>${t.views || 0}</strong><small>${days} days</small></div>
      <div class="traffic-stat"><span>Unique visitors</span><strong>${t.visitors || 0}</strong><small>${days} days</small></div>
      <div class="traffic-stat"><span>Today</span><strong>${t.todayViews || 0}</strong><small>${t.todayVisitors || 0} visitors</small></div>
      <div class="traffic-stat"><span>All time</span><strong>${t.allTimeViews || 0}</strong><small>${t.allTimeVisitors || 0} visitors</small></div>
    </div>
    <p class="muted small traffic-note">👤 ${users.total || 0} registered users total · ${users.new || 0} new in the last ${days} days</p>
    <div class="traffic-section">
      <h4>Daily page views (IST)</h4>
      <div class="traffic-chart">${bars || '<p class="muted small">No data yet.</p>'}</div>
    </div>
    <div class="traffic-section">
      <h4>Top pages</h4>
      ${topRoutes || '<p class="muted small">No page views yet.</p>'}
    </div>
    <div class="traffic-section">
      <h4>Referrers</h4>
      ${refs || '<p class="muted small">No external referrers yet.</p>'}
    </div>
    <div class="traffic-section">
      <h4>Countries</h4>
      ${countries || '<p class="muted small">No country data yet.</p>'}
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" data-action="close-modal">Close</button></div>`);
}

async function openAdminUsers(query = state.ui.adminUsersQuery || "") {
  state.ui.adminUsersQuery = query;
  const data = await api(`/api/admin/users${query ? `?q=${encodeURIComponent(query)}` : ""}`);
  const users = data.users || [];
  const rows = users
    .map((u) => {
      const av = avBody(u.displayName, u.avatar);
      return `<button type="button" class="admin-user-row" data-action="admin-view-user" data-id="${u.id}">
        <span class="member-avatar${av.emoji ? " av-emoji" : ""}" style="background:${av.bg}">${av.html}</span>
        <span class="admin-user-main">
          <strong>${esc(u.displayName)}${u.role === "admin" ? ' <span class="tag owner">SITE ADMIN</span>' : ""}${state.user && u.id === state.user.id ? ' <span class="tag">You</span>' : ""}</strong>
          <small>@${esc(u.username)} · #${u.id} · ${u.coins} coins · ${fmtHM(u.studySeconds)} studied · ${u.groupCount} group${u.groupCount === 1 ? "" : "s"}${u.activeSessions ? ` · ${u.activeSessions} active` : ""}</small>
        </span>
        <span class="admin-user-go">Manage →</span>
      </button>`;
    })
    .join("");
  openModal(`
    <div class="modal-head"><h3>👥 Users <span class="muted small">(${users.length}${query ? ` of ${data.total || users.length}` : ""})</span></h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <p class="muted small">Click any user to edit their profile, coins, avatar, password, sessions, or delete them. Admin accounts are protected.</p>
    <form class="admin-user-search" data-form="admin-user-search" novalidate>
      <input class="input" type="search" name="q" value="${esc(query)}" placeholder="Search by name or @username…" aria-label="Search users" autocomplete="off" />
      <button class="btn btn-soft btn-sm" type="submit">Search</button>
    </form>
    <div class="admin-user-list">${rows || '<p class="muted small">No users found.</p>'}</div>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-action="open-admin-blocklist">🚫 Blocked names</button>
      <button class="btn btn-ghost" data-action="close-modal">Close</button>
    </div>`);
}

async function openAdminBlocklist() {
  const data = await api("/api/admin/blocklist");
  const names = data.names || [];
  const chips = names
    .map(
      (n) =>
        `<span class="blocklist-chip">${esc(n)}<button type="button" data-action="admin-unblock" data-name="${esc(n)}" aria-label="Unblock ${esc(n)}">✕</button></span>`,
    )
    .join("");
  openModal(`
    <div class="modal-head"><h3>🚫 Blocked usernames</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <p class="muted small">Sign-ups using these usernames are rejected (18+ / inappropriate names are also filtered automatically).</p>
    <form class="admin-user-search" data-form="admin-blocklist-add" novalidate>
      <input class="input" name="name" placeholder="Add a username to block…" maxlength="30" autocomplete="off" aria-label="Username to block" />
      <button class="btn btn-soft btn-sm" type="submit">Block</button>
    </form>
    <p class="form-error" data-form-error></p>
    <div class="blocklist-chips">${chips || '<p class="muted small">No blocked usernames.</p>'}</div>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-action="open-admin-users">← Users</button>
      <button type="button" class="btn btn-ghost" data-action="close-modal">Close</button>
    </div>`);
}

async function adminUnblock(name) {
  await api(`/api/admin/blocklist/${encodeURIComponent(name)}`, { method: "DELETE" });
  toast(`Unblocked ${name}`, "success");
  await openAdminBlocklist();
}

async function submitAdminBlocklistAdd(form) {
  const name = String(new FormData(form).get("name") || "").trim().toLowerCase();
  if (!/^[a-z0-9_]{2,30}$/.test(name)) throw new Error("Use 2–30 letters, numbers or underscores.");
  const data = await api("/api/admin/blocklist");
  const names = data.names || [];
  if (names.includes(name)) throw new Error("That username is already blocked.");
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    await api("/api/admin/blocklist", { method: "PUT", body: { names: [...names, name] } });
    toast(`Blocked ${name}`, "success");
    await openAdminBlocklist();
  } finally {
    setBusy(btn, false);
  }
}

async function openAdminUser(userId) {
  const data = await api(`/api/admin/users/${userId}`);
  const u = data.user;
  const av = avBody(u.displayName, u.avatar);
  const isSelf = state.user && state.user.id === u.id;
  const cats = state.config.categories || [];
  const avatars = state.config.avatars || [];
  const groupsHtml = (data.groups || [])
    .map(
      (g) =>
        `<a class="traffic-row admin-user-group" href="#/group/${g.id}"><span>${esc(g.name)} <span class="muted small">· ${g.memberCount} member${g.memberCount === 1 ? "" : "s"}</span>${g.isOwner ? ' <span class="tag owner">OWNER</span>' : ""}</span><span>Open →</span></a>`,
    )
    .join("");
  openModal(`
    <div class="modal-head"><h3>${esc(u.displayName)} <span class="muted small">#${u.id}</span></h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <div class="account-head">
      <span class="member-avatar lg${av.emoji ? " av-emoji" : ""}" style="background:${av.bg}">${av.html}</span>
      <div>
        <p class="account-name">${esc(u.displayName)}${u.role === "admin" ? ' <span class="tag owner">Site admin</span>' : ""}${isSelf ? ' <span class="tag">You</span>' : ""}</p>
        <p class="muted small">@${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ""} · joined ${new Date(u.createdAt).toLocaleDateString()}</p>
        <p class="muted small">${u.activeSessions} active login${u.activeSessions === 1 ? "" : "s"} · ${data.messageCount} chat message${data.messageCount === 1 ? "" : "s"} · ${(data.ownedAvatars || []).length} avatar${(data.ownedAvatars || []).length === 1 ? "" : "s"} unlocked${u.hasGoogle ? " · Google linked" : ""}</p>
      </div>
    </div>
    <div class="traffic-stats admin-user-stats">
      <div class="traffic-stat"><span>Coins</span><strong>${u.coins}</strong><small>wallet</small></div>
      <div class="traffic-stat"><span>Studied</span><strong>${fmtHM(u.studySeconds)}</strong><small>all time</small></div>
      <div class="traffic-stat"><span>Groups</span><strong>${u.groupCount}</strong><small>memberships</small></div>
      <div class="traffic-stat"><span>Sessions</span><strong>${u.activeSessions}</strong><small>active logins</small></div>
    </div>
    <form class="admin-user-form" data-form="admin-edit-user" data-id="${u.id}" novalidate>
      <div class="field-grid">
        <div class="field"><label for="au-username">Username</label><input id="au-username" name="username" value="${esc(u.username)}" ${u.role === "admin" ? "readonly" : ""} required /></div>
        <div class="field"><label for="au-display">Display name</label><input id="au-display" name="displayName" maxlength="30" value="${esc(u.displayName)}" required /></div>
      </div>
      <div class="field-grid">
        <div class="field"><label for="au-cat">Study category</label><select id="au-cat" name="category">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === u.category ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select></div>
        <div class="field"><label for="au-coins">Coins</label><input id="au-coins" name="coins" type="number" min="0" step="1" value="${u.coins}" required /></div>
      </div>
      <div class="field-grid">
        <div class="field"><label for="au-avatar">Avatar</label><select id="au-avatar" name="avatar"><option value="">Initial (default)</option>${avatars.map((a) => `<option value="${esc(a.id)}" ${a.id === u.avatar ? "selected" : ""}>${esc(a.emoji)} ${esc(a.name)} (${esc(a.rarity)})</option>`).join("")}</select></div>
        <div class="field"><label for="au-password">New password <span class="muted">(optional)</span></label><input id="au-password" name="password" type="password" minlength="6" maxlength="100" autocomplete="new-password" placeholder="Leave blank to keep current" /></div>
      </div>
      <label class="check-row"><input type="checkbox" name="nudgesEnabled" ${u.nudgesEnabled ? "checked" : ""} /><span><strong>Allow nudges</strong><small>Whether group members can nudge this user.</small></span></label>
      <p class="muted small">Saving a new password signs this user out on all devices. Admin usernames can't be changed and admin accounts can't be deleted.</p>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="admin-user-signout" data-id="${u.id}" data-name="${esc(u.username)}">Sign out all</button>
        ${u.role === "admin" ? "" : `<button type="button" class="btn btn-danger-soft" data-action="admin-delete-user" data-id="${u.id}" data-name="${esc(u.username)}">Delete user</button>`}
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    </form>
    <div class="traffic-section">
      <h4>Groups</h4>
      ${groupsHtml || '<p class="muted small">Not in any group.</p>'}
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-action="admin-users-back">← All users</button>
      <button type="button" class="btn btn-ghost" data-action="close-modal">Close</button>
    </div>`);
}

async function submitAdminEditUser(form) {
  const id = Number(form.dataset.id);
  const fd = new FormData(form);
  const body = {
    username: String(fd.get("username") || "").trim(),
    displayName: String(fd.get("displayName") || "").trim(),
    category: String(fd.get("category") || "general"),
    coins: Number(fd.get("coins")),
    avatar: String(fd.get("avatar") || ""),
    nudgesEnabled: fd.get("nudgesEnabled") === "on",
  };
  const password = String(fd.get("password") || "");
  if (password) body.password = password;
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const data = await api(`/api/admin/users/${id}`, { method: "PATCH", body });
    const isSelf = state.user && state.user.id === id;
    if (isSelf) {
      state.user = { ...state.user, ...data.user };
      await onRoute();
    }
    let msg = "User updated";
    if (data.sessionsRevoked) msg += ` · ${data.sessionsRevoked} session${data.sessionsRevoked === 1 ? "" : "s"} signed out`;
    toast(msg, "success");
    await openAdminUser(id);
  } finally {
    setBusy(btn, false);
  }
}

async function adminUserSignOut(userId) {
  const data = await api(`/api/admin/users/${userId}`, { method: "PATCH", body: { signOutAll: true } });
  const n = data.sessionsRevoked || 0;
  toast(`Signed out ${n} session${n === 1 ? "" : "s"}`, "success");
  await openAdminUser(userId);
}

async function adminDeleteUser(userId) {
  await api(`/api/users/${userId}`, { method: "DELETE" });
  toast("User deleted", "success");
  await openAdminUsers();
}

function memberRowHtml(m, group) {
  let statusHtml;
  if (m.active && (m.status === "studying" || m.status === "away")) {
    const a = m.active;
    statusHtml = `<span class="status ${m.status}"><span class="status-dot"></span>${m.status === "studying" ? "Studying" : "Away · timer running"} · <strong style="color:${esc(a.subjectColor)}">${esc(a.subjectName)}</strong> · <span data-since="${a.startedAt}">${fmtHMS(a.elapsed / 1000)}</span></span>`;
  } else {
    statusHtml = `<span class="status resting"><span class="status-dot"></span>Resting</span>`;
  }
  let nudgeHtml = "";
  if (!m.isSelf) {
    if (m.canNudge) {
      nudgeHtml = `<button class="btn btn-soft btn-sm nudge-btn" data-action="nudge" data-user="${m.userId}" data-name="${esc(m.displayName)}">👋 Nudge</button>`;
    } else if (m.status === "studying") {
      nudgeHtml = `<span class="nudge-note">In the zone</span>`;
    } else if (m.cooldownLeftMs > 0) {
      const mins = Math.ceil(m.cooldownLeftMs / 60000);
      nudgeHtml = `<span class="nudge-note">Nudged ✓ · ${mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`}</span>`;
    } else if (!m.nudgesEnabled) {
      nudgeHtml = `<span class="nudge-note">Nudges off</span>`;
    }
  }
  // RBAC controls: owner can promote/demote/transfer/remove; admins can remove plain members.
  let manageHtml = "";
  const myRole = group ? group.myRole || (group.isOwner ? "owner" : "member") : "member";
  if (group && !m.isSelf) {
    const btns = [];
    if (myRole === "owner" && m.role !== "owner") {
      btns.push(
        m.role === "admin"
          ? `<button class="mini-btn" data-action="set-member-role" data-group="${group.id}" data-user="${m.userId}" data-role="member" data-name="${esc(m.displayName)}" title="Demote to member">Demote</button>`
          : `<button class="mini-btn" data-action="set-member-role" data-group="${group.id}" data-user="${m.userId}" data-role="admin" data-name="${esc(m.displayName)}" title="Promote to group admin">Make admin</button>`,
      );
      btns.push(
        `<button class="mini-btn" data-action="transfer-owner" data-group="${group.id}" data-user="${m.userId}" data-name="${esc(m.displayName)}" title="Transfer group ownership">Make owner</button>`,
      );
    }
    if (m.canKick) {
      btns.push(
        `<button class="mini-btn danger" data-action="kick-member" data-group="${group.id}" data-user="${m.userId}" data-name="${esc(m.displayName)}" title="Remove from group">Kick</button>`,
      );
    }
    if (!m.isSelf) {
      btns.push(
        `<button class="mini-btn" data-action="report-user" data-id="${m.userId}" data-name="${esc(m.displayName)}" title="Report member">Report</button>`,
      );
    }
    if (state.user && state.user.role === "admin") {
      btns.push(
        `<button class="mini-btn" data-action="admin-view-user" data-id="${m.userId}" title="Site admin: manage this user">Manage</button>`,
      );
    }
    if (btns.length) manageHtml = `<div class="member-actions">${btns.join("")}</div>`;
  }
  const adminAttr = adminUserAttrs(m.userId);
  return `<li class="member-row ${m.isSelf ? "me" : ""}">
    ${avSpan(m.displayName, m.avatar, "member-avatar")}
    <div class="member-info${adminAttr ? " admin-clickable" : ""}"${adminAttr ? `${adminAttr} title="Site admin: manage this user"` : ""}>
      <p class="member-name">${esc(m.displayName)}${m.isSelf ? ' <span class="tag">You</span>' : ""}${m.role === "owner" ? ' <span class="tag owner">Owner</span>' : m.role === "admin" ? ' <span class="tag admin">Admin</span>' : ""}</p>
      ${statusHtml}
    </div>
    <div class="member-side">
      <p class="member-total">${fmtHM(m.todaySeconds)}<span>today</span></p>
      ${nudgeHtml}
      ${manageHtml}
    </div>
  </li>`;
}

function openConfirmModal({ title, message, confirmLabel = "Confirm", action, attrs = {}, danger = true }) {
  const dataAttrs = Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join("");
  openModal(`
    <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <p class="muted">${esc(message)}</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
      <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-action="${esc(action)}"${dataAttrs}>${esc(confirmLabel)}</button>
    </div>`);
}

function handleIncomingNudges(nudges) {
  for (const n of nudges || []) {
    if (state.seenNudges.has(n.id)) continue;
    state.seenNudges.add(n.id);
    toast(`👋 ${n.fromName} nudged you — time to study!`, "nudge");
  }
}

async function refreshGroupDetail() {
  const cache = state.ui.groupCache;
  if (!cache || !cache.group) return;
  try {
    const fresh = await api(`/api/groups/${cache.group.id}?day=${studyDayKey()}`);
    state.ui.groupCache = fresh;
    drawGroupDetail(fresh);
    handleIncomingNudges(fresh.nudgesToMe || []);
  } catch {
    /* ignore */
  }
}

async function actionNudge(toUserId) {
  const cache = state.ui.groupCache;
  if (!cache || !cache.group) return;
  const data = await api(`/api/groups/${cache.group.id}/nudge`, { method: "POST", body: { toUserId } });
  toast(data.message || "Nudge sent 👋", "success");
  await refreshGroupDetail();
}

function openLeaveModal(groupId, name) {
  const cache = state.ui.groupCache;
  const isOwner = Boolean(cache && cache.group && cache.group.id === groupId && cache.group.myRole === "owner");
  openConfirmModal({
    title: `Leave ${name}?`,
    message: isOwner
      ? "You own this group. If someone else is a member, ownership passes to an admin (or the longest-standing member); if you're the last one, the group is deleted."
      : "You'll stop seeing this group's live statuses. You can rejoin with the invite code anytime.",
    confirmLabel: "Leave group",
    action: "confirm-leave-group",
    attrs: { id: groupId },
  });
}

async function actionLeaveGroup(groupId) {
  await api(`/api/groups/${groupId}/leave`, { method: "POST", body: {} });
  closeModal();
  state.ui.groupCache = null;
  toast("You left the group");
  location.hash = "#/groups";
}

// --- Group RBAC actions ------------------------------------------------------

async function actionSetMemberRole(groupId, userId, role, name) {
  await api(`/api/groups/${groupId}/role`, { method: "POST", body: { userId, role } });
  toast(role === "admin" ? `${name} is now a group admin` : `${name} is now a member`, "success");
  await refreshGroupDetail();
}

async function actionKickMember(groupId, userId, name) {
  await api(`/api/groups/${groupId}/kick`, { method: "POST", body: { userId } });
  closeModal();
  toast(`${name} was removed from the group`);
  await refreshGroupDetail();
}

async function actionTransferOwner(groupId, userId, name) {
  await api(`/api/groups/${groupId}/transfer`, { method: "POST", body: { userId } });
  closeModal();
  toast(`${name} is now the group owner`);
  await refreshGroupDetail();
}

async function actionDeleteGroup(groupId) {
  await api(`/api/groups/${groupId}`, { method: "DELETE" });
  closeModal();
  state.ui.groupCache = null;
  toast("Group deleted");
  if (location.hash === "#/groups") await onRoute();
  else location.hash = "#/groups";
}

async function actionCopyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    toast(`Invite code ${code} copied!`, "success");
  } catch {
    toast(`Invite code: ${code}`);
  }
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

async function renderRank(id, token) {
  const page = document.getElementById("page");
  const day = studyDayKey();
  const cat = state.ui.rankCategory || "all";

  const limit = state.ui.rankLimit || 50;
  const data = await api(`/api/leaderboard?day=${day}&category=${encodeURIComponent(cat)}&limit=${limit}`);
  if (token !== routeSeq) return;
  drawRank(data, day, cat);

  registerInterval(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const fresh = await api(
        `/api/leaderboard?day=${studyDayKey()}&category=${encodeURIComponent(cat)}&limit=${state.ui.rankLimit || 50}`,
      );
      if (token !== routeSeq) return;
      drawRank(fresh, studyDayKey(), cat);
    } catch {
      /* ignore */
    }
  }, 30000);
}

function drawRank(data, day, cat) {
  const page = document.getElementById("page");
  if (!page) return;
  const rows = data.rows || [];
  const total = typeof data.total === "number" ? data.total : rows.length;
  const hasMore = Boolean(data.hasMore) && rows.length < total && (state.ui.rankLimit || 50) < 100;
  const cats = [{ id: "all", label: "Everyone" }, ...(state.config.categories || [])];
  const top3 = rows.filter((r) => r.rank <= 3);
  const rest = rows.filter((r) => r.rank > 3);

  page.innerHTML = `
    <section class="page-head">
      <div>
        <p class="eyebrow">Daily leaderboard · ${esc(fmtDayShort(day))}</p>
        <h1>Ranking</h1>
        <p class="muted">Today's study time across everyone on Padho. The board resets at ${state.config.dayResetHour ?? 5}:00 AM.</p>
      </div>
    </section>
    <div class="chips-scroll">
      ${cats.map((c) => `<button class="chip-btn ${c.id === cat ? "active" : ""}" data-action="rank-cat" data-cat="${esc(c.id)}">${esc(c.label)}</button>`).join("")}
    </div>
    <div class="card my-rank ${data.me ? "" : "unranked"}">
      ${
        data.me
          ? `<div class="my-rank-left"><span class="my-rank-pos">#${data.me.rank}</span><div><p class="my-rank-title">Your rank${cat !== "all" ? ` in ${esc(catLabel(cat))}` : ""}</p><p class="muted small">${esc(fmtHM(data.me.seconds))} studied today · keep climbing!</p></div></div>`
          : `<div class="my-rank-left"><span class="my-rank-pos" style="color:#b3a69d">—</span><div><p class="my-rank-title">You're not on the board yet</p><p class="muted small">Start a timer and log at least a minute to enter today's ranking.</p></div></div>`
      }
    </div>
    ${
      rows.length
        ? `${
            top3.length
              ? `<div class="podium">${[top3[1], top3[0], top3[2]].filter(Boolean).map(podiumHtml).join("")}</div>`
              : ""
          }
           ${rest.length ? `<div class="card rank-list">${rest.map(rankRowHtml).join("")}</div>` : ""}
           ${
             hasMore || total > rows.length
               ? `<div class="load-more-row">
                    <span class="muted small">Showing ${rows.length} of ${total} ranked${cat !== "all" ? ` in ${esc(catLabel(cat))}` : ""}</span>
                    ${
                      hasMore
                        ? `<button class="btn btn-ghost btn-sm" data-action="rank-more">Show more (${Math.min(50, total - rows.length)} more)</button>`
                        : `<span class="muted small">Top 100 shown</span>`
                    }
                  </div>`
               : ""
           }`
        : `<div class="card empty-state"><div class="empty-emoji">🏆</div><h3>${
            cat !== "all" ? `No one in ${esc(catLabel(cat))} has logged time yet today` : "No one has logged time yet today"
          }</h3><p class="muted">Be the first on the board — start a timer and your study time shows up here.</p><a class="btn btn-primary btn-sm" href="#/timer">Start a timer →</a></div>`
    }`;
}

function podiumHtml(r) {
  const medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : "🥉";
  const av = avBody(r.displayName, r.avatar);
  const adminAttr = adminUserAttrs(r.userId);
  return `<div class="podium-item place-${r.rank} ${r.isMe ? "me" : ""}${adminAttr ? " admin-clickable" : ""}"${adminAttr ? `${adminAttr} title="Site admin: manage this user"` : ""}>
    <div class="podium-avatar${av.emoji ? " av-emoji" : ""}" style="background:${av.bg}"${av.av ? ` title="${esc(av.av.name)}"` : ""}>
      ${av.html}
      ${r.rank === 1 ? '<span class="crown" aria-hidden="true">👑</span>' : ""}
    </div>
    <p class="podium-name">${esc(r.displayName)}${r.isMe ? " (you)" : ""}</p>
    <p class="podium-meta">${medal} ${esc(catLabel(r.category))}</p>
    <div class="podium-bar">
      <span class="podium-rank">#${r.rank}</span>
      <span class="podium-time">${fmtHM(r.seconds)}</span>
    </div>
  </div>`;
}

function rankRowHtml(r) {
  const adminAttr = adminUserAttrs(r.userId);
  return `<div class="rank-row ${r.isMe ? "me" : ""}${adminAttr ? " admin-clickable" : ""}"${adminAttr ? `${adminAttr} title="Site admin: manage this user"` : ""}>
    <span class="rank-num">${r.rank}</span>
    ${avSpan(r.displayName, r.avatar, "member-avatar sm")}
    <div class="rank-info">
      <p class="rank-name">${esc(r.displayName)}${r.isMe ? ' <span class="tag">You</span>' : ""}</p>
      <p class="muted small">@${esc(r.username)} · ${esc(catLabel(r.category))}</p>
    </div>
    <span class="rank-time">${fmtHM(r.seconds)}</span>
  </div>`;
}

// ---------------------------------------------------------------------------
// Account modal
// ---------------------------------------------------------------------------

function openAccountModal() {
  const u = state.user;
  const av = avBody(u.displayName, u.avatar);
  openModal(`
    <div class="modal-head"><h3>Your account</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>
    <div class="account-head">
      <span class="member-avatar lg${av.emoji ? " av-emoji" : ""}" style="background:${av.bg}">${av.html}</span>
      <div>
        <p class="account-name">${esc(u.displayName)}${u.role === "admin" ? ' <span class="tag owner">Site admin</span>' : ""}</p>
        <p class="muted small">@${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ""}</p>
        <p class="muted small">${esc(catLabel(u.category))}</p>
      </div>
    </div>
    <div class="account-wallet">
      <span class="wallet-coins"><b data-coin-count>${u.coins || 0}</b> coin${(u.coins || 0) === 1 ? "" : "s"} · 1 ad = 1 coin</span>
      <button type="button" class="btn btn-soft btn-sm" data-action="open-shop">Avatar studio →</button>
      ${u.role === "admin" ? '<button type="button" class="btn btn-soft btn-sm" data-action="open-admin-users">👥 Users</button><button type="button" class="btn btn-danger-soft btn-sm" data-action="open-admin-reports">🛡 Review reports</button><button type="button" class="btn btn-soft btn-sm" data-action="open-analytics">📊 Traffic</button>' : ""}
    </div>
    <form data-form="update-account" novalidate>
      <div class="field"><label for="acc-name">Display name</label><input id="acc-name" name="displayName" maxlength="30" value="${esc(u.displayName)}" required /></div>
      <div class="field"><label for="acc-cat">Study category</label>
        <select id="acc-cat" name="category">${(state.config.categories || []).map((c) => `<option value="${esc(c.id)}" ${c.id === u.category ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>
      </div>
      <label class="check-row"><input type="checkbox" name="nudgesEnabled" ${u.nudgesEnabled ? "checked" : ""} /><span><strong>Allow nudges from groups</strong><small>Friends can send you a gentle "time to study" nudge, once every 3 hours each.</small></span></label>
      <p class="form-error" data-form-error></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="logout">Sign out</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    </form>
    <p class="muted small account-privacy"><a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>`);
}

async function submitAccountForm(form) {
  const fd = new FormData(form);
  const displayName = String(fd.get("displayName") || "").trim();
  if (!displayName) throw new Error("Display name can't be empty.");
  const btn = form.querySelector('button[type="submit"]');
  setBusy(btn, true);
  try {
    const data = await api("/api/me", {
      method: "PATCH",
      body: {
        displayName,
        category: String(fd.get("category") || "general"),
        nudgesEnabled: fd.get("nudgesEnabled") === "on",
      },
    });
    state.user = data.user;
    closeModal();
    toast("Account updated", "success");
    await onRoute();
  } finally {
    setBusy(btn, false);
  }
}

// ---------------------------------------------------------------------------
// Global event handling
// ---------------------------------------------------------------------------

async function handleAction(action, el, event) {
  switch (action) {
    case "modal-backdrop":
      if (event.target === el) closeModal();
      break;
    case "close-modal":
      closeModal();
      break;
    case "retry-route":
      await onRoute();
      break;
    case "auth-tab":
      state.ui.authTab = el.dataset.tab === "signup" ? "signup" : "login";
      renderWelcome();
      break;
    case "open-account":
      openAccountModal();
      break;
    case "logout":
      await doLogout();
      break;
    case "add-subject":
      openSubjectModal(null);
      break;
    case "edit-subject": {
      const s = state.subjects.find((x) => x.id === Number(el.dataset.id));
      if (s) openSubjectModal(s);
      break;
    }
    case "delete-subject":
      await actionDeleteSubject(Number(el.dataset.id));
      break;
    case "quick-subject":
      await actionQuickSubject(el.dataset.name);
      break;
    case "start-subject":
      await actionStartSubject(Number(el.dataset.id));
      break;
    case "stop-timer":
      await startAdFlow("stop_timer");
      break;
    case "close-ad-modal":
      closeModal();
      break;
    case "claim-ad":
      await claimAd(el);
      break;
    case "new-tracker":
      openTrackerModal(null);
      break;
    case "edit-tracker": {
      const t = (state.ui.trackers || (state.config.trackers || [])).find((x) => x.id === Number(el.dataset.id));
      if (t) openTrackerModal(t);
      break;
    }
    case "delete-tracker":
      await actionDeleteTracker(Number(el.dataset.id));
      break;
    case "tracker-inc":
      await actionTrackerIncrement(Number(el.dataset.id), Number(el.dataset.delta));
      break;
    case "preset-tracker":
      await actionPresetTracker(Number(el.dataset.preset));
      break;
    case "set-tracker-icon": {
      const input = document.getElementById("trk-icon");
      if (input) input.value = el.dataset.icon || "🎯";
      break;
    }
    case "open-shop":
      closeModal();
      location.hash = "#/shop";
      break;
    case "earn-coins":
      await startAdFlow("avatar");
      break;
    case "earn-and-unlock":
      await startAdFlow("avatar", el.dataset.id || null);
      break;
    case "unlock-avatar":
      el.disabled = true;
      try {
        await actionUnlockAvatar(el.dataset.id || "");
      } finally {
        el.disabled = false;
      }
      break;
    case "equip-avatar":
      await actionEquipAvatar(el.dataset.id || "");
      break;
    case "unequip-avatar":
      await actionEquipAvatar("");
      break;
    case "manual-session":
      openManualModal();
      break;
    case "toggle-todo":
      await actionToggleTodo(el);
      break;
    case "delete-todo":
      await api(`/api/todos/${el.dataset.id}`, { method: "DELETE" });
      await onRoute();
      break;
    case "plan-prev":
      state.ui.planDay = addDaysKey(state.ui.planDay || studyDayKey(), -1);
      await onRoute();
      break;
    case "plan-next":
      state.ui.planDay = addDaysKey(state.ui.planDay || studyDayKey(), 1);
      await onRoute();
      break;
    case "plan-today":
      state.ui.planDay = null;
      await onRoute();
      break;
    case "carry-todos":
      await actionCarryTodos();
      break;
    case "stats-range":
      state.ui.statsRange = el.dataset.range === "month" ? "month" : "week";
      await onRoute();
      break;
    case "rank-cat":
      state.ui.rankCategory = el.dataset.cat || "all";
      state.ui.rankLimit = 50;
      await onRoute();
      break;
    case "rank-more":
      state.ui.rankLimit = Math.min(100, (state.ui.rankLimit || 50) + 50);
      await onRoute();
      break;
    case "sessions-more":
      setBusy(el, true);
      await actionLoadMoreSessions();
      break;
    case "clear-shop-search": {
      state.ui.shopQuery = "";
      const input = document.querySelector("[data-shop-search]");
      if (input) {
        input.value = "";
        input.focus();
      }
      filterShopCards("");
      break;
    }
    case "copy-code":
      await actionCopyCode(el.dataset.code || "");
      break;
    case "nudge":
      el.disabled = true;
      await actionNudge(Number(el.dataset.user));
      break;
    case "leave-group":
      openLeaveModal(Number(el.dataset.id), el.dataset.name || "this group");
      break;
    case "confirm-leave-group":
      el.disabled = true;
      await actionLeaveGroup(Number(el.dataset.id));
      break;
    case "set-member-role":
      setBusy(el, true);
      try {
        await actionSetMemberRole(Number(el.dataset.group), Number(el.dataset.user), el.dataset.role || "member", el.dataset.name || "Member");
      } finally {
        if (el.isConnected) setBusy(el, false);
      }
      break;
    case "kick-member":
      openConfirmModal({
        title: `Remove ${el.dataset.name || "this member"}?`,
        message: "They'll be removed from the group and can only rejoin with the invite code.",
        confirmLabel: "Remove member",
        action: "confirm-kick-member",
        attrs: { group: el.dataset.group, user: el.dataset.user, name: el.dataset.name || "Member" },
      });
      break;
    case "confirm-kick-member":
      el.disabled = true;
      await actionKickMember(Number(el.dataset.group), Number(el.dataset.user), el.dataset.name || "Member");
      break;
    case "transfer-owner":
      openConfirmModal({
        title: `Make ${el.dataset.name || "this member"} the owner?`,
        message: "They'll get full control of the group, and you'll stay on as a group admin.",
        confirmLabel: "Transfer ownership",
        action: "confirm-transfer-owner",
        attrs: { group: el.dataset.group, user: el.dataset.user, name: el.dataset.name || "Member" },
        danger: false,
      });
      break;
    case "confirm-transfer-owner":
      el.disabled = true;
      await actionTransferOwner(Number(el.dataset.group), Number(el.dataset.user), el.dataset.name || "Member");
      break;
    case "delete-group":
      openConfirmModal({
        title: `Delete ${el.dataset.name || "this group"}?`,
        message: "This removes all members and nudges for this group. This can't be undone.",
        confirmLabel: "Delete group",
        action: "confirm-delete-group",
        attrs: { group: el.dataset.id },
      });
      break;
    case "confirm-delete-group":
      el.disabled = true;
      await actionDeleteGroup(Number(el.dataset.group));
      break;
    case "report-user":
      openReportModal("user", el.dataset.id, el.dataset.name || "member");
      break;
    case "report-group":
      openReportModal("group", el.dataset.group, el.dataset.name || "group");
      break;
    case "report-message":
      openReportModal("message", el.dataset.msg, `${el.dataset.name || "member"}'s message`);
      break;
    case "open-admin-users":
      await openAdminUsers();
      break;
    case "admin-view-user":
      await openAdminUser(Number(el.dataset.id));
      break;
    case "admin-users-back":
      await openAdminUsers();
      break;
    case "open-admin-blocklist":
      await openAdminBlocklist();
      break;
    case "admin-unblock":
      el.disabled = true;
      await adminUnblock(el.dataset.name || "");
      break;
    case "admin-user-signout":
      openConfirmModal({
        title: `Sign out ${el.dataset.name || "this user"} everywhere?`,
        message: "All active sessions for this user will be revoked. They'll need to log in again.",
        confirmLabel: "Sign out all",
        action: "confirm-admin-user-signout",
        attrs: { id: el.dataset.id, name: el.dataset.name || "" },
        danger: false,
      });
      break;
    case "confirm-admin-user-signout":
      el.disabled = true;
      await adminUserSignOut(Number(el.dataset.id));
      break;
    case "admin-delete-user":
      openConfirmModal({
        title: `Delete ${el.dataset.name || "this user"}?`,
        message: "This permanently deletes the account, their groups, study history, coins and chats. This can't be undone.",
        confirmLabel: "Delete user",
        action: "confirm-admin-delete-user",
        attrs: { id: el.dataset.id, name: el.dataset.name || "" },
      });
      break;
    case "confirm-admin-delete-user":
      el.disabled = true;
      await adminDeleteUser(Number(el.dataset.id));
      break;
    case "open-admin-reports":
      await openAdminReports();
      break;
    case "open-analytics":
      await openAdminAnalytics();
      break;
    case "analytics-days":
      state.ui.analyticsDays = Number(el.dataset.days) || 7;
      await openAdminAnalytics();
      break;
    case "dismiss-report":
      el.disabled = true;
      await resolveAdminReport(Number(el.dataset.id), "dismiss");
      break;
    case "delete-report":
      openConfirmModal({
        title: "Delete reported content?",
        message: "This permanently removes the reported message, group, or user account.",
        confirmLabel: "Delete content",
        action: "confirm-delete-report",
        attrs: { id: el.dataset.id },
      });
      break;
    case "confirm-delete-report":
      el.disabled = true;
      await resolveAdminReport(Number(el.dataset.id), "delete");
      break;
  }
}

async function handleFormSubmit(form) {
  const name = form.dataset.form;
  try {
    switch (name) {
      case "login":
      case "signup":
        await handleAuthSubmit(form, name);
        break;
      case "add-subject":
        await submitSubjectForm(form, null);
        break;
      case "edit-subject":
        await submitSubjectForm(form, Number(form.dataset.id));
        break;
      case "add-tracker":
        await submitTrackerForm(form, null);
        break;
      case "edit-tracker":
        await submitTrackerForm(form, Number(form.dataset.id));
        break;
      case "manual-session":
        await submitManualForm(form);
        break;
      case "add-todo":
        await submitAddTodo(form);
        break;
      case "create-group":
        await submitCreateGroup(form);
        break;
      case "join-group":
        await submitJoinGroup(form);
        break;
      case "group-chat":
        await submitGroupChat(form);
        break;
      case "report-form":
        await submitReportForm(form);
        break;
      case "admin-user-search":
        await openAdminUsers(String(new FormData(form).get("q") || "").trim());
        break;
      case "admin-edit-user":
        await submitAdminEditUser(form);
        break;
      case "admin-blocklist-add":
        await submitAdminBlocklistAdd(form);
        break;
      case "update-account":
        await submitAccountForm(form);
        break;
    }
  } catch (err) {
    formError(form, err.message);
  }
}

function bindGlobalEvents() {
  document.addEventListener("click", async (event) => {
    const el = event.target.closest("[data-action]");
    if (!el) return;
    // The modal backdrop wraps the modal content, so only treat direct clicks on it as "close".
    if (el.dataset.action === "modal-backdrop") {
      if (event.target === el) closeModal();
      return;
    }
    event.preventDefault();
    try {
      await handleAction(el.dataset.action, el, event);
    } catch (err) {
      toast(err.message || "Something went wrong", "error");
    }
  });

  document.addEventListener("submit", async (event) => {
    const form = event.target.closest("form[data-form]");
    if (!form) return;
    event.preventDefault();
    await handleFormSubmit(form);
  });

  // Debounced shop search: keep the input responsive, filter the avatar cards
  // ~180ms after typing stops (no network call — the catalogue is already loaded).
  let shopSearchTimer = null;
  const onShopSearch = (event) => {
    const input = event.target && event.target.closest ? event.target.closest("[data-shop-search]") : null;
    if (!input) return;
    state.ui.shopQuery = input.value;
    clearTimeout(shopSearchTimer);
    shopSearchTimer = setTimeout(() => filterShopCards(input.value), 180);
  };
  document.addEventListener("input", onShopSearch);
  document.addEventListener("search", onShopSearch);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });

  window.addEventListener("hashchange", () => {
    onRoute();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.user) {
      refreshActive();
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  try {
    state.config = await api("/api/config");
  } catch {
    /* use defaults */
  }
  initSiteAds();
  // Handle redirects back from Google OAuth.
  const params = new URLSearchParams(location.search);
  const authError = params.get("authError");
  const authOk = params.get("auth");
  if (authError || authOk) {
    history.replaceState(null, "", `${location.pathname}${location.hash || "#/timer"}`);
  }
  try {
    const data = await api("/api/me");
    if (data && data.user) {
      state.user = data.user;
      state.active = data.active;
      await loadSubjects();
    } else {
      state.user = null;
    }
  } catch {
    state.user = null;
  }
  if (authError) {
    const msg = authErrorText(authError);
    if (state.user) toast(msg, "error");
    else state.ui.authError = msg;
  }
  bindGlobalEvents();
  setInterval(globalTick, 500);
  setInterval(globalHeartbeat, 30000);
  if (state.user && authOk === "google") {
    if (!location.hash || location.hash === "#/" || location.hash === "#") location.hash = "#/timer";
    await onRoute();
    toast(`Signed in with Google — welcome, ${state.user.displayName}! 👋`, "success");
    return;
  }
  await onRoute();
}

boot();
