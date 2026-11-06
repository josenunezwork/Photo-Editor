import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { COPY, RULE_LABELS, SKIP_LABELS } from '@/ui/projects/marketplace-batch-lazy/marketplaceBatchCopy';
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

test('runs cutout images offline and reviews failures before downloading passing output', async ({ page, baseURL }) => {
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
  await dialog.getByRole('button', { name: COPY.run(3), exact: true }).click();
  await expect(dialog.locator('[data-marketplace-run-state]')).toHaveAttribute('data-marketplace-run-state', 'done');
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
  const reportDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: COPY.report, exact: true }).click();
  const reportFile = await reportDownload;
  expect(reportFile.suggestedFilename()).toBe('marketplace-report.json');
  const report = JSON.parse(await readFile((await reportFile.path())!, 'utf8'));
  expect(report.schema).toBe('marketplace-batch-report-v1');
  expect(report.summary.checked).toBe(2);
  console.log('marketplace browser disk timingsMs', JSON.stringify(report.images.find((image: { stem: string }) => image.stem === 'cutout-disk').timingsMs));
  expect(report.images.find((image: { stem: string }) => image.stem === 'cutout-disk').outputs[0].path).toMatch(/cutout-disk\.png$/);
  expect(report.skipped).toEqual([{ path: 'opaque.png', reason: 'opaque' }]);
  const downloaded: string[] = [];
  page.on('download', download => downloaded.push(download.suggestedFilename()));
  const imageDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: COPY.download(1), exact: true }).click();
  const imageFile = await imageDownload;
  expect(imageFile.suggestedFilename()).toBe('cutout-disk-amazon-main.png');
  expect((await readFile((await imageFile.path())!)).subarray(0, 8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
  expect(downloaded).toEqual(['cutout-disk-amazon-main.png']);
  expect(external).toEqual([]);
  errors.assertClean();
});
