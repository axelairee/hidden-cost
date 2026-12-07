// Records the demo video: a scripted browser session with on-screen captions.
// No face, no voice. Uses the installed Google Chrome through playwright-core.
//
// Frames come from Chrome's own screencast (CDP) and are joined with the system ffmpeg.
//   npx tsx scripts/record-demo.ts <app-url> <wallet>   -> recordings/demo.mp4
import { chromium, type Page } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const [url = 'http://localhost:8788', wallet] = process.argv.slice(2);
if (!wallet) throw new Error('usage: record-demo.ts <url> <wallet>');
const W = 1440, H = 900;

mkdirSync('recordings/frames', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();

// Screencast: keep every frame with its timestamp.
const frames: { file: string; t: number }[] = [];
const cdp = await ctx.newCDPSession(page);
cdp.on('Page.screencastFrame', async (f: any) => {
  const file = `recordings/frames/${String(frames.length).padStart(5, '0')}.jpg`;
  writeFileSync(file, Buffer.from(f.data, 'base64'));
  frames.push({ file, t: f.metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H });
const wait = (s: number) => page.waitForTimeout(s * 1000);

// Caption bar and a visible cursor dot, injected into every page.
await ctx.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const cap = document.createElement('div');
    cap.id = '__cap';
    cap.style.cssText =
      'position:fixed;left:50%;bottom:34px;transform:translateX(-50%);max-width:1160px;padding:14px 22px;border-radius:12px;' +
      'background:rgba(0,0,0,.86);color:#fff;font:600 28px/1.35 -apple-system,Inter,sans-serif;text-align:center;z-index:99999;' +
      'box-shadow:0 8px 30px rgba(0,0,0,.6);border:1px solid #333;transition:opacity .25s;opacity:0;pointer-events:none';
    document.body.appendChild(cap);
    const dot = document.createElement('div');
    dot.id = '__dot';
    dot.style.cssText =
      'position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(255,255,255,.85);' +
      'border:2px solid #338ced;z-index:99998;pointer-events:none;transition:left .5s ease,top .5s ease;left:-50px;top:-50px';
    document.body.appendChild(dot);
    addEventListener('mousemove', (e) => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    });
  });
});

async function caption(page: Page, text: string, seconds: number) {
  await page.evaluate((t) => {
    const c = document.getElementById('__cap')!;
    c.textContent = t;
    c.style.opacity = t ? '1' : '0';
  }, text);
  await wait(seconds);
}
async function moveTo(sel: string, steps = 25) {
  const box = await page.locator(sel).first().boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}
async function scrollTo(sel: string, offset = 90) {
  await page.evaluate(
    ([s, o]) => {
      const el = document.querySelector(s as string)!;
      window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - (o as number), behavior: 'smooth' });
    },
    [sel, offset],
  );
  await wait(1.2);
}

// 1. Landing: the page opens on a saved sample report.
await page.goto(url);
await page.waitForSelector('#figures div');
await wait(1);
await caption(page, 'Every Solana swap has a cost you don’t see on the swap screen.', 3.5);
await caption(page, 'Hidden Cost measures it, swap by swap, against Coingecko market prices.', 3.5);
await scrollTo('#report', 20);
await caption(page, 'The page opens on a real report from a public wallet: $0.60 lost for every $100 traded.', 5);
await scrollTo('.tabs', 20);
await caption(page, 'Each dot is one swap: what it cost per $100. Bigger dots are bigger trades.', 5);
await scrollTo('#report', 70);
await moveTo('#mix');
await caption(page, 'Where it went: lost inside the swap, priority fees, network fees, tips, app fees.', 4.5);
await scrollTo('.tabs', 20);
await moveTo('#insights p');
await caption(page, 'Plain findings from the numbers, like which app or token costs more.', 4.5);

