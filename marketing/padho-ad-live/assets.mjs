// Renders title cards, caption strips, square/vertical panels + mask/frame overlays
// for the Padho "live app" video ad using headless Chrome screenshots.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const TMP = path.join(HERE, "build");
fs.mkdirSync(TMP, { recursive: true });

const CAPTIONS = [
  { key: "timer-home", kicker: "FOCUS TIMER", head: "Every minute you study, tracked automatically.", sub: "Runs while you study. Survives reloads." },
  { key: "stats", kicker: "PROGRESS & STATS", head: "See your growth at a glance.", sub: "Daily charts, subject split and a 5-week heatmap." },
  { key: "todos", kicker: "PLANNER & TO-DOS", head: "Plan your day. Tick it off.", sub: "Set subject goals and daily targets." },
  { key: "ranking", kicker: "DAILY LEADERBOARD", head: "Compete with students across India.", sub: "Climb the daily board and hold your rank." },
  { key: "groups", kicker: "STUDY GROUPS", head: "Study together. Stay consistent.", sub: "Create or join groups with your squad." },
  { key: "chat", kicker: "GROUP CHAT", head: "Your study squad, in one place.", sub: "Chat, nudge and keep each other honest." },
  { key: "live-timer", kicker: "LIVE STUDY TIMER", head: "Start the timer. Watch your hours grow.", sub: "One tap. Every second counts." },
];

