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
| Screens | [main.js](../src/main.js), [index.html](../index.html), [styles.css](../src/styles.css) | Navigation, settings controls, launch, and results. |
| Chart loading | [ChartLoader.js](../src/charts/ChartLoader.js) | Tempo maps, note expansion, and beat-to-second conversion. |
| Gameplay | [Game.js](../src/game/Game.js), [Judge.js](../src/game/Judge.js), [Scoring.js](../src/game/Scoring.js), [Curinga.js](../src/game/Curinga.js) | Run state, hit windows, scores, crowd meter, and special cues. |
| Audio | [AudioEngine.js](../src/audio/AudioEngine.js), [Conductor.js](../src/audio/Conductor.js), [MusicDirector.js](../src/audio/MusicDirector.js) | Stem playback, audio-clock timing, and section effects. |
| Input | [TouchInput.js](../src/input/TouchInput.js), [GamepadInput.js](../src/input/GamepadInput.js) | Pointer, keyboard, and controller events. |
| Rendering | [Stage.js](../src/render/Stage.js), [PostFX.js](../src/render/PostFX.js), [layout.js](../src/render/layout.js) | Camera, rendering pipeline, and shared note/target geometry. |
| Overlays | [HUD.js](../src/ui/HUD.js), [LyricBar.js](../src/ui/LyricBar.js), [ResultShare.js](../src/ui/ResultShare.js) | Gameplay text, Canvas2D gauges, lyrics, and share images. |
| Cross-cutting | [Settings.js](../src/core/Settings.js), [I18n.js](../src/core/I18n.js), [PerfMonitor.js](../src/core/PerfMonitor.js) | Persistent preferences, translations, adaptive quality, and diagnostics. |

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