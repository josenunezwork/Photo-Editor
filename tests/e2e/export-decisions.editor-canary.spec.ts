import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { formatExportBytes } from '@/lib/export/workspace';
import { dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_COMPLETION_COPY, exportCompletedFileLine } from '@/ui/dialogs/exportCompletionCopy';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import { EXPORT_FLOW_COPY } from '@/ui/dialogs/exportFlowCopy';
import { EXPORT_MORE_OPTIONS_LABEL } from '@/ui/dialogs/exportMoreOptions';
import { EXPORT_WORKSPACE_COPY, exportSelectedActionLabel } from '@/ui/dialogs/exportWorkspaceCopy';
import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';

async function openExport(page: Page) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const dialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectExportDimensions(dialog: Locator, width: number, height: number, scale: number) {
  await expect(dialog.getByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.scale, exact: true })).toHaveValue(String(scale));
  await expect(dialog.getByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.width, exact: true })).toHaveValue(String(width));
  await expect(dialog.getByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.height, exact: true })).toHaveValue(String(height));
  await expect(dialog.locator('[data-export-preview] header').getByText(dimensionText(width, height), { exact: true })).toBeVisible();
}

async function expectWholeImage(dialog: Locator, target?: { width: number; height: number }) {
  const modes = dialog.getByRole('radiogroup', { name: EXPORT_FLOW_COPY.previewMode });
  await expect(modes.getByRole('radio', { name: EXPORT_FLOW_COPY.fit, exact: true })).toBeChecked();
  await expect(modes.getByRole('radio', { name: EXPORT_FLOW_COPY.actualPixels, exact: true })).not.toBeChecked();
  const frame = dialog.locator('[data-export-preview-frame]');
  await expect(frame).not.toHaveAttribute('tabindex', '0');
  await expect.poll(() => frame.evaluate((element, expected) => {
    const image = element.querySelector('img');
    if (!image?.naturalWidth || !image.naturalHeight) return false;
    if (expected && (image.naturalWidth !== expected.width || image.naturalHeight !== expected.height)) return false;
    const bounds = element.getBoundingClientRect();
    const photo = image.getBoundingClientRect();
    return photo.width > 0 && photo.height > 0
      && photo.left >= bounds.left && photo.top >= bounds.top
      && photo.right <= bounds.right && photo.bottom <= bounds.bottom
      && Math.abs(photo.width - photo.height * image.naturalWidth / image.naturalHeight) < 1;
  }, target)).toBe(true);
}

