import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { ADJUSTMENT_CONTROL_COPY } from '@/ui/panels/properties/adjustmentControlCopy';
import { ADJUSTMENT_BEFORE_COPY } from '@/ui/canvas/adjustmentBeforeCopy';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { effectWorkspaceEditorLabel } from '@/ui/panels/properties/effectWorkspaceCopy';
import { CURVE_EDIT_COPY, LEVELS_INLINE_COPY } from '@/ui/panels/properties/toneWidgetsCopy';
import type { CurveMap, LevelsMap } from '@/model/AdjustmentNode';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

interface LevelsProbe {
  draft: boolean;
  gamma: number;
  highInput: number;
  history: number;
  lowInput: number;
}

interface ExposureProbe {
  draft: boolean;
  exposure: number;
  history: number;
}

async function installLevelsFixture(page: Page): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const api = (window as Window & {
      gimpshopAutomation?: {
        createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready for the Levels slider fixture.');

    await api.createBlankDocument({ height: 80, name: 'Levels slider browser proof', width: 120 });
    const state = editor.useEditorStore.getState();
    state.addEffectToActiveLayer('levels');
    const node = editor.useEditorStore.getState().document?.layers[0]?.effects[0];
    if (!node) throw new Error('The Levels fixture did not create an adjustment node.');
    editor.useEditorStore.getState().selectEffect(node.id);
    editor.useEditorStore.getState().setExperienceMode('pro');
    editor.useEditorStore.getState().setHubOpen(false);
    editor.useEditorStore.getState().clearHistory();
  });

  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect(page.getByRole('slider', { name: 'Input black' })).toBeVisible();
  await settleRender(page);
}

async function installExposureFixture(page: Page): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const api = (window as Window & {
      gimpshopAutomation?: {
        createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready for the Exposure slider fixture.');

    await api.createBlankDocument({ height: 80, name: 'Exposure slider browser proof', width: 120 });
    const state = editor.useEditorStore.getState();
    state.addEffectToActiveLayer('exposure');
    const document = editor.useEditorStore.getState().document;
    const layer = document?.layers.find((entry) => entry.id === document.activeLayerId);
    const node = layer?.effects[0];
    if (!layer || !node) throw new Error('The Exposure fixture did not create an adjustment node.');
    editor.useEditorStore.getState().setEffectParam(layer.id, node.id, 'exposure', 8);
    editor.useEditorStore.getState().selectEffect(node.id);
    editor.useEditorStore.getState().setExperienceMode('pro');
    editor.useEditorStore.getState().setHubOpen(false);
    editor.useEditorStore.getState().clearHistory();
  });

  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect(page.getByRole('slider', { exact: true, name: 'Exposure' })).toBeVisible();
  await settleRender(page);
}

function levelsProbe(page: Page): Promise<LevelsProbe> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const levels = state.document?.layers[0]?.effects[0]?.params.levels as {
      value: { gamma: number; highInput: number; lowInput: number };
    } | undefined;
    if (!levels) throw new Error('Levels fixture state is missing.');
    return {
      draft: state.effectDraft !== null,
      gamma: levels.value.gamma,
      highInput: levels.value.highInput,
      history: state.history.undoStack.length,
      lowInput: levels.value.lowInput,
    };
  });
}

function exposureProbe(page: Page): Promise<ExposureProbe> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    const layer = document?.layers.find((entry) => entry.id === document.activeLayerId);
    const exposure = layer?.effects[0]?.params.exposure;
    if (typeof exposure !== 'number') throw new Error('Exposure fixture state is missing.');
    return {
      draft: state.effectDraft !== null,
      exposure,
      history: state.history.undoStack.length,
    };
  });
}

async function undoLevels(page: Page): Promise<LevelsProbe> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    const levels = state.document?.layers[0]?.effects[0]?.params.levels as {
      value: { gamma: number; highInput: number; lowInput: number };
    } | undefined;
    if (!levels) throw new Error('Levels fixture state is missing after Undo.');
    return {
      draft: state.effectDraft !== null,
      gamma: levels.value.gamma,
      highInput: levels.value.highInput,
      history: state.history.undoStack.length,
      lowInput: levels.value.lowInput,
    };
  });
}

async function sliderTrack(slider: Locator): Promise<Locator> {
  const root = slider.locator('xpath=ancestor::span[@data-orientation="horizontal"][1]');
  const track = root.locator(':scope > span[data-orientation="horizontal"]');
  await expect(track).toHaveCount(1);
  await expect(track).toBeVisible();
  return track;
}

