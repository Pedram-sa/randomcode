import { h, sfx, vibrate } from '../util.js';
import { av, waitingRow } from '../ui.js';
import { LIKELY } from '../content.js';

const QN = 4;
const VTIME = 20000;

function ask(c, g, i) {
  g.qi = i;
  g.sub = 'vote';
  g.qIdx = g.list[i];
  g.votes = {};
  g.pts = {};
  g.top = [];
  c.setTimer(VTIME);
}

function reveal(c, g) {
  const counts = {};
  for (const t of Object.values(g.votes)) counts[t] = (counts[t] || 0) + 1;
  const max = Math.max(0, ...Object.values(counts));
  g.top = max > 0 ? Object.keys(counts).filter((t) => counts[t] === max) : [];
  const voters = Object.keys(g.votes);
  const unanimous = voters.length >= 2 && g.top.length === 1 && max === voters.length;
  for (const v of voters) if (g.top.includes(g.votes[v]) && max >= 2) g.pts[v] = c.award(v, 250 + (unanimous ? 100 : 0));
  g.unanimous = unanimous;
  g.sub = 'rev';
  c.setTimer(7500);
}

export default {
  id: 'likely',
  name: "Who's Most Likely?",
  emoji: '🤭',
  color: '#F15BB5',
  tagline: 'Vote for the person who fits best — score by agreeing with everyone else',
  how: ['Read the question, then vote for a player (you can pick yourself!).', 'If you vote with the majority, you score points.', 'Everyone sees the results… no hiding! 😂'],
  minPlayers: 3,

  init(c) {
    const g = { list: c.take('likely', QN, LIKELY.length) };
    ask(c, g, 0);
    return g;
  },
  key: (g) => `${g.qi}:${g.sub}`,
  input(c, g, from, a, d) {
    if (a !== 'v' || g.sub !== 'vote' || d.qi !== g.qi || g.votes[from]) return;
    if (!c.players[d.t]) return;
    g.votes[from] = d.t;
  },
  tick(c, g) {
    if (g.sub === 'vote') {
      const act = c.active();
      if ((act.length && act.every((id) => g.votes[id])) || c.timeUp()) reveal(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) {
      if (g.qi + 1 < g.list.length) ask(c, g, g.qi + 1);
      else return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    const st = api.st;
    const prompt = LIKELY[g.qIdx];
    const qi = g.qi;
    const box = h('div', { class: 'likely' },
      h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, '🤭 Vote'), h('span', null, `${qi + 1} of ${g.list.length}`), g.sub === 'vote' ? h('span', { class: 'secs js-secs' }) : h('span')),
      h('div', { class: 'qtext' }, h('small', null, "Who's most likely to…"), h('div', null, `${prompt}?`)));
    el.append(box);

    if (g.sub === 'vote') {
      let voted = g.votes[api.me] || null;
      const ids = Object.keys(st.players).filter((id) => api.online(id) || id in g.votes).sort((a, b) => st.players[a].order - st.players[b].order);
      const btns = {};
      const grid = h('div', { class: 'vgrid' },
        ...ids.map((id) => (btns[id] = h('button', { class: 'vbtn', style: { '--pc': st.players[id].color }, onclick: () => vote(id) }, av(st.players[id], 'l'), h('b', null, st.players[id].name), id === api.me ? h('small', null, '(you)') : null))));
      const status = h('div', { class: 'statusline' });
      box.append(grid, status);
      const paint = () => {
        for (const [id, b] of Object.entries(btns)) {
          b.classList.toggle('on', id === voted);
          b.classList.toggle('dim', !!voted && id !== voted);
          b.disabled = !!voted;
        }
      };
      function vote(id) {
        if (voted) return;
        voted = id;
        sfx.pop();
        vibrate(15);
        paint();
        api.submit('v', { qi, t: id }, (s) => !s.game || s.game.qi !== qi || s.game.sub !== 'vote' || !!s.game.votes[api.me]);
      }
      paint();
      const update = (s) => {
        status.replaceChildren(voted ? h('span', { class: 'locked' }, 'Voted 🤫 ') : h('span', { class: 'muted' }, 'Tap a player '), waitingRow(s, api.activeIds(), (id) => !!s.game.votes[id]));
      };
      update(st);
      return { update };
    }

    // Reveal
    const counts = {};
    for (const [v, t] of Object.entries(g.votes)) (counts[t] ||= []).push(v);
    const order = Object.keys(counts).sort((a, b) => counts[b].length - counts[a].length);
    const max = order.length ? counts[order[0]].length : 0;
    const topNames = g.top.map((id) => st.players[id] && st.players[id].name).filter(Boolean);
    box.append(
      h('div', { class: 'lk-head' },
        g.top.length ? h('div', { class: 'lk-avs' }, ...g.top.map((id) => av(st.players[id], 'xl'))) : null,
        h('h2', null,
          g.top.length === 0 ? 'Nobody voted! 🦗' : g.top.length === 1 ? `${topNames[0]}!` : `It's a tie: ${topNames.join(' & ')}!`),
        g.unanimous ? h('div', { class: 'pill on' }, '🤝 Everyone agreed! +100 bonus') : null),
      h('div', { class: 'bars' },
        ...order.map((id) =>
          h('div', { class: 'bar', style: { '--pc': st.players[id].color } },
            h('div', { class: 'bar-who' }, av(st.players[id], 's'), h('b', null, st.players[id].name)),
            h('div', { class: 'bar-track' },
              h('div', { class: 'bar-fill', style: { width: `${(100 * counts[id].length) / Math.max(1, max)}%` } },
                ...counts[id].map((v) => st.players[v] && av(st.players[v], 's')))),
            h('b', { class: 'bar-n' }, counts[id].length)))),
      h('div', { class: `verdict ${g.pts[api.me] ? 'good' : 'bad'}` },
        g.pts[api.me] ? [h('b', null, `+${g.pts[api.me]}`), ' You read the room! 🧠'] : g.votes[api.me] ? (max < 2 ? 'Everyone voted differently! 🙃' : 'Nobody agreed with you 🙃') : "You didn't vote ⏰")
    );
    if (g.pts[api.me]) sfx.good(); else sfx.pop();
  },
};
