// README screenshots from a running app: npx tsx scripts/screenshots.ts <url> <wallet>
import { chromium } from 'playwright-core';
const [url, wallet] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
await page.goto(`${url}/?wallet=${wallet}`);
await page.waitForSelector('#report:not([hidden])', { timeout: 240_000 });
await page.waitForTimeout(1500);
const shot = async (sel: string, file: string) => {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  await el.screenshot({ path: `docs/${file}` });
};
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: 'docs/screenshot-report.png', clip: { x: 0, y: 380, width: 1360, height: 900 }, fullPage: true });
await page.locator('#swaps tbody tr.main').nth(1).click();
{
  const card = page.locator('#swaps').locator('xpath=ancestor::div[contains(@class,"card")]').first();
  await card.scrollIntoViewIfNeeded();
  const b = (await card.boundingBox())!;
  await page.screenshot({ path: 'docs/screenshot-swaps.png', clip: { x: b.x, y: b.y + (await page.evaluate(() => scrollY)), width: b.width, height: 760 }, fullPage: true });
}
await shot('.grid2', 'screenshot-breakdown.png');
await shot('#method', 'screenshot-method.png');
await browser.close();
console.log('done');
