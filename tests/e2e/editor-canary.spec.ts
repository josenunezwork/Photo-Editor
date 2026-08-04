import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

import { expect, test } from '@playwright/test';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { strFromU8, unzipSync } from 'fflate';

import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  mainCanvas,
  openFreshEditor,
  openLayeredSample,
  settleRender,
  sha256,
} from './helpers';

interface ProjectManifest {
  document: {
    selection: { asset: string; feather: number; height: number; width: number } | null;
  };
  layers: Array<{ maskAsset: string | null; rasterAsset: string | null }>;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function solidPsdPixels(width: number, height: number, color: readonly [number, number, number, number]) {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 4) {
    data.set(color, index);
  }

  return { data, height, width };
}

function psbHeader(): Uint8Array {
  const bytes = new Uint8Array(26);
  bytes.set([0x38, 0x42, 0x50, 0x53], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, 2, false);
  view.setUint16(12, 3, false);
  view.setUint32(14, 1, false);
  view.setUint32(18, 1, false);
  view.setUint16(22, 8, false);
  view.setUint16(24, 3, false);
  return bytes;
}

test('sample, comparison, mode toggle, and project roundtrip preserve the rendered document', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const blank = await canvasArtifact(page, testInfo, 'empty-editor');
  await openLayeredSample(page);

  const status = await getStatus(page);
  expect(status.document).toMatchObject({ name: 'Layered sample project', width: 1600, height: 1000 });
  expect(status.structure).toMatchObject({ layerCount: 7, maskCount: 1 });
  expect(status.structure.effectCount).toBeGreaterThan(0);

  const canonical = await canvasArtifact(page, testInfo, 'sample-after');
  expect(canonical.hash).not.toBe(blank.hash);

  await page.getByRole('button', { name: 'Compare effects' }).click();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-effect-comparison-active', 'true');
  await settleRender(page);
  const comparison = await canvasArtifact(page, testInfo, 'sample-before-after-comparison');
  expect(comparison.hash).not.toBe(canonical.hash);

  await page.keyboard.press('Escape');
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-effect-comparison-active', 'false');
  await settleRender(page);
  const comparisonClosed = await canvasArtifact(page, testInfo, 'sample-comparison-closed');
  expectCanvasArtifactsEqual(comparisonClosed, canonical);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await settleRender(page);
  const proMode = await canvasArtifact(page, testInfo, 'sample-pro-mode');
  expectCanvasArtifactsEqual(proMode, canonical);

  await page.keyboard.press('Control+a');
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);

  const downloadPromise = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const download = await downloadPromise;
  const projectPath = testInfo.outputPath('layered-sample.gimpshop');
  await download.saveAs(projectPath);
  const archive = new Uint8Array(await readFile(projectPath));
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  expect(manifestBytes).toBeDefined();
  const manifest = JSON.parse(strFromU8(manifestBytes)) as ProjectManifest;
  const rasterAssets = manifest.layers.flatMap((layer) => layer.rasterAsset ? [layer.rasterAsset] : []);
  const maskAssets = manifest.layers.flatMap((layer) => layer.maskAsset ? [layer.maskAsset] : []);
  const selectionAsset = manifest.document.selection?.asset;

  expect(rasterAssets).toHaveLength(5);
  expect(maskAssets).toHaveLength(1);
  expect(selectionAsset).toBe('selection.png');
  expect(manifest.document.selection).toMatchObject({ width: 1600, height: 1000, feather: 0 });

  for (const path of [...rasterAssets, ...maskAssets, selectionAsset ?? '']) {
    const bytes = files[path];
    expect(bytes, path + ' should be present in the project archive').toBeDefined();
    expect(bytes.subarray(0, PNG_SIGNATURE.length), path + ' should be a PNG').toEqual(PNG_SIGNATURE);
  }

  await page.locator('input[type="file"][accept*=".gimpshop"]').setInputFiles(projectPath);
  await expect(page.getByText('Opened ' + basename(projectPath), { exact: true })).toBeVisible();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await settleRender(page);
  const reopened = await canvasArtifact(page, testInfo, 'sample-project-reopened');
  expectCanvasArtifactsEqual(reopened, canonical, { maxChangedPixelRatio: 0.005, maxChannelDelta: 3 });
  expect(await mainCanvas(page).getAttribute('data-effect-comparison-active')).toBe('false');

  await testInfo.attach('artifact-hashes.json', {
    body: Buffer.from(JSON.stringify({
      archive: sha256(archive),
      beforeEffects: comparison.hash,
      empty: blank.hash,
      reopened: reopened.hash,
      sample: canonical.hash,
    }, null, 2) + '\n'),
    contentType: 'application/json',
  });
  browserErrors.assertClean();
});

