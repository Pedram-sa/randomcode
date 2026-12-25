import { h, $, uid, roomCode, sfx, unlockAudio, isMuted, setMuted, confetti, toast, vibrate, shuffle, countUp } from './util.js';
import { connect } from './net.js';
import { bus } from './bus.js';
import { GAMES, GAME_LIST } from './games/index.js';
import { AVATARS, COLORS, av, chip } from './ui.js';

// ---------------------------------------------------------------------------
// Identity: one id per browser tab (survives reloads), profile remembered.
// ---------------------------------------------------------------------------
let myId = sessionStorage.getItem('kf_id');
if (!myId) {
  myId = uid(12);
  sessionStorage.setItem('kf_id', myId);
}
bus.myId = myId;

const profile = {
  name: localStorage.getItem('kf_name') || '',
  avatar: localStorage.getItem('kf_avatar') || AVATARS[Math.floor(Math.random() * AVATARS.length)],
};
if (!AVATARS.includes(profile.avatar)) profile.avatar = AVATARS[0];

const S = {
  room: null,
  net: null,
  connected: false,
  state: null,
  online: new Set([myId]),
  members: [],
  creating: false,
  status: 'home', // home | room | notfound | replaced
  key: null,
  screen: null,
  api: null,
  sentAt: 0,
  lastStateAt: 0,
  joinAt: 0,
  flushT: null,
  needAt: 0,
};

const isHost = () => !!S.state && S.state.hostId === myId;
const onlineIds = () => (S.state ? Object.keys(S.state.players).filter((id) => S.online.has(id)) : []);
const urlRoom = () => (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

// ---------------------------------------------------------------------------
// Room session
// ---------------------------------------------------------------------------
function enterRoom(code, creating) {
  leaveRoom(true);
  S.room = code;
  S.creating = creating;
  S.state = null;
  S.status = 'room';
  S.online = new Set([myId]);
  S.members = [];
  S.joinAt = Date.now();
  S.connected = false;
  history.replaceState(null, '', `?room=${code}`);
  sessionStorage.setItem('kf_room', code);
  const meta = { name: profile.name, avatar: profile.avatar };
  S.net = connect(code, myId, meta, { onMessage, onPresence, onStatus, onReplaced });
  bus.send = (d) => (S.net ? S.net.send(d) : false);
  if (creating) {
    S.state = newRoomState(code);
    addPlayer(myId, meta);
    commit();
  }
  keepAwake();
  render();
}

function leaveRoom(silent) {
  if (!silent) {
    sessionStorage.removeItem('kf_room');
    sessionStorage.removeItem('kf_snap');
  }
  if (S.net) S.net.close();
  S.net = null;
  S.room = null;
  S.state = null;
  S.status = 'home';
  S.connected = false;
  if (!silent) {
    history.replaceState(null, '', location.pathname);
    render();
  }
}

function newRoomState(code) {
  return {
    code,
    epoch: 1,
    v: 0,
    hostId: myId,
    players: {},
    nextOrder: 0,
    phase: 'lobby',
    settings: { mode: 'mix', rounds: 5 },
    playlist: [],
    roundIdx: -1,
    matchId: 0,
    mult: 1,
    game: null,
    deadline: 0,
    total: 0,
    gains: {},
    used: {},
  };
}

function cleanName(n) {
  return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 14) || 'Player';
}

function addPlayer(id, meta) {
  const st = S.state;
  const usedColors = new Set(Object.values(st.players).map((p) => p.color));
  const color = COLORS.find((c) => !usedColors.has(c)) || COLORS[st.nextOrder % COLORS.length];
  let name = cleanName(meta && meta.name);
  const names = new Set(Object.values(st.players).map((p) => p.name.toLowerCase()));
  if (names.has(name.toLowerCase())) {
    let i = 2;
    while (names.has(`${name} ${i}`.toLowerCase())) i++;
    name = `${name.slice(0, 11)} ${i}`;
  }
  st.players[id] = {
    name,
    avatar: meta && AVATARS.includes(meta.avatar) ? meta.avatar : AVATARS[st.nextOrder % AVATARS.length],
    color,
    score: 0,
    order: st.nextOrder++,
  };
}

// ---- Networking callbacks ---------------------------------------------------

function onMessage(from, d) {
  if (!d || typeof d !== 'object') return;
  if (d.t !== 'state' && d.t !== 'need') active(); // somebody is playing
  switch (d.t) {
    case 'state':
      onState(d.s);
      break;
    case 'in':
      if (isHost()) handleInput(from, d.a, d.d);
      break;
    case 'need':
      if (isHost()) broadcastState();
      break;
    case 'react':
      showReaction(from, d.e);
      break;
    default:
      bus.emit(d.t, from, d);
  }
}

function onPresence(members) {
  S.members = members;
  S.online = new Set(members.map((m) => m.id));
  S.online.add(myId);
  const st = S.state;
  if (st) {
    // Give a host who blipped offline a moment to come back before replacing them.
    if (!S.online.has(st.hostId) && !S.electT) {
      S.electT = setTimeout(() => {
        S.electT = null;
        if (S.state && S.connected && !S.online.has(S.state.hostId)) electHost();
      }, 2500);
    }
    if (isHost()) syncPlayers();
  }
  render();
}

function onStatus(online) {
  S.connected = online;
  if (online) {
    S.lastStateAt = Date.now();
    if (isHost()) broadcastState();
    else requestState();
    bus.emit('reconnected', myId, {});
  }
  renderChrome();
}

