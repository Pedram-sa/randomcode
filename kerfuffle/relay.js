// The WebSocket relay shared by server.js (local / home Wi-Fi) and the
// Vercel function in api/ws.js. It only knows who is in which room and
// passes messages along; the game itself runs in the players' browsers.
//
// On Vercel several copies ("instances") of this relay can run at once, and
// two phones in the same room may land on different copies. When a `store`
// shared by all copies is given, they find each other through it:
//   r:<room>          which instances currently hold players of this room
//   b:<room>:<inst>   that instance's outbox: its members + recent messages
// Outboxes are only written and polled while a room really is split. Players
// are also told which instance is "home", so their phones can move there.
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const REG_FRESH = 25000; // a registry entry older than this is ignored
const REG_REFRESH = 10000;
const BOX_STALE = 7000; // an outbox not touched for this long is dead
const BOX_KEEPALIVE = 2000;
const RING_MS = 4000; // how long a message stays in the outbox
const RING_BYTES = 200 * 1024;
const POLL_MS = 80;
const FLUSH_MS = 70;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{ store?: { get(k, sock): Promise<any>, set(k, v, ttl, sock): Promise<any>, onSocket?(sock): void }, ttl?: number }} opts
 *   ttl: seconds after which the platform cuts a connection (0 = never)
 */
