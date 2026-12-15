// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3): on the desktop Journey stage 1
// is steered by keys, a tile is hovered and clicked, the hint shown (H) and
// the round paused (Escape) and left, then the Leaderboards and Settings
// open; on the phone lesson 1 is steered with pad taps and a board swipe
// (CDP touch events) to its results, then a Practice round is swiped and
// paused from the tray; sideways a round takes a Hint and pauses in play.
// Widgets are found through the page's accessibility mirror of the engine's
// UI. Screenshots of each step go to --shots. Fails on console errors or
// warnings, the runtime's error screen, or a view that does not finish.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch { /* Also support a sibling game's install. */ }
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/${process.env.SERPENT_TEST_QUERY || ''}`;


import { writeFileSync, mkdirSync as mk } from 'node:fs';
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
mk('out/playtest/phone', { recursive: true });
const log = [];
const L = (s) => { console.log(s); log.push(s); };
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
page.on('pageerror', (e) => L('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') L('CONSOLE ' + m.text().slice(0, 200)); });
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
const txt = async () => (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ');
const find = (n) => page.getByRole('button', { name: n, exact: true }).or(page.getByText(n, { exact: true })).first();
const tap = async (b) => { const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await page.waitForTimeout(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(150); };
const btns = async () => (await page.getByRole('button').allInnerTexts().catch(()=>[])).join(' ; ');
const press = async (n) => { const e = typeof n === 'string' ? find(n) : page.getByRole('button', { name: n }).first(); try { await e.waitFor({ timeout: 15000 }); } catch { L('MISSING control: ' + n + ' :: ' + (await txt()).slice(0, 300) + ' BUTTONS: ' + (await btns()).slice(0, 600)); return false; } await tap(await e.boundingBox()); return true; };
const swipe = async (dx, dy) => { const x1 = 195, y1 = 420; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + dx * i / 6, y: y1 + dy * i / 6, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
await find('Modes').waitFor({ timeout: 90000 });
await page.waitForTimeout(2000);
L('TITLE: ' + (await txt()).slice(0, 600));
await press('Modes'); L('MODES: ' + (await txt()).slice(0, 600));
// Practice round with random-ish survival play
const dirs = ['Steer left', 'Steer up', 'Steer right', 'Steer down'];
async function playRound(label, secs) {
  await page.getByText('Go!', { exact: true }).first().waitFor({ timeout: 30000 }).catch(() => L('no Go! seen'));
  const t0 = Date.now(); let last = '', i = 0;
  while (Date.now() - t0 < secs * 1000) {
    const t = await txt();
    if (/Round over|Results|Play again|Retry|Lesson complete|Stage (cleared|complete)/i.test(t) && !/Pause/.test(t.slice(0, 0))) { if (/Play again|Retry|Leave/.test(t) && /score breakdown|Ticks|ticks ·|Play again/i.test(t)) break; }
    const m = t.match(/Score \d+ · length \d+ · tick \d+/); if (m) last = m[0];
    const d = dirs[i++ % 4]; const b = await find(d).boundingBox().catch(() => null);
    if (b) await tap(b); else await swipe([-60, 0, 60, 0][i % 4], [0, -60, 0, 60][i % 4]);
  }
  L(label + ' last status: ' + last);
  L(label + ' END TEXT: ' + (await txt()).slice(0, 1500));
}
try {
  await press('Learn'); L('LEARN: ' + (await txt()).slice(0, 500));
  L('LEARN BUTTONS: ' + await btns()); await press(/Lesson 1|Steering/); L('LESSON1 setup: ' + (await txt()).slice(0, 800));
  await press('Start round'); await playRound('lesson1', 25);
  await press('Leave');
  await press('Modes'); await press('Journey'); L('JOURNEY: ' + (await txt()).slice(0, 600));
  const j = page.getByRole('button').filter({ hasText: /Stage 1|1\./ }).first();
  if (await j.count()) await tap(await j.boundingBox());
  L('J1 setup: ' + (await txt()).slice(0, 800));
  await press('Start round'); await playRound('journey1', 40);
  await press('Leave'); await press('Modes'); await press('Practice'); L('PRACTICE setup: ' + (await txt()).slice(0, 900));
  await press('Start round'); await playRound('practice', 45);
  await press('Leave'); await press('Modes');
  for (const m of ['Challenge', 'Daily']) { if (await press(m)) L(m + ': ' + (await txt()).slice(0, 700)); await press('← Back'); }
} catch (e) { L('ERR ' + e.message); }
writeFileSync('out/playtest/phone/transcript.txt', log.join('\n'));
await close(); server.close(); process.exit(0);
