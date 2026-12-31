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
| App shell & screens | [main.js](../src/main.js), [ScreenNav.js](../src/ui/ScreenNav.js), [BoiArt.js](../src/ui/BoiArt.js), [index.html](../index.html), [styles.css](../src/styles.css) | Boot, song selection, settings, screen transitions and keyboard/gamepad focus. `BoiArt.js` draws the emblems, bands, plaques and icons and installs them as CSS custom properties; the bois, motocars, stands and logo are pictures in `public/models`. |
| Chart loading | [ChartLoader.js](../src/charts/ChartLoader.js) | Piece-wise tempo maps (`TempoMap`), pattern expansion, beat-to-second conversion, lyric line assembly, and playability validation. |
| Gameplay | [Game.js](../src/game/Game.js), [Judge.js](../src/game/Judge.js), [Scoring.js](../src/game/Scoring.js), [Curinga.js](../src/game/Curinga.js), [Haptics.js](../src/game/Haptics.js) | Run state machine, hit windows & thumb assist, score/combo/Galera meter, Curinga wildcard cues & flourishes, and device/gamepad haptics. |
| Audio | [AudioEngine.js](../src/audio/AudioEngine.js), [Conductor.js](../src/audio/Conductor.js), [MusicDirector.js](../src/audio/MusicDirector.js), [dsp.js](../src/audio/dsp.js) | Web Audio mix graph, stem streaming, PLL audio-clock synchronization, section transition cues, and procedural percussion synthesis. |
| Input | [TouchInput.js](../src/input/TouchInput.js), [GamepadInput.js](../src/input/GamepadInput.js) | Lowest-latency pointer, touch, keyboard, and gamepad gameplay events timestamped on `event.timeStamp`. |
| Rendering & stage | [Stage.js](../src/render/Stage.js), [PostFX.js](../src/render/PostFX.js), [Themes.js](../src/render/Themes.js), [layout.js](../src/render/layout.js), [geometry.js](../src/render/geometry.js), [shaders.js](../src/render/shaders.js), [toon.js](../src/render/toon.js), [manifest.js](../src/render/manifest.js) | WebGLRenderer, camera shake/drift, ink + glow composite, the toon palette and lighting shared with Motocar Parintins, loading of the baked models, boi palettes, shared world-space layout, and indexed multi-instance quad geometry baking. |
| Scene renderables | [Arena.js](../src/render/Arena.js), [ArenaBackdrop.js](../src/render/ArenaBackdrop.js), [ArenaCrowd.js](../src/render/ArenaCrowd.js), [ArenaStands.js](../src/render/ArenaStands.js), [ArenaShow.js](../src/render/ArenaShow.js), [ArenaFloor.js](../src/render/ArenaFloor.js), [Ribbons.js](../src/render/Ribbons.js), [Boi.js](../src/render/Boi.js), [Motocars.js](../src/render/Motocars.js), [Highway.js](../src/render/Highway.js), [Notes.js](../src/render/Notes.js), [CuringaGate.js](../src/render/CuringaGate.js), [Particles.js](../src/render/Particles.js), [ShockRings.js](../src/render/ShockRings.js) | Motocar's Bumbódromo: festival stage, stands, sponsor boards, painted floor and crowd; the dancing boi, two motocars, the street with its drums, GPU-driven notes/holds/cues, and comic hit effects. |
| Overlays & calibration | [HUD.js](../src/ui/HUD.js), [LyricBar.js](../src/ui/LyricBar.js), [TimingReport.js](../src/ui/TimingReport.js), [LatencyCalibration.js](../src/ui/LatencyCalibration.js), [ResultShare.js](../src/ui/ResultShare.js) | Gameplay DOM text, 30 Hz Canvas2D gauges, karaoke lyric bar, post-run offset histogram, interactive latency calibration, and result story cards. |
| Cross-cutting & QA | [Settings.js](../src/core/Settings.js), [I18n.js](../src/core/I18n.js), [PerfMonitor.js](../src/core/PerfMonitor.js), [EventBus.js](../src/core/EventBus.js), [MathUtils.js](../src/core/MathUtils.js), [Analytics.js](../src/core/Analytics.js), [qa.js](../src/dev/qa.js) | Persistent preferences, PT/ES/EN translations, adaptive quality & frame pacing, zero-allocation event bus, math/stats helpers, optional PostHog analytics, and `window.__BM__.qa` instrumentation. |

## Scene graph and render order

All 3D objects are added once to `Stage.scene` and updated in place each frame without allocating WebGL objects mid-song:

| Render order | Component | Draw calls | Description |
| ---: | --- | ---: | --- |
| `-11` | `Boi.mesh` | 1 | Motocar's own Garantido or Caprichoso on a round two-tier stage at the end of the road (10–11k triangles), rigged and danced to the beat in the vertex shader. Drawn first so depth testing skips the backdrop behind him. |
| `-6` | `ArenaFloor.mesh` | 1 | Painted arena floor beside the road, red on the left and blue on the right: rays, lettering and stepped border. Welded to the bent highway inboard and to the seating foot outboard. |
| `-5` | `Arena.stands` | 1 | Flat-shaded tiers, aisle steps, rails, front walls, fascias and trusses ([ArenaStands.js](../src/render/ArenaStands.js)). |
| `-4` | `Arena.spots` | 1 | Hard-edged beams, fireworks and spark fountains ([ArenaShow.js](../src/render/ArenaShow.js)). |
| `-3.5` | `Ribbons.mesh` | 1 | Motocar's sponsor boards, team signs and the Motocar Parintins boards, from one art atlas. |
| `-3` | `Arena.crowd` | 1 | Motocar's people as inked sprites, single fans near the road and clusters further off, tinted per person and packed far to near for the current screen ([ArenaCrowd.js](../src/render/ArenaCrowd.js)). Only the playing boi's half stands, waves and jumps; the rival half uses the seated frames and ignores the beat. |
| `0` | `Highway.mesh` | 1 | A Parintins street in six strips: asphalt with patches and seams, worn cream lane lines, painted kerbs, and the four surdos. Whatever only varies along the road is computed per vertex; everything flat draws its own ink. |
| `0.5` | `Arena.backdrop` | 1 | Night sky and Motocar's festival stage (feather sun, cobra, jaguar, macaw, video walls) as cut-outs that move on the beat ([ArenaBackdrop.js](../src/render/ArenaBackdrop.js)). |
| `0.6` | `Highway.shell` | 0–1 | The big BATERIA drum (visible in BATERIA mode): contact shadow, roped shell, COURO skin and ARO hoop in one mesh. |
| `1` | `CuringaGate.mesh` | 1 | Scrolling Curinga cues: the pad's own plate and icon on a line across the road, solid gold while a tap scores. BATERIA shows a plate on each side of the notes. |
| `2` | `AmbientDust.points` | 1 | GPU-integrated paper drifting through the arena. |
| `3` | `Notes.holdMesh` | 1 | Hold and roll notes: one plain satin ribbon with a bright hem that fills with light while held. |
| `4` | `Notes.tileMesh` | 1 | Round note tokens, type glyphs, contact shadows, and hit shockwaves. |
| `6` | `ShockRings.mesh` | 0–1 | Flat impact rings cut in segments. Only live rings are submitted. |
| `8` | `Sparks.points` | 0–1 | Everything that flies: streaks, embers, hearts or stars, confetti, and fireworks, scheduled ahead by spawn time. Only the live stretch of the pool is submitted. |
| Post-FX | `PostFX` | 6 (high) / 1 (med, low) | Scene render target → glow at 1/4, 1/16, and 1/64 size in five passes (high tier) → composite: ink outlines from the depth buffer, glow, vignette, grain. |

### The toon look

Shaders write display values and the composite leaves them alone below the
highlights, so a hex in the code is the hex on screen. The scene's alpha is not
coverage but the share of ink a surface takes: opaque shaders write 1, or less for
fine detail, and transparent ones use the `VEIL` or `GLARE` blending of
[toon.js](../src/render/toon.js). Anything flat on the road has no depth step, so it
draws its own lines.

### Models from Motocar Parintins

[public/models](../public/models) is generated by `npm run models` from a checkout of
the sister game (`MOTOCAR_DIR`, by default `../parintins-motocar-3d`), which is only
read. The scripts are in [tools/motocar](../tools/motocar). `loadModels()` fetches the
files of [manifest.js](../src/render/manifest.js) before the scene is built, and the
build adds the whole folder to the service worker's precache.

## Timing and audio

The Conductor follows `AudioContext.currentTime` and interpolates between audio
updates. Input timestamps are converted into song time, accounting for output
latency and the player's calibration offset. Do not replace this with elapsed
animation frames or a separate timer.

Songs play as synchronized backing and drum stems. Gameplay gates the drum
stem and adds hit feedback; it does not synthesize a replacement recording.
MusicDirector schedules section effects, not the song arrangement.

At startup `dsp.js` renders a seeded sample bank at the context sample rate.
The drums use decaying head and rim resonances and go to the lane panners
in mono, so a pan cannot sum two correlated attacks. A fixed trim after the
panners compensates for that change without boosting the drum stem. Gameplay
strokes cycle through small playback-rate offsets; calibration and count-in
rates stay fixed.
Stereo effects carry early reflections with opposite signs on the two sides,
so folding down to one speaker preserves the direct sound. The crowd bed is
a crossfaded loop of voices and noise. `audio/hei.wav` and the takes in
`audio/apito.wav` are real recordings and replace their synthesized stand-ins
only if they decode successfully.

The beats of a chart start with the file, not with the music. Notes are placed
where they were heard, so they do not depend on it: `tools/chart-from-midi.mjs`
adds the 51 ms by which the transcription dates every stroke early. What is played
or danced on the beat (the apito, the HEI, the crowd, the bois and the beat lines
of the road) goes by `cue.bar` and
`chart.feltBeat`, measured from the recording by `tools/bar-lines.mjs`.

## Records and challenges

[Records.js](../src/core/Records.js) keeps the best score and the best mark of
every chart on the device, separately for each difficulty and mode, because
those scores do not compare. Failed and autoplayed runs are not recorded, and
neither are assisted ones, which get no challenge link either: a run is assisted
if it ever had the wider hit windows on, or if show mode kept it alive after the
crowd went cold.

A slip (a miss, a stray tap or a hold let go) resets the combo. On hard it also
resets the multiplier and the wildcard; on normal the multiplier only goes down
one step. `Scoring.climb` is where the multiplier stands, `Scoring.combo` the
hits in a row.

[Challenge.js](../src/core/Challenge.js) puts a run in a link,
`?desafio=<song id>.<difficulty>.<mode>.<score>`. Opening one shows an
invitation before the title; accepting it selects the same chart and mode, and
the results say whether the score was beaten. Nothing verifies the score, so a
link must never feed a public ranking. Song ids are part of links already
shared: do not rename them. Chats preview the link with `public/share.jpg`,
baked by `tools/motocar/bake-menu.mjs card`.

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