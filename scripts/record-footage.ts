// Records clean screen footage for the edited demo film: no captions, 1920x1080,
// with a time mark for each beat so the video project can cut to them.
//   npx tsx scripts/record-footage.ts <app-url> <wallet>  -> recordings/footage.mp4 + footage-marks.json
import { chromium, type Page } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const [url = 'https://hidden-cost.pages.dev', wallet] = process.argv.slice(2);
if (!wallet) throw new Error('usage: record-footage.ts <url> <wallet>');
// A 1920x1080 window with the page zoomed 1.5x: the 1280x720 layout, rendered sharp at 1920x1080.
// (Headless screencasts ignore deviceScaleFactor and would deliver 1280x720 frames.)
const W = 1920, H = 1080, SCALE = 1, ZOOM = 1.5;

rmSync('recordings/ffr', { recursive: true, force: true });
mkdirSync('recordings/ffr', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
await ctx.addInitScript((z) => addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = String(z); }), ZOOM);
const page: Page = await ctx.newPage();

const frames: { file: string; t: number }[] = [];
const cdp = await ctx.newCDPSession(page);
cdp.on('Page.screencastFrame', async (f: any) => {
  const file = `recordings/ffr/${String(frames.length).padStart(5, '0')}.jpg`;
  writeFileSync(file, Buffer.from(f.data, 'base64'));
  frames.push({ file, t: f.metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
const wait = (s: number) => page.waitForTimeout(s * 1000);
const marks: { name: string; t: number }[] = [];
const mark = (name: string) => marks.push({ name, t: Date.now() / 1000 });

// A visible cursor dot.
await ctx.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    dot.style.cssText =
      'position:fixed;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:rgba(255,255,255,.9);' +
      'border:2px solid #f2546d;z-index:99998;pointer-events:none;transition:left .45s ease,top .45s ease;left:-50px;top:-50px';
    document.body.appendChild(dot);
    addEventListener('mousemove', (e) => {
      const z = Number(document.documentElement.style.zoom) || 1;
      dot.style.left = `${e.clientX / z}px`;
      dot.style.top = `${e.clientY / z}px`;
    });
  });
});
async function moveTo(sel: string | ReturnType<Page['locator']>, steps = 22) {
  const loc = typeof sel === 'string' ? page.locator(sel).first() : sel;
  const box = await loc.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}
async function scrollTo(sel: string, offset = 70) {
  await page.evaluate(
    ([s, o]) => {
      // scrollIntoView + scroll-margin works the same with or without CSS zoom.
      const el = document.querySelector(s as string) as HTMLElement;
      el.style.scrollMarginTop = `${o}px`;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [sel, offset],
  );
  await wait(1.1);
}
const top = async () => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await wait(0.9);
};

await page.goto(url);
await page.waitForSelector('#figures div');
await wait(1.5);
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 96, maxWidth: W * SCALE, maxHeight: H * SCALE });
await wait(0.5);

// 1. The sample report.
mark('sample');
await wait(3);
mark('sample-chart');
await scrollTo('.tabs', 20);
await wait(3);
mark('sample-mix');
await scrollTo('#report', 60);
await moveTo('#mix');
await wait(3);

// 2. A live run on a memecoin wallet.
await top();
mark('paste');
await moveTo('#wallet');
await page.click('#wallet');
await page.keyboard.type(wallet, { delay: 22 });
await wait(0.6);
await moveTo('#go');
await page.click('#go');
mark('loading');
await page.waitForFunction(() => !!document.querySelector('#status .badge.live'), null, { timeout: 300_000 });
mark('result');
await page.mouse.move(W - 40, 200, { steps: 10 });
await wait(5);

// How to save.
await page.waitForSelector('#save:not([hidden])', { timeout: 30_000 });
await scrollTo('#save', 80);
mark('save');
await moveTo('#save .save-list li h3');
await wait(4);
mark('save-2');
await moveTo(page.locator('#save .save-list li').nth(1));
await wait(4);
// Swap with the fix: open the box and show the quote. Never press Swap.
const fix = page.locator('#save .swap-fix').first();
if (await fix.count()) {
  await moveTo(fix);
  await wait(0.6);
  await fix.click();
  mark('swapbox');
  await page.waitForSelector('#sb-quote dl', { timeout: 20_000 });
  await wait(1);
  await moveTo('#sb-quote dl');
  await wait(4);
  await moveTo('#sb-go');
  await wait(3);
  await page.keyboard.press('Escape');
  await wait(0.6);
}

// 3. Swaps: real rows, a fake ticker, a pool-priced row, an unreliable row.
await scrollTo('.tabs', 60);
await moveTo('[data-tab=swaps]');
await page.click('[data-tab=swaps]');
await wait(0.4);
mark('swaps');
await wait(3);
const pooled = page.locator('#swaps tbody tr.main:not(.lowconf)').nth(1);
// (a wallet report row: its detail shows the market price used and where it came from)
await pooled.scrollIntoViewIfNeeded();
await moveTo(pooled);
await pooled.click();
mark('pool-detail');
await wait(5);
const fake = page.locator('#swaps tbody tr.main').filter({ hasText: 'not real' }).first();
if (await fake.count()) {
  await fake.evaluate((el: HTMLElement) => { el.style.scrollMarginTop = '260px'; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  await wait(1.2);
  mark('fake');
  await moveTo(fake.locator('.fake'));
  await wait(4);
}

// 4. The Index.
await top();
await moveTo('[data-view=index]');
await page.click('[data-view=index]');
await page.waitForSelector('#ix-apps tbody tr');
await wait(0.8);
mark('index');
await wait(3);
mark('index-findings');
await scrollTo('#ix-findings', 120);
await wait(4);
mark('index-apps');
await scrollTo('#ix-apps', 110);
await wait(4);
mark('index-liq');
await scrollTo('.ix-two', 90);
await wait(4);

// 5. How it works.
await page.evaluate(() => { location.hash = ''; });
await wait(1);
await scrollTo('.tabs', 60);
await moveTo('[data-tab=method]');
await page.click('[data-tab=method]');
await wait(0.4);
mark('method');
await wait(11);
mark('end');

const end = Date.now() / 1000;
await cdp.send('Page.stopScreencast');
await ctx.close();
await browser.close();

const t0 = frames[0].t;
let list = 'ffconcat version 1.0\n';
frames.forEach((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : end;
  list += `file '${f.file.replace('recordings/', '')}'\nduration ${Math.max(0.001, next - f.t).toFixed(3)}\n`;
});
list += `file '${frames.at(-1)!.file.replace('recordings/', '')}'\n`;
writeFileSync('recordings/ffr.txt', list);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'recordings/ffr.txt',
  '-vf', `fps=30,format=yuv420p`,
  '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', '-tune', 'stillimage', '-movflags', '+faststart', 'recordings/footage.mp4']);
writeFileSync('recordings/footage-marks.json', JSON.stringify(marks.map((m) => ({ name: m.name, t: +(m.t - t0).toFixed(2) })), null, 1));
console.log('saved recordings/footage.mp4', frames.length, 'frames');
console.log(marks.map((m) => `${m.name} ${(m.t - t0).toFixed(1)}`).join('\n'));