export function createRelay({ store = null, ttl = 0 } = {}) {
  const inst = crypto.randomBytes(5).toString('hex');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
  const rooms = new Map();

  function getRoom(code) {
    let room = rooms.get(code);
    if (!room) {
      room = {
        code,
        gen: crypto.randomBytes(4).toString('hex'),
        born: Date.now(),
        socks: new Map(), // player id -> ws
        peers: new Map(), // other instance id -> { gen, seen, at, members }
        ring: [],
        seq: 0,
        dirty: false,
        writing: false,
        wroteAt: 0,
        lastPresence: '',
      };
      rooms.set(code, room);
      if (store) registryLoop(room);
    }
    return room;
  }
  const alive = (room) => rooms.get(room.code) === room;
  const anySock = (room) => {
    let last = null;
    for (const s of room.socks.values()) last = s;
    return last;
  };

  // ---- Who is here -----------------------------------------------------------

  const localMembers = (room) => [...room.socks.values()].map((c) => ({ id: c.pid, meta: c.meta, sid: c.sid, at: c.at }));

  function presence(room, only) {
    const all = new Map();
    const add = (m, where) => {
      const old = all.get(m.id);
      if (!old || m.at > old.at) all.set(m.id, { ...m, where });
    };
    for (const m of localMembers(room)) add(m, inst);
    for (const [pid, p] of room.peers) for (const m of p.members) add(m, pid);

    // Home = the instance with most of the players (ties: lowest id).
    const count = {};
    for (const m of all.values()) count[m.where] = (count[m.where] || 0) + 1;
    const home = Object.keys(count).sort((a, b) => count[b] - count[a] || (a < b ? -1 : 1))[0] || inst;

    const members = [...all.values()].map((m) => ({ id: m.id, meta: m.meta })).sort((a, b) => (a.id < b.id ? -1 : 1));
    const out = JSON.stringify({ t: 'presence', inst, home, members });
    if (out !== room.lastPresence) {
      room.lastPresence = out;
      for (const c of room.socks.values()) if (c.readyState === 1) c.send(out);
    } else if (only && only.readyState === 1) only.send(out);

    // The same player is newer somewhere else: this connection is history.
    for (const c of room.socks.values()) {
      const m = all.get(c.pid);
      if (!m || m.where === inst) c.goneAt = 0;
      else if (m.sid !== c.sid) shut(c, 4000, 'replaced');
      else if (!c.goneAt) c.goneAt = Date.now(); // mid-move; it normally closes itself
      else if (Date.now() - c.goneAt > 5000) shut(c, 4001, 'moved');
    }
  }
  function shut(c, code, why) {
    try { c.close(code, why); } catch {}
  }

  function deliver(room, from, n, d) {
    const out = JSON.stringify({ t: 'msg', from, n, d });
    for (const c of room.socks.values()) if (c.pid !== from && c.readyState === 1) c.send(out);
  }

  // ---- Talking to other instances ---------------------------------------------

  async function read(room, key) {
    try {
      return { ok: true, v: (await store.get(key, anySock(room))) || null };
    } catch {
      return { ok: false, v: null };
    }
  }
  async function write(room, key, v, secs, sock) {
    try {
      await store.set(key, v, secs, sock || anySock(room));
      return true;
    } catch {
      return false;
    }
  }

  async function registryLoop(room) {
    while (alive(room)) {
      const { ok, v } = await read(room, `r:${room.code}`);
      if (!alive(room)) return;
      const now = Date.now();
      if (ok) {
        const live = {};
        for (const [id, ts] of Object.entries(v || {})) if (now - ts < REG_FRESH) live[id] = ts;
        for (const id of Object.keys(live)) {
          if (id === inst || room.peers.has(id)) continue;
          room.peers.set(id, { gen: null, seen: 0, at: now, members: [] });
          touch(room);
          peerLoop(room, id);
        }
        // Writers can overwrite each other here; whoever got lost simply
        // notices on the next look and signs in again.
        if (!live[inst] || now - live[inst] > REG_REFRESH) {
          live[inst] = now;
          await write(room, `r:${room.code}`, live, 60);
        }
      }
      if (room.peers.size) {
        if (Date.now() - room.wroteAt > BOX_KEEPALIVE) touch(room);
        presence(room);
      }
      await sleep((Date.now() - room.born < 10000 ? 300 : 750) + Math.random() * 150);
    }
  }

  async function peerLoop(room, id) {
    const p = room.peers.get(id);
    while (alive(room) && room.peers.get(id) === p) {
      const { v: box } = await read(room, `b:${room.code}:${id}`);
      if (!alive(room)) return;
      if (box) {
        if (box.gen !== p.gen) {
          p.gen = box.gen;
          p.seen = 0;
        }
        if (box.at > p.at) p.at = box.at;
        if (box.rev >= (p.rev || 0) || box.gen !== p.revGen) {
          p.rev = box.rev;
          p.revGen = box.gen;
          const sig = JSON.stringify(box.members);
          if (sig !== p.sig) {
            p.sig = sig;
            p.members = box.members;
            presence(room);
          }
          for (const [n, from, tag, d] of box.msgs) {
            if (n <= p.seen) continue;
            p.seen = n;
            deliver(room, from, tag, d);
          }
        }
        if (box.bye) break;
      }
      if (Date.now() - p.at > BOX_STALE) break;
      await sleep(POLL_MS);
    }
    if (room.peers.get(id) === p) {
      room.peers.delete(id);
      if (alive(room)) presence(room);
    }
  }

  function pruneRing(room) {
    const cut = Date.now() - RING_MS;
    while (room.ring.length && room.ring[0].ts < cut) room.ring.shift();
    let bytes = 0;
    for (let i = room.ring.length - 1; i >= 0; i--) {
      bytes += room.ring[i].size;
      if (bytes > RING_BYTES) {
        room.ring.splice(0, i + 1);
        break;
      }
    }
  }

  function enqueue(room, from, tag, d, size) {
    // A full game snapshot replaces the sender's previous one.
    if (d && d.t === 'state') room.ring = room.ring.filter((e) => !(e.from === from && e.state));
    room.ring.push({ n: ++room.seq, from, tag, d, size, ts: Date.now(), state: !!(d && d.t === 'state') });
    pruneRing(room);
    if (room.peers.size) touch(room);
  }

  function touch(room) {
    room.dirty = true;
    if (!room.writing) flushLoop(room);
  }
  async function flushLoop(room) {
    room.writing = true;
    while (room.dirty && alive(room)) {
      room.dirty = false;
      pruneRing(room);
      const ok = await write(room, `b:${room.code}:${inst}`, outbox(room), 30);
      room.wroteAt = Date.now();
      if (!ok) room.dirty = true;
      await sleep(FLUSH_MS);
    }
    room.writing = false;
  }
  const outbox = (room, bye) => ({
    gen: room.gen,
    rev: (room.rev = (room.rev || 0) + 1),
    at: Date.now(),
    members: bye ? [] : localMembers(room),
    msgs: room.ring.map((e) => [e.n, e.from, e.tag, e.d]),
    ...(bye ? { bye: 1 } : {}),
  });

  async function retire(room, sock) {
    rooms.delete(room.code);
    if (!store) return;
    const { ok, v } = await store.get(`r:${room.code}`, sock).then((x) => ({ ok: true, v: x }), () => ({ ok: false }));
    if (rooms.has(room.code)) return; // someone came straight back
    if (room.peers.size) await write(room, `b:${room.code}:${inst}`, outbox(room, true), 15, sock);
    if (ok && v && v[inst] && !rooms.has(room.code)) {
      const rest = { ...v };
      delete rest[inst];
      await write(room, `r:${room.code}`, rest, 60, sock);
    }
  }

  // ---- Connections -------------------------------------------------------------

  wss.on('connection', (ws, req) => {
    const params = new URL(req.url, 'http://x').searchParams;
    ws.room = String(params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    ws.alive = true;
    if (store && store.onSocket) store.onSocket(ws);
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});
    ws.send(JSON.stringify({ t: 'hello', inst, ttl }));

    ws.on('message', (raw) => {
      ws.alive = true;
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;

      if (m.t === 'join' && ws.room && !ws.pid) {
        ws.pid = String(m.id || '').slice(0, 40);
        ws.sid = String(m.sid || '').slice(0, 20);
        ws.at = Date.now();
        ws.meta = m.meta && typeof m.meta === 'object' ? { name: String(m.meta.name || '').slice(0, 20), avatar: String(m.meta.avatar || '').slice(0, 8) } : {};
        if (!ws.pid) return;
        const room = getRoom(ws.room);
        const old = room.socks.get(ws.pid);
        room.socks.delete(ws.pid); // re-insert last: newest connection
        room.socks.set(ws.pid, ws);
        if (old && old !== ws) shut(old, old.sid === ws.sid ? 4001 : 4000, old.sid === ws.sid ? 'moved' : 'replaced');
        if (room.peers.size) touch(room);
        presence(room, ws);
      } else if (m.t === 'msg' && ws.pid) {
        const room = rooms.get(ws.room);
        if (!room) return;
        const tag = String(m.n || '').slice(0, 40);
        deliver(room, ws.pid, tag, m.d);
        if (store) enqueue(room, ws.pid, tag, m.d, raw.length);
      } else if (m.t === 'hb') {
        if (ws.readyState === 1) ws.send('{"t":"hb"}');
      }
    });

    ws.on('close', () => {
      const room = rooms.get(ws.room);
      if (room && ws.pid && room.socks.get(ws.pid) === ws) {
        room.socks.delete(ws.pid);
        if (room.socks.size === 0) retire(room, ws);
        else {
          if (room.peers.size) touch(room);
          presence(room);
        }
      }
    });
  });

  const sweep = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      try { ws.ping(); } catch {}
    }
  }, 10000);
  if (sweep.unref) sweep.unref();

  return {
    inst,
    wss,
    upgrade(req, socket, head) {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    },
  };
}

export function attachRelay(server, path, opts) {
  const relay = createRelay(opts);
  server.on('upgrade', (req, socket, head) => {
    if (path && new URL(req.url, 'http://x').pathname !== path) return socket.destroy();
    relay.upgrade(req, socket, head);
  });
  return relay;
}
