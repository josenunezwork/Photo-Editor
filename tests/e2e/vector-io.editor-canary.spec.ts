import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { EXPORT_COMPLETION_COPY } from '@/ui/dialogs/exportCompletionCopy';
import {
  PNG_SIGNATURE,
  GPU_PHASE_TIMEOUT_MS,
  FUSION_TIMEOUT_MS,
  solidPsdPixels,
  psbHeader,
  overlayInkPixels,
  documentPointOnScreen,
  documentCornerOnScreen,
  activeVectorAnchorPoint,
  hasActiveVectorAnchor,
  workspaceScreenshotClip,
  captureWorkspaceRaster,
  changedPixelsNear,
  magneticSubjectPsdPixels,
  colorRangeHalvesPsdPixels,
  openPsdDocument,
} from './editor-canary-fixtures';
import { readFile, writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_WORKSPACE_COPY, exportPresetSaved, exportSelectedActionLabel } from '@/ui/dialogs/exportWorkspaceCopy';
import { EXPORT_MORE_OPTIONS_LABEL } from '@/ui/dialogs/exportMoreOptions';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import { VECTOR_STYLE_COPY } from '@/ui/panels/properties/vectorSectionCopy';
import { LAYERED_EXPORT_DIALOG_COPY } from '@/ui/dialogs/layeredExportCopy';

import {
  canvasArtifact,
  clickStartMoreOption,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

test('built-in image brush tip paints through the real picker and undo restores exactly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('Untitled');
  await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');

  await page.getByRole('button', { name: /^Brush tip: /u }).click();
  await page.getByRole('button', { name: 'Rough Round', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Brush tip: Rough Round' })).toBeVisible();
  const size = page.getByRole('slider', { exact: true, name: 'Brush size' });
  await size.focus();
  await page.keyboard.press('End');

  await page.mouse.move(2, 2);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'image-tip-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const start = await documentPointOnScreen(page, 620, 500);
  const end = await documentPointOnScreen(page, 980, 500);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const after = await canvasArtifact(page, testInfo, 'image-tip-after');
  expect(after.hash).not.toBe(before.hash);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'image-tip-undone'), before);
  browserErrors.assertClean();
});

test('radial symmetry paints one real brush drag into deterministic rotational copies', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('Untitled');
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);

  await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  const symmetryMode = page.getByRole('combobox', { name: 'Symmetry painting mode' });
  await expect(page.getByRole('spinbutton', { name: 'Radial symmetry segments' })).toHaveCount(0);
  await symmetryMode.click();
  await page.getByRole('option', { name: 'Radial', exact: true }).click();

  const segments = page.getByRole('spinbutton', { name: 'Radial symmetry segments' });
  await expect(segments).toHaveAttribute('min', '2');
  await expect(segments).toHaveAttribute('max', '16');
  await segments.fill('4');
  await page.keyboard.press('Enter');
  await expect(segments).toHaveValue('4');
  await expect(segments).toBeInViewport();
  await segments.focus();
  await page.keyboard.press('ArrowUp');
  await expect(segments).toHaveValue('5');
  await page.keyboard.press('ArrowDown');
  await expect(segments).toHaveValue('4');

  const rotationsOnly = page.getByRole('radio', { name: 'Use rotations only' });
  const mirrored = page.getByRole('radio', { name: 'Mirror each radial symmetry segment' });
  await expect(rotationsOnly).toBeChecked();
  await rotationsOnly.focus();
  await page.keyboard.press('ArrowRight');
  await expect(mirrored).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(mirrored).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(rotationsOnly).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rotationsOnly).toBeChecked();

  const flow = page.getByRole('slider', { exact: true, name: 'Brush flow' });
  await flow.focus();
  await page.keyboard.press('End');
  await expect(flow).toHaveAttribute('aria-valuenow', '100');

  // Capture through the page compositor: this includes the WebGL document and
  // the unchanged radial guide, so only actual paint should differ afterward.
  await page.mouse.move(2, 2);
  await settleRender(page);
  const clip = await workspaceScreenshotClip(page);
  const before = await captureWorkspaceRaster(page, clip);
  const statusBefore = await getStatus(page);
  expect(statusBefore.history.undoCount).toBe(0);

  const dragStart = await documentPointOnScreen(page, 1040, 360);
  const dragEnd = await documentPointOnScreen(page, 1120, 360);
  const expectedDocumentPoints = [
    { x: 1080, y: 360 },
    { x: 940, y: 780 },
    { x: 520, y: 640 },
    { x: 660, y: 220 },
  ];
  const expectedScreenPoints = await Promise.all(
    expectedDocumentPoints.map((point) => documentPointOnScreen(page, point.x, point.y)),
  );
  const untouchedCenter = await documentPointOnScreen(page, 800, 500);

  // CDP-backed mouse input reaches the real pointer pipeline; this test never
  // dispatches an event from page.evaluate or calls an automation paint API.
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(2, 2);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBeGreaterThan(statusBefore.document?.revision ?? 0);
  await settleRender(page);

  let painted = await captureWorkspaceRaster(page, clip);
  await expect.poll(async () => {
    painted = await captureWorkspaceRaster(page, clip);
    return Math.min(...expectedScreenPoints.map((point) => changedPixelsNear(before, painted, clip, point)));
  }, { message: 'Each N=4 radial transform should present visible brush pixels.' }).toBeGreaterThan(20);
  expect(changedPixelsNear(before, painted, clip, untouchedCenter, 10)).toBe(0);
  expect((await getStatus(page)).history.undoCount).toBe(1);

  await testInfo.attach('radial-symmetry-before.png', { body: before.bytes, contentType: 'image/png' });
  await testInfo.attach('radial-symmetry-painted.png', { body: painted.bytes, contentType: 'image/png' });

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  await settleRender(page);
  const undone = await captureWorkspaceRaster(page, clip);
  for (const point of expectedScreenPoints) {
    expect(changedPixelsNear(before, undone, clip, point)).toBeLessThanOrEqual(2);
  }
  await testInfo.attach('radial-symmetry-undone.png', { body: undone.bytes, contentType: 'image/png' });
  browserErrors.assertClean();
});

