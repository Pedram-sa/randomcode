// Vercel Function: the realtime relay for the public website.
import http from 'node:http';
import { attachRelay } from '../relay.js';

const server = http.createServer((req, res) => {
  res.writeHead(426, { 'content-type': 'text/plain' }).end('Kerfuffle relay: WebSocket connections only');
});
attachRelay(server, null);

export default server;
