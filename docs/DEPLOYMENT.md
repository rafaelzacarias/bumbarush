# Deployment and Offline Use

[Project overview](../README.md)

The app builds to static files and needs no application server. Serve the
production build over HTTPS for service workers and secure browser features.

## Local production preview

```sh
npm run build
npm run preview
```

Open the URL printed by Vite. Unlike the development server, a production
build registers [public/sw.js](../public/sw.js). Test offline behavior here
or on an HTTPS staging deployment, not against `npm run dev`.

## GitHub Pages

The [deploy workflow](../.github/workflows/deploy.yml) runs on pushes to
`main` or `master`, and supports manual dispatch. Configure repository Pages
to use GitHub Actions.

The workflow installs Node.js 20 and Chromium, runs unit tests and the mobile
performance gate, then uploads `dist/` and deploys it. Failed build or test steps
block deployment. Performance reports are retained for 90 days.

Pull requests and other branch pushes run the separate
[performance workflow](../.github/workflows/performance.yml), without deployment.
Both workflows queue runs rather than cancelling an in-progress run.

## Build configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_BUILD_ID` | Visible build identifier, truncated to seven characters. | `GITHUB_SHA`, then `dev`. |
| `VITE_BUILD_DATE` | Visible build date. | Current UTC date. |
| `VITE_POSTHOG_KEY` | Optional public analytics project token. | Analytics disabled when absent. |
| `VITE_POSTHOG_HOST` | Analytics ingestion host for the project region. | `https://eu.i.posthog.com` (EU). |
| `VITE_POSTHOG_ENABLE_DEV` | Explicit local analytics opt-in. | Disabled unless `true`. |

Set analytics values as GitHub repository Actions variables for the existing
deploy workflow. Local overrides belong in the ignored `.env.local` file.
Configuration is embedded at build time; rebuild after changing it. Never use
`VITE_*` for personal API keys or secrets.

The package version and relative asset base are defined through
[vite.config.js](../vite.config.js). Keep the full contents of `dist/` together
when deploying to another static host; do not publish source files in its place.

## Cache and update policy

| Resource | Policy |
| --- | --- |
| App shell, bundled assets, fonts, chant, and charts | Precache attempted during worker installation. |
| Navigation, charts, and song index | Network first; cached fallback on network failure. |
| MP3 song stems | Cache first after the first fetch; not precached. |
| Other same-origin assets | Cache first. |

Bump `VERSION` in [public/sw.js](../public/sw.js) for shell or catalogue
changes. Activation removes old shell caches but preserves the separate audio
cache. Changed recordings keep their filenames and use the generated `audioV`
query stamp; the worker removes older cached versions of the same stem.

Before release, load a song online, let both stems finish loading, then verify
it offline with the worker controlling the page. Also check a returning player
can receive updated charts and audio. A first visit, an uncached song, failed
precaching, or browser storage eviction can leave content unavailable offline.