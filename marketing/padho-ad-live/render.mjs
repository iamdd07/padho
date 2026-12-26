// Renders the Padho "live app" video ad (21.6s) from the screen recording in 3 formats:
//   ls = 1920x1080 (16:9), sq = 1080x1080 (1:1), vt = 1080x1920 (9:16)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FF = process.env.FFMPEG || "ffmpeg";
const TMP = path.join(HERE, "build");
const MAN = JSON.parse(fs.readFileSync(path.join(TMP, "manifest.json"), "utf8"));
const SRC = process.argv[3] || "C:\\Users\\dharu\\Downloads\\Screen-Recording (1).mp4"; // screen recording of the app
const REPO = path.resolve(HERE, "..", "..");

const FPS = 30;
// Canvas region of the recording: page viewport is 1900x860 at y=110 (x 1900..1919 = scrollbar, y<110 / y>=970 = black bars)
const VIEW = { x: 0, y: 110, w: 1900, h: 860 };
const PAGE = { x: 0, w: 1900, h: 1080 };

const SEGMENTS = [
  { type: "intro", dur: 2.4 },
  { type: "clip", key: "timer-home", src: [0.25, 2.65], dur: 2.4 },
  { type: "clip", key: "stats", src: [4.45, 5.65], dur: 1.2 },
  { type: "clip", key: "todos", src: [6.85, 8.05], dur: 1.2 },
  { type: "clip", key: "ranking", src: [9.75, 12.15], dur: 2.4 },
  { type: "clip", key: "groups", src: [13.75, 16.15], dur: 2.4 },
  { type: "clip", key: "chat", src: [23.20, 25.60], dur: 2.4 },
  { type: "clip", key: "live-timer", src: [33.20, 36.80], dur: 3.6 },
  { type: "end", dur: 3.6 },
];
const TOTAL = SEGMENTS.reduce((a, s) => a + s.dur, 0);
const APP_START = SEGMENTS[0].dur;
const APP_END = TOTAL - SEGMENTS[SEGMENTS.length - 1].dur;

const OUT = {
  ls: path.join(REPO, "marketing", "padho-ad-live-1080p.mp4"),
  sq: path.join(REPO, "marketing", "padho-ad-live-square.mp4"),
  vt: path.join(REPO, "marketing", "padho-ad-live-vertical.mp4"),
};

function srcClip(idx, seg) {
  // trim -> cfr 30 -> pad exact duration
  return `[0:v]trim=start=${seg.src[0]}:end=${seg.src[1]},setpts=PTS-STARTPTS,fps=${FPS},tpad=stop_mode=clone:stop_duration=0.4,trim=duration=${seg.dur},setpts=PTS-STARTPTS`;
}

function zoomCard(inputIdx, W, H, frames, zoom, fadeIn, fadeOut) {
  const zExpr = `1+${zoom}*on/${frames - 1}`;
  let f = `[${inputIdx}:v]zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS},trim=duration=${frames / FPS},setpts=PTS-STARTPTS`;
  if (fadeIn) f += `,fade=t=in:st=0:d=${fadeIn}`;
  if (fadeOut) f += `,fade=t=out:st=${frames / FPS - fadeOut}:d=${fadeOut}`;
  f += ",format=yuv420p";
  return f;
}

function renderLs() {
  const m = MAN.ls;
  const W = 1920, H = 1080;
  const inputs = [SRC, m.intro, m.end, m.top, ...m.caps, path.join(TMP, "music.wav")];
  const audioIdx = inputs.length - 1;
  const topIdx = 3, capStart = 4;
  const lines = [];
  // input index for seg: intro=1, end=2, clips use 0
  let clipN = 0;
  lines.push(`[${topIdx}:v]scale=1920:110:flags=lanczos,format=rgba,split=7${[0, 1, 2, 3, 4, 5, 6].map((i) => `[tb${i}]`).join("")}`);
  for (let i = 0; i < 7; i++) lines.push(`[${capStart + i}:v]scale=1920:110:flags=lanczos,format=rgba[cap${i}]`);
  const seq = [];
  for (const seg of SEGMENTS) {
    if (seg.type === "intro") {
      lines.push(zoomCard(1, W, H, Math.round(seg.dur * FPS), 0.045, 0, 0) + "[s_intro]");
      seq.push("s_intro");
    } else if (seg.type === "end") {
      lines.push(zoomCard(2, W, H, Math.round(seg.dur * FPS), 0.04, 0, 0) + "[s_end]");
      seq.push("s_end");
    } else {
      const k = clipN++;
      const src = srcClip(k, seg) + `,crop=${PAGE.w}:${PAGE.h}:0:0,pad=1920:1080:10:0:color=black[base${k}]`;
      lines.push(src);
      lines.push(`[base${k}][tb${k}]overlay=0:0[c${k}a]`);
      lines.push(`[c${k}a][cap${k}]overlay=0:970:format=auto,format=yuv420p[c${k}b]`);
      seq.push(`c${k}b`);
    }
  }
  lines.push(`${seq.map((s) => `[${s}]`).join("")}concat=n=${seq.length}:v=1:a=0[outv]`);
  lines.push(`[${audioIdx}:a]atrim=duration=${TOTAL},asetpts=N/SR/TB[aout]`);
  return { inputs, filter: lines.join(";\n"), out: OUT.ls, mapV: "[outv]", mapA: "[aout]", extra: [] };
}

