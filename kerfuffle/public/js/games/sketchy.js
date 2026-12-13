import { h, sfx, vibrate, rng, shuffle, normWord, lev, uid } from '../util.js';
import { av, chip, waitingRow } from '../ui.js';
import { WORDS } from '../content.js';
import { bus } from '../bus.js';

const CHOOSE_MS = 12000;
const DRAW_MS = 75000;
const REV_MS = 6000;
const MAX_DRAWERS = 3;
const W = 1000;
const H = 750;
const COLORS = ['#1d1b2f', '#ff3b3b', '#ff9f1c', '#ffd60a', '#2dc653', '#3a86ff', '#8338ec', '#ff5dad', '#8d5524', '#ffffff'];
const SIZES = [5, 12, 26];

// ---------------------------------------------------------------------------
// Host logic
// ---------------------------------------------------------------------------
function turn(c, g, t) {
  while (t < g.order.length && !c.active().includes(g.order[t])) t++;
  if (t >= g.order.length) {
    g.sub = 'end';
    return;
  }
  g.t = t;
  g.drawer = g.order[t];
  g.tid = String(c.seed());
  g.choices = c.take('words', 3, WORDS.length);
  g.word = -1;
  g.sub = 'choose';
  g.guessed = {};
  g.chat = [];
  g.cn = 0;
  g.hn = 0;
  g.dpts = 0;
  g.left = false;
  c.setTimer(CHOOSE_MS);
}

function startDraw(c, g, w) {
  g.word = w;
  g.sub = 'draw';
  c.setTimer(DRAW_MS);
}

function guessers(c, g) {
  return c.active().filter((id) => id !== g.drawer);
}

function reveal(c, g) {
  const n = Object.keys(g.guessed).length;
  const all = n > 0 && guessers(c, g).every((id) => g.guessed[id]);
  if (n) g.dpts = c.award(g.drawer, 120 * n + (all ? 100 : 0));
  g.sub = 'rev';
  c.setTimer(REV_MS);
}

function say(g, entry) {
  entry.n = ++g.cn;
  g.chat.push(entry);
  if (g.chat.length > 30) g.chat.splice(0, g.chat.length - 30);
}

