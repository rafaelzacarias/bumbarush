import { settings } from './Settings.js';

const MAX_QUEUE = 60;
const queue = [];
let posthog = null;
let initPromise = null;
let currentRun = null;

function configured() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const allowed = (import.meta.env.PROD && !local) || import.meta.env.VITE_POSTHOG_ENABLE_DEV === 'true';
  return allowed && navigator.doNotTrack !== '1' && String(import.meta.env.VITE_POSTHOG_KEY || '').trim().startsWith('phc_');
}

function installMode() {
  if (window.matchMedia?.('(display-mode: standalone)').matches) return 'standalone';
  if (navigator.standalone) return 'ios_standalone';
  return 'browser';
}

function inputMode() {
  const pads = navigator.getGamepads?.() || [];
  if ([...pads].some((pad) => pad?.connected)) return 'gamepad';
  return window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'keyboard';
}

function commonProperties() {
  return {
    language: settings.get('language'),
    difficulty_preference: settings.get('difficulty'),
    play_style_preference: settings.get('playStyle'),
    quality_preference: settings.get('qualityTier'),
    install_mode: installMode(),
    input_mode: inputMode(),
    app_version: __APP_VERSION__,
    build_id: __BUILD_ID__,
  };
}

function flush() {
  if (!posthog || !settings.get('analytics')) return;
  while (queue.length) {
    const [event, properties] = queue.shift();
    posthog.capture(event, properties);
  }
}

export async function initAnalytics() {
  if (!configured() || !settings.get('analytics')) return false;
  if (posthog) return true;
  if (initPromise) return initPromise;

  initPromise = import('posthog-js')
    .then(({ default: client }) => new Promise((resolve) => {
      client.init(import.meta.env.VITE_POSTHOG_KEY, {
        api_host: import.meta.env.VITE_POSTHOG_HOST || 'https://eu.i.posthog.com',
        defaults: '2026-05-30',
        person_profiles: 'never',
        persistence: 'localStorage',
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
        disable_surveys: true,
        disable_external_dependency_loading: true,
        respect_dnt: true,
        before_send: (event) => {
          if (!settings.get('analytics')) return null;
          event.properties.game = 'bumbarush';
          event.properties.$geoip_disable = true;
          return event;
        },
        loaded: (loadedClient) => {
          posthog = loadedClient;
          resolve(true);
          setTimeout(flush, 0);
        },
      });
    }))
    .catch((error) => {
      console.warn('[analytics] PostHog unavailable', error);
      initPromise = null;
      return false;
    });

  return initPromise;
}

export function capture(event, properties = {}) {
  if (!settings.get('analytics') || !configured()) return;
  const payload = { ...commonProperties(), ...properties, game: 'bumbarush' };
  if (posthog) {
    posthog.capture(event, payload);
    return;
  }
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push([event, payload]);
  void initAnalytics();
}

export function setAnalyticsEnabled(enabled) {
  settings.set('analytics', !!enabled);
  if (!enabled) {
    queue.length = 0;
    posthog?.opt_out_capturing();
    return;
  }
  void initAnalytics().then((ready) => {
    if (ready && settings.get('analytics')) posthog.opt_in_capturing();
  });
}

export function beginRun(chart) {
  const runId = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  currentRun = { id: runId, startedAt: performance.now(), chartId: chart.id };
  capture('run_started', {
    run_id: runId,
    song_id: chart.id,
    side: chart.side,
    difficulty: chart.difficulty,
    play_style: chart.playStyle || settings.get('playStyle'),
    note_count: chart.notes?.length || 0,
    song_duration_s: Math.round(chart.duration || 0),
  });
  return runId;
}

export function completeRun({ failed, scoring, chart, perf }) {
  const run = currentRun?.chartId === chart?.id ? currentRun : null;
  const rank = scoring.rank();
  capture('run_completed', {
    run_id: run?.id || null,
    song_id: chart?.id,
    side: chart?.side,
    difficulty: chart?.difficulty,
    play_style: chart?.playStyle || settings.get('playStyle'),
    failed: !!failed,
    assisted: !!scoring.assisted,
    rank: failed ? '9.0' : rank.rank,
    festival_score: Number(failed ? '9.0' : rank.rank),
    score: scoring.score,
    accuracy_pct: +(scoring.accuracy * 100).toFixed(1),
    max_combo: scoring.maxCombo,
    perfect: scoring.counts[0],
    great: scoring.counts[1],
    good: scoring.counts[2],
    misses: scoring.counts[3],
    stray_taps: scoring.strays || 0,
    curinga_hits: scoring.curingaHits,
    final_galera: Math.round(scoring.galera),
    timing_spread_ms: Math.round(scoring.timingSpreadMs || 0),
    elapsed_s: run ? +((performance.now() - run.startedAt) / 1000).toFixed(1) : null,
    quality_tier: perf?.tier || null,
    roll_ticks: scoring.rollTicks || 0,
  });
  currentRun = null;
}

export function abandonRun(reason, chart = null) {
  if (!currentRun) return;
  capture('run_abandoned', {
    run_id: currentRun.id,
    song_id: chart?.id || currentRun.chartId,
    side: chart?.side || null,
    difficulty: chart?.difficulty || null,
    play_style: chart?.playStyle || settings.get('playStyle'),
    reason,
    elapsed_s: +((performance.now() - currentRun.startedAt) / 1000).toFixed(1),
  });
  currentRun = null;
}

export const analytics = {
  init: initAnalytics,
  capture,
  setEnabled: setAnalyticsEnabled,
  beginRun,
  completeRun,
  abandonRun,
  get configured() { return configured(); },
  get enabled() { return !!settings.get('analytics'); },
};