function toneProbe(page: Page, type: 'levels' | 'curves') {
  return page.evaluate(async (type) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const node = state.document?.layers.find(layer => layer.id === state.activeLayerId)
      ?.effects.find(effect => effect.id === state.selectedEffectId);
    return {
      draft: state.effectDraft !== null,
      history: state.history.undoStack.length,
      value: node?.type === type ? node.params[type] as LevelsMap | CurveMap : null,
    };
  }, type);
}

for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
  test.describe(`Tone menu at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });

    test('opens each tone editor directly and commits each live gesture once', async ({ page }) => {
      const errors = collectBrowserErrors(page);
      await openFreshEditor(page);
      await page.locator('input[type=file]').first().setInputFiles(resolve('samples/scene.png'));
      await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
      const start = await getStatus(page);
      const image = page.getByRole('button', { name: 'Image', exact: true });
      const tone = page.getByRole('menuitem', { name: 'Tone', exact: true });
      const toneMenu = page.getByRole('menu', { name: 'Tone', exact: true });

      await image.click();
      await tone.click();
      await toneMenu.getByRole('menuitem', { name: /^Levels\b/u }).click();
      const levelsEditor = page.getByRole('region', { name: effectWorkspaceEditorLabel('Levels') });
      await expect(levelsEditor).toBeFocused();
      const black = levelsEditor.getByRole('slider', { name: LEVELS_INLINE_COPY.fields.lowInput, exact: true });
      const input = levelsEditor.getByRole('spinbutton', { name: LEVELS_INLINE_COPY.fields.lowInput + ' value', exact: true });
      await expect(black).toBeInViewport({ ratio: 1 });
      await expect(input).toBeInViewport({ ratio: 1 });
      const levelsBefore = await toneProbe(page, 'levels');
      expect(levelsBefore.history).toBe(start.history.undoCount + 1);
      expect((await getStatus(page)).structure.effectCount).toBe(start.structure.effectCount + 1);

      const track = await sliderTrack(black);
      await track.hover();
      const trackBox = (await track.boundingBox())!;
      expect(trackBox.width).toBeGreaterThan((await levelsEditor.boundingBox())!.width * 0.45);
      const x = trackBox.x + trackBox.width * 0.3;
      const y = trackBox.y + trackBox.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const initialDragValue = Number(await black.getAttribute('aria-valuenow'));
      await page.mouse.move(x + 6, y);
      await expect.poll(async () => Number(await black.getAttribute('aria-valuenow'))).toBeGreaterThan(initialDragValue);
      expect(Number(await black.getAttribute('aria-valuenow')) - initialDragValue).toBeLessThanOrEqual(0.06);
      expect(await toneProbe(page, 'levels')).toMatchObject({ draft: true, history: levelsBefore.history });
      await page.mouse.up();
      await expect.poll(() => toneProbe(page, 'levels')).toMatchObject({ draft: false, history: levelsBefore.history + 1 });
      await levelsEditor.press('ControlOrMeta+z');
      await expect.poll(() => toneProbe(page, 'levels')).toEqual(levelsBefore);

      await image.press('Enter');
      await tone.press('ArrowRight');
      await toneMenu.getByRole('menuitem', { name: /^Curves\b/u }).press('Enter');
      const curvesEditor = page.getByRole('region', { name: effectWorkspaceEditorLabel('Curves') });
      await expect(curvesEditor).toBeFocused();
      const graph = curvesEditor.getByRole('group', { name: CURVE_EDIT_COPY.editor, exact: true });
      await expect(graph).toBeInViewport({ ratio: 1 });
      const curvesBefore = await toneProbe(page, 'curves');
      expect(curvesBefore.history).toBe(levelsBefore.history + 1);
      expect((await getStatus(page)).structure.effectCount).toBe(start.structure.effectCount + 2);
      expect((curvesBefore.value as CurveMap).value).toHaveLength(2);

      await graph.hover();
      const graphBox = (await graph.boundingBox())!;
      await page.mouse.move(graphBox.x + graphBox.width / 2, graphBox.y + graphBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(graphBox.x + graphBox.width * 0.55, graphBox.y + graphBox.height * 0.3);
      await expect.poll(async () => (await toneProbe(page, 'curves')).value?.value).toEqual([
        expect.anything(), expect.objectContaining({ y: expect.closeTo(0.7, 1) }), expect.anything(),
      ]);
      expect(await toneProbe(page, 'curves')).toMatchObject({ draft: true, history: curvesBefore.history });
      await page.mouse.up();
      await expect.poll(() => toneProbe(page, 'curves')).toMatchObject({ draft: false, history: curvesBefore.history + 1 });
      await curvesEditor.press('ControlOrMeta+z');
      await expect.poll(() => toneProbe(page, 'curves')).toEqual(curvesBefore);
      errors.assertClean();
    });
  });
}

test.describe('Effect slider browser lifecycle', () => {
  test('a no-move thumb release clears pointer ownership before an endpoint keyboard no-op', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await installExposureFixture(page);

    const exposure = page.getByRole('slider', { exact: true, name: 'Exposure' });
    await exposure.hover();
    const box = await exposure.boundingBox();
    if (!box) throw new Error('The Exposure thumb has no bounding box.');

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => exposureProbe(page)).toEqual({ draft: false, exposure: 8, history: 0 });

    await exposure.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => exposureProbe(page)).toEqual({ draft: false, exposure: 8, history: 0 });

    await page.keyboard.down('ArrowLeft');
    await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: true, history: 0 });
    const changed = await exposureProbe(page);
    expect(changed.exposure).toBeLessThan(8);
    await page.keyboard.up('ArrowLeft');
    await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: false, history: 1 });

    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      editor.useEditorStore.getState().undo();
    });
    await expect.poll(() => exposureProbe(page)).toEqual({ draft: false, exposure: 8, history: 0 });
    errors.assertClean();
  });

  test('a real track drag released outside settles one undoable endpoint command', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await installLevelsFixture(page);

    const track = await sliderTrack(page.getByRole('slider', { name: 'Input black' }));
    await track.hover();
    const box = await track.boundingBox();
    if (!box) throw new Error('The Input black track has no bounding box.');

    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 160, box.y + box.height / 2);
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: true, history: 0 });
    await page.mouse.up();

    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: false, history: 1 });
    const changed = await levelsProbe(page);
    expect(changed.lowInput).toBeGreaterThan(0);

    const undone = await undoLevels(page);
    expect(undone.lowInput).toBe(0);
    expect(undone.history).toBe(0);
    errors.assertClean();
  });

  test('a browser track gesture cancelled after a real move ignores late release and lost capture', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await installLevelsFixture(page);

    const slider = page.getByRole('slider', { name: 'Input black' });
    const track = await sliderTrack(slider);
    await track.hover();
    const box = await track.boundingBox();
    if (!box) throw new Error('The Input black track has no bounding box.');

    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height / 2);
    // Playwright exposes no native pointer-cancel primitive. The press and move above are real
    // Chromium input; this dispatch models the browser cancellation before the real late release.
    await slider.locator('xpath=..').dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    await slider.locator('xpath=..').dispatchEvent('lostpointercapture', { pointerId: 1 });

    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: false, history: 1 });
    const changed = await levelsProbe(page);
    expect(changed.lowInput).toBeGreaterThan(0);
    expect((await undoLevels(page)).lowInput).toBe(0);
    errors.assertClean();
  });

  test('a real pointer takeover ignores the late keyboard release until the drag settles', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await installLevelsFixture(page);

    const slider = page.getByRole('slider', { name: 'Input black' });
    const track = await sliderTrack(slider);
    await slider.focus();
    await page.keyboard.down('ArrowRight');
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: true, history: 0 });
    await expect(page.getByRole('heading', { name: EFFECT_DRAFT_COPY.activeTitle })).toBeVisible();
    const afterKeyboard = await levelsProbe(page);
    // Measure the track after the held keyboard gesture has opened its draft.
    await track.hover();
    const box = await track.boundingBox();
    if (!box) throw new Error('The Input black track has no bounding box.');
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: true, history: 1 });

    await page.keyboard.up('ArrowRight');
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: true, history: 1 });
    await page.mouse.up();
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: false, history: 2 });

    const afterPointer = await levelsProbe(page);
    expect(afterPointer.lowInput).not.toBe(afterKeyboard.lowInput);
    expect((await undoLevels(page)).lowInput).toBe(afterKeyboard.lowInput);
    expect((await undoLevels(page)).lowInput).toBe(0);
    errors.assertClean();
  });

  test('Gamma blur commits its slider before the direct numeric command, leaving two independent Undos', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await installLevelsFixture(page);

    const gamma = page.getByRole('slider', { exact: true, name: 'Gamma' });
    await gamma.focus();
    const numeric = page.getByRole('spinbutton', { name: 'Gamma value' });
    await page.keyboard.down('ArrowRight');
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: true, history: 0 });
    await expect(page.getByRole('heading', { name: EFFECT_DRAFT_COPY.activeTitle })).toBeVisible();
    await numeric.scrollIntoViewIfNeeded();
    const numericBox = await numeric.boundingBox();
    if (!numericBox) throw new Error('The Gamma number field has no bounding box.');
    // Focus the text side of the native number field. Its right edge contains browser spinner
    // buttons, which would be a separate numeric edit rather than a pure focus transfer.
    await page.mouse.click(numericBox.x + numericBox.width * 0.25, numericBox.y + numericBox.height / 2);
    await page.keyboard.up('ArrowRight');
    await expect(numeric).toBeFocused();
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: false, history: 1 });
    const afterSliderCommit = await levelsProbe(page);
    expect(afterSliderCommit.gamma).toBeGreaterThan(1);

    await numeric.fill('2');
    // The Gamma field is a DraftNumberInput since the round-4 parameter-commit
    // change: `fill()` focuses, sets the value and fires input/change, but never
    // blurs, so the draft is still held and no command has reached history yet.
    // Enter routes through the draft field's own keydown handler (preventDefault
    // + blur), which is also the truer gesture for "a direct numeric command".
    await numeric.press('Enter');
    await expect.poll(() => levelsProbe(page)).toMatchObject({ draft: false, gamma: 2, history: 2 });

    const afterNumericUndo = await undoLevels(page);
    expect(afterNumericUndo.gamma).toBeCloseTo(afterSliderCommit.gamma, 5);
    expect(afterNumericUndo.history).toBe(1);
    const afterSliderUndo = await undoLevels(page);
    expect(afterSliderUndo.gamma).toBe(1);
    expect(afterSliderUndo.history).toBe(0);
    errors.assertClean();
  });
});


test('adjustment drag uses the display renderer, settles once, resets by label and scrubs the number field', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installExposureFixture(page);
  await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const probe = { draft: 0, settled: 0 };
    (window as Window & { adjustmentRenderProbe?: typeof probe }).adjustmentRenderProbe = probe;
    const owners = new WeakSet<InstanceType<typeof Compositor>>();
    const draft = Compositor.prototype.renderDraftPreview;
    const native = Compositor.prototype.render;
    Compositor.prototype.renderDraftPreview = function (...args) { owners.add(this); probe.draft++; return draft.apply(this, args); };
    Compositor.prototype.render = function (...args) { if (owners.has(this)) probe.settled++; return native.apply(this, args); };
  });
  const track = await sliderTrack(page.getByRole('slider', { name: 'Exposure', exact: true }));
  await track.hover();
  const box = (await track.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: true, history: 0 });
  expect((await track.boundingBox())!.y).toBe(box.y);
  await expect.poll(() => page.evaluate(() => (window as Window & { adjustmentRenderProbe?: { draft: number } }).adjustmentRenderProbe!.draft)).toBeGreaterThan(0);
  await page.mouse.up();
  await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: false, history: 1 });
  await expect.poll(() => page.evaluate(() => (window as Window & { adjustmentRenderProbe?: { settled: number } }).adjustmentRenderProbe!.settled)).toBeGreaterThan(0);
  const afterDrag = (await exposureProbe(page)).exposure;
  await page.getByRole('button', { name: ADJUSTMENT_CONTROL_COPY.resetLabel('Exposure'), exact: true }).dblclick();
  await expect.poll(() => exposureProbe(page)).toMatchObject({ exposure: 0, history: 2 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => exposureProbe(page)).toMatchObject({ exposure: afterDrag, history: 1 });
  const number = page.getByRole('spinbutton', { name: 'Exposure value', exact: true });
  await number.hover();
  const field = (await number.boundingBox())!;
  await page.mouse.move(field.x + 8, field.y + field.height / 2);
  await page.mouse.down();
  await page.mouse.move(field.x + 28, field.y + field.height / 2);
  await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: true, history: 1 });
  await page.mouse.up();
  await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: false, history: 2 });
  errors.assertClean();
});

test('Backslash compares all effects and Shift+Backslash compares the selected adjustment without History', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await installExposureFixture(page);
  await page.getByRole('slider', { name: 'Exposure', exact: true }).focus();
  await page.keyboard.down('Backslash');
  await expect(page.locator('[data-effect-comparison-label="before"]')).toHaveText(ADJUSTMENT_BEFORE_COPY.all);
  await page.keyboard.up('Backslash');
  await expect(page.locator('[data-effect-comparison-label="before"]')).toHaveCount(0);
  await page.keyboard.down('Shift');
  await page.keyboard.down('Backslash');
  await expect(page.locator('[data-effect-comparison-label="before"]')).toHaveText(ADJUSTMENT_BEFORE_COPY.selected('Exposure'));
  await page.keyboard.up('Backslash');
  await page.keyboard.up('Shift');
  await expect(page.locator('[data-effect-comparison-label="before"]')).toHaveCount(0);
  await expect.poll(() => exposureProbe(page)).toMatchObject({ draft: false, exposure: 8, history: 0 });
  errors.assertClean();
});
