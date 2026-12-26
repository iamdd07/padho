// Synthesizes the 21.6s background music bed (100 BPM, 48kHz stereo 16-bit WAV)
// for the Padho live-app ad. Pure Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = process.argv[2] || path.join(HERE, "build", "music.wav");

const SR = 48000;
const DUR = 21.6;
const N = Math.round(SR * DUR);
const L = new Float64Array(N), R = new Float64Array(N);
const TAU = Math.PI * 2;

let seed = 1234567;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

function span(start, dur) {
  const a = Math.max(0, Math.round(start * SR));
  const b = Math.min(N, Math.round((start + dur) * SR));
  return [a, b];
}
function addSample(i, v, pan) {
  // pan -1..1, constant power
  const ang = (pan + 1) * Math.PI / 4;
  L[i] += v * Math.cos(ang);
  R[i] += v * Math.sin(ang);
}

function addPad(notes, t0, dur, gain) {
  const atk = 0.42, rel = 0.55;
  const [a, b] = span(t0 - 0.08, dur + rel + 0.08);
  const total = (b - a) / SR;
  notes.forEach((f, ni) => {
    const pan = notes.length > 1 ? -0.55 + (1.1 * ni) / (notes.length - 1) : 0;
    const det1 = 1.0015 + 0.0005 * (ni % 2), det2 = 0.9985;
    const w = gain / Math.sqrt(notes.length) * (ni === 0 ? 1.05 : 0.9);
    const ph1 = rnd() * TAU, ph2 = rnd() * TAU, lfoPh = rnd() * TAU;
    for (let i = a; i < b; i++) {
      const t = (i - a) / SR;
      let env = 1;
      if (t < atk) env = 0.5 - 0.5 * Math.cos(Math.PI * t / atk);
      if (t > atk + dur + 0.08) env *= Math.max(0, 1 - (t - atk - dur - 0.08) / rel);
      env *= 0.86 + 0.14 * Math.sin(TAU * 0.23 * t + lfoPh + ni);
      let s = 0;
      for (let h = 1; h <= 4; h++) {
        const amp = 1 / Math.pow(h, h === 1 ? 1 : 1.9);
        s += amp * Math.sin(TAU * f * h * det1 * t + ph1 * h);
        s += amp * Math.sin(TAU * f * h * det2 * t + ph2 * h + 0.7);
      }
      addSample(i, s * env * w * 0.16, pan);
    }
  });
}

function addBass(freq, t0, dur, gain) {
  const [a, b] = span(t0, dur + 0.12);
  const atk = 0.012, rel = 0.12;
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    let env = 1;
    if (t < atk) env = t / atk;
    if (t > dur) env *= Math.max(0, 1 - (t - dur) / rel);
    env *= 0.82 + 0.18 * Math.exp(-t / 0.35);
    const s = Math.sin(TAU * freq * t) + 0.28 * Math.sin(TAU * freq * 2 * t) + 0.08 * Math.sin(TAU * freq * 3 * t);
    addSample(i, s * env * gain * 0.34, 0);
  }
}

function addPluck(freq, t0, gain, pan, decay = 0.17) {
  const [a, b] = span(t0, decay * 5);
  const ph = rnd() * TAU;
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / decay);
    const s = Math.sin(TAU * freq * t + ph)
      + 0.32 * Math.sin(TAU * freq * 2 * t + ph * 2) * Math.exp(-t / (decay * 0.45))
      + 0.14 * Math.sin(TAU * freq * 3 * t) * Math.exp(-t / (decay * 0.25));
    addSample(i, s * env * gain * 0.2, pan);
  }
}

function addKick(t0, gain) {
  const [a, b] = span(t0, 0.42);
  let ph = 0;
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    const f = 46 + 92 * Math.exp(-t / 0.032);
    ph += TAU * f / SR;
    const env = Math.exp(-t / 0.15) * Math.min(1, t / 0.003);
    const s = Math.sin(ph) + 0.25 * Math.sin(2 * ph) * Math.exp(-t / 0.02);
    addSample(i, s * env * gain * 0.55, 0);
  }
}

function addHat(t0, gain, pan, decay = 0.028) {
  const [a, b] = span(t0, decay * 7);
  let prev = 0;
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    const n = rnd() * 2 - 1;
    const hp = n - prev; prev = n;
    const env = Math.exp(-t / decay) * Math.min(1, t / 0.002);
    addSample(i, hp * env * gain * 0.11, pan);
  }
}

function addClap(t0, gain) {
  const bursts = [0, 0.012, 0.024];
  for (const off of bursts) {
    const [a, b] = span(t0 + off, 0.2);
    let lp = 0, hp = 0;
    for (let i = a; i < b; i++) {
      const t = (i - a) / SR;
      const n = rnd() * 2 - 1;
      lp += 0.35 * (n - lp);
      const band = lp - hp * 0.5; hp = lp;
      const env = Math.exp(-t / (off === 0.024 ? 0.075 : 0.02));
      addSample(i, band * env * gain * 0.3, off === 0.024 ? 0.05 : -0.05);
    }
  }
}

