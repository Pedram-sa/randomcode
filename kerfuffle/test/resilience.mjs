// Resilience test: the host's phone vanishes mid-game, a player reloads,
// a latecomer joins, and the game must still finish with everyone in sync.
import { createRequire } from 'node:module';
import { startBot } from './bot.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://localhost:3000/';
const errors = [];
const browser = await chromium.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function phone(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/fonts\.g|ERR_CONNECTION|WebSocket/.test(m.text()) && errors.push(`[${name}] console: ${m.text()}`));
  return { ctx, page, name };
}
async function join(p, code) {
  await p.page.goto(code ? `${BASE}?room=${code}` : BASE);
  await p.page.fill('.home .input', p.name);
  await p.page.click(code ? `text=Join room ${code}` : 'text=Create a room');
  await p.page.waitForFunction(() => window.__kf.state && window.__kf.state.players[sessionStorage.getItem('kf_id')], null, { timeout: 15000 });
}
const view = (p) => p.page.evaluate(() => {
  const s = window.__kf.state;
  return s && { phase: s.phase, host: s.players[s.hostId] && s.players[s.hostId].name, epoch: s.epoch, round: s.roundIdx, game: s.game && s.game.id, scores: Object.fromEntries(Object.entries(s.players).map(([, v]) => [v.name, v.score])) };
});

const A = await phone('Pedram');
const B = await phone('Sara');
const C = await phone('Mina');
await join(A);
const code = await A.page.evaluate(() => window.__kf.state.code);
await join(B, code);
await join(C, code);
await A.page.waitForFunction(() => Object.keys(window.__kf.state.players).length === 3);
console.log('room', code, 'joined');

for (const [i, p] of [A, B, C].entries()) await startBot(p.page, i);
await A.page.evaluate(() => { window.__kf.host.setMode('mix'); window.__kf.host.setRounds(3); });
await sleep(300);
await A.page.evaluate(() => window.__kf.host.start());
await B.page.waitForFunction(() => window.__kf.state.phase === 'play', null, { timeout: 20000 });
await sleep(3000);
console.log('before host leaves:', JSON.stringify(await view(B)));

// 1) Host's phone disappears.
await A.ctx.close();
await B.page.waitForFunction(() => window.__kf.state.hostId === sessionStorage.getItem('kf_id'), null, { timeout: 30000 });
console.log('new host took over:', JSON.stringify(await view(C)));

// 2) Mina reloads her page mid-game (same tab -> same player).
const before = (await view(C)).scores.Mina;
await C.page.reload();
// (auto-rejoins: no tapping needed)
await C.page.waitForFunction(() => window.__kf.state && window.__kf.state.players[sessionStorage.getItem('kf_id')], null, { timeout: 20000 });
const vC = await view(C);
console.log('Mina after reload:', vC.scores.Mina, '(was', before, ') players:', Object.keys(vC.scores).join(','));
if (Object.keys(vC.scores).filter((n) => n.startsWith('Mina')).length !== 1) errors.push('Reload created a duplicate player');
await startBot(C.page, 2);

// 3) A latecomer joins mid-game.
const D = await phone('Leila');
await join(D, code);
await startBot(D.page, 3);
console.log('Leila joined mid-game:', JSON.stringify(await view(D)));

// Everyone must reach the end, in agreement.
for (const p of [B, C, D]) await p.page.waitForFunction(() => window.__kf.state.phase === 'final', null, { timeout: 400000 });
await sleep(1000);
const finals = await Promise.all([B, C, D].map(view));
console.log('final:', JSON.stringify(finals[0]));
if (!finals.every((f) => JSON.stringify(f) === JSON.stringify(finals[0]))) errors.push(`Phones disagree: ${JSON.stringify(finals)}`);

// 4) New host can start another game straight away.
await B.page.evaluate(() => window.__kf.host.again());
await C.page.waitForFunction(() => window.__kf.state.phase === 'intro', null, { timeout: 10000 });
console.log('play again works');

// 5) The host's phone freezes but stays connected (locked screen).
await C.page.waitForFunction(() => window.__kf.state.phase === 'play', null, { timeout: 20000 });
B.page.evaluate(() => { const t = Date.now() + 16000; while (Date.now() < t); }).catch(() => {});
await C.page.waitForFunction(() => window.__kf.state.hostId === sessionStorage.getItem('kf_id'), null, { timeout: 15000 });
console.log('frozen host replaced by:', (await view(D)).host);
await sleep(14000);
const after = await Promise.all([B, C, D].map(view));
console.log('hosts after it woke:', after.map((v) => v.host).join(', '));
if (!after.every((v) => v.host === 'Mina')) errors.push('Woken host did not step back: ' + JSON.stringify(after));

await browser.close();
if (errors.length) {
  console.log('\nERRORS:\n' + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('\nResilience OK ✅');