function onReplaced() {
  S.status = 'replaced';
  if (S.net) S.net.close();
  S.net = null;
  render();
}

function requestState() {
  S.needAt = Date.now();
  S.net && S.net.send({ t: 'need' });
}

function onState(s) {
  if (!s || typeof s !== 'object' || !s.players) return;
  const cur = S.state;
  if (cur) {
    if (s.epoch < cur.epoch) {
      // A former host just woke up: tell it who is in charge now.
      if (isHost() && Date.now() - S.sentAt > 200) broadcastState();
      return;
    }
    if (s.epoch === cur.epoch) {
      if (isHost() && s.hostId !== myId) {
        // Two hosts at once (rare): the player who joined first keeps it.
        const mine = cur.players[myId] ? cur.players[myId].order : 1e9;
        const theirs = cur.players[s.hostId] ? cur.players[s.hostId].order : 1e9;
        if (mine < theirs) {
          broadcastState();
          return;
        }
      } else if (s.v <= cur.v) {
        if (s.v === cur.v && !isHost()) {
          // Heartbeat: gently correct the timer.
          const d = s.left ? Date.now() + s.left : 0;
          if (Math.abs(d - cur.deadline) > 500) cur.deadline = d;
          S.lastStateAt = Date.now();
        }
        return;
      }
    }
  }
  s.deadline = s.left ? Date.now() + s.left : 0;
  delete s.left;
  S.state = s;
  S.lastStateAt = Date.now();
  if (!s.players[myId] && s.hostId !== myId) requestState();
  render();
}

function electHost() {
  const st = S.state;
  const cands = Object.keys(st.players)
    .filter((id) => S.online.has(id))
    .sort((a, b) => st.players[a].order - st.players[b].order);
  const next = cands[0] || myId;
  if (next === myId) takeOver();
}

function takeOver() {
  const st = S.state;
  if (st.hostId !== myId) {
    st.hostId = myId;
    st.epoch++;
    st.v = 0;
    syncPlayers();
    commit();
  }
}

function syncPlayers() {
  const st = S.state;
  let changed = false;
  for (const m of S.members) {
    if (!st.players[m.id]) {
      addPlayer(m.id, m.meta);
      changed = true;
      if (m.id !== myId) {
        sfx.join();
        toast(`${st.players[m.id].avatar} ${st.players[m.id].name} joined!`);
      }
    }
  }
  if (!st.players[myId]) {
    addPlayer(myId, profile);
    changed = true;
  }
  if (changed) commit();
}

// ---- Host: authoritative state ---------------------------------------------

function commit() {
  if (!S.state) return;
  S.state.v++;
  render();
  if (!S.flushT) {
    S.flushT = setTimeout(() => {
      S.flushT = null;
      broadcastState();
    }, 15);
  }
}

function broadcastState() {
  const st = S.state;
  if (!st || !isHost() || !S.net) return;
  const s = Object.assign({}, st, { left: st.deadline ? Math.max(1, st.deadline - Date.now()) : 0 });
  delete s.deadline;
  S.net.send({ t: 'state', s });
  S.sentAt = Date.now();
}

function mutate(fn) {
  const st = S.state;
  const before = JSON.stringify(st);
  try {
    fn();
  } catch (e) {
    console.error(e);
  }
  if (S.state === st && JSON.stringify(st) !== before) commit();
}

function ctx() {
  const st = S.state;
  return {
    st,
    get now() { return Date.now(); },
    mult: st.mult || 1,
    players: st.players,
    active: () => onlineIds(),
    setTimer(ms) {
      st.deadline = Date.now() + ms;
      st.total = ms;
    },
    clearTimer() {
      st.deadline = 0;
      st.total = 0;
    },
    timeUp: () => !!st.deadline && Date.now() >= st.deadline,
    left: () => (st.deadline ? Math.max(0, st.deadline - Date.now()) : 0),
    award(id, pts) {
      const p = st.players[id];
      if (!p || !pts) return 0;
      const v = Math.round(pts * (st.mult || 1));
      p.score += v;
      st.gains[id] = (st.gains[id] || 0) + v;
      return v;
    },
    take(bank, n, size) {
      const used = st.used[bank] || (st.used[bank] = []);
      let pool = [];
      for (let i = 0; i < size; i++) if (!used.includes(i)) pool.push(i);
      if (pool.length < n) {
        used.length = 0;
        pool = Array.from({ length: size }, (_, i) => i);
      }
      const out = shuffle(pool).slice(0, n);
      used.push(...out);
      return out;
    },
    name: (id) => (st.players[id] ? st.players[id].name : 'Someone'),
    seed: () => Math.floor(Math.random() * 2147483647),
  };
}

function handleInput(from, a, d) {
  const st = S.state;
  if (!st || !st.players[from] || typeof a !== 'string') return;
  if (st.phase !== 'play' || !st.game) return;
  const G = GAMES[st.game.id];
  mutate(() => G.input(ctx(), st.game, from, a, d && typeof d === 'object' ? d : {}));
}

function eligibleGames(n) {
  return GAME_LIST.filter((g) => n >= g.minPlayers);
}

