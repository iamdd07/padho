// End-to-end API integration suite for Padho.
//
//   Local:   npx wrangler dev            (in another terminal, on 127.0.0.1:8787)
//            node tests/integration.mjs
//   Remote:  BASE=https://padhoapp.pages.dev node tests/integration.mjs
//
// Assumes a clean database (the first account created becomes the site admin,
// which is required by the RBAC checks). Auth rate-limit checks run last.

import { parseAdUnitCode } from "../src/ad-unit.js";
import { buildConfig } from "../src/worker.js";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const RUN_IP_BUCKET_TESTS = process.env.SKIP_IP_RATE_LIMIT !== "1";

function client() {
  let cookie = "";
  return {
    get cookie() {
      return cookie;
    },
    async req(method, path, body, { headers: extra = {} } = {}) {
      const headers = { ...extra };
      if (cookie) headers.cookie = cookie;
      if (method !== "GET" && !("content-type" in headers)) headers["content-type"] = "application/json";
      const res = await fetch(BASE + path, {
        method,
        headers,
        body: method !== "GET" ? (typeof body === "string" ? body : JSON.stringify(body ?? {})) : undefined,
      });
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) {
        const m = /(?:__Host-)?padho_session=([^;]*)/.exec(setCookie);
        if (m) {
          const name = setCookie.includes("__Host-padho_session=") ? "__Host-padho_session" : "padho_session";
          cookie = m[1] ? `${name}=${m[1]}` : "";
        }
      }
      let data = null;
      try {
        data = await res.json();
      } catch {}
      const outHeaders = {};
      res.headers.forEach((v, k) => {
        outHeaders[k] = v;
      });
      return { status: res.status, data, headers: outHeaders };
    },
  };
}

let failures = 0;
function check(label, cond, extra) {
  if (cond) {
    console.log(`  ok  ${label}`);
  } else {
    failures++;
    console.log(`FAIL  ${label}`, extra !== undefined ? JSON.stringify(extra) : "");
  }
}

function studyDayKey(d = new Date()) {
  const shifted = new Date(d.getTime() - 5 * 3600000);
  const p = (n) => String(n).padStart(2, "0");
  return `${shifted.getFullYear()}-${p(shifted.getMonth() + 1)}-${p(shifted.getDate())}`;
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(BASE + "/api/config");
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not start");
}

