import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { CLOSE_DOCUMENT_DIALOG_COPY } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { EXPORT_COMPLETION_COPY } from '@/ui/dialogs/exportCompletionCopy';
import { readFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { getOpDefinition } from '@/engine/ops/registry';
import { DOCUMENT_CLOSE_REVIEW_COPY as CLOSE } from '@/ui/canvas/document-close-review-lazy/documentCloseReviewCopy';
import { EXPORT_DELIVERY_RECEIPT_COPY as RECEIPT } from '@/ui/dialogs/export-delivery-review-lazy/exportDeliveryReceiptCopy';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY as DELIVERY } from '@/ui/dialogs/exportDeliveryReceiptOwnerCopy';
import { exportPrimaryActionLabel, EXPORT_WORKSPACE_COPY as EXPORT } from '@/ui/dialogs/exportWorkspaceCopy';
import { DOCUMENT_NAVIGATOR_COPY as FINDER } from '@/ui/layout/documentNavigatorCopy';
import { REUSE_REVIEW_COPY as REUSE } from '@/ui/panels/effect-settings-reuse-lazy/effectSettingsReuseCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as MERGE } from '@/ui/panels/layer-photographic-merge-lazy/layerPhotographicMergeReviewCopy';
import { LAYER_FIND_TOOLS_COPY } from '@/ui/panels/layerFindTools';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as MERGE_WORKFLOW } from '@/ui/panels/layerPhotographicMergeWorkflowCopy';
import { EFFECT_SETTINGS_REUSE_COPY as SETTINGS } from '@/ui/panels/properties/effectSettingsReuseCopy';
import { EFFECT_WORKSPACE_COPY } from '@/ui/panels/properties/effectWorkspaceCopy';

import { openCompactLayerPanelDocument } from './compact-editor-fixtures';
import { collectBrowserErrors, expectProjectHub, expectStableAcrossFrames, getStatus, openFreshEditor, settleRender } from './helpers';

async function blankEditor(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async (title) => {
    if (!window.gimpshopAutomation) throw new Error('Native automation bridge unavailable.');
    await window.gimpshopAutomation.createBlankDocument({ width: 64, height: 48, name: title });
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setHubOpen(false);
  }, name);
  await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
  await settleRender(page);
}

async function openCloseReview(page: Page) {
  await page.getByRole('button', { name: FINDER.open, exact: true }).press('Enter');
  const finder = page.getByRole('dialog', { name: FINDER.title, exact: true });
  await expect(finder.getByLabel(FINDER.search, { exact: true })).toBeFocused();
  await finder.getByRole('button', { name: FINDER.reviewTabsToClose, exact: true }).press('Enter');
  const review = page.getByRole('dialog', { name: CLOSE.title, exact: true });
  await expect(review.getByLabel(CLOSE.search, { exact: true })).toBeFocused();
  return review;
}

async function editHistory(page: Page, direction: 'Undo' | 'Redo'): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp('^' + direction + ' '), exact: false }).click();
}