function buildPlaylist(settings, n) {
  const rounds = settings.rounds;
  if (settings.mode !== 'mix') return Array(rounds).fill(settings.mode);
  const pool = eligibleGames(n).map((g) => g.id);
  const out = [];
  let bag = [];
  while (out.length < rounds) {
    if (!bag.length) bag = shuffle(pool);
    let g = bag.shift();
    if (out[out.length - 1] === g && bag.length) {
      bag.push(g);
      g = bag.shift();
    }
    out.push(g);
  }
  return out;
}

const host = {
  setMode(mode) {
    mutate(() => {
      S.state.settings.mode = mode;
      if (mode !== 'mix' && S.state.settings.rounds > 3 && GAMES[mode].long) S.state.settings.rounds = 1;
    });
  },
  setRounds(n) {
    mutate(() => (S.state.settings.rounds = n));
  },
  start() {
    const st = S.state;
    const n = onlineIds().length;
    const mode = st.settings.mode;
    if (mode !== 'mix' && n < GAMES[mode].minPlayers) {
      toast(`${GAMES[mode].name} needs at least ${GAMES[mode].minPlayers} players`, 'warn');
      return;
    }
    mutate(() => {
      st.playlist = buildPlaylist(st.settings, n);
      st.roundIdx = -1;
      st.matchId++;
      for (const p of Object.values(st.players)) p.score = 0;
      nextRound();
    });
  },
  skip() {
    mutate(() => {
      if (S.state.phase === 'results' || S.state.phase === 'intro') S.state.deadline = Date.now();
    });
  },
  again() {
    host.start();
  },
  lobby() {
    mutate(() => {
      const st = S.state;
      st.phase = 'lobby';
      st.game = null;
      st.deadline = 0;
      st.total = 0;
    });
  },
  kick(id) {
    mutate(() => {
      if (id !== myId && !S.online.has(id)) delete S.state.players[id];
    });
  },
};

function nextRound() {
  const st = S.state;
  st.roundIdx++;
  if (st.roundIdx >= st.playlist.length) {
    st.phase = 'final';
    st.game = null;
    st.deadline = 0;
    st.total = 0;
    return;
  }
  const n = onlineIds().length;
  let id = st.playlist[st.roundIdx];
  if (n < GAMES[id].minPlayers) {
    const alt = eligibleGames(n).filter((g) => g.id !== st.playlist[st.roundIdx - 1]);
    if (alt.length) id = st.playlist[st.roundIdx] = alt[Math.floor(Math.random() * alt.length)].id;
  }
  st.mult = st.playlist.length > 1 && st.roundIdx === st.playlist.length - 1 ? 2 : 1;
  st.game = { id };
  st.gains = {};
  st.phase = 'intro';
  const c = ctx();
  c.setTimer(st.roundIdx === 0 ? 7000 : 6000);
}

function beginGame() {
  const st = S.state;
  const G = GAMES[st.game.id];
  st.phase = 'play';
  st.game = Object.assign({ id: G.id }, G.init(ctx()));
}

function endRound() {
  const st = S.state;
  st.phase = 'results';
  ctx().setTimer(st.roundIdx === st.playlist.length - 1 ? 5000 : 9000);
}

function hostLoop() {
  if (!isHost()) return;
  const st = S.state;
  const now = Date.now();
  if (st.phase === 'intro' || st.phase === 'play' || st.phase === 'results') {
    mutate(() => {
      if (st.phase === 'intro' && now >= st.deadline) beginGame();
      else if (st.phase === 'play') {
        const G = GAMES[st.game.id];
        if (G.tick(ctx(), st.game) === 'done') endRound();
      } else if (st.phase === 'results' && now >= st.deadline) nextRound();
    });
  }
  if (Date.now() - S.sentAt > 2000) broadcastState();
}
setInterval(hostLoop, 100);

// Clients: keep in sync, join watchdog, silent-host watchdog.
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  // If this phone itself was asleep, silence says nothing about the host.
  if (now - lastTick > 2000) S.lastStateAt = now;
  lastTick = now;
  if (S.status !== 'room' || !S.net) return;
  if (!S.state) {
    if (S.connected && now - S.needAt > 1500) requestState();
    const others = S.members.filter((m) => m.id !== myId).length;
    if (now - S.joinAt > 4500 && S.connected && others === 0) {
      // Alone in the room: if this tab was playing here before, carry on.
      const snap = loadSnapshot(S.room);
      if (snap) {
        S.state = snap;
        S.state.hostId = myId;
        S.state.epoch++;
        S.state.v = 0;
        syncPlayers();
        commit();
        return;
      }
      S.status = 'notfound';
      if (S.net) S.net.close();
      S.net = null;
      render();
    } else if (now - S.joinAt > 9000 && others > 0) {
      // Nobody is sending a game: start one (lowest id decides).
      const ids = [...S.online].sort();
      if (ids[0] === myId) {
        S.state = newRoomState(S.room);
        syncPlayers();
        commit();
      }
    }
    return;
  }
  if (isHost() || !S.connected) return;
  const quiet = now - S.lastStateAt;
  if (quiet > 4000 && now - S.needAt > 1500) requestState();
  if (quiet > 7000) {
    // The host is connected but frozen (locked phone). Next in line takes over;
    // if that phone is frozen too, the one after it steps in a bit later.
    const st = S.state;
    const line = onlineIds().filter((id) => id !== st.hostId).sort((a, b) => st.players[a].order - st.players[b].order);
    const i = line.indexOf(myId);
    if (i >= 0 && quiet > 7000 + i * 4000) takeOver();
  }
}, 500);

