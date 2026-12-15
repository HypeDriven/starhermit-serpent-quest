import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = 'out/playtest/desktop'; mkdirSync(OUT, { recursive: true });
const log = (...a) => { const l = a.join(' '); console.log(l); appendFileSync(OUT + '/transcript.txt', l + '\n'); };
function findPlaywright() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch {}
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  throw new Error('no playwright');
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

const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error'].includes(m.type()) && !/adapters|GL Driver|\/api\//.test(m.text())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push('pageerror ' + e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
const text = () => page.evaluate(() => document.body.innerText);
const btns = () => page.evaluate(() => [...document.querySelectorAll('button,[role=button],[role=checkbox],[role=radio]')].map((e) => e.getAttribute('aria-label') || e.innerText).filter(Boolean));
const snap = async (tag) => { const t = (await text()).replace(/\n+/g, ' | '); log(`[${tag}] ${t.slice(0, 700)}`); log(`   buttons: ${(await btns()).join(' ; ').slice(0, 500)}`); };
const click = async (name) => { const el = page.getByRole('button', { name, exact: true }).or(page.getByText(name, { exact: true })).first(); await el.waitFor({ timeout: 15000 }); const b = await el.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(400); };
const tryClick = async (n) => { try { await click(n); return true; } catch { log('  (no control ' + n + ')'); return false; } };
await page.waitForTimeout(5000);
await snap('title');
// Play a round with a simple wall-avoiding wanderer using real keys; log status periodically.
async function play(label, secs, boostEvery = 0) {
  await page.getByText('Go!', { exact: true }).first().waitFor({ timeout: 30000 }).catch(() => log('  no Go!'));
  const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
  let i = 0; const t0 = Date.now(); let last = '';
  while (Date.now() - t0 < secs * 1000) {
    const t = await text();
    if (/Results|Round over|Game over|Retry|Play again|Next stage/.test(t) && !/Pause/.test(t.slice(0, 0))) { if (/Retry|Play again|Next stage/.test(t)) break; }
    await page.keyboard.press(keys[i++ % 4]);
    if (boostEvery && i % boostEvery === 0) await page.keyboard.press('KeyX');
    await page.waitForTimeout(350);
    const m = t.match(/Score[^\n]*\n?[^\n]*/); const s = (m?.[0] || '').replace(/\n/g, ' ');
    if (s !== last && i % 4 === 0) { log(`  ${label} t=${Math.round((Date.now() - t0) / 1000)}s ${s}`); last = s; }
  }
  await snap(label + '-end');
}
const wait = async (re, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await text())) return true; await page.waitForTimeout(300); } return false; };
const fieldDesc = () => page.evaluate(() => [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).filter((x) => x && x.length > 40).join(' || '));
const DIRS = { up: [0, -1, 'ArrowUp'], down: [0, 1, 'ArrowDown'], left: [-1, 0, 'ArrowLeft'], right: [1, 0, 'ArrowRight'] };
function parse(d) {
  const m = d.match(/Arena (\d+) by (\d+)\. Serpent length (\d+), heading (\w+), head at column (\d+), row (\d+)\. Food: ([^.]*)\.(?: ([^.]*)\.)?/);
  if (!m) return null;
  const food = [...m[7].matchAll(/column (\d+), row (\d+)/g)].map((x) => [+x[1], +x[2]]);
  return { w: +m[1], h: +m[2], len: +m[3], head: m[4], x: +m[5], y: +m[6], food, hunters: m[8] || '' };
}
async function round(label, secs, boost) {
  await wait(/Go!/, 15000);
  const t0 = Date.now(); let n = 0, lastd = '';
  while (Date.now() - t0 < secs * 1000) {
    const t = await text();
    if (/Next stage|Play again|Retry|Watch replay/.test(t)) break;
    const dm = t.match(/Arena \d+ by \d+\.[^|]*/); const st = dm ? parse(dm[0]) : null;
    if (st) {
      if (dm[0] !== lastd) { if (n++ % 4 === 0) log(`  ${label} ${dm[0].slice(0, 200)} :: ${(t.match(/Score[^|]*\|[^|]*/)||[''])[0]}`); lastd = dm[0]; }
      const tgt = st.food.sort((a, b) => Math.abs(a[0] - st.x) + Math.abs(a[1] - st.y) - Math.abs(b[0] - st.x) - Math.abs(b[1] - st.y))[0];
      const opp = { up: 'down', down: 'up', left: 'right', right: 'left' }[st.head];
      let best = null, bs = 1e9;
      for (const [k, [dx, dy, key]] of Object.entries(DIRS)) {
        if (k === opp) continue; const nx = st.x + dx, ny = st.y + dy;
        if (nx < 1 || ny < 1 || nx > st.w || ny > st.h) continue; // coordinates seem 1-based
        let sc = tgt ? Math.abs(tgt[0] - nx) + Math.abs(tgt[1] - ny) : 0;
        if (nx < 3 || ny < 3 || nx > st.w - 2 || ny > st.h - 2) sc += 2;
        if (sc < bs) { bs = sc; best = key; }
      }
      if (best) await page.keyboard.press(best);
      if (boost && st.len >= 5 && Math.random() < 0.15) await page.keyboard.press('KeyX');
    }
    await page.waitForTimeout(120);
  }
  await snap(label + '-end');
}
try {
  await click('▶ Play'); await wait(/Start round/); await snap('journey1-setup');
  await click('Start round'); await round('journey1', 60);
  await tryClick('Play again'); await round('journey1-retry', 60);
  await tryClick('Leave'); await page.waitForTimeout(500); await snap('after-leave');
  await click('Practice'); await wait(/Start round/); await snap('practice-setup');
  await click('Start round'); await round('practice', 100, true);
  await tryClick('Leave'); await page.waitForTimeout(500); await snap('p-after');
  await tryClick('Challenge'); await snap('challenges');
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  await tryClick('Monthly event'); await snap('monthly');
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  await tryClick('Duel'); await snap('duel');
} catch (e) { log('ERR ' + e.message); await snap('error'); }
log('problems: ' + JSON.stringify(problems));
await close(); server.close(); process.exit(0);