// 2. Run a wallet live
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await wait(1);
await moveTo('#wallet');
await page.click('#wallet');
await caption(page, 'Now a live run: paste any wallet, or connect Phantom (read-only, nothing is signed).', 1);
await page.keyboard.type(wallet, { delay: 25 });
await wait(1.5);
await moveTo('button.primary');
await page.click('button.primary');
await caption(page, 'It reads the wallet’s recent transactions from Solana and keeps the plain swaps…', 4);
const isLive = () => page.evaluate(() => !!document.querySelector('#status .badge.live'));
const loading = [
  '…then prices both sides of each swap with Coingecko 1-minute on-chain candles.',
  'The reference is the last price before the swap’s minute, so your own trade can’t move it.',
  'Pools with fake liquidity are skipped: pools are ranked by liquidity AND real 24h volume.',
  'Priority fees, Jito tips and app fees paid in SOL are counted separately.',
  'Refundable rent for token accounts is not a cost, so it is left out.',
];
for (let i = 0; !(await isLive()); i++) {
  if (i >= loading.length) {
    await page.waitForFunction(() => !!document.querySelector('#status .badge.live'), null, { timeout: 240_000 });
    break;
  }
  await caption(page, loading[i], 0);
  await page.waitForFunction(() => !!document.querySelector('#status .badge.live'), null, { timeout: 5000 }).catch(() => {});
}
await wait(1.5);

// 3. The live report
await scrollTo('#report', 20);
await caption(page, 'The total hidden cost for this wallet, and the cost per $100 traded.', 4);
await scrollTo('.two', 90);
await moveTo('#by-via tbody tr');
await caption(page, 'Cost per $100 traded, by app or route and by token.', 4.5);

// 4. The table: traceable numbers
await scrollTo('.tabs', 70);
await moveTo('[data-tab=swaps]');
await page.click('[data-tab=swaps]');
await wait(0.5);
await caption(page, 'Every swap, with its value, what it lost, and the fees.', 4);
await moveTo('#swaps tbody tr.main');
await page.click('#swaps tbody tr.main');
await wait(0.8);
await caption(page, 'Click a row: the reference price, its Coingecko pool, the candle time and a ± range.', 6);
await caption(page, 'Each row links to the transaction on Solscan, so anyone can check it.', 4);

// 5. Risk handling
const low = page.locator('#swaps tbody tr.main.lowconf').first();
if (await low.count()) {
  await low.scrollIntoViewIfNeeded();
  await moveTo('#swaps tbody tr.main.lowconf');
  await low.click();
  await wait(0.8);
  await caption(page, 'Thin pool or stale price? The row is flagged low confidence, says why, and stays out of the totals.', 6);
}

// 6. The Index
await scrollTo('.tabs', 70);
await page.click('[data-tab=overview]');
await wait(0.5);
await scrollTo('#insights', 160);
await caption(page, 'Each report is compared with the Swap Cost Index: where this wallet stands, and what it would save.', 6);
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await wait(0.8);
await moveTo('[data-view=index]');
await page.click('[data-view=index]');
await wait(1.5);
await caption(page, 'The Swap Cost Index: the same engine run on hundreds of real wallets from Coingecko trade feeds.', 5);
await scrollTo('#ix-apps', 120);
await caption(page, 'Trading apps ranked by what a swap really costs. Same tokens via DFlow: 5.6× the cost of Jupiter.', 6);
await scrollTo('.ix-two', 100);
await caption(page, 'A fair comparison on the same kind of token, and cost by trade size. Raw data is downloadable.', 6);
await page.evaluate(() => { location.hash = ''; });
await wait(1);

// 7. Method + tests
await scrollTo('.tabs', 70);
await moveTo('[data-tab=method]');
await page.click('[data-tab=method]');
await wait(0.5);
await caption(page, 'The method is on the page. Tests check parsed swaps against Coingecko’s own trade records.', 5);
await caption(page, 'Hidden Cost: built for the Long Tail hackathon. Coingecko data + Solana on-chain data.', 4);
await caption(page, '', 1);

const end = Date.now() / 1000;
await cdp.send('Page.stopScreencast');
await ctx.close();
await browser.close();

// Each frame lasts until the next one (screencast only sends frames on change).
let list = 'ffconcat version 1.0\n';
frames.forEach((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : end;
  list += `file '${f.file.replace('recordings/', '')}'\nduration ${Math.max(0.001, next - f.t).toFixed(3)}\n`;
});
list += `file '${frames.at(-1)!.file.replace('recordings/', '')}'\n`;
writeFileSync('recordings/frames.txt', list);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'recordings/frames.txt',
  '-vf', `fps=30,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
  '-c:v', 'libx264', '-crf', '20', '-movflags', '+faststart', 'recordings/demo.mp4']);
console.log(`saved recordings/demo.mp4 from ${frames.length} frames`);
