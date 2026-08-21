const PRESS_THRESHOLD = 0.55;
const STICK_ON = 0.65;
const STICK_OFF = 0.35;

const LANE_BUTTONS = new Map([
  [2, 0], [3, 1], [1, 2], [0, 3],
  [14, 0], [12, 1], [15, 2], [13, 3],
]);
const BATERIA_BUTTONS = new Map([
  [2, 0], [0, 0], [3, 1], [1, 1],
  [14, 0], [12, 0], [15, 1], [13, 1],
]);

const CURINGA_BUTTONS = new Map([
  [4, 'apito'],
  [5, 'galera'],
  [6, 'riff'],
]);

const buttonDown = (pad, index) => {
  const button = pad.buttons[index];
  return !!button && (button.pressed || button.value >= PRESS_THRESHOLD);
};

export class GamepadInput {
  constructor(lanes = 4) {
    this.lanes = lanes;
    this.enabled = false;
    this.style = 'classic';
    this.index = null;
    this.name = '';
    this.onDown = null;
    this.onSwipe = null;
    this.onUp = null;
    this.onCuringa = null;
    this.onMenuAction = null;
    this.onConnectionChange = null;
    this.onActuatorChange = null;
    this._buttons = [];
    this._held = new Map();
    this._stick = { x: 0, y: 0 };
    this._raf = 0;
    this._disposed = false;
    this._frame = () => {
      if (this._disposed) return;
      this.poll();
      this._raf = this.index == null ? 0 : requestAnimationFrame(this._frame);
    };

    this._connected = (event) => {
      this._select(event.gamepad);
      this._loop();
    };
    this._disconnected = (event) => {
      if (event.gamepad.index !== this.index) return;
      this.releaseAll();
      this.index = null;
      this.name = '';
      this._buttons = [];
      this.onActuatorChange?.(null);
      this.onConnectionChange?.(null);
      this._findPad();
      this._loop();
    };
    window.addEventListener('gamepadconnected', this._connected);
    window.addEventListener('gamepaddisconnected', this._disconnected);
    this._findPad();
    this._loop();
  }

  _findPad() {
    const pads = navigator.getGamepads?.() || [];
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]?.connected !== false) {
        this._select(pads[i]);
        return;
      }
    }
  }

  _select(pad) {
    if (!pad) return;
    this.index = pad.index;
    this.name = pad.id || 'Controle';
    this._buttons = pad.buttons.map(() => false);
    this.onActuatorChange?.(pad.vibrationActuator || pad.hapticActuators?.[0] || null);
    this.onConnectionChange?.({ id: this.name, mapping: pad.mapping });
  }

  _loop() {
    if (this._disposed || this._raf || this.index == null) return;
    this._raf = requestAnimationFrame(this._frame);
  }

  poll() {
    if (this.index == null) return;
    const pad = navigator.getGamepads?.()[this.index];
    if (!pad) return;
    if (pad.buttons.length !== this._buttons.length) {
      this._buttons = pad.buttons.map((_, index) => buttonDown(pad, index));
      return;
    }

    const now = performance.now();
    for (let index = 0; index < pad.buttons.length; index++) {
      const down = buttonDown(pad, index);
      const wasDown = !!this._buttons[index];
      if (down && !wasDown) this._press(index, now);
      else if (!down && wasDown) this._release(index, now);
      this._buttons[index] = down;
    }
    this._pollSticks(pad, now);
  }

  _press(index, now) {
    if (!this.enabled) {
      const actions = {
        0: 'confirm', 1: 'back', 9: 'options',
        12: 'up', 13: 'down', 14: 'left', 15: 'right',
      };
      if (actions[index]) this.onMenuAction?.(actions[index]);
      return;
    }

    if (index === 9) {
      this.onMenuAction?.('options');
      return;
    }
    const lane = (this.style === 'bateria' ? BATERIA_BUTTONS : LANE_BUTTONS).get(index);
    if (lane != null && lane < this.lanes) {
      const id = -2000 - index;
      this._held.set(index, { lane, id });
      this.onDown?.(lane, now, (lane + 0.5) / this.lanes, id);
      return;
    }
    const fx = CURINGA_BUTTONS.get(index);
    if (fx) this.onCuringa?.(fx, now);
  }

  _release(index, now) {
    const held = this._held.get(index);
    if (!held) return;
    this._held.delete(index);
    this.onUp?.(held.lane, now, held.id);
  }

  _pollSticks(pad, now) {
    const leftX = pad.axes[0] || 0;
    const leftY = pad.axes[1] || 0;
    const rightX = pad.axes[2] || 0;
    const rightY = pad.axes[3] || 0;

    if (!this.enabled) {
      this._axisMenu('x', leftX);
      this._axisMenu('y', leftY);
      return;
    }

    const x = Math.abs(rightX) >= STICK_ON ? Math.sign(rightX) : 0;
    const y = Math.abs(rightY) >= STICK_ON ? Math.sign(rightY) : 0;
    if (x && !this._stick.x) this._swipe(x < 0 ? 'L' : 'R', now);
    if (y && !this._stick.y) this._swipe(y < 0 ? 'U' : 'D', now);
    if (Math.abs(rightX) <= STICK_OFF) this._stick.x = 0;
    else if (x) this._stick.x = x;
    if (Math.abs(rightY) <= STICK_OFF) this._stick.y = 0;
    else if (y) this._stick.y = y;
  }

  _axisMenu(axis, value) {
    if (Math.abs(value) <= STICK_OFF) {
      this._stick[axis] = 0;
      return;
    }
    if (Math.abs(value) < STICK_ON || this._stick[axis]) return;
    this._stick[axis] = Math.sign(value);
    this.onMenuAction?.(axis === 'x'
      ? (value < 0 ? 'left' : 'right')
      : (value < 0 ? 'up' : 'down'));
  }

  _swipe(direction, now) {
    const lanes = new Set();
    for (const held of this._held.values()) {
      if (lanes.has(held.lane)) continue;
      lanes.add(held.lane);
      this.onSwipe?.(held.lane, direction, now, held.id);
    }
  }

  enable() {
    this.releaseAll();
    this.enabled = true;
  }

  setLanes(lanes) { this.lanes = lanes; }
  setStyle(style) { this.style = style === 'bateria' ? 'bateria' : 'classic'; }

  disable() {
    this.releaseAll();
    this.enabled = false;
  }

  releaseAll(now = performance.now()) {
    for (const held of this._held.values()) this.onUp?.(held.lane, now, held.id);
    this._held.clear();
  }

  dispose() {
    this.disable();
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    window.removeEventListener('gamepadconnected', this._connected);
    window.removeEventListener('gamepaddisconnected', this._disconnected);
  }
}
