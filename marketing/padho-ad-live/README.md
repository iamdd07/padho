# Padho — Live App Video Ad (21.6s)

Real screen-recording of Padho, cut into a 21.6s ad with branded title/end cards,
per-feature callouts and a synthesized 100 BPM music bed.

## Outputs (in `marketing/`)

| File | Format | Use |
| --- | --- | --- |
| `padho-ad-live-1080p.mp4` | 1920×1080 (16:9), 30 fps, H.264 High + AAC | YouTube, Facebook, X, website |
| `padho-ad-live-square.mp4` | 1080×1080 (1:1), 30 fps, H.264 High + AAC | Instagram / Facebook feed |
| `padho-ad-live-vertical.mp4` | 1080×1920 (9:16), 30 fps, H.264 High + AAC | Reels, Shorts, WhatsApp Status |

All three share the same edit and soundtrack (~-16.5 LUFS, peak -3.3 dBFS).

## Edit timeline (seconds)

| Time | Segment | Recording source |
| --- | --- | --- |
| 0.0 – 2.4 | Intro card — "Padho." + tagline + feature chips | — |
| 2.4 – 4.8 | Focus timer dashboard (scroll) | 0.25 – 2.65 |
| 4.8 – 6.0 | Progress & stats | 4.45 – 5.65 |
| 6.0 – 7.2 | Planner & to-dos | 6.85 – 8.05 |
| 7.2 – 9.6 | Daily leaderboard (podium) | 9.75 – 12.15 |
| 9.6 – 12.0 | Study groups | 13.75 – 16.15 |
| 12.0 – 14.4 | Group "jee" chat | 23.20 – 25.60 |
| 14.4 – 18.0 | Live timer 00:00:00 → 00:00:03 | 33.20 – 36.80 |
| 18.0 – 21.6 | End card — CTA "Try Padho free →" + `padhoapp.pages.dev` | — |

Source: `Screen-Recording (1).mp4` (Chrome tab capture, 1920×1080, WebM-in-.mp4;
app viewport is 1900×860 at y=110, x 1900–1919 is the scrollbar; video stream ~36.9s,
audio track silent). The audio track is dropped and replaced with the synthesized bed.

Landscape keeps the recording's 110px top/bottom bands and fills them with a brand bar and
caption bar. Square/vertical crop the 1900×860 viewport into a rounded window inside a
branded 1080-wide canvas.

## Rebuild

Requirements: Node 20+, Google Chrome, FFmpeg 6+ (needs `libx264` + `aac`; on the build
machine the static binaries from `ffmpeg-static` were used).

```powershell
# 1. Render title cards, caption strips, panels, window mask/frame (headless Chrome) -> build/
node marketing/padho-ad-live/assets.mjs

# 2. Synthesize the 21.6s music bed -> build/music.wav
node marketing/padho-ad-live/music.mjs

# 3. Mux the recording + assets into the three MP4s (writes to marketing/)
$env:FFMPEG = "C:\path\to\ffmpeg.exe"
node marketing/padho-ad-live/render.mjs all "C:\path\to\Screen-Recording (1).mp4"
```

Environment overrides: `CHROME_PATH` (defaults to the standard Chrome install on Windows),
`FFMPEG` (defaults to `ffmpeg` on PATH). `render.mjs` accepts `ls`, `sq`, `vt` or `all` as
the first argument.

- `assets.mjs` also holds the copy for every caption and card, and the CSS/layout for each format.
- `music.mjs` is a pure-Node synth (pads, arp, bass, kick, hats, claps, riser, impact, bells).
- `build/` is disposable and git-ignored.
