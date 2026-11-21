import { inlineTextBoxCopy, textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import {
  type ProjectManifest,
  PNG_SIGNATURE,
  GPU_PHASE_TIMEOUT_MS,
  wandBandsPsdPixels,
  tonalBrushPsdPixels,
  overlayInkPixels,
  documentPointOnScreen,
  documentCornerOnScreen,
} from './editor-canary-fixtures';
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
import { createCropDocument } from './crop-fixtures';

test('wand hover preview stays presentation-only and real click keeps the selection behavior', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const pixels = wandBandsPsdPixels(40, 32);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Wand bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('wand-preview-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('wand-preview-bands');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await settleRender(page);

  await page.keyboard.press('w');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('wand');
  const workspace = page.locator('#canvas-workspace');
  const showPreview = page.getByRole('radio', { name: 'Show magic wand tolerance preview' });
  const hidePreview = page.getByRole('radio', { name: 'Hide magic wand tolerance preview' });
  const hardEdges = page.getByRole('radio', { name: 'Use hard magic wand selection edge' });
  const threshold = page.getByRole('slider', { name: 'Magic wand threshold value' });
  // Select Subject and Select Background joined the wand's bar, so at this width
  // its Edge and Preview groups live in More. Reach them the way a person does:
  // open More, press the option, close More on its own trigger. All real pointer
  // input, and no Escape, which belongs to the preview this case measures.
  const more = page.locator('[data-options-more]');
  const moreContent = page.locator('[data-options-more-content]');
  const inMore = async (act: () => Promise<void>) => {
    await more.click();
    await expect(moreContent).toBeVisible();
    await act();
    await more.click();
    await expect(moreContent).toBeHidden();
  };
  await expect(more).toBeVisible();
  await inMore(async () => {
    await expect(moreContent.getByRole('group', { name: 'Preview', exact: true })).toBeVisible();
    await expect(showPreview).toBeChecked();
    await hardEdges.click();
    await expect(hardEdges).toBeChecked();
  });
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');

  let seed = await documentPointOnScreen(page, 3, 16);
  const before = await getStatus(page);
  expect(before.selection).toBeNull();
  expect(before.history.undoCount).toBe(0);

  // CDP-backed mouse input exercises the actual pointermove path; no event is
  // dispatched through page.evaluate or element.dispatchEvent.
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,8,32');
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await inMore(async () => {
    await hidePreview.click();
    await expect(hidePreview).toBeChecked();
  });
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.move(seed.x + 4, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await inMore(async () => {
    await showPreview.click();
    await expect(showPreview).toBeChecked();
  });
  await page.mouse.move(seed.x + 8, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await page.keyboard.press('Escape');
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // Real scrub input changes 15 -> 25 while pointer-leave keeps the overlay
  // hidden. Returning to the same seed reveals the recomputed wider region.
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  const thresholdBox = await threshold.boundingBox();
  if (!thresholdBox) throw new Error('Magic wand threshold scrubber bounds are unavailable.');
  await page.mouse.move(thresholdBox.x + thresholdBox.width / 2, thresholdBox.y + thresholdBox.height / 2);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.down();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,8,32');
  await page.mouse.move(
    thresholdBox.x + thresholdBox.width / 2 + 40,
    thresholdBox.y + thresholdBox.height / 2,
    { steps: 8 },
  );
  await expect(threshold).toHaveAttribute('aria-valuenow', '25');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,16,32');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);
  await page.mouse.up();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');

  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,16,32');

  await page.getByRole('radio', { name: 'Select all matching pixels' }).click();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,32,32');

  // A captured Space-pan cannot retain the pre-pan preview outside the canvas.
  // Space activates a focused options control; this gesture belongs to the canvas.
  await workspace.focus();
  const beforePan = await getStatus(page);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.move(seed.x + 20, seed.y + 10);
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterPan = await getStatus(page);
  expect(afterPan.viewport).not.toEqual(beforePan.viewport);
  expect(afterPan.selection).toBeNull();
  expect(afterPan.history.undoCount).toBe(0);

  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.keyboard.press('w');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('wand');

  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  const after = await getStatus(page);
  expect(after.selection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 32 });
  expect(after.selection).toMatchObject({ feather: 0, height: 32, width: 40 });
  expect(after.history.undoCount).toBe(1);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
browserErrors.assertClean();
});

test('bounded inline text keeps document-box geometry while its live draft auto-fits', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    module.useEditorStore.getState().newDocument(320, 180, 'transparent');
    module.useEditorStore.getState().setHubOpen(false);
    module.useEditorStore.getState().addTextLayer({ content: 'Short', position: { x: 24, y: 32 }, boxWidth: 120, boxHeight: 34, overflow: 'auto-fit', fontSize: 30 });
  });
  await settleRender(page);
  const origin = await documentCornerOnScreen(page, 24, 32);
  await page.mouse.dblclick(origin.x + 2, origin.y + 2);
  const editor = page.locator('[data-inline-text-editor="true"] textarea');
  await expect(editor).toBeVisible();
  const before = await editor.evaluate((node) => {
    const preview = node.parentElement?.querySelector<HTMLElement>('[data-inline-text-layout-preview="true"]');
    if (!preview) throw new Error('The inline text layout preview is missing.');
    return { parent: node.parentElement?.parentElement?.getBoundingClientRect(), editor: node.parentElement?.parentElement?.getBoundingClientRect(), preview: preview.getBoundingClientRect(), font: Number(node.closest('[data-inline-text-effective-font-size]')?.getAttribute('data-inline-text-effective-font-size')), caret: preview.querySelector('[data-inline-text-caret="true"]')?.getBoundingClientRect() };
  });
  await editor.press('ControlOrMeta+A');
  const selected = await editor.evaluate((node) => ({
    start: (node as HTMLTextAreaElement).selectionStart,
    end: (node as HTMLTextAreaElement).selectionEnd,
    value: (node as HTMLTextAreaElement).value,
  }));
  expect(selected).toEqual({ start: 0, end: 'Short'.length, value: 'Short' });
  // Select-all intentionally hides the caret behind the custom selection.
  // Collapse it through the real textarea key path before inspecting the
  // visual caret, then select again for the replacement draft below.
  await editor.press('ArrowRight');
  await expect(page.locator('[data-inline-text-caret="true"]')).toBeVisible();
  const collapsedCaret = await page.locator('[data-inline-text-caret="true"]').boundingBox();
  await editor.press('ControlOrMeta+A');
  const draft = 'A substantially longer live draft that must auto-fit inside this exact bounded title box';
  await page.keyboard.type(draft);
  await expect(editor).toHaveValue(draft);
  const after = await editor.evaluate((node) => {
    const preview = node.parentElement?.querySelector<HTMLElement>('[data-inline-text-layout-preview="true"]');
    if (!preview) throw new Error('The inline text layout preview is missing.');
    return {
      font: Number(node.closest('[data-inline-text-effective-font-size]')?.getAttribute('data-inline-text-effective-font-size')),
      caret: node.parentElement?.querySelector('[data-inline-text-caret="true"]')?.getBoundingClientRect(),
    };
  });
  expect(before.parent?.width).toBeCloseTo((await documentCornerOnScreen(page, 144, 32)).x - origin.x, 0);
  expect(before.editor!.height).toBeCloseTo((await documentCornerOnScreen(page, 24, 66)).y - origin.y, 0);
  expect(before.preview.width).toBeCloseTo(before.editor!.width, 0);
  expect(before.preview.height).toBeCloseTo(before.editor!.height, 0);
  expect(before.parent?.left).toBeCloseTo(origin.x, 0);
  expect(before.parent?.top).toBeCloseTo(origin.y, 0);
  expect(collapsedCaret?.height).toBeGreaterThan(0);
  expect(after.font).toBeLessThan(before.font);
  expect(after.caret?.height).toBeGreaterThan(0);
  const undoBefore = (await getStatus(page)).history.undoCount;
  const previewPixels = await page.locator('[data-inline-text-pixels="true"]').evaluate((node) => {
    const preview = node as HTMLCanvasElement;
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
    const context = canvas.getContext('2d')!;
    context.drawImage(preview, 24 + Number.parseFloat(preview.style.left), 32 + Number.parseFloat(preview.style.top));
    return Array.from(context.getImageData(0, 0, 320, 180).data);
  });
  await page.getByRole('button', { name: 'Commit' }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);
  await expect(page.locator('[data-inline-text-layout-preview="true"]')).toHaveCount(0);
  const committed = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const textModule = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('@/lib/text/text');
    const layer = module.useEditorStore.getState().document?.layers.find((candidate) => candidate.text);
    if (!layer?.text) return null;
    const pixels = textModule.renderTextToPixels(layer.text, layer.sourceSize.w, layer.sourceSize.h);
    let minX = layer.sourceSize.w;
    let minY = layer.sourceSize.h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < layer.sourceSize.h; y += 1) for (let x = 0; x < layer.sourceSize.w; x += 1) {
      if (pixels[(y * layer.sourceSize.w + x) * 4 + 3] > 0) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    return { pixels: Array.from(pixels), text: layer.text, sourceSize: layer.sourceSize, size: layer.size, rasterBounds: { minX, minY, maxX, maxY } };
  });
  expect(sha256(new Uint8Array(committed?.pixels ?? []))).toBe(sha256(new Uint8Array(previewPixels)));
  expect(committed?.text.content).toBe(draft);
  expect(committed?.text).toMatchObject({ boxWidth: 120, boxHeight: 34, overflow: 'auto-fit', x: 24, y: 32 });
  expect(committed?.sourceSize).toEqual({ w: 320, h: 180 });
  expect(committed?.size).toEqual({ w: 320, h: 180 });
  expect(committed?.rasterBounds).toEqual(expect.objectContaining({ minX: expect.any(Number), minY: expect.any(Number) }));
  expect(committed!.rasterBounds.minX).toBeGreaterThanOrEqual(24);
  expect(committed!.rasterBounds.minY).toBeGreaterThanOrEqual(32);
  expect(committed!.rasterBounds.maxX).toBeLessThan(24 + 120);
  expect(committed!.rasterBounds.maxY).toBeLessThan(32 + 34);
  await page.mouse.dblclick(origin.x + 2, origin.y + 2);
  await expect(editor).toHaveValue(draft);
  await expect(page.locator('[data-inline-text-effective-font-size]')).toHaveAttribute('data-inline-text-effective-font-size', String(after.font));
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  const undone = await page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return useEditorStore.getState().document?.layers.find(layer => layer.text)?.text;
  });
  expect(undone).toMatchObject({ content: 'Short', boxWidth: 120, boxHeight: 34 });
  browserErrors.assertClean();
});

