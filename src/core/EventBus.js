/**
 * Tiny synchronous event bus. Zero allocation on emit (no spread, no arrays built).
 */
export class EventBus {
  constructor() {
    /** @type {Map<string, Function[]>} */
    this._map = new Map();
  }

  on(type, fn) {
    let list = this._map.get(type);
    if (!list) this._map.set(type, (list = []));
    list.push(fn);
    return () => this.off(type, fn);
  }

  off(type, fn) {
    const list = this._map.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  emit(type, a, b, c) {
    const list = this._map.get(type);
    if (!list) return;
    for (let i = 0; i < list.length; i++) list[i](a, b, c);
  }

  clear() {
    this._map.clear();
  }
}

export const bus = new EventBus();