const CSS = `
:root{
  --bg:#050a1c; --surface:#0c1736; --surface-2:#122048; --ink:#eef4ff; --ink-2:#a7b7de; --ink-3:#6d7fae;
  --line:rgba(120,155,255,.18); --line-2:rgba(130,165,255,.32);
  --accent:#3b82f6; --accent-600:#60a5fa; --indigo:#6366f1; --cyan:#22d3ee; --green:#34d399; --amber:#fbbf24;
  --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,Consolas,"Cascadia Mono",monospace;
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;background:var(--bg);font-family:var(--font);color:var(--ink);-webkit-font-smoothing:antialiased}
.poster{position:relative;overflow:hidden;
  background:
    radial-gradient(820px 620px at 92% -8%, rgba(37,99,235,.42) 0%, rgba(37,99,235,0) 62%),
    radial-gradient(700px 560px at -6% 18%, rgba(99,102,241,.3) 0%, rgba(99,102,241,0) 60%),
    radial-gradient(760px 520px at 52% 112%, rgba(14,165,233,.18) 0%, rgba(14,165,233,0) 62%),
    linear-gradient(160deg,#050a1c 0%,#081128 46%,#050b1f 100%);
}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(96,165,250,.055) 1px,transparent 1px),linear-gradient(90deg,rgba(96,165,250,.055) 1px,transparent 1px);background-size:54px 54px;-webkit-mask-image:radial-gradient(ellipse at 60% 42%, #000 20%, transparent 78%);mask-image:radial-gradient(ellipse at 60% 42%, #000 20%, transparent 78%)}
.orb{position:absolute;border-radius:50%;pointer-events:none}
.orb.a{width:760px;height:760px;right:-220px;top:-260px;background:radial-gradient(circle, rgba(59,130,246,.34), rgba(59,130,246,0) 68%)}
.orb.b{width:680px;height:680px;left:-280px;bottom:-240px;background:radial-gradient(circle, rgba(99,102,241,.28), rgba(99,102,241,0) 68%)}
.orb.c{width:560px;height:560px;left:38%;bottom:-320px;background:radial-gradient(circle, rgba(34,211,238,.16), rgba(34,211,238,0) 68%)}
.brand{display:inline-flex;align-items:center;gap:14px}
.brand-mark{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;font-size:27px;background:linear-gradient(135deg,#3b82f6,#6366f1 65%,#22d3ee);box-shadow:0 12px 28px rgba(37,99,235,.45), inset 0 1px 0 rgba(255,255,255,.35)}
.brand-name{font-size:30px;font-weight:800;letter-spacing:-.03em;line-height:1}
.brand-name span{color:var(--accent-600)}
.pill{display:inline-flex;align-items:center;gap:9px;font-size:15px;font-weight:800;letter-spacing:.13em;text-transform:uppercase;color:#bcd3ff;background:rgba(59,130,246,.14);border:1px solid rgba(96,165,250,.34);padding:10px 16px;border-radius:999px;white-space:nowrap}
.pill i{width:8px;height:8px;border-radius:50%;background:var(--green);box-shadow:0 0 12px var(--green)}
.pill code{font-family:var(--mono);letter-spacing:0;text-transform:none;font-size:15px;color:#cfe0ff}

/* ---------- 16:9 strips ---------- */
.strip{width:1920px;height:110px;background:linear-gradient(180deg,#070d24 0%,#050a1c 100%);display:flex;align-items:center;justify-content:space-between;padding:0 46px;position:relative;font-family:var(--font);color:var(--ink)}
.strip.top{border-bottom:1px solid rgba(96,165,250,.26)}
.strip.top .brand-mark{width:46px;height:46px;border-radius:13px;font-size:23px}
.strip.top .brand-name{font-size:27px}
.strip.top .brand{gap:12px}
.strip.top .right{display:flex;align-items:center;gap:12px;font-size:19px;font-weight:600;color:var(--ink-2);letter-spacing:-.01em}
.strip.top .right b{font-family:var(--mono);font-weight:600;color:#9cc2ff;font-size:19px}
.strip.top .right .dot{width:8px;height:8px;border-radius:50%;background:var(--green);box-shadow:0 0 10px var(--green)}
.strip.top .right .sep{width:5px;height:5px;border-radius:50%;background:#3f5180}
.strip.cap{border-top:1px solid rgba(96,165,250,.24)}
.strip.cap .left{display:flex;flex-direction:column;justify-content:center;gap:4px}
.strip.cap .kick{font-size:15px;font-weight:800;letter-spacing:.18em;color:var(--accent-600);text-transform:uppercase;line-height:1}
.strip.cap .head{font-size:33px;font-weight:800;letter-spacing:-.025em;line-height:1.05;color:#f2f7ff}
.strip.cap .right{display:flex;align-items:center;gap:16px}
.strip.cap .idx{font-size:26px;font-weight:800;color:var(--accent-600);font-variant-numeric:tabular-nums}
.strip.cap .idx span{color:#3f5180}
.strip.cap .arrow{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;background:rgba(59,130,246,.16);border:1px solid rgba(96,165,250,.34);color:#bcd3ff;font-size:20px;font-weight:800}

/* ---------- full cards (all formats) ---------- */
.card{width:100%;height:100%}
.card .content{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 70px;z-index:2}
.card .top{position:absolute;top:40px;left:46px;right:46px;display:flex;align-items:center;justify-content:space-between;z-index:3}
.card .eyebrow{font-size:22px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;color:var(--accent-600);margin-bottom:10px}
.card h1{font-weight:900;letter-spacing:-.055em;line-height:.9;background:linear-gradient(180deg,#ffffff 6%,#bcd6ff 58%,#6ea8ff 100%);-webkit-background-clip:text;background-clip:text;color:transparent;margin-left:-6px}
.card h1 .dot{-webkit-text-fill-color:#60a5fa;color:#60a5fa}
.card .tagline{font-weight:650;letter-spacing:-.02em;color:#dbe8ff}
.card .tagline span{color:#8ab6ff}
.card .chips{display:flex;gap:14px;flex-wrap:wrap;justify-content:center}
.card .chip{display:inline-flex;align-items:center;gap:11px;border-radius:16px;background:linear-gradient(180deg, rgba(18,32,72,.86), rgba(12,23,54,.86));border:1px solid var(--line);box-shadow:inset 0 1px 0 rgba(255,255,255,.05), 0 10px 24px rgba(1,4,16,.35);font-weight:700;color:#eaf1ff;white-space:nowrap}
.card .chip b{display:grid;place-items:center;border-radius:11px;background:rgba(59,130,246,.16);border:1px solid rgba(96,165,250,.26);font-weight:400}
.card .foot{position:absolute;left:0;right:0;bottom:34px;text-align:center;font-family:var(--mono);color:#9cc2ff;z-index:3;letter-spacing:.01em}
.card .foot span{color:#3f5180;margin:0 8px;font-family:var(--font)}
.card .cta{display:inline-flex;align-items:center;gap:16px;border-radius:22px;font-weight:800;letter-spacing:-.01em;color:#fff;background:linear-gradient(135deg,#3b82f6,#4f46e5);box-shadow:0 24px 54px rgba(37,99,235,.5), inset 0 1px 0 rgba(255,255,255,.32);white-space:nowrap}
.card .cta .arrow{display:grid;place-items:center;border-radius:50%;background:rgba(255,255,255,.18)}
.card .url{font-family:var(--mono);color:#9cc2ff;letter-spacing:.01em}
.card .note{color:var(--ink-3);font-weight:600;letter-spacing:.02em}

/* landscape card sizes (1920x1080) */
.card.ls .brand-mark{width:50px;height:50px;border-radius:15px;font-size:25px}
.card.ls .brand-name{font-size:29px}
.card.ls .eyebrow{font-size:22px;margin-bottom:6px}
.card.ls h1{font-size:330px}
.card.ls .tagline{font-size:50px;margin-top:8px}
.card.ls .chips{margin-top:44px;gap:16px}
.card.ls .chip{font-size:25px;padding:16px 24px;border-radius:18px}
.card.ls .chip b{width:44px;height:44px;font-size:23px}
.card.ls .foot{font-size:24px;bottom:38px}
.card.ls.end h1{font-size:250px}
.card.ls.end .tagline{font-size:46px;margin-top:6px}
.card.ls .cta{font-size:46px;padding:30px 54px;margin-top:48px;border-radius:26px}
.card.ls .cta .arrow{width:58px;height:58px;font-size:28px}
.card.ls .url{font-size:36px;margin-top:34px}
.card.ls .note{font-size:24px;margin-top:16px}

/* square card sizes (1080x1080) */
.card.sq .top{top:34px;left:40px;right:40px}
.card.sq .brand-mark{width:44px;height:44px;border-radius:13px;font-size:22px}
.card.sq .brand-name{font-size:25px}
.card.sq .pill{font-size:12px;padding:8px 13px;letter-spacing:.11em}
.card.sq .pill code{font-size:12px}
.card.sq .eyebrow{font-size:15px;margin-bottom:6px}
.card.sq h1{font-size:186px}
.card.sq .tagline{font-size:30px;margin-top:6px;max-width:900px}
.card.sq .chips{margin-top:32px;gap:10px;max-width:940px}
.card.sq .chip{font-size:17px;padding:11px 16px;border-radius:13px;gap:8px}
.card.sq .chip b{width:30px;height:30px;font-size:16px;border-radius:8px}
.card.sq .foot{font-size:17px;bottom:26px}
.card.sq.end h1{font-size:168px}
.card.sq.end .tagline{font-size:28px}
.card.sq .cta{font-size:29px;padding:20px 36px;margin-top:34px;border-radius:18px;gap:12px}
.card.sq .cta .arrow{width:40px;height:40px;font-size:20px}
.card.sq .url{font-size:23px;margin-top:22px}
.card.sq .note{font-size:16px;margin-top:10px}

/* vertical card sizes (1080x1920) */
.card.vt .top{top:64px;left:56px;right:56px}
.card.vt .brand-mark{width:62px;height:62px;border-radius:18px;font-size:31px}
.card.vt .brand-name{font-size:36px}
.card.vt .pill{font-size:18px;padding:12px 19px}
.card.vt .pill code{font-size:18px}
.card.vt .eyebrow{font-size:27px;margin-bottom:12px}
.card.vt h1{font-size:304px}
.card.vt .tagline{font-size:48px;margin-top:18px;line-height:1.16;max-width:1040px}
.card.vt .chips{margin-top:64px;gap:16px;max-width:920px}
.card.vt .chip{font-size:29px;padding:18px 26px;border-radius:19px;gap:12px}
.card.vt .chip b{width:48px;height:48px;font-size:26px}
.card.vt .foot{font-size:28px;bottom:56px}
.card.vt.end h1{font-size:290px}
.card.vt.end .tagline{font-size:46px}
.card.vt .cta{font-size:52px;padding:36px 64px;margin-top:74px;border-radius:30px;gap:20px}
.card.vt .cta .arrow{width:68px;height:68px;font-size:32px}
.card.vt .url{font-size:42px;margin-top:44px}
.card.vt .note{font-size:28px;margin-top:22px}

/* ---------- square / vertical segment panels ---------- */
.panel{position:relative;overflow:hidden;background:
    radial-gradient(620px 420px at 88% -10%, rgba(37,99,235,.36) 0%, rgba(37,99,235,0) 62%),
    radial-gradient(560px 420px at -10% 8%, rgba(99,102,241,.24) 0%, rgba(99,102,241,0) 60%),
    linear-gradient(170deg,#050a1c 0%,#07102a 50%,#050b1f 100%);color:var(--ink);font-family:var(--font)}
.panel.sq{width:1080px;height:1080px}
.panel.vt{width:1080px;height:1920px}
.panel .p-top{position:absolute;display:flex;align-items:center;justify-content:space-between;z-index:2}
.panel.sq .p-top{top:34px;left:40px;right:40px}
.panel.vt .p-top{top:64px;left:56px;right:56px}
.panel.sq .brand-mark{width:44px;height:44px;border-radius:13px;font-size:22px}
.panel.sq .brand-name{font-size:25px}
.panel.sq .pill{font-size:12px;padding:8px 13px;letter-spacing:.11em}
.panel.sq .pill code{font-size:12px}
.panel.vt .brand-mark{width:62px;height:62px;border-radius:18px;font-size:31px}
.panel.vt .brand-name{font-size:36px}
.panel.vt .pill{font-size:18px;padding:12px 19px}
.panel.vt .pill code{font-size:18px}
.panel .p-text{position:absolute;left:0;right:0;text-align:center;z-index:2}
.panel.sq .p-text{top:116px;padding:0 40px}
.panel.vt .p-text{top:206px;padding:0 56px}
.panel .p-kick{font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:var(--accent-600)}
.panel.sq .p-kick{font-size:20px}
.panel.vt .p-kick{font-size:30px}
.panel .p-head{font-weight:900;letter-spacing:-.03em;line-height:1.03;background:linear-gradient(180deg,#ffffff 10%,#c4dbff 62%,#7eb0ff 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.panel.sq .p-head{font-size:57px;margin-top:10px}
.panel.vt .p-head{font-size:92px;margin-top:18px}
.panel .p-sub{color:var(--ink-2);font-weight:600;letter-spacing:-.01em}
.panel.sq .p-sub{display:none}
.panel.vt .p-sub{font-size:32px;margin-top:22px}
.panel .p-bottom{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;align-items:center;text-align:center;z-index:2}
.panel.sq .p-bottom{bottom:34px}
.panel.vt .p-bottom{bottom:64px}
.panel .p-cta{display:inline-flex;align-items:center;gap:14px;font-weight:800;color:#fff;background:linear-gradient(135deg,#3b82f6,#4f46e5);box-shadow:0 18px 44px rgba(37,99,235,.48), inset 0 1px 0 rgba(255,255,255,.32);white-space:nowrap}
.panel.sq .p-cta{font-size:30px;padding:20px 34px;border-radius:17px}
.panel.vt .p-cta{font-size:50px;padding:32px 56px;border-radius:26px}
.panel .p-cta .arrow{display:grid;place-items:center;border-radius:50%;background:rgba(255,255,255,.18)}
.panel.sq .p-cta .arrow{width:38px;height:38px;font-size:19px}
.panel.vt .p-cta .arrow{width:60px;height:60px;font-size:30px}
.panel .p-url{font-family:var(--mono);color:#9cc2ff}
.panel.sq .p-url{font-size:23px;margin-top:16px}
.panel.vt .p-url{font-size:38px;margin-top:26px}
.panel .p-note{color:var(--ink-3);font-weight:600}
.panel.sq .p-note{font-size:16px;margin-top:6px}
.panel.vt .p-note{font-size:26px;margin-top:10px}
.panel .p-chips{display:flex;gap:14px;flex-wrap:wrap;justify-content:center}
.panel.sq .p-chips{display:none}
.panel.vt .p-chips{margin-bottom:40px}
.panel .p-chip{display:inline-flex;align-items:center;gap:10px;border-radius:16px;font-weight:700;color:#eaf1ff;background:linear-gradient(180deg, rgba(18,32,72,.86), rgba(12,23,54,.86));border:1px solid var(--line);white-space:nowrap}
.panel.vt .p-chip{font-size:27px;padding:15px 22px;gap:10px}
.panel .p-chip b{font-weight:400}
`;