test('dragged inline text wraps, resizes, fits and commits its entire draft once at both zooms', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    useEditorStore.getState().newDocument(1200, 800, 'transparent');
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().updateToolOptions({ textFontSize: 30 });
  });
  await page.getByRole('button', { name: /^Text tool/ }).click();
  for (const zoom of [1, 0.33]) {
    await page.evaluate(async (zoom) => {
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
      useEditorStore.getState().setViewport({ zoom, panX: 80, panY: 70 });
    }, zoom);
    const historyBefore = (await getStatus(page)).history.undoCount;
    const from = await documentCornerOnScreen(page, 60, 70);
    const to = await documentCornerOnScreen(page, 360, 170);
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 5 }); await page.mouse.up();
    const input = page.locator('[data-inline-text-input]');
    await expect(input).toBeVisible();
    const draft = 'A long first line that wraps inside this text box\nAnother long line that also wraps at the same width\nA third line makes the short box overflow';
    await page.keyboard.insertText(draft);
    await expect(input).toHaveValue(draft);
    const box = page.locator('[data-inline-text-effective-font-size]');
    await expect(box).toHaveAttribute('data-inline-text-overflow', 'true');
    expect((await getStatus(page)).history.undoCount).toBe(historyBefore);
    const resize = page.getByRole('button', { name: inlineTextBoxCopy.resize });
    const handle = await resize.boundingBox();
    if (!handle) throw new Error('Text resize handle missing.');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down(); await page.mouse.move(handle.x + handle.width / 2 + 40 * zoom, handle.y + handle.height / 2 + 15 * zoom, { steps: 3 }); await page.mouse.up();
    await page.getByLabel('Text font size', { exact: true }).fill('32');
    await page.getByLabel('Text font size', { exact: true }).press('Enter');
    await expect(box).toHaveAttribute('data-inline-text-effective-font-size', '32');
    await page.getByRole('button', { name: inlineTextBoxCopy.fit }).click();
    await expect(box).toHaveAttribute('data-inline-text-overflow', 'false');
    const geometry = await box.evaluate(node => ({ width: (node as HTMLElement).style.width, height: (node as HTMLElement).style.height }));
    await input.press('ArrowLeft');
    await expect(page.locator('[data-inline-text-caret]')).toBeVisible();
    const preview = await page.locator('[data-inline-text-pixels]').evaluate(node => {
      const canvas = node as HTMLCanvasElement;
      return { pixels: Array.from(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data), width: canvas.width, height: canvas.height, left: Number.parseFloat(canvas.style.left), top: Number.parseFloat(canvas.style.top) };
    });
    await page.getByRole('button', { name: 'Commit', exact: true }).click();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);
    const committed = await page.evaluate(async preview => {
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
      const { renderTextToPixels } = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('@/lib/text/text');
      const layer = useEditorStore.getState().document!.layers.find(layer => layer.text)!;
      const text = layer.text!;
      const pixels = renderTextToPixels({ ...text, x: -preview.left, y: -preview.top }, preview.width, preview.height);
      return { pixels: Array.from(pixels), text };
    }, preview);
    expect(sha256(new Uint8Array(committed.pixels))).toBe(sha256(new Uint8Array(preview.pixels)));
    expect(committed.text).toMatchObject({ content: draft, x: 60, y: 70, boxWidth: Number.parseFloat(geometry.width), boxHeight: Number.parseFloat(geometry.height) });
    await page.mouse.click(from.x + 2, from.y + 2);
    await expect(input).toHaveValue(draft);
    expect(await box.evaluate(node => ({ width: (node as HTMLElement).style.width, height: (node as HTMLElement).style.height }))).toEqual(geometry);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore);
    expect((await getStatus(page)).structure.layerCount).toBe(1);
  }
  browserErrors.assertClean();
});

