// README screenshots from a running app: npx tsx scripts/screenshots.ts <url> <wallet>
import { chromium } from 'playwright-core';
const [url, wallet] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
await page.goto(wallet ? `${url}/?wallet=${wallet}` : url);
await page.waitForSelector('#figures div', { timeout: 30_000 });
if (wallet) await page.waitForFunction(() => !!document.querySelector('#status .badge.live'), null, { timeout: 240_000 });
await page.waitForTimeout(1500);
const shot = async (sel: string, file: string) => {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  await el.screenshot({ path: `docs/${file}` });
};
const clipFrom = async (sel: string, file: string, height: number, pad = 24) => {
  const top = await page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top + scrollY, sel);
  await page.screenshot({ path: `docs/${file}`, clip: { x: 0, y: top - pad, width: 1360, height }, fullPage: true });
};
await page.screenshot({ path: 'docs/screenshot-report.png', clip: { x: 0, y: 0, width: 1360, height: 1400 }, fullPage: true });
await shot('[data-panel=overview] .two', 'screenshot-breakdown.png');
await page.click('[data-tab=swaps]');
await page.locator('#swaps tbody tr.main.worst').click();
await clipFrom('.tabs', 'screenshot-swaps.png', 900);
await page.click('[data-tab=method]');
await shot('#method', 'screenshot-method.png');
await page.goto(`${url}/#index`);
await page.waitForSelector('#ix-apps tbody tr');
await page.waitForTimeout(800);
await page.screenshot({ path: 'docs/screenshot-index.png', clip: { x: 0, y: 0, width: 1360, height: 1500 }, fullPage: true });
await browser.close();
console.log('done');
