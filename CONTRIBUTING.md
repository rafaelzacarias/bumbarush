# Contributing

Start with the [README](README.md) for local setup and the
[architecture guide](docs/ARCHITECTURE.md) to locate the code responsible for a change.

## Development workflow

1. Make a focused change in the owning module. Preserve unrelated work and
   avoid editing generated song assets independently of their inputs.
2. Add or update tests appropriate to the behavior, and update documentation
   when commands, configuration, or user workflows change.
3. Run the relevant checks below before submitting the change.
4. Summarize the behavior change, verification results, and any untested device
   requirements. Include screenshots for visual changes.

## Code conventions

- Follow the existing JavaScript ES-module style and reuse local utilities.
- Keep the audio clock authoritative for playback, visuals, and judgment.
- Avoid allocations, synchronous layout reads, or extra animation loops in
  frequently called gameplay paths. Animate UI with transforms and opacity.
- Use [I18n.js](src/core/I18n.js) for visible copy and update PT, ES, and EN.
  Preserve boi names and the terms Batucada, Marujada, and boi contrario.
- Bundle runtime fonts and assets locally. Do not add CDN dependencies to
  offline gameplay.
- Keep credentials and private source recordings out of version control.
  All `VITE_*` values are browser-visible build configuration, not secrets.

## Verification

| Change | Required checks |
| --- | --- |
| Documentation only | Resolve relative links and check examples against scripts and source. |
| App code or shipped assets | `npm run check`, plus behavior-specific verification. |
| HUD or controls | Run [visual smoke checks](PERFORMANCE.md#hud-visual-smoke-check); inspect screenshots. |
| Song content | Follow the [content checklist](docs/CONTENT.md#verify-before-publishing). |
| Cache or deployment | Test an online update and a cached song offline in a production build. |

`npm test` currently covers the performance harness and benchmark scoring,
not the entire game. `npm run check` also runs four fixed mobile performance
fixtures; neither command substitutes for testing the behavior being changed.

For gameplay changes, verify both bois, normal and hard difficulties, and
Classic and Batucada/Marujada styles. For layout changes, include narrow portrait
and short landscape viewports, enlarged controls, and reduced motion. Test
pause, resume, retry, and song switching when their state is affected.

Do not promote the performance baseline merely to bypass a failure. Physical
iPhone performance must be checked on-device; export a report from the settings
screen when investigating pacing, audio, or sustained performance.

## Files to include

Commit source and intended generated content together. Do not include
`node_modules/`, `dist/`, `.perf-results/`, local environment files, source
recordings, or the Demucs environment. Existing exclusions are defined in
[.gitignore](.gitignore). For cache-sensitive changes, follow
[deployment](docs/DEPLOYMENT.md#cache-and-update-policy).