test('the mounted crop command intersects layout frames and history restores the exact frame set', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await createCropDocument(page, 100, 50);
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const store = module.useEditorStore.getState();
    store.setLayoutFrames([
      { id: 'partial', name: 'Partial', x: 10, y: 5, width: 45, height: 30, columns: 3, gutter: 3, margin: { top: 2, right: 4, bottom: 2, left: 4 }, safeArea: { top: 3, right: 3, bottom: 3, left: 3 }, visible: true },
      { id: 'outside', name: 'Outside', x: 70, y: 5, width: 20, height: 20, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
    ]);
  });
  const cropTool = page.getByRole('button', { name: 'Crop tool, shortcut C' });
  await expect(cropTool).toBeVisible();
  await cropTool.click();
  await expect(page.getByLabel('Crop aspect ratio')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Open documents' })).toBeVisible();
  await settleRender(page);
  const start = await documentCornerOnScreen(page, 20, 0);
  const end = await documentCornerOnScreen(page, 60, 45);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible();
  await page.getByRole('button', { name: 'Apply crop' }).click();
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 40, height: 45 }));
  const cropped = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(cropped).toEqual([expect.objectContaining({ id: 'partial', x: 0, y: 5, width: 35, height: 30 })]);
  await page.keyboard.press('Meta+z');
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 100, height: 50 }));
  const undone = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(undone).toEqual([
    expect.objectContaining({ id: 'partial', x: 10, y: 5, width: 45, height: 30 }),
    expect.objectContaining({ id: 'outside', x: 70, y: 5, width: 20, height: 20 }),
  ]);
  await page.keyboard.press('Meta+Shift+z');
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 40, height: 45 }));
  const redone = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(redone).toEqual([expect.objectContaining({ id: 'partial', x: 0, y: 5, width: 35, height: 30 })]);
  browserErrors.assertClean();
});

