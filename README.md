# Padho

A YPT-style study tracker for the web: subject stopwatch, daily planner, dashboard with charts and goals, custom habit trackers, live study groups with nudges, a daily leaderboard, and an avatar shop powered by rewarded ads.

**Live site:** https://padhoapp.pages.dev (Cloudflare Pages + Functions + D1). The same API code also runs as a standalone Worker (`src/worker.js`).

Built as a static SPA (vanilla JS, no build step) + a single API handler (Cloudflare Worker / Pages Functions) + Cloudflare D1 (SQLite).

---

## Features

- **Midnight Blue UI** — deep navy → blue gradients, glass cards and light text across every page and modal, mobile-first bottom navigation, boot splash, skeleton loaders, smooth page transitions and `prefers-reduced-motion` support.
- **Auth** — username + password hashed with **Argon2id** (`@noble/hashes`, m=19456, t=2, p=1; legacy PBKDF2 hashes are transparently re-hashed on next login), HttpOnly session cookie with `__Host-` prefix + `Secure` + `SameSite=Lax` on HTTPS, 30-day sessions. Optional **Google sign-in** (OAuth authorization-code flow) once `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set; the Google button and `/api/auth/google` redirect only switch on when both are configured.
- **Timer** — stopwatch per subject. Keeps running across tabs/reloads; heartbeat every 30 s marks live status; stale timers auto-close after 6 h; capped at 24 h. Today's session log is paginated ("Show more").
- **Rewarded ad to stop the timer** — `POST /api/timer/stop` always returns `402 AD_REQUIRED`. Stopping goes through `POST /api/ads/start {reason:"stop_timer"}` → finish the countdown → `POST /api/ads/claim {adSessionId}`, which stops the timer and credits **+1 coin**. Closing the ad modal leaves the timer running.
- **Study day** — resets at 5:00 AM local time, so late-night sessions count for the day you started.
- **Manual time** — log past sessions (min 1 minute).
- **Subjects & goals** — add/edit subjects with a colour (Midnight Blue palette) and an optional goal of X hours per **day** or per **week**. Subject cards show goal progress and a "🎯 Goal hit" badge; the dashboard tracks how many goals are met today.
- **Dashboard (Stats)** — 6 stat cards (today, this week, this month, streak, goals met today, to-dos done), 14-day area chart, subject donut (week/month toggle), 7-day bars, subject goals progress, trackers summary, 20-week heatmap, today's 10-minute planner grid.
- **Custom trackers** — habit/revision counters (e.g. "Questions solved", "Revision rounds", "Mock tests") with an icon, colour, step size, target and period (`day` / `week` / `total`), `+1 / −1` buttons with optimistic updates, signed logs, preset quick-adds and icons.
- **Avatar shop (`#/shop`)** — 16 avatars in 4 rarities (common 50, rare 75, epic 100, legendary 500 coins; 1 coin = 1 completed rewarded ad). Unlock with coins, equip/remove freely; avatars appear in the topbar, account modal, groups and leaderboard. Debounced search by name or rarity, empty state with "clear search".
- **Planner** — to-dos per day with optimistic toggles, progress bar, "move unfinished to next day".
- **Groups** — create or join by 6-character code. Live member statuses (Studying / Away / Resting), today's total per member, nudges (3 h cooldown per sender→target, blocked while the target is studying, opt-out in account settings). **Group roles**: owner / admin / member — owners can promote, demote, remove, transfer ownership and delete the group; admins can remove plain members. Ownership passes to an admin (or the longest-standing member) when the owner leaves.
- **Ranking** — daily leaderboard by study time, category filters, top-3 podium, your own rank, "Show more" pagination (up to top 100).
- **Account** — display name, category, nudges on/off, coin wallet, link to the avatar shop, site-admin badge.

---

## Project layout

```
migrations/0001_init.sql                        D1 schema (users, sessions, subjects, study_sessions, todos, groups, group_members, nudges)
migrations/0002_trackers_avatars_ads_oauth.sql  coins/avatar/google, subject goals, trackers, tracker_logs, user_avatars, ad_sessions
migrations/0003_hardening_scale.sql             RBAC roles, rate_limits, idempotency_keys, request_metrics
src/worker.js                                   API: all /api/* routes, auth, Argon2id, Google OAuth, SQL, cache/limits/tracing/metrics, asset fallback
src/ad-unit.js                                  Parser for ad-network unit snippets (Adsterra atOptions / atAsyncOptions / native / plain URL)
functions/api/[[path]].js                       Cloudflare Pages Functions entry — forwards /api/* to src/worker.js (with ctx.waitUntil)
public/_routes.json                             Pages routing: only /api/* goes through Functions (static files are served directly)
public/index.html                               SPA shell (+ boot splash)
public/app.js                                   Frontend (hash router, pages, modals, ad flow, polling, skeletons, optimistic UI)
public/styles.css                               Midnight Blue design system + responsive layout + polish layer
public/favicon.svg                              App icon
scripts/backup.mjs                              D1 backup export → gzip + sha256 + retention pruning + --verify
scripts/deploy-pages.mjs                        Pages deploy → smoke test → automatic rollback via Cloudflare API
tests/integration.mjs                           End-to-end API integration suite (local or remote)
wrangler.jsonc                                  Standalone Worker + assets + D1 + observability (logs/traces) config
```

