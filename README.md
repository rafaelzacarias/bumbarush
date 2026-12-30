# Bumba Rush

A mobile-first 3D rhythm game inspired by the Parintins festival. Choose
Garantido or Caprichoso, play along with toadas, and keep the crowd engaged.
The game supports touch, keyboard, and gamepad input, with Portuguese, Spanish,
and English interfaces.

Built with JavaScript, Three.js, Web Audio, and Vite. The production app is a
progressive web app (PWA); offline availability depends on cached content.

## Screenshots

Classic mode on a wide screen, with Garantido playing. These shots use the
English interface; the game starts in Portuguese.

![Four drum lanes lead to Garantido, the white boi, between his red crowd waving flags and Caprichoso's seated blue crowd](docs/screenshots/classic.webp)

On a phone: the title screen, the song list, Marujada mode with Caprichoso, and
the results.

<p align="center">
  <img src="docs/screenshots/title.webp" width="23%" alt="Title screen split between Garantido in red and Caprichoso in blue">
  <img src="docs/screenshots/songs.webp" width="23%" alt="Caprichoso's song list with Hard and Marujada selected">
  <img src="docs/screenshots/marujada.webp" width="23%" alt="One big drum with a long note being held and whistle wildcards coming down the road">
  <img src="docs/screenshots/results.webp" width="23%" alt="Results with a 9.9 grade, the score, a new record and the hit counts">
</p>

## Run locally

Use Node.js 20 (the CI version) and npm. From the repository root:

```sh
npm ci
npm run dev
```

Open `http://localhost:5174`, or the URL printed by Vite if that port is busy.
The dev server also exposes a network URL for testing on a phone on the same
network. Use HTTPS for service workers and other secure-context features on a
phone; plain LAN HTTP is only a gameplay preview.

Audio stems and charts under [public/](public/) are included in the repository.
Python and audio-processing tools are not needed to run or build the game.
Analytics configuration is optional; see [ANALYTICS.md](ANALYTICS.md).

## Build and test

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the static app into `dist/`. |
| `npm run preview` | Serve an existing production build locally. |
| `npm test` | Run the performance-harness and benchmark-score unit tests. |
| `npm run check` | Run unit tests and the full mobile performance gate. |

Install the benchmark browser before running the full gate:

```sh
npx playwright-core install --with-deps chromium
npm run check
```

The automated gate detects relative performance regressions. It does not
measure physical iPhone FPS. See [PERFORMANCE.md](PERFORMANCE.md) for the
benchmark protocol and visual smoke checks.

## Documentation

| Guide | Use it to |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Make and verify a change. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Find module ownership and runtime contracts. |
| [docs/CONTENT.md](docs/CONTENT.md) | Add songs, edit lyrics, and rebuild playable assets. |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deploy the app and verify offline updates. |
| [PERFORMANCE.md](PERFORMANCE.md) | Run benchmarks and visual checks. |
| [ANALYTICS.md](ANALYTICS.md) | Configure analytics and interpret events. |

## Project layout

| Path | Contents |
| --- | --- |
| [src/](src/) | Gameplay, rendering, audio, input, and UI modules. |
| [index.html](index.html) | App shell and screen markup. |
| [public/](public/) | Shipped audio, charts, fonts, manifest, and service worker. |
| [songs/](songs/) | Song manifest, lyric sources, and local source recordings. |
| [tools/](tools/) | Content generation and verification tools (see [tools/README.md](tools/README.md)). |
| [tests/](tests/) | Node.js unit tests. |
| [trailer/tools/README.md](trailer/tools/README.md) | Trailer capture and encoding workflow. |

## Content and rights

Source recordings and separation intermediates are local, ignored files;
playable stems and generated charts are versioned. A repository checkout does
not grant permission to redistribute music or other third-party assets. Confirm
the applicable rights before publishing or reusing them.

The apito is cut from [sambawhistle3.wav](https://freesound.org/people/reinsamba/sounds/34602/)
by reinsamba, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its
author has to stay credited here and in the settings screen.