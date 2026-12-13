import { h, sfx, vibrate, rng, clamp } from '../util.js';
import { chip } from '../ui.js';

const TIME = 150000;
const BONUS = [300, 150, 75];
const PADS = [
  { c: '#FF5D73', s: '♥' },
  { c: '#3DDC97', s: '★' },
  { c: '#4CC9F0', s: '●' },
  { c: '#FFD93D', s: '▲' },
];

function finish(c, g) {
  const ids = Object.keys(c.players).filter((id) => g.prog[id] || c.active().includes(id));
  const lvl = (id) => (g.prog[id] ? g.prog[id].lvl : 0);
  ids.sort((a, b) => lvl(b) - lvl(a));
  let rank = 0;
  g.rank = {};
  ids.forEach((id, i) => {
    if (i > 0 && lvl(ids[i - 1]) !== lvl(id)) rank = i;
    g.rank[id] = rank;
    if (lvl(id) > 0) g.pts[id] = c.award(id, lvl(id) * 50 + (rank < BONUS.length ? BONUS[rank] : 0));
  });
  g.order = ids;
  g.sub = 'rev';
  c.setTimer(7000);
}

export default {
  id: 'echo',
  name: 'Copycat',
  emoji: '🦜',
  color: '#B37BFF',
  tagline: 'Watch the pattern, then copy it. It keeps getting longer!',
  how: ['Watch the coloured buttons light up.', 'Then tap them in the same order.', 'Each level adds one more. One mistake and you’re out!'],
  minPlayers: 1,
  quietTimer: true,

  init(c) {
    c.setTimer(TIME);
    return { seed: c.seed(), sub: 'play', prog: {}, pts: {} };
  },
  key: (g) => g.sub,
  input(c, g, from, a, d) {
    if (a !== 'p' || g.sub !== 'play') return;
    const cur = g.prog[from] || { lvl: 0, out: false };
    if (cur.out) return;
    g.prog[from] = { lvl: Math.max(cur.lvl, clamp(Math.floor(Number(d.lvl) || 0), 0, 99)), out: !!d.out };
  },
  tick(c, g) {
    if (g.sub === 'play') {
      const act = c.active();
      if ((act.length && act.every((id) => g.prog[id] && g.prog[id].out)) || c.timeUp()) finish(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) return 'done';
  },

  mount(el, api) {
    const g = api.g;
    return g.sub === 'play' ? play(el, api, g) : results(el, api, g);
  },
};

function play(el, api, g) {
  const r = rng(g.seed);
  const seq = Array.from({ length: 80 }, () => Math.floor(r() * 4));
  const msg = h('div', { class: 'e-msg' }, 'Get ready…');
  const lvlEl = h('div', { class: 'e-lvl' });
  const pads = PADS.map((p, i) => h('button', { class: 'epad', style: { '--ec': p.c }, 'aria-label': `Pad ${i + 1}` }, h('span', null, p.s)));
  const others = h('div', { class: 'e-others' });
  el.append(h('div', { class: 'echo' }, h('div', { class: 'e-top' }, lvlEl, msg), h('div', { class: 'epads' }, ...pads), others));

  const mine = g.prog[api.me];
  let level = mine ? mine.lvl + 1 : 1;
  let phase = mine && mine.out ? 'out' : 'idle';
  let idx = 0;
  let idle = null;
  let token = 0;

  const flash = (i, ms) => {
    pads[i].classList.add('lit');
    sfx.pad(i);
    api.later(() => pads[i].classList.remove('lit'), ms);
  };

  function playLevel() {
    const my = ++token;
    phase = 'watch';
    idx = 0;
    const len = level + 2;
    lvlEl.textContent = `Level ${level}`;
    msg.textContent = '👀 Watch…';
    msg.className = 'e-msg';
    const on = Math.max(250, 560 - level * 28);
    const gap = Math.max(110, 210 - level * 8);
    for (let i = 0; i < len; i++) api.later(() => my === token && flash(seq[i], on), 700 + i * (on + gap));
    api.later(() => {
      if (my !== token) return;
      phase = 'input';
      msg.textContent = '👉 Your turn!';
      msg.className = 'e-msg go';
      armIdle();
    }, 700 + len * (on + gap));
  }

  function armIdle() {
    clearTimeout(idle);
    idle = api.later(() => phase === 'input' && fail('Too slow! ⏰'), 7000);
  }

  function fail(text) {
    phase = 'out';
    token++;
    clearTimeout(idle);
    sfx.bad();
    vibrate(250);
    const done = level - 1;
    msg.textContent = text;
    msg.className = 'e-msg bad';
    lvlEl.textContent = `You reached level ${done}`;
    api.submit('p', { lvl: done, out: 1 }, (st) => !st.game || st.game.sub !== 'play' || !!(st.game.prog[api.me] && st.game.prog[api.me].out));
    api.later(() => (msg.textContent = 'Watching the others…'), 1600);
  }

  pads.forEach((pad, i) =>
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (phase !== 'input') return;
      flash(i, 180);
      if (seq[idx] !== i) {
        pad.classList.add('wrongpad');
        api.later(() => pad.classList.remove('wrongpad'), 500);
        fail('Oops! 💥');
        return;
      }
      idx++;
      armIdle();
      if (idx === level + 2) {
        phase = 'idle';
        clearTimeout(idle);
        api.send('p', { lvl: level });
        msg.textContent = level % 3 === 0 ? '🔥 On fire!' : '✅ Nice!';
        msg.className = 'e-msg good';
        level++;
        api.later(playLevel, 900);
      }
    })
  );

  if (phase === 'out') {
    msg.textContent = 'Watching the others…';
    lvlEl.textContent = `You reached level ${mine.lvl}`;
  } else api.later(playLevel, 600);

  const update = (st) => {
    const sg = st.game;
    const ids = Object.keys(st.players).filter((id) => api.online(id) || sg.prog[id]);
    ids.sort((a, b) => ((sg.prog[b] && sg.prog[b].lvl) || 0) - ((sg.prog[a] && sg.prog[a].lvl) || 0));
    others.replaceChildren(
      ...ids.map((id) => {
        const p = sg.prog[id];
        return h('div', { class: `e-o ${p && p.out ? 'out' : ''} ${id === api.me ? 'me' : ''}` }, chip(st.players[id]), h('b', null, p ? `Lv ${p.lvl}` : 'Lv 0'), p && p.out ? h('span', null, '💥') : h('span', null, '🎵'));
      })
    );
  };
  update(api.st);
  return { update };
}

function results(el, api, g) {
  const st = api.st;
  const ids = (g.order || []).filter((id) => st.players[id]);
  el.append(
    h('div', { class: 'echo' },
      h('h2', { class: 'center' }, ids.length && st.players[ids[0]] ? `🦜 ${st.players[ids[0]].name} has the best memory!` : 'Copycat results'),
      h('div', { class: 'reslist' },
        ...ids.map((id) =>
          h('div', { class: `resrow ${id === api.me ? 'me' : ''}` },
            h('span', { class: 'rr-rank' }, ['🥇', '🥈', '🥉'][g.rank[id]] || `${g.rank[id] + 1}.`),
            chip(st.players[id]),
            h('span', { class: 'rr-val' }, `Level ${g.prog[id] ? g.prog[id].lvl : 0}`),
            h('b', { class: 'rr-pts' }, `+${g.pts[id] || 0}`)))))
  );
  if (g.pts[api.me]) sfx.pop();
}

