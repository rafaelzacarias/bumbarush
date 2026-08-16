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
  debug: false,
  /* 'auto' lets the performance director choose and keep choosing. Anything
     else pins the renderer there for good — which is the only way to get the
     full Bumbódromo on a phone, since the device profile scores every iPhone
     into the bottom tier regardless of how well it actually renders. */
  qualityTier: 'high',  // 'auto' | 'low' | 'med' | 'high'
  /* Which chart to load for a run. It is a per-run choice made on the song
     select screen, not a preference buried in AJUSTES, but it is persisted
     anyway: someone who came here for the hard charts wants the next toada
     hard too, and re-picking it before every song would be a tax on the only
     players who ever touch it. Songs that ship no hard chart fall back to
     their normal one, so this is a wish, never a guarantee. */
  difficulty: 'normal', // 'normal' | 'hard'
  language: 'pt',       // 'pt' | 'es' | 'en'
  analytics: true,      // anonymous product events; user can disable in AJUSTES
};

export const QUALITY_TIERS = ['auto', 'low', 'med', 'high'];
export const DIFFICULTIES = ['normal', 'hard'];
export const LANGUAGES = ['pt', 'es', 'en'];

export const KEY_SCALE_MIN = 1.0;
export const KEY_SCALE_MAX = 1.6;

class SettingsStore {
  constructor() {
    this.data = { ...DEFAULTS };
    this._load();
  }

  _load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) Object.assign(this.data, JSON.parse(raw));
    } catch { /* storage blocked — run on defaults */ }
    this.data.audioOffsetMs = clamp(+this.data.audioOffsetMs || 0, -300, 300);
    this.data.scrollSpeed = clamp(+this.data.scrollSpeed || 1, 0.5, 2.5);
    this.data.volume = clamp(+this.data.volume ?? 0.85, 0, 1);
    this.data.keyScale = clamp(+this.data.keyScale || DEFAULTS.keyScale, KEY_SCALE_MIN, KEY_SCALE_MAX);
    // A tier name that no longer exists would pin the renderer to undefined
    if (!QUALITY_TIERS.includes(this.data.qualityTier)) this.data.qualityTier = DEFAULTS.qualityTier;
    // Same reasoning: an unknown difficulty would be looked up in the song
    // manifest's chart table and quietly resolve to no chart at all.
    if (!DIFFICULTIES.includes(this.data.difficulty)) this.data.difficulty = 'normal';
    if (!LANGUAGES.includes(this.data.language)) this.data.language = 'pt';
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
