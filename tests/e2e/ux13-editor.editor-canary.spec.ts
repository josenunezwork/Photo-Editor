import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { expect, test, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { blendIfStopAriaLabel } from '@/lib/shell/blendIfMeta';
import { COMMAND_PALETTE_PAGE_COPY } from '@/lib/command/commandPaletteCopy';
import { colorChannelInputMeta, colorHexInputMeta } from '@/lib/shell/toolbarColors';

import { collectBrowserErrors, getStatus, mainCanvas, openColorPanelMore, openFreshEditor, openLayeredSample, settleRender } from './helpers';
import { createCropDocument } from './crop-fixtures';

async function colors(page: Page): Promise<{ background: string; foreground: string; recent: readonly string[] }> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    return { background: state.backgroundColor, foreground: state.foregroundColor, recent: state.recentColors };
  });
}

async function openColorPanel(page: Page): Promise<void> {
  await page.locator('[data-essential-panel-tab="color"]').click();
  await expect(page.locator('#color-panel-active-hex')).toBeVisible();
}

async function openPalette(page: Page): Promise<void> {
  const outcome = await page.evaluate(async () => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({ allowUi: true, id: 'editor.edit.command-palette' });
  });
  expect(outcome.outcome).toBe('opened-ui');
  await expect(page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true })).toBeVisible();
}

async function blendIfStops(page: Page): Promise<readonly number[]> {
  return page.evaluate(async () => {
    const [{ useEditorStore }, { DEFAULT_BLEND_IF }] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/model/Layer.ts'),
    ]);
    const document = useEditorStore.getState().document;
    const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);
    if (!layer) throw new Error('The Blend If fixture needs an active layer.');
    // A fully open range is intentionally represented by an absent property in persisted layers.
    const { blackFull, blackFade, whiteFade, whiteFull } = (layer.blendIf ?? DEFAULT_BLEND_IF).thisLayer;
    return [blackFull, blackFade, whiteFade, whiteFull];
  });
}

async function setBlendIfStops(page: Page, stops: readonly [number, number, number, number]): Promise<void> {
  await page.evaluate(async (next) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const store = useEditorStore.getState();
    const id = store.document?.activeLayerId;
    if (!id) throw new Error('The Blend If fixture needs an active layer.');
    store.setLayerBlendIf(id, {
      channel: 'gray',
      thisLayer: { blackFade: next[1], blackFull: next[0], whiteFade: next[2], whiteFull: next[3] },
      underlying: { blackFade: 0, blackFull: 0, whiteFade: 255, whiteFull: 255 },
    });
  }, stops);
}

async function dragBlendIfStop(page: Page, stop: number, deltaX: number, acquisitionOffset = 0): Promise<void> {
  await page.locator('[data-blend-if-track="thisLayer"]').scrollIntoViewIfNeeded();
  const thumb = page.locator(`[data-blend-if-stop="${stop.toString()}"]`).first();
  const box = await thumb.boundingBox();
  if (!box) throw new Error('Blend If stop geometry is not mounted.');
  const y = box.y + box.height / 2 + (stop % 2 === 0 ? -10 : 10);
  const x = box.x + box.width / 2 + acquisitionOffset;
  const acquiredStop = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)
    ?.closest('[data-blend-if-stop]')?.getAttribute('data-blend-if-stop'), { x, y });
  expect(acquiredStop, 'The coarse press must acquire the named stop inside the visible Inspector').toBe(stop.toString());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y);
  await page.mouse.up();
}

async function expectOnlyBlendIfStopMoved(
  page: Page,
  index: number,
  before: readonly number[],
): Promise<void> {
  const after = await blendIfStops(page);
  expect(Math.abs(after[index]! - before[index]!)).toBeGreaterThanOrEqual(1);
  expect(Math.abs(after[index]! - before[index]!)).toBeLessThanOrEqual(2);
  expect(after.filter((_, candidate) => candidate !== index)).toEqual(before.filter((_, candidate) => candidate !== index));
}

