import { h } from './util.js';

export const AVATARS = ['🦊', '🐼', '🐸', '🐯', '🦁', '🐵', '🐨', '🐷', '🐮', '🐰', '🐙', '🦄', '🐲', '🐧', '🦉', '🐢', '🐳', '🦖', '🐝', '🦋', '🐱', '🐶', '🐻', '🐔'];
export const COLORS = ['#FF5D73', '#FFB627', '#3DDC97', '#4CC9F0', '#B37BFF', '#F15BB5', '#FF8C42', '#2EC4B6', '#FFD93D', '#7BD3EA', '#EF476F', '#A1E44D'];

export function av(p, size = 'm') {
  if (!p) return h('span', { class: `av av-${size}` }, '❔');
  return h('span', { class: `av av-${size}`, style: { '--pc': p.color } }, p.avatar);
}

export function chip(p, extra) {
  return h('span', { class: 'chip', style: { '--pc': p?.color || '#888' } }, av(p, 's'), h('b', null, p?.name || '???'), extra || null);
}

// Row of avatars for the players taking part, ticked when they've answered.
export function waitingRow(st, ids, doneFn) {
  return h(
    'div',
    { class: 'waitrow' },
    ids.map((id) => {
      const p = st.players[id];
      if (!p) return null;
      const done = doneFn(id);
      return h('span', { class: `wr ${done ? 'done' : ''}`, title: p.name }, av(p, 's'), done ? h('i', null, '✓') : null);
    })
  );
}

export function secs(cls = '') {
  return h('span', { class: `js-secs ${cls}` });
}

export function rankPoints(rank, table) {
  return rank < table.length ? table[rank] : table[table.length - 1];
}
