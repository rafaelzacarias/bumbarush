import { clamp } from './MathUtils.js';

const KEY = 'bm.settings.v1';

const DEFAULTS = {
  audioOffsetMs: 0,     // + = notes must be hit later (audio arrives late)
  scrollSpeed: 1.0,     // highway scroll multiplier
  volume: 0.85,
  keyScale: 1.25,       // tap-target size; 1 = the original (thumb-hostile) targets
  haptics: true,
  shake: true,
  bloom: true,
  assist: true,        // snap near-boundary taps to the intended lane
  wideTiming: false,   // hit windows 40% wider; the run is marked as assisted
  noFail: false,       // a cold crowd does not end the song; assisted only if it would have
  debug: false,
  /* 'auto' lets the performance director choose and keep choosing: it picks a
     tier from a real on-device benchmark at boot, then holds the frame on a
     fixed cadence — full rate, or an even half rate if the device cannot make
     vsync — rather than letting it drift. Anything else pins the renderer
     there for good, which is still available to anyone who would rather have
     the full Bumbódromo at whatever rate their phone can manage. */
  qualityTier: 'auto',  // 'auto' | 'low' | 'med' | 'high'
  /* Bumped when a default changes in a way that has to reach players who never
     opened AJUSTES. See _migrate. */
  rev: 2,
  /* Which chart to load for a run. It is a per-run choice made on the song
     select screen, not a preference buried in AJUSTES, but it is persisted
     anyway: someone who came here for the hard charts wants the next toada
     hard too, and re-picking it before every song would be a tax on the only
     players who ever touch it. Songs that ship no hard chart fall back to
     their normal one, so this is a wish, never a guarantee. */
  difficulty: 'normal', // 'normal' | 'hard'
  playStyle: 'classic', // 'classic' | 'bateria'
  language: 'pt',       // 'pt' | 'es' | 'en'
  analytics: true,      // anonymous product events; user can disable in AJUSTES
};

export const QUALITY_TIERS = ['auto', 'low', 'med', 'high'];
export const DIFFICULTIES = ['normal', 'hard'];
export const PLAY_STYLES = ['classic', 'bateria'];
export const LANGUAGES = ['pt', 'es', 'en'];

export const KEY_SCALE_MIN = 1.0;
export const KEY_SCALE_MAX = 1.6;

class SettingsStore {
  constructor() {
    this.data = { ...DEFAULTS };
    this._load();
  }

  _load() {
    let stored = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { stored = JSON.parse(raw); Object.assign(this.data, stored); }
    } catch { /* storage blocked — run on defaults */ }
    this._migrate(stored);
    this.data.audioOffsetMs = clamp(+this.data.audioOffsetMs || 0, -300, 300);
    this.data.scrollSpeed = clamp(+this.data.scrollSpeed || 1, 0.5, 2.5);
    this.data.volume = clamp(+this.data.volume ?? 0.85, 0, 1);
    this.data.keyScale = clamp(+this.data.keyScale || DEFAULTS.keyScale, KEY_SCALE_MIN, KEY_SCALE_MAX);
    // A tier name that no longer exists would pin the renderer to undefined
    if (!QUALITY_TIERS.includes(this.data.qualityTier)) this.data.qualityTier = DEFAULTS.qualityTier;
    // Same reasoning: an unknown difficulty would be looked up in the song
    // manifest's chart table and quietly resolve to no chart at all.
    if (!DIFFICULTIES.includes(this.data.difficulty)) this.data.difficulty = 'normal';
    if (!PLAY_STYLES.includes(this.data.playStyle)) this.data.playStyle = 'classic';
    if (!LANGUAGES.includes(this.data.language)) this.data.language = 'pt';
  }

  /**
   * Carry an existing install onto a changed default.
   *
   * The graphics setting used to default to ALTA, which pinned the renderer and
   * switched the frame pacer's tier ladder off for every player who never
   * opened AJUSTES — i.e. almost all of them. Only the untouched old default is
   * moved: a stored 'med' or 'low' was a decision and stays one, and once the
   * rev is written this never runs again, so choosing ALTA today sticks.
   */
  _migrate(stored) {
    if (!stored || stored.rev >= 2) return;
    if (stored.qualityTier === 'high' || stored.qualityTier === undefined) {
      this.data.qualityTier = 'auto';
    }
    this.data.rev = 2;
    this.save();
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* noop */ }
  }

  get(k) { return this.data[k]; }

  set(k, v) {
    this.data[k] = v;
    this.save();
  }
}

export const settings = new SettingsStore();
