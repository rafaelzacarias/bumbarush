# Bumbá Rush Trailer Kit

Reproducible capture and edit tools for the vertical Bumbá Rush trailers.

## Outputs

- `trailer/bumba-rush-trailer.mp4`: 20.93-second cut
- `trailer/bumba-rush-trailer-30s.mp4`: exact 30-second cut
- `trailer/bumba-rush-trailer-40s-classico-marujada-batucada.mp4`: exact 40-second cut alternating CLÁSSICO with MARUJADA or BATUCADA according to the boi

All are 1080×1920, H.264/AAC, constant 60 fps. The game, HUD, live karaoke, and game audio are captured from the running app.

## Rebuild The Mixed-Mode 40s Trailer

With the app running at `http://127.0.0.1:4173/`:

```sh
cd trailer/tools
node make-overlays.mjs
TRAILER_CLIPS_FILE=clips-mixed-40s.json node capture.mjs
zsh encode-40s-mixed.sh
```

The dedicated manifest uses unique `mix-*` raw filenames and alternates four CLÁSSICO clips with four percussion-mode clips. Garantido is labelled BATUCADA and Caprichoso is labelled MARUJADA.

## Requirements

- Node.js
- FFmpeg and FFprobe
- Chromium installed by Playwright, or `CHROMIUM_PATH` pointing to Chromium
- The Bumbá Rush dev server running at `http://127.0.0.1:4173/`

Install Chromium if needed:

```sh
cd trailer/tools
npm install
npx playwright install chromium
```

## Rebuild Both Trailers

In terminal 1, from the repository root:

```sh
npm run dev -- --host 127.0.0.1 --port 4173
```

In terminal 2:

```sh
zsh trailer/tools/build-all.sh
```

Use a different server or browser binary with:

```sh
TRAILER_URL=http://127.0.0.1:5173/ \
CHROMIUM_PATH=/path/to/Chromium \
zsh trailer/tools/build-all.sh
```

Intermediates are written to `trailer/tools/work/` and ignored by Git.

## Capture Individual Clips

Edit `clips.json` to choose:

- song ID
- normal or hard chart
- seek time
- capture duration
- starting combo and Galera level
- whether the synchronized crowd chant is active

Capture one clip:

```sh
cd trailer/tools
CLIP=06-cap-yurupari node capture.mjs
```

Capture a two-second pipeline probe:

```sh
CLIP=probe node capture.mjs
```

Capture every entry:

```sh
node capture.mjs
```

The recorder builds one 1080×1920 composite canvas from:

1. the WebGL arena,
2. the HUD canvas,
3. current and next karaoke lines,
4. the Web Audio master bus.

It uses a headed GPU-backed Chromium because hidden/headless browser pages can throttle animation timing.

## Change Text, Colors, or Aesthetic

Edit `make-overlays.mjs`, then run:

```sh
cd trailer/tools
node make-overlays.mjs
```

Color contract:

- Caprichoso scenes: yellow-green `#d8f25a`
- Garantido scenes: red `#ff5968`
- Shared escalation beats: gold `#ffce4d`
- Background scrim: near-black translucent ink
- Typeface: the game's bundled Permanent Marker font

## Change Timing or Scene Order

Edit:

- `encode-short.sh` for the 20-second cut
- `encode-30s.sh` for the exact 30-second cut

Each script trims clips, applies overlays and flash cuts, concatenates game audio, and enforces constant 60 fps.

## Delivery Validation

```sh
ffprobe -v error -count_frames \
  -select_streams v:0 \
  -show_entries stream=r_frame_rate,avg_frame_rate,nb_read_frames \
  -show_entries format=duration,size \
  -of default=nw=1 \
  trailer/bumba-rush-trailer-30s.mp4
```

Expected for the extended cut:

```text
r_frame_rate=60/1
avg_frame_rate=60/1
nb_read_frames=1800
duration=30.000000
```

Decode check:

```sh
ffmpeg -v warning -i trailer/bumba-rush-trailer-30s.mp4 -f null -
```

It should finish without decode errors.