test('document tabs preserve layered pixels and require confirmation before closing dirty work', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await settleRender(page);

  const sample = await canvasArtifact(page, testInfo, 'tabs-layered-sample');
  const tabs = page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Layered sample project' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect(tabs).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'Untitled, unsaved changes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Add raster layer' }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);
  await settleRender(page);
  const blank = await canvasArtifact(page, testInfo, 'tabs-new-blank');
  expect(blank.hash).not.toBe(sample.hash);

  await page.getByRole('tab', { name: 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  await settleRender(page);
  const restoredSample = await canvasArtifact(page, testInfo, 'tabs-restored-layered-sample');
  expectCanvasArtifactsEqual(restoredSample, sample, { maxChangedPixelRatio: 0.005, maxChannelDelta: 3 });

  await page.getByRole('tab', { name: 'Untitled, unsaved changes' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  // Closing a dirty tab now routes through the themed Radix CloseDocumentDialog
  // (the former native window.confirm was removed). Cancelling keeps the tab; the
  // dialog is activated by keyboard because Radix absorbs the first synthetic
  // pointer event that arrives while the dialog is still animating in.
  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const firstCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(firstCloseDialog).toBeVisible();
  await expect(firstCloseDialog).toContainText('Untitled');
  await firstCloseDialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(firstCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(2);

  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const secondCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(secondCloseDialog).toBeVisible();
  await expect(secondCloseDialog).toContainText('Unsaved changes will be lost');
  await secondCloseDialog.getByRole('button', { name: 'Close without saving' }).focus();
  await page.keyboard.press('Enter');
  await expect(secondCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(1);
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  browserErrors.assertClean();
});

test('an exact raw checkpoint restores WebGL pixels and GPU-backed history after context loss', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicate Layer…' }).click();
  await page.getByRole('dialog', { name: 'Duplicate Layer' }).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(8);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await settleRender(page);
  const beforeLoss = await canvasArtifact(page, testInfo, 'raw-checkpoint-before-context-loss');

  // CanvasView snapshots after 2.5 seconds of committed-state quiet. Keep a
  // small margin so this exercises the exact all-resource checkpoint path.
  await page.waitForTimeout(3_100);
  const extensionAvailable = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    return Boolean(gl?.getExtension('WEBGL_lose_context'));
  });
  expect(extensionAvailable).toBe(true);

  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');

    if (!extension) {
      throw new Error('WEBGL_lose_context is unavailable.');
    }

    extension.loseContext();
    window.setTimeout(() => extension.restoreContext(), 100);
  });

  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(8);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await settleRender(page);
  const afterRestore = await canvasArtifact(page, testInfo, 'raw-checkpoint-after-context-restore');
  expectCanvasArtifactsEqual(afterRestore, beforeLoss, { maxChangedPixelRatio: 0.001, maxChannelDelta: 2 });

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(7);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  browserErrors.assertClean();
});