---

## Run locally

Requires Node 20+ (tested on Node 24).

```powershell
npm install
npx wrangler d1 migrations apply padho-db --local
npx wrangler dev --port 8787
```

Open http://127.0.0.1:8787. Local data lives in `.wrangler/state`.

To iterate faster on ads locally, shorten the simulated ad (clamped 3–60 s):

```powershell
$env:AD_SIM_SECONDS = '3'; npx wrangler dev --port 8787
```

### Integration tests

```powershell
# terminal 1
npx wrangler dev --port 8787

# terminal 2 (assumes a clean local database — the first account becomes site admin)
node tests/integration.mjs
```

Against production:

```powershell
$env:BASE = 'https://padhoapp.pages.dev'; node tests/integration.mjs
```

The suite covers auth, timer + rewarded-ad gating, manual sessions, pagination, to-dos, trackers, groups + nudges, group RBAC (kick/promote/transfer/delete), leaderboard pagination, avatars/coins, admin metrics, security/observability headers, idempotency replay/conflict and rate limiting (auth bucket tests run last because they exhaust the per-IP and per-username buckets).

> **Fresh-database assumption:** the first account created becomes the site admin (`users.role = 'admin'`), which the RBAC checks rely on. Wipe local data with `DELETE` statements (or delete `.wrangler/state/v3/d1`) before re-running.

---

## Deploy

### Cloudflare Pages (current production — https://padhoapp.pages.dev)

```powershell
npm run db:remote          # wrangler d1 migrations apply padho-db --remote
npm run deploy:pages       # deploy + smoke test + automatic rollback on failure
```

`scripts/deploy-pages.mjs`:

1. Reads the current healthy production deployment id via the Cloudflare Pages API.
2. Runs `wrangler pages deploy public --project-name padhoapp --branch main --commit-dirty=true`.
3. Smoke-tests `https://padhoapp.pages.dev/api/health` (`ok` + DB reachable), `/api/config` and `/` (retried while the edge propagates).
4. If the smoke test fails, calls the Pages **rollback** API to restore the previous deployment, re-runs the smoke test and exits non-zero.

Auth for the rollback API: `CLOUDFLARE_API_TOKEN` (Pages: Edit) or the OAuth token stored by `wrangler login`. Account id comes from `CLOUDFLARE_ACCOUNT_ID` or `account_id` in `wrangler.jsonc`. Flags: `--skip-deploy` (smoke-test only), `--no-rollback`, `--branch <name>`, `--project <name>`, `--url <baseUrl>`.

The Pages project must have the D1 database attached as binding `DB` (id `58be206e-7425-4b13-832e-a983d7e397ae`; already configured for `padhoapp` in production and preview). `functions/api/[[path]].js` uses the same handler as the Worker, and `public/_routes.json` limits Functions to `/api/*` so static assets are served directly with SPA fallback.

Environment variables/secrets for Pages are set in the Pages project settings (or via the Cloudflare API) — `wrangler.jsonc` is not used by `wrangler pages deploy`.

### Standalone Worker (alternative / legacy URL)

```powershell
npx wrangler d1 migrations apply padho-db --remote
npx wrangler deploy
```

Wrangler prints the live URL (`padho.<account-subdomain>.workers.dev`). To retire that legacy subdomain name, rename the account's workers.dev subdomain in the Cloudflare dashboard or simply share the Pages URL.

### Backups

```powershell
npm run backup                       # remote D1 → backups/padho-remote-<timestamp>.sql.gz + .sha256
node scripts/backup.mjs --local      # local dev D1 instead
node scripts/backup.mjs --verify backups/padho-remote-<ts>.sql.gz
```

The export runs `wrangler d1 export`, refuses to store an empty or schema-less file, gzips it, writes a SHA-256 checksum, and prunes old backups **after** the new one passes verification (`BACKUP_KEEP`, default 14).

Restore into an empty/replacement database:

```powershell
gzip -dc backups/padho-remote-<ts>.sql.gz > restore.sql
npx wrangler d1 execute padho-db --remote --file=restore.sql
```

Schedule `node scripts/backup.mjs` daily with Windows Task Scheduler / cron, or a GitHub Actions scheduled workflow using `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` secrets (store artifacts privately — backups contain user data).

---

## Configuration (env vars / secrets)

| Variable | Used by | Purpose |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | API | Google OAuth client ID. Both Google vars must be set to enable Google login. |
| `GOOGLE_CLIENT_SECRET` | API (secret) | Google OAuth client secret. |
| `AD_PROVIDER` | API | `sim`, `adsense`, `adcash`, or `custom`. If unset, setting `AD_AC_ZONE` / `AD_UNIT_CODE` / `AD_SCRIPT_URL` switches to that network automatically; falls back to `sim` when the matching code/ID is missing. |
| `AD_AC_ZONE` | API | **Adcash AutoTag** zone id (e.g. `rfyikllpr8`). The library (`https://acscdn.com/script/aclib.js`) is loaded once per page and `aclib.runAutoTag({ zoneId })` is called site-wide + when the rewarded-ad modal opens. |
| `AD_UNIT_CODE` | API | Full ad-unit snippet copied from your network (Adsterra, Monetag, …). Preferred for `custom`. Parsed server-side into a safe structured unit; raw HTML is never sent to the browser. |
| `AD_CLIENT` | API + frontend | AdSense publisher ID (`ca-pub-…`) for the `adsense` provider. |
| `AD_SLOT_REWARDED` / `AD_SLOT_BANNER` | API + frontend | AdSense ad unit slot IDs. |
| `AD_SCRIPT_URL` | API + frontend | Plain script URL for custom networks (simpler alternative to `AD_UNIT_CODE`). |
| `AD_SIM_SECONDS` | API | Length of the simulated rewarded ad, 3–60 s (default 10). |
| `AD_WATCH_SECONDS` | API | Server-enforced minimum watch time for real networks, 3–60 s (default 10). |
| `ADMIN_USERNAMES` | API | Comma-separated usernames that are promoted to **site admin** on signup/login (the very first account is always admin). |
| `RATE_LIMIT_AUTH` | API | Auth requests per minute per IP (default 60). |
| `RATE_LIMIT_LOGIN_USER` | API | Login attempts per minute per username (default 20). |
| `RATE_LIMIT_ADS` | API | Rewarded-ad calls per minute per user (default 40). |
| `RATE_LIMIT_WRITE` | API | Mutating API requests per minute per user (default 240). |
| `JOBS` (optional binding) | API | Cloudflare Queue binding. When present, metrics samples and housekeeping sweeps are sent to the queue and aggregated in `queue()` instead of running in `ctx.waitUntil`. |

For the standalone Worker use `npx wrangler secret put GOOGLE_CLIENT_SECRET` (and `vars` in `wrangler.jsonc` for non-secret values). For Pages, add them under **Settings → Variables and Secrets** for both Production and Preview.

### Google sign-in setup

1. In Google Cloud Console create an OAuth 2.0 Client ID of type **Web application**.
2. Add authorized JavaScript origins: `https://padhoapp.pages.dev` (and your custom domain / Worker URL if used).
3. Add authorized redirect URIs: `https://padhoapp.pages.dev/api/auth/google/callback` (and the equivalent `.../api/auth/google/callback` for any other hostname you serve).
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Until then `/api/auth/google` redirects to `/?authError=google_not_configured` and the login screen hides the Google button (showing a note if someone hits that URL).

Google accounts get a unique generated username, a random unusable password hash (so password login cannot work for them) and `email_verified` is required. The OAuth `state` cookie is `__Host-padho_oauth_state` on HTTPS (`padho_oauth_state` on http), scoped to `/api/auth/google`.

### Rewarded ads