const CARDS = {
  ls: {
    intro: `<div class="poster card ls">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free study tracker</div>
      </div>
      <div class="content">
        <div class="eyebrow">Meet your study tracker</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute. <span>Top the board.</span></div>
        <div class="chips">
          <div class="chip"><b>⏱</b> Focus Timer</div>
          <div class="chip"><b>🏆</b> Daily Ranking</div>
          <div class="chip"><b>👥</b> Study Groups</div>
          <div class="chip"><b>📊</b> Stats &amp; Planner</div>
        </div>
      </div>
      <div class="foot">padhoapp.pages.dev<span>•</span>Free forever</div>
    </div>`,
    end: `<div class="poster card ls end">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free forever</div>
      </div>
      <div class="content">
        <div class="eyebrow">Ready to top the board?</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute. <span>Top the board.</span></div>
        <div class="cta">Try Padho free <span class="arrow">→</span></div>
        <div class="url">padhoapp.pages.dev</div>
        <div class="note">No download · Works on phone &amp; desktop</div>
      </div>
      <div class="foot">Padho<span>•</span>Focus Timer · Daily Ranking · Study Groups · Stats</div>
    </div>`,
  },
  sq: {
    intro: `<div class="poster card sq">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free study tracker</div>
      </div>
      <div class="content">
        <div class="eyebrow">Meet your study tracker</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute. <span>Top the board.</span></div>
        <div class="chips">
          <div class="chip"><b>⏱</b> Focus Timer</div>
          <div class="chip"><b>🏆</b> Daily Ranking</div>
          <div class="chip"><b>👥</b> Study Groups</div>
          <div class="chip"><b>📊</b> Stats &amp; Planner</div>
        </div>
      </div>
      <div class="foot">padhoapp.pages.dev<span>•</span>Free forever</div>
    </div>`,
    end: `<div class="poster card sq end">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free forever</div>
      </div>
      <div class="content">
        <div class="eyebrow">Ready to top the board?</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute. <span>Top the board.</span></div>
        <div class="cta">Try Padho free <span class="arrow">→</span></div>
        <div class="url">padhoapp.pages.dev</div>
        <div class="note">No download · Works on phone &amp; desktop</div>
      </div>
      <div class="foot">Padho<span>•</span>Focus Timer · Daily Ranking · Study Groups · Stats</div>
    </div>`,
  },
  vt: {
    intro: `<div class="poster card vt">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free study tracker</div>
      </div>
      <div class="content">
        <div class="eyebrow">Meet your study tracker</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute.<br><span>Top the board.</span></div>
        <div class="chips">
          <div class="chip"><b>⏱</b> Focus Timer</div>
          <div class="chip"><b>🏆</b> Daily Ranking</div>
          <div class="chip"><b>👥</b> Study Groups</div>
          <div class="chip"><b>📊</b> Stats &amp; Planner</div>
        </div>
      </div>
      <div class="foot">padhoapp.pages.dev<span>•</span>Free forever</div>
    </div>`,
    end: `<div class="poster card vt end">
      <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
      <div class="top">
        <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
        <div class="pill"><i></i> Free forever</div>
      </div>
      <div class="content">
        <div class="eyebrow">Ready to top the board?</div>
        <h1>Padho<span class="dot">.</span></h1>
        <div class="tagline">Study smart. Track every minute.<br><span>Top the board.</span></div>
        <div class="cta">Try Padho free <span class="arrow">→</span></div>
        <div class="url">padhoapp.pages.dev</div>
        <div class="note">No download · Works on phone &amp; desktop</div>
      </div>
      <div class="foot">Focus Timer · Daily Ranking · Study Groups · Stats</div>
    </div>`,
  },
};