// A game left open and forgotten lets go of its connection after a while, so
// it doesn't use up the relay's free allowance all night. One tap resumes it.
const NAP_AFTER = 20 * 60 * 1000;
let lastActive = Date.now();
const active = () => (lastActive = Date.now());
addEventListener('pointerdown', active, true);
addEventListener('keydown', active, true);
function nap() {
  if (S.status !== 'room' || !S.net || !S.net.sleep || S.napping) return;
  S.napping = true;
  S.net.sleep();
  const wake = () => {
    m.remove();
    S.napping = false;
    active();
    S.lastStateAt = Date.now();
    if (S.net) S.net.wake();
  };
  const m = h('div', { class: 'modal' },
    h('div', { class: 'card qrcard napcard' },
      h('h2', null, '😴 Taking a nap'),
      h('p', { class: 'muted' }, 'Nobody has played for a while, so the room went to sleep.'),
      h('button', { class: 'btn', onclick: wake }, 'Wake up!')));
  document.body.append(m);
}
setInterval(() => { if (Date.now() - lastActive > NAP_AFTER) nap(); }, 15000);

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
const root = $('#app');

function screenKey() {
  if (S.status === 'home') return 'home';
  if (S.status === 'notfound') return 'notfound';
  if (S.status === 'replaced') return 'replaced';
  const st = S.state;
  if (!st || !st.players[myId]) return 'connecting';
  const m = `${st.matchId}:${st.roundIdx}`;
  switch (st.phase) {
    case 'lobby': return 'lobby';
    case 'intro': return `intro:${m}`;
    case 'play': return `play:${m}:${st.game.id}:${GAMES[st.game.id].key(st.game)}`;
    case 'results': return `results:${m}`;
    case 'final': return `final:${st.matchId}`;
  }
  return 'connecting';
}

let snapAt = 0;
function saveSnapshot() {
  if (!S.state || Date.now() - snapAt < 1000) return;
  snapAt = Date.now();
  try { sessionStorage.setItem('kf_snap', JSON.stringify(S.state)); } catch {}
}
function loadSnapshot(room) {
  try {
    const s = JSON.parse(sessionStorage.getItem('kf_snap') || 'null');
    if (s && s.code === room && s.players && s.players[myId]) {
      if (s.deadline && s.deadline < Date.now()) s.deadline = Date.now() + 1500;
      return s;
    }
  } catch {}
  return null;
}

function render() {
  saveSnapshot();
  const key = screenKey();
  if (key !== S.key) {
    if (S.screen && S.screen.destroy) {
      try { S.screen.destroy(); } catch (e) { console.error(e); }
    }
    if (S.api) S.api._cleanup();
    S.key = key;
    const el = h('div', { class: 'screen' });
    S.api = makeApi();
    let scr = {};
    try {
      scr = buildScreen(key, el, S.api) || {};
    } catch (e) {
      console.error(e);
      el.append(h('div', { class: 'card center' }, 'Oops, something went wrong showing this screen.'));
    }
    S.screen = scr;
    root.replaceChildren(el);
    window.scrollTo(0, 0);
  } else if (S.screen && S.screen.update) {
    try { S.screen.update(S.state); } catch (e) { console.error(e); }
  }
  renderChrome();
}

function buildScreen(key, el, api) {
  const kind = key.split(':')[0];
  switch (kind) {
    case 'home': return homeScreen(el);
    case 'connecting': return connectingScreen(el);
    case 'notfound': return notFoundScreen(el);
    case 'replaced': return replacedScreen(el);
    case 'lobby': return lobbyScreen(el);
    case 'intro': return introScreen(el);
    case 'play': {
      const G = GAMES[S.state.game.id];
      el.classList.add('play', `g-${G.id}`);
      el.style.setProperty('--gc', G.color);
      return G.mount(el, api);
    }
    case 'results': return resultsScreen(el);
    case 'final': return finalScreen(el);
  }
}

// API handed to game screens.
function makeApi() {
  const timers = [];
  const api = {
    me: myId,
    get st() { return S.state; },
    get g() { return S.state.game; },
    isHost,
    online: (id) => S.online.has(id),
    activeIds: () => onlineIds(),
    p: (id) => S.state.players[id],
    left: () => (S.state && S.state.deadline ? Math.max(0, S.state.deadline - Date.now()) : 0),
    total: () => (S.state ? S.state.total : 0),
    send(a, d) {
      if (isHost()) handleInput(myId, a, d);
      else if (S.net) S.net.send({ t: 'in', a, d });
    },
    // Send, and keep re-sending until the host's state shows it arrived.
    submit(a, d, acked) {
      api.send(a, d);
      let n = 0;
      const t = setInterval(() => {
        if (!S.state || acked(S.state) || ++n > 15) {
          clearInterval(t);
          return;
        }
        api.send(a, d);
      }, 1200);
      timers.push(() => clearInterval(t));
    },
    later(fn, ms) {
      const t = setTimeout(fn, ms);
      timers.push(() => clearTimeout(t));
      return t;
    },
    every(fn, ms) {
      const t = setInterval(fn, ms);
      timers.push(() => clearInterval(t));
      return t;
    },
    listen(target, ev, fn, opts) {
      target.addEventListener(ev, fn, opts);
      timers.push(() => target.removeEventListener(ev, fn, opts));
    },
    frame(fn) {
      let alive = true;
      (function loop() {
        if (!alive) return;
        fn();
        requestAnimationFrame(loop);
      })();
      timers.push(() => (alive = false));
    },
    _cleanup() {
      while (timers.length) timers.pop()();
    },
  };
  return api;
}