function renderPanelFmt(fmt) {
  const m = MAN[fmt];
  const W = m.W, H = m.H;
  const win = m.win;
  // inputs: 0 src, 1..7 panels, 8 mask, 9 frame, 10 intro, 11 end, 12 music
  const inputs = [SRC, ...m.panels, m.mask, m.frame, m.intro, m.end, path.join(TMP, "music.wav")];
  const MASK = 8, FRAME = 9, INTRO = 10, END = 11, AUDIO = 12;
  const lines = [];
  lines.push(`[${MASK}:v]format=gray,split=7[m0]${[1, 2, 3, 4, 5, 6].map((i) => `[m${i}]`).join("")}`);
  const seq = [];
  let clipN = 0;
  const cardIntro = (() => {
    const frames = Math.round(SEGMENTS[0].dur * FPS);
    return zoomCard(INTRO, W, H, frames, 0.045, 0, 0);
  })();
  const cardEnd = (() => {
    const seg = SEGMENTS[SEGMENTS.length - 1];
    const frames = Math.round(seg.dur * FPS);
    return zoomCard(END, W, H, frames, 0.04, 0, 0);
  })();
  for (const seg of SEGMENTS) {
    if (seg.type === "intro") {
      lines.push(cardIntro + "[s_intro]");
      seq.push("s_intro");
    } else if (seg.type === "end") {
      lines.push(cardEnd + "[s_end]");
      seq.push("s_end");
    } else {
      const k = clipN++;
      const panelIdx = 1 + k;
      lines.push(srcClip(k, seg) + `,crop=${VIEW.w}:${VIEW.h}:${VIEW.x}:${VIEW.y},scale=${win.w}:${win.h}:flags=lanczos,format=rgba[clip${k}]`);
      lines.push(`[clip${k}][m${k}]alphamerge[clipa${k}]`);
      lines.push(`[${panelIdx}:v]scale=${W}:${H}:flags=lanczos,format=rgb24[panel${k}]`);
      lines.push(`[panel${k}][clipa${k}]overlay=x=${win.x}:y=${win.y}:format=auto,format=yuv420p[p${k}]`);
      seq.push(`p${k}`);
    }
  }
  lines.push(`${seq.map((s) => `[${s}]`).join("")}concat=n=${seq.length}:v=1:a=0[catv]`);
  lines.push(`[catv][${FRAME}:v]overlay=0:0:enable='between(t,${APP_START},${(APP_END - 0.001).toFixed(3)})':format=auto,format=yuv420p,tpad=stop_mode=clone:stop_duration=0.15,trim=duration=${TOTAL}[outv]`);
  lines.push(`[${AUDIO}:a]atrim=duration=${TOTAL},asetpts=N/SR/TB[aout]`);
  return { inputs, filter: lines.join(";\n"), out: OUT[fmt], mapV: "[outv]", mapA: "[aout]", extra: [] };
}

function runFmt(fmt) {
  const job = fmt === "ls" ? renderLs() : renderPanelFmt(fmt);
  const fpath = path.join(TMP, `filter-${fmt}.txt`);
  fs.writeFileSync(fpath, job.filter);
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-stats"];
  for (const inp of job.inputs) args.push("-i", inp);
  args.push(
    "-filter_complex_script", fpath,
    "-map", job.mapV, "-map", job.mapA,
    "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.1",
    "-r", String(FPS), "-fps_mode", "cfr", "-g", "60", "-bf", "2",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-movflags", "+faststart", "-t", String(TOTAL), "-shortest",
    ...job.extra, job.out,
  );
  console.log(`\n== ${fmt}: ${path.basename(job.out)} ==`);
  const r = spawnSync(FF, args, { stdio: "inherit", timeout: 590000 });
  if (r.status !== 0 || !fs.existsSync(job.out)) { console.error("FAILED", fmt, r.status); process.exit(1); }
  console.log("->", job.out, fs.statSync(job.out).size, "bytes");
}

const fmtArg = process.argv[2];
const fmts = fmtArg && fmtArg !== "all" ? [fmtArg] : ["ls", "sq", "vt"];
for (const f of fmts) runFmt(f);