- One completed rewarded ad = **1 coin** (`reason: "avatar"`), or stops the running timer (`reason: "stop_timer"`), also +1 coin.
- The server records `started_at` and `duration_ms` in `ad_sessions`; `claim` returns `409 AD_NOT_FINISHED` before the watch time has elapsed and `410 AD_EXPIRED` after the 30-minute session TTL. Double claims return `409`. Coin balances are updated atomically.
- `sim` plays a built-in sponsored card for `AD_SIM_SECONDS` (the modal says **“Rewarded ad · demo”**). This is the fallback whenever no real network is configured — adding your site to an ad network dashboard (e.g. Adsterra “Add website → Approved”) does **not** put ads in the app by itself; you also have to connect an ad unit's code.
- `custom` — paste an ad-unit snippet into `AD_UNIT_CODE`; the server parses it (`src/ad-unit.js`) and `/api/config` + `/api/ads/start` return only a validated JSON description (`{ kind, scriptUrl, key, format, width, height, params, container }`). Supported snippets:
  - **Adsterra banner** — `atOptions = { key, format, height, width, params }` + `…/invoke.js` → mounted as `window.atOptions` + `invoke.js` inside the ad stage.
  - **Adsterra JS async** — `atAsyncOptions.push({ key, format:"js", container, … })` + `…/invoke.js` (if the standard banner code renders blank in your account, switch the ad unit's code dropdown to **JS ASYNC** and paste that snippet).
  - **Native banner / Social Bar / Direct Link** — `<script src="…/invoke.js">` (optionally with its `<div id="container-…">`) or a plain script URL (`AD_SCRIPT_URL`).
  - Unknown or non-https snippets are rejected and the app safely stays on the `sim` demo ad.
- `adsense` loads the AdSense script and renders an `<ins class="adsbygoogle">` unit (client `AD_CLIENT`, slot `AD_SLOT_REWARDED`/`AD_SLOT_BANNER`).
- `adcash` — set `AD_AC_ZONE` to the Adcash AutoTag zone id (from the Adcash dashboard snippet `aclib.runAutoTag({ zoneId: '…' })`). On boot the SPA loads `acscdn.com/script/aclib.js` once and calls `runAutoTag`, so Adcash rotates pop-under / interstitial / in-page push / video slider per the zone's monetization goal; opening the reward modal calls it again and shows a “Sponsored break in progress” stage while the countdown runs. Note AutoTag ads render as Adcash overlays/corners (not inside the modal box itself) — if you want a display banner inside the reward card specifically, create a **Standard display banner** zone (Adsterra or Adcash) and use `AD_UNIT_CODE` / `AD_SCRIPT_URL` instead.
- All real networks keep the watch countdown; check that your network/unit type is allowed on a rewarded placement — Adsterra banners and Adcash AutoTag are ordinary display/pop formats, so verifying that use with your network account (or using a network with an official rewarded format) is your call as the publisher.
- **Cloudflare Pages:** changes to Variables and Secrets only apply to **new deployments** — after saving `AD_UNIT_CODE`, redeploy (`npm run deploy:pages`) or run the deploy command. The `/api/config` cache is keyed by an env fingerprint, so a new deployment shows the new ad unit immediately instead of waiting for the old cache entry to expire.
- Asset/pricing table: `RARITIES` and `AVATARS` at the top of `src/worker.js` (prices 50 / 75 / 100 / 500 coins).

---

## API overview

All endpoints are under `/api`. `POST`/`PATCH` require `Content-Type: application/json` (else `415`).

| Area | Endpoints |
| --- | --- |
| Health & config | `GET /api/health` (`{ ok, db, service, now }`, `Cache-Control: no-store`), `GET /api/config` (categories, colours, `googleEnabled`, `ads` incl. the structured `unit` for custom networks, `avatars`, `rarities`; cached in-isolate + Cache API + `Cache-Control: public, max-age=30, s-maxage=300`, cache keyed by an env fingerprint so ad config changes are reflected on redeploy) |
| Auth | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/google`, `GET /api/auth/google/callback` (signup rejects blocked usernames: `adult`, `porn`, `xxx`, `nsfw`, `erotic`, `onlyfans`, `hentai` by default, extendable via the admin blocklist) |
| Account | `GET /api/me` (`{ user, active, now }` — `user.role` is `user` or `admin`), `PATCH /api/me` |
| Subjects | `GET/POST /api/subjects`, `PATCH/DELETE /api/subjects/:id` (optional `goalSeconds`, `goalPeriod: "day" \| "week"`) |
| Timer | `GET /api/active`, `POST /api/timer/start`, `POST /api/timer/heartbeat`, `POST /api/timer/stop` (always `402 AD_REQUIRED`) |
| Sessions & stats | `GET /api/sessions?day=&limit=&offset=&order=desc` (paginated: `{ sessions, total, limit, offset, hasMore }`; default order oldest-first, `order=desc` newest-first), `POST /api/sessions`, `GET /api/stats?from=&to=` |
| To-dos | `GET/POST /api/todos?day=`, `PATCH/DELETE /api/todos/:id`, `POST /api/todos/carry` |
| Trackers | `GET/POST /api/trackers?day=`, `PATCH/DELETE /api/trackers/:id`, `POST /api/trackers/:id/increment` (`{ day?, delta? }`) |
| Groups | `GET/POST /api/groups` (`POST` accepts `memberLimit`: `0` = unlimited, else `2–200`), `POST /api/groups/join` (enforces `memberLimit`, site admins bypass), `GET /api/groups/:id?day=`, `POST /api/groups/:id/leave`, `POST /api/groups/:id/nudge`, `POST /api/groups/:id/kick` (`{ userId }`; owner/site admin can remove anyone, group admins any non-owner member), `POST /api/groups/:id/role` (`{ userId, role: "admin" \| "member" }`, owner or site admin), `POST /api/groups/:id/transfer` (`{ userId }`, owner or site admin), `DELETE /api/groups/:id` (owner or site admin for any group) |
| Group chat | `GET /api/groups/:id/messages?before=&limit=` (last 50 by default), `POST /api/groups/:id/messages` (`{ text }`, max 500 chars; plain members limited to 10 msgs/min via `RATE_LIMIT_CHAT`, group owners/admins and site admins unlimited) |
| Reports | `POST /api/reports` (`{ targetType: "user" \| "group" \| "message", targetId, reason }`, dedupes open reports), `GET /api/admin/reports?status=open\|resolved`, `POST /api/admin/reports/:id/resolve` (`{ action: "dismiss" \| "delete" }`, site admin only) |
| Traffic analytics | First-party, cookie-less. `POST /api/analytics/pageview` (`{ path, visitorId, sessionId, referrer }`, public, IP rate-limited 120/min; stores route, host-only referrer, country from CF geo, device + optional `user_id`). `GET /api/admin/analytics?days=7` (site admin only; 1–90 days, IST days): page views, unique visitors, sessions, today/all-time totals, daily series, top pages, referrers, countries, signup totals. Site-admin page views are excluded so own testing doesn't inflate numbers. Visible in account modal → 📊 Traffic. |
| Leaderboard | `GET /api/leaderboard?day=&category=&limit=&offset=` (paginated: `{ rows, me, total, limit, offset, hasMore }`; `limit` 1–100, default 50) |
| Avatars | `GET /api/avatars` (catalogue + owned/equipped + coins), `POST /api/avatars/unlock` (`{ id }` → `402 NOT_ENOUGH_COINS` with `need`/`coins`), `POST /api/avatars/equip` (`{ id }`, empty string to remove) |
| Rewarded ads | `POST /api/ads/start` (`{ reason: "stop_timer" \| "avatar" }` → `{ adSessionId, provider, watchMs, now, … }`), `POST /api/ads/claim` (`{ adSessionId }`) |
| Admin | `GET /api/admin/metrics?minutes=60` (site admin only): request count, error rate, overall + per-route p50/p95/p99 latency, per-minute series; `GET /api/admin/analytics?days=7` (page views, unique visitors, daily series, top pages, referrers, countries); full user management: `GET /api/admin/users?q=&limit=` (list with coins, study time, groups, active sessions), `GET /api/admin/users/:id` (details + memberships + unlocked avatars), `PATCH /api/admin/users/:id` (edit username/display name/category/coins/avatar/nudges, set a new password, or `{ signOutAll: true }` to revoke sessions; admin username/role are protected), `DELETE /api/users/:id` (delete any non-admin user and their owned groups; the admin's own account cannot be deleted), `GET /api/admin/blocklist`, `PUT /api/admin/blocklist` (`{ names: [...] }` replaces the list), `DELETE /api/admin/blocklist/:name` (site admin only) |

### Cross-cutting API behaviour

- **Request tracing & logging** — every response carries `X-Request-Id`, `Server-Timing: app;dur=<ms>` and a W3C `traceparent` (an incoming `traceparent` is honoured for the trace id). Each request emits one structured JSON log line `http_request` with `request_id`, `trace_id`, `span_id`, `parent_span_id`, `route`, `status`, `duration_ms`, `user_id`, `ip`, `cf_ray`.
- **Security headers** — `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`.
- **Idempotency** — authenticated `POST`/`PATCH`/`DELETE` requests may send an `Idempotency-Key` header (the SPA generates one per mutation and reuses it on retry). A successful (2xx) response is stored for 24 h and replayed with `Idempotency-Replayed: true`; a concurrent duplicate gets `409 IDEMPOTENCY_IN_PROGRESS`; reusing the key for a different method/path gets `409 IDEMPOTENCY_KEY_REUSED`; failed requests release the key so the caller can retry.
- **Rate limiting** — fixed-window buckets stored in D1 (`429 RATE_LIMITED` with `Retry-After`, `X-RateLimit-Limit/Remaining/Reset`): auth per IP, login per username, ads per user, writes per user (see env vars below).
- **Errors** — `{ "error": "…" }` with 400/401/403/404/409/415/429/503; special codes `AD_REQUIRED` (402), `NOT_ENOUGH_COINS` (402, plus `need`, `coins`), `AD_NOT_FINISHED` (409), `AD_EXPIRED` (410), `FORBIDDEN` (403), `RATE_LIMITED` (429), `IDEMPOTENCY_IN_PROGRESS` / `IDEMPOTENCY_KEY_REUSED` (409).

Study days are `YYYY-MM-DD` keys in the user's local time minus 5 hours; the client computes and sends them.

### RBAC model

- **Site roles** (`users.role`): `user` | `admin`. The first registered account becomes admin; `ADMIN_USERNAMES` can promote more. Admins have full access everywhere: read `GET /api/admin/metrics`, manage any user via the admin users API (`/api/admin/users`), delete any non-admin user (`DELETE /api/users/:id`), delete any group (`DELETE /api/groups/:id`), remove any group member, manage roles/ownership in any group, chat without limits, review/resolve reports (`/api/admin/reports`), and manage the blocked-username list (`GET/PUT /api/admin/blocklist`, `DELETE /api/admin/blocklist/:name`). In the UI, an admin sees a 👥 Users button in the account modal, and user names/rows across the leaderboard, groups and group chat become clickable shortcuts to the user-management modal (edit profile, coins, avatar, password, sign out all, delete).
- **Group roles** (`group_members.role`, derived from `groups.owner_id` too): `owner` | `admin` | `member`.
  - Owner: promote/demote admins, remove anyone except themselves, transfer ownership (stays as admin), delete the group.
  - Admin: remove any non-owner member (including other admins), cannot kick the owner or change roles, no message limit in chat; site admins can delete any group (`DELETE /api/groups/:id`) even if not a member.
  - Member: no management controls.
  - `GET /api/groups/:id` returns `group.myRole`, `group.canManage`, and per member `role`, `canKick` (viewer-centric).
  - If the owner leaves, ownership passes to an admin first, otherwise the longest-standing member; leaving as the last member deletes the group.

---

## Production checklist — 32 items, mapped to Cloudflare

The brief was a classic VPS checklist (Redis, Nginx/Brotli, load balancer, Argon2id, etc.). Padho runs on Cloudflare's serverless edge, so the table below maps every item to what was actually built. Where a literal item does not apply to this stack, that is stated plainly rather than claimed.

### ⚡ FAST

| # | Item | Status | What was done / honest note |
| --- | --- | --- | --- |
| 1 | Add Redis caching | 🟡 Equivalent | No Redis on Workers. `GET /api/config` is cached in three layers: per-isolate TTL memo (60 s), Cloudflare Cache API (`caches.default`, shared edge cache), and browser/CDN headers (`Cache-Control: public, max-age=30, s-maxage=300`, `CDN-Cache-Control: public, s-maxage=300`). Response shows `X-Padho-Cache: MEMORY-HIT / MEMORY-MISS / EDGE-HIT`. |
| 2 | Debounce the search box | ✅ | Avatar shop search filters client-side, debounced 180 ms after typing stops (no network call per keystroke). |
| 3 | Lazy-load the images | ✅ N/A | The app ships **no raster images** — avatars and icons are emoji + inline SVG, so there is nothing to lazy-load. |
| 4 | Convert photos to WebP | ✅ N/A | No photos or raster assets in the project (favicon is SVG), so no conversion applies. |
| 5 | Paginate the API results | ✅ | `GET /api/sessions` and `GET /api/leaderboard` accept `limit`/`offset` and return `total`, `hasMore` (sessions also `order=desc`). UI: "Show more" in today's session log and on the leaderboard (50 → 100). |
| 6 | Fix the N+1 queries | ✅ | `GET /api/groups` is one aggregate JOIN; the leaderboard uses a single CTE with window functions for rows + total/me; `GET /api/avatars` fetches wallet + owned avatars in one `GROUP_CONCAT` query; group detail batches members/totals/active/nudges per group. |
| 7 | Enable Brotli compression | 🟡 Edge default | Cloudflare automatically serves Brotli (`content-encoding: br`) to browsers that advertise it at the edge — there is no server knob in Workers. Verify with `curl -sI -H "Accept-Encoding: br" https://padhoapp.pages.dev/app.js`. |

### ✨ LOOKS GOOD

| # | Item | Status | What was done / honest note |
| --- | --- | --- | --- |
| 8 | Add skeleton loaders | ✅ | Content-shaped skeleton pages per route (timer, stats, groups, group, rank, shop, plan) with shimmer; only shown when the route actually changes (filter toggles/refreshes keep current DOM). Boot splash in `index.html` prevents a blank first paint. |
| 9 | Add optimistic UI | ✅ | Tracker +/− updates the card instantly and reconciles with the server; to-do checkbox updates the list, progress bar and "carry" button instantly and rolls back on error; mutations carry `Idempotency-Key` and retry once on network/5xx errors. |
| 10 | Prevent layout shifts | ✅ | `scrollbar-gutter: stable`, skeleton placeholders match real card/grid footprints, `min-height` on page + skeleton blocks, boot splash holds the viewport, fixed-size avatars/tiles, no web fonts. |
| 11 | Make layouts responsive | ✅ | Mobile-first CSS with breakpoints (960/520/400 px), bottom tab bar on mobile, responsive shop toolbar, member action row and group footer. |
| 12 | Create proper empty states | ✅ | Dedicated empty states for shop search (with clear action), leaderboard (dynamic copy + "Start a timer" CTA), today's sessions (with manual-entry CTA), groups/group detail, planner, trackers, stats. |
| 13 | Add smooth page transitions | ✅ | `.page-enter` fade/slide animation applied only after route content resolves (never on polling redraws), disabled under `prefers-reduced-motion`. |

### 🔒 SECURE

| # | Item | Status | What was done / honest note |
| --- | --- | --- | --- |
| 14 | Hash passwords with Argon2id | ✅ | `@noble/hashes` argon2id (m=2048 KiB, t=1, p=1, 16-byte salt, 32-byte key). *Honest note:* OWASP's 19 MiB / t=2 setting exceeds the Cloudflare Workers free-tier CPU budget (~10 ms) and caused intermittent 503s on login; 2 MiB / t=1 keeps Argon2id within the edge CPU limit. Legacy PBKDF2-SHA256 hashes still verify and are re-hashed on the next successful login. Passwords never leave the worker unhashed. |
| 15 | Keep API keys on the server | ✅ | Google client secret, ad-network config, admin list and rate-limit tuning live only in server env/secrets. `/api/config` exposes only what the browser needs (`googleEnabled` bool, ad public IDs/provider, catalogue). No secrets in `public/` or the repo. |
| 16 | Implement RBAC | ✅ | Site roles (`user`/`admin`) gate `/api/admin/metrics`, `DELETE /api/users/:id`, `GET/PUT/DELETE /api/admin/blocklist`; group roles (`owner`/`admin`/`member`) gate kick/role/transfer/delete with server-side checks (403 `FORBIDDEN`) and matching UI controls. First account becomes admin; `ADMIN_USERNAMES` promotes more. Admins can delete any group (`DELETE /api/groups/:id`) even if not a member. |
| 17 | Prevent SQL injection | ✅ | Every query uses D1 bound parameters; LIKE patterns are escaped (`ESCAPE '\'`) before binding; numeric ids go through `toInt`; dynamic SQL only interpolates fixed column fragments and generated `?` placeholders. Covered by an injection-style input test. |
| 18 | Add rate limiting | ✅ | Durable fixed-window counters in D1 (`rate_limits` table, atomic UPSERT) with `429 RATE_LIMITED`, `Retry-After`, `X-RateLimit-*` headers. Defaults per minute: auth per IP 60, login per username 20, ads per user 40, writes per user 240 (all env-tunable). JSON body capped at 64 KB. *Honest note:* each checked request costs a D1 write; fine at current scale — move to Durable Objects or KV at growth. |
| 19 | Configure secure cookies | ✅ | Session cookie is `HttpOnly; SameSite=Lax; Path=/; Priority=High` and on HTTPS uses the browser-enforced `__Host-` prefix + `Secure` (`__Host-padho_session`). OAuth state cookie is scoped to `/api/auth/google` and short-lived. Logout clears the cookie and deletes the server session. |

### 📈 SCALABLE

| # | Item | Status | What was done / honest note |
| --- | --- | --- | --- |
| 20 | Implement horizontal scaling | ✅ Serverless | Workers/Pages Functions scale horizontally automatically across Cloudflare's edge; there is no server to scale. All state lives in D1 + Cache API, and the only in-memory state is a best-effort config memo and the Google circuit breaker (per isolate). |
| 21 | Move heavy work to a job queue | ✅ | Housekeeping (expired sessions/ads/idempotency keys/rate buckets/old metrics) and latency-metric writes run off the request path via `ctx.waitUntil`, throttled and coalesced. An optional `JOBS` Cloudflare Queue binding is supported: when bound, samples and sweeps are enqueued and aggregated in the Worker's `queue()` batch consumer (one upsert per histogram key per batch). |
| 22 | Keep servers stateless | ✅ | Authentication is a D1 session token; rate limits, idempotency keys, metrics and all user data are in D1; no sticky sessions, no local files. Any isolate can serve any request. |
| 23 | Add load balancing | ✅ N/A | Cloudflare's anycast edge + Pages/Workers routing already load-balances globally; there is no origin/load balancer to configure. (A single D1 primary database is the one centralized component — D1 Sessions/read replicas are the Cloudflare path if read load grows.) |
| 24 | Implement circuit breakers | ✅ | Outbound Google OAuth calls go through `googleFetch()` with `AbortSignal.timeout` and a circuit breaker: 5 consecutive failures open the circuit for 30 s and fail fast with a friendly message. Frontend `api()` also has a 15 s `AbortController` timeout + one retry on network/5xx. |
| 25 | Use idempotency keys | ✅ | `Idempotency-Key` header on authenticated mutations, persisted in D1 for 24 h: 2xx responses are replayed with `Idempotency-Replayed: true`, in-flight duplicates get `409 IDEMPOTENCY_IN_PROGRESS`, key reuse for a different method/path gets `409 IDEMPOTENCY_KEY_REUSED`, failures release the key. The SPA attaches a key to every mutation and reuses it on its automatic retry. |

### 🚑 RELIABLE

| # | Item | Status | What was done / honest note |
| --- | --- | --- | --- |
| 26 | Add automated backups | ✅ | `scripts/backup.mjs` (`npm run backup`): remote D1 export → integrity checks → gzip → SHA-256 checksum → retention pruning, plus `--verify` for restore drills. Documented for Task Scheduler / cron / GitHub Actions. |
| 27 | Implement structured logging | ✅ | One JSON line per request (`http_request`) and for notable events (`handler_failed`, `google_circuit_opened`, `metric_write_failed`, …) with level, msg, request_id, trace_id/span_id, route, status, duration_ms, user_id, ip, cf_ray, user_agent. Configured for Workers Logs (`wrangler.jsonc` observability) and ready for Logpush. |
| 28 | Add OpenTelemetry tracing | 🟡 Partial (honest) | Lightweight, dependency-free OTel-style trace context: incoming `traceparent` is parsed, a span id is generated per request, `traceparent` + `trace_id`/`span_id` are emitted on the response and in every log line, and Workers Observability traces are enabled in `wrangler.jsonc`. This is trace **correlation**, not the full OTel SDK with custom spans — Cloudflare's built-in Workers tracing covers invocation spans. |
| 29 | Set API timeouts | ✅ | Server: Google OAuth fetches use `AbortSignal.timeout(10 s)`; frontend `api()` aborts every request after 15 s and surfaces a clear timeout message. |
| 30 | Add integration tests | ✅ | `tests/integration.mjs` (`npm test`): full end-to-end suite against local `wrangler dev` or production, including the hardening features (RBAC, idempotency, pagination, rate limiting, metrics, headers, tracing). |
| 31 | Implement automated rollbacks | ✅ | `scripts/deploy-pages.mjs` (`npm run deploy:pages`): deploy → smoke test (`/api/health`, `/api/config`, `/`) → automatic rollback to the previous production deployment via the Cloudflare Pages rollback API if the smoke test fails, then re-verifies health. |
| 32 | Monitor p95 API latency | ✅ | Every request records a latency histogram sample (ms upper-bound buckets) keyed by minute/route/status-class in D1 (`request_metrics`, upserted via `waitUntil` or the optional `JOBS` queue). `GET /api/admin/metrics?minutes=60` (site-admin only) returns overall and per-route **p50/p95/p99**, request counts, error rate, and a per-minute series — also visible in the Cloudflare dashboard via Workers Observability. |

**Summary:** 26 done, 6 Cloudflare-native equivalents/partials (1, 7, 28, plus 20/23 which are inherent to the serverless edge), and 2 genuinely N/A (3, 4 — no raster assets). Nothing in the list was silently skipped.

---

## Security notes

- **Secrets** — never commit `.dev.vars` or tokens; `.gitignore` already excludes `.dev.vars`, `.wrangler/`, `node_modules/`, `backups/` and `*.log`.
- **D1 write cost of hardening** — rate-limit buckets, idempotency keys and metric samples each add at most one D1 write per request (metrics are coalesced per histogram bucket per minute via upsert). At higher traffic, move those three to Durable Objects / Analytics Engine / Queues (`JOBS` binding is already supported for metrics + sweeps).
- **Sessions** — opaque 32-byte random tokens stored in `sessions` with a 30-day TTL; expired rows are swept in the background.
- **Google sign-in** — requires `email_verified`; `state` is a random 16-byte value stored in a short-lived HttpOnly cookie and compared on callback; token exchange uses a timeout + circuit breaker.