test('chosen tabs survive filtering and close separately through native dirty decisions, ending at Hub', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await blankEditor(page, 'Close choice');
  await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  const review = await openCloseReview(page);
  await review.getByRole('checkbox', { name: CLOSE.choose(1, 'Close choice'), exact: true }).check();
  await review.getByRole('checkbox', { name: CLOSE.choose(2, 'Untitled'), exact: true }).check();
  await review.getByLabel(CLOSE.search, { exact: true }).fill('Close choice');
  await expect(review.getByRole('checkbox')).toHaveCount(1);
  await expect(review.getByRole('heading', { name: CLOSE.chosen + ' · ' + CLOSE.chosenCount(2), exact: true })).toBeVisible();
  await expect(review.getByText(CLOSE.hidden, { exact: true })).toBeVisible();
  await review.getByRole('button', { name: CLOSE.review, exact: true }).press('Enter');
  const close = review.getByRole('button', { name: CLOSE.close, exact: true });
  const firstInspected = review.getByRole('button', { name: CLOSE.inspect(1, 'Close choice'), exact: true });
  await expect(firstInspected).toBeFocused();
  await expect(review.getByRole('button', { name: /^Inspect tab / })).toHaveCount(2);
  await close.press('Enter');
  const native = page.getByRole('alertdialog', { name: CLOSE.nativeCloseTitle, exact: true });
  const cancel = native.getByRole('button', { name: REUSE.cancel, exact: true });
  await expect(cancel).toBeFocused();
  await expect(native.getByRole('button', { name: 'Save and Close', exact: true })).toHaveCount(0);
  await expect(native.getByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy, exact: true })).toBeVisible();
  await cancel.press('Enter');
  await expect(native).toBeHidden();
  await expect(review.getByText(CLOSE.attempt(1, { disposition: 'cancelled', code: 'none' }), { exact: true })).toBeVisible();
  await expect(firstInspected).toBeFocused();
  await expect(close).toBeDisabled();
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);

  await review.getByRole('button', { name: CLOSE.inspect(2, 'Untitled'), exact: true }).press('Enter');
  await close.press('Enter');
  await expect(cancel).toBeFocused();
  await native.getByRole('button', { name: 'Close without saving', exact: true }).press('Enter');
  await expect(native).toBeHidden();
  await expect(review.getByText(CLOSE.attempt(1, { disposition: 'completed', code: 'none' }), { exact: true })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(1);
  await review.getByRole('button', { name: CLOSE.fresh, exact: true }).press('Enter');
  await expect(review.getByRole('checkbox', { name: CLOSE.choose(1, 'Close choice'), exact: true })).toBeChecked();
  await review.getByRole('button', { name: CLOSE.review, exact: true }).press('Enter');
  await close.press('Enter');
  await expect(cancel).toBeFocused();
  await native.getByRole('button', { name: 'Close without saving', exact: true }).press('Enter');
  await expect(native).toBeHidden();
  await expectProjectHub(page);
  await expect(review.getByText(CLOSE.terminal, { exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: CLOSE.dismiss, exact: true })).toBeFocused();
  await expect(review.getByRole('button', { name: CLOSE.close, exact: true })).toHaveCount(0);
  await review.getByRole('button', { name: CLOSE.dismiss, exact: true }).press('Enter');
  await expect(review).toBeHidden();
  errors.assertClean();
});

test('a changed document retires tab-close authority while preserving inspected names and keyboard dismissal', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await blankEditor(page, 'Stale close choice');
  const review = await openCloseReview(page);
  await review.getByRole('checkbox', { name: CLOSE.choose(1, 'Stale close choice'), exact: true }).check();
  await review.getByRole('button', { name: CLOSE.review, exact: true }).press('Enter');
  await expect(review.getByRole('button', { name: CLOSE.inspect(1, 'Stale close choice'), exact: true })).toBeFocused();
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    if (!state.activeLayerId) throw new Error('Stale-close fixture has no layer.');
    state.setLayerName(state.activeLayerId, 'Changed during review');
  });
  await expect(review.getByText(CLOSE.retired, { exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: CLOSE.close, exact: true })).toHaveCount(0);
  await expect(review.getByRole('button', { name: CLOSE.inspect(1, 'Stale close choice'), exact: true })).toBeVisible();
  await review.getByRole('button', { name: CLOSE.dismiss, exact: true }).press('Enter');
  await expect(review).toBeHidden();
  expect((await getStatus(page)).document?.name).toBe('Stale close choice');
  errors.assertClean();
});

async function mergeState(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    if (!state.document || !state.resourceBridge) throw new Error('Native merge resources unavailable.');
    const composite = state.resourceBridge.captureCompositeSample(64);
    if (!composite) throw new Error('Native GPU compositor readback unavailable.');
    return {
      selected: state.selectedLayerIds,
      undo: state.history.undoStack.length,
      redo: state.history.redoStack.length,
      layers: state.document.layers.map((layer) => {
        const pixels = layer.type === 'raster' ? state.resourceBridge?.readLayerPixels?.(layer) : null;
        const mask = layer.hasMask ? state.resourceBridge?.readMaskPixels?.(layer) : null;
        return { model: layer,
          pixels: pixels ? { width: pixels.width, height: pixels.height, data: Array.from(pixels.data) } : null,
          mask: mask ? { width: mask.width, height: mask.height, data: Array.from(mask.data) } : null };
      }),
      composite: Array.from(composite.data),
    };
  });
}

