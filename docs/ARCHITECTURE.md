# Architecture

[Project overview](../README.md)

Bumba Rush is a static browser application. Gameplay runs locally; no backend
is required. Optional analytics are the only configured external service.

## Runtime flow

1. [src/main.js](../src/main.js) initializes the game, audio, translations,
   and song index, then loads normal charts and warms the renderer.
2. The player selects a boi, song, difficulty, and play style. Hard charts load
   on demand. The loading screen tracks chart and audio preparation.
3. [Game](../src/game/Game.js) starts the run and coordinates input, judgment,
   scoring, audio feedback, rendering, and the HUD.
4. Pause, resume, retry, and finish update the run lifecycle. Results and
   sharing are handled by the UI.

## Ownership

| Area | Main modules | Responsibility |
| --- | --- | --- |
| App shell & screens | [main.js](../src/main.js), [ScreenNav.js](../src/ui/ScreenNav.js), [BoiArt.js](../src/ui/BoiArt.js), [index.html](../index.html), [styles.css](../src/styles.css) | Boot, song selection, settings, screen transitions and keyboard/gamepad focus. `BoiArt.js` holds the one drawing of each boi, used by the menus, the share card's river scene and the app icon, and installs it with the emblems, plaques and icons as CSS custom properties. |
| Chart loading | [ChartLoader.js](../src/charts/ChartLoader.js) | Piece-wise tempo maps (`TempoMap`), pattern expansion, beat-to-second conversion, lyric line assembly, and playability validation. |
| Gameplay | [Game.js](../src/game/Game.js), [Judge.js](../src/game/Judge.js), [Scoring.js](../src/game/Scoring.js), [Curinga.js](../src/game/Curinga.js), [Haptics.js](../src/game/Haptics.js) | Run state machine, hit windows & thumb assist, score/combo/Galera meter, Curinga wildcard cues & flourishes, and device/gamepad haptics. |
| Audio | [AudioEngine.js](../src/audio/AudioEngine.js), [Conductor.js](../src/audio/Conductor.js), [MusicDirector.js](../src/audio/MusicDirector.js), [dsp.js](../src/audio/dsp.js) | Web Audio mix graph, stem streaming, PLL audio-clock synchronization, section transition cues, and procedural percussion synthesis. |
| Input | [TouchInput.js](../src/input/TouchInput.js), [GamepadInput.js](../src/input/GamepadInput.js) | Lowest-latency pointer, touch, keyboard, and gamepad gameplay events timestamped on `event.timeStamp`. |
| Rendering & stage | [Stage.js](../src/render/Stage.js), [PostFX.js](../src/render/PostFX.js), [Themes.js](../src/render/Themes.js), [layout.js](../src/render/layout.js), [geometry.js](../src/render/geometry.js), [shaders.js](../src/render/shaders.js) | WebGLRenderer, camera shake/drift, glow + filmic composite, boi palettes, shared world-space layout, and indexed multi-instance quad geometry baking. |
| Scene renderables | [Arena.js](../src/render/Arena.js), [ArenaBackdrop.js](../src/render/ArenaBackdrop.js), [ArenaCrowd.js](../src/render/ArenaCrowd.js), [ArenaMasks.js](../src/render/ArenaMasks.js), [ArenaFloor.js](../src/render/ArenaFloor.js), [Ribbons.js](../src/render/Ribbons.js), [Boi.js](../src/render/Boi.js), [Highway.js](../src/render/Highway.js), [Notes.js](../src/render/Notes.js), [CuringaGate.js](../src/render/CuringaGate.js), [Particles.js](../src/render/Particles.js), [ShockRings.js](../src/render/ShockRings.js) | Procedural Bumbódromo stadium, painted arena floor, LED boards & name signs, giant festival boi, drum highway, GPU-driven notes/holds/cues, sparks/embers, and impact shockwaves. |
| Overlays & calibration | [HUD.js](../src/ui/HUD.js), [LyricBar.js](../src/ui/LyricBar.js), [TimingReport.js](../src/ui/TimingReport.js), [LatencyCalibration.js](../src/ui/LatencyCalibration.js), [ResultShare.js](../src/ui/ResultShare.js) | Gameplay DOM text, 30 Hz Canvas2D gauges, karaoke lyric bar, post-run offset histogram, interactive latency calibration, and result story cards. |
| Cross-cutting & QA | [Settings.js](../src/core/Settings.js), [I18n.js](../src/core/I18n.js), [PerfMonitor.js](../src/core/PerfMonitor.js), [EventBus.js](../src/core/EventBus.js), [MathUtils.js](../src/core/MathUtils.js), [Analytics.js](../src/core/Analytics.js), [qa.js](../src/dev/qa.js) | Persistent preferences, PT/ES/EN translations, adaptive quality & frame pacing, zero-allocation event bus, math/stats helpers, optional PostHog analytics, and `window.__BM__.qa` instrumentation. |

## Scene graph and render order

All 3D objects are added once to `Stage.scene` and updated in place each frame without allocating WebGL objects mid-song:

| Render order | Component | Draw calls | Description |
| ---: | --- | ---: | --- |
| `-11` | `Boi.mesh` | 1 | Giant festival ox on its stage at the end of the road, sculpted after the real bois down to the dancer's legs under the skirt: one opaque lofted mesh (3,388 triangles) with baked occlusion, painted and danced to the beat in the shader. Drawn first so depth testing skips the backdrop behind it. |
| `-6` | `ArenaFloor.mesh` | 1 | Arena floor beside the road: woven painted border, then earth and confetti (Garantido) or a wet floor mirroring the boards (Caprichoso). Welded to the bent highway inboard and to the seating foot outboard; light rolls in on the beat. |
| `-5` | `Arena.stands` | 1 | Raked terraces, kickboards, parapets, and draped roofs on both sides. |
| `-4` | `Arena.spots` | 1 | Six soft additive light beams that swing on the beat. |
| `-3.5` | `Ribbons.mesh` | 1 | LED boards along both stands and the far end, plus the GARANTIDO / CAPRICHOSO name signs either side of the boi, sized for the screen in the shader. One painted atlas holds both bois' art, so changing side only moves uniforms. |
| `-3` | `Arena.crowd` | 1 | Spectators, seven-person clusters, ridge masts, and big flags, cut from one 512 px mask atlas and packed far to near for the current screen ([ArenaCrowd.js](../src/render/ArenaCrowd.js)). Only the playing boi's half stands, waves and jumps; the rival half uses the seated frames and ignores the beat. |
| `0` | `Highway.mesh` | 1 | Lacquered (Garantido) or night-glass (Caprichoso) road in six strips: four lanes with dividers, beat lines and strike light, two inlaid shoulders with beaded rails, and the four painted festival drums. Whatever only varies along the road is computed per vertex. |
| `0.5` | `Arena.backdrop` | 1 | Sky, treeline, arches, floodlights, and end terrace, painted per boi into a mask texture at boot or when the screen changes shape ([ArenaBackdrop.js](../src/render/ArenaBackdrop.js)). Drawn last of the opaque meshes so early-Z skips what the road and stands cover. |
| `0.6` | `Highway.shell` | 0–1 | The big BATERIA drum (visible in BATERIA mode): contact shadow, roped shell, COURO skin and ARO hoop in one mesh. |
| `1` | `CuringaGate.mesh` | 1 | Scrolling Curinga cues: the pad's own plate and icon on a line across the road, solid gold while a tap scores. BATERIA shows a plate on each side of the notes. |
| `2` | `AmbientDust.points` | 1 | GPU-integrated rising embers (Garantido) or falling star dust (Caprichoso). |
| `3` | `Notes.holdMesh` | 1 | Hold and roll notes: one plain satin ribbon with a bright hem that fills with light while held. |
| `4` | `Notes.tileMesh` | 1 | Round note tokens, type glyphs, contact shadows, and hit shockwaves. |
| `6` | `ShockRings.mesh` | 0–1 | Impact waves: strips that hug the wavefront, ember tongues (Garantido) or a cut octagon (Caprichoso). Only live rings are submitted. |
| `8` | `Sparks.points` | 0–1 | Everything that flies: streaks, embers, hearts or stars, confetti, and fireworks, scheduled ahead by spawn time. Only the live stretch of the pool is submitted. |
| Post-FX | `PostFX` | 6 (high) / 1 (med, low) | Scene render target → glow at 1/4, 1/16, and 1/64 size in five passes (high tier) → composite: glow, vignette, filmic tone curve, split tone, highlight desaturation, and 24 Hz grain. |

## Timing and audio

The Conductor follows `AudioContext.currentTime` and interpolates between audio
updates. Input timestamps are converted into song time, accounting for output
latency and the player's calibration offset. Do not replace this with elapsed
animation frames or a separate timer.

Songs play as synchronized backing and drum stems. Gameplay gates the drum
stem and adds hit feedback; it does not synthesize a replacement recording.
MusicDirector schedules section effects, not the song arrangement.

## Rendering and UI contracts

- One game loop coordinates updates. PerfMonitor manages quality and frame
  pacing; feature code should not introduce independent animation loops.
- Shared dimensions in [layout.js](../src/render/layout.js) keep visible note
  targets and hit mapping consistent. Verify both play styles after changing them.
- The HUD uses DOM text and capped-rate Canvas2D gauges. Avoid per-frame DOM
  allocation and synchronous layout reads in input or animation handlers.
- Use [I18n.js](../src/core/I18n.js) for player-facing text. The internal
  `bateria` identifier is displayed as Batucada or Marujada according to the boi.
- Keep runtime assets local for offline use. Cache rules are documented in
  [deployment](DEPLOYMENT.md).

## Data boundaries

[songs/songs.json](../songs/songs.json) is the source manifest;
[public/songs.json](../public/songs.json) is the generated runtime index.
The app consumes generated charts and audio from [public/](../public/), not
the local master recordings. See [content generation](CONTENT.md) for the
build pipeline and [performance](../PERFORMANCE.md) for verification.