// ---- Chrome: top bar, timer, banners, reactions ------------------------------

function renderChrome() {
  const bar = $('#bar');
  const inRoom = S.status === 'room' && S.state && S.state.players[myId];
  bar.hidden = !inRoom;
  $('#reactbtn').hidden = !inRoom;
  $('#netbanner').hidden = !(S.status === 'room' && S.net && !S.connected && S.state && !S.napping);
  if (!inRoom) {
    $('#timer').hidden = true;
    return;
  }
  const st = S.state;
  const me = st.players[myId];
  $('#bar-code').textContent = st.code;
  let mid = '';
  if (st.phase === 'lobby') mid = isHost() ? '👑 You are the host' : 'Lobby';
  else if (st.phase === 'final') mid = 'Game over';
  else if (st.game) mid = `Round ${st.roundIdx + 1}/${st.playlist.length} · ${GAMES[st.game.id].name}`;
  $('#bar-mid').textContent = mid;
  $('#bar-score').textContent = `⭐ ${me.score.toLocaleString('en-US')}`;
  $('#bar-av').replaceChildren(av(me, 's'));
  $('#mute').textContent = isMuted() ? '🔇' : '🔊';
}

let lastSec = -1;
function frameLoop() {
  const st = S.state;
  const tb = $('#timer');
  const hide = st && st.phase === 'play' && st.game && GAMES[st.game.id].hideTimer && GAMES[st.game.id].hideTimer(st.game);
  if (st && !hide && S.status === 'room' && st.deadline && st.total && (st.phase === 'play' || st.phase === 'intro')) {
    const left = Math.max(0, st.deadline - Date.now());
    tb.hidden = false;
    const k = Math.max(0, Math.min(1, left / st.total));
    tb.firstElementChild.style.transform = `scaleX(${k})`;
    tb.classList.toggle('low', left < 5000 && st.phase === 'play');
    const s = Math.ceil(left / 1000);
    for (const el of document.querySelectorAll('.js-secs')) el.textContent = s;
    if (s !== lastSec) {
      if (st.phase === 'intro' && s <= 3 && s >= 1) sfx.count(s);
      else if (st.phase === 'play' && s <= 3 && s >= 1 && !(st.game && GAMES[st.game.id].quietTimer)) sfx.tick();
      lastSec = s;
    }
  } else {
    tb.hidden = true;
    lastSec = -1;
  }
  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);

const REACTS = ['😂', '🔥', '😱', '👏', '😭', '❤️'];
let lastReact = 0;
function setupChrome() {
  // Browsers only allow sound after a tap.
  document.addEventListener('pointerdown', unlockAudio, { passive: true });
  $('#mute').onclick = () => {
    setMuted(!isMuted());
    unlockAudio();
    renderChrome();
  };
  $('#bar-code').onclick = () => invite();
  const tray = $('#reacttray');
  tray.replaceChildren(
    ...REACTS.map((e) =>
      h('button', {
        onclick: () => {
          if (Date.now() - lastReact < 350) return;
          lastReact = Date.now();
          S.net && S.net.send({ t: 'react', e });
          showReaction(myId, e);
        },
      }, e)
    )
  );
  $('#reactbtn').onclick = () => tray.classList.toggle('open');
}

function showReaction(from, e) {
  if (!REACTS.includes(e)) return;
  const p = S.state && S.state.players[from];
  const el = h('div', { class: 'floater', style: { left: `${10 + Math.random() * 75}%` } }, h('span', { class: 'fe' }, e), p ? h('small', null, p.name) : null);
  document.body.append(el);
  setTimeout(() => el.remove(), 2400);
}

function inviteUrl() {
  return `${location.origin}${location.pathname}?room=${S.state ? S.state.code : S.room}`;
}

async function invite() {
  const url = inviteUrl();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Kerfuffle!', text: `Join my Kerfuffle game! Room code: ${S.state.code}`, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  copyText(url);
}

function copyText(text) {
  const done = () => toast('Invite link copied! 📋');
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch { toast(text); }
  ta.remove();
}

function showQR() {
  const url = inviteUrl();
  let svg = '';
  try {
    const q = window.qrcode(0, 'M');
    q.addData(url);
    q.make();
    svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  } catch {}
  const m = h('div', { class: 'modal', onclick: (e) => e.target === m && m.remove() },
    h('div', { class: 'card qrcard' },
      h('h2', null, 'Scan to join'),
      h('div', { class: 'qr', html: svg }),
      h('p', { class: 'muted' }, url),
      h('button', { class: 'btn', onclick: () => m.remove() }, 'Close')));
  document.body.append(m);
}