export function hintPositions(word, tid) {
  const pos = [];
  for (let i = 0; i < word.length; i++) if (/[a-z]/i.test(word[i])) pos.push(i);
  let seed = 0;
  for (const ch of String(tid)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  return shuffle(pos, rng(seed));
}

// ---------------------------------------------------------------------------
// Shared drawing board (kept outside the screens so it survives re-renders)
// ---------------------------------------------------------------------------
const board = { tid: null, strokes: [], mine: false, dead: new Set(), views: new Set() };

function resetBoard(tid, mine) {
  if (board.tid !== tid) {
    if (board.tid) board.dead.add(board.tid);
    board.tid = tid;
    board.strokes = [];
  }
  board.mine = mine;
  notify({ k: 'all' });
}

function notify(ev) {
  for (const v of board.views) v(ev);
}

function findStroke(id) {
  for (let i = board.strokes.length - 1; i >= 0; i--) if (board.strokes[i].id === id) return board.strokes[i];
  return null;
}

bus.on('dr', (from, d) => {
  if (!d || !d.tid || board.dead.has(d.tid)) return;
  if (board.mine && board.tid === d.tid) return;
  if (board.tid !== d.tid) resetBoard(d.tid, false);
  if (d.k === 's' && Array.isArray(d.p)) {
    let s = findStroke(d.id);
    if (!s) {
      s = { id: d.id, c: String(d.c).slice(0, 9), w: Number(d.w) || 8, p: [] };
      board.strokes.push(s);
    }
    const from0 = s.p.length;
    for (const v of d.p) s.p.push(Number(v) || 0);
    notify({ k: 'seg', s, from: from0 });
  } else if (d.k === 'u') {
    board.strokes.pop();
    notify({ k: 'all' });
  } else if (d.k === 'c') {
    board.strokes = [];
    notify({ k: 'all' });
  }
});

bus.on('drq', (from, d) => {
  if (board.mine && d && d.tid === board.tid) bus.send({ t: 'drf', tid: board.tid, to: from, s: board.strokes });
});

bus.on('drf', (from, d) => {
  if (!d || d.to !== bus.myId || board.mine || !Array.isArray(d.s)) return;
  if (board.tid !== d.tid && board.dead.has(d.tid)) return;
  if (board.tid !== d.tid) resetBoard(d.tid, false);
  board.strokes = d.s.filter((s) => s && Array.isArray(s.p));
  notify({ k: 'all' });
});

function requestSync() {
  if (board.tid && !board.mine) bus.send({ t: 'drq', tid: board.tid });
}
bus.on('reconnected', () => requestSync());

function canvasView(api, editable) {
  const cv = h('canvas', { class: 'sk-canvas' });
  const wrap = h('div', { class: 'sk-wrap' }, cv);
  const g2 = cv.getContext('2d');
  let scale = 1;

  function size() {
    const w = Math.max(100, wrap.clientWidth);
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(w * 0.75 * dpr);
    cv.style.height = `${w * 0.75}px`;
    scale = cv.width / W;
    redraw();
  }
  function redraw() {
    g2.fillStyle = '#fff';
    g2.fillRect(0, 0, cv.width, cv.height);
    for (const s of board.strokes) drawStroke(s, 0);
  }
  function drawStroke(s, from) {
    const p = s.p;
    if (p.length < 2) return;
    g2.strokeStyle = s.c;
    g2.fillStyle = s.c;
    g2.lineWidth = s.w * scale;
    g2.lineCap = 'round';
    g2.lineJoin = 'round';
    if (p.length === 2) {
      g2.beginPath();
      g2.arc(p[0] * scale, p[1] * scale, (s.w * scale) / 2, 0, Math.PI * 2);
      g2.fill();
      return;
    }
    const start = Math.max(0, from - 2);
    g2.beginPath();
    g2.moveTo(p[start] * scale, p[start + 1] * scale);
    for (let i = start + 2; i < p.length; i += 2) g2.lineTo(p[i] * scale, p[i + 1] * scale);
    g2.stroke();
  }
  const listener = (ev) => (ev.k === 'seg' ? drawStroke(ev.s, ev.from) : redraw());
  board.views.add(listener);
  const ro = new ResizeObserver(() => size());
  ro.observe(wrap);
  api.later(size, 0);

  let cur = null;
  let sentTo = 0;
  let first = true;
  let flushT = null;
  const state = { color: COLORS[0], size: SIZES[1] };

  function flush() {
    if (!cur || sentTo >= cur.p.length) return;
    bus.send({ t: 'dr', tid: board.tid, k: 's', id: cur.id, c: cur.c, w: cur.w, p: cur.p.slice(sentTo), f: first ? 1 : 0 });
    first = false;
    sentTo = cur.p.length;
  }
  function point(e) {
    const r = cv.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W)));
    const y = Math.round(Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H)));
    const p = cur.p;
    const n = p.length;
    if (n >= 2 && Math.abs(p[n - 2] - x) + Math.abs(p[n - 1] - y) < 3) return;
    p.push(x, y);
    drawStroke(cur, n);
  }

  if (editable) {
    cv.classList.add('editable');
    cv.addEventListener('pointerdown', (e) => {
      if (!board.mine) return;
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch {}
      cur = { id: uid(6), c: state.color, w: state.size, p: [] };
      sentTo = 0;
      first = true;
      board.strokes.push(cur);
      point(e);
      clearInterval(flushT);
      flushT = setInterval(flush, 70);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!cur) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ce of evs.length ? evs : [e]) point(ce);
    });
    const end = () => {
      if (!cur) return;
      flush();
      cur = null;
      clearInterval(flushT);
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('lostpointercapture', end);
  }

  return {
    el: wrap,
    state,
    undo() {
      board.strokes.pop();
      redraw();
      bus.send({ t: 'dr', tid: board.tid, k: 'u' });
    },
    clear() {
      board.strokes = [];
      redraw();
      bus.send({ t: 'dr', tid: board.tid, k: 'c' });
    },
    destroy() {
      board.views.delete(listener);
      ro.disconnect();
      clearInterval(flushT);
    },
  };
}

