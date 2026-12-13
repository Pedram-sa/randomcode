// Networking: one small interface, two ways to deliver it.
//   - Supabase Realtime (used on the public website, configured in config.js)
//   - Our own WebSocket relay (server.js, for local / home-network play)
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
  let ws = null;
  let closed = false;
  let retry = 400;
  let retryTimer = null;
  let lastHeard = Date.now();
  let online = false;

  const base = CFG.wsUrl || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`;

  function setOnline(v) {
    if (v !== online) {
      online = v;
      h.onStatus?.(v);
    }
  }

  function open() {
    clearTimeout(retryTimer);
    if (closed) return;
    try {
      ws = new WebSocket(`${base}?room=${encodeURIComponent(room)}`);
    } catch {
      schedule();
      return;
    }
    const sock = ws;
    sock.onopen = () => {
      retry = 400;
      lastHeard = Date.now();
      sock.send(JSON.stringify({ t: 'join', id, meta }));
      setOnline(true);
    };
    sock.onmessage = (ev) => {
      lastHeard = Date.now();
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'msg') h.onMessage?.(m.from, m.d);
      else if (m.t === 'presence') h.onPresence?.(m.members || []);
    };
    sock.onclose = (ev) => {
      if (sock !== ws) return;
      setOnline(false);
      if (ev.code === 4000) {
        // Same player opened the game somewhere else.
        h.onReplaced?.();
        return;
      }
      schedule();
    };
    sock.onerror = () => {};
  }

  function schedule() {
    if (closed) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, retry);
    retry = Math.min(retry * 1.7, 4000);
  }

  // Keep-alive, and notice dead connections (phones waking from sleep).
  const hb = setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    ws.send('{"t":"hb"}');
    if (Date.now() - lastHeard > 14000) {
      try { ws.close(); } catch {}
      ws = null;
      setOnline(false);
      open();
    }
  }, 4000);

  function wake() {
    if (closed) return;
    if (!ws || ws.readyState > 1) open();
    else if (ws.readyState === 1) ws.send('{"t":"hb"}');
  }

  open();

  return {
    kind: 'ws',
    send(d) {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ t: 'msg', d }));
        return true;
      }
      return false;
    },
    wake,
    isOnline: () => online,
    close() {
      closed = true;
      clearInterval(hb);
      clearTimeout(retryTimer);
      try { ws && ws.close(); } catch {}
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
