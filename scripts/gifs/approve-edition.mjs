// Screenshots of a real edition being approved in the console (plan Step 5),
// stitched into docs/approve-edition.gif by record.sh with ffmpeg.
// The recording is the real flow, nothing staged: the script clicks "Run now",
// photographs the progress bar while the worker writes summaries, clicks
// "Approve" when the workflow reaches awaiting-approval, and finishes on the
// published edition page.
// Prerequisites: the Temporal dev server, the worker (with a local model) and
// the console (http://localhost:3000) already running; today's edition not yet
// started. Usage:
//   PLAYWRIGHT_MODULE=<dir containing node_modules/playwright> \
//     node scripts/gifs/approve-edition.mjs <framesDir>
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [framesDir] = process.argv.slice(2);
if (!framesDir) throw new Error('usage: approve-edition.mjs <framesDir>');
if (!process.env.PLAYWRIGHT_MODULE)
  throw new Error('PLAYWRIGHT_MODULE must point at a dir containing node_modules/playwright');
const { chromium } = createRequire(join(process.env.PLAYWRIGHT_MODULE, 'package.json'))('playwright');
mkdirSync(framesDir, { recursive: true });

const CONSOLE = process.env.CONSOLE_URL ?? 'http://localhost:3000';
const FRAME_MS = 15_000;
const DEADLINE = Date.now() + 30 * 60_000;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
let frame = 0;
const shot = async () => {
  await page.screenshot({ path: join(framesDir, `f${frame}.png`) });
  frame++;
};

await page.goto(CONSOLE, { waitUntil: 'networkidle' });
await shot();
await page.getByRole('button', { name: 'Run now' }).click();
console.log('clicked Run now');

let lastStage = '';
while (Date.now() < DEADLINE) {
  await page.waitForTimeout(FRAME_MS);
  const stage =
    (
      await page
        .getByTestId('edition-stage')
        .textContent()
        .catch(() => '')
    )?.trim() ?? '';
  const done = await page
    .getByTestId('stories-done')
    .textContent()
    .catch(() => '-');
  const total = await page
    .getByTestId('stories-total')
    .textContent()
    .catch(() => '-');
  if (stage !== lastStage) {
    console.log(`stage: ${stage} (${done}/${total})`);
    lastStage = stage;
  }
  await shot();
  if (stage === 'awaiting-approval') {
    await page.getByRole('button', { name: 'Approve' }).click();
    console.log('clicked Approve');
    await page.waitForTimeout(4_000);
    await shot();
  }
  if (stage === 'published') break;
  if (stage === 'rejected') throw new Error('edition was rejected during the approve-edition recording');
}
if (lastStage !== 'published') throw new Error(`recording timed out; last stage: ${lastStage}`);
await page.getByRole('link', { name: /View edition/ }).click();
await page.waitForTimeout(2_500);
await shot();
await browser.close();
console.log(`frames written to ${framesDir}: ${frame}`);
