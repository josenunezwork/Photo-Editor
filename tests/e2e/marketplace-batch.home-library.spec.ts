import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { validateMarketplaceReport } from '@/lib/marketplace/report';
import { COPY, RULE_LABELS, SHADOW_LABELS, SKIP_LABELS } from '@/ui/projects/marketplace-batch-lazy/marketplaceBatchCopy';
import { collectBrowserErrors, expectProjectHub } from './helpers';

function fixture(kind: 'disk' | 'tiny' | 'opaque'): Buffer {
  const side = kind === 'disk' ? 1200 : kind === 'tiny' ? 400 : 300;
  const png = new PNG({ width: side, height: side });
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = (y * side + x) * 4;
    const r = Math.hypot(x + 0.5 - side / 2, y + 0.5 - side / 2);
    const alpha = kind === 'disk' ? Math.max(0, Math.min(1, 450.5 - r))
      : kind === 'opaque' ? 1 : Number(x >= side / 2 - 6 && x < side / 2 + 6 && y >= side / 2 - 6 && y < side / 2 + 6);
    const shade = 1 - 0.35 * (r / 450) ** 2;
    png.data[i] = kind === 'disk' ? Math.round(200 * shade) : 50;
    png.data[i + 1] = png.data[i + 2] = kind === 'disk' ? Math.round(40 * shade) : 50;
    png.data[i + 3] = Math.round(alpha * 255);
  }
  return PNG.sync.write(png);
}

test('runs cutout images offline and reviews failures before downloading passing output', async ({ page, baseURL }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const external: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) external.push(url.href); });
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  await expectProjectHub(page);
  await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).first().click();
  await page.getByRole('button', { name: COPY.title, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY.title });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: 'cutout-disk.png', mimeType: 'image/png', buffer: fixture('disk') },
    { name: 'tiny-dot.png', mimeType: 'image/png', buffer: fixture('tiny') },
    { name: 'opaque.png', mimeType: 'image/png', buffer: fixture('opaque') },
  ]);
  await expect(dialog.getByText(COPY.runsHere, { exact: true })).toHaveCount(2);
  await expect(dialog.getByText(`${COPY.skipped}: ${SKIP_LABELS.opaque}`, { exact: true })).toHaveCount(1);
  await dialog.getByRole('radio', { name: SHADOW_LABELS.none, exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: COPY.run(3), exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: COPY.stop, exact: true })).toBeFocused();
  await expect(dialog.locator('[data-marketplace-run-state]')).toHaveAttribute('data-marketplace-run-state', 'done');
  await expect(dialog.getByRole('heading', { name: COPY.results, exact: true })).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveCount(1);
  await expect(dialog.getByRole('status')).toHaveText(`${COPY.results}: ${COPY.summary(2, 1, 0, 1)}`);
  await expect(dialog.getByRole('status')).toHaveAttribute('aria-atomic', 'true');
  const cards = dialog.locator('article[role="listitem"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('tiny-dot.png');
  await expect(cards.nth(0).getByText(COPY.fail, { exact: true })).toBeVisible();
  await expect(cards.nth(0)).toContainText(RULE_LABELS.enlargement);
  await expect(cards.nth(1)).toContainText('cutout-disk.png');
  await expect(cards.nth(1).getByText(COPY.pass, { exact: true })).toBeVisible();
  await expect(dialog.getByText(`opaque.png: ${SKIP_LABELS.opaque}`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(COPY.worker, { exact: true })).toBeVisible();
  await expect(dialog.getByText(COPY.notChecked, { exact: true })).toBeVisible();
  await dialog.getByRole('heading', { name: COPY.results, exact: true }).evaluate(element => element.scrollIntoView({ block: 'start' }));
  await expect(cards.nth(0)).toBeInViewport();
  await expect(cards.nth(1)).toBeInViewport();
  await expect(dialog.getByRole('button', { name: COPY.report })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('marketplace-results.png') });
  await testInfo.attach('Failed and passed results with export actions', { path: testInfo.outputPath('marketplace-results.png'), contentType: 'image/png' });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await dialog.evaluate(element => [...element.querySelectorAll('*')].filter(node => {
    const style = getComputedStyle(node);
    return /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
  }).length)).toBe(1);
  await dialog.getByRole('heading', { name: COPY.results, exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('checkbox', { name: COPY.includeWarnings })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: COPY.download(1) })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: COPY.report })).toBeFocused();
  await expect(dialog.getByRole('button', { name: COPY.report })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('marketplace-phone-export.png') });
  const reportDownload = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const reportFile = await reportDownload;
  expect(reportFile.suggestedFilename()).toBe('marketplace-report.json');
  const reportPath = testInfo.outputPath('marketplace-complete-report.json');
  await reportFile.saveAs(reportPath);
  await testInfo.attach('Complete downloaded report', { path: reportPath, contentType: 'application/json' });
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  expect(report.schema).toBe('marketplace-batch-report-v1');
  expect(report.summary.checked).toBe(2);
  expect(report.completion).toEqual({ state: 'complete', planned: 3, completed: 2, skipped: 1, unfinished: 0 });
  expect(validateMarketplaceReport(report).ok).toBe(true);
  console.log('marketplace browser disk timingsMs', JSON.stringify(report.images.find((image: { stem: string }) => image.stem === 'cutout-disk').timingsMs));
  expect(report.images.find((image: { stem: string }) => image.stem === 'cutout-disk').outputs[0].path).toMatch(/cutout-disk\.png$/);
  expect(report.skipped).toEqual([{ path: 'opaque.png', reason: 'opaque' }]);
  const downloaded: string[] = [];
  page.on('download', download => downloaded.push(download.suggestedFilename()));
  const imageDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: COPY.download(1), exact: true }).click();
  const imageFile = await imageDownload;
  expect(imageFile.suggestedFilename()).toBe('cutout-disk-amazon-main.png');
  const imagePath = testInfo.outputPath(imageFile.suggestedFilename());
  await imageFile.saveAs(imagePath);
  await testInfo.attach('Passing downloaded image', { path: imagePath, contentType: 'image/png' });
  expect((await readFile(imagePath)).subarray(0, 8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
  expect(downloaded).toEqual(['cutout-disk-amazon-main.png']);
  expect(external).toEqual([]);
  errors.assertClean();
});

