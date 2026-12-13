// The WebSocket relay shared by server.js (local / home Wi-Fi) and the
// Vercel function in api/ws.js. It only knows who is in which room and
// passes messages along; the game itself runs in the players' browsers.
import { WebSocketServer } from 'ws';

export function attachRelay(server, path) {
  const wss = new WebSocketServer(path ? { server, path, maxPayload: 512 * 1024 } : { server, maxPayload: 512 * 1024 });
  /** @type {Map<string, Map<string, import('ws').WebSocket>>} */
  const rooms = new Map();

  function presence(roomCode) {
    const room = rooms.get(roomCode);
    if (!room) return;
    const members = [...room.values()].map((c) => ({ id: c.pid, meta: c.meta }));
    const out = JSON.stringify({ t: 'presence', members });
    for (const c of room.values()) if (c.readyState === 1) c.send(out);
  }

  wss.on('connection', (ws, req) => {
    const params = new URL(req.url, 'http://x').searchParams;
    ws.room = String(params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});

    ws.on('message', (raw) => {
      ws.alive = true;
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;

      if (m.t === 'join' && ws.room) {
        ws.pid = String(m.id || '').slice(0, 40);
        ws.meta = m.meta && typeof m.meta === 'object' ? { name: String(m.meta.name || '').slice(0, 20), avatar: String(m.meta.avatar || '').slice(0, 8) } : {};
        if (!ws.pid) return;
        let room = rooms.get(ws.room);
        if (!room) rooms.set(ws.room, (room = new Map()));
        const old = room.get(ws.pid);
        if (old && old !== ws) {
          old.replaced = true;
          try { old.close(4000, 'replaced'); } catch {}
        }
        room.set(ws.pid, ws);
        presence(ws.room);
      } else if (m.t === 'msg' && ws.pid) {
        const room = rooms.get(ws.room);
        if (!room) return;
        const out = JSON.stringify({ t: 'msg', from: ws.pid, d: m.d });
        for (const c of room.values()) if (c !== ws && c.readyState === 1) c.send(out);
      } else if (m.t === 'hb') {
        if (ws.readyState === 1) ws.send('{"t":"hb"}');
      }
    });

    ws.on('close', () => {
      const room = rooms.get(ws.room);
      if (room && ws.pid && room.get(ws.pid) === ws) {
        room.delete(ws.pid);
        if (room.size === 0) rooms.delete(ws.room);
        else presence(ws.room);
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
  wss.on('close', () => clearInterval(sweep));
  return wss;
}