const FORMATS = {
  ls: { W: 1920, H: 1080, panel: null },
  sq: { W: 1080, H: 1080, win: { x: 20, y: 318, w: 1040, h: 471, r: 22 } },
  vt: { W: 1080, H: 1920, win: { x: 20, y: 640, w: 1040, h: 471, r: 22 } },
};

function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

function panelHtml(fmt, cap, idx) {
  const chips = [`<div class="p-chip"><b>⏱</b> Focus Timer</div>`, `<div class="p-chip"><b>🏆</b> Daily Ranking</div>`, `<div class="p-chip"><b>👥</b> Study Groups</div>`, `<div class="p-chip"><b>📊</b> Stats &amp; Planner</div>`].join("");
  return `<div class="panel ${fmt}">
    <div class="grid"></div><div class="orb a"></div><div class="orb b"></div><div class="orb c"></div>
    <div class="p-top">
      <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
      <div class="pill"><i></i> <code>padhoapp.pages.dev</code></div>
    </div>
    <div class="p-text">
      <div class="p-kick">${escapeHtml(cap.kicker)}</div>
      <div class="p-head">${escapeHtml(cap.head)}</div>
      <div class="p-sub">${escapeHtml(cap.sub)}</div>
    </div>
    <div class="p-bottom">
      ${fmt === "vt" ? `<div class="p-chips">${chips}</div>` : ""}
      <div class="p-cta">Try Padho free <span class="arrow">→</span></div>
      <div class="p-url">padhoapp.pages.dev</div>
      <div class="p-note">Free forever · No download</div>
    </div>
  </div>`;
}

