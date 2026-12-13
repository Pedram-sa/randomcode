import { h, sfx, vibrate, clamp, shuffle } from '../util.js';
import { av, waitingRow } from '../ui.js';
import { TRIVIA } from '../content.js';

const QN = 6;
const QTIME = 15000;
const SHAPES = ['▲', '◆', '●', '■'];

function ask(c, g, i) {
  g.qi = i;
  g.sub = 'q';
  g.qIdx = g.list[i];
  g.order = shuffle([0, 1, 2, 3]);
  g.picks = {};
  g.pts = {};
  g.bonus = {};
  c.setTimer(QTIME);
}

function reveal(c, g) {
  const ans = g.order.indexOf(0);
  for (const id of Object.keys(c.players)) {
    const pk = g.picks[id];
    if (pk && pk.o === ans) {
      const streak = (g.streak[id] = (g.streak[id] || 0) + 1);
      const speed = Math.round((500 * (1 - pk.ms / QTIME)) / 10) * 10;
      const bonus = Math.min(300, 100 * (streak - 1));
      g.bonus[id] = bonus;
      g.pts[id] = c.award(id, 500 + Math.max(0, speed) + bonus);
    } else g.streak[id] = 0;
  }
  g.sub = 'rev';
  c.setTimer(5500);
}

export default {
  id: 'trivia',
  name: 'Brain Blitz',
  emoji: '🧠',
  color: '#4CC9F0',
  tagline: 'Quick-fire quiz — faster answers score more',
  how: ['Pick the right answer before time runs out.', 'The quicker you answer, the more points.', 'Get several right in a row for a 🔥 streak bonus!'],
  minPlayers: 1,

  init(c) {
    const g = { list: c.take('trivia', QN, TRIVIA.length), streak: {} };
    ask(c, g, 0);
    return g;
  },
  key: (g) => `${g.qi}:${g.sub}`,
  input(c, g, from, a, d) {
    if (a !== 'a' || g.sub !== 'q' || d.qi !== g.qi || g.picks[from]) return;
    if (![0, 1, 2, 3].includes(d.o)) return;
    g.picks[from] = { o: d.o, ms: clamp(Number(d.ms) || QTIME, 0, QTIME) };
  },
  tick(c, g) {
    if (g.sub === 'q') {
      const act = c.active();
      if ((act.length && act.every((id) => g.picks[id])) || c.timeUp()) reveal(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) {
      if (g.qi + 1 < g.list.length) ask(c, g, g.qi + 1);
      else return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    const row = TRIVIA[g.qIdx];
    const opts = g.order.map((k) => row[1 + k]);
    const ans = g.order.indexOf(0);
    const qi = g.qi;
    const head = h('div', { class: 'qmeta' },
      h('span', { class: 'cat' }, row[5]),
      h('span', null, `Question ${qi + 1} of ${g.list.length}`),
      g.sub === 'q' ? h('span', { class: 'secs js-secs' }) : h('span'));
    const qtext = h('div', { class: 'qtext' }, row[0]);
    const box = h('div', { class: 'trivia' }, head, qtext);
    el.append(box);

    if (g.sub === 'q') {
      const t0 = performance.now();
      let picked = g.picks[api.me] ? g.picks[api.me].o : -1;
      const btns = opts.map((o, i) =>
        h('button', { class: `opt o${i}`, onclick: () => pick(i) }, h('span', { class: 'shape' }, SHAPES[i]), h('span', { class: 'otext' }, o)));
      const status = h('div', { class: 'statusline' });
      box.append(h('div', { class: 'opts' }, ...btns), status);
      const paint = () => btns.forEach((b, i) => {
        b.classList.toggle('picked', i === picked);
        b.classList.toggle('dim', picked >= 0 && i !== picked);
        b.disabled = picked >= 0;
      });
      function pick(i) {
        if (picked >= 0) return;
        picked = i;
        sfx.pop();
        vibrate(15);
        paint();
        const ms = Math.round(performance.now() - t0);
        api.submit('a', { qi, o: i, ms }, (st) => !st.game || st.game.qi !== qi || st.game.sub !== 'q' || !!st.game.picks[api.me]);
      }
      paint();
      const update = (st) => {
        const sg = st.game;
        status.replaceChildren(
          picked >= 0 ? h('span', { class: 'locked' }, 'Locked in! ') : h('span', { class: 'muted' }, 'Tap an answer '),
          waitingRow(st, api.activeIds(), (id) => !!sg.picks[id]));
      };
      update(api.st);
      return { update };
    }

    // Reveal
    const st = api.st;
    const mine = g.picks[api.me];
    const right = mine && mine.o === ans;
    box.append(
      h('div', { class: 'opts rev' },
        ...opts.map((o, i) =>
          h('div', { class: `opt o${i} ${i === ans ? 'correct' : 'wrong'} ${mine && mine.o === i ? 'mine' : ''}` },
            h('span', { class: 'shape' }, i === ans ? '✓' : SHAPES[i]),
            h('span', { class: 'otext' }, o),
            h('span', { class: 'pickers' },
              ...Object.keys(g.picks).filter((id) => g.picks[id].o === i && st.players[id]).map((id) => av(st.players[id], 's')))))),
      h('div', { class: `verdict ${right ? 'good' : 'bad'}` },
        right
          ? [h('b', null, `+${g.pts[api.me]}`), g.bonus[api.me] ? h('span', null, ` 🔥 ${g.streak[api.me]} in a row!`) : h('span', null, ' Correct!')]
          : mine ? 'Not quite! 🙈' : "Time's up! ⏰")
    );
    if (right) { sfx.good(); vibrate(30); } else { sfx.bad(); }
  },
};