let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && S.status === 'room') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  keepAwake();
  if (S.net && !S.napping) {
    S.net.wake();
    if (!isHost()) requestState();
    else broadcastState();
  }
});

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function homeScreen(el) {
  const code = urlRoom();
  const nameIn = h('input', { class: 'input', maxLength: 14, placeholder: 'Your name', value: profile.name, autocomplete: 'off', enterkeyhint: 'done' });
  nameIn.addEventListener('input', () => {
    profile.name = nameIn.value;
    localStorage.setItem('kf_name', nameIn.value.trim());
  });
  const avs = h('div', { class: 'avgrid' });
  const drawAvs = () =>
    avs.replaceChildren(
      ...AVATARS.map((a) =>
        h('button', {
          class: `avbtn ${a === profile.avatar ? 'on' : ''}`,
          'aria-label': `Character ${a}`,
          onclick: () => {
            profile.avatar = a;
            localStorage.setItem('kf_avatar', a);
            sfx.tap();
            drawAvs();
          },
        }, a)
      )
    );
  drawAvs();

  function ready() {
    unlockAudio();
    const n = nameIn.value.trim();
    if (!n) {
      nameIn.classList.remove('shake');
      void nameIn.offsetWidth;
      nameIn.classList.add('shake');
      nameIn.focus();
      toast('Type your name first 🙂', 'warn');
      return false;
    }
    profile.name = n;
    localStorage.setItem('kf_name', n);
    return true;
  }

  const codeIn = h('input', { class: 'input code', maxLength: 4, placeholder: 'CODE', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go' });
  codeIn.addEventListener('input', () => (codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4)));
  const join = () => {
    if (!ready()) return;
    const c = codeIn.value.trim();
    if (c.length !== 4) {
      toast('Room codes are 4 letters', 'warn');
      codeIn.focus();
      return;
    }
    enterRoom(c, false);
  };
  codeIn.addEventListener('keydown', (e) => e.key === 'Enter' && join());

  el.append(
    h('div', { class: 'home' },
      h('div', { class: 'logo' }, h('span', null, 'Ker'), h('span', null, 'fuf'), h('span', null, 'fle'), h('em', null, '!')),
      h('p', { class: 'tagline' }, 'The silly party game you play together on your phones'),
      h('div', { class: 'card' },
        h('label', { class: 'lbl' }, 'Your name'),
        nameIn,
        h('label', { class: 'lbl' }, 'Pick your character'),
        avs),
      code
        ? h('div', { class: 'stack' },
            h('button', { class: 'btn big primary', onclick: () => ready() && enterRoom(code, false) }, `🚪 Join room ${code}`),
            h('button', { class: 'btn ghost', onclick: () => { history.replaceState(null, '', location.pathname); S.key = null; render(); } }, 'Start my own room instead'))
        : h('div', { class: 'stack' },
            h('button', { class: 'btn big primary', onclick: () => ready() && enterRoom(roomCode(), true) }, '🎉 Create a room'),
            h('div', { class: 'or' }, h('span', null, 'or join your friends')),
            h('div', { class: 'joinrow' }, codeIn, h('button', { class: 'btn big', onclick: join }, 'Join'))),
      h('div', { class: 'how card soft' },
        h('b', null, 'How it works'),
        h('ol', null,
          h('li', null, 'One person taps ', h('b', null, 'Create a room'), '.'),
          h('li', null, 'Everyone else opens this website on their own phone and types the 4-letter code.'),
          h('li', null, 'Play 7 quick mini-games. Most points wins! 🏆')),
        h('p', { class: 'muted' }, 'Best with 2–8 players. Works on any phone, tablet or computer.')))
  );
}

function connectingScreen(el) {
  el.append(
    h('div', { class: 'center-screen' },
      h('div', { class: 'spinner' }),
      h('h2', null, `Joining room ${S.room}…`),
      h('p', { class: 'muted' }, 'Hang on a moment'),
      h('button', { class: 'btn ghost', onclick: () => leaveRoom(false) }, 'Cancel'))
  );
}

function notFoundScreen(el) {
  const code = S.room;
  el.append(
    h('div', { class: 'center-screen' },
      h('div', { class: 'bigmoji' }, '🤔'),
      h('h2', null, `Room ${code} isn't open`),
      h('p', { class: 'muted' }, 'Check the code with the person who made the room — or start it yourself.'),
      h('div', { class: 'stack' },
        h('button', { class: 'btn big primary', onclick: () => enterRoom(code, false) }, '🔄 Try again'),
        h('button', { class: 'btn', onclick: () => enterRoom(code, true) }, `Create room ${code}`),
        h('button', { class: 'btn ghost', onclick: () => leaveRoom(false) }, 'Back')))
  );
}

function replacedScreen(el) {
  const code = S.room;
  el.append(
    h('div', { class: 'center-screen' },
      h('div', { class: 'bigmoji' }, '📱'),
      h('h2', null, 'You opened the game somewhere else'),
      h('p', { class: 'muted' }, 'Only one window can play as you at a time.'),
      h('button', { class: 'btn big primary', onclick: () => enterRoom(code, false) }, 'Play here instead'))
  );
}

function lobbyScreen(el) {
  const top = h('div', { class: 'card roomcard' });
  const players = h('div', { class: 'players' });
  const picker = h('div', { class: 'picker' });
  const footer = h('div', { class: 'lobbyfoot' });

  el.append(
    h('div', { class: 'lobby' },
      top,
      h('div', { class: 'card' }, h('div', { class: 'sectitle' }, h('span', null, 'Players'), h('span', { class: 'count' })), players),
      picker,
      footer)
  );

  top.append(
    h('div', { class: 'rc-label' }, 'Room code'),
    h('div', { class: 'rc-code' }, ...S.state.code.split('').map((c) => h('span', null, c))),
    h('p', { class: 'muted small' }, 'Friends open this website and type the code — or send them the link:'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: invite }, '📤 Invite'),
      h('button', { class: 'btn', onclick: showQR }, '🔳 QR code'),
      h('button', { class: 'btn ghost', onclick: () => confirm('Leave this room?') && leaveRoom(false) }, 'Leave'))
  );

  let lastSig = '';
  function update() {
    const st = S.state;
    const ids = Object.keys(st.players).sort((a, b) => st.players[a].order - st.players[b].order);
    const n = onlineIds().length;
    const sig = JSON.stringify([ids.map((id) => [id, S.online.has(id), st.players[id].name]), st.hostId, st.settings, isHost()]);
    if (sig === lastSig) return;
    lastSig = sig;
    el.querySelector('.count').textContent = `${n} here`;
    players.replaceChildren(
      ...ids.map((id) => {
        const p = st.players[id];
        const on = S.online.has(id);
        return h('div', { class: `ptile ${on ? '' : 'off'} ${id === myId ? 'me' : ''}`, style: { '--pc': p.color } },
          av(p, 'l'),
          h('div', { class: 'pname' }, p.name),
          h('div', { class: 'ptag' }, id === st.hostId ? '👑 host' : id === myId ? 'you' : on ? '' : 'away'),
          isHost() && !on && id !== myId ? h('button', { class: 'kick', title: 'Remove', onclick: () => host.kick(id) }, '✕') : null);
      }),
      n < 2 ? h('div', { class: 'ptile ghosty' }, h('span', { class: 'av av-l' }, '➕'), h('div', { class: 'pname' }, 'Invite'), h('div', { class: 'ptag' }, 'friends')) : null
    );

    const mode = st.settings.mode;
    const options = [{ id: 'mix', emoji: '🎉', name: 'Party Mix', tagline: 'A bit of everything — the best way to play!', color: '#FF5D73', minPlayers: 1 }, ...GAME_LIST];
    picker.replaceChildren(
      h('div', { class: 'sectitle' }, h('span', null, isHost() ? 'Choose what to play' : 'Up next')),
      h('div', { class: 'modes' },
        ...options
          .filter((g) => isHost() || g.id === mode)
          .map((g) => {
            const tooFew = n < g.minPlayers;
            return h('button', {
              class: `mode ${g.id === mode ? 'on' : ''} ${g.id === 'mix' ? 'mix' : ''} ${tooFew ? 'dim' : ''}`,
              style: { '--gc': g.color },
              disabled: !isHost(),
              onclick: () => { sfx.tap(); host.setMode(g.id); },
            },
              h('span', { class: 'm-emoji' }, g.emoji),
              h('span', { class: 'm-text' }, h('b', null, g.name), h('small', null, tooFew ? `Needs ${g.minPlayers}+ players` : g.tagline)));
          })),
      isHost()
        ? h('div', { class: 'rounds' },
            h('span', null, mode === 'mix' ? 'Rounds:' : 'Play it:'),
            ...[1, 3, 5, 7].map((r) =>
              h('button', { class: `pill ${st.settings.rounds === r ? 'on' : ''}`, onclick: () => { sfx.tap(); host.setRounds(r); } }, mode === 'mix' ? String(r) : `${r}×`)))
        : h('div', { class: 'rounds' }, h('span', null, mode === 'mix' ? `${st.settings.rounds} rounds` : `${st.settings.rounds}× in a row`))
    );

    const hostP = st.players[st.hostId];
    footer.classList.toggle('sticky', isHost());
    footer.replaceChildren(
      isHost()
        ? h('button', { class: 'btn huge primary go', onclick: () => { unlockAudio(); host.start(); } }, '▶  Start the game!')
        : h('div', { class: 'waiting' }, h('span', { class: 'dots' }), ` Waiting for ${hostP ? hostP.avatar + ' ' + hostP.name : 'the host'} to start…`)
    );
  }
  update();
  return { update };
}