function topStripHtml() {
  return `<div class="strip top">
    <div class="brand"><div class="brand-mark">📖</div><div class="brand-name">Padho<span>.</span></div></div>
    <div class="right"><span class="dot"></span> Free study tracker <span class="sep"></span> <b>padhoapp.pages.dev</b></div>
  </div>`;
}

function capStripHtml(cap, idx) {
  const no = String(idx + 1).padStart(2, "0");
  return `<div class="strip cap">
    <div class="left">
      <div class="kick">${escapeHtml(cap.kicker)}</div>
      <div class="head">${escapeHtml(cap.head)}</div>
    </div>
    <div class="right"><div class="idx">${no}<span>/07</span></div><div class="arrow">→</div></div>
  </div>`;
}

function maskHtml(w, h, r) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;padding:0}html,body{width:${w}px;height:${h}px;background:#000;overflow:hidden}.m{width:${w}px;height:${h}px;border-radius:${r}px;background:#fff}</style></head><body><div class="m"></div></body></html>`;
}

function frameHtml(fmt) {
  const { W, H, win } = FORMATS[fmt];
  return `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;padding:0}html,body{width:${W}px;height:${H}px;background:transparent;overflow:hidden}.f{position:absolute;left:${win.x}px;top:${win.y}px;width:${win.w}px;height:${win.h}px;border-radius:${win.r}px;border:2px solid rgba(150,180,255,.42);box-shadow:0 26px 70px rgba(0,0,0,.6), 0 0 70px rgba(59,130,246,.28), inset 0 1px 0 rgba(255,255,255,.12)}</style></head><body><div class="f"></div></body></html>`;
}

