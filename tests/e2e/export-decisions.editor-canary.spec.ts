import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { formatExportBytes } from '@/lib/export/workspace';
import { EXPORT_COMPLETION_COPY, exportCompletedFileLine } from '@/ui/dialogs/exportCompletionCopy';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import { EXPORT_MORE_OPTIONS_LABEL } from '@/ui/dialogs/exportMoreOptions';
import { EXPORT_WORKSPACE_COPY, exportSelectedActionLabel } from '@/ui/dialogs/exportWorkspaceCopy';
import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Export keeps the decision visible and finishes with a truthful receipt at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    const before = await getStatus(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Export for Web', exact: true });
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
}