function introScreen(el) {
  const st = S.state;
  const G = GAMES[st.game.id];
  el.style.setProperty('--gc', G.color);
  sfx.whoosh();
  el.append(
    h('div', { class: 'intro' },
      h('div', { class: 'round-pill' }, `Round ${st.roundIdx + 1} of ${st.playlist.length}`),
      h('div', { class: 'intro-emoji' }, G.emoji),
      h('h1', { class: 'intro-name' }, G.name),
      h('p', { class: 'intro-tag' }, G.tagline),
      h('ul', { class: 'intro-how' }, ...G.how.map((t) => h('li', null, t))),
      st.mult > 1 ? h('div', { class: 'double' }, '⭐ FINAL ROUND · DOUBLE POINTS ⭐') : null,
      h('div', { class: 'intro-count' }, h('small', null, 'Starting in'), h('span', { class: 'js-secs' })),
      isHost() ? h('button', { class: 'btn ghost small', onclick: host.skip }, 'Skip ▶') : null)
  );
}

function leaderboard(st, { animate } = {}) {
  const ids = Object.keys(st.players);
  const prev = (id) => st.players[id].score - (st.gains[id] || 0);
  const byPrev = ids.slice().sort((a, b) => prev(b) - prev(a));
  const byNow = ids.slice().sort((a, b) => st.players[b].score - st.players[a].score);
  const list = h('div', { class: 'board' });
  const rows = {};
  const ROW = 64;
  list.style.height = `${ids.length * ROW}px`;
  for (const id of ids) {
    const p = st.players[id];
    const g = st.gains[id] || 0;
    const score = h('b', { class: 'b-score' }, (animate ? prev(id) : p.score).toLocaleString('en-US'));
    rows[id] = h('div', { class: `brow ${id === myId ? 'me' : ''} ${S.online.has(id) ? '' : 'off'}`, style: { '--pc': p.color } },
      h('span', { class: 'b-rank' }),
      av(p, 'm'),
      h('span', { class: 'b-name' }, p.name),
      g ? h('span', { class: 'b-gain' }, `+${g.toLocaleString('en-US')}`) : h('span', { class: 'b-gain zero' }, '+0'),
      score);
    rows[id]._score = score;
    list.append(rows[id]);
  }
  const place = (order, scores) => {
    let rank = 0;
    order.forEach((id, i) => {
      if (i > 0 && scores(order[i - 1]) !== scores(id)) rank = i;
      rows[id].style.transform = `translateY(${i * ROW}px)`;
      rows[id].querySelector('.b-rank').textContent = ['🥇', '🥈', '🥉'][rank] || `${rank + 1}`;
    });
  };
  if (animate) {
    place(byPrev, prev);
    setTimeout(() => {
      for (const id of ids) countUp(rows[id]._score, prev(id), st.players[id].score, 900);
      place(byNow, (id) => st.players[id].score);
      for (const id of ids) rows[id].classList.add('moving');
    }, 900);
  } else place(byNow, (id) => st.players[id].score);
  return list;
}