test('tonal and effect brushes dispatch from real shortcuts, change pixels, and undo exactly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const pixels = tonalBrushPsdPixels(96, 48);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Tonal brush bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('tonal-brush-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('tonal-brush-bands');
  // Import publishes the document before the Hub closes and releases tool shortcuts.
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');

  await page.keyboard.press('m');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('marquee');
  const selectionStart = await documentPointOnScreen(page, 8, 6);
  const selectionEnd = await documentPointOnScreen(page, 88, 42);
  await page.mouse.move(selectionStart.x, selectionStart.y);
  await page.mouse.down();
  await page.mouse.move(selectionEnd.x, selectionEnd.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);

  const tools = [
    { rateLabel: 'Dodge and burn exposure', shortcut: 'o', tool: 'dodgeBurn' },
    { rateLabel: 'Sponge rate', shortcut: 'Shift+o', tool: 'sponge' },
    { rateLabel: 'Blur and sharpen rate', shortcut: 'Shift+u', tool: 'blurSharpen' },
    { rateLabel: 'Smudge rate', shortcut: 'u', tool: 'smudge' },
  ] as const;
  const start = await documentPointOnScreen(page, 20, 24);
  const end = await documentPointOnScreen(page, 76, 24);

  for (const { rateLabel, shortcut, tool } of tools) {
    await page.mouse.move(2, 2);
    await settleRender(page);
    const before = await canvasArtifact(page, testInfo, tool + '-before');
    const undoBefore = (await getStatus(page)).history.undoCount;
    await page.keyboard.press(shortcut);
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe(tool);
    // A 61 px brush covers the 36 px selection band from the stroke's centre line,
    // and its 10% dab pitch (6.1 px) lands many dabs along the 56 px drag. The
    // slider's End is not a size: at the 1000 px maximum the pitch is 100 px, so
    // Smudge lays only its first dab, which picks up the canvas beneath it and
    // changes nothing (GIMP_ALGORITHMS.md, Smudge paint).
    const size = page.getByRole('slider', { exact: true, name: 'Brush size' });
    await size.focus();
    await page.keyboard.press('Home');
    for (let step = 0; step < 6; step += 1) await page.keyboard.press('PageUp');
    await expect(size).toHaveAttribute('aria-valuenow', '61');
    const rate = page.getByRole('slider', { exact: true, name: rateLabel });
    await rate.focus();
    await page.keyboard.press('End');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
    await page.mouse.move(2, 2);
    await settleRender(page);
    const after = await canvasArtifact(page, testInfo, tool + '-after');
    expect(after.hash, tool + ' should change rendered pixels').not.toBe(before.hash);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
    await settleRender(page);
    const undone = await canvasArtifact(page, testInfo, tool + '-undone');
    expectCanvasArtifactsEqual(undone, before);
  }

  browserErrors.assertClean();
});

