# Tools Inventory

[Project overview](../README.md) · [Architecture](../docs/ARCHITECTURE.md) · [Content pipeline](../docs/CONTENT.md) · [Performance gate](../PERFORMANCE.md)

The scripts under `tools/` are split between **content generation** (used only when adding or updating songs/icons) and **automated QA & performance verification** (used in CI and local pre-commit checks).

## Summary

| Script | Category | npm script | Purpose |
| --- | --- | --- | --- |
| [`perf/mobile-benchmark.mjs`](perf/mobile-benchmark.mjs) | Performance | `npm run test:perf` / `perf:quick` / `perf:baseline` | Runs the 4-fixture mobile performance benchmark in Chromium SwiftShader and compares against [`performance/mobile-baseline.json`](../performance/mobile-baseline.json). |
| [`perf/score.mjs`](perf/score.mjs) | Performance | `npm test` | Pure geometric scoring, resource-allowance checks, profile matching, and Markdown report formatter for the benchmark gate. |
| [`graphics-check.mjs`](graphics-check.mjs) | Visual QA | — | Captures 30 deterministic WebGL states across both bois, play styles, quality tiers, and viewports; verifies shader compilation, note contrast, motion, highlight clipping, and that the rival crowd stays still. |
| [`ui-smoke.mjs`](ui-smoke.mjs) | UI QA | — | Verifies pause/resume interaction, HUD layout bounds, 7-digit score fitting, Curinga pad states, and reduced-motion behavior across 5 viewports. |
| [`lib/chromium.mjs`](lib/chromium.mjs) | Shared QA | — | Locates Playwright Chromium across `CHROMIUM_PATH`, Playwright's bundled binary, and macOS/Linux Playwright caches. |
| [`build-songs.mjs`](build-songs.mjs) | Content | `npm run songs` / `songs:force` | End-to-end song builder: Demucs stem separation, MIDI transcription, normal/hard chart generation, MP3 stem encoding, `audioV` hashing, and `public/songs.json` indexing. |
| [`midi-from-audio.mjs`](midi-from-audio.mjs) | Content | *(called by `build-songs.mjs`)* | Transcribes separated drum/backing stems into percussion and melodic MIDI events. |
| [`chart-from-midi.mjs`](chart-from-midi.mjs) | Content | *(called by `build-songs.mjs`)* | Converts transcribed MIDI and song metadata into playable normal and hard JSON charts. |
| [`curinga-plan.mjs`](curinga-plan.mjs) | Content | *(called by `chart-from-midi.mjs`)* | Places `apito` and `galera` Curinga wildcard cues at structural musical peaks. |
| [`bar-lines.mjs`](bar-lines.mjs) | Content | *(called by `build-songs.mjs`)* | Follows the drums of the recording and writes into every wildcard cue where the next real bar begins (`bar`), so the apito plays in time. |
| [`melody.mjs`](melody.mjs) | Content | *(called by `chart-from-midi.mjs`)* | Extracts vocal/melodic phrasing and syllable timing helpers for chart generation. |
| [`motocar/bake-*.mjs`](motocar/) | Assets | `npm run models` | Runs Motocar Parintins' own model builders in headless Chromium and writes `public/models`: bois, motocars, crowd, arena, menu pictures and logo. Needs a checkout of that game with its dependencies installed (`MOTOCAR_DIR`). |
| [`motocar/bake-menu.mjs`](motocar/bake-menu.mjs) | Assets | `npm run icons` | With the argument `icons`, only the PWA icons (`public/icon-*.png`, `public/apple-touch-icon.png`, `public/favicon-32.png`). |
| [`reels/make.mjs`](reels/make.mjs) | Promotion | `npm run reels` | Films gameplay frame by frame and cuts it into vertical videos for Reels, with phrases on top, into `.reels/` (not committed). Phrases, songs and cuts are in [`reels/plan.mjs`](reels/plan.mjs). Needs ffmpeg. |
| [`make-apito.mjs`](make-apito.mjs) | Assets | — | Cuts the takes of the samba whistle in `public/audio/apito.wav` out of the CC BY recording in `sources/`. Needs ffmpeg. |
| [`make-hei.mjs`](make-hei.mjs) | Assets | — | Makes the crowd's HEY in `public/audio/hei.wav` from the CC0 shout in `sources/`. Needs ffmpeg with rubberband. |

## Common workflows

### 1. Run unit and performance gates
```sh
npm test
npm run perf:quick
npm run check
```

### 2. Run visual and HUD smoke checks
Start the preview or dev server on port `5184` in one terminal, then run both checks:
```sh
npx vite preview --host 127.0.0.1 --port 5184 --strictPort
GRAPHICS_HEADLESS=1 GRAPHICS_URL=http://127.0.0.1:5184 node tools/graphics-check.mjs
UI_HEADLESS=1 UI_URL=http://127.0.0.1:5184 node tools/ui-smoke.mjs
```

### 3. Make a promotional video
Edit [`reels/plan.mjs`](reels/plan.mjs), look at a few moments, then render it. Clips already filmed are reused; add `--fresh` after changing the game:
```sh
node tools/reels/make.mjs parece-facil-garantido --stills 1.5,8,20
node tools/reels/make.mjs parece-facil-garantido
```
The videos carry the original recordings: check the music rights before posting.

### 4. Rebuild a single song
Requires local master audio under `songs/` plus Python/Demucs and FFmpeg (see [`docs/CONTENT.md`](../docs/CONTENT.md)):
```sh
npm run songs -- --only garantido-perrecheologia
```
