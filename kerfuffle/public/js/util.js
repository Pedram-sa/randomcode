// Small helpers shared by every screen.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, sv);
          else el.style[sk] = sv;
        }
      }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && k !== 'list' && k !== 'type' && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : String(k));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);

// Let replaceChildren()/append() take arrays and skip null/false, like h().
for (const name of ['replaceChildren', 'append']) {
  const orig = Element.prototype[name];
  Element.prototype[name] = function (...kids) {
    return orig.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false));
  };
}

export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const randInt = (n, rand = Math.random) => Math.floor(rand() * n);
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const uid = (n = 10) => {
  const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  const buf = crypto.getRandomValues(new Uint8Array(n));
  for (const b of buf) s += abc[b % abc.length];
  return s;
};
export const roomCode = () => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  const buf = crypto.getRandomValues(new Uint8Array(4));
  for (const b of buf) s += abc[b % abc.length];
  return s;
};

export const fmtNum = (n) => {
  if (n == null || !isFinite(n)) return '–';
  const abs = Math.abs(n);
  const s = abs >= 1000 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 1000) / 1000);
  return s;
};

export function normWord(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function vibrate(p) {
  try { navigator.vibrate && navigator.vibrate(p); } catch {}
}

// ---- Sound (synthesised, no files) ------------------------------------------

let ctx = null;
let muted = localStorage.getItem('kf_muted') === '1';
export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  localStorage.setItem('kf_muted', v ? '1' : '0');
}
export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
}

function tone(freq, dur = 0.12, { type = 'sine', vol = 0.18, at = 0, slide = 0 } = {}) {
  if (muted || !ctx) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  tap: () => tone(660, 0.06, { type: 'triangle', vol: 0.12 }),
  pop: () => tone(520, 0.09, { type: 'sine', vol: 0.2, slide: 400 }),
  tick: () => tone(1200, 0.04, { type: 'square', vol: 0.05 }),
  good: () => { tone(660, 0.1, { type: 'triangle' }); tone(880, 0.1, { type: 'triangle', at: 0.08 }); tone(1320, 0.16, { type: 'triangle', at: 0.16 }); },
  bad: () => { tone(220, 0.22, { type: 'sawtooth', vol: 0.1, slide: -80 }); },
  go: () => { tone(880, 0.12, { type: 'square', vol: 0.12 }); tone(1760, 0.18, { type: 'square', vol: 0.08, at: 0.05 }); },
  whoosh: () => tone(300, 0.25, { type: 'sine', vol: 0.12, slide: 900 }),
  count: (n) => tone(n > 0 ? 600 : 1000, n > 0 ? 0.1 : 0.25, { type: 'triangle', vol: 0.16 }),
  join: () => { tone(520, 0.08, { type: 'sine' }); tone(780, 0.12, { type: 'sine', at: 0.07 }); },
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.16, at: i * 0.11 })),
  pad: (i) => tone([330, 415, 494, 587][i % 4], 0.28, { type: 'triangle', vol: 0.2 }),
};

// ---- Confetti -----------------------------------------------------------

export function confetti(ms = 2600) {
  const c = h('canvas', { class: 'confetti' });
  document.body.append(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const colors = ['#FF5D73', '#FFB627', '#3DDC97', '#4CC9F0', '#9B5DE5', '#F15BB5'];
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * innerWidth * 0.4,
    y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 4,
    s: 5 + Math.random() * 7,
    r: Math.random() * 6,
    vr: (Math.random() - 0.5) * 0.4,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const start = performance.now();
  (function frame(now) {
    const t = now - start;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      g.save();
      g.globalAlpha = Math.max(0, 1 - t / ms);
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.c;
      g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      g.restore();
    }
    if (t < ms) requestAnimationFrame(frame);
    else c.remove();
  })(start);
}

// ---- Toasts -----------------------------------------------------------------

export function toast(text, kind = '') {
  let box = $('#toasts');
  if (!box) document.body.append((box = h('div', { id: 'toasts' })));
  const t = h('div', { class: `toast ${kind}` }, text);
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

// Count a number up inside an element.
export function countUp(el, from, to, ms = 900, prefix = '') {
  const start = performance.now();
  (function step(now) {
    const k = Math.min(1, (now - start) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + Math.round(from + (to - from) * e).toLocaleString('en-US');
    if (k < 1) requestAnimationFrame(step);
  })(start);
}
