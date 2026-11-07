/** Bounded browser qualification against a delivered worksheet and an independently frozen oracle. */
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const [worksheet, oraclePath, fullProof, output] = process.argv.slice(2);
assert(worksheet && oraclePath && fullProof && output, 'node inspect.mjs WORKSHEET ORACLE_JSON FULL_PROOF NEW_EVIDENCE_DIRECTORY');
await mkdir(output, { mode: 0o700 });
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const report = await json(join(worksheet, 'comparison.json')), oracle = await json(oraclePath);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(report.rows.length, oracle.rows.length);
let targetChecks = 0;
for (const expected of oracle.rows) {
  const actual = report.rows.find(r => r.id === expected.id); assert(actual, expected.id);
  assert.equal(actual.kind === 'same' ? 'unchanged' : actual.kind, expected.changeClass);
  for (const side of ['previous', 'current']) {
    const p = actual[`${side}Position`], q = expected.sheetPlacement[side];
    assert.deepEqual(p ? { cell: p.cell, gridColumn: p.column, gridRow: p.gridRow, page: p.page } : null, q);
    const row = actual[side], facts = expected[side];
    assert.deepEqual(row ? { price: row.price, product: row.product, reasons: row.reasons, row: row.row, sku: row.sku, status: row.status } : null, facts);
    if (!row) for (const channel of actual.channels) {
      assert.equal(channel[`${side}Status`], null); assert.equal(channel[`${side}File`], null); assert.equal(channel[`${side}Asset`], null);
    }
    for (const target of expected.targets.filter(t => t.side === side)) {
      const cell = row?.cells.find(c => c.target === target.target);
      assert.equal(cell?.status ?? 'absent', target.status);
      assert.equal(cell?.reason ?? null, target.reason);
      if (target.target !== 'line-sheet') {
        const channel = actual.channels.find(c => c.channel === target.target), file = channel[`${side}File`];
        assert.equal(file?.sha256 ?? null, target.artifact?.sha256 ?? null);
      }
      targetChecks++;
    }
  }
}
for (const asset of report.assets) assert.equal(sha(await readFile(join(worksheet, asset.path))), asset.sha256);
const browser = await chromium.launch();
const errors = [], external = [], measures = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, offline: true, serviceWorkers: 'block' });
context.on('page', page => { page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (/^https?:/u.test(r.url())) external.push(r.url()); }); });
const page = await context.newPage(), url = pathToFileURL(join(worksheet, 'index.html')).href;
async function shot(p, name, fullPage = false) {
  await p.evaluate(async () => {
    await Promise.all([...document.images].map(i => i.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await p.screenshot({ path: join(output, name), fullPage });
}
async function measuredLoad(label, href, selector) {
  const p = await context.newPage(), started = performance.now();
  await p.goto(href); await p.locator(selector).first().waitFor();
  const result = await p.evaluate(async () => {
    await Promise.all([...document.images].filter(i => i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().bottom > 0).map(i => i.decode().catch(() => {})));
    return { imageElements: document.images.length, loadedImages: [...document.images].filter(i => i.complete && i.naturalWidth).length,
      loadedImageUrls: [...document.images].filter(i => i.complete && i.naturalWidth).map(i => i.src),
      navigation: performance.getEntriesByType('navigation')[0]?.toJSON() };
  });
  result.wallMs = performance.now() - started;
  result.loadedPngBytes = (await Promise.all(result.loadedImageUrls.map(async u => (await readFile(fileURLToPath(u))).length))).reduce((a, b) => a + b, 0);
  result.htmlBytes = (await readFile(fileURLToPath(new URL(href).origin === 'null' ? href.split('#')[0] : href))).length;
  measures.push({ label, ...result }); await p.close();
}
try {
  await page.goto(url); await page.locator('#selection').waitFor();
  assert.equal(await page.locator('#selection').textContent(), 'promo-001 · square');
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
  assert.equal(await page.locator('img').count(), 2);
  assert.equal(await page.locator('#queue button').first().textContent(), 'promo-001changed · row moved');
  assert.deepEqual(await page.locator('#pair mark').allTextContents(), ['1', '$9.49', '9', '$29.95']);
  await shot(page, 'desktop-price.png', true);
  for (const side of ['previous', 'current']) {
    const native = page.locator(`a.native[aria-label^="Open ${side} "]`);
    await native.focus();
    const opened = page.waitForEvent('popup'); await page.keyboard.press('Enter'); const popup = await opened; await popup.waitForLoadState();
    const cell = report.rows.find(r => r.id === 'promo-001').channels[0];
    assert.equal(popup.url(), pathToFileURL(join(worksheet, cell[`${side}Asset`])).href);
    assert.equal(sha(await readFile(fileURLToPath(popup.url()))), cell[`${side}File`].sha256); await popup.close();
  }
  await page.getByRole('button', { name: 'Story', exact: true }).focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('#selection').textContent(), 'promo-001 · story');
  await page.waitForFunction(() => [...document.images].every(i => i.naturalHeight === 1920));
  assert.deepEqual(await page.locator('img').evaluateAll(imgs => imgs.map(i => [i.width, i.height, i.naturalWidth, i.naturalHeight])),
    await page.locator('img').evaluateAll(imgs => imgs.map(i => [i.width, i.height, 1080, 1920])));
  await page.locator('#filter').selectOption('all'); await page.locator('#search').fill('promo-025');
  await page.locator('#queue button').focus(); await page.keyboard.press('Enter');
  assert.match(await page.locator('#selection').textContent(), /^promo-025/u); assert.equal(await page.locator('img').count(), 0);
  await page.locator('#search').fill('');
  const mobile = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, offline: true });
  const touch = await mobile.newPage(); touch.on('pageerror', e => errors.push(e.message));
  await touch.goto(url); await touch.locator('#queue button').filter({ hasText: 'promo-001' }).tap();
  await touch.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
  assert(await touch.evaluate(() => document.documentElement.scrollWidth <= 400));
  await shot(touch, '400px-price.png');
  await touch.getByRole('button', { name: 'Banner', exact: true }).tap();
  await touch.waitForFunction(() => [...document.images].every(i => i.naturalWidth === 1200));
  await touch.locator('#filter').selectOption('held');
  await touch.locator('#queue button').filter({ hasText: 'held-missing' }).tap();
  assert.equal(await touch.locator('img').count(), 0);
  await shot(touch, '400px-held.png');
  await touch.locator('#queue button').filter({ hasText: 'promo-006' }).tap();
  await touch.waitForFunction(() => document.images.length === 1 && document.images[0].naturalWidth > 0);
  assert.match(await touch.locator('#pair').textContent(), /No current promotion/u);
  await shot(touch, '400px-withdrawn.png');
  await touch.locator('#filter').selectOption('attention');
  await touch.locator('#queue button').filter({ hasText: 'held-text' }).tap();
  assert.match(await touch.locator('#row-state').textContent(), /became ready/u);
  assert.equal(await touch.locator('img').count(), 1);
  await shot(touch, '400px-recovery.png');
  const pageLinks = await page.locator('a[href*=".pdf#page="]').evaluateAll(links => links.map(a => a.getAttribute('href')));
  for (const href of pageLinks) {
    const [path, fragment] = href.split('#page='); const asset = report.assets.find(a => a.path === path);
    assert(asset); assert(Number(fragment) >= 1 && Number(fragment) <= report.pdfs.find(p => p.side === asset.side).pages.length);
  }
  await mobile.close();
  await measuredLoad('worksheet-initial-pair', url, '#selection');
  await measuredLoad('ordinary-proof-initial', pathToFileURL(fullProof).href, 'h1');
  await measuredLoad('ordinary-proof-first-gallery', pathToFileURL(fullProof).href + '#promotions', '#promotions');
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  await writeFile(join(output, 'result.json'), JSON.stringify({ oracleSha256: sha(await readFile(oraclePath)), worksheetSha256: sha(await readFile(join(worksheet, 'index.html'))),
    oracleRows: oracle.rows.length, targetPairs: oracle.rows.length * 4, targetChecks, exactCopiedAssets: report.assets.length, keyboardNativeLinks: 2, mobileWidth: 400,
    touch: true, offline: true, errors, external, measures }, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ passed: true, output, measures }, null, 2));
} finally { await browser.close(); }
