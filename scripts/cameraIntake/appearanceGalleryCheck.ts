import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { readFile } from '../studioAssets/io';
import { APPEARANCE_COPY } from './appearanceCopy';

// Local qualification only: inspect the actual emitted review without approving any candidate.
const [input, output, mode = 'appearance'] = process.argv.slice(2);
if (!input || !output || process.argv.length > 5 || !['appearance', 'proof', 'mark'].includes(mode) || process.env.SELENIUM_REMOTE_URL || process.env.PWDEBUG) throw new Error('gallery-qualification-input');
const prepared = resolve(input), out = resolve(output);
await mkdir(out, { mode: 0o700 });
const browser = await launchModuleBrowser({ timeout: 15_000, args: ['--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--force-color-profile=srgb', '--disable-gpu'] });
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  let network = 0;
  await context.route('**/*', route => {
    if (route.request().url().startsWith(pathToFileURL(prepared + '/').href)) return route.continue();
    network++; return route.abort();
  });
  const page = await context.newPage(), errors: string[] = [];
  const failures: { type: string; error: string | null }[] = [];
  page.on('requestfailed', request => failures.push({ type: request.resourceType(), error: request.failure()?.errorText ?? null }));
  page.on('pageerror', e => errors.push(e.name));
  const entry = mode === 'appearance' ? 'review.html' : mode === 'proof' ? 'client/index.html' : 'proof.html';
  await page.goto(pathToFileURL(join(prepared, entry)).href);
  await page.locator('article').first().waitFor();
  if (mode === 'mark') await page.locator('details').evaluateAll(details => details.forEach(d => { (d as HTMLDetailsElement).open = true; }));
  // Inspect each native-size image in view; a bulk offscreen decode can exhaust Chromium's decoded-image budget.
  const decoded = [];
  for (const article of await page.locator('article').all()) {
    const disclosure = article.locator('details[data-photo]');
    if (await disclosure.count()) {
      await disclosure.locator('summary').click();
      await page.waitForFunction(control => control instanceof HTMLInputElement && !control.disabled, await article.locator('input').elementHandle());
    }
    for (const item of await article.locator('img').all()) {
      await item.evaluate(image => image.parentElement!.scrollIntoView({ block: 'center' }));
      await page.waitForFunction(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0, await item.elementHandle(), { timeout: 10_000 });
      decoded.push(await item.evaluate(async image => {
        const img = image as HTMLImageElement;
        try { await img.decode(); return { src: img.getAttribute('src'), ok: true, width: img.naturalWidth, height: img.naturalHeight }; }
        catch { return { src: img.getAttribute('src'), ok: false, width: img.naturalWidth, height: img.naturalHeight }; }
      }));
    }
    if (await disclosure.count()) await disclosure.locator('summary').click();
  }
  const firstPair = page.locator('details[data-photo]').first();
  if (await firstPair.count()) await firstPair.locator('summary').click();
  if (decoded.some(image => !image.ok)) {
    await page.screenshot({ path: join(out, 'failure.png') });
    await writeFile(join(out, 'failure.json'), JSON.stringify({ decoded, failures, errors, network }, null, 2)); throw new Error('gallery-images-refused');
  }
  const state = await page.evaluate(() => ({ images: [...document.images].filter(i => i.getClientRects().length).map(i => ({ width: i.naturalWidth, height: i.naturalHeight, complete: i.complete })),
    checkboxes: [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map(i => ({ id: i.id, checked: i.checked })),
    selectedDecisions: [...document.querySelectorAll<HTMLInputElement>('input[type=radio]:checked')].map(i => i.value),
    articles: document.querySelectorAll('article').length,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth }));
  if (errors.length || network || state.horizontalOverflow || !state.images.length || state.images.some(i => !i.complete || !i.width || !i.height)
    || state.checkboxes.some(i => i.checked) || state.selectedDecisions.some(d => d !== 'undecided')) {
    await page.screenshot({ path: join(out, 'failure.png') });
    await writeFile(join(out, 'failure.json'), JSON.stringify({ state, failures, errors, network }, null, 2)); throw new Error('gallery-review-failed');
  }
  if (mode === 'appearance') {
    for (const control of await page.getByRole('checkbox').all()) {
      const id = await control.getAttribute('id');
      if (!(await control.ariaSnapshot()).includes(id!)) throw new Error('gallery-unidentified-approval');
    }
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: APPEARANCE_COPY.save }).click();
    const download = await downloadPromise; await download.saveAs(join(out, 'default-hold-decisions.json'));
    const actual = await readFile(join(out, 'default-hold-decisions.json'), 4 * 1024 ** 2), expected = await readFile(join(prepared, 'decisions-template.json'), 4 * 1024 ** 2);
    if (!actual.equals(expected)) throw new Error('gallery-decision-export-mismatch');
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: join(out, 'desktop.png') });
  await page.locator('article').filter({ has: page.locator('img') }).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(out, 'desktop-photo.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('gallery-mobile-overflow');
  await page.screenshot({ path: join(out, 'mobile.png') });
  await writeFile(join(out, 'receipt.json'), JSON.stringify({ ...state, mode, networkAttempts: network, errors, browser: browser.version(), operatorApprovalGranted: false }, null, 2) + '\n', { flag: 'wx' });
} finally { await browser.close(); }
