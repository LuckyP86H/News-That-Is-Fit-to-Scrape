// Screenshots of a real edition's event history in the Temporal Web UI (localhost:8233),
// stitched into docs/edition-history.gif by record.sh with ffmpeg.
// Usage: PLAYWRIGHT_MODULE=<dir containing node_modules/playwright> node scripts/gifs/edition-history.mjs <runId> <framesDir>
// The frames show: the completed header + last events (descending), the first events
// (ascending: workflow started, listSources), and an expanded fetchFeed result.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [runId, framesDir] = process.argv.slice(2);
if (!runId || !framesDir) throw new Error('usage: edition-history.mjs <runId> <framesDir>');
if (!process.env.PLAYWRIGHT_MODULE)
  throw new Error('PLAYWRIGHT_MODULE must point at a dir containing node_modules/playwright');
const { chromium } = createRequire(join(process.env.PLAYWRIGHT_MODULE, 'package.json'))('playwright');
mkdirSync(framesDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
await page.goto(`http://localhost:8233/namespaces/default/workflows/edition-2026-11-22/${runId}/history`, {
  waitUntil: 'networkidle',
});
await page.waitForTimeout(4000);
await page.screenshot({ path: join(framesDir, 'f0.png') });
await page.getByRole('button', { name: /Descending/ }).click();
await page.waitForTimeout(2500);
await page.screenshot({ path: join(framesDir, 'f1.png') });
await page.locator('table').first().click();
await page.keyboard.press('PageDown');
await page.waitForTimeout(1200);
await page.screenshot({ path: join(framesDir, 'f2.png') });
await browser.close();
console.log(`frames written to ${framesDir}`);
