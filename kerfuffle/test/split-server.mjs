// The website as it runs in the cloud, on one computer: several relay
// instances that only know each other through a shared store, connections cut
// off after a time limit, and phones landing on random instances.
//   PORT=3100 INSTANCES=3 TTL=0 LAG=15 STUCK=0 node test/split-server.mjs
// STUCK=1 pins each phone to one instance, so rooms stay split for good.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRelay } from '../relay.js';

const env = (k, d) => Number(process.env[k] ?? d);
const PORT = env('PORT', 3100);
const INSTANCES = env('INSTANCES', 3);
const TTL = env('TTL', 0);
const LAG = env('LAG', 15);
const STUCK = env('STUCK', 0);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

const data = new Map();
const stats = { reads: 0, writes: 0 };
const lag = () => new Promise((r) => setTimeout(r, LAG * (0.5 + Math.random())));
const store = {
  async get(k) {
    stats.reads++;
    await lag();
    const e = data.get(k);
    return e && e.until > Date.now() ? JSON.parse(e.v) : null;
  },
  async set(k, v, ttl) {
    stats.writes++;
    const s = JSON.stringify(v);
    await lag();
    data.set(k, { v: s, until: Date.now() + ttl * 1000 });
  },
};

const relays = Array.from({ length: INSTANCES }, () => createRelay({ store, ttl: TTL }));
let next = 0;
let lanes = 0;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/stats') return res.end(JSON.stringify(stats));
  const file = path.join(ROOT, path.normalize(p === '/' ? '/index.html' : p));
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
  const head = { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' };
  if (!/lane=/.test(req.headers.cookie || '') && p === '/') head['set-cookie'] = `lane=${lanes++ % INSTANCES}`;
  res.writeHead(200, head).end(fs.readFileSync(file));
});
server.on('upgrade', (req, socket, head) => {
  const lane = /lane=(\d+)/.exec(req.headers.cookie || '');
  const i = STUCK && lane ? Number(lane[1]) : next++ % INSTANCES;
  relays[i].upgrade(req, socket, head);
  if (TTL) setTimeout(() => socket.destroy(), TTL * 1000).unref();
});
server.listen(PORT, () => console.log(`split server: ${INSTANCES} instances on http://localhost:${PORT} (ttl ${TTL}, lag ${LAG}, stuck ${STUCK})`));