test('UX13 command palette crosses its sixty-result presentation page with keyboard navigation', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setExperienceMode('pro');
  });
  await openPalette(page);

  const input = page.getByRole('combobox', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  const pagination = page.getByRole('navigation', { name: COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel, exact: true });
  await expect(pagination).toBeVisible();
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await input.press('ControlOrMeta+End');
  await expect(input).toHaveAttribute('aria-activedescendant', /command-option-/);
  const activeId = await input.getAttribute('aria-activedescendant');
  expect(activeId).not.toBeNull();
  await expect(page.locator('#' + activeId)).toHaveAttribute('data-active', 'true');
  await expect(page.locator('#' + activeId)).toHaveAttribute('aria-selected', 'true');
  await expect(pagination.getByRole('button', { name: COMMAND_PALETTE_PAGE_COPY.nextAriaLabel, exact: true })).toBeDisabled();
  browserErrors.assertClean();
});

test('UX13 command palette preserves a usable active row when ArrowUp wraps from the first result', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setExperienceMode('pro');
  });
  await openPalette(page);

  const input = page.getByRole('combobox', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  const pagination = page.getByRole('navigation', { name: COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel, exact: true });
  await expect(pagination).toBeVisible();
  await input.press('ControlOrMeta+Home');
  await input.press('ArrowUp');
  const activeId = await input.getAttribute('aria-activedescendant');
  expect(activeId).not.toBeNull();
  await expect(page.locator('#' + activeId)).toHaveAttribute('data-active', 'true');
  await expect(page.locator('#' + activeId)).toHaveAttribute('aria-selected', 'true');
  await expect(pagination.getByRole('button', { name: COMMAND_PALETTE_PAGE_COPY.nextAriaLabel, exact: true })).toBeDisabled();
  browserErrors.assertClean();
});

test('UX13 HEX Escape restores the draft and retains field focus', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  const before = await colors(page);
  const hex = page.getByRole('textbox', { name: colorHexInputMeta('foreground', before.foreground).ariaLabel, exact: true });

  await hex.fill('#123456');
  await hex.press('Escape');
  await expect(hex).toBeFocused();
  await expect(hex).toHaveValue(before.foreground);
  await hex.press('Tab');
  expect(await colors(page)).toEqual(before);
  browserErrors.assertClean();
});

test('UX13 RGB Escape restores its gesture but Enter publishes one final color', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  // UX10 E1: in Essentials the RGB fields sit inside the Color panel's one More disclosure.
  await openColorPanelMore(page);
  const before = await colors(page);
  const red = page.getByRole('spinbutton', { name: colorChannelInputMeta('foreground', 'r').ariaLabel, exact: true });

  await red.fill('12');
  await red.press('Escape');
  expect(await colors(page)).toEqual(before);

  await red.fill('12');
  await red.press('Enter');
  await expect.poll(() => colors(page)).toMatchObject({ foreground: '#0c' + before.foreground.slice(3) });
  const after = await colors(page);
  expect(after.recent).toContain(after.foreground);
  browserErrors.assertClean();
});

test('UX13 HEX Enter commits the normalized color without publishing an intermediate draft', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  const before = await colors(page);
  const hex = page.getByRole('textbox', { name: colorHexInputMeta('foreground', before.foreground).ariaLabel, exact: true });

  await hex.fill('#1a2');
  await hex.press('Enter');
  await expect.poll(() => colors(page)).toMatchObject({ foreground: '#11aa22' });
  await expect(page.getByRole('textbox', {
    name: colorHexInputMeta('foreground', '#11aa22').ariaLabel,
    exact: true,
  })).toHaveValue('#11aa22');
  expect((await colors(page)).recent).toEqual(['#11aa22', ...before.recent]);
  browserErrors.assertClean();
});

test('UX13 square crop keeps numeric width and height locked and Undo restores the document', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await createCropDocument(page, 100, 80);
  const cropTool = page.getByRole('button', { name: 'Crop tool, shortcut C', exact: true });
  await expect(cropTool).toBeVisible();
  await cropTool.click();
  const ratio = page.getByRole('combobox', { name: 'Crop aspect ratio', exact: true });
  await ratio.click();
  await page.getByRole('option', { name: 'Square', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Crop preview', exact: true })).toBeVisible();
  await settleRender(page);
  const canvasBox = await mainCanvas(page).boundingBox();
  if (!canvasBox) throw new Error('The crop fixture needs a visible compositor canvas.');
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.25, canvasBox.y + canvasBox.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.7, canvasBox.y + canvasBox.height * 0.7, { steps: 4 });
  await page.mouse.up();
  const apply = page.getByRole('button', { name: 'Apply crop', exact: true });
  await expect(apply).toBeVisible();
  const width = page.getByRole('spinbutton', { name: 'Crop width', exact: true });
  const height = page.getByRole('spinbutton', { name: 'Crop height', exact: true });
  await width.fill('24');
  await expect(height).toHaveValue('24');
  await apply.click();
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 24, height: 24 }));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 100, height: 80 }));
  browserErrors.assertClean();
});

