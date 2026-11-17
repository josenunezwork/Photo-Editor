import { expect, test, type Page } from '@playwright/test';

import { layerMaskActionMeta } from '@/lib/layer/layerMeta';
import { LAYER_UNGROUP_COPY as UNGROUP } from '@/ui/dialogs/layerUngroupCopy';
import { SAVE_PROJECT_AS_DIALOG_COPY as SAVE_AS } from '@/ui/dialogs/SaveProjectAsDialog.copy';
import { SAVED_SELECTION_DIALOG_COPY } from '@/ui/dialogs/savedSelectionDialogCopy';
import { collectBrowserErrors, expectStableAcrossFrames, getStatus, openFreshEditor, settleRender } from './helpers';

const WIDTH = 64, HEIGHT = 48;
interface MaskObserver {
  copies: Array<{ source: string; backup: string }>;
  disposed: string[];
  restored: Array<{ backup: string; target: string }>;
  retired: string[];
}

async function preparePixels(page: Page): Promise<string> {
  await openFreshEditor(page);
  const id = await page.evaluate(async ({ width, height }) => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready.');
    await api.createBlankDocument({ width, height });
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const store = useEditorStore.getState();
    store.setHubOpen(false);
    const state = useEditorStore.getState(), layer = state.document?.layers[0];
    if (!layer || !state.resourceBridge) throw new Error('Native raster fixture did not allocate.');
    return layer.id;
  }, { width: WIDTH, height: HEIGHT });
  await expect.poll(() => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const box = document.querySelector('#canvas-workspace')?.getBoundingClientRect();
    const state = useEditorStore.getState();
    return Boolean(box && box.width > innerWidth / 2 && box.height > innerHeight / 2
      && Math.abs(box.width - state.canvasSize.width) < 1 && Math.abs(box.height - state.canvasSize.height) < 1);
  })).toBe(true);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setViewport({ zoom: 4, panX: 64, panY: 64 });
  });
  await settleRender(page);
  await expectStableAcrossFrames(page, async () => ({
    box: await page.locator('#canvas-workspace').boundingBox(), viewport: (await getStatus(page)).viewport,
  }), { frames: 8, message: 'Native history fixture geometry changed before input.' });
  await page.evaluate(async ({ layerId, width, height }) => {
    const { useEditorStore, initializeBlankDocumentResources } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), layer = state.document?.layers.find((candidate) => candidate.id === layerId);
    if (!state.document || !layer || !state.resourceBridge) throw new Error('Settled native raster fixture is absent.');
    initializeBlankDocumentResources(state.document, state.resourceBridge);
    state.resourceBridge.applyImage(layer.id, 'layer', width, height, Uint8Array.from(
      { length: width * height * 4 }, (_, index) => {
        const pixel = Math.floor(index / 4), x = pixel % width, y = Math.floor(pixel / width);
        return index % 4 === 3 ? 255 : index % 4 === 0 ? 80 + x * 2 : index % 4 === 1 ? 40 + y * 3 : 180;
      }), 1);
  }, { layerId: id, width: WIDTH, height: HEIGHT });
  const source = await sourcePixels(page, id), rendered = await composite(page);
  for (const pixels of [source, rendered]) {
    expect(pixels).toMatchObject({ width: WIDTH, height: HEIGHT });
    expect(pixels.data).toHaveLength(WIDTH * HEIGHT * 4);
    expect(pixels.data.filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
    expect(new Set(pixels.data.filter((_, index) => index % 4 === 0)).size).toBeGreaterThan(32);
  }
  return id;
}