async function downloadAndReadDimensions(page: Page, dialog: Locator) {
  const event = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await event;
  const bytes = await readFile((await download.path())!);
  const dimensions = await page.evaluate(async (data) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }));
    try { return { width: image.width, height: image.height }; }
    finally { image.close(); }
  }, Array.from(bytes));
  await expect(dialog.getByText(exportCompletedFileLine(download.suggestedFilename(), formatExportBytes(bytes.length)), { exact: true })).toBeVisible();
  const done = dialog.getByRole('button', { name: EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done, exact: true });
  await expect(done).toBeFocused();
  await done.click();
  await expect(dialog).toBeHidden();
  return dimensions;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Export keeps the decision visible and finishes with a truthful receipt at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    const before = await getStatus(page);
    const dialog = await openExport(page);
    const preview = dialog.locator('[data-export-preview]');
    await expect(preview).toHaveAttribute('data-export-preview', 'ready');
    await dialog.getByRole('combobox', { name: 'Export format', exact: true }).click();
    await page.getByRole('option', { name: 'JPEG', exact: true }).click();
    await dialog.getByRole('slider', { name: 'Export quality', exact: true }).press('Home');
    await dialog.getByRole('slider', { name: 'Export quality', exact: true }).press('ArrowRight');
    const width = dialog.getByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.width, exact: true });
    await width.fill('800');
    await width.press('Enter');
    await expect(preview).toHaveAttribute('data-export-preview', 'ready');
    await dialog.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL, exact: true }).click();
    await expect(width).toHaveValue('800');
    const footer = dialog.locator('footer');
    const exportButton = dialog.getByRole('button', { name: exportSelectedActionLabel(1), exact: true });
    for (const control of [dialog.getByRole('combobox', { name: 'Export format', exact: true }),
      dialog.getByRole('slider', { name: 'Export quality', exact: true }), width, preview, exportButton]) {
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y).toBeGreaterThan(0);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
      if (control !== exportButton) expect(bounds!.y + bounds!.height).toBeLessThanOrEqual((await footer.boundingBox())!.y);
    }
    const batch = dialog.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions, exact: true });
    const presets = dialog.getByRole('button', { name: EXPORT_WORKSPACE_COPY.presetOptions, exact: true });
    await expect(batch).toHaveAttribute('aria-expanded', 'false');
    await batch.click();
    await expect(presets).toHaveAttribute('aria-expanded', 'false');
    await batch.click();
    await expect(batch).toHaveAttribute('aria-expanded', 'false');
    await expect(width).toHaveValue('800');
    await width.click();
    await page.screenshot({ path: testInfo.outputPath('export-decision.png') });
    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    const pending = page.waitForEvent('download');
    await exportButton.click();
    const download = await pending;
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    const bytes = (await readFile(path)).length;
    await expect(dialog.getByText(exportCompletedFileLine(download.suggestedFilename(), formatExportBytes(bytes)), { exact: true })).toBeVisible();
    const done = dialog.getByRole('button', { name: EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done, exact: true });
    await expect(done).toBeFocused();
    await expect(dialog.getByRole('region', { name: EXPORT_WORKSPACE_COPY.manifestTitle, exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('export-complete.png') });
    await dialog.getByRole('button', { name: EXPORT_COMPLETION_COPY.details, exact: true }).click();
    await expect(dialog.getByText(EXPORT_COMPLETION_COPY.browserLimit, { exact: true })).toBeVisible();
    expect(downloads).toBe(1);
    await done.click();
    await expect(dialog).toBeHidden();
    const after = await getStatus(page);
    expect(after.history).toEqual(before.history);
    expect(after.document).toEqual(before.document);
    errors.assertClean();
  });

  test(`Last used resolves the long edge on each reviewed source at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const openSource = async (width: number, height: number, name: string) => {
      await page.evaluate((size) => window.gimpshopAutomation!.createBlankDocument(size), { width, height, name });
      await expect.poll(async () => (await getStatus(page)).document).toMatchObject({ width, height });
      return getStatus(page);
    };

    const firstSource = await openSource(2_000, 1_341, 'First export source');
    await page.getByRole('button', { name: 'Continue editing First export source (unsaved changes)', exact: true }).click();
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
    await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
    const dialog = await openExport(page);
    await dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets, exact: true }).selectOption('jpeg');
    const longEdge = dialog.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge, exact: true });
    await longEdge.fill('1200');
    await longEdge.press('Enter');
    await expectExportDimensions(dialog, 1_200, 805, 60);
    await expectWholeImage(dialog, { width: 1_200, height: 805 });
    const actual = dialog.getByRole('radio', { name: EXPORT_FLOW_COPY.actualPixels });
    await actual.click();
    await expect(actual).toBeChecked();
    const viewportRegion = dialog.getByRole('region', { name: EXPORT_FLOW_COPY.actualPixels });
    await expect(viewportRegion).toHaveAttribute('tabindex', '0');
    const image = viewportRegion.getByRole('img');
    await expect.poll(() => image.boundingBox()).toMatchObject({ width: 1_200, height: 805 });
    expect(await downloadAndReadDimensions(page, dialog)).toEqual({ width: 1_200, height: 805 });

    await openExport(page);
    await expect(dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets, exact: true })).toHaveValue('last-used');
    await expectExportDimensions(dialog, 1_200, 805, 60);
    await expectWholeImage(dialog, { width: 1_200, height: 805 });
    expect(await downloadAndReadDimensions(page, dialog)).toEqual({ width: 1_200, height: 805 });
    expect(await getStatus(page)).toMatchObject({ document: firstSource.document, history: firstSource.history });

    const nextSource = await openSource(1_000, 1_000, 'Second export source');
    await openExport(page);
    await expect(dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets, exact: true })).toHaveValue('last-used');
    await expectExportDimensions(dialog, 1_200, 1_200, 120);
    await expectWholeImage(dialog, { width: 1_200, height: 1_200 });
    expect(await downloadAndReadDimensions(page, dialog)).toEqual({ width: 1_200, height: 1_200 });
    expect(await getStatus(page)).toMatchObject({ document: nextSource.document, history: nextSource.history });
    errors.assertClean();
  });
}

test('Export fits the decoded photo, applies delivery presets and matches downloaded bytes', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  await openLayeredSample(page);
  const before = await getStatus(page);
  await page.keyboard.press('ControlOrMeta+Shift+E');
  const dialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title, exact: true });
  await expect(dialog.locator('[data-export-preview]')).toHaveAttribute('data-export-preview', 'ready');
  await expectWholeImage(dialog);
  await dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets, exact: true }).selectOption('web');
  await expect(dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.metadata, exact: true })).toHaveValue('strip-location');
  await dialog.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets, exact: true }).selectOption('jpeg');
  await expect(dialog.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge, exact: true })).toHaveValue(String(Math.max(before.document!.width, before.document!.height)));
  await dialog.getByRole('combobox', { name: 'Export format', exact: true }).click();
  await page.getByRole('option', { name: 'JPEG', exact: true }).click();
  const quality = dialog.getByRole('slider', { name: 'Export quality', exact: true });
  const encoded = dialog.locator('[data-export-encoded-bytes]');
  // One read answers both questions, so a measurement that starts between two
  // reads cannot pass the wait and then hand back `unavailable`. A size counts
  // only while the preview that measured it is the settled one.
  const settledBytes = () => dialog.evaluate((element) => {
    const status = element.querySelector('[data-export-preview]')?.getAttribute('data-export-preview');
    const value = element.querySelector('[data-export-encoded-bytes]')?.getAttribute('data-export-encoded-bytes');
    return status === 'ready' && value && value !== 'unavailable' ? Number(value) : null;
  });
  // On quiet ground, before the key: the JPEG measurement at the default
  // quality has to land first, or it is that size the wait below would accept.
  let previousBytes: number | null = null;
  await expect.poll(async () => (previousBytes = await settledBytes())).not.toBeNull();
  await quality.press('Home');
  await expect(quality).toHaveAttribute('aria-valuenow', await quality.getAttribute('aria-valuemin') ?? '');
  let bytes: number | null = null;
  await expect.poll(async () => {
    bytes = await settledBytes();
    return bytes !== null && bytes !== previousBytes;
  }).toBe(true);
  await expect(encoded).toHaveAttribute('data-export-encoded-bytes', String(bytes));
  const event = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await event;
  const output = testInfo.outputPath('export.jpg');
  await download.saveAs(output);
  expect((await readFile(output)).length).toBe(bytes);
  expect((await getStatus(page)).history).toEqual(before.history);
});