test('overlapping smudge and pencil strokes undo and redo bit-exact through tile history', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // 768x768 keeps a four-tile (256px) footprint under the half-drawable tile-history
  // budget while tonalBrushPsdPixels exercises zero-alpha, semi-transparent, and opaque texels.
  const pixels = tonalBrushPsdPixels(768, 768);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Smudge pencil overlap' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('smudge-pencil-overlap.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('smudge-pencil-overlap');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect.poll(async () => {
    const box = await page.locator('#canvas-workspace').boundingBox();
    return Boolean(box && box.width > 200 && box.height > 200);
  }).toBe(true);
  await settleRender(page);

  const captureHalfFloatDigest = () => page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = useEditorStore.getState();
    const doc = state.document;
    const layerId = doc?.activeLayerId;
    const tile = doc && layerId
      ? state.resourceBridge?.captureDrawableTiles?.(
          layerId,
          'layer',
          layerId,
          [{ x: 0, y: 0, width: doc.width, height: doc.height }],
          { preferHalfFloat: true },
        )[0]
      : undefined;
    if (!tile) throw new Error('Active layer tile snapshot is unavailable.');
    const bytes = new Uint8Array(tile.data.buffer, tile.data.byteOffset, tile.data.byteLength);
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i += 1) {
      h1 = Math.imul(h1 ^ bytes[i]!, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ ((bytes[i]! + (i & 0xff)) & 0xff), 0x85ebca6b) >>> 0;
    }
    return `${tile.storage}:${bytes.byteLength}:${h1.toString(16).padStart(8, '0')}:${h2.toString(16).padStart(8, '0')}`;
  });

  await page.mouse.move(2, 2);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'smudge-pencil-before');
  const digestBefore = await captureHalfFloatDigest();
  const undoBefore = (await getStatus(page)).history.undoCount;

  await page.keyboard.press('u');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('smudge');
  const smudgeStart = await documentPointOnScreen(page, 18, 240);
  const smudgeEnd = await documentPointOnScreen(page, 286, 276);
  await page.mouse.move(smudgeStart.x, smudgeStart.y);
  await page.mouse.down();
  await page.mouse.move(smudgeEnd.x, smudgeEnd.y, { steps: 14 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const afterSmudge = await canvasArtifact(page, testInfo, 'smudge-pencil-after-smudge');
  const digestAfterSmudge = await captureHalfFloatDigest();
  expect(digestAfterSmudge).not.toBe(digestBefore);
  expect(afterSmudge.hash).not.toBe(before.hash);

  await page.keyboard.press('n');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('pencil');
  const pencilStart = await documentPointOnScreen(page, 14, 276);
  const pencilEnd = await documentPointOnScreen(page, 284, 236);
  await page.mouse.move(pencilStart.x, pencilStart.y);
  await page.mouse.down();
  await page.mouse.move(pencilEnd.x, pencilEnd.y, { steps: 14 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const afterPencil = await canvasArtifact(page, testInfo, 'smudge-pencil-after-pencil');
  const digestAfterPencil = await captureHalfFloatDigest();
  expect(digestAfterPencil).not.toBe(digestAfterSmudge);
  expect(afterPencil.hash).not.toBe(afterSmudge.hash);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({
    redoCount: 1,
    undoCount: undoBefore + 1,
  });
  await settleRender(page);
  expect(await captureHalfFloatDigest()).toBe(digestAfterSmudge);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'smudge-pencil-undo-1'), afterSmudge);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({
    redoCount: 2,
    undoCount: undoBefore,
  });
  await expect(page.getByText(/Raster history restore refused/)).toHaveCount(0);
  await settleRender(page);
  expect(await captureHalfFloatDigest()).toBe(digestBefore);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'smudge-pencil-undo-2'), before);

  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({
    redoCount: 1,
    undoCount: undoBefore + 1,
  });
  await settleRender(page);
  expect(await captureHalfFloatDigest()).toBe(digestAfterSmudge);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'smudge-pencil-redo-1'), afterSmudge);

  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({
    redoCount: 0,
    undoCount: undoBefore + 2,
  });
  await settleRender(page);
  expect(await captureHalfFloatDigest()).toBe(digestAfterPencil);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'smudge-pencil-redo-2'), afterPencil);

  browserErrors.assertClean();
});