test('a warped styled layer keeps history, and Reset clears the perspective', async ({ page }, testInfo) => {
  // Same predecessor-fence regression class as the corner-drag spec above;
  // green since the quad commit republishes its drag-start document.
  // Five presented-frame captures of a styled quad through SwiftShader: CI run
  // 35181774551 reached the Reset step at 132 s on the two-core runner.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  // This journey needs the Layers treegrid and the Properties panel (the
  // perspective row and Reset control) on screen at once; the Essentials
  // focus dock shows one panel at a time, so run it in the Pro split dock.
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  // The dock-width change lands before its ResizeObserver publishes the new
  // canvas size. Fit only after that measurement so every document corner is
  // genuinely pointable inside the reduced Pro workspace.
  await settleRender(page);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.fit-on-screen' });
  });
  await settleRender(page);
  // The sample opens with its headline selected. The Inspector keeps the
  // position disclosure open when the active layer changes.
  const positionSection = page.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();

  const list = page.getByRole('treegrid', { name: 'Layers' });
  const perspectiveRow = page.getByText(transformGeometryCopy.perspectiveActive);

  // "Hero glass card" is a 640x360 layer at (170,150) carrying a drop shadow
  // and stroke, so this proves that the layer-style path follows the quad.
  const name = 'Hero glass card';
  await list.getByRole('row', { name, exact: true }).click();
  // The focused Layers treegrid intentionally owns its local keyboard model,
  // so choose the tool through a real toolbar click instead of expecting the
  // global chord to cross that shortcut boundary.
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');
  await page.mouse.move(2, 2);
  await settleRender(page);

  const before = await canvasArtifact(page, testInfo, name + '-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const from = await documentCornerOnScreen(page, 170, 150);
  const to = await documentCornerOnScreen(page, 250, 205);
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(
    workspaceBox
      && from.x >= workspaceBox.x
      && from.x <= workspaceBox.x + workspaceBox.width
      && from.y >= workspaceBox.y
      && from.y <= workspaceBox.y + workspaceBox.height,
    name + ' transform handle must be pointable inside the workspace',
  ).toBeTruthy();
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // This topology case asserts the committed warp; the corner/edge case above
  // retains interpolated gestures. One captured move avoids unused preview renders.
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  expect((await getStatus(page)).activeLayer).toMatchObject({ name, hasMask: false, styleCount: 3 });

  let warped = await canvasArtifact(page, testInfo, name + '-warped');
  await expect.poll(async () => {
    warped = await canvasArtifact(page, testInfo, name + '-warped-presented');
    return warped.hash;
  }, { message: name + ' should present pixels through the warp' }).not.toBe(before.hash);
  await expect(perspectiveRow).toHaveCount(1);

  // Reset clears the perspective as a separate reversible step.
  await page.getByRole('button', { name: 'Reset layer transform' }).first().click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await settleRender(page);
  await expect(perspectiveRow).toHaveCount(0);

  // Undo the reset, then the warp: the original frame returns byte-identically.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  await expect(perspectiveRow).toHaveCount(0);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-undone'), before);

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
  // The refusal is published by the open pipeline, behind whatever the layered
  // sample's first composite still owes the main thread on software GL.
  await expect(page.getByText('PSB Large Document files are not supported.', { exact: true }))
    .toBeVisible({ timeout: GPU_PHASE_TIMEOUT_MS });
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);

  const composite = solidPsdPixels(4, 3, [20, 30, 50, 255]);
  composite.data.set([40, 120, 255, 255, 40, 120, 255, 255], (4 + 1) * 4);
  const psd: Psd = {
    children: [
      {
        imageData: solidPsdPixels(4, 3, [220, 80, 40, 255]),
        mask: {
          defaultColor: 255,
          imageData: solidPsdPixels(4, 3, [255, 255, 255, 255]),
        },
        name: 'PSD background',
      },
      {
        blendMode: 'pass through',
        children: [
          { imageData: solidPsdPixels(4, 3, [20, 30, 50, 255]), name: 'Group base' },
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
        ],
        name: 'PSD group',
      },
    ],
    height: 3,
    imageData: composite,
    width: 4,
  };
  const psdPath = testInfo.outputPath('layered-import.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));

  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  // UX4 E4-6 moved this sentence. The open toast used to reduce every warning to
  // a count — "2 fidelity warnings · 1 compatibility warning" — which is the
  // `fidelity` this assertion used to match; it now leads with the most
  // consequential warning's OWN sentence and keeps the count as the tail. Pin
  // the shape rather than the sentence, and read the whole live stack: a toast
  // is transient, and `allInnerTexts` returns `[]` rather than throwing while
  // the stack is still empty (`expect.poll` does not retry a thrown error).
  let openedSummary = '';
  await expect
    .poll(async () => {
      const stackText = (await page.locator('[data-canvas-toast-stack="true"]').allInnerTexts()).join('\n');
      if (stackText.includes('Opened layered-import.psd')) {
        openedSummary = stackText;
      }
      return openedSummary;
    })
    .toMatch(/Opened layered-import\.psd · \S/);
  expect(openedSummary).not.toMatch(/\d+ (?:fidelity|compatibility) warnings?/);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('layered-import');
  const importedStatus = await getStatus(page);
  expect(importedStatus.structure).toMatchObject({ layerCount: 4, maskCount: 1 });
  expect(importedStatus.activeLayer).toMatchObject({ name: 'PSD title' });
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'layered-import' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const exportDialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title });

  // D6-2 — the focus scope used to take the first tabbable candidate, which is
  // the header's own close button, so the first Enter after opening the largest
  // dialog in the app dismissed it. It opens on its first real field now, and
  // Enter from there runs the form rather than closing.
  const exportScale = exportDialog.getByRole('spinbutton', { exact: true, name: 'Scale %' });
  await expect(exportScale).toBeFocused();
  await exportScale.press('Enter');
  await expect(exportDialog).toBeVisible();
  // Essentials opens the simple form; the size queue, scope and metadata below live in the full form,
  // and the choice is remembered for the reopenings that follow.
  await expect(exportDialog).toHaveAttribute('data-export-form', 'simple');
  await exportDialog.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL, exact: true }).click();
  await expect(exportDialog).toHaveAttribute('data-export-form', 'full');
  for (const title of [EXPORT_WORKSPACE_COPY.sourceOptions, EXPORT_WORKSPACE_COPY.batchOptions, EXPORT_WORKSPACE_COPY.presetOptions]) {
    await exportDialog.getByRole('button', { name: title, exact: true }).click();
  }

  // D6-1 — the size queue, the metadata and the scope are all configured on
  // this one surface, so an Escape meant to undo a mistyped scale must not take
  // the rest of that work with it. Radix registers its Escape handler on the
  // owner document with `capture: true`, so the dismissable layer decides before
  // any component's own bubble-phase handler runs: that ordering is the
  // load-bearing assumption, and only a real browser can prove it.
  const queuedSizes = exportDialog.getByRole('list', { name: 'Queued export sizes' });
  const committedScale = await exportScale.inputValue();
  const queuedCountBefore = await queuedSizes.getAttribute('data-export-size-count');
  const queuedTextBefore = await queuedSizes.innerText();
  await exportScale.fill('250');
  await expect(exportScale).toHaveValue('250');
  await exportScale.press('Escape');
  await expect(exportDialog).toBeVisible();
  await expect(exportScale).toHaveValue(committedScale);
  await expect(queuedSizes).toHaveAttribute('data-export-size-count', queuedCountBefore ?? '');
  expect(await queuedSizes.innerText()).toBe(queuedTextBefore);
  // The draft went with the revert, so the second Escape closes as before.
  await page.keyboard.press('Escape');
  await expect(exportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  await expect(exportScale).toBeFocused();
  for (const title of [EXPORT_WORKSPACE_COPY.sourceOptions, EXPORT_WORKSPACE_COPY.batchOptions, EXPORT_WORKSPACE_COPY.presetOptions]) {
    await exportDialog.getByRole('button', { name: title, exact: true }).click();
  }

  await exportDialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  // Scoped dimensions publish native inputs only after the selected layer capture resolves.
  const scopedWidth = exportDialog.getByRole('spinbutton', { exact: true, name: 'Width' }).and(exportDialog.locator('input'));
  const scopedHeight = exportDialog.getByRole('spinbutton', { exact: true, name: 'Height' }).and(exportDialog.locator('input'));
  await expect(scopedWidth).toHaveValue('2');
  await expect(scopedHeight).toHaveValue('1');
  await scopedWidth.fill('4');
  await expect(scopedHeight).toHaveValue('1');
  await expect(exportDialog.getByRole('list', { name: 'Queued export sizes' })).toContainText('2 × 1');
  await scopedWidth.press('Enter');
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
  await expect(exportDialog).toContainText(exportPresetSaved('PSD layer delivery', true));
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
    exportDialog.getByRole('button', { name: exportSelectedActionLabel(1), exact: true }).click(),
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
  // ExportDialog retains the settled delivery for review until the operator leaves.
  await expect(exportDialog).toBeVisible();
  await exportDialog.getByRole('button', { name: EXPORT_COMPLETION_COPY.details, exact: true }).click();
  const exportDetails = exportDialog.getByRole('region', { name: EXPORT_WORKSPACE_COPY.manifestTitle, exact: true });
  await expect(exportDetails).toContainText(EXPORT_WORKSPACE_COPY.downloadRequested);
  await expect(exportDetails).toContainText('José Núñez');
  await expect(exportDetails).toContainText('© 2026 A&B');
  await expect(exportDetails).toContainText('Layered delivery\nLocal metadata only');
  await exportDialog.getByRole('button', { name: EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done, exact: true }).click();
  await expect(exportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const reopenedExportDialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title });
  for (const title of [EXPORT_WORKSPACE_COPY.sourceOptions, EXPORT_WORKSPACE_COPY.presetOptions]) {
    await reopenedExportDialog.getByRole('button', { name: title, exact: true }).click();
  }
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Layer', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Black', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('spinbutton', { exact: true, name: 'Width' }).and(reopenedExportDialog.locator('input'))).toHaveValue('4');
  await expect(reopenedExportDialog.getByRole('spinbutton', { exact: true, name: 'Height' }).and(reopenedExportDialog.locator('input'))).toHaveValue('2');
  await expect(reopenedExportDialog.getByRole('combobox', { name: 'Saved export preset' })).toContainText('PSD layer delivery');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('José Núñez');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('© 2026 A&B');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Layered delivery\nLocal metadata only');
  await reopenedExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reopenedExportDialog).toBeHidden();

  let layeredDownloadCount = 0;
  const recordLayeredDownload = () => { layeredDownloadCount += 1; };
  page.on('download', recordLayeredDownload);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const layeredInterchangeItem = page.getByRole('menuitem', { name: 'Layered Interchange', exact: true });
  await layeredInterchangeItem.hover();
  const exportPhotoshopItem = page.getByRole('menuitem', { name: 'Export Photoshop (.psd)', exact: true });
  await expect(exportPhotoshopItem).toBeVisible();
  await exportPhotoshopItem.click();
  const layeredExportDialog = page.getByRole('dialog', { name: LAYERED_EXPORT_DIALOG_COPY.title, exact: true });
  await expect(layeredExportDialog.getByRole('textbox', { name: LAYERED_EXPORT_DIALOG_COPY.fileName, exact: true })).toHaveValue('layered-import');
  const downloadExport = layeredExportDialog.getByRole('button', { name: LAYERED_EXPORT_DIALOG_COPY.download, exact: true });
  // One step per phase: Download Export appears only once a file is prepared.
  await expect(downloadExport).toHaveCount(0);
  expect(layeredDownloadCount).toBe(0);
  await layeredExportDialog.getByRole('button', { name: LAYERED_EXPORT_DIALOG_COPY.prepare, exact: true }).click();
  await expect(layeredExportDialog.getByRole('status')).toHaveText(LAYERED_EXPORT_DIALOG_COPY.ready);
  await expect(downloadExport).toHaveAttribute('aria-disabled', 'false');
  const preparedReport = layeredExportDialog.getByRole('region', { name: LAYERED_EXPORT_DIALOG_COPY.currentPreparedFile, exact: true });
  const preparedDetails = preparedReport.locator('dl dd');
  await expect(preparedDetails.nth(0)).toHaveText('layered-import' + LAYERED_EXPORT_DIALOG_COPY.capturedRevision(importedStatus.document!.revision));
  await expect(preparedDetails.nth(1)).toHaveText('layered-import.psd');
  await expect(preparedDetails.nth(2)).toHaveText(LAYERED_EXPORT_DIALOG_COPY.formatName('photoshop'));
  await expect(preparedDetails.nth(3)).toHaveText(dimensionText(psd.width, psd.height));
  // useLayeredExportWorkflow waits for this separate decision after preparation.
  expect(layeredDownloadCount).toBe(0);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadExport.click(),
  ]);
  const exportedPath = testInfo.outputPath('layered-export.psd');
  expect(download.suggestedFilename()).toBe('layered-import.psd');
  await download.saveAs(exportedPath);
  expect(await download.failure()).toBeNull();
  const exported = new Uint8Array(await readFile(exportedPath));
  expect(String.fromCharCode(...exported.subarray(0, 4))).toBe('8BPS');
  await expect(layeredExportDialog.getByRole('status')).toHaveText(LAYERED_EXPORT_DIALOG_COPY.requested);
  expect(layeredDownloadCount).toBe(1);
  page.off('download', recordLayeredDownload);
  await expect(layeredExportDialog).toBeVisible();
  // Finished: Done is the footer's only step, so a second download cannot be requested.
  await expect(downloadExport).toHaveCount(0);
  await expect(layeredExportDialog.getByRole('button', { name: LAYERED_EXPORT_DIALOG_COPY.prepare, exact: true })).toHaveCount(0);
  await layeredExportDialog.getByRole('button', { name: LAYERED_EXPORT_DIALOG_COPY.done, exact: true }).click();
  await expect(layeredExportDialog).toBeHidden();

  await page.getByRole('tab', { name: sampleName ?? 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const sampleExportDialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title });
  const sampleMetadataDisclosure = sampleExportDialog.getByRole('button', { name: /^Metadata/u });
  await expect(sampleMetadataDisclosure).toHaveAttribute('aria-expanded', 'true');
  await expect(sampleExportDialog.getByRole('region', { name: 'Reviewed source', exact: true })).toContainText('“' + sampleName + '”');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('José Núñez');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('© 2026 A&B');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Layered delivery\nLocal metadata only');
  await sampleExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  browserErrors.assertClean();
});

