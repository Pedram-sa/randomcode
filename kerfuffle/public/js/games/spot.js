import { h, sfx, vibrate, rng, clamp } from '../util.js';
import { chip, rankPoints } from '../ui.js';
import { PAIRS } from '../content.js';

const SIZES = [4, 5, 6, 6, 7];
const BTIME = 20000;
const PTS = [300, 200, 140, 100, 70];
const DELTA = [16, 13, 11, 9, 8];

function board(c, g, i) {
  g.bi = i;
  g.sub = 'board';
  g.seed = c.seed();
  g.found = {};
  g.pts = {};
  c.setTimer(BTIME);
}

function score(c, g) {
  const ids = Object.keys(g.found).sort((a, b) => g.found[a] - g.found[b]);
  ids.forEach((id, i) => (g.pts[id] = c.award(id, rankPoints(i, PTS))));
  g.sub = 'rev';
  c.setTimer(4000);
}

// Same board on every phone, built from the seed.
export function makeBoard(seed, bi) {
  const r = rng(seed);
  const size = SIZES[bi] || 6;
  const cells = size * size;
  const odd = Math.floor(r() * cells);
  if (r() < 0.3) {
    const hue = Math.floor(r() * 360);
    const sign = r() < 0.5 ? 1 : -1;
    const base = `hsl(${hue}, 75%, 55%)`;
    const diff = `hsl(${hue}, 75%, ${55 + sign * DELTA[bi]}%)`;
    return { size, odd, kind: 'color', base, diff };
  }
  const pair = PAIRS[Math.floor(r() * PAIRS.length)];
  const flip = r() < 0.5;
  return { size, odd, kind: 'emoji', base: flip ? pair[1] : pair[0], diff: flip ? pair[0] : pair[1] };
}

function grid(b, onTap) {
  const cells = [];
  const el = h('div', { class: `sgrid ${b.kind}`, style: { '--n': b.size } });
  for (let i = 0; i < b.size * b.size; i++) {
    const v = i === b.odd ? b.diff : b.base;
    const cell = b.kind === 'emoji'
      ? h('button', { class: 'scell', 'aria-label': 'cell' }, v)
      : h('button', { class: 'scell dot', 'aria-label': 'cell', style: { '--dc': v } });
    if (onTap) cell.addEventListener('pointerdown', (e) => { e.preventDefault(); onTap(i, cell); });
    cells.push(cell);
    el.append(cell);
  }
  return { el, cells };
}

export default {
  id: 'spot',
  name: 'Odd One Out',
  emoji: '🔍',
  color: '#FF8C42',
  tagline: 'Find the one that’s different — fast!',
  how: ['Everyone gets the same grid.', 'Find and tap the ONE thing that’s different.', 'Wrong taps freeze you for a second ❄️'],
  minPlayers: 1,

  init(c) {
    const g = { total: SIZES.length };
    board(c, g, 0);
    return g;
  },
  key: (g) => `${g.bi}:${g.sub}`,
  input(c, g, from, a, d) {
    if (a !== 'f' || g.sub !== 'board' || d.bi !== g.bi || g.found[from]) return;
    g.found[from] = clamp(Math.round(Number(d.ms) || BTIME), 1, BTIME);
  },
  tick(c, g) {
    if (g.sub === 'board') {
      const act = c.active();
      if ((act.length && act.every((id) => g.found[id])) || c.timeUp()) score(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) {
      if (g.bi + 1 < g.total) board(c, g, g.bi + 1);
      else return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    const b = makeBoard(g.seed, g.bi);
    const bi = g.bi;
    const head = h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, '🔍 Find the odd one'), h('span', null, `Board ${bi + 1} of ${g.total}`), g.sub === 'board' ? h('span', { class: 'secs js-secs' }) : h('span'));
    const box = h('div', { class: 'spot' }, head);
    el.append(box);

    if (g.sub === 'board') {
      const t0 = performance.now();
      let done = !!g.found[api.me];
      let frozen = 0;
      const msg = h('div', { class: 'statusline' });
      const { el: gridEl, cells } = grid(b, (i, cell) => {
        if (done || performance.now() < frozen) return;
        if (i === b.odd) {
          done = true;
          cell.classList.add('hit');
          gridEl.classList.add('solved');
          sfx.good();
          vibrate(25);
          const ms = Math.round(performance.now() - t0);
          msg.replaceChildren(h('span', { class: 'locked' }, `Found it in ${(ms / 1000).toFixed(1)}s! 🎉`));
          api.submit('f', { bi, ms }, (st) => !st.game || st.game.bi !== bi || st.game.sub !== 'board' || !!st.game.found[api.me]);
        } else {
          frozen = performance.now() + 1000;
          cell.classList.remove('miss');
          void cell.offsetWidth;
          cell.classList.add('miss');
          gridEl.classList.add('frozen');
          api.later(() => gridEl.classList.remove('frozen'), 1000);
          sfx.bad();
          vibrate(120);
        }
      });
      if (done) {
        cells[b.odd].classList.add('hit');
        gridEl.classList.add('solved');
      }
      box.append(gridEl, msg);
      const update = (st) => {
        if (!done) {
          const n = Object.keys(st.game.found).length;
          msg.replaceChildren(h('span', { class: 'muted' }, n ? `${n} found it already! 😱` : 'Look carefully…'));
        }
      };
      update(api.st);
      return { update };
    }

    const st = api.st;
    const { el: gridEl, cells } = grid(b, null);
    cells[b.odd].classList.add('hit', 'ring');
    gridEl.classList.add('solved', 'small');
    const ids = Object.keys(g.found).sort((a, c) => g.found[a] - g.found[c]);
    box.append(
      gridEl,
      h('div', { class: 'reslist' },
        ...ids.map((id, i) =>
          st.players[id] && h('div', { class: `resrow ${id === api.me ? 'me' : ''}` },
            h('span', { class: 'rr-rank' }, ['🥇', '🥈', '🥉'][i] || `${i + 1}.`),
            chip(st.players[id]),
            h('span', { class: 'rr-val' }, `${(g.found[id] / 1000).toFixed(1)}s`),
            h('b', { class: 'rr-pts' }, `+${g.pts[id] || 0}`))),
        ...api.activeIds().filter((id) => !g.found[id]).map((id) =>
          h('div', { class: 'resrow bad' }, h('span', { class: 'rr-rank' }, '–'), chip(st.players[id]), h('span', { class: 'rr-val' }, 'Not found'), h('b', { class: 'rr-pts' }, '+0'))))
    );
  },
};
