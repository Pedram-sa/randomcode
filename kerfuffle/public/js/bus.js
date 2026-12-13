// Tiny message bus so game modules can send/receive their own realtime
// messages (e.g. drawing strokes) without importing the app.
const handlers = {};
export const bus = {
  myId: null,
  send: () => false,
  on(type, fn) {
    (handlers[type] ||= []).push(fn);
  },
  emit(type, from, d) {
    for (const fn of handlers[type] || []) {
      try { fn(from, d); } catch (e) { console.error(e); }
    }
  },
  has: (type) => !!handlers[type],
};