test('UX13 export preview replaces the decoded asset when JPEG quality changes', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const dialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title, exact: true });
  const preview = dialog.locator('[data-export-preview]');
  await expect(preview).toHaveAttribute('data-export-preview', 'ready');
  await dialog.getByRole('combobox', { name: 'Export format', exact: true }).click();
  await page.getByRole('option', { name: 'JPEG', exact: true }).click();
  await expect(preview).toHaveAttribute('data-export-preview', 'ready');
  const source = preview.locator('[data-export-preview-source]');
  await expect(source).toHaveAttribute('data-export-preview-source', 'encoded');
  const image = preview.getByRole('img');
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const firstUrl = await image.getAttribute('src');
  const quality = dialog.getByRole('slider', { name: 'Export quality', exact: true });
  await quality.press('Home');
  await expect(preview).toHaveAttribute('data-export-preview', 'ready');
  await expect(source).toHaveAttribute('data-export-preview-source', 'encoded');
  await expect.poll(() => image.getAttribute('src')).not.toBe(firstUrl);
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0)).toBe(true);
  browserErrors.assertClean();
});

test('UX13 Blend If coarse pointer targets move only their named coincident stop by one pixel', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { height: 900, width: 1280 } });
  const page = await context.newPage();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await setBlendIfStops(page, [0, 0, 255, 255]);
  const section = page.locator('[data-inspector-section="blend-if"]');
  await section.getByRole('button', { name: /Blend If/ }).click();
  const first = section.getByRole('slider', { name: blendIfStopAriaLabel('thisLayer', 0), exact: true });
  const second = section.getByRole('slider', { name: blendIfStopAriaLabel('thisLayer', 1), exact: true });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  const firstBox = await first.boundingBox();
  const secondBox = await second.boundingBox();
  if (!firstBox || !secondBox) throw new Error('Blend If stop geometry is not mounted.');
  expect({ width: firstBox.width, height: firstBox.height }).toEqual({ width: 8, height: 16 });
  expect({ width: secondBox.width, height: secondBox.height }).toEqual({ width: 8, height: 16 });
  for (const [stop, deltaX] of [[1, 1], [0, 1], [2, -1], [3, -1]] as const) {
    const before = await blendIfStops(page);
    await dragBlendIfStop(page, stop, deltaX);
    await expectOnlyBlendIfStopMoved(page, stop, before);
  }
  await setBlendIfStops(page, [32, 32, 224, 224]);
  for (const [stop, deltaX] of [[0, -1], [1, 1], [2, -1], [3, 1]] as const) {
    const before = await blendIfStops(page);
    await dragBlendIfStop(page, stop, deltaX);
    await expectOnlyBlendIfStopMoved(page, stop, before);
  }
  // The rendered mark remains eight pixels wide. These presses begin ten CSS
  // pixels beyond its visual edge but inside the coarse target. Acquisition is
  // relative to the named thumb, so a one-CSS-pixel gesture still moves that
  // stop by one bounded value step. The vertical half keeps coincident members
  // independently addressable.
  await setBlendIfStops(page, [0, 32, 224, 255]);
  const leftEdgeBefore = await blendIfStops(page);
  await dragBlendIfStop(page, 0, 1, 10);
  await expectOnlyBlendIfStopMoved(page, 0, leftEdgeBefore);
  await setBlendIfStops(page, [0, 32, 224, 255]);
  const rightEdgeBefore = await blendIfStops(page);
  await dragBlendIfStop(page, 3, -1, -10);
  await expectOnlyBlendIfStopMoved(page, 3, rightEdgeBefore);
  browserErrors.assertClean();
  await context.close();
});