async function composite(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const pixels = useEditorStore.getState().resourceBridge?.captureCompositeSample(64);
    if (!pixels) throw new Error('Native compositor readback is unavailable.');
    return { width: pixels.width, height: pixels.height, data: Array.from(pixels.data) };
  });
}
async function maskState(page: Page, id: string) {
  return page.evaluate(async (layerId) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), layer = state.document?.layers.find((candidate) => candidate.id === layerId);
    if (!layer) throw new Error('Restored group is absent.');
    const mask = state.resourceBridge?.readMaskPixels?.(layer);
    if (!mask) throw new Error('Restored group mask is absent.');
    return { target: state.activeEditTarget, active: state.activeLayerId, selected: state.selectedLayerIds,
      width: mask.width, height: mask.height, data: Array.from(mask.data) };
  }, id);
}
async function maskObserver(page: Page): Promise<MaskObserver> {
  return page.evaluate(() => {
    const value = (window as unknown as { __ux254MaskObserver?: MaskObserver }).__ux254MaskObserver;
    if (!value) throw new Error('Native mask observer is absent.');
    return value;
  });
}

// The observer forwards every call to the real bridge; it never substitutes a resource or publication.
for (const route of ['context', 'menu'] as const) {
test(`masked Ungroup ${route} review restores exact native mask, compositor pixels and admitted edit target through Undo/Redo`, async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const rasterId = await preparePixels(page);
  const groupId = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().groupActiveLayer(false);
    const state = useEditorStore.getState(), group = state.document?.layers.find((layer) => layer.id === state.activeLayerId);
    if (!group || group.type !== 'group') throw new Error('Native Group did not publish.');
    state.addLayerMask('white');
    const live = useEditorStore.getState(), bridge = live.resourceBridge;
    if (!bridge) throw new Error('Native mask bridge is absent.');
    bridge.uploadMask(group.id, 64, 48, Float32Array.from({ length: 64 * 48 }, (_, index) => {
      const x = index % 64, y = Math.floor(index / 64);
      return x < 21 ? 0 : y < 17 ? 0.25 : 1;
    }));
    live.setActiveEditTarget({ kind: 'layer', layerId: group.id });
    live.clearHistory();
    const observer: MaskObserver = { copies: [], disposed: [], restored: [], retired: [] };
    const copy = bridge.copyMask, dispose = bridge.disposeLayer, replace = bridge.replaceMask, retire = bridge.disposeBackup;
    bridge.copyMask = (source, backup) => { observer.copies.push({ source, backup }); return copy(source, backup); };
    bridge.disposeLayer = (id) => { observer.disposed.push(id); return dispose(id); };
    bridge.replaceMask = (backup, target) => { observer.restored.push({ backup, target }); return replace(backup, target); };
    bridge.disposeBackup = (id) => { observer.retired.push(id); return retire(id); };
    (window as unknown as { __ux254MaskObserver: MaskObserver }).__ux254MaskObserver = observer;
    return group.id;
  });
  await settleRender(page);
  const row = page.locator(`[data-layer-id="${groupId}"]`);
  const groupMeta = await page.evaluate(async (id) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const group = useEditorStore.getState().document?.layers.find((layer) => layer.id === id);
    if (!group) throw new Error('Native group fixture is absent.');
    return { name: group.name, maskEnabled: group.maskEnabled };
  }, groupId);
  await row.getByRole('button', { name: layerMaskActionMeta(groupMeta, false).ariaLabel, exact: true }).click();
  const before = await composite(page), beforeMask = await maskState(page, groupId);
  expect(before).toMatchObject({ width: WIDTH, height: HEIGHT });
  expect(new Set(beforeMask.data).size).toBeGreaterThan(1);
  expect(beforeMask).toMatchObject({ target: { kind: 'mask', layerId: groupId }, selected: [groupId], active: groupId });
  const maskedAlpha = before.data.filter((_, index) => index % 4 === 3);
  expect(maskedAlpha).toContain(0);
  expect(maskedAlpha).toContain(255);
  expect(new Set(maskedAlpha).size).toBeGreaterThanOrEqual(3);
  if (route === 'context') {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
    await page.getByRole('menuitem', { name: 'Ungroup', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Layer', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
    // A menu item's accessible name ends with its shortcut (`Ungroup Layer Shift+Cmd+G`
    // on macOS) once one is bound, so match the label and allow that suffix.
    await page.getByRole('menuitem', { name: /^Ungroup Layer(?: |$)/ }).click();
  }
  const dialog = page.getByRole('dialog', { name: UNGROUP.title });
  await expect(dialog).toBeVisible();
  const admittedMask = await maskState(page, groupId);
  expect(admittedMask).toEqual({ ...beforeMask, target: { kind: route === 'context' ? 'layer' : 'mask', layerId: groupId } });
  await expect(dialog.getByRole('button', { name: UNGROUP.cancel, exact: true })).toBeFocused();
  await expect(dialog).toContainText(UNGROUP.mask + ' — ' + UNGROUP.enabled);
  await dialog.getByRole('button', { name: UNGROUP.confirm, exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText(UNGROUP.applied);
  await dialog.getByRole('button', { name: route === 'context' ? UNGROUP.done : UNGROUP.menuDone, exact: true }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(route === 'context' ? page.locator(`[data-layer-id="${rasterId}"]`)
    : page.getByRole('button', { name: 'Layer', exact: true })).toBeFocused();
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
  const ungrouped = await composite(page);
  expect(ungrouped.data).not.toEqual(before.data);
  expect(ungrouped.data.filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
  const observation = await maskObserver(page), backup = observation.copies[0]?.backup;
  expect(observation.copies).toEqual([{ source: groupId, backup: expect.any(String) }]);
  expect(observation.disposed.filter((id) => id === groupId)).toHaveLength(1);
  expect(observation.retired).not.toContain(backup);
  expect(await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().history.undoStack.at(-1)?.memoryBytes;
  })).toBeGreaterThanOrEqual(WIDTH * HEIGHT * 8);

  for (let replay = 0; replay < 2; replay += 1) {
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 0, redoCount: 1 });
    expect(await maskState(page, groupId)).toEqual(admittedMask);
    expect(await composite(page)).toEqual(before);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
    expect(await composite(page)).toEqual(ungrouped);
    await expect(page.locator(`[data-layer-id="${groupId}"]`)).toHaveCount(0);
  }
  const replayed = await maskObserver(page);
  expect(replayed.copies).toEqual(observation.copies);
  expect(replayed.restored).toEqual([{ backup, target: groupId }, { backup, target: groupId }]);
  expect(replayed.disposed.filter((id) => id === groupId)).toHaveLength(3);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Clear History', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Clear History', exact: true }).getByRole('button', { name: 'Clear History', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 0, redoCount: 0 });
  expect((await maskObserver(page)).retired.filter((id) => id === backup)).toHaveLength(1);
  expect(await composite(page)).toEqual(ungrouped);
  errors.assertClean();
});
}