function addBell(freq, t0, gain, pan, decay = 0.85) {
  const [a, b] = span(t0, decay * 5);
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / decay);
    const s = Math.sin(TAU * freq * t) + 0.42 * Math.sin(TAU * freq * 2.01 * t) * Math.exp(-t / (decay * 0.5)) + 0.18 * Math.sin(TAU * freq * 3.02 * t) * Math.exp(-t / (decay * 0.25));
    addSample(i, s * env * gain * 0.13, pan);
  }
}

function addRiser(t0, t1, gain) {
  const [a, b] = span(t0, t1 - t0);
  let lp = 0;
  for (let i = a; i < b; i++) {
    const u = (i - a) / (b - a);
    const n = rnd() * 2 - 1;
    const cut = 0.02 + 0.25 * u * u;
    lp += cut * (n - lp);
    const env = Math.pow(u, 2.2) * (1 - Math.pow(u, 12));
    addSample(i, lp * env * gain * 0.35, Math.sin(u * 9) * 0.4);
  }
}

function addImpact(t0, gain) {
  // soft low boom + filtered noise wash
  const [a, b] = span(t0, 1.6);
  let ph = 0, lp = 0;
  for (let i = a; i < b; i++) {
    const t = (i - a) / SR;
    const f = 42 + 40 * Math.exp(-t / 0.09);
    ph += TAU * f / SR;
    const env = Math.exp(-t / 0.42) * Math.min(1, t / 0.005);
    const n = rnd() * 2 - 1;
    lp += 0.06 * (n - lp);
    addSample(i, (Math.sin(ph) * 0.75 + lp * 0.5 * Math.exp(-t / 0.5)) * env * gain * 0.5, 0);
  }
}

// ---------------- score ----------------
const CH = [
  { t: 0.0, dur: 2.4, bass: [110.00], pad: [110.00, 164.81, 246.94, 261.63, 329.63], arp: [329.63, 440.00, 523.25, 493.88] }, // Am9
  { t: 2.4, dur: 2.4, bass: [87.31], pad: [87.31, 130.81, 220.00, 261.63, 329.63], arp: [329.63, 440.00, 523.25, 659.25] }, // Fmaj7
  { t: 4.8, dur: 2.4, bass: [65.41, 130.81], pad: [130.81, 196.00, 246.94, 329.63, 392.00], arp: [392.00, 523.25, 659.25, 493.88] }, // Cmaj7
  { t: 7.2, dur: 2.4, bass: [98.00], pad: [98.00, 146.83, 246.94, 293.66, 329.63], arp: [293.66, 392.00, 493.88, 659.25] }, // G6
  { t: 9.6, dur: 2.4, bass: [110.00], pad: [110.00, 164.81, 246.94, 261.63, 329.63, 440.00], arp: [329.63, 440.00, 523.25, 493.88] }, // Am9
  { t: 12.0, dur: 2.4, bass: [87.31], pad: [87.31, 130.81, 220.00, 261.63, 329.63, 440.00], arp: [329.63, 440.00, 523.25, 659.25] }, // Fmaj7
  { t: 14.4, dur: 2.4, bass: [65.41, 130.81], pad: [130.81, 196.00, 261.63, 329.63, 392.00], arp: [392.00, 523.25, 659.25, 783.99] }, // Cmaj7 (lift)
  { t: 16.8, dur: 1.2, bass: [98.00], pad: [98.00, 146.83, 246.94, 293.66, 329.63], arp: [293.66, 392.00, 493.88, 587.33] }, // G6 build
  { t: 18.0, dur: 3.4, bass: [65.41, 130.81], pad: [130.81, 196.00, 246.94, 293.66, 329.63, 392.00], arp: [], outro: true }, // Cmaj9 resolve
];

const BEAT = 0.6;
const ARP_PATTERN = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 1, 0, 2];

// Pads
for (const ch of CH) addPad(ch.pad, ch.t, ch.dur, ch.outro ? 1.05 : 1.0);

// Bass: on beat 1 and 3 of each bar (skip outro except root hit)
for (const ch of CH) {
  if (ch.outro) {
    addBass(ch.bass[0], ch.t, 2.6, 0.95);
    addBass(ch.bass[1], ch.t, 2.6, 0.45);
    continue;
  }
  const beats = ch.dur / BEAT;
  addBass(ch.bass[0], ch.t, 0.52, 0.95);
  if (ch.bass[1]) addBass(ch.bass[1], ch.t, 0.52, 0.4);
  if (beats >= 4) {
    addBass(ch.bass[0], ch.t + 2 * BEAT, 0.5, 0.8);
    if (ch.bass[1]) addBass(ch.bass[1], ch.t + 2 * BEAT, 0.5, 0.34);
    addBass(ch.bass[0], ch.t + 3.5 * BEAT, 0.28, 0.45);
  } else {
    addBass(ch.bass[0], ch.t + 1.5 * BEAT, 0.28, 0.5);
  }
}