// UX4 round 4, Export for Web. Three defects the PSD case above cannot reach: it
// runs on a 4x3 import, so its dimension fields were never wide enough to clip,
// and its queue is driven by a saved preset rather than the quick scales.
test('Export for Web shows a four-digit dimension in full, orders the right column by the decision, and escapes the four-scale dead end', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // 1600 x 1000 — both dimension fields render four digits.
  await openLayeredSample(page);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const exportDialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title });
  await expect(exportDialog.getByRole('spinbutton', { exact: true, name: 'Scale %' })).toBeFocused();
  // Gate on quiet ground, BEFORE anything is measured or clicked: the dialog
  // renders a live composite, and a layout read taken mid-render measures the
  // loading veil's geometry rather than the settled field's.
  await expect(exportDialog.locator('[data-export-preview]')).toHaveAttribute('data-export-preview', 'ready');
  // Essentials opens the simple form; every section pinned below is the full form's.
  await exportDialog.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL, exact: true }).click();
  await expect(exportDialog).toHaveAttribute('data-export-form', 'full');
  for (const title of [EXPORT_WORKSPACE_COPY.sourceOptions, EXPORT_WORKSPACE_COPY.batchOptions, EXPORT_WORKSPACE_COPY.presetOptions]) {
    await exportDialog.getByRole('button', { name: title, exact: true }).click();
  }
  await expect(exportDialog.locator('[data-export-preview]')).toHaveAttribute('data-export-preview', 'ready');

  // Format and dimensions precede the independently disclosed advanced settings.
  const sections = exportDialog.locator('div.min-w-0.space-y-3 > section');
  await expect(sections).toHaveCount(6);
  await expect(sections.nth(0)).toContainText('Output');
  await expect(sections.nth(1).getByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.width, exact: true })).toBeVisible();
  await expect(sections.nth(2)).toContainText(EXPORT_WORKSPACE_COPY.sourceOptions);
  await expect(sections.nth(3)).toContainText(EXPORT_WORKSPACE_COPY.batchOptions);
  await expect(sections.nth(4)).toContainText('Metadata');
  await expect(sections.nth(5)).toContainText(EXPORT_WORKSPACE_COPY.presetOptions);

  // G1 — three fields in the 330px track left each dimension ~99px, and a
  // four-digit width rendered as "160(". Width and Height now share their own
  // two-column row: the value has to fit the box it is drawn in.
  const exportWidth = exportDialog.getByRole('spinbutton', { exact: true, name: 'Width' });
  const exportHeight = exportDialog.getByRole('spinbutton', { exact: true, name: 'Height' });
  await expect(exportWidth).toHaveValue(/^\d{4}$/);
  await expect(exportHeight).toHaveValue(/^\d{4}$/);
  await expect
    .poll(() => exportWidth.evaluate((element: HTMLInputElement) => element.scrollWidth <= element.clientWidth))
    .toBe(true);
  await expect
    .poll(() => exportHeight.evaluate((element: HTMLInputElement) => element.scrollWidth <= element.clientWidth))
    .toBe(true);

  // E4-3 — the counter promises eight slots, but each quick-scale button
  // disables itself once its own scale is queued, so a 50/100/200/300 ladder
  // dead ended at four with every add affordance greyed out. "Add size" is the
  // exit, and it walks the scale ladder to the queue's real cap.
  const queue = exportDialog.getByRole('list', { name: 'Queued export sizes' });
  await expect(queue).toHaveAttribute('data-export-size-count', '1');
  for (const quickScale of ['50%', '200%', '300%'] as const) {
    await exportDialog.getByRole('button', { exact: true, name: quickScale }).click();
  }
  await expect(queue).toHaveAttribute('data-export-size-count', '4');
  for (const quickScale of ['50%', '100%', '200%', '300%'] as const) {
    await expect(exportDialog.getByRole('button', { exact: true, name: quickScale })).toBeDisabled();
  }

  // Enabled it is "Add size"; refused it carries its reason, because a tooltip on a
  // disabled button can never open. The prefix match spans both states, and the full
  // refused name is asserted below where the queue is actually full.
  const addSize = exportDialog.getByRole('button', { name: /^Add size/u });
  await expect(addSize).toBeEnabled();
  // Poll the count attribute, never the row text: the rows re-render as the
  // preview remeasures each queued target.
  for (const expectedCount of ['5', '6', '7', '8'] as const) {
    await addSize.click();
    await expect(queue).toHaveAttribute('data-export-size-count', expectedCount);
  }
  await expect(addSize).toBeDisabled();
  await expect(
    exportDialog.getByRole('button', { exact: true, name: 'Add size. The export queue is full' }),
  ).toBeDisabled();

  await exportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(exportDialog).toBeHidden();
  browserErrors.assertClean();
});

