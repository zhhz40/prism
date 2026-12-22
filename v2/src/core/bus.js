// Tiny synchronous event bus. bus.on(name, fn) returns an unsubscribe function.
const map = new Map();
export const bus = {
  on(name, fn) {
    if (!map.has(name)) map.set(name, new Set());
    map.get(name).add(fn);
    return () => map.get(name).delete(fn);
  },
  emit(name, data) {
    const set = map.get(name);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(data); } catch (err) { console.error('[bus:' + name + ']', err); }
    }
  },
};