for (const kind of ['exposure-fusion', 'focus-stack'] as const) {
  test(`reviewed ${kind} publishes real raster resources and exactly restores sources and selection through Undo/Redo`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openCompactLayerPanelDocument(page);
    const tree = page.getByRole('treegrid', { name: 'Layers', exact: true });
    await tree.getByRole('row', { name: 'Hero glass card', exact: true }).click();
    await tree.getByRole('row', { name: 'Screen light blooms', exact: true }).click({ modifiers: ['Shift'] });
    await settleRender(page);
    const before = await mergeState(page);
    expect(before.selected).toHaveLength(2);
    await page.getByRole('button', { name: LAYER_FIND_TOOLS_COPY.reveal, exact: true }).click();
    const layerTools = page.locator('details[data-layer-tools="true"]');
    if (await layerTools.getAttribute('open') === null) await layerTools.locator('summary').click();
    const launcher = page.getByRole('button', { name: MERGE_WORKFLOW.launcher, exact: true });
    await launcher.press('Enter');
    const review = page.getByRole('dialog', { name: MERGE.title, exact: true });
    await expect(review.getByRole('heading', { name: MERGE.members(2), exact: true })).toBeVisible();
    const operation = review.getByRole('radio', { name: MERGE.kinds[kind] + ' ' + MERGE.purposes[kind], exact: true });
    await operation.check();
    const create = review.getByRole('button', { name: MERGE.create, exact: true });
    await expect(create).toHaveAttribute('aria-disabled', 'false');
    await create.press('Enter');
    const outputName = kind === 'exposure-fusion' ? 'HDR Merge' : 'Focus Stack';
    await expect(review.getByRole('status')).toHaveText(MERGE_WORKFLOW.confirmed(outputName, 2));
    await expect(create).toHaveAttribute('aria-disabled', 'true');
    const done = review.getByRole('button', { name: MERGE_WORKFLOW.done, exact: true });
    await expect(done).toHaveCount(2);
    await done.last().press('Enter');
    await expect(review).toBeHidden();
    await expect(launcher).toBeFocused();
    await settleRender(page);
    const merged = await mergeState(page);
    const output = merged.layers.find((entry) => entry.model.name === outputName);
    expect(output?.pixels).toMatchObject({ width: 384, height: 240 });
    expect(output?.pixels?.data).toHaveLength(384 * 240 * 4);
    expect(new Set(output?.pixels?.data).size).toBeGreaterThan(16);
    expect(merged.layers.filter((entry) => entry.model.id !== output?.model.id)).toEqual(before.layers);
    expect(merged.selected).toEqual([output?.model.id]);
    expect(merged.undo).toBe(before.undo + 1);
    await editHistory(page, 'Undo');
    await settleRender(page);
    const undone = await mergeState(page);
    expect(undone.layers).toEqual(before.layers);
    expect(undone.selected).toEqual(before.selected);
    expect(undone.composite).toEqual(before.composite);
    expect(undone.undo).toBe(before.undo);
    expect(undone.redo).toBe(1);
    await editHistory(page, 'Redo');
    await settleRender(page);
    const redone = await mergeState(page);
    expect(redone.layers).toEqual(merged.layers);
    expect(redone.selected).toEqual(merged.selected);
    expect(redone.composite).toEqual(merged.composite);
    expect(redone.undo).toBe(merged.undo);
    errors.assertClean();
  });
}

async function settingsFixture(page: Page): Promise<void> {
  await blankEditor(page, 'Settings subset');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    state.setExperienceMode('pro');
    state.addEffectToActiveLayer('brightness-contrast');
    state.addEffectToActiveLayer('brightness-contrast');
    const layer = useEditorStore.getState().document?.layers[0];
    if (!layer || layer.effects.length !== 2) throw new Error('Native installed-effect fixture missing.');
    const [source, destination] = layer.effects;
    state.setEffectParam(layer.id, source.id, 'brightness', 0.4);
    state.setEffectParam(layer.id, source.id, 'contrast', 0.6);
    state.setEffectParam(layer.id, destination.id, 'brightness', -0.1);
    state.setEffectParam(layer.id, destination.id, 'contrast', 0.2);
    state.setEffectOpacity(layer.id, source.id, 0.8);
    state.setEffectOpacity(layer.id, destination.id, 0.5);
    state.selectEffect(destination.id);
    state.clearHistory();
  });
  await page.getByText(EFFECT_WORKSPACE_COPY.actions, { exact: true }).click();
  await expect(page.getByRole('button', { name: SETTINGS.launch, exact: true })).toBeEnabled();
  await settleRender(page);
}