test('magnetic lasso snaps real anchor clicks onto the subject edge and commits once', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openPsdDocument(page, testInfo, 'magnetic-subject', magneticSubjectPsdPixels(64, 48), 'Magnetic subject');

  // Real keyboard dispatch through toolForKey, not a store write.
  await page.keyboard.press('Shift+W');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('magneticLasso');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // Every anchor sits INSIDE the black rectangle, four pixels clear of its edges.
  const anchors = [
    await documentPointOnScreen(page, 20, 16),
    await documentPointOnScreen(page, 43, 16),
    await documentPointOnScreen(page, 43, 31),
    await documentPointOnScreen(page, 20, 31),
  ];

  await page.mouse.click(anchors[0]!.x, anchors[0]!.y);
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // A live path is drawn on pointer move and stays presentation-only.
  await page.mouse.move(anchors[1]!.x, anchors[1]!.y, { steps: 6 });
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await page.mouse.click(anchors[1]!.x, anchors[1]!.y);
  await page.mouse.click(anchors[2]!.x, anchors[2]!.y);

  // Backspace drops the last anchor without touching the document.
  await page.keyboard.press('Backspace');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await page.mouse.click(anchors[2]!.x, anchors[2]!.y);
  await page.mouse.click(anchors[3]!.x, anchors[3]!.y);
  await page.mouse.move(anchors[0]!.x, anchors[0]!.y, { steps: 6 });
  expect((await getStatus(page)).selection).toBeNull();

  await page.keyboard.press('Enter');
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await settleRender(page);

  const committed = await getStatus(page);
  const bounds = committed.selection?.bounds;
  if (!bounds) throw new Error('The magnetic lasso committed no selection bounds.');
  // Anchor box is x 20..43, y 16..31. Anything outside it can only come from
  // the livewire snapping onto the rectangle at x 16/47 and y 12/35.
  expect(bounds.x).toBeLessThan(20);
  expect(bounds.y).toBeLessThan(16);
  expect(bounds.x + bounds.w).toBeGreaterThan(44);
  expect(bounds.y + bounds.h).toBeGreaterThan(32);
  expect(bounds.x).toBeGreaterThanOrEqual(10);
  expect(bounds.y).toBeGreaterThanOrEqual(6);
  expect(bounds.w).toBeLessThanOrEqual(42);
  expect(bounds.h).toBeLessThanOrEqual(34);
  expect(committed.selection).toMatchObject({ feather: 0, height: 48, width: 64 });
  expect(committed.history.undoCount).toBe(1);
  // Marching ants render for the committed boundary.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);
  browserErrors.assertClean();
});