function resultsScreen(el) {
  const st = S.state;
  const ids = Object.keys(st.players);
  const best = ids.reduce((b, id) => ((st.gains[id] || 0) > (st.gains[b] || 0) ? id : b), ids[0]);
  const bp = st.players[best];
  const last = st.roundIdx === st.playlist.length - 1;
  el.append(
    h('div', { class: 'results' },
      h('h2', { class: 'res-title' }, last ? 'And the final scores are…' : `Scores after round ${st.roundIdx + 1}`),
      bp && st.gains[best] ? h('div', { class: 'res-star' }, av(bp, 's'), h('span', null, `${bp.name} won this round! +${st.gains[best].toLocaleString('en-US')}`)) : null,
      leaderboard(st, { animate: true }),
      h('div', { class: 'res-foot' },
        last ? 'Drumroll… 🥁' : h('span', null, 'Next round in ', h('b', { class: 'js-secs2' }), '…'),
        isHost() ? h('button', { class: 'btn primary', onclick: host.skip }, last ? 'Show winner ▶' : 'Next ▶') : null))
  );
  const s2 = el.querySelector('.js-secs2');
  const upd = () => s2 && (s2.textContent = Math.ceil(Math.max(0, S.state.deadline - Date.now()) / 1000));
  upd();
  S.api.every(upd, 250);
  const mine = st.gains[myId] || 0;
  if (mine > 0) sfx.good();
}

function finalScreen(el) {
  const st = S.state;
  const ids = Object.keys(st.players).sort((a, b) => st.players[b].score - st.players[a].score);
  const topScore = st.players[ids[0]].score;
  const winners = ids.filter((id) => st.players[id].score === topScore);
  const title = winners.length > 1 ? `It's a tie! ${winners.map((id) => st.players[id].name).join(' & ')}` : `${st.players[winners[0]].name} wins!`;
  const ranks = {};
  ids.forEach((id, i) => (ranks[id] = i > 0 && st.players[ids[i - 1]].score === st.players[id].score ? ranks[ids[i - 1]] : i));
  const podiumOrder = [ids[1], ids[0], ids[2]].filter(Boolean);
  el.append(
    h('div', { class: 'final' },
      h('div', { class: 'trophy' }, '🏆'),
      h('h1', { class: 'final-title' }, title),
      h('div', { class: 'podium' },
        ...podiumOrder.map((id) => {
          const p = st.players[id];
          const r = ranks[id];
          return h('div', { class: `pod pod-${r + 1}`, style: { '--pc': p.color } },
            r === 0 ? h('div', { class: 'crown' }, '👑') : null,
            av(p, 'l'),
            h('div', { class: 'pod-name' }, p.name),
            h('div', { class: 'pod-score' }, p.score.toLocaleString('en-US')),
            h('div', { class: 'pod-block' }, ['1st', '2nd', '3rd'][r] || `${r + 1}th`));
        })),
      ids.length > 3
        ? h('div', { class: 'card rest' }, ...ids.slice(3).map((id) => h('div', { class: 'restrow' }, h('span', null, `${ranks[id] + 1}.`), chip(st.players[id]), h('b', null, st.players[id].score.toLocaleString('en-US')))))
        : null,
      isHost()
        ? h('div', { class: 'stack' },
            h('button', { class: 'btn huge primary', onclick: host.again }, '🔁 Play again!'),
            h('button', { class: 'btn', onclick: host.lobby }, '🎮 Choose different games'))
        : h('div', { class: 'waiting' }, h('span', { class: 'dots' }), ' The host can start a new game'))
  );
  confetti(3500);
  setTimeout(() => confetti(2500), 1200);
  sfx.win();
  if (winners.includes(myId)) vibrate([60, 40, 60, 40, 120]);
}

// ---------------------------------------------------------------------------
setupChrome();
{
  // Reloaded (or the phone discarded the tab) while in a room: jump back in.
  const code = urlRoom();
  if (code && sessionStorage.getItem('kf_room') === code && profile.name.trim()) enterRoom(code, false);
  else render();
}
// Fonts can change layout a little once loaded.
window.addEventListener('resize', () => bus.emit('resize', myId, {}));

// Exposed for automated tests.
window.__kf = { S, host, isHost, nap, get state() { return S.state; } };
