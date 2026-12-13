import { h, sfx, vibrate, fmtNum, countUp } from '../util.js';
import { av, chip, waitingRow, rankPoints } from '../ui.js';
import { NUMBERS } from '../content.js';

const QN = 4;
const QTIME = 25000;
const PTS = [500, 300, 200, 120, 80];

function ask(c, g, i) {
  g.qi = i;
  g.sub = 'q';
  g.qIdx = g.list[i];
  g.ans = {};
  g.res = {};
  c.setTimer(QTIME);
}

function reveal(c, g) {
  const truth = NUMBERS[g.qIdx][1];
  const ids = Object.keys(g.ans).filter((id) => c.players[id]);
  const err = (id) => Math.abs(g.ans[id] - truth) / Math.max(Math.abs(truth), 1);
  ids.sort((a, b) => err(a) - err(b));
  let rank = 0;
  ids.forEach((id, i) => {
    if (i > 0 && err(ids[i - 1]) !== err(id)) rank = i;
    const e = err(id);
    const bull = e <= 0.005;
    const pts = rankPoints(rank, PTS) + (bull ? 250 : 0);
    g.res[id] = { rank, bull, pts: c.award(id, pts) };
  });
  g.sub = 'rev';
  c.setTimer(8000);
}

export default {
  id: 'ballpark',
  name: 'Ballpark',
  emoji: '🎯',
  color: '#3DDC97',
  tagline: 'Nobody knows the exact number — so who gets closest?',
  how: ['Type your best guess for each number question.', 'The closest guess wins the most points.', 'Hit it (almost) exactly for a 🎯 BULLSEYE bonus!'],
  minPlayers: 1,

  init(c) {
    const g = { list: c.take('numbers', QN, NUMBERS.length) };
    ask(c, g, 0);
    return g;
  },
  key: (g) => `${g.qi}:${g.sub}`,
  input(c, g, from, a, d) {
    if (a !== 'n' || g.sub !== 'q' || d.qi !== g.qi || from in g.ans) return;
    const v = Number(d.v);
    if (!isFinite(v) || Math.abs(v) > 1e13) return;
    g.ans[from] = v;
  },
  tick(c, g) {
    if (g.sub === 'q') {
      const act = c.active();
      if ((act.length && act.every((id) => id in g.ans)) || c.timeUp()) reveal(c, g);
    } else if (g.sub === 'rev' && c.timeUp()) {
      if (g.qi + 1 < g.list.length) ask(c, g, g.qi + 1);
      else return 'done';
    }
  },

  mount(el, api) {
    const g = api.g;
    const [q, truth, unit] = NUMBERS[g.qIdx];
    const qi = g.qi;
    const box = h('div', { class: 'ballpark' },
      h('div', { class: 'qmeta' }, h('span', { class: 'cat' }, '🎯 Guess the number'), h('span', null, `${qi + 1} of ${g.list.length}`), g.sub === 'q' ? h('span', { class: 'secs js-secs' }) : h('span')),
      h('div', { class: 'qtext' }, q),
      h('div', { class: 'unit' }, `Answer in: ${unit}`));
    el.append(box);

    if (g.sub === 'q') return keypad(box, api, qi, unit);

    // Reveal
    const st = api.st;
    const ids = Object.keys(g.res).sort((a, b) => g.res[a].rank - g.res[b].rank);
    const truthEl = h('div', { class: 'truth' }, '0');
    const maxDiff = Math.max(1e-9, ...ids.map((id) => Math.abs(g.ans[id] - truth)));
    const line = h('div', { class: 'nline' }, h('div', { class: 'nl-axis' }), h('div', { class: 'nl-truth' }, '🎯'));
    ids.forEach((id, i) => {
      const k = (g.ans[id] - truth) / maxDiff;
      const x = 50 + 44 * Math.max(-1, Math.min(1, k));
      line.append(h('div', { class: 'nl-mark', style: { '--x': `${x}%`, top: `${8 + (i % 3) * 30}px`, transitionDelay: `${0.6 + i * 0.12}s` } }, av(st.players[id], 's')));
    });
    box.append(
      h('div', { class: 'truthbox' }, h('small', null, 'The answer is'), truthEl, h('small', null, unit)),
      line,
      h('div', { class: 'reslist' },
        ...ids.map((id) => {
          const r = g.res[id];
          const diff = g.ans[id] - truth;
          return h('div', { class: `resrow ${id === api.me ? 'me' : ''}` },
            h('span', { class: 'rr-rank' }, ['🥇', '🥈', '🥉'][r.rank] || `${r.rank + 1}.`),
            chip(st.players[id]),
            h('span', { class: 'rr-val' }, h('b', null, fmtNum(g.ans[id])), h('small', null, diff === 0 ? ' exact!' : ` (${diff > 0 ? '+' : '−'}${fmtNum(Math.abs(diff))})`)),
            h('b', { class: 'rr-pts' }, r.bull ? `🎯 +${r.pts}` : `+${r.pts}`));
        }),
        ...api.activeIds().filter((id) => !(id in g.res)).map((id) => h('div', { class: 'resrow bad' }, h('span', { class: 'rr-rank' }, '–'), chip(st.players[id]), h('span', { class: 'rr-val' }, 'No guess'), h('b', { class: 'rr-pts' }, '+0'))))
    );
    requestAnimationFrame(() => line.classList.add('go'));
    const dec = String(truth).includes('.') ? 3 : 0;
    if (dec) {
      truthEl.textContent = fmtNum(truth);
    } else countUp(truthEl, 0, truth, 1100);
    const mine = g.res[api.me];
    api.later(() => (mine && mine.rank === 0 ? (sfx.good(), vibrate(30)) : sfx.pop()), 1100);
  },
};

