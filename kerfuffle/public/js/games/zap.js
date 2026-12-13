import { h, sfx, vibrate, clamp } from '../util.js';
import { chip, waitingRow, rankPoints } from '../ui.js';

const ZAPS = 4;
const PTS = [300, 200, 140, 100, 70];

function start(c, g, n) {
  g.n = n;
  g.sub = 'armed';
  g.delay = Math.round(1700 + Math.random() * 3300);
  g.decoy = n > 0 && Math.random() < 0.7 ? Math.round(g.delay * (0.3 + Math.random() * 0.35)) : 0;
  g.res = {};
  g.pts = {};
  c.setTimer(g.delay + 4500);
}

function score(c, g) {
  const hits = Object.entries(g.res).filter(([, r]) => r.ms).sort((a, b) => a[1].ms - b[1].ms);
  hits.forEach(([id], i) => (g.pts[id] = c.award(id, rankPoints(i, PTS))));
  g.sub = 'show';
  c.setTimer(4000);
}

export default {
  id: 'zap',
  name: 'Zap!',
  emoji: '⚡',
  color: '#FFB627',
  tagline: 'Tap the instant the screen turns green',
  how: ['Wait while the screen is red…', 'The moment it turns GREEN — tap!', 'Tap too early and you get nothing 😬', 'Watch out for fake-outs 🐟'],
  minPlayers: 1,
  quietTimer: true,
  hideTimer: (g) => g.sub === 'armed',

  init(c) {
    const g = {};
    start(c, g, 0);
    return g;
  },
  key: (g) => `${g.n}:${g.sub}`,
  input(c, g, from, a, d) {
    if (a !== 'r' || g.sub !== 'armed' || d.n !== g.n || g.res[from]) return;
    if (d.early) g.res[from] = { early: 1 };
    else if (d.miss) g.res[from] = { miss: 1 };
    else if (typeof d.ms === 'number' && isFinite(d.ms)) g.res[from] = { ms: clamp(Math.round(d.ms), 1, 9999) };
  },
  tick(c, g) {
    if (g.sub === 'armed') {
      const act = c.active();
      if ((act.length && act.every((id) => g.res[id])) || c.timeUp()) score(c, g);
    } else if (g.sub === 'show' && c.timeUp()) {
      if (g.n + 1 < ZAPS) start(c, g, g.n + 1);
      else return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    if (g.sub === 'armed') return armed(el, api, g);
    return show(el, api, g);
  },
};

function armed(el, api, g) {
  const n = g.n;
  const big = h('div', { class: 'zbig' }, 'Wait…');
  const small = h('div', { class: 'zsmall' }, 'Tap when it turns green');
  const pad = h('div', { class: 'zpad wait', role: 'button' }, big, small);
  const status = h('div', { class: 'zstatus' });
  el.append(h('div', { class: 'zap' }, h('div', { class: 'zhead' }, `Zap ${n + 1} of ${ZAPS}`), pad, status));

  let phase = 'wait';
  let greenAt = 0;
  let done = !!g.res[api.me];
  const set = (cls, a, b = '') => {
    pad.className = `zpad ${cls}`;
    big.textContent = a;
    small.textContent = b;
  };
  if (done) set('locked', 'Locked in ✓', 'Waiting for the others…');

  const finish = (r) => {
    done = true;
    api.submit('r', Object.assign({ n }, r), (st) => !st.game || st.game.n !== n || st.game.sub !== 'armed' || !!(st.game.res && st.game.res[api.me]));
  };

  if (g.decoy) {
    api.later(() => {
      if (phase !== 'wait' || done) return;
      set('decoy', '🐟 NOT YET!', 'Hold it…');
      api.later(() => phase === 'wait' && !done && set('wait', 'Wait…', 'Tap when it turns green'), 700);
    }, g.decoy);
  }
  api.later(() => {
    if (done) return;
    phase = 'go';
    set('go', 'TAP!', '');
    greenAt = performance.now();
    requestAnimationFrame(() => (greenAt = performance.now()));
    sfx.go();
    vibrate(30);
    api.later(() => {
      if (done) return;
      finish({ miss: 1 });
      set('miss', 'Too slow! 🐢', 'Waiting for the others…');
    }, 3000);
  }, g.delay);

  const tap = (e) => {
    if (e) e.preventDefault();
    if (done) return;
    if (phase !== 'go') {
      finish({ early: 1 });
      set('early', 'Too soon! 😬', 'No points this time');
      sfx.bad();
      vibrate(200);
      return;
    }
    const ms = Math.max(1, performance.now() - greenAt);
    finish({ ms });
    set('hit', `${Math.round(ms)} ms`, ms < 250 ? 'Lightning fast! ⚡' : ms < 400 ? 'Nice!' : 'Got it!');
    sfx.good();
  };
  pad.addEventListener('pointerdown', tap);
  api.listen(document, 'keydown', (e) => {
    if (e.code === 'Space' || e.key === 'Enter') tap(e);
  });

  const update = (st) => {
    const sg = st.game;
    status.replaceChildren(waitingRow(st, api.activeIds(), (id) => !!(sg.res && sg.res[id])));
  };
  update(api.st);
  return { update };
}

function show(el, api, g) {
  const st = api.st;
  const ids = Object.keys(g.res);
  const hits = ids.filter((id) => g.res[id].ms).sort((a, b) => g.res[a].ms - g.res[b].ms);
  const rest = ids.filter((id) => !g.res[id].ms);
  const absent = api.activeIds().filter((id) => !g.res[id]);
  const first = hits[0] && st.players[hits[0]];
  el.append(
    h('div', { class: 'zap' },
      h('div', { class: 'zhead' }, `Zap ${g.n + 1} of ${ZAPS}`),
      h('h2', { class: 'center' }, first ? `⚡ ${first.name} was fastest!` : 'Nobody got it! 😅'),
      h('div', { class: 'reslist' },
        ...hits.map((id, i) =>
          h('div', { class: `resrow ${id === api.me ? 'me' : ''}` },
            h('span', { class: 'rr-rank' }, ['🥇', '🥈', '🥉'][i] || `${i + 1}.`),
            chip(st.players[id]),
            h('span', { class: 'rr-val' }, `${g.res[id].ms} ms`),
            h('b', { class: 'rr-pts' }, `+${g.pts[id] || 0}`))),
        ...[...rest, ...absent].map((id) =>
          st.players[id] &&
          h('div', { class: `resrow bad ${id === api.me ? 'me' : ''}` },
            h('span', { class: 'rr-rank' }, '–'),
            chip(st.players[id]),
            h('span', { class: 'rr-val' }, g.res[id] && g.res[id].early ? 'Too soon 😬' : 'No tap'),
            h('b', { class: 'rr-pts' }, '+0'))))
    )
  );
  if (g.pts[api.me]) sfx.pop();
}
