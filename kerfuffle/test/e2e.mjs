// End-to-end test: several "phones" join one room and play every game.
//   node server.js &   then   node test/e2e.mjs [baseUrl]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import { startBot } from './bot.mjs';

const BASE = process.argv[2] || 'http://localhost:3000/';
const SHOTS = process.env.SHOTS || '';
const N = Number(process.env.PLAYERS || 3);
const GAMES = (process.env.GAMES || 'trivia,zap,sketchy,ballpark,likely,spot,echo').split(',');
const names = ['Dana', 'Sara', 'Mina', 'Leila', 'Dara'];

const errors = [];
const browser = await chromium.launch();
const phones = [];
for (let i = 0; i < N; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${names[i]}] pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/fonts\.g/.test(m.text()) && errors.push(`[${names[i]}] console: ${m.text()}`));
  phones.push(page);
}

const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

// Host creates
const [host, ...others] = phones;
await host.goto(BASE);
await shot(host, '00-home');
await host.fill('.home .input', names[0]);
await host.click('text=Create a room');
await host.waitForFunction(() => window.__kf.state && window.__kf.state.phase === 'lobby');
const code = await host.evaluate(() => window.__kf.state.code);
console.log('room', code);

for (let i = 0; i < others.length; i++) {
  const p = others[i];
  await p.goto(`${BASE}?room=${code}`);
  await p.fill('.home .input', names[i + 1]);
  await p.click(`text=Join room ${code}`);
}
await host.waitForFunction((n) => Object.keys(window.__kf.state.players).length === n, N, { timeout: 15000 });
for (const p of others) await p.waitForFunction(() => window.__kf.state && window.__kf.state.phase === 'lobby' && document.querySelector('.lobby'), null, { timeout: 15000 });
console.log('all joined');
await shot(host, '01-lobby-host');
await shot(others[0], '02-lobby-guest');

for (let i = 0; i < phones.length; i++) await startBot(phones[i], i);

const shotsTaken = new Set();
async function snapWhile(gameId, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const s = await host.evaluate(() => window.__kf.state && { phase: window.__kf.state.phase, sub: window.__kf.state.game && window.__kf.state.game.sub });
    if (!s) break;
    const tag = `${gameId}-${s.phase}-${s.sub || ''}`;
    if (!shotsTaken.has(tag)) {
      shotsTaken.add(tag);
      await new Promise((r) => setTimeout(r, 1300));
      // shoot the guest in sketchy to see the guess view, host otherwise
      await shot(host, `g-${tag}-host`);
      await shot(others[0], `g-${tag}-guest`);
    }
    if (s.phase === 'final') return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

for (const id of GAMES) {
  const t0 = Date.now();
  await host.evaluate((id) => { window.__kf.host.setMode(id); window.__kf.host.setRounds(1); }, id);
  await new Promise((r) => setTimeout(r, 300));
  await host.evaluate(() => window.__kf.host.start());
  const ok = await snapWhile(id, 300000);
  // Every phone must agree on the final scores.
  const views = await Promise.all(phones.map((p) => p.evaluate(() => ({ phase: window.__kf.state.phase, scores: Object.fromEntries(Object.entries(window.__kf.state.players).map(([k, v]) => [v.name, v.score])) }))));
  const same = views.every((v) => JSON.stringify(v) === JSON.stringify(views[0]));
  console.log(`${id}: ${ok ? 'finished' : 'TIMEOUT'} in ${((Date.now() - t0) / 1000).toFixed(0)}s, phones agree: ${same}`, JSON.stringify(views[0].scores));
  if (!ok || !same) errors.push(`${id} failed (finished=${ok}, agree=${same}) ${JSON.stringify(views)}`);
  await host.evaluate(() => window.__kf.host.lobby());
  await new Promise((r) => setTimeout(r, 500));
}

// How the connections behaved: moves are seamless, drops are what a player would notice.
const links = await Promise.all(phones.map((p) => p.evaluate(() => window.__kf.S.net.info && window.__kf.S.net.info())));
console.log('connections:', JSON.stringify(links));

await browser.close();
if (errors.length) {
  console.log('\nERRORS:\n' + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('\nAll good ✅');