async function main() {
  await waitForServer();
  const today = studyDayKey();
  const suffix = Math.random().toString(36).slice(2, 7);
  const alice = client();
  const bob = client();
  const charlie = client();
  const anon = client();

  console.log("== ad-unit snippet parser (unit) ==");
  {
    const key = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
    const banner = `<script type="text/javascript">
      atOptions = {
        'key' : '${key}',
        'format' : 'iframe',
        'height' : 250,
        'width' : 300,
        'params' : {}
      };
    </script>
    <script type="text/javascript" src="//www.highperformanceformat.com/${key}/invoke.js"></script>`;
    const u = parseAdUnitCode(banner);
    check(
      "Adsterra banner snippet → atoptions (key, format, 300x250, https invoke.js)",
      u &&
        u.kind === "atoptions" &&
        u.key === key &&
        u.format === "iframe" &&
        u.width === 300 &&
        u.height === 250 &&
        u.scriptUrl === `https://www.highperformanceformat.com/${key}/invoke.js`,
      u,
    );

    const legacy = `<script type="text/javascript">atOptions = {'key':'k1234567','format':'iframe','height':50,'width':320,'params':{}};
      document.write('<scr' + 'ipt type="text/javascript" src="http' + (location.protocol === 'https:' ? 's' : '') + '://www.effectivecreativeformat.com/k1234567/invoke.js"></scr' + 'ipt>');</script>`;
    const l = parseAdUnitCode(legacy);
    check(
      "legacy document.write banner snippet parsed",
      l &&
        l.kind === "atoptions" &&
        l.key === "k1234567" &&
        l.width === 320 &&
        l.height === 50 &&
        l.scriptUrl === "https://www.effectivecreativeformat.com/k1234567/invoke.js",
      l,
    );

    const asyncCode = `<script type="text/javascript">
      if (typeof atAsyncOptions !== 'object') var atAsyncOptions = [];
      atAsyncOptions.push({ "key": "9f8e7d6c5b4a3210", "format": "js", "async": true, "container": "atContainer-9f8e7d6c5b4a3210", "params": {} });
    </script><script async src="//www.profitableratecpm.com/9f8e7d6c5b4a3210/invoke.js"></script>`;
    const a = parseAdUnitCode(asyncCode);
    check(
      "Adsterra JS-async snippet → atasync with container",
      a &&
        a.kind === "atasync" &&
        a.key === "9f8e7d6c5b4a3210" &&
        a.container === "atContainer-9f8e7d6c5b4a3210" &&
        a.scriptUrl === "https://www.profitableratecpm.com/9f8e7d6c5b4a3210/invoke.js",
      a,
    );

    const nativeCode = `<div id="container-abc123"></div><script async="async" data-cfasync="false" src="//pl123.profitableratecpm.com/abc123/invoke.js"></script>`;
    const n = parseAdUnitCode(nativeCode);
    check(
      "native banner snippet → script + container id",
      n && n.kind === "script" && n.container === "container-abc123" && n.scriptUrl === "https://pl123.profitableratecpm.com/abc123/invoke.js",
      n,
    );

    const plain = parseAdUnitCode("//example.net/static/invoke.js");
    check("plain protocol-relative URL parsed", plain && plain.kind === "script" && plain.scriptUrl === "https://example.net/static/invoke.js", plain);

    check(
      "unknown / unsafe snippets are rejected (safe fallback to the built-in demo ad)",
      parseAdUnitCode("<div>hello</div>") === null &&
        parseAdUnitCode("javascript:alert(1)") === null &&
        parseAdUnitCode("") === null &&
        parseAdUnitCode("https://example.net/ad.js\n<script>alert(1)</script>") === null,
      null,
    );

    const ac = buildConfig({ AD_PROVIDER: "adcash", AD_AC_ZONE: "rfyikllpr8" });
    check(
      "Adcash config exposes zoneId + library URL",
      ac.ads.provider === "adcash" &&
        ac.ads.zoneId === "rfyikllpr8" &&
        ac.ads.libUrl === "https://acscdn.com/script/aclib.js",
      ac.ads,
    );
    const acAuto = buildConfig({ AD_AC_ZONE: "rfyikllpr8" });
    check("AD_AC_ZONE alone auto-selects the adcash provider", acAuto.ads.provider === "adcash" && acAuto.ads.zoneId === "rfyikllpr8", acAuto.ads);
    const acBad = buildConfig({ AD_PROVIDER: "adcash", AD_AC_ZONE: "not a zone!" });
    check("invalid Adcash zone id falls back to the demo ad", acBad.ads.provider === "sim" && acBad.ads.zoneId === "", acBad.ads);
  }

  console.log("== health, config & security headers ==");
  let r = await anon.req("GET", "/api/health");
  check("health ok (db reachable)", r.status === 200 && r.data.ok === true && r.data.db === true, r);
  check(
    "security headers present",
    r.headers["x-content-type-options"] === "nosniff" &&
      r.headers["x-frame-options"] === "DENY" &&
      r.headers["referrer-policy"] === "strict-origin-when-cross-origin" &&
      Boolean(r.headers["permissions-policy"]) &&
      r.headers["cross-origin-opener-policy"] === "same-origin",
    r.headers,
  );
  check(
    "observability headers present (request id, server-timing, traceparent)",
    Boolean(r.headers["x-request-id"]) && /^app;dur=\d+/.test(r.headers["server-timing"] || "") && /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/.test(r.headers["traceparent"] || ""),
    { rid: r.headers["x-request-id"], st: r.headers["server-timing"], tp: r.headers["traceparent"] },
  );
  {
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const tr = await anon.req("GET", "/api/health", undefined, {
      headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
    });
    check(
      "incoming traceparent is honoured",
      (tr.headers.traceparent || "").startsWith(`00-${traceId}-`),
      tr.headers.traceparent,
    );
  }

  r = await anon.req("GET", "/api/config");
  check("config ok", r.status === 200 && r.data.categories.length > 3);
  check(
    "config cache headers + cache layer",
    /max-age=30/.test(r.headers["cache-control"] || "") &&
      /s-maxage=300/.test(r.headers["cdn-cache-control"] || "") &&
      ["MEMORY-MISS", "MEMORY-HIT", "EDGE-HIT"].includes(r.headers["x-padho-cache"]),
    { cc: r.headers["cache-control"], cdn: r.headers["cdn-cache-control"], layer: r.headers["x-padho-cache"] },
  );
  check(
    "config exposes ads, avatars, rarities, googleEnabled",
    typeof r.data.googleEnabled === "boolean" &&
      r.data.ads &&
      ["sim", "adsense", "custom", "adcash"].includes(r.data.ads.provider) &&
      r.data.ads.coinPerAd === 1 &&
      (r.data.ads.provider !== "custom" || Boolean(r.data.ads.unit && r.data.ads.unit.scriptUrl && /^https:\/\//.test(r.data.ads.unit.scriptUrl))) &&
      (r.data.ads.provider !== "adcash" || Boolean(r.data.ads.zoneId && /^https:\/\//.test(r.data.ads.libUrl || ""))) &&
      Array.isArray(r.data.avatars) &&
      r.data.avatars.length === 16 &&
      Array.isArray(r.data.rarities) &&
      r.data.rarities.length === 4,
    { provider: r.data.ads && r.data.ads.provider, unit: r.data.ads && r.data.ads.unit, avatars: r.data.avatars && r.data.avatars.length },
  );
  if (r.data.googleEnabled === false) {
    const gres = await fetch(BASE + "/api/auth/google", { redirect: "manual" });
    check(
      "google oauth unconfigured redirects to authError",
      gres.status === 302 && (gres.headers.get("location") || "") === "/?authError=google_not_configured",
      { status: gres.status, location: gres.headers.get("location") },
    );
  }
  {
    const fres = await fetch(BASE + "/static-nope-404");
    check("unknown non-api path serves SPA fallback (200)", fres.status === 200, fres.status);
  }
  r = await anon.req("GET", "/api/me");
  check("me without auth is 401", r.status === 401, r);

  console.log("== auth ==");
  r = await alice.req("POST", "/api/auth/signup", {
    username: `alice_${suffix}`,
    displayName: "Alice",
    password: "secret123",
    category: "jee-neet",
  });
  check("signup alice", r.status === 200 && r.data.user.username === `alice_${suffix}`, r);
  check("first account boots as site admin", r.data.user.role === "admin", r.data.user);
  r = await anon.req("POST", "/api/auth/signup", {
    username: `alice_${suffix}`,
    displayName: "Alice2",
    password: "secret123",
  });
  check("duplicate signup is 409", r.status === 409, r);
  r = await anon.req("POST", "/api/auth/signup", { username: "ab", password: "123" });
  check("invalid signup rejected", r.status === 400, r);
  r = await anon.req("POST", "/api/auth/login", { username: `alice_${suffix}`, password: "wrongpass" });
  check("wrong password is 401", r.status === 401, r);

  r = await bob.req("POST", "/api/auth/signup", {
    username: `bob_${suffix}`,
    displayName: "Bob",
    password: "secret456",
    category: "upsc",
  });
  check("signup bob (regular user)", r.status === 200 && r.data.user.role === "user", r);
  r = await charlie.req("POST", "/api/auth/signup", {
    username: `charlie_${suffix}`,
    displayName: "Charlie",
    password: "secret789",
    category: "gate",
  });
  check("signup charlie (regular user)", r.status === 200 && r.data.user.role === "user", r);

  r = await alice.req("GET", "/api/me");
  check("me alice", r.status === 200 && r.data.user.displayName === "Alice" && r.data.active === null, r);

  console.log("== subjects & input validation ==");
  r = await alice.req("POST", "/api/subjects", { name: "Math", color: "#F0523F" });
  check("create subject", r.status === 201 && r.data.subject.id > 0, r);
  let mathId = r.data.subject.id;
  r = await alice.req("POST", "/api/subjects", { name: "Physics", color: "#3B82F6" });
  let physId = r.data.subject.id;
  r = await alice.req("POST", "/api/subjects", { name: "Bad", color: "red" });
  check("invalid color rejected", r.status === 400, r);
  r = await alice.req("POST", "/api/subjects", '{"name":"Plain"}', { headers: { "content-type": "text/plain" } });
  check("non-JSON content type is 415", r.status === 415, r);
  r = await alice.req("GET", "/api/subjects");
  check("list subjects", r.status === 200 && r.data.subjects.length === 2, r);
  r = await alice.req("PATCH", `/api/subjects/${mathId}`, { name: "Mathematics" });
  check("update subject", r.status === 200 && r.data.subject.name === "Mathematics", r);
  r = await bob.req("PATCH", `/api/subjects/${mathId}`, { name: "Hacked" });
  check("cannot edit other's subject", r.status === 404, r);
  r = await alice.req("POST", "/api/subjects", { name: "Tom'; DROP TABLE users; --", color: "#3B82F6" });
  check("SQL-ish input is stored as plain data", r.status === 201 && r.data.subject.name === "Tom'; DROP TABLE users; --", r);
  if (r.status === 201) await alice.req("DELETE", `/api/subjects/${r.data.subject.id}`);
  r = await anon.req("GET", "/api/me");
  check("injection attempt did not affect the database (anon still 401, not 500)", r.status === 401, r);

  console.log("== idempotency keys ==");
  {
    const key = `idem-${suffix}-1`;
    const r1 = await alice.req("POST", "/api/subjects", { name: "Idem Sub", color: "#8B5CF6" }, { headers: { "idempotency-key": key } });
    check("keyed POST creates subject", r1.status === 201 && r1.data.subject.id > 0, r1);
    const r2 = await alice.req("POST", "/api/subjects", { name: "Idem Sub", color: "#8B5CF6" }, { headers: { "idempotency-key": key } });
    check(
      "same key + same request replays the original response",
      r2.status === 201 && r2.data.subject.id === r1.data.subject.id && r2.headers["idempotency-replayed"] === "true",
      { r2, r1id: r1.data.subject.id },
    );
    const r3 = await alice.req("POST", "/api/todos", { dayKey: today, text: "x" }, { headers: { "idempotency-key": key } });
    check(
      "same key on a different path is rejected 409 IDEMPOTENCY_KEY_REUSED",
      r3.status === 409 && r3.data.code === "IDEMPOTENCY_KEY_REUSED",
      r3,
    );
    const r4 = await alice.req("POST", "/api/subjects", { name: "Different", color: "#8B5CF6" }, { headers: { "idempotency-key": key } });
    check(
      "same key + same path always replays the original response (key is the request identity)",
      r4.status === 201 && r4.data.subject.id === r1.data.subject.id && r4.headers["idempotency-replayed"] === "true",
      r4,
    );
    const list = await alice.req("GET", "/api/subjects");
    check("replay did not create a duplicate subject", (list.data.subjects || []).filter((s) => s.name === "Idem Sub").length === 1, list.data.subjects);
    const del1 = await alice.req("DELETE", `/api/subjects/${r1.data.subject.id}`, undefined, { headers: { "idempotency-key": `idem-${suffix}-del` } });
    const del2 = await alice.req("DELETE", `/api/subjects/${r1.data.subject.id}`, undefined, { headers: { "idempotency-key": `idem-${suffix}-del` } });
    check("DELETE replay returns the same success instead of 404", del1.status === 200 && del2.status === 200 && del2.data.ok === true, { del1, del2 });
    const r5 = await alice.req("POST", "/api/subjects", { name: "Orphan", color: "#8B5CF6" }, { headers: { "idempotency-key": `idem-${suffix}-fail` } });
    // Not executed: r5 stays as a normal subject below; remove the key-reuse confusion by releasing it through a 400 request instead.
    if (r5.status === 201) await alice.req("DELETE", `/api/subjects/${r5.data.subject.id}`);
    const bad1 = await alice.req("POST", "/api/subjects", { name: "", color: "#8B5CF6" }, { headers: { "idempotency-key": `idem-${suffix}-retry` } });
    const bad2 = await alice.req("POST", "/api/subjects", { name: "Retry OK", color: "#8B5CF6" }, { headers: { "idempotency-key": `idem-${suffix}-retry` } });
    check("key is released after a failed (non-2xx) response", bad1.status === 400 && bad2.status === 201, { bad1, bad2 });
    if (bad2.status === 201) await alice.req("DELETE", `/api/subjects/${bad2.data.subject.id}`);
  }

  console.log("== timer ==");
  r = await alice.req("GET", `/api/active`);
  check("no active timer", r.data.active === null, r);
  r = await alice.req("POST", "/api/timer/start", { subjectId: mathId, dayKey: today });
  check("start timer", r.status === 200 && r.data.active && r.data.active.subjectId === mathId, r);
  r = await alice.req("POST", "/api/timer/heartbeat", {});
  check("heartbeat", r.status === 200 && r.data.ok === true, r);
  await new Promise((res) => setTimeout(res, 1100));
  r = await alice.req("POST", "/api/timer/start", { subjectId: physId, dayKey: today });
  check("switch subject stops previous and starts new", r.status === 200 && r.data.active.subjectId === physId, r);
  await new Promise((res) => setTimeout(res, 1100));
  r = await alice.req("POST", "/api/timer/stop", {});
  check("timer stop without ad is 402 AD_REQUIRED", r.status === 402 && r.data.code === "AD_REQUIRED", r);
  const coinsBeforeStop = (await alice.req("GET", "/api/me")).data.user.coins;
  r = await alice.req("POST", "/api/ads/start", { reason: "stop_timer" });
  check(
    "start stop_timer ad",
    r.status === 200 && r.data.adSessionId > 0 && r.data.provider === "sim" && r.data.watchMs >= 3000,
    r,
  );
  const stopAd = r.data;
  r = await alice.req("POST", "/api/ads/claim", { adSessionId: stopAd.adSessionId });
  check("early ad claim is 409 AD_NOT_FINISHED", r.status === 409 && r.data.code === "AD_NOT_FINISHED", r);
  await new Promise((res) => setTimeout(res, stopAd.watchMs + 300));
  r = await alice.req("POST", "/api/ads/claim", { adSessionId: stopAd.adSessionId });
  check(
    "claim after watch stops timer and grants +1 coin",
    r.status === 200 &&
      r.data.ok === true &&
      r.data.reward === 1 &&
      r.data.coins === coinsBeforeStop + 1 &&
      r.data.stopped &&
      r.data.stopped.duration >= 1000 &&
      r.data.active === null,
    r,
  );
  r = await alice.req("POST", "/api/ads/claim", { adSessionId: stopAd.adSessionId });
  check("double claim rejected 409", r.status === 409, r);
  r = await alice.req("POST", "/api/ads/start", { reason: "stop_timer" });
  check("ad start with no running timer is 409", r.status === 409, r);
  r = await alice.req("POST", "/api/ads/start", { reason: "bogus" });
  check("ad start unknown reason is 400", r.status === 400, r);
  r = await alice.req("GET", "/api/me");
  check("me has coins and avatar fields", r.data.user.coins === 1 && r.data.user.avatar === "", r.data.user);
  r = await alice.req("GET", `/api/sessions?day=${today}`);
  check("sessions listed (2)", r.status === 200 && r.data.sessions.length === 2, r);
  r = await alice.req("GET", `/api/stats?from=${today}&to=${today}`);
  check("stats has 2 subjects", r.status === 200 && r.data.days.length === 2, r);
  r = await alice.req("POST", "/api/timer/start", { subjectId: mathId, dayKey: "bad-day" });
  check("start with bad day rejected", r.status === 400, r);

  // manual session: today 1 hour ending 10 minutes ago
  const endedAt = Date.now() - 10 * 60 * 1000;
  const startedAt = endedAt - 60 * 60 * 1000;
  r = await alice.req("POST", "/api/sessions", { subjectId: mathId, dayKey: today, startedAt, endedAt });
  check("manual session added", r.status === 201 && r.data.duration === 3600000, r);
  r = await alice.req("POST", "/api/sessions", { subjectId: mathId, dayKey: today, startedAt: endedAt, endedAt: startedAt });
  check("reversed manual session rejected", r.status === 400, r);

  console.log("== sessions pagination ==");
  {
    const p1 = await alice.req("GET", `/api/sessions?day=${today}&order=desc&limit=2&offset=0`);
    check(
      "newest-first page 1 (limit=2 of 3)",
      p1.status === 200 &&
        p1.data.sessions.length === 2 &&
        p1.data.total === 3 &&
        p1.data.hasMore === true &&
        p1.data.limit === 2 &&
        p1.data.offset === 0 &&
        p1.data.sessions[0].startedAt >= p1.data.sessions[1].startedAt,
      p1.data,
    );
    const p2 = await alice.req("GET", `/api/sessions?day=${today}&order=desc&limit=2&offset=2`);
    check(
      "newest-first page 2 has the remaining session",
      p2.status === 200 && p2.data.sessions.length === 1 && p2.data.hasMore === false && p2.data.total === 3,
      p2.data,
    );
    const ids = new Set([...p1.data.sessions, ...p2.data.sessions].map((s) => s.id));
    check("pages do not overlap and cover all sessions", ids.size === 3, [...ids]);
    const asc = await alice.req("GET", `/api/sessions?day=${today}&limit=200`);
    check(
      "default order stays oldest-first (asc)",
      asc.status === 200 && asc.data.sessions.length === 3 && asc.data.sessions[0].startedAt <= asc.data.sessions[2].startedAt,
      asc.data.sessions,
    );
    const oob = await alice.req("GET", `/api/sessions?day=${today}&limit=2&offset=99`);
    check("offset past the end returns empty page", oob.status === 200 && oob.data.sessions.length === 0 && oob.data.hasMore === false, oob.data);
    const clamped = await alice.req("GET", `/api/sessions?day=${today}&limit=9999`);
    check("limit is clamped to 200", clamped.status === 200 && clamped.data.limit === 200, clamped.data.limit);
  }

  r = await alice.req("DELETE", `/api/subjects/${mathId}`);
  check("delete subject with history? (allowed unless active)", r.status === 200 || r.status === 409, r);
  // recreate math for later steps if deleted
  if (r.status === 200) {
    r = await alice.req("POST", "/api/subjects", { name: "Math", color: "#F0523F" });
    mathId = r.data.subject.id;
  }

  console.log("== todos ==");
  r = await alice.req("POST", "/api/todos", { dayKey: today, text: "Revise thermodynamics" });
  check("create todo", r.status === 201 && r.data.todo.done === false, r);
  const todoId = r.data.todo.id;
  r = await alice.req("POST", "/api/todos", { dayKey: today, text: "Solve 20 problems" });
  check("create second todo", r.status === 201, r);
  r = await alice.req("PATCH", `/api/todos/${todoId}`, { done: true });
  check("toggle todo done", r.status === 200 && r.data.todo.done === true, r);
  r = await alice.req("GET", `/api/todos?day=${today}`);
  check("todos listed undone-first", r.status === 200 && r.data.todos.length === 2 && r.data.todos[0].done === false && r.data.todos[1].done === true, r);
  const tomorrow = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  r = await alice.req("POST", "/api/todos/carry", { from: today, to: tomorrow });
  check("carry unfinished todos", r.status === 200 && r.data.moved === 1, r);
  r = await alice.req("GET", `/api/todos?day=${tomorrow}`);
  check("moved todo is on next day", r.data.todos.length === 1 && r.data.todos[0].text === "Solve 20 problems", r);
  r = await bob.req("DELETE", `/api/todos/${todoId}`);
  check("cannot delete other's todo", r.status === 404, r);

  console.log("== groups & nudges ==");
  r = await alice.req("POST", "/api/groups", { name: "UPSC Squad" });
  check("create group", r.status === 201 && r.data.group.code.length === 6, r);
  const groupId = r.data.group.id;
  const code = r.data.group.code;
  r = await bob.req("POST", "/api/groups/join", { code: code.toLowerCase() });
  check("bob joins with lowercase code", r.status === 200 && r.data.group.id === groupId, r);
  r = await bob.req("POST", "/api/groups/join", { code: "ZZZZZZ" });
  check("bad code is 404", r.status === 404, r);

  // alice currently has no active timer -> bob nudges alice
  r = await bob.req("GET", `/api/groups/${groupId}?day=${today}`);
  check(
    "group detail for bob has 2 members with roles",
    r.status === 200 &&
      r.data.members.length === 2 &&
      r.data.group.myRole === "member" &&
      r.data.group.canManage === false &&
      r.data.members.every((m) => typeof m.role === "string") &&
      r.data.members.filter((m) => m.role === "owner").length === 1,
    r.data,
  );
  const aliceInGroup = r.data.members.find((m) => m.displayName === "Alice");
  const bobInGroup = r.data.members.find((m) => m.displayName === "Bob");
  check("alice todaySeconds >= 3600", aliceInGroup && aliceInGroup.todaySeconds >= 3600, aliceInGroup);
  check("alice nudgeable from bob, bob not nudgeable by himself", aliceInGroup && bobInGroup && aliceInGroup.canNudge === true && bobInGroup.canNudge === false, r.data.members);

  r = await bob.req("POST", `/api/groups/${groupId}/nudge`, { toUserId: bobInGroup.userId });
  check("cannot nudge self", r.status === 400, r);
  r = await bob.req("POST", `/api/groups/${groupId}/nudge`, { toUserId: aliceInGroup.userId });
  check("bob nudges alice", r.status === 200 && r.data.ok, r);
  r = await bob.req("POST", `/api/groups/${groupId}/nudge`, { toUserId: aliceInGroup.userId });
  check("nudge cooldown 429", r.status === 429, r);
  r = await alice.req("GET", `/api/groups/${groupId}?day=${today}`);
  check("alice receives nudge", r.status === 200 && r.data.nudgesToMe.length === 1 && r.data.nudgesToMe[0].fromName === "Bob", r);

  // alice starts timer -> bob cannot nudge while studying
  await alice.req("POST", "/api/timer/start", { subjectId: mathId, dayKey: today });
  await new Promise((res) => setTimeout(res, 1100));
  r = await bob.req("GET", `/api/groups/${groupId}?day=${today}`);
  const aliceStudying = r.data.members.find((m) => m.displayName === "Alice");
  check("alice shows studying live", aliceStudying && aliceStudying.status === "studying" && aliceStudying.active.subjectName === "Math", aliceStudying);
  r = await bob.req("POST", `/api/groups/${groupId}/nudge`, { toUserId: aliceInGroup.userId });
  check("cannot nudge someone studying", r.status === 409, r);

  console.log("== leaderboard ==");
  r = await bob.req("GET", `/api/leaderboard?day=${today}&category=all`);
  check("leaderboard has alice #1, bob not ranked yet", r.status === 200 && r.data.rows.length === 1 && r.data.rows[0].displayName === "Alice" && r.data.rows[0].isMe === false && r.data.me === null, r);
  r = await alice.req("GET", `/api/leaderboard?day=${today}&category=all`);
  check("alice sees own rank 1", r.status === 200 && r.data.me && r.data.me.rank === 1, r);
  r = await alice.req("GET", `/api/leaderboard?day=${today}&category=jee-neet`);
  check("category filter works", r.status === 200 && r.data.rows.every((x) => x.category === "jee-neet") && r.data.rows.length === 1, r);
  r = await bob.req("GET", `/api/leaderboard?day=${today}&category=jee-neet`);
  check("bob not ranked in jee-neet", r.status === 200 && r.data.rows.length === 1 && r.data.me === null, r);

  // bob starts timer -> ranked
  r = await bob.req("POST", "/api/timer/start", { subjectId: 999999, dayKey: today });
  check("cannot start nonexistent subject", r.status === 404, r);
  r = await bob.req("POST", "/api/subjects", { name: "History", color: "#2FA36B" });
  const bobSub = r.data.subject.id;
  await bob.req("POST", "/api/timer/start", { subjectId: bobSub, dayKey: today });
  await new Promise((res) => setTimeout(res, 1100));
  r = await bob.req("GET", `/api/leaderboard?day=${today}&category=all`);
  check("bob now ranked", r.status === 200 && r.data.me && r.data.me.rank >= 1, r.data);
  r = await bob.req("POST", "/api/timer/stop", {});
  check("bob direct stop is 402 AD_REQUIRED", r.status === 402 && r.data.code === "AD_REQUIRED", r);
  r = await bob.req("POST", "/api/ads/start", { reason: "stop_timer" });
  check("bob starts stop ad", r.status === 200 && r.data.adSessionId > 0, r);
  {
    const ad = r.data;
    await new Promise((res) => setTimeout(res, ad.watchMs + 300));
    r = await bob.req("POST", "/api/ads/claim", { adSessionId: ad.adSessionId });
    check("bob claim stops timer and earns coin", r.status === 200 && r.data.coins === 1 && r.data.stopped && r.data.stopped.duration >= 1000, r);
  }

  console.log("== leaderboard pagination ==");
  {
    const l1 = await alice.req("GET", `/api/leaderboard?day=${today}&category=all&limit=1&offset=0`);
    check(
      "leaderboard page 1 (limit=1)",
      l1.status === 200 &&
        l1.data.rows.length === 1 &&
        l1.data.rows[0].rank === 1 &&
        l1.data.total === 2 &&
        l1.data.hasMore === true &&
        l1.data.limit === 1 &&
        l1.data.offset === 0 &&
        l1.data.me &&
        l1.data.me.rank === 1,
      l1.data,
    );
    const l2 = await alice.req("GET", `/api/leaderboard?day=${today}&category=all&limit=1&offset=1`);
    check(
      "leaderboard page 2 holds rank 2, hasMore false",
      l2.status === 200 && l2.data.rows.length === 1 && l2.data.rows[0].rank === 2 && l2.data.hasMore === false && l2.data.total === 2,
      l2.data,
    );
    const lc = await alice.req("GET", `/api/leaderboard?day=${today}&category=all&limit=1000`);
    check("leaderboard limit clamped to 100", lc.status === 200 && lc.data.limit === 100 && lc.data.rows.length === 2, lc.data.limit);
  }

  console.log("== nudge opt-out & membership ==");
  r = await alice.req("PATCH", "/api/me", { nudgesEnabled: false });
  check("alice turns nudges off", r.status === 200 && r.data.user.nudgesEnabled === false, r);
  r = await bob.req("GET", `/api/groups/${groupId}?day=${today}`);
  const aliceOff = r.data.members.find((m) => m.displayName === "Alice");
  check("alice canNudge false when nudges off", aliceOff && aliceOff.canNudge === false, aliceOff);
  r = await bob.req("POST", `/api/groups/${groupId}/nudge`, { toUserId: aliceInGroup.userId });
  check("nudge blocked when opted out", r.status === 403 || r.status === 429, r);
  r = await anon.req("GET", `/api/groups/${groupId}?day=${today}`);
  check("non-member can't view group", r.status === 401, r);

  // owner leaves -> ownership transfer
  r = await alice.req("POST", `/api/groups/${groupId}/leave`, {});
  check("owner leaves, transfers ownership", r.status === 200 && r.data.transferredTo === bobInGroup.userId, r);
  r = await bob.req("GET", `/api/groups/${groupId}?day=${today}`);
  check("bob is now owner", r.status === 200 && r.data.group.isOwner === true && r.data.group.myRole === "owner" && r.data.group.canManage === true && r.data.members.length === 1, r);
  r = await bob.req("POST", `/api/groups/${groupId}/leave`, {});
  check("last member leaves, group deleted", r.status === 200 && r.data.deleted === true, r);

  console.log("== group RBAC ==");
  {
    r = await alice.req("POST", "/api/groups", { name: "RBAC Squad" });
    check("alice creates RBAC group (owner)", r.status === 201 && r.data.group.id > 0, r);
    const gid = r.data.group.id;
    const gcode = r.data.group.code;
    r = await bob.req("POST", "/api/groups/join", { code: gcode });
    r = await charlie.req("POST", "/api/groups/join", { code: gcode });
    check("bob and charlie join RBAC group", r.status === 200 && r.data.group.id === gid, r);

    r = await bob.req("GET", `/api/groups/${gid}?day=${today}`);
    const aliceM = r.data.members.find((m) => m.userId === r.data.group.ownerId || m.role === "owner");
    const bobM = r.data.members.find((m) => m.displayName === "Bob");
    const charlieM = r.data.members.find((m) => m.displayName === "Charlie");
    check(
      "member rows expose role + canKick flags",
      r.status === 200 &&
        aliceM && aliceM.role === "owner" && aliceM.canKick === false &&
        bobM && bobM.role === "member" && bobM.canKick === false &&
        charlieM && charlieM.role === "member" && charlieM.canKick === false,
      r.data.members,
    );

    // plain members cannot manage anything
    r = await charlie.req("POST", `/api/groups/${gid}/kick`, { userId: bobM.userId });
    check("member cannot kick (403 FORBIDDEN)", r.status === 403 && r.data.code === "FORBIDDEN", r);
    r = await bob.req("POST", `/api/groups/${gid}/role`, { userId: charlieM.userId, role: "admin" });
    check("member cannot change roles (403)", r.status === 403, r);
    r = await bob.req("POST", `/api/groups/${gid}/transfer`, { userId: charlieM.userId });
    check("member cannot transfer ownership (403)", r.status === 403, r);
    r = await bob.req("DELETE", `/api/groups/${gid}`);
    check("member cannot delete group (403)", r.status === 403, r);

    // owner promotes bob to admin
    r = await alice.req("POST", `/api/groups/${gid}/role`, { userId: bobM.userId, role: "admin" });
    check("owner promotes bob to admin", r.status === 200 && r.data.role === "admin", r);
    r = await alice.req("POST", `/api/groups/${gid}/role`, { userId: bobM.userId, role: "owner" });
    check("role endpoint rejects 'owner' (use transfer)", r.status === 400, r);
    r = await alice.req("POST", `/api/groups/${gid}/role`, { userId: aliceM.userId, role: "member" });
    check("owner cannot change own role", r.status === 400, r);
    r = await bob.req("POST", `/api/groups/${gid}/role`, { userId: charlieM.userId, role: "member" });
    check("admin cannot change roles (owner only)", r.status === 403, r);
    r = await bob.req("POST", `/api/groups/${gid}/kick`, { userId: aliceM.userId });
    check("admin cannot kick the owner (409)", r.status === 409, r);

    r = await bob.req("GET", `/api/groups/${gid}?day=${today}`);
    const bobAdminView = r.data.members.find((m) => m.userId === bobM.userId);
    const charlieAdminView = r.data.members.find((m) => m.displayName === "Charlie");
    check(
      "admin sees kick allowed for plain member, not for owner",
      r.data.group.myRole === "admin" &&
        r.data.group.canManage === true &&
        bobAdminView && bobAdminView.role === "admin" &&
        charlieAdminView && charlieAdminView.canKick === true,
      r.data,
    );

    r = await bob.req("POST", `/api/groups/${gid}/kick`, { userId: charlieM.userId });
    check("admin kicks a plain member", r.status === 200 && r.data.removed === charlieM.userId, r);
    r = await charlie.req("GET", `/api/groups/${gid}?day=${today}`);
    check("kicked member loses access (404)", r.status === 404, r);
    r = await bob.req("DELETE", `/api/groups/${gid}`);
    check("admin cannot delete group (owner only, 403)", r.status === 403, r);

    // ownership transfer
    r = await bob.req("POST", `/api/groups/${gid}/transfer`, { userId: bobM.userId });
    check("admin cannot transfer ownership (403)", r.status === 403, r);
    r = await alice.req("POST", `/api/groups/${gid}/transfer`, { userId: bobM.userId });
    check("owner transfers ownership to bob", r.status === 200 && r.data.ownerId === bobM.userId, r);
    r = await bob.req("GET", `/api/groups/${gid}?day=${today}`);
    const aliceAfter = r.data.members.find((m) => m.userId === aliceM.userId);
    const bobAfter = r.data.members.find((m) => m.userId === bobM.userId);
    check(
      "after transfer: bob owner, alice group admin (owner can remove an admin)",
      r.status === 200 &&
        r.data.group.myRole === "owner" &&
        bobAfter && bobAfter.role === "owner" && bobAfter.canKick === false &&
        aliceAfter && aliceAfter.role === "admin" && aliceAfter.canKick === true,
      r.data,
    );
    r = await alice.req("POST", `/api/groups/${gid}/role`, { userId: bobM.userId, role: "member" });
    check("former owner (now admin) cannot change roles (403)", r.status === 403, r);
    r = await alice.req("DELETE", `/api/groups/${gid}`);
    check("former owner (now admin) cannot delete group (403)", r.status === 403, r);
    r = await bob.req("POST", `/api/groups/${gid}/role`, { userId: aliceM.userId, role: "member" });
    check("new owner demotes alice to member", r.status === 200 && r.data.role === "member", r);
    r = await bob.req("POST", `/api/groups/${gid}/role`, { userId: aliceM.userId, role: "admin" });
    check("new owner promotes alice back to admin", r.status === 200 && r.data.role === "admin", r);
    r = await bob.req("GET", "/api/groups");
    const listed = (r.data.groups || []).find((g) => g.id === gid);
    check("group list exposes role per group", r.status === 200 && listed && listed.role === "owner", listed);
    r = await alice.req("GET", "/api/groups");
    const listedAlice = (r.data.groups || []).find((g) => g.id === gid);
    check("group list shows admin role for alice", listedAlice && listedAlice.role === "admin", listedAlice);
    r = await bob.req("DELETE", `/api/groups/${gid}`);
    check("owner deletes group", r.status === 200 && r.data.deleted === true, r);
    r = await bob.req("GET", `/api/groups/${gid}?day=${today}`);
    check("deleted group is gone (404)", r.status === 404, r);
  }

  // second group for charlie: nudge opt-out stays covered by RBAC group cleanup; nothing else needed.

  r = await anon.req("GET", "/api/config");
  const avCommon = (r.data.avatars || []).find((a) => a.rarity === "common");
  const avLegend = (r.data.avatars || []).find((a) => a.rarity === "legendary");

  console.log("== subject goals ==");
  r = await alice.req("POST", "/api/subjects", { name: "GoalSub", color: "#3B82F6", goalSeconds: 7200, goalPeriod: "week" });
  check("create subject with weekly goal", r.status === 201 && r.data.subject.goalSeconds === 7200 && r.data.subject.goalPeriod === "week", r);
  const goalSubId = r.data.subject.id;
  r = await alice.req("PATCH", `/api/subjects/${goalSubId}`, { goalSeconds: 3600, goalPeriod: "day" });
  check("update subject goal", r.status === 200 && r.data.subject.goalSeconds === 3600 && r.data.subject.goalPeriod === "day", r);
  r = await alice.req("PATCH", `/api/subjects/${goalSubId}`, { goalPeriod: "month" });
  check("invalid goal period rejected", r.status === 400, r);
  r = await alice.req("PATCH", `/api/subjects/${goalSubId}`, { goalSeconds: -5 });
  check("negative goal rejected", r.status === 400, r);
  r = await alice.req("GET", "/api/subjects");
  check("goals persisted in list", r.status === 200 && r.data.subjects.find((s) => s.id === goalSubId).goalSeconds === 3600, r.data.subjects);
  r = await alice.req("POST", "/api/subjects", { name: "ClearGoal", color: "#3B82F6", goalSeconds: 1800, goalPeriod: "day" });
  r = await alice.req("PATCH", `/api/subjects/${r.data.subject.id}`, { goalSeconds: 0 });
  check("goal can be cleared", r.status === 200 && r.data.subject.goalSeconds === 0, r);

  console.log("== trackers ==");
  r = await alice.req("GET", `/api/trackers?day=${today}`);
  check("empty tracker list", r.status === 200 && r.data.trackers.length === 0, r);
  r = await alice.req("POST", "/api/trackers", { name: "Revision rounds", icon: "🔁", color: "#3b82f6", goal: 2, step: 1, period: "day" });
  check("create tracker", r.status === 201 && r.data.tracker.id > 0 && r.data.tracker.goal === 2, r);
  const trackerId = r.data.tracker.id;
  r = await alice.req("POST", "/api/trackers", { name: "Questions", goal: 30, step: 5, period: "week" });
  check("create tracker with defaults", r.status === 201 && r.data.tracker.icon && r.data.tracker.period === "week", r);
  const tracker2Id = r.data.tracker.id;
  r = await alice.req("POST", "/api/trackers", { name: "", goal: 1 });
  check("tracker empty name rejected", r.status === 400, r);
  r = await alice.req("POST", "/api/trackers", { name: "BadGoal", goal: 0 });
  check("tracker zero goal rejected", r.status === 400, r);
  r = await alice.req("POST", "/api/trackers", { name: "BadPeriod", goal: 3, period: "month" });
  check("tracker bad period rejected", r.status === 400, r);
  r = await alice.req("POST", `/api/trackers/${trackerId}/increment`, { delta: 1, dayKey: today });
  check("increment tracker", r.status === 200 && r.data.applied === 1 && r.data.trackers.find((t) => t.id === trackerId).value === 1, r);
  r = await alice.req("POST", `/api/trackers/${trackerId}/increment`, { delta: 1, dayKey: today });
  check("tracker reaches goal", r.status === 200 && r.data.trackers.find((t) => t.id === trackerId).done === true, r);
  r = await alice.req("POST", `/api/trackers/${trackerId}/increment`, { delta: -5, dayKey: today });
  check("decrement clamps at zero", r.status === 200 && r.data.applied === -2 && r.data.trackers.find((t) => t.id === trackerId).value === 0, r);
  r = await alice.req("POST", `/api/trackers/${tracker2Id}/increment`, { delta: 5, dayKey: today });
  check("weekly tracker value", r.status === 200 && r.data.trackers.find((t) => t.id === tracker2Id).value === 5, r);
  r = await alice.req("POST", `/api/trackers/${trackerId}/increment`, { delta: 0, dayKey: today });
  check("zero delta rejected", r.status === 400, r);
  r = await alice.req("POST", `/api/trackers/${trackerId}/increment`, { delta: 1, dayKey: "nope" });
  check("bad day increment rejected", r.status === 400, r);
  r = await alice.req("PATCH", `/api/trackers/${trackerId}`, { name: "Revision done", goal: 3 });
  check("update tracker", r.status === 200 && r.data.tracker.name === "Revision done" && r.data.tracker.goal === 3, r);
  r = await bob.req("PATCH", `/api/trackers/${trackerId}`, { name: "Hijack" });
  check("cannot edit other's tracker", r.status === 404, r);
  r = await bob.req("POST", `/api/trackers/${trackerId}/increment`, { delta: 1, dayKey: today });
  check("cannot increment other's tracker", r.status === 404, r);
  r = await alice.req("GET", `/api/trackers?day=${today}`);
  check("list trackers ordered with values", r.status === 200 && r.data.trackers.length === 2 && r.data.trackers[0].id === trackerId, r.data.trackers);
  r = await alice.req("DELETE", `/api/trackers/${tracker2Id}`);
  check("delete tracker", r.status === 200 && r.data.ok === true, r);
  r = await bob.req("DELETE", `/api/trackers/${trackerId}`);
  check("cannot delete other's tracker", r.status === 404, r);
  r = await alice.req("GET", `/api/trackers?day=${today}`);
  check("tracker list after delete has 1", r.status === 200 && r.data.trackers.length === 1, r.data.trackers);

  console.log("== avatars & coins ==");
  r = await anon.req("GET", "/api/config");
  const rarities = r.data.rarities || [];
  const rarityPrice = (id) => {
    const row = rarities.find((x) => x.id === id);
    return row ? row.price : 0;
  };
  const commonPrice = rarityPrice("common");
  const legendPrice = rarityPrice("legendary");
  check(
    "rarity prices: common 50, rare 75, epic 100, legendary 500",
    commonPrice === 50 && rarityPrice("rare") === 75 && rarityPrice("epic") === 100 && legendPrice === 500,
    rarities,
  );
  // Top up alice (site admin) so she can afford the common avatar but not the legendary one.
  r = await alice.req("GET", "/api/me");
  const aliceId = r.data.user.id;
  const grantCoins = commonPrice + 10;
  r = await alice.req("PATCH", `/api/admin/users/${aliceId}`, { coins: grantCoins });
  check("admin tops up own coins", r.status === 200 && r.data.user.coins === grantCoins, r);
  r = await alice.req("GET", "/api/avatars");
  const aliceCoins = r.data.coins;
  check("avatars overview", r.status === 200 && r.data.coins === aliceCoins && Array.isArray(r.data.owned) && r.data.avatars.length > 0 && r.data.owned.length === 0, r.data);
  r = await alice.req("POST", "/api/avatars/unlock", { id: avLegend.id });
  check("unlock too expensive is 402 NOT_ENOUGH_COINS", r.status === 402 && r.data.code === "NOT_ENOUGH_COINS" && r.data.need === legendPrice - aliceCoins && r.data.coins === aliceCoins, r);
  r = await alice.req("POST", "/api/avatars/unlock", { id: "nope" });
  check("unknown avatar 404", r.status === 404, r);
  r = await alice.req("POST", "/api/avatars/equip", { id: avCommon.id });
  check("equip unowned avatar is 403", r.status === 403, r);
  r = await alice.req("POST", "/api/avatars/unlock", { id: avCommon.id });
  check(`unlock common avatar spends ${commonPrice} coins and equips`, r.status === 200 && r.data.ok === true && r.data.coins === aliceCoins - commonPrice && r.data.avatar === avCommon.id, r);
  r = await alice.req("POST", "/api/avatars/unlock", { id: avCommon.id });
  check("unlock owned avatar is 409", r.status === 409, r);
  r = await alice.req("POST", "/api/avatars/equip", { id: "" });
  check("unequip avatar", r.status === 200 && r.data.avatar === "", r);
  r = await alice.req("POST", "/api/avatars/equip", { id: avCommon.id });
  check("re-equip owned avatar", r.status === 200 && r.data.avatar === avCommon.id, r);
  r = await alice.req("GET", "/api/me");
  check("me reflects avatar and coins", r.data.user.avatar === avCommon.id && r.data.user.coins === aliceCoins - commonPrice, r.data.user);
  // avatar shows up in leaderboard and group members
  r = await alice.req("GET", `/api/leaderboard?day=${today}&category=all`);
  check("leaderboard rows include avatar", r.status === 200 && r.data.rows.length >= 1 && r.data.rows[0].avatar === avCommon.id, r.data.rows[0]);

  // earn a coin with an avatar-reason ad (no timer needs to be running)
  r = await alice.req("POST", "/api/ads/start", { reason: "avatar" });
  check("start avatar ad", r.status === 200 && r.data.provider === "sim" && r.data.reason === "avatar", r);
  const avAd = r.data;
  r = await alice.req("POST", "/api/ads/claim", { adSessionId: avAd.adSessionId });
  check("early avatar ad claim is 409", r.status === 409 && r.data.code === "AD_NOT_FINISHED", r);
  await new Promise((res) => setTimeout(res, avAd.watchMs + 300));
  r = await alice.req("POST", "/api/ads/claim", { adSessionId: avAd.adSessionId });
  check("avatar ad claim grants +1 coin, no stop", r.status === 200 && r.data.coins === aliceCoins - commonPrice + 1 && r.data.stopped === null, r);

  console.log("== admin RBAC & metrics ==");
  r = await anon.req("GET", "/api/admin/metrics");
  check("admin metrics requires auth (401)", r.status === 401, r);
  r = await bob.req("GET", "/api/admin/metrics");
  check("admin metrics forbidden for regular user (403 FORBIDDEN)", r.status === 403 && r.data.code === "FORBIDDEN", r);
  // Metric rows are flushed asynchronously (waitUntil / queue) — poll briefly until they land.
  for (let i = 0; i < 12; i++) {
    r = await alice.req("GET", "/api/admin/metrics?minutes=60");
    if (r.status === 200 && r.data.requests > 0 && r.data.byRoute.length > 0) break;
    await new Promise((res) => setTimeout(res, 250));
  }
  r = await alice.req("GET", "/api/admin/metrics?minutes=60");
  check(
    "admin metrics returns p50/p95/p99 per route + overall, and error rate",
    r.status === 200 &&
      r.data.requests > 0 &&
      typeof r.data.errorRate === "number" &&
      r.data.latencyMs &&
      typeof r.data.latencyMs.p50 === "number" &&
      typeof r.data.latencyMs.p95 === "number" &&
      typeof r.data.latencyMs.p99 === "number" &&
      Array.isArray(r.data.byRoute) &&
      r.data.byRoute.length > 0 &&
      r.data.byRoute.every((x) => x.latencyMs && typeof x.latencyMs.p95 === "number") &&
      Array.isArray(r.data.series),
    { status: r.status, requests: r.data && r.data.requests, latency: r.data && r.data.latencyMs, routes: r.data && r.data.byRoute && r.data.byRoute.length },
  );

  console.log("== misc ==");
  r = await alice.req("GET", "/api/nope");
  check("unknown api route 404", r.status === 404, r);
  r = await alice.req("POST", "/api/auth/logout", {});
  check("logout", r.status === 200, r);
  r = await alice.req("GET", "/api/me");
  check("me after logout is 401", r.status === 401, r);
  r = await alice.req("POST", "/api/auth/login", { username: `alice_${suffix}`, password: "secret123" });
  check("login again works", r.status === 200 && r.data.user.displayName === "Alice", r);
  r = await fetch(BASE + "/");
  const html = await r.text();
  check("root serves index.html", r.status === 200 && html.includes("Padho"), r.status);
  check("index.html ships boot splash + app shell", html.includes("boot-splash") && html.includes("/app.js"));
  r = await fetch(BASE + "/some/spa/route");
  const spa = await r.text();
  check("SPA fallback serves index.html", r.status === 200 && spa.includes("Padho"), r.status);
  r = await fetch(BASE + "/app.js");
  check("static app.js served", r.status === 200 && r.headers.get("content-type").includes("javascript"), r.status);

  console.log("== rate limiting (runs last — consumes auth buckets) ==");
  if (RUN_IP_BUCKET_TESTS) {
    // Per-username login guard: 20 attempts/min, the 21st is throttled.
    const limUser = `rl_${suffix}`;
    let last = null;
    let hit429 = null;
    for (let i = 1; i <= 21; i++) {
      last = await anon.req("POST", "/api/auth/login", { username: limUser, password: "nope-nope" });
      if (last.status === 429) {
        hit429 = { attempt: i, res: last };
        break;
      }
    }
    check("per-username login limit trips after 20 attempts", hit429 && hit429.attempt === 21, { attempt: hit429 && hit429.attempt, last });
    check(
      "rate-limited response has code, Retry-After and X-RateLimit headers",
      Boolean(hit429) &&
        hit429.res.data.code === "RATE_LIMITED" &&
        Number(hit429.res.headers["retry-after"]) >= 1 &&
        hit429.res.headers["x-ratelimit-limit"] === "20" &&
        hit429.res.headers["x-ratelimit-remaining"] === "0" &&
        Number(hit429.res.headers["x-ratelimit-reset"]) > 0 &&
        Number(hit429.res.data.retryAfter) >= 1,
      hit429 && { headers: hit429.res.headers, data: hit429.res.data },
    );
    // The correct password is also blocked while the bucket is exhausted.
    const blocked = await anon.req("POST", "/api/auth/login", { username: limUser, password: "whatever" });
    check("exhausted bucket keeps returning 429", blocked.status === 429, blocked);
  } else {
    console.log("  (skipped auth bucket tests: SKIP_IP_RATE_LIMIT=1)");
  }

  if (process.env.TEST_VERBOSE === "1") {
    const m = await alice.req("GET", "/api/admin/metrics?minutes=60");
    console.log("metrics sample:", JSON.stringify({ requests: m.data && m.data.requests, latency: m.data && m.data.latencyMs, errorRate: m.data && m.data.errorRate }));
  }

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("TEST RUNNER ERROR:", err);
  process.exit(2);
});