test('Select ▸ Color Range previews live, commits once, and one Undo clears it', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'color-range-halves', colorRangeHalvesPsdPixels(64, 48), 'Color halves');

  // Real eyedropper click seeds the dialog's reference swatch from the canvas.
  await page.keyboard.press('i');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('picker');
  const redSample = await documentPointOnScreen(page, 10, 24);
  await page.mouse.click(redSample.x, redSample.y);
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().foregroundColor;
  })).toMatch(/^#d/i);

  const beforeUndoCount = (await getStatus(page)).history.undoCount;
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Color Range…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Color Range', exact: true });
  await expect(dialog).toBeVisible();

  // The live preview is presentation-only: ants render, the document does not move.
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 32 × 48 px');
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(beforeUndoCount);

  // Real typing into the threshold field widens the match to the whole canvas.
  // Threshold is a draft field since the UX3 numeric-field round: it holds the
  // keystrokes locally and commits on blur/Enter, so the summary assertion that
  // follows the fill would otherwise read the pre-edit match. Enter commits in
  // place — DraftNumberInput preventDefaults it and blurs rather than
  // submitting the form.
  const threshold = dialog.getByLabel('Threshold', { exact: true });
  await threshold.fill('255');
  await threshold.press('Enter');
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 64 × 48 px');
  expect((await getStatus(page)).selection).toBeNull();

  await threshold.fill('40');
  await threshold.press('Enter');
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 32 × 48 px');
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  const committed = await getStatus(page);
  expect(committed.selection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 48 });
  expect(committed.history.undoCount).toBe(beforeUndoCount + 1);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(beforeUndoCount);
  browserErrors.assertClean();
});

