# Mobile Performance Gate

[Project overview](README.md)

The performance suite answers one question before a feature ships: did this commit make the mobile game materially more expensive?

## Standard profile

Every scored run uses the same browser scenario:

- viewport: 390 x 844 CSS pixels
- browser device pixel ratio: 2
- renderer: Chromium SwiftShader
- samples: 3 fresh pages per fixture
- measurement: 45 frames per synchronized sample

| Fixture | Boi | Difficulty | Style | Quality | Render DPR | Bloom |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Caprichoso | Normal | Classic | High | 2 | On |
| 2 | Caprichoso | Hard | Classic | High | 2 | On |
| 3 | Garantido | Hard | Batucada | High | 2 | On |
| 4 | Garantido | Hard | Batucada | Medium | 1.5 | Off |

SwiftShader is deliberate. It makes local and GitHub-hosted runs use the same renderer class. It is not a claim about absolute iPhone FPS; the existing on-device diagnostic report remains the authority for that. This suite detects relative code regressions with a repeatable mobile-size workload.

The npm lockfile pins Playwright and its default Chromium revision. The harness
can also use an installed fallback or `CHROMIUM_PATH`. Raw frame and tick costs
are divided by an in-page CPU calibration before scoring. Reports record the
actual browser, platform, architecture, and raw timings for comparison.

## Score

The checked-in baseline is score **100**. A current run computes a weighted geometric score from lower-is-better metrics:

| Metric | Weight | Warn | Fail |
| --- | ---: | ---: | ---: |
| Classic normal frame / host calibration | 15% | +8% | +16% |
| Classic hard frame / host calibration | 15% | +8% | +16% |
| Batucada High frame / host calibration | 20% | +8% | +16% |
| Batucada Medium frame / host calibration | 15% | +10% | +20% |
| Particle-burst frame / host calibration | 15% | +10% | +20% |
| CPU tick p95 / host calibration | 10% | +10% | +20% |
| Built HTML/CSS/JS bytes | 10% | +5% | +8% |

The gate fails if:

- the aggregate score falls below 92;
- any metric crosses its fail threshold;
- renderer resources exceed their checked allowance; or
- a correctness invariant fails (wrong viewport/DPR/fixture, browser error, WebGL context loss, resource growth during a sample, or invalid measurements).

Real rAF cadence can be collected by setting `PERF_CADENCE_MS`, but is advisory only. Hidden/headless browser scheduling makes it unsuitable for a hard automated gate; synchronized `readPixels` frame costs are the scored GPU measurement.

## Commands

After `npm ci`, install Chromium with `npx playwright-core install --with-deps chromium`.

```sh
# Fast deterministic unit tests for score and gate behavior
npm test

# Build, benchmark, compare with baseline, and emit reports
npm run test:perf

# Fast local smoke comparison (diagnostic only; CI never uses it)
npm run perf:quick

# Unit tests plus the full mobile gate
npm run check

# Accept the current implementation as the new score-100 baseline
npm run perf:baseline
```

Use `npm run perf:baseline` only after reviewing an intentional performance tradeoff or verified optimization. Never update the baseline merely to make a failing commit pass.

For an interactive GPU-backed diagnostic run, set `PERF_HEADED=1`. For a different browser binary, set `CHROMIUM_PATH=/absolute/path/to/chromium`.

## HUD visual smoke check

Start a dev server at the smoke test's default URL in one terminal:

```sh
npm run dev -- --port 5184 --strictPort
```

In another terminal, run:

```sh
node tools/ui-smoke.mjs
```

This captures both bois and play styles at 320x568, 390x844, 844x390, and
1440x900. It checks real pause/resume taps, seven-digit score fitting, HUD
separation, the solid-gold Curinga cue, reduced-motion feedback, browser errors,
and nonblank WebGL pixels. Screenshots and a JSON report go to `.perf-results/ui`.
These are layout and interaction checks, not an iPhone FPS measurement.

Set `UI_URL` for another server, `UI_OUTPUT_DIR` for another artifact directory,
or `CHROMIUM_PATH` for a browser binary. The default is headed Chromium; set
`UI_HEADLESS=1` on CI. To capture a previous CSS revision without modifying the
working tree, set `UI_BEFORE=1 UI_BASE_REF=<commit> UI_OUTPUT_DIR=.perf-results/ui-before`.

## Graphics comparison

With the same dev server running, run `node tools/graphics-check.mjs` from the
repository root. It captures 30 fixed-time states across both bois and styles,
all quality tiers, portrait, landscape, and desktop. Checks cover shader errors,
visible and moving notes, highlight clipping, and note/background separation.
The contrast metric uses displayed pixel luminance; it is not a WCAG ratio.

Set `GRAPHICS_REFERENCE_URL` to a separately served original build for paired
captures and exact checks on camera projection, draw calls, triangles, textures,
geometries, programs, and framebuffer size. This is an art/correctness check,
not a timing benchmark. Outputs are under `.perf-results/graphics`.

Overrides: `GRAPHICS_URL` (default `http://localhost:5184`), `GRAPHICS_OUTPUT`,
`GRAPHICS_FIXTURE` (for example, `caprichoso-classic`), `CHROMIUM_PATH`, and
`GRAPHICS_HEADLESS=1` for CI. Use the performance gate separately for timing.

## Reports

Each run writes:

```text
.perf-results/<commit>.json
.perf-results/<commit>.md
.perf-results/latest.json
.perf-results/latest.md
```

The directory is ignored locally. GitHub Actions uploads it as `mobile-performance-<full-sha>` and writes the Markdown report to the workflow summary, providing a per-commit history for 90 days.

The JSON includes raw fixture costs, normalized score metrics, bundle inventory, renderer resources, advisory cadence, environment/profile data, and every invariant result.
It also retains each individual sample and its normalized ratio. A run is invalid if full or burst ratios within one fixture spread by more than 20%; noisy measurements cannot become a baseline or pass the gate.

## CI policy

- Pull requests and pushes outside `main`/`master` run the [performance workflow](.github/workflows/performance.yml).
- Main/master deployment runs the same gate before uploading the Pages artifact.
- A failed performance gate blocks deployment.
- Workflow runs are queued rather than cancelled, so each pushed commit gets a report.

## Baseline provenance

The [baseline](performance/mobile-baseline.json) records the source commit,
browser/profile, sample count, raw fixture medians, bundle sizes, resources, and
invariants used to establish score 100.