// ---------------------------------------------------------------------------

export default {
  id: 'sketchy',
  name: 'Sketchy',
  emoji: '🎨',
  color: '#FF5D73',
  tagline: 'One person draws, everyone else guesses!',
  how: ['Take turns drawing a secret word — no letters allowed!', 'Everyone else types guesses. Faster = more points.', 'The artist scores for every person who gets it.'],
  minPlayers: 2,
  long: true,
  quietTimer: true,

  init(c) {
    const counts = (c.st.used.drawn ||= {});
    const order = shuffle(c.active())
      .sort((a, b) => (counts[a] || 0) - (counts[b] || 0))
      .slice(0, MAX_DRAWERS);
    for (const id of order) counts[id] = (counts[id] || 0) + 1;
    const g = { order: shuffle(order) };
    turn(c, g, 0);
    return g;
  },
  key: (g) => `${g.t}:${g.sub}`,
  input(c, g, from, a, d) {
    if (d.tid !== g.tid) return;
    if (a === 'pick' && g.sub === 'choose' && from === g.drawer && [0, 1, 2].includes(d.c)) {
      startDraw(c, g, g.choices[d.c]);
    } else if (a === 'guess' && g.sub === 'draw' && from !== g.drawer && !g.guessed[from]) {
      const text = String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!text) return;
      const word = WORDS[g.word];
      const x = normWord(text);
      const y = normWord(word);
      if (!x) return;
      if (x === y || x === `${y}s` || `${x}s` === y || x === `${y}es`) {
        const frac = c.left() / DRAW_MS;
        g.guessed[from] = c.award(from, 150 + Math.round((350 * frac) / 10) * 10);
        say(g, { id: from, k: 'ok' });
        if (guessers(c, g).every((id) => g.guessed[id])) c.setTimer(0);
      } else if (x.length >= 3 && lev(x, y) <= (y.length >= 6 ? 2 : 1)) {
        say(g, { id: from, k: 'close', x: text });
      } else say(g, { id: from, k: 'g', x: text });
    }
  },
  tick(c, g) {
    if (g.sub === 'end') return 'done';
    const drawerHere = c.active().includes(g.drawer);
    if (g.sub === 'choose') {
      if (!drawerHere) turn(c, g, g.t + 1);
      else if (c.timeUp()) startDraw(c, g, g.choices[Math.floor(Math.random() * 3)]);
    } else if (g.sub === 'draw') {
      const left = c.left();
      const word = WORDS[g.word];
      const letters = word.replace(/[^a-z]/gi, '').length;
      const want = left < DRAW_MS * 0.3 && letters >= 5 ? 2 : left < DRAW_MS * 0.55 && letters >= 3 ? 1 : 0;
      if (want > g.hn) g.hn = want;
      if (!drawerHere) {
        g.left = true;
        reveal(c, g);
      } else if (c.timeUp() || (guessers(c, g).length && guessers(c, g).every((id) => g.guessed[id]))) reveal(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) {
      turn(c, g, g.t + 1);
      if (g.sub === 'end') return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    const st = api.st;
    const iDraw = g.drawer === api.me;
    const drawer = st.players[g.drawer];
    if (g.sub === 'end') return;
    resetBoard(g.tid, iDraw);
    if (!iDraw && g.sub !== 'choose') requestSync();
    const turnLabel = h('span', null, `Artist ${g.t + 1} of ${g.order.length}`);

    if (g.sub === 'choose') {
      if (iDraw) {
        let picked = false;
        el.append(
          h('div', { class: 'sketchy' },
            h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, '🎨 Your turn to draw!'), turnLabel, h('span', { class: 'secs js-secs' })),
            h('h2', { class: 'center' }, 'Pick a word to draw'),
            h('div', { class: 'choices' },
              ...g.choices.map((w, i) =>
                h('button', {
                  class: 'btn big choice',
                  onclick: (e) => {
                    if (picked) return;
                    picked = true;
                    sfx.pop();
                    e.currentTarget.classList.add('on');
                    api.submit('pick', { tid: g.tid, c: i }, (s) => !s.game || s.game.tid !== g.tid || s.game.sub !== 'choose');
                  },
                }, WORDS[w]))),
            h('p', { class: 'muted center' }, 'Draw it so the others can guess. No writing letters! 🙅')));
        vibrate([30, 40, 30]);
        sfx.join();
      } else {
        el.append(
          h('div', { class: 'sketchy center-screen' },
            h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, '🎨 Sketchy'), turnLabel, h('span', { class: 'secs js-secs' })),
            av(drawer, 'xl'),
            h('h2', null, `${drawer ? drawer.name : 'Someone'} is choosing a word…`),
            h('div', { class: 'pencil' }, '✏️'),
            h('p', { class: 'muted' }, 'Get ready to guess!')));
      }
      return;
    }

    const word = WORDS[g.word];
    const cvs = canvasView(api, iDraw && g.sub === 'draw');
    const chatBox = h('div', { class: 'chat' });
    const wordEl = h('div', { class: 'sk-word' });
    const status = h('div', { class: 'statusline' });
    const wrapper = h('div', { class: 'sketchy' },
      h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, iDraw ? '🎨 You are drawing' : `🎨 ${drawer ? drawer.name : ''} is drawing`), turnLabel, g.sub === 'draw' ? h('span', { class: 'secs js-secs' }) : h('span')),
      wordEl,
      cvs.el);
    el.append(wrapper);

    const paintWord = (sg) => {
      if (iDraw || sg.sub === 'rev' || sg.guessed[api.me]) {
        wordEl.replaceChildren(h('span', { class: 'sk-label' }, sg.sub === 'rev' ? 'The word was' : iDraw ? 'Draw:' : 'You got it:'), h('b', { class: 'sk-real' }, word.toUpperCase()));
        return;
      }
      const shown = new Set(hintPositions(word, sg.tid).slice(0, sg.hn));
      const parts = [];
      for (let i = 0; i < word.length; i++) {
        if (word[i] === ' ') parts.push(h('span', { class: 'gap' }));
        else parts.push(h('span', { class: `blank ${shown.has(i) ? 'hint' : ''}` }, shown.has(i) ? word[i].toUpperCase() : ''));
      }
      wordEl.replaceChildren(h('div', { class: 'blanks' }, ...parts), h('small', { class: 'sk-count' }, `${word.replace(/ /g, '').length} letters`));
    };

    const paintChat = (sg) => {
      const items = sg.chat.filter((m) => m.k !== 'close' || m.id === api.me || iDraw).slice(-6);
      chatBox.replaceChildren(
        ...items.map((m) => {
          const p = sg && api.st.players[m.id];
          if (!p) return null;
          if (m.k === 'ok') return h('div', { class: 'msg ok' }, av(p, 's'), h('b', null, ` ${p.name} guessed it! ✅`));
          if (m.k === 'close') return h('div', { class: 'msg close' }, av(p, 's'), ` ${m.id === api.me ? 'You' : p.name}: `, h('i', null, `“${m.x}”`), h('b', null, ' — so close! 🔥'));
          return h('div', { class: 'msg' }, av(p, 's'), h('b', null, ` ${p.name}: `), m.x);
        }));
    };

    if (g.sub === 'draw' && iDraw) {
      const sw = COLORS.map((c) =>
        h('button', { class: `swatch ${c === cvs.state.color ? 'on' : ''} ${c === '#ffffff' ? 'eraser' : ''}`, style: { '--sc': c }, 'aria-label': c === '#ffffff' ? 'Eraser' : 'Colour', onclick: () => { cvs.state.color = c; paintTools(); } }, c === '#ffffff' ? '🧽' : ''));
      const sz = SIZES.map((s) => h('button', { class: `szbtn ${s === cvs.state.size ? 'on' : ''}`, onclick: () => { cvs.state.size = s; paintTools(); } }, h('i', { style: { width: `${6 + s * 0.8}px`, height: `${6 + s * 0.8}px` } })));
      function paintTools() {
        sw.forEach((b, i) => b.classList.toggle('on', COLORS[i] === cvs.state.color));
        sz.forEach((b, i) => b.classList.toggle('on', SIZES[i] === cvs.state.size));
      }
      wrapper.append(
        h('div', { class: 'tools' }, ...sw),
        h('div', { class: 'tools' }, ...sz, h('button', { class: 'btn small', onclick: () => cvs.undo() }, '↩ Undo'), h('button', { class: 'btn small', onclick: () => cvs.clear() }, '🗑 Clear')),
        status,
        chatBox);
    } else if (g.sub === 'draw') {
      const input = h('input', { class: 'input', placeholder: 'Type your guess…', maxLength: 40, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'send' });
      const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Guess');
      let last = 0;
      const form = h('form', {
        class: 'guessform',
        onsubmit: (e) => {
          e.preventDefault();
          const text = input.value.trim();
          if (!text || Date.now() - last < 400) return;
          last = Date.now();
          api.send('guess', { tid: g.tid, text });
          sfx.tap();
          input.value = '';
          input.focus();
        },
      }, input, btn);
      wrapper.append(chatBox, form, status);
    } else {
      // Reveal
      const n = Object.keys(g.guessed).length;
      wrapper.append(
        h('div', { class: 'reslist' },
          g.left ? h('p', { class: 'muted center' }, 'The artist left the game 👋') : null,
          h('div', { class: `resrow ${g.drawer === api.me ? 'me' : ''}` }, h('span', { class: 'rr-rank' }, '🎨'), chip(drawer), h('span', { class: 'rr-val' }, n ? `${n} guessed it` : 'Nobody got it 😅'), h('b', { class: 'rr-pts' }, `+${g.dpts || 0}`)),
          ...Object.keys(g.guessed).sort((a, b) => g.guessed[b] - g.guessed[a]).map((id) =>
            h('div', { class: `resrow ${id === api.me ? 'me' : ''}` }, h('span', { class: 'rr-rank' }, '✅'), chip(st.players[id]), h('span', { class: 'rr-val' }, 'Guessed it!'), h('b', { class: 'rr-pts' }, `+${g.guessed[id]}`)))));
      if (g.guessed[api.me] || (iDraw && n)) sfx.good(); else sfx.pop();
    }

    let lastOk = Object.keys(g.guessed).length;
    const update = (s) => {
      const sg = s.game;
      paintWord(sg);
      paintChat(sg);
      if (sg.sub === 'draw') {
        status.replaceChildren(h('span', { class: 'muted' }, 'Guessed: '), waitingRow(s, api.activeIds().filter((id) => id !== sg.drawer), (id) => !!sg.guessed[id]));
        const ok = Object.keys(sg.guessed).length;
        if (ok > lastOk) {
          if (sg.guessed[api.me] && !api._me_ok) {
            api._me_ok = true;
            sfx.good();
            vibrate(40);
            const f = wrapper.querySelector('.guessform');
            if (f) f.replaceWith(h('div', { class: 'verdict good' }, h('b', null, `+${sg.guessed[api.me]}`), ' You got it! 🎉'));
          } else sfx.pop();
          lastOk = ok;
        }
      }
    };
    update(st);
    if (g.sub === 'draw' && g.guessed[api.me]) {
      const f = wrapper.querySelector('.guessform');
      if (f) f.replaceWith(h('div', { class: 'verdict good' }, h('b', null, `+${g.guessed[api.me]}`), ' You got it! 🎉'));
    }
    return { update, destroy: () => cvs.destroy() };
  },
};