test('stops with focused Stop, announces partial completion and downloads its planned counts', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expectProjectHub(page);
  await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).first().click();
  await page.getByRole('button', { name: COPY.title, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY.title });
  await dialog.locator('input[type="file"]').setInputFiles(Array.from({ length: 10 }, (_, i) => ({ name: `tiny-${i}.png`, mimeType: 'image/png', buffer: fixture('tiny') })));
  await expect(dialog.getByText(COPY.runsHere, { exact: true })).toHaveCount(10);
  // The CPU renderer yields between inputs; observe that real progress signal to stop exactly after three.
  await dialog.evaluate((element, copy) => {
    const observer = new MutationObserver(() => {
      const status = element.querySelector('[role="status"]');
      const stop = [...element.querySelectorAll('button')].find(button => button.textContent === copy.stop);
      if (stop && document.activeElement === stop && status?.textContent === copy.progress) {
        stop.click(); observer.disconnect();
      }
    });
    observer.observe(element, { subtree: true, childList: true, characterData: true });
  }, { stop: COPY.stop, progress: COPY.progress(3, 10, null) });
  await dialog.getByRole('radio', { name: SHADOW_LABELS.none, exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: COPY.run(10), exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: COPY.stop, exact: true })).toBeFocused();
  await expect(dialog.locator('[data-marketplace-run-state]')).toHaveAttribute('data-marketplace-run-state', 'stopped');
  await expect(dialog.getByRole('heading', { name: COPY.results })).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveCount(1);
  await expect(dialog.getByRole('status')).toHaveText(`${COPY.stopped} ${COPY.results}: ${COPY.summary(3, 0, 0, 3)} ${COPY.unfinished(7)}`);
  await page.screenshot({ path: testInfo.outputPath('marketplace-stopped-results.png') });
  await testInfo.attach('Stopped results with retained focus', { path: testInfo.outputPath('marketplace-stopped-results.png'), contentType: 'image/png' });
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('checkbox', { name: COPY.includeWarnings })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: COPY.report })).toBeFocused();
  await expect(dialog.getByRole('button', { name: COPY.report })).toBeInViewport({ ratio: 1 });
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const reportFile = await download;
  expect(reportFile.suggestedFilename()).toBe('marketplace-report.json');
  const reportPath = testInfo.outputPath('marketplace-stopped-report.json');
  await reportFile.saveAs(reportPath);
  await testInfo.attach('Stopped downloaded report', { path: reportPath, contentType: 'application/json' });
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  expect(report.completion).toEqual({ state: 'stopped', planned: 10, completed: 3, skipped: 0, unfinished: 7 });
  expect(report.images).toHaveLength(3);
  expect(validateMarketplaceReport(report).ok).toBe(true);
  errors.assertClean();
});