test('exposure fusion merges the multi-selected raster layers into one new layer and undoes exactly', async ({ page }) => {
  // The fusion poll below may run to FUSION_TIMEOUT_MS; the default ceiling
  // cannot hold it after a software-GL open.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  const hero = layers.getByRole('row', { name: 'Hero glass card', exact: true });
  const blooms = layers.getByRole('row', { name: 'Screen light blooms', exact: true });
  const merged = layers.getByRole('row', { name: 'HDR Merge', exact: true });
  const layerLabels = async (): Promise<Array<string | null>> => (
    page.locator('[role="row"][data-layer-id]').evaluateAll((rows) => (
      rows.map((row) => row.getAttribute('aria-label'))
    ))
  );

  // Real CDP-backed modifier input, not a synthesized DOM event.
  await hero.click();
  await blooms.click({ modifiers: ['Shift'] });
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');

  const before = await getStatus(page);
  const labelsBefore = await layerLabels();

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  // UX7 (R7-F) nested the six multi-selection commands under Selected Layers.
  await page.getByRole('menuitem', { name: 'Selected Layers', exact: true }).click();
  const fusionItem = page.getByRole('menuitem', { name: 'Merge Selected as HDR (Exposure Fusion)', exact: true });
  // Enabled is itself the assertion that two eligible raster layers are selected.
  await expect(fusionItem).toBeEnabled();
  await fusionItem.click();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount, { timeout: FUSION_TIMEOUT_MS })
    .toBe(before.structure.layerCount + 1);
  await expect(merged).toBeVisible();
  await expect(merged).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);

  // A merge reads its sources; it never consumes them.
  await expect(hero).toBeVisible();
  await expect(blooms).toBeVisible();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Exposure fusion merge/ }).click();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  await expect(merged).toHaveCount(0);
  expect(await layerLabels()).toEqual(labelsBefore);
  // Undo restores the exact selection set the merge was invoked on.
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');

  browserErrors.assertClean();
});