// Arp (8th notes) + intro arp
for (const ch of CH) {
  if (ch.outro) continue;
  const n8 = Math.round(ch.dur / 0.3);
  const bar = Math.floor(ch.t / 2.4 + 1e-6);
  for (let k = 0; k < n8; k++) {
    const idx = ARP_PATTERN[(k + bar * 3) % ARP_PATTERN.length];
    const f = ch.arp[idx % ch.arp.length];
    const tt = ch.t + k * 0.3;
    const accent = k % 4 === 0 ? 1.0 : k % 2 === 0 ? 0.82 : 0.66;
    const level = bar === 0 ? 0.55 : bar === 1 ? 0.8 : 1.0;
    addPluck(f, tt, accent * level * 0.82, (k % 2 === 0 ? -0.32 : 0.32) * 0.9);
  }
}
// Outro: gentle arp/bell sparkle
for (let k = 0; k < 10; k++) {
  const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 783.99, 659.25, 523.25, 587.33, 783.99];
  addPluck(notes[k], 18.0 + 0.15 + k * 0.3, 0.5 * (1 - k / 14), k % 2 === 0 ? -0.3 : 0.3, 0.22);
}

// Drums
for (let bar = 1; bar <= 8; bar++) {
  const t = bar * 2.4;
  if (t >= 18.0 - 1e-6) break;
  const isBuild = bar === 8; // 16.8..18.0
  const len = isBuild ? 1.2 : 2.4;
  const beats = Math.round(len / BEAT);
  for (let b = 0; b < beats; b++) {
    const tb = t + b * BEAT;
    if (b % 2 === 0) addKick(tb, isBuild ? 0.9 : 0.82); // beats 1 & 3
    addHat(tb + BEAT / 2, (b % 2 === 0 ? 0.8 : 1.0) * (bar === 1 ? 0.75 : 1), b % 2 === 0 ? 0.25 : -0.25);
    if (bar >= 3) {
      addHat(tb + BEAT / 4, 0.28, -0.35, 0.018);
      addHat(tb + 3 * BEAT / 4, 0.32, 0.35, 0.018);
    }
  }
  if (bar >= 3 && !isBuild) {
    addClap(t + BEAT, 0.75);
    addClap(t + 3 * BEAT, 0.85);
  }
  if (bar === 4 || bar === 6) addClap(t + 3.5 * BEAT, 0.35);
}
// build fill into end card
for (let k = 0; k < 8; k++) addHat(17.4 + k * 0.075, 0.35 + k * 0.06, k % 2 ? 0.3 : -0.3, 0.02);
addRiser(16.7, 18.0, 0.85);
addImpact(18.0, 1.0);
addKick(18.0, 0.75);
// timer-start lift at 14.4
addRiser(13.9, 14.4, 0.55);
addImpact(14.4, 0.55);
// bells on outro resolve
addBell(1046.5, 18.02, 0.8, -0.3);
addBell(1318.5, 18.14, 0.62, 0.3);
addBell(1567.98, 18.26, 0.5, -0.15);
addBell(2093.0, 18.46, 0.3, 0.2, 0.6);
// tiny intro sparkle
addBell(880.0, 0.05, 0.35, -0.2, 0.6);
addBell(1318.5, 0.18, 0.25, 0.25, 0.55);

// master: gentle high shelf tilt (one-pole lowpass blended), soft clip, fades, normalize
let peak = 0;
const outL = new Float64Array(N), outR = new Float64Array(N);
let ll = 0, lr = 0;
for (let i = 0; i < N; i++) {
  ll += 0.32 * (L[i] - ll);
  lr += 0.32 * (R[i] - lr);
  // keep lows, gently soften top
  let l = L[i] * 0.78 + ll * 0.22;
  let r = R[i] * 0.78 + lr * 0.22;
  // fade in 0.15s, fade out from 20.6 to 21.6
  const t = i / SR;
  const fin = Math.min(1, t / 0.15);
  const fout = t > 20.5 ? Math.max(0, 1 - (t - 20.5) / 1.05) : 1;
  l *= fin * fout; r *= fin * fout;
  outL[i] = l; outR[i] = r;
  const a = Math.max(Math.abs(l), Math.abs(r));
  if (a > peak) peak = a;
}
const norm = 0.86 / (peak || 1);
let sumSq = 0;
const wav = Buffer.alloc(44 + N * 4);
wav.write("RIFF", 0); wav.writeUInt32LE(36 + N * 4, 4); wav.write("WAVE", 8);
wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
wav.write("data", 36); wav.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const l = Math.tanh(outL[i] * norm * 1.05) / 1.05;
  const r = Math.tanh(outR[i] * norm * 1.05) / 1.05;
  sumSq += l * l + r * r;
  wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(l * 32767))), 44 + i * 4);
  wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(r * 32767))), 46 + i * 4);
}
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, wav);
console.log(JSON.stringify({ out: OUT_PATH, samples: N, dur: N / SR, rawPeak: +peak.toFixed(3), norm: +norm.toFixed(3), rms: +(Math.sqrt(sumSq / (2 * N))).toFixed(4), bytes: wav.length }));