test('transform corner and edge drags warp a layer non-destructively and undo exactly', async ({ page }, testInfo) => {
  // Regression spec for an IMP47-found data-loss defect (real-input only —
  // unit suites cannot see it): a quad drag published per-frame previews
  // through the store, then committed with the stale DRAG-START document as
  // `pushCompletedCommand`'s expected predecessor, so the fence silently
  // dropped the command — the warp stuck with NO history entry and Undo
  // could not revert it. Fixed by exact preview-object lineage in
  // `useCanvasInteraction.ts` (the drag-start document is republished as the
  // live predecessor immediately before the commit); the store-level fence
  // semantics are pinned in editorStore.previewCommitPredecessor.test.ts.
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // A controlled fixture: one 96x48 layer at the origin, so its four transform
  // handles sit at exactly (0,0), (96,0), (96,48), and (0,48) in document space.
  const pixels = tonalBrushPsdPixels(96, 48);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Perspective bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('perspective-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('perspective-bands');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');

  // The tiny fixture opens beyond 1300% zoom, which shrinks the corner hit
  // radius (9 screen px ÷ zoom) below a document pixel. Wait for the real
  // workspace measurement before Actual Size: invoking it against the initial
  // 52×38 placeholder would center the fixture at a negative pan and make the
  // top-left handle miss the canvas entirely.
  await expect.poll(async () => {
    const box = await page.locator('#canvas-workspace').boundingBox();
    return Boolean(box && box.width > 96 && box.height > 48);
  }).toBe(true);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.actual-size' });
  });
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(1);

  // Free Transform moved to the command chord (Cmd/Ctrl+T) when the Text tool
  // took the bare `t` shortcut; the keymap accepts either primary modifier.
  await page.keyboard.press('Control+t');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');

  // The perspective status row renders in the Properties panel, which the
  // Essentials focus dock only shows while its Inspector tab is selected —
  // and inside its collapsed "Position & transform" disclosure.
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();
  const positionSection = page.getByRole('button', { name: /^Position & transform/ });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();
  const perspectiveRow = page.getByText(transformGeometryCopy.perspectiveActive);
  await expect(perspectiveRow).toHaveCount(0);

  await page.mouse.move(2, 2);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'perspective-before');
  const undoBefore = (await getStatus(page)).history.undoCount;

  // Ctrl/Cmd-drag explicitly moves the top-left corner independently.
  const topLeft = await documentCornerOnScreen(page, 0, 0);
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(workspaceBox && topLeft.x >= workspaceBox.x && topLeft.y >= workspaceBox.y).toBeTruthy();
  const warpTarget = await documentCornerOnScreen(page, 26, 10);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.move(topLeft.x, topLeft.y);
  await page.mouse.down();
  await page.mouse.move(warpTarget.x, warpTarget.y, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);

  await page.mouse.move(2, 2);
  await settleRender(page);
  const warped = await canvasArtifact(page, testInfo, 'perspective-after');
  expect(warped.hash, 'a corner drag should change rendered pixels').not.toBe(before.hash);
  await expect(perspectiveRow).toHaveCount(1);

  // The top edge midpoint stretches along its normal.
  const edgeStart = await documentCornerOnScreen(page, 61, 5);
  const edgeEnd = await documentCornerOnScreen(page, 61, 20);
  await page.mouse.move(edgeStart.x, edgeStart.y);
  await page.mouse.down();
  await page.mouse.move(edgeEnd.x, edgeEnd.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const stretched = await canvasArtifact(page, testInfo, 'perspective-stretched');
  expect(stretched.hash, 'an edge drag should change rendered pixels again').not.toBe(warped.hash);

  // Both edits are non-destructive: two Undos restore the original frame exactly.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'perspective-undone-once'), warped);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'perspective-undone'), before);
  await expect(perspectiveRow).toHaveCount(0);

  browserErrors.assertClean();
});

