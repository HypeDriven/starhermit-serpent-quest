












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

const ONLY = process.env.VIEW;
import { writeFileSync } from 'node:fs';
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
mkdirSync('out/playtest/casual', { recursive: true });
const log = [];
const L = (s) => { console.log(s); log.push(s); };
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on('pageerror', (e) => L('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') L('CONSOLE-ERR ' + m.text().slice(0, 200)); });
let clicks = 0;
const text = async () => (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ');
const buttons = async () => page.evaluate(() => [...document.querySelectorAll('button,[role=button],[role=checkbox]')].map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim()).filter(Boolean));
const snap = async (tag) => { L(`--- ${tag}\nTEXT: ${(await text()).slice(0, 700)}\nBTN: ${(await buttons()).join(' ; ')}`); };
const click = async (name) => {
  const el = page.getByRole('button', { name, exact: true }).first();
  if (!(await el.isVisible().catch(() => false))) { L(`(no button ${name})`); return false; }
  const b = await el.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); clicks++; L(`click#${clicks} ${name}`); await page.waitForTimeout(1500); return true;
};
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.getByRole('button', { name: 'Modes', exact: true }).first().waitFor({ timeout: 90000 });
L(`title ready after ${Date.now() - t0}ms`);
await snap('title');
const status = async () => { const t = await text(); const m = t.match(/Length \d+ · tick \d+/); return (m ? m[0] : '') + ' ' + (t.match(/Berries eaten: \d+ \/ \d+/)?.[0] ?? ''); };
const playRound = async (label, ms) => {
  await page.getByRole('button',{name:'Steer up',exact:true}).first().waitFor({ timeout: 20000 }).catch(() => L('no play view')); L(label+' text: '+(await text()).slice(0,300));
  await page.waitForTimeout(800);
  const end = Date.now() + ms; const dirs = ['Steer right', 'Steer down', 'Steer left', 'Steer up']; let i = 0, gone = 0;
  while (Date.now() < end) {
    await page.keyboard.press(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'][i % 4]);
    if (i % 2) { const bt = page.getByRole('button', { name: dirs[i % 4], exact: true }).first(); if (await bt.isVisible().catch(() => false)) await bt.click({ timeout: 1000 }).catch(() => {}); }
    i++; await page.waitForTimeout(400);
    if (i % 8 === 0) L(`${label} step ${i}: ${await status()}`);
    const t = await text();
    gone = (!(await buttons()).includes('Steer up')) ? gone + 1 : 0; if (gone >= 4) { L(`${label}: left play view after ${i} steers: ${t.slice(0, 600)}`); return; }
  }
  L(`${label}: time up, ${await status()}`);
};
await click('▶ Play'); await page.getByRole('button',{name:'Start round',exact:true}).first().waitFor({timeout:20000}).catch(()=>L('setup slow')); await snap('after Play');
await click('Start round');
L(`clicks to gameplay: ${clicks}, ms ${Date.now() - t0}`);
await snap('countdown/play');
await playRound("quick round 1", 45000);
await snap('end of round 1');
for (const n of ['Play again', 'Again', 'Retry', 'Restart', 'Try again', 'Start round', 'Next stage']) if (await click(n)) break;
await page.waitForTimeout(1500); await playRound('round 2', 25000); await snap('end of round 2');
for (const n of ['Leave', 'Leave round', 'Menu', 'Home', 'Back', '← Back', 'Results']) if (await click(n)) break;
await snap('menu');
await click('Modes'); await snap('modes');
for (const n of ['Daily challenge']) if (await click(n)) { await snap('daily'); if (await click('Start round')) { await page.waitForTimeout(2500); await playRound('daily', 30000); await snap('end daily'); } }
writeFileSync('out/playtest/casual/transcript.txt', log.join('\n'));
await close?.(); await browser.close().catch(() => {}); server.close(); process.exit(0);