test('PSD opens as a layered document tab and exports the truthful common subset on demand', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const sampleName = (await getStatus(page)).document?.name;
  const psbPath = testInfo.outputPath('unsupported-large-document.psb');
  await writeFile(psbPath, psbHeader());
  await page.locator('input[type="file"][accept*=".psb"]').setInputFiles(psbPath);
  await expect(page.getByText('PSB Large Document files are not supported.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);

  const psd: Psd = {
    children: [
      {
        blendMode: 'pass through',
        children: [
          {
            imageData: solidPsdPixels(2, 1, [40, 120, 255, 255]),
            left: 1,
            name: 'PSD title',
            text: {
              style: {
                fillColor: { r: 40, g: 120, b: 255 },
                font: { name: 'ArialMT' },
                fontSize: 18,
              },
              text: 'PSD title',
              transform: [1, 0, 0, 1, 1, 1],
            },
            top: 1,
          },
          { imageData: solidPsdPixels(4, 3, [20, 30, 50, 255]), name: 'Group base' },
        ],
        name: 'PSD group',
      },
      {
        imageData: solidPsdPixels(4, 3, [220, 80, 40, 255]),
        mask: {
          defaultColor: 255,
          imageData: solidPsdPixels(4, 3, [255, 255, 255, 255]),
        },
        name: 'PSD background',
      },
    ],
    height: 3,
    imageData: solidPsdPixels(4, 3, [220, 80, 40, 255]),
    width: 4,
  };
  const psdPath = testInfo.outputPath('layered-import.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));

  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect(page.getByText(/Opened layered-import\.psd .*fidelity/, { exact: false })).toBeVisible();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('layered-import');
  const importedStatus = await getStatus(page);
  expect(importedStatus.structure).toMatchObject({ layerCount: 4, maskCount: 1 });
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'layered-import' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  await exportDialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  const scopedWidth = exportDialog.getByRole('spinbutton', { name: 'Width' });
  const scopedHeight = exportDialog.getByRole('spinbutton', { name: 'Height' });
  await expect(scopedWidth).toHaveValue('2');
  await expect(scopedHeight).toHaveValue('1');
  await scopedWidth.fill('4');
  await expect(scopedHeight).toHaveValue('2');
  await expect(exportDialog.getByRole('list', { name: 'Queued export sizes' })).toContainText('4 × 2');
  await exportDialog.getByRole('radio', { name: 'Black', exact: true }).click();
  const metadataDisclosure = exportDialog.getByRole('button', { name: /Metadata.*Optional/i });
  await expect(metadataDisclosure).toHaveAttribute('aria-expanded', 'false');
  await metadataDisclosure.click();
  const authorMetadata = exportDialog.getByRole('textbox', { name: 'Author', exact: true });
  const copyrightMetadata = exportDialog.getByRole('textbox', { name: 'Copyright', exact: true });
  const descriptionMetadata = exportDialog.getByRole('textbox', { name: 'Description', exact: true });
  await authorMetadata.fill('José Núñez');
  await copyrightMetadata.fill('© 2026 A&B');
  await descriptionMetadata.fill('Layered delivery\nLocal metadata only');
  const exportFormatSelect = exportDialog.getByRole('combobox', { name: 'Export format' });
  const chooseExportFormat = async (label: 'BMP' | 'JPEG' | 'PNG' | 'WebP') => {
    await exportFormatSelect.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  for (const unsupportedFormat of ['WebP', 'BMP'] as const) {
    await chooseExportFormat(unsupportedFormat);
    await expect(exportDialog.getByText('3 fields retained · Not included in ' + unsupportedFormat, { exact: true })).toBeVisible();
    await expect(authorMetadata).toBeDisabled();
    await expect(authorMetadata).toHaveValue('José Núñez');
    await expect(copyrightMetadata).toHaveValue('© 2026 A&B');
    await expect(descriptionMetadata).toHaveValue('Layered delivery\nLocal metadata only');
  }
  await chooseExportFormat('JPEG');
  await expect(exportDialog.getByText('3 fields set · Included in JPEG', { exact: true })).toBeVisible();
  await expect(authorMetadata).toBeEnabled();
  await expect(authorMetadata).toHaveValue('José Núñez');
  await chooseExportFormat('PNG');
  await exportDialog.getByRole('textbox', { name: 'Export preset name' }).fill('PSD layer delivery');
  await exportDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(exportDialog).toContainText('Saved PSD layer delivery locally.');
  const savedExportPresets: unknown = await page.evaluate(() => {
    const raw = localStorage.getItem('gimpshop:export-workspace-presets');
    return raw ? JSON.parse(raw) : null;
  });
  expect(savedExportPresets).toEqual(expect.arrayContaining([
    expect.objectContaining({
      name: 'PSD layer delivery',
      previewBackdrop: 'black',
      scope: 'active-layer',
      sizes: [expect.objectContaining({ scale: 2 })],
    }),
  ]));
  expect(JSON.stringify(savedExportPresets)).not.toContain('José Núñez');
  expect(JSON.stringify(savedExportPresets)).not.toContain('© 2026 A&B');
  const [metadataDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportDialog.getByRole('button', { name: 'Export file', exact: true }).click(),
  ]);
  const metadataPngPath = testInfo.outputPath('layered-export-metadata.png');
  await metadataDownload.saveAs(metadataPngPath);
  expect(await metadataDownload.failure()).toBeNull();
  const metadataPng = new Uint8Array(await readFile(metadataPngPath));
  expect(Array.from(metadataPng.subarray(0, PNG_SIGNATURE.byteLength))).toEqual(Array.from(PNG_SIGNATURE));
  const metadataPngText = new TextDecoder().decode(metadataPng);
  expect(metadataPngText).toContain('Author\0\0\0\0\0José Núñez');
  expect(metadataPngText).toContain('Copyright\0\0\0\0\0© 2026 A&B');
  expect(metadataPngText).toContain('Description\0\0\0\0\0Layered delivery\nLocal metadata only');
  await expect(exportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const reopenedExportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Layer', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Black', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('spinbutton', { name: 'Width' })).toHaveValue('4');
  await expect(reopenedExportDialog.getByRole('spinbutton', { name: 'Height' })).toHaveValue('2');
  await expect(reopenedExportDialog.getByRole('combobox', { name: 'Saved export preset' })).toContainText('PSD layer delivery');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('José Núñez');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('© 2026 A&B');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Layered delivery\nLocal metadata only');
  await reopenedExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reopenedExportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  const layeredInterchangeItem = page.getByRole('menuitem', { name: 'Layered Interchange', exact: true });
  await layeredInterchangeItem.hover();
  const exportPhotoshopItem = page.getByRole('menuitem', { name: 'Export Photoshop (.psd)', exact: true });
  await expect(exportPhotoshopItem).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportPhotoshopItem.click(),
  ]);
  const exportedPath = testInfo.outputPath('layered-export.psd');
  await download.saveAs(exportedPath);
  const exported = new Uint8Array(await readFile(exportedPath));
  expect(String.fromCharCode(...exported.subarray(0, 4))).toBe('8BPS');

  await page.getByRole('tab', { name: sampleName ?? 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const sampleExportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  const sampleMetadataDisclosure = sampleExportDialog.getByRole('button', { name: /Metadata.*Optional/i });
  await expect(sampleMetadataDisclosure).toHaveAttribute('aria-expanded', 'false');
  await sampleMetadataDisclosure.click();
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('');
  await sampleExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  browserErrors.assertClean();
});