test('the shape tool turns one real drag into a live vector layer that re-renders on edit', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // Pro keeps the Inspector docked, so the vector section is reachable by real click.
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'shape-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  // Real keyboard dispatch through toolForKey, not a store write.
  await page.keyboard.press('Shift+P');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('shape');

  const before = await getStatus(page);
  const emptyCanvas = await canvasArtifact(page, testInfo, 'shape-before');

  const start = await documentPointOnScreen(page, 12, 10);
  const end = await documentPointOnScreen(page, 51, 37);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });

  // The pending outline is presentation-only: it inks the overlay canvas while
  // leaving the document and History untouched.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);

  await page.mouse.up();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount + 1);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);

  // Artifact proof: the rasterized geometry actually reached the layer texture.
  const withShape = await canvasArtifact(page, testInfo, 'shape-drawn');
  expect(withShape.hash, 'the committed shape must change composited pixels').not.toBe(emptyCanvas.hash);

  // The Inspector shows the live sidecar, not a generic raster layer.
  const fillToggle = page.getByRole('button', { name: 'Fill enabled', exact: true });
  await expect(fillToggle).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toBeVisible();

  // Turning fill off must re-rasterize from the geometry - pixels and sidecar can
  // never disagree in a committed document.
  await fillToggle.click();
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);
  await settleRender(page);

  const withoutFill = await canvasArtifact(page, testInfo, 'shape-fill-off');
  expect(withoutFill.hash, 'disabling fill must re-render the layer').not.toBe(withShape.hash);
  await expect(page.getByRole('button', { name: 'Fill disabled', exact: true })).toBeVisible();

  // Undo chain: the style edit, then the layer itself.
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'shape-fill-restored'), withShape);
  await expect(page.getByText(VECTOR_STYLE_COPY.stale, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: VECTOR_STYLE_COPY.chooseFirst, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fill enabled', exact: true })).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'shape-undone'), emptyCanvas);
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toHaveCount(0);

  browserErrors.assertClean();
});

