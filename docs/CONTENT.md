# Song Content

[Project overview](../README.md)

Use this workflow only when adding or rebuilding songs. Normal development
uses the committed assets and needs none of the audio tools below.

## Inputs and outputs

| Files | Role | Versioned? |
| --- | --- | --- |
| [songs/songs.json](../songs/songs.json) | Authored song manifest. | Yes |
| [songs/lyrics/](../songs/lyrics/) | Authored, timed lyric lines. | Yes |
| Recordings and separated audio under [songs/](../songs/) | Pipeline inputs and intermediates. | No |
| [generated_midi/](../generated_midi/) | Transcribed MIDI. | Yes |
| [public/charts/](../public/charts/) | Normal and hard charts. | Yes |
| [public/audio/](../public/audio/) | Playable drum and backing stems. | Yes |
| [public/songs.json](../public/songs.json) | Runtime catalogue built from available outputs. | Yes |

Keep metadata changes in the source manifest, not only in generated files.
Confirm permission to use and distribute recordings and lyrics before adding them.

## Tool prerequisites

[build-songs.mjs](../tools/build-songs.mjs) currently calls Demucs with `-d mps`.
Re-separation therefore requires an Apple Silicon Mac with working PyTorch MPS
support. CPU/CUDA selection is not exposed as a command-line option.

Install Python 3, FFmpeg (including the `libmp3lame` encoder), then create the
virtual environment at the path expected by the builder:

```sh
python3 -m venv .venv-demucs
.venv-demucs/bin/pip install demucs numpy
```

FFmpeg must be on `PATH`. The first Demucs run may download model weights.
The Python dependencies are not pinned by the npm lockfile.

## Add or update a song

1. Put the authorized master recording under the appropriate boi directory in
   [songs/](../songs/) and add an entry to the source manifest.
2. Set a unique, stable `id`, `side` (`garantido` or `caprichoso`), `source`
   path relative to the repository root, and `title`.
3. Add `subtitle`, `vocals` (performers), `credits` (songwriters), `lyrics`
   (path), and `scrollBase` as needed. Optional `bpm`, `bpmMin`, and `bpmMax`
   constrain transcription tempo.
4. Run the targeted build from the repository root, replacing the example ID
   with the manifest entry being changed:

```sh
npm run songs -- --only garantido-perrecheologia
```

The builder separates audio, transcribes MIDI, generates both difficulties,
encodes shipped stems, stamps charts with `audioV`, and rebuilds the catalogue.
Even a targeted run rebuilds the index from all existing song outputs.

Lyric files are arrays of `{ "time": 5.54, "text": "First sung line" }`.
Times are seconds from the master recording's start, not beat numbers. Keep
lines ordered and aligned with that exact recording.

## Rebuild controls

| Command | Behavior |
| --- | --- |
| `npm run songs` | Process all manifest entries; reuse newer stems and MIDI. |
| `npm run songs -- --only <id> --force-midi` | Re-transcribe one song, including changed tempo constraints. |
| `npm run songs:force` | Force stem separation and MIDI transcription for all available masters. |

Missing masters produce a warning and are skipped, not a failing exit code.
Read the output and inspect the generated catalogue; command success alone
does not prove that the requested song was built. Charts and shipped MP3s are
rewritten for each processed song even when stems and MIDI are cached.

## Verify before publishing

- Review generated MIDI, both charts, both MP3s, and the runtime index together.
- Keep matching `audioV` stamps across difficulties. The audio cache uses this
  hash to distinguish a new recording from an older file with the same name.
- Play normal and hard in both styles. Check timing, lyrics, credits, holds,
  swipes, and Curinga cues against the recording.
- Run `npm run check`. Its fixed fixtures do not automatically play every song;
  manually verify changed content as well.
- Follow the [cache update checklist](DEPLOYMENT.md#cache-and-update-policy)
  when shipping a catalogue change. Do not add local masters, raw separated
  audio, or the Python environment to the commit.