async function storedSelections(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().savedSelectionsForDocument().map((record) => ({ ...record, data: Array.from(record.data) }));
  });
}
async function sourcePixels(page: Page, id: string) {
  return page.evaluate(async (layerId) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), layer = state.document?.layers.find((candidate) => candidate.id === layerId);
    const pixels = layer ? state.resourceBridge?.readLayerPixels?.(layer) : null;
    if (!pixels) throw new Error('Native paint resource is absent.');
    return { width: pixels.width, height: pixels.height, data: Array.from(pixels.data) };
  }, id);
}

test('saved-selection metadata replays after native focus and paint Undo, then survives a downloaded archive reopen', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const rasterId = await preparePixels(page);
  const otherId = await page.evaluate(async (sourceId) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { createSelectionFromMask } = await import('/src/model/Selection.ts');
    const state = useEditorStore.getState();
    state.addLayer({ name: 'Other' });
    const other = useEditorStore.getState().activeLayerId;
    if (!other) throw new Error('Native second layer did not allocate.');
    state.setActiveLayer(sourceId);
    state.applySelection(createSelectionFromMask(64, 48, Float32Array.from({ length: 64 * 48 }, (_, index) => {
      const x = index % 64, y = Math.floor(index / 64);
      return x >= 2 && x < 26 && y >= 4 && y < 32 ? 1 : 0;
    })), 'replace', 'Fixture selection');
    state.clearHistory();
    state.setForegroundColor('#ffffff');
    state.updateToolOptions({ brushSize: 64, brushHardness: 100, brushOpacity: 100, brushFlow: 100, brushSpacing: 10, brushSmoothing: 0 });
    return other;
  }, rasterId);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save Selection…', exact: true }).click();
  const save = page.getByRole('dialog', { name: SAVED_SELECTION_DIALOG_COPY.titles.save });
  await save.getByRole('textbox', { name: 'Name', exact: true }).fill('Sky');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(save).toBeHidden();
  const saved = await storedSelections(page);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ name: 'Sky', width: WIDTH, height: HEIGHT, bounds: { x: 2, y: 4, w: 24, h: 28 } });
  await page.locator(`[data-layer-id="${otherId}"]`).click();
  await page.keyboard.press('Control+z');
  await expect.poll(() => storedSelections(page)).toEqual([]);
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 0, redoCount: 1 });
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => storedSelections(page)).toEqual(saved);
  await page.locator(`[data-layer-id="${otherId}"]`).click();
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setActiveTool('brush');
  });
  await settleRender(page);
  const originalPixels = await sourcePixels(page, otherId), originalComposite = await composite(page);
  const workspace = page.locator('#canvas-workspace');
  await workspace.hover();
  const box = await workspace.boundingBox(), viewport = (await getStatus(page)).viewport;
  if (!box) throw new Error('Native paint workspace is absent.');
  const y = box.y + viewport.panY + 12.5 * viewport.zoom;
  await page.mouse.move(box.x + viewport.panX + 8.5 * viewport.zoom, y);
  await page.mouse.down();
  await page.mouse.move(box.x + viewport.panX + 18.5 * viewport.zoom, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 2, redoCount: 0 });
  const paintedPixels = await sourcePixels(page, otherId), paintedComposite = await composite(page);
  expect(paintedPixels).not.toEqual(originalPixels);
  expect([...new Set(paintedPixels.data.filter((_, index) => index % 4 === 3))].sort((a, b) => a - b)).toEqual([0, 255]);
  expect(paintedComposite).not.toEqual(originalComposite);
  await page.locator(`[data-layer-id="${rasterId}"]`).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 1, redoCount: 1 });
  expect(await sourcePixels(page, otherId)).toEqual(originalPixels);
  expect(await storedSelections(page)).toEqual(saved);
  await page.keyboard.press('Control+z');
  await expect.poll(() => storedSelections(page)).toEqual([]);
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 0, redoCount: 2 });
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => storedSelections(page)).toEqual(saved);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 2, redoCount: 0 });
  expect(await sourcePixels(page, otherId)).toEqual(paintedPixels);
  expect(await composite(page)).toEqual(paintedComposite);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save Project As…', exact: true }).click();
  const archiveDialog = page.getByRole('dialog', { name: SAVE_AS.title });
  await expect(archiveDialog).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await archiveDialog.getByRole('button', { name: SAVE_AS.saveAction, exact: true }).click();
  const [download] = await Promise.all([downloadPromise,
    expect(archiveDialog.getByRole('button', { name: SAVE_AS.doneAction, exact: true })).toBeVisible()]);
  const archivePath = testInfo.outputPath('ux254-native-history.gimpshop');
  await download.saveAs(archivePath);
  expect(await download.failure()).toBeNull();
  await archiveDialog.getByRole('button', { name: SAVE_AS.doneAction, exact: true }).click();
  await expect(archiveDialog).toBeHidden();
  const epochBeforeReopen = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().documentReplacementEpoch;
  });
  await page.locator('input[type="file"][accept*=".gimpshop"]').setInputFiles(archivePath);
  await expect.poll(() => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().documentReplacementEpoch;
  })).toBeGreaterThan(epochBeforeReopen);
  await expect.poll(() => storedSelections(page)).toEqual(saved);
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ undoCount: 0, redoCount: 0 });
  const reopenedOtherId = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const layers = useEditorStore.getState().document?.layers.filter((layer) => layer.name === 'Other');
    if (layers?.length !== 1 || layers[0].type !== 'raster') throw new Error('Reopened paint layer is not unique.');
    return layers[0].id;
  });
  expect(reopenedOtherId).not.toBe(otherId);
  expect(await sourcePixels(page, reopenedOtherId)).toEqual(paintedPixels);
  expect(await composite(page)).toEqual(paintedComposite);
  errors.assertClean();
});
