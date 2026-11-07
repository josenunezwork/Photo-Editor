import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { POLICY, json, sha256, type Scope, type Review, type Row } from './contract';
import { runRow } from './row';
import { indexHtml, comparison, pageName } from './proof';
import { parseDecisions } from './review';
import { COPY } from './copy';
it('works offline by keyboard and mobile, loads no image bank, and downloads parseable exact scoped decisions', async () => {
  const root = await mkdtemp(join(process.env.WEB_DELIVERY_TEST_ROOT ?? await realpath(tmpdir()), 'web-proof-'));
  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  try {
    await mkdir(join(root, 'items')); await mkdir(join(root, 'items', 'one'));
    const bytes = encodeRgba8Png({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(255) });
    const source = join(root, 'input.png'); await writeFile(source, bytes);
    const row: Row = { id: 'one', name: 'one', path: source, sha256: sha256(bytes), colorSpace: 'srgb', role: 'photo', maxBytes: 100000,
      rois: [{ name: 'Native mark', kind: 'photo', x: 0, y: 0, width: 16, height: 16 }] };
    const result = await runRow(row, join(root, 'items', 'one'), 'prepare');
    const scope: Scope = { version: 1, kind: 'web-delivery-prepared', manifestPath: join(root, 'input.json'), inputPin: '0'.repeat(64),
      manifest: { version: 1, kind: 'web-delivery-input', rows: [row], studio: null }, identities: [], sourceTrees: [], policy: POLICY, results: [result] };
    const review: Review = { version: 1, kind: 'web-delivery-review', prepared: root, scopePin: sha256(json(scope)), ids: ['one'] }, reviewPin = sha256(json(review));
    await writeFile(join(root, 'index.html'), indexHtml(scope, review, reviewPin));
    await writeFile(join(root, pageName(row, result.trials[0]!)), comparison(row, result, result.trials[0]!));
    const context = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 } }), page = await context.newPage();
    const errors: string[] = []; let imageRequests = 0;
    page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (r.resourceType() === 'image') imageRequests++; });
    await page.goto(pathToFileURL(join(root, 'index.html')).href);
    expect(imageRequests).toBe(0); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: COPY.save }).click(); expect(await page.locator('#error').textContent()).toBe(COPY.error);
    await page.locator('#examiner').fill('Automated browser regression; no human consent');
    await page.locator('.decision').selectOption('accept'); for (const name of ['fitted', 'native', 'rois']) await page.locator('input.' + name).check();
    await page.locator('.note').fill('Synthetic test decision only.');
    const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: COPY.save }).click();
    const download = await downloaded; const saved = join(root, 'decisions.json'); await download.saveAs(saved);
    const decisions = parseDecisions(JSON.parse(await readFile(saved, 'utf8')), review, reviewPin, scope);
    expect(decisions.items.map(i => i.id)).toEqual(['one']); expect(decisions.items[0]!.candidateSha256).toBe(row.sha256);
    await page.goto(pathToFileURL(join(root, pageName(row, result.trials[0]!))).href);
    expect(await page.locator('img[data-src]').count()).toBe(6);
    const details = page.locator('details').first(); await details.locator('summary').focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('details[open] img')].every(i => (i as HTMLImageElement).naturalWidth > 0));
    expect(await details.locator('img[data-src]').count()).toBe(0);
    expect(await page.locator('#evidence').isVisible()).toBe(false); await page.getByRole('button', { name: COPY.reveal }).click();
    expect(await page.locator('#evidence').isVisible()).toBe(true); expect(errors).toEqual([]);
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
}, 30000);
