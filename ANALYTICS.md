# Bumba Rush Analytics

[Project overview](README.md)

Bumba Rush uses optional PostHog product analytics. The integration is
manual: autocapture, person profiles, session replay, surveys, pageviews, and
GeoIP enrichment are disabled, and Do Not Track is respected. The SDK uses
localStorage persistence; disabling person profiles does not make collection
identifier-free.

## Configuration

Use [.env.example](.env.example) as the template for an ignored `.env.local`.
Set the public project token and the host for your project's region:

```env
VITE_POSTHOG_KEY=phc_your_project_token
VITE_POSTHOG_HOST=https://eu.i.posthog.com
VITE_POSTHOG_ENABLE_DEV=false
```

The project token is public by design. Never put a PostHog personal or secret
API key in a `VITE_*` variable.

With no project token, analytics do not initialize. Otherwise they run only in
production away from localhost unless `VITE_POSTHOG_ENABLE_DEV=true`. The default host is EU; use
`https://us.i.posthog.com` for a US project. Rebuild after changing these values.
Players
can disable collection in **Ajustes > Metricas anonimas de uso**. The preference
is stored locally and prevents PostHog from initializing on later loads.

## Event schema

The project is shared with Motocar Parintins. Every Bumbá Rush event carries
`game = bumbarush`; Motocar sends `game = motocar`. The [Bumbá Rush dashboard](https://us.posthog.com/project/560040/dashboard/2568014)
also includes older events without a game tag from `bumbarush.com`.

| Event | Meaning | Important properties |
| --- | --- | --- |
| `game_loaded` | Boot completed | `song_count`, `quality_tier`, `benchmark_ms`, `haptics_supported`, `audio_latency_ms` |
| `sister_game_clicked` | Outbound menu click, not a confirmed arrival | `destination_game` (`motocar`) |
| `boi_selected` | Garantido or Caprichoso selected | `side` |
| `song_selected` | A song card was pressed | `song_id`, `side`, `difficulty`, `play_style`, `hard_chart_cached` |
| `run_started` | Audio/gameplay started | `run_id`, `song_id`, `side`, `difficulty`, `play_style`, `note_count`, `song_duration_s` |
| `run_completed` | Run ended naturally or by crowd failure | `festival_score` (9.0–10.0), score/rank/accuracy/combo/counts/timing/quality fields, `play_style`, `roll_ticks` |
| `run_abandoned` | Restarted or quit during play | `run_id`, `reason`, `elapsed_s` |
| `share_requested` | Result share button pressed | song/side/difficulty/rank |
| `share_completed` | Native share or download resolved | `action` |
| `share_failed` | Story generation/share failed | song/side |
| `challenge_opened` | A challenge link was opened | `song_id`, `difficulty`, `play_style` |
| `challenge_accepted` | The invitation was accepted | `song_id`, `difficulty`, `play_style` |
| `challenge_finished` | A run of the challenged chart ended | `won`, `song_id`, `difficulty`, `play_style` |
| `challenge_shared` | "Challenge a friend" resolved | `action`, `song_id`, `play_style` |
| `calibration_completed` | Calibration applied | sample count and measured/applied offsets |
| `chart_load_failed` | Hard chart could not load | song/side/difficulty |
| `audio_unlock_failed` | Browser refused audio activation | song/side |
| `audio_load_failed` | Song stems could not load/decode | song/side/difficulty |
| `language_changed` | Language selection changed | `language` |
| `difficulty_changed` | Difficulty selection changed | `difficulty`, `side` |
| `play_style_changed` | Classic/BATERIA selection changed | `play_style`, `side` |

Every event also includes language, difficulty preference, play-style preference,
quality preference, install mode, input mode, and app version. Do not add names,
emails, raw note history, lyrics, exact touch timestamps, or other personally
identifying data.

## First dashboard

Create a dashboard named **Game health** with these insights:

1. Unique users trend: `game_loaded`.
2. Funnel: `game_loaded` -> `boi_selected` -> `song_selected` -> `run_started` -> `run_completed`.
3. Completion rate: `run_completed`, formula `failed = false` versus all completions.
4. Popular songs: `song_selected`, breakdown by `song_id`.
5. Difficulty adoption: `run_started`, breakdown by `difficulty`.
6. Boi split: `run_started`, breakdown by `side`.
7. Play-style adoption: `run_started`, breakdown by `play_style`.
8. Average `festival_score`, `accuracy_pct`, `score`, `max_combo`, and `timing_spread_ms` from `run_completed`, split by `play_style` before comparing scores.
9. Load reliability: `chart_load_failed`, `audio_unlock_failed`, and `audio_load_failed`.
10. Sharing funnel: `run_completed` -> `share_requested` -> `share_completed`.
11. Return retention: users who did `run_started`, returning to `run_started` on day 1, 7, and 30.

Useful filters are `install_mode`, `quality_tier`, `input_mode`, `language`,
`side`, `song_id`, `difficulty`, and `play_style`.

### Festival note mapping

The visible result uses a 9.0–10.0 festival-style score while
preserving the game's existing performance thresholds:

| Note | Requirement | Phrase (PT) |
| --- | --- | --- |
| `10.0` | At least 97% weighted accuracy and zero misses | FEZ HISTÓRIA |
| `9.9` | At least 94% | ARREPIOU A GALERA |
| `9.8` | At least 88% | BATUQUE FIRME |
| `9.7` | At least 78% | SEGUROU O REPIQUE |
| `9.5` | At least 65% | FALTOU LIGA |
| `9.3` | At least 50% | DESANDOU |
| `9.0` | Below 50%, or crowd failure | A GALERA ESFRIOU |

## Verification

After deploying, open `https://bumbarush.com` in a real browser, select a boi,
and start one run. In PostHog use **Activity > Live events** and look for:

```text
game_loaded
boi_selected
song_selected
run_started
```

The PostHog SDK may filter automated browsers. Verify event delivery in a
normal browser; a headless Playwright run is not proof of successful ingestion.