test('a masked Screen warp preserves the isolated backdrop across Reset and Undo', async ({ page }, testInfo) => {
  // Regression for a GPU sampler-state leak found while closing the quad
  // history defect. Texture.setFilter binds unit 0; changing a linked mask
  // between NEAREST and LINEAR after the backdrop was bound made the Screen
  // shader sample the opaque mask as uBase, turning this isolated group black.
  // Five masked-Screen captures through SwiftShader: CI run 35181774551 cut this
  // journey at 132 s on the two-core runner.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await settleRender(page);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.fit-on-screen' });
  });
  await settleRender(page);

  const positionSection = page.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();

  const name = 'Screen light blooms';
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row', { name, exact: true }).click();
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');
  await page.mouse.move(2, 2);
  await settleRender(page);

  expect((await getStatus(page)).activeLayer).toMatchObject({
    blendMode: 'screen',
    effectCount: 1,
    hasMask: true,
    name,
  });
  const before = await canvasArtifact(page, testInfo, name + '-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const from = await documentCornerOnScreen(page, 0, 0);
  const to = await documentCornerOnScreen(page, 150, 90);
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
  await expect(page.getByText(transformGeometryCopy.perspectiveActive)).toHaveCount(1);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-warped'), before);

  await page.getByRole('button', { name: 'Reset layer transform' }).first().click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-reset'), before);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);
  await expect(page.getByText(transformGeometryCopy.perspectiveActive)).toHaveCount(1);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-reset-undone'), before);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  await expect(page.getByText(transformGeometryCopy.perspectiveActive)).toHaveCount(0);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-warp-undone'), before);

  browserErrors.assertClean();
});

test('sample, comparison, mode toggle, and project roundtrip preserve the rendered document', async ({ page }, testInfo) => {
  // Two document opens and five captures: CI run 35181774551 reached the
  // reopen at ~110 s on the two-core runner and was cut at 133 s.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const blank = await canvasArtifact(page, testInfo, 'empty-editor');
  await openLayeredSample(page);

  const status = await getStatus(page);
  expect(status.document).toMatchObject({ name: 'Layered sample project', width: 1600, height: 1000 });
  expect(status.structure).toMatchObject({ layerCount: 7, maskCount: 1 });
  expect(status.structure.effectCount).toBeGreaterThan(0);

  const setCanonicalViewport = () => page.evaluate(async (viewport) => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    useEditorStore.getState().setViewport(viewport);
  }, status.viewport);
  // Essentials and Pro reserve different space for their controls. Hold the
  // framing fixed so the comparison measures the rendered document.
  await setCanonicalViewport();
  await settleRender(page);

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

  const rail = page.locator('aside[aria-label="Editor tools"]');
  const railWidth = () => rail.evaluate((element) => element.getBoundingClientRect().width);
  const canvasWidth = async () => (await mainCanvas(page).boundingBox())?.width ?? 0;
  const essentialsRail = await railWidth();
  const essentialsCanvas = await canvasWidth();
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  // Pro's second tool column narrows the canvas. Match the capture's box as well as its framing.
  await expect(rail).toHaveAttribute('data-tool-columns', '2');
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width + Math.round((await railWidth()) - essentialsRail), height: viewport.height });
  await expect.poll(canvasWidth).toBe(essentialsCanvas);
  await settleRender(page);
  const proMode = await canvasArtifact(page, testInfo, 'sample-pro-mode');
  expectCanvasArtifactsEqual(proMode, canonical);

  await page.keyboard.press('Control+a');
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: PROJECT_LINKED_COPY.saveProjectFile, exact: true }).click();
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
  // The reopen is a second document-open phase: five raster decodes and the
  // first composite, under the same ceiling class as `openLayeredSample`.
  await expect(page.getByText('Opened ' + basename(projectPath), { exact: true }))
    .toBeVisible({ timeout: GPU_PHASE_TIMEOUT_MS });
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await setCanonicalViewport();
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

