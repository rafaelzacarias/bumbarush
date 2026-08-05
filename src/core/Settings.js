import { clamp } from './MathUtils.js';

const KEY = 'bm.settings.v1';

const DEFAULTS = {
  audioOffsetMs: 0,     // + = notes must be hit later (audio arrives late)
  scrollSpeed: 1.0,     // highway scroll multiplier
  volume: 0.85,
  haptics: true,
  shake: true,
  bloom: true,
  assist: true,        // snap near-boundary taps to the intended lane
  autoQuality: true,
  debug: false,
  qualityTier: 'auto',  // 'low' | 'med' | 'high' | 'auto'
};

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
