// Networking: one small interface, two ways to deliver it.
//   - Our own WebSocket relay (relay.js: the public website and home Wi-Fi)
//   - Supabase Realtime (optional; only when configured in config.js)
// Both give: send(data) to everyone else in the room, onMessage(from, data),
// onPresence(members) with the list of connected players, onStatus(online).

const CFG = window.KERFUFFLE_CONFIG || {};

export function connect(room, id, meta, handlers) {
  const useSupabase = CFG.supabaseUrl && CFG.supabaseKey && window.supabase && !CFG.forceLocal;
  return useSupabase
    ? supabaseTransport(room, id, meta, handlers)
    : wsTransport(room, id, meta, handlers);
}

function wsTransport(room, id, meta, h) {
  const sid = Math.random().toString(36).slice(2, 10); // this page load
  const base = CFG.wsUrl || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`;
  let sentN = 0;
  let cur = null; // the connection in use
  let hop = null; // a second one being opened, to move without a gap
  let closed = false;
  let asleep = false;
  let online = false;
  let retry = 400;
  let retryTimer = null;
  let home = null; // the relay instance most of the room is on
  let hopTries = 0;
  let moves = 0;
  let drops = 0;
  let nextHopAt = 0;

  // Moving between connections can deliver a message twice; keep the first.
  const seen = new Set();
  function isRepeat(key) {
    if (seen.has(key)) return true;
    seen.add(key);
    if (seen.size > 600) for (const k of seen) { seen.delete(k); if (seen.size <= 400) break; }
    return false;
  }

  // Right after (re)connecting, the relay may not have heard from everyone
  // yet. Only believe that somebody left once things have settled.
  let members = [];
  let settleUntil = 0;
  let settleT = null;
  function onMembers(list) {
    clearTimeout(settleT);
    const wait = settleUntil - Date.now();
    if (wait > 0) {
      const have = new Set(list.map((m) => m.id));
      const missing = members.filter((m) => !have.has(m.id));
      if (missing.length) {
        settleT = setTimeout(() => onMembers(list), wait + 10);
        list = [...list, ...missing];
      }
    }
    members = list;
    h.onPresence?.(list);
  }

  function setOnline(v) {
    if (v !== online) {
      online = v;
      if (!v) drops++;
      h.onStatus?.(v);
    }
  }

  function dial() {
    const sock = new WebSocket(`${base}?room=${encodeURIComponent(room)}`);
    sock.born = sock.heard = Date.now();
    sock.join = () => {
      sock.joined = true;
      sock.send(JSON.stringify({ t: 'join', id, sid, meta }));
    };
    sock.onmessage = (ev) => {
      sock.heard = Date.now();
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'msg') {
        if (!m.n || !isRepeat(`${m.from}|${m.n}`)) h.onMessage?.(m.from, m.d);
      } else if (m.t === 'hello') {
        sock.inst = m.inst;
        sock.ttl = m.ttl || 0;
        if (sock === hop) consider(sock);
      } else if (m.t === 'presence') {
        if (sock === hop) promote(sock);
        if (sock !== cur) return;
        if (m.home !== home) {
          home = m.home;
          hopTries = 0;
          nextHopAt = Date.now() + 800 + Math.random() * 1200;
        }
        onMembers(m.members || []);
      }
    };
    sock.onclose = (ev) => {
      if (sock === hop) {
        hop = null;
        if (!cur && !closed && !asleep) {
          setOnline(false);
          schedule();
        }
        return;
      }
      if (sock !== cur) return;
      if (ev.code === 4000) {
        // Same player opened the game somewhere else.
        setOnline(false);
        h.onReplaced?.();
        return;
      }
      cur = null;
      if (hop && hop.joined) return; // the new connection is about to take over
      setOnline(false);
      schedule();
    };
    sock.onerror = () => {};
    return sock;
  }

  function open() {
    clearTimeout(retryTimer);
    if (closed || asleep) return;
    drop(hop);
    hop = null;
    let sock;
    try {
      sock = cur = dial();
    } catch {
      schedule();
      return;
    }
    sock.onopen = () => {
      if (sock !== cur) return;
      retry = 400;
      settleUntil = Date.now() + 3500;
      sock.heard = Date.now();
      sock.join();
      setOnline(true);
    };
  }

  function schedule() {
    if (closed || asleep) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, retry * (0.8 + Math.random() * 0.4));
    retry = Math.min(retry * 1.7, 4000);
  }

  function drop(sock) {
    if (!sock) return;
    try { sock.close(); } catch {}
  }

  // ---- Moving to a better connection ---------------------------------------
  // Two reasons: the rest of the room is on another relay instance, or this
  // connection is about to reach the platform's time limit.
  const ageing = () => cur && cur.ttl && Date.now() - cur.born > cur.ttl * 1000 * 0.8;

  function maybeHop() {
    if (hop) {
      if (Date.now() - hop.born > 7000) {
        const dead = hop;
        hop = null;
        drop(dead);
      }
      return;
    }
    if (!cur || cur.readyState !== 1 || !cur.inst || Date.now() < nextHopAt) return;
    if (!ageing() && (!home || home === cur.inst)) return;
    hopTries++;
    nextHopAt = Date.now() + [1000, 1500, 2500, 4000, 7000, 12000, 20000][Math.min(hopTries - 1, 6)] * (0.8 + Math.random() * 0.4);
    if (hopTries > 12) nextHopAt = Date.now() + 60000;
    try { hop = dial(); } catch { hop = null; }
  }

  function consider(sock) {
    const best = sock.inst === home;
    const urgent = ageing() && (hopTries >= 3 || Date.now() - cur.born > cur.ttl * 1000 * 0.92);
    if (best || urgent || !cur) sock.join();
    else {
      hop = null;
      drop(sock);
    }
  }

  function promote(sock) {
    const old = cur;
    cur = sock;
    hop = null;
    hopTries = 0;
    moves++;
    nextHopAt = Date.now() + 1500;
    settleUntil = Date.now() + 3500;
    setTimeout(() => drop(old), 1500); // catch anything still on its way
    setOnline(true);
  }

  // Keep-alive, and notice dead connections (phones waking from sleep).
  const hb = setInterval(() => {
    if (!cur || cur.readyState !== 1) return;
    cur.send('{"t":"hb"}');
    if (Date.now() - cur.heard > 14000) reopen();
  }, 4000);
  const mover = setInterval(maybeHop, 500);

  function reopen() {
    const dead = cur;
    cur = null;
    drop(dead);
    setOnline(false);
    open();
  }

  function wake() {
    if (closed) return;
    asleep = false;
    if (!cur || cur.readyState > 1) open();
    else if (cur.readyState === 1) {
      const sock = cur;
      const t = Date.now();
      sock.send('{"t":"hb"}');
      // No answer soon after waking up means the connection died meanwhile.
      setTimeout(() => { if (sock === cur && !closed && sock.heard < t) reopen(); }, 3500);
    }
  }

  open();

  return {
    kind: 'ws',
    send(d) {
      if (cur && cur.readyState === 1 && cur.joined) {
        cur.send(JSON.stringify({ t: 'msg', n: `${sid}${++sentN}`, d }));
        return true;
      }
      return false;
    },
    wake,
    // Let go of the connection until wake() is called.
    sleep() {
      asleep = true;
      clearTimeout(retryTimer);
      drop(hop);
      hop = null;
      const old = cur;
      cur = null;
      drop(old);
      setOnline(false);
    },
    isOnline: () => online,
    info: () => ({ inst: cur && cur.inst, home, hopTries, moves, drops, age: cur ? Math.round((Date.now() - cur.born) / 1000) : null }),
    close() {
      closed = true;
      clearInterval(hb);
      clearInterval(mover);
      clearTimeout(retryTimer);
      clearTimeout(settleT);
      drop(hop);
      drop(cur);
    },
  };
}

function supabaseTransport(room, id, meta, h) {
  const client = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 60 } },
  });
  let online = false;
  let closed = false;
  let channel = null;

  function setOnline(v) {
    if (v !== online) {
      online = v;
      h.onStatus?.(v);
    }
  }

  function join() {
    channel = client.channel(`kerfuffle-${room}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: id } },
    });
    const ch = channel;
    ch.on('broadcast', { event: 'm' }, ({ payload }) => {
      if (payload && payload.f !== id) h.onMessage?.(payload.f, payload.d);
    });
    ch.on('presence', { event: 'sync' }, () => {
      const st = ch.presenceState();
      const members = Object.entries(st).map(([key, metas]) => ({ id: key, meta: (metas && metas[0]) || {} }));
      h.onPresence?.(members);
    });
    ch.subscribe(async (status) => {
      if (ch !== channel || closed) return;
      if (status === 'SUBSCRIBED') {
        setOnline(true);
        try { await ch.track(meta); } catch {}
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setOnline(false);
      }
    });
  }

  join();

  return {
    kind: 'supabase',
    send(d) {
      if (!channel || !online) return false;
      channel.send({ type: 'broadcast', event: 'm', payload: { f: id, d } }).catch?.(() => {});
      return true;
    },
    wake() {
      if (closed) return;
      // If the socket died while the phone slept, rebuild the channel.
      const sockOk = client.realtime && client.realtime.isConnected && client.realtime.isConnected();
      if (!sockOk || channel.state === 'closed' || channel.state === 'errored') {
        setOnline(false);
        const old = channel;
        channel = null;
        client.removeChannel(old).finally(() => { if (!closed) join(); });
      }
    },
    isOnline: () => online,
    close() {
      closed = true;
      if (channel) client.removeChannel(channel);
    },
  };
}