test('Direct Selection keeps a real vector drag reversible across two zoom levels', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await openPsdDocument(page, testInfo, 'direct-select-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  await page.keyboard.press('Shift+P');
  const start = await documentCornerOnScreen(page, 12, 10);
  const end = await documentCornerOnScreen(page, 51, 37);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => hasActiveVectorAnchor(page)).toBe(true);

  await page.keyboard.press('a');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('directSelect');
  const zoomInput = page.getByRole('textbox', { name: 'Canvas zoom percentage' });
  const workspace = page.locator('#canvas-workspace');

  // An off-centre real press followed by a one-screen-pixel preview and Escape
  // must leave both committed geometry and History unchanged.
  await zoomInput.fill('50%');
  await zoomInput.press('Enter');
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(0.5);
  await workspace.focus();
  await expect(workspace).toBeFocused();
  await expect(page.locator('[data-radix-popper-content-wrapper] [role="tooltip"]')).toHaveCount(0);
  const beforeEscapeAnchor = await activeVectorAnchorPoint(page);
  const atHalf = await documentCornerOnScreen(page, beforeEscapeAnchor.x, beforeEscapeAnchor.y);
  const beforeEscape = await getStatus(page);
  await page.mouse.move(atHalf.x + 6, atHalf.y);
  await page.mouse.down();
  await page.mouse.move(atHalf.x + 7, atHalf.y, { steps: 2 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await getStatus(page)).history.undoCount).toBe(beforeEscape.history.undoCount);
  expect(await activeVectorAnchorPoint(page)).toEqual(beforeEscapeAnchor);

  // Switching tools while the pointer remains captured abandons the preview;
  // its late pointerup must not commit against the previous tool/source.
  const beforeToolSwitch = await getStatus(page);
  const beforeToolSwitchAnchor = await activeVectorAnchorPoint(page);
  const beforeToolSwitchScreen = await documentCornerOnScreen(page, beforeToolSwitchAnchor.x, beforeToolSwitchAnchor.y);
  await page.mouse.move(beforeToolSwitchScreen.x + 6, beforeToolSwitchScreen.y);
  await page.mouse.down();
  await page.mouse.move(beforeToolSwitchScreen.x + 7, beforeToolSwitchScreen.y, { steps: 2 });
  await page.keyboard.press('v');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('move');
  await page.mouse.up();
  expect((await getStatus(page)).history.undoCount).toBe(beforeToolSwitch.history.undoCount);
  expect(await activeVectorAnchorPoint(page)).toEqual(beforeToolSwitchAnchor);
  await page.keyboard.press('a');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('directSelect');

  for (const zoom of [0.5, 2]) {
    await zoomInput.fill(`${(zoom * 100).toString()}%`);
    await zoomInput.press('Enter');
    await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(zoom);
    await workspace.focus();
    await expect(workspace).toBeFocused();
    await expect(page.locator('[data-radix-popper-content-wrapper] [role="tooltip"]')).toHaveCount(0);

    const original = await activeVectorAnchorPoint(page);
    const anchorScreen = await documentCornerOnScreen(page, original.x, original.y);
    const beforeCommit = await getStatus(page);
    await page.mouse.move(anchorScreen.x + 6, anchorScreen.y);
    await page.mouse.down();
    await page.mouse.move(anchorScreen.x + 7, anchorScreen.y, { steps: 2 });
    await page.mouse.up();

    const committed = {
      x: Number((original.x + 1 / zoom).toFixed(6)),
      y: original.y,
    };
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(committed);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount + 1);

    await page.locator('#canvas-workspace').press('Control+z');
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(original);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount);

    await page.locator('#canvas-workspace').press('Control+Shift+z');
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(committed);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount + 1);
  }

  browserErrors.assertClean();
});

test('the pen tool commits real anchor clicks, converts to a selection, and rasterizes reversibly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'pen-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  await page.keyboard.press('p');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('pen');

  const before = await getStatus(page);
  const emptyCanvas = await canvasArtifact(page, testInfo, 'pen-before');

  const anchors = [
    await documentPointOnScreen(page, 16, 12),
    await documentPointOnScreen(page, 48, 14),
    await documentPointOnScreen(page, 40, 36),
  ];

  for (const anchor of anchors) {
    await page.mouse.click(anchor.x, anchor.y);
  }

  // Anchors and the pending segment are overlay-only until the path is committed.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);

  // Clicking back on the first anchor closes the subpath and commits it.
  await page.mouse.click(anchors[0]!.x, anchors[0]!.y);

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount + 1);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);

  const withPath = await canvasArtifact(page, testInfo, 'pen-committed');
  expect(withPath.hash, 'the committed path must change composited pixels').not.toBe(emptyCanvas.hash);
  await expect(page.getByRole('button', { name: 'Vector path to selection', exact: true })).toBeVisible();

  // Path to selection: real click on a docked panel control, not a store call.
  expect((await getStatus(page)).selection).toBeNull();
  await page.getByRole('button', { name: 'Vector path to selection', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);

  const selected = await getStatus(page);
  const bounds = selected.selection?.bounds;
  if (!bounds) throw new Error('Vector path to selection produced no selection bounds.');
  // The anchor triangle spans x 16..48, y 12..36; the selection must land on it.
  expect(bounds.x).toBeGreaterThanOrEqual(10);
  expect(bounds.y).toBeGreaterThanOrEqual(6);
  expect(bounds.x + bounds.w).toBeLessThanOrEqual(56);
  expect(bounds.y + bounds.h).toBeLessThanOrEqual(44);

  // Rasterize detaches the geometry: the vector section disappears, the pixels stay.
  await page.getByRole('button', { name: 'Rasterize vector layer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Vector path to selection', exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 3);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'pen-rasterized'), withPath);

  // Full Undo chain: rasterize is reversible and restores the editable sidecar.
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();

  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'pen-undone'), emptyCanvas);

  browserErrors.assertClean();
});