async function settingsState(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    return { effects: state.document?.layers[0].effects, draft: state.effectDraft !== null,
      undo: state.history.undoStack.length, redo: state.history.redoStack.length };
  });
}

test('effect-settings reuse applies only an explicit parameter subset, preserves its source and reverses one native edit', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await settingsFixture(page);
  const before = await settingsState(page);
  const launcher = page.getByRole('button', { name: SETTINGS.launch, exact: true });
  await launcher.press('Enter');
  const review = page.getByRole('dialog', { name: REUSE.title, exact: true });
  await expect(review.getByRole('button', { name: REUSE.cancel, exact: true })).toBeFocused();
  const search = review.getByRole('searchbox', { name: REUSE.search, exact: true });
  await search.fill('No compatible source');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(review).toBeVisible();
  await review.getByRole('radio').check();
  const definition = getOpDefinition('brightness-contrast');
  const brightness = definition.params.find((spec) => spec.name === 'brightness');
  const contrast = definition.params.find((spec) => spec.name === 'contrast');
  if (!brightness || !contrast) throw new Error('Brightness-Contrast registry fields missing.');
  await expect(review.getByRole('checkbox', { name: new RegExp('^' + REUSE.reuse(brightness.label)) })).toBeChecked();
  await review.getByRole('checkbox', { name: new RegExp('^' + REUSE.reuse(contrast.label)) }).uncheck();
  await expect(review.getByText(REUSE.selected(1), { exact: true })).toBeVisible();
  await review.getByRole('button', { name: /^Apply Settings to / }).press('Enter');
  await expect(review.getByRole('status')).toHaveText(SETTINGS.applied);
  await expect(review.getByRole('button', { name: REUSE.close, exact: true })).toBeFocused();
  const applied = await settingsState(page);
  expect(applied).toMatchObject({ undo: 1, redo: 0, draft: false });
  expect(applied.effects?.[0]).toEqual(before.effects?.[0]);
  expect(applied.effects?.[1]).toEqual({ ...before.effects?.[1], params: { ...before.effects?.[1].params, brightness: 0.4 } });
  await review.getByRole('button', { name: REUSE.close, exact: true }).press('Enter');
  await expect(review).toBeHidden();
  await expect(launcher).toBeFocused();
  await editHistory(page, 'Undo');
  await expect.poll(() => settingsState(page)).toEqual({ ...before, redo: 1 });
  await editHistory(page, 'Redo');
  await expect.poll(() => settingsState(page)).toEqual(applied);
  errors.assertClean();
});

test('changing the installed source retires settings reuse before application and leaves destination and History intact', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await settingsFixture(page);
  const before = await settingsState(page);
  await page.getByRole('button', { name: SETTINGS.launch, exact: true }).press('Enter');
  const review = page.getByRole('dialog', { name: REUSE.title, exact: true });
  await review.getByRole('radio').check();
  await review.getByRole('button', { name: /^Apply Settings to / }).focus();
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), layer = state.document?.layers[0];
    if (!layer) throw new Error('Settings source missing.');
    state.setEffectParam(layer.id, layer.effects[0].id, 'brightness', 0.7);
  });
  await expect(review.getByRole('status')).toHaveText(SETTINGS.retired);
  await expect(review.getByRole('button', { name: /^Apply Settings to / })).toBeDisabled();
  await expect(review.getByRole('button', { name: REUSE.close, exact: true })).toBeFocused();
  const retired = await settingsState(page);
  expect(retired.effects?.[1]).toEqual(before.effects?.[1]);
  expect(retired).toMatchObject({ undo: 1, redo: 0, draft: false });
  await review.getByRole('button', { name: REUSE.close, exact: true }).press('Enter');
  await expect(review).toBeHidden();
  expect(await settingsState(page)).toEqual(retired);
  errors.assertClean();
});