function shot(name, html, W, H, dsf = 2, transparent = false) {
  const htmlPath = path.join(TMP, name + ".html");
  fs.writeFileSync(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${html}</body></html>`);
  const out = path.join(TMP, name + ".png");
  const args = [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--force-device-scale-factor=${dsf}`, `--window-size=${W},${H}`, `--screenshot=${out}`,
    ...(transparent ? ["--default-background-color=00000000"] : []),
    "file:///" + htmlPath.replace(/\\/g, "/"),
  ];
  const r = spawnSync(CHROME, args, { stdio: "ignore", timeout: 60000 });
  if (!fs.existsSync(out)) { console.error("FAILED", name, r.status); process.exit(1); }
  return out;
}

function shotRaw(name, fullHtml, W, H, dsf = 1, transparent = false) {
  const htmlPath = path.join(TMP, name + ".html");
  fs.writeFileSync(htmlPath, fullHtml);
  const out = path.join(TMP, name + ".png");
  spawnSync(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--force-device-scale-factor=${dsf}`, `--window-size=${W},${H}`, `--screenshot=${out}`,
    ...(transparent ? ["--default-background-color=00000000"] : []),
    "file:///" + htmlPath.replace(/\\/g, "/"),
  ], { stdio: "ignore", timeout: 60000 });
  if (!fs.existsSync(out)) { console.error("FAILED", name); process.exit(1); }
  return out;
}

const manifest = {};
for (const fmt of ["ls", "sq", "vt"]) {
  const F = FORMATS[fmt];
  manifest[fmt] = { W: F.W, H: F.H, win: F.win || null };
  manifest[fmt].intro = shot(`${fmt}-intro`, CARDS[fmt].intro, F.W, F.H, 2);
  manifest[fmt].end = shot(`${fmt}-end`, CARDS[fmt].end, F.W, F.H, 2);
  if (fmt === "ls") {
    manifest[fmt].top = shot("ls-top", topStripHtml(), 1920, 110, 2);
    manifest[fmt].caps = CAPTIONS.map((c, i) => shot(`ls-cap-${i + 1}`, capStripHtml(c, i), 1920, 110, 2));
  } else {
    const { win } = F;
    manifest[fmt].panels = CAPTIONS.map((c, i) => shot(`${fmt}-p-${i + 1}`, panelHtml(fmt, c, i), F.W, F.H, 2));
    manifest[fmt].mask = shotRaw(`${fmt}-mask`, maskHtml(win.w, win.h, win.r), win.w, win.h, 1);
    manifest[fmt].frame = shotRaw(`${fmt}-frame`, `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${frameHtml(fmt)}</body></html>`, F.W, F.H, 1, true);
  }
}
manifest.captions = CAPTIONS.map(({ key, kicker, head }) => ({ key, kicker, head }));
fs.writeFileSync(path.join(TMP, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("assets rendered to", TMP);
for (const fmt of ["ls", "sq", "vt"]) {
  const m = manifest[fmt];
  console.log(fmt, Object.entries(m).map(([k, v]) => `${k}:${Array.isArray(v) ? v.length : typeof v === "string" ? fs.statSync(v).size : "obj"}`).join(" "));
}