function keypad(box, api, qi, unit) {
  let val = '';
  let locked = api.me in api.g.ans;
  const disp = h('div', { class: 'kdisp' });
  const lockBtn = h('button', { class: 'btn big primary lockbtn', onclick: lock }, 'Lock in ✔');
  const status = h('div', { class: 'statusline' });
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];
  const pad = h('div', { class: 'keypad' }, ...keys.map((k) => h('button', { class: `key ${k === '⌫' ? 'del' : ''}`, onclick: () => press(k) }, k)));
  box.append(disp, pad, lockBtn, status);

  function paint() {
    if (locked) {
      const v = api.g.ans[api.me];
      disp.replaceChildren(h('span', { class: 'locked' }, `Locked: ${fmtNum(v != null ? v : Number(val))}`));
      pad.classList.add('dim');
      lockBtn.disabled = true;
      lockBtn.textContent = 'Waiting for others…';
      return;
    }
    const n = val === '' ? '' : val.includes('.') ? (() => { const [a, b] = val.split('.'); return `${Number(a || 0).toLocaleString('en-US')}.${b}`; })() : Number(val).toLocaleString('en-US');
    disp.replaceChildren(n ? h('span', null, n) : h('span', { class: 'ph' }, 'Type a number'), h('small', null, ` ${unit}`));
    lockBtn.disabled = val === '' || val === '.';
  }
  function press(k) {
    if (locked) return;
    sfx.tap();
    if (k === '⌫') val = val.slice(0, -1);
    else if (k === '.') { if (!val.includes('.')) val = (val || '0') + '.'; }
    else if (val.replace('.', '').length < 12) val = val === '0' ? k : val + k;
    paint();
  }
  function lock() {
    if (locked || val === '' || val === '.') return;
    const v = Number(val);
    if (!isFinite(v)) return;
    locked = true;
    sfx.pop();
    vibrate(15);
    api.submit('n', { qi, v }, (st) => !st.game || st.game.qi !== qi || st.game.sub !== 'q' || api.me in st.game.ans);
    paint();
    disp.replaceChildren(h('span', { class: 'locked' }, `Locked: ${fmtNum(v)}`));
  }
  api.listen(document, 'keydown', (e) => {
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === '.' || e.key === ',') press('.');
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') lock();
  });
  paint();
  if (locked) paint();
  const update = (st) => {
    const sg = st.game;
    status.replaceChildren(waitingRow(st, api.activeIds(), (id) => id in sg.ans));
  };
  update(api.st);
  return { update };
}
