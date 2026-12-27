import * as THREE from 'three';
import { ArenaBackdrop } from './ArenaBackdrop.js';
import { ArenaCrowd } from './ArenaCrowd.js';
import { ArenaShow } from './ArenaShow.js';
import { ArenaStands } from './ArenaStands.js';

/**
 * Motocar's Bumbódromo around the road: stands, sky, festival stage, crowd and light show. Red sits on the left
 * and blue on the right whichever boi you play; your half is lit and jumping, the other one sits quietly and
 * watches.
 */
export class Arena {
  constructor(theme) {
    this.group = new THREE.Group();
    this.theme = theme;
    /** z of the two pools of light sweeping along the stands. */
    this.pool = new THREE.Vector4(-20, -60, 0, 0);

    this._stands = new ArenaStands(this.pool);
    this._backdrop = new ArenaBackdrop(theme);
    this._show = new ArenaShow();
    this._crowd = new ArenaCrowd(theme);

    this.stands = this._stands.mesh;
    this.backdrop = this._backdrop.stage;
    this.spots = this._show.mesh;
    this.crowd = this._crowd.mesh;
    this.crowdGeo = this._crowd.geo;
    const crowdPool = this._crowd.mat?.uniforms?.uPool;
    if (crowdPool) crowdPool.value = this.pool;
    this.maxCrowd = this._crowd.seats?.length;
    this.group.add(this.stands, this._backdrop.sky, this.spots, this.backdrop, this.crowd);

    // Seating depends on the screen's shape; settle it now so the first frame does not have to.
    if (typeof window !== 'undefined') {
      const a = window.innerWidth / Math.max(1, window.innerHeight);
      const fov = a <= 1 ? Math.min(82, Math.max(58, 58 + (1 / a - 1.6) * 16)) : 52;
      this._backdrop.fit(a);
      this._crowd.fit?.(a, fov);
    }
    this.stands.onBeforeRender = (_r, _s, camera) => this._crowd.fit?.(camera.aspect, camera.fov);
    this.setTheme(theme);
  }

  setTheme(theme) {
    this.theme = theme;
    for (const part of [this._stands, this._backdrop, this._show, this._crowd]) part.setTheme(theme);
  }

  setCrowdBudget(n) { this._crowd.setBudget(n); }

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    // Two bars of lamps: each move starts on a beat, lands early and holds.
    const half = beat * 0.5, k = Math.floor(half), f = Math.min(1, (half - k) * 1.5);
    const swing = Math.cos(Math.PI * (k + f * f * (3 - 2 * f)));
    this.pool.x = -34 + swing * 24;
    this.pool.y = -62 - swing * 22;

    const drive = Math.min(1, hype * 0.85 + unison * 0.4);
    this._stands.update(drive, beat);
    this._show.update(swing, drive, beatPulse, beat);
    this._backdrop.update(time, hype, beatPulse, beat, unison);
    this._crowd.update(time, hype, beat, unison);
  }

  dispose() {
    for (const part of [this._stands, this._backdrop, this._show, this._crowd]) part.dispose();
  }
}