test('lens correction resamples the layer from real menu and slider input, and resets exactly', async ({ page }, testInfo) => {
  // Four captures and a resampling shader's first compile through SwiftShader:
  // CI run 35181774551 cut this journey at the Main slider, 132 s in.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  await layers.getByRole('row', { name: 'Hero glass card', exact: true }).click();
  await settleRender(page);

  const effectCountBefore = (await getStatus(page)).structure.effectCount;
  const before = await canvasArtifact(page, testInfo, 'lens-correction-before');

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  // Filter groups the op registry one submenu per category; Lens Correction
  // lives under Distort. The leaf is scoped through the submenu's own menu so a
  // same-named row elsewhere in the tree cannot satisfy the click.
  await page.getByRole('menuitem', { name: 'Distort', exact: true }).click();
  await page.getByRole('menu', { name: 'Distort' }).getByRole('menuitem', { name: 'Lens Correction', exact: true }).click();
  await expect
    .poll(async () => (await getStatus(page)).structure.effectCount)
    .toBe(effectCountBefore + 1);
  await settleRender(page);

  // Every parameter defaults to zero, and the shader short-circuits that case to a
  // straight copy rather than a same-grid resample — so simply adding the op must not
  // move a single pixel.
  expectCanvasArtifactsEqual(
    await canvasArtifact(page, testInfo, 'lens-correction-identity'),
    before,
  );

  // The Essentials focus dock keeps one panel visible at a time, and the
  // effect's controls live in the Inspector tab — the canvas menu added the
  // effect, but its sliders are not on screen until that tab is selected.
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();

  // Crank Main to its maximum. A subtle setting viewed below 100% zoom minifies into
  // plausible-looking noise; an extreme is the only reading a screenshot can trust.
  const main = page.getByRole('slider', { name: 'Main', exact: true });
  await main.focus();
  await main.press('End');
  await expect(main).toHaveAttribute('aria-valuenow', '100');
  await settleRender(page);

  const distorted = await canvasArtifact(page, testInfo, 'lens-correction-extreme');
  expect({ width: distorted.width, height: distorted.height })
    .toEqual({ width: before.width, height: before.height });

  let changedPixels = 0;
  for (let offset = 0; offset < distorted.pixels.length; offset += 4) {
    const moved = Math.max(
      Math.abs((distorted.pixels[offset] ?? 0) - (before.pixels[offset] ?? 0)),
      Math.abs((distorted.pixels[offset + 1] ?? 0) - (before.pixels[offset + 1] ?? 0)),
      Math.abs((distorted.pixels[offset + 2] ?? 0) - (before.pixels[offset + 2] ?? 0)),
      Math.abs((distorted.pixels[offset + 3] ?? 0) - (before.pixels[offset + 3] ?? 0)),
    );

    if (moved > 8) {
      changedPixels += 1;
    }
  }

  const totalPixels = distorted.pixels.length / 4;
  expect(changedPixels / totalPixels, 'lens correction must visibly move pixels at main = 100')
    .toBeGreaterThan(0.02);

  await page.locator('[data-effect-management="true"] > summary').click();
  await page.getByRole('button', { name: 'Reset Lens Correction to defaults' }).click();
  await expect(main).toHaveAttribute('aria-valuenow', '0');
  await settleRender(page);

  expectCanvasArtifactsEqual(
    await canvasArtifact(page, testInfo, 'lens-correction-reset'),
    before,
  );

  browserErrors.assertClean();
});