test('successful PNG delivery stays open, requires deliberate fresh configuration, and historical details have no export authority', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await blankEditor(page, 'Delivery closeout');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), layer = state.document?.layers[0];
    if (!layer || !state.resourceBridge) throw new Error('Export raster fixture unavailable.');
    const data = Uint8Array.from({ length: 64 * 48 * 4 }, (_, index) => index % 4 === 3 ? 255 : (index * 7) % 251);
    state.resourceBridge.applyImage(layer.id, 'layer', 64, 48, data, 1);
  });
  await settleRender(page);
  let downloadCount = 0;
  page.on('download', () => { downloadCount += 1; });
  const openExport = async () => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  };
  await openExport();
  const dialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title, exact: true });
  const scale = dialog.getByRole('spinbutton', { name: EXPORT.scale, exact: true });
  await expect(scale).toBeFocused();
  // Essentials' simple form with one file names its primary plain Export.
  await expect(dialog).toHaveAttribute('data-export-form', 'simple');
  const exportButton = dialog.getByRole('button', { name: exportPrimaryActionLabel(true, 1, 1), exact: true });
  await expect(exportButton).toBeEnabled();
  const downloadPromise = page.waitForEvent('download');
  await exportButton.press('Enter');
  const download = await downloadPromise;
  const outputPath = testInfo.outputPath('native-delivery.png');
  await download.saveAs(outputPath);
  expect(await download.failure()).toBeNull();
  const png = PNG.sync.read(await readFile(outputPath));
  expect({ width: png.width, height: png.height }).toEqual({ width: 64, height: 48 });
  expect(new Set(png.data).size).toBeGreaterThan(16);
  await expect(dialog.getByRole('button', { name: DELIVERY.done, exact: true })).toBeFocused();
  await expect(dialog.getByRole('button', { name: DELIVERY.configure, exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: EXPORT_COMPLETION_COPY.details, exact: true }).click();
  const configure = dialog.getByRole('button', { name: DELIVERY.configure, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: DELIVERY.done, exact: true })).toBeEnabled();
  await expect(exportButton).toHaveCount(0);
  await scale.press('Enter');
  await expect(dialog.locator('form')).toHaveAttribute('aria-busy', 'false');
  await expectStableAcrossFrames(page, async () => downloadCount, { frames: 4 });
  expect(downloadCount).toBe(1);
  await configure.press('Enter');
  await expect(dialog.getByRole('textbox', { name: 'File name', exact: true })).toBeFocused();
  await expect(exportButton).toBeEnabled();
  await expect(dialog.locator('form')).toHaveAttribute('aria-busy', 'false');
  expect(downloadCount).toBe(1);
  const tooltip = page.getByRole('tooltip', { name: exportPrimaryActionLabel(true, 1, 1), exact: true });
  await exportButton.hover();
  await expect(tooltip).toBeVisible();
  await exportButton.press('Escape');
  await expect(exportButton).toHaveAttribute('data-state', 'closed');
  await expect(tooltip).toBeHidden();
  await expect(dialog).toBeVisible();
  expect(downloadCount).toBe(1);
  await exportButton.press('Escape');
  await expect(dialog).toBeHidden();
  await openExport();
  await expect(scale).toBeFocused();
  await dialog.getByRole('button', { name: DELIVERY.title, exact: true }).click();
  const historyLauncher = dialog.getByRole('button', { name: DELIVERY.review, exact: true });
  await historyLauncher.press('Enter');
  const report = dialog.getByRole('region', { name: RECEIPT.title, exact: true });
  await expect(report).toBeVisible();
  await expect(report.getByText(RECEIPT.plan, { exact: true })).toBeVisible();
  await expect(report.getByText(download.suggestedFilename(), { exact: true }).first()).toBeVisible();
  await expect(report.getByText(RECEIPT.requested, { exact: true })).toBeVisible();
  await expect(report.getByRole('button')).toHaveCount(1);
  const closeReport = report.getByRole('button', { name: RECEIPT.close, exact: true });
  await closeReport.press('Enter');
  await expect(report).toBeHidden();
  await expect(historyLauncher).toBeFocused();
  await expect(dialog.locator('form')).toHaveAttribute('aria-busy', 'false');
  await expectStableAcrossFrames(page, async () => downloadCount, { frames: 4 });
  expect(downloadCount).toBe(1);
  errors.assertClean();
});
