// Vercel Function: the realtime relay for the public website.
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getCache } from '@vercel/functions';
import { attachRelay } from '../relay.js';

const cache = getCache({ namespace: 'kerfuffle' });

// The Runtime Cache is shared by every instance in the region. It is reached
// through the request it was opened for, so each call borrows the context of a
// connection that is still open.
const store = {
  onSocket(ws) {
    ws.inContext = AsyncLocalStorage.snapshot();
  },
  get(key, ws) {
    return ws ? ws.inContext(() => cache.get(key)) : cache.get(key);
  },
  set(key, value, ttl, ws) {
    const go = () => cache.set(key, value, { ttl, name: 'room' });
    return ws ? ws.inContext(go) : go();
  },
};

const server = http.createServer((req, res) => {
  res.writeHead(426, { 'content-type': 'text/plain' }).end('Kerfuffle relay: WebSocket connections only');
});
attachRelay(server, null, { store, ttl: 300 });

export default server;
