import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { WAND_TOOL_HINT } from '@/lib/shell/toolHints';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { documentPointOnScreen } from './editor-canary-fixtures';
import { getStatus, openFreshEditor, settleRender } from './helpers';

function productPhoto(detachedPart = false) {
  const png = new PNG({ width: 400, height: 300 });
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
    const o = (y * 400 + x) * 4;
    const subject = x > 130 && x < 270 && y > 60 && y < 240;
    const mark = detachedPart && x >= 320 && x < 365 && y >= 245 && y < 265;
    const foreground = subject || mark;
    png.data[o] = foreground ? 160 : 250; png.data[o + 1] = foreground ? 30 : 250;
    png.data[o + 2] = foreground ? 50 : 250; png.data[o + 3] = foreground || !detachedPart ? 255 : 0;
  }
  return PNG.sync.write(png);
}

async function coverage(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const selection = useEditorStore.getState().document?.selection;
    return selection ? { corner: selection.data[0], center: selection.data[150 * 400 + 200] } : null;
  });
}

async function markCoverage(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.selection?.data[255 * 400 + 340];
  });
}

async function markPreviewVisible(page: Page) {
  const point = await documentPointOnScreen(page, 340, 245);
  return page.getByTestId('canvas-overlay').evaluate((canvas: HTMLCanvasElement, { x, y }) => {
    const box = canvas.getBoundingClientRect(), scale = canvas.width / box.width;
    const pixels = canvas.getContext('2d')!.getImageData(
      Math.round((x - box.x - 8) * scale), Math.round((y - box.y - 4) * scale),
      Math.ceil(16 * scale), Math.ceil(8 * scale),
    ).data;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3]! > 0 && pixels[i + 2]! > pixels[i]! + 50) return true;
    }
    return false;
  }, point);
}

for (const [width, height] of [[1440, 900], [1280, 720]]) {
  test(`subject and background are ordinary undoable selections at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'selection-product.png', mimeType: 'image/png', buffer: productPhoto() });
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(400);
    const before = await getStatus(page);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Subject', exact: true }).click();
    await expect.poll(async () => (await getStatus(page)).selection?.active, { timeout: 60_000 }).toBe(true);
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).selection?.active ?? false).toBe(false);
    await page.getByRole('button', { name: /^Open Search Commands/ }).first().click();
    const search = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
    await search.getByRole('combobox').fill('select the background');
    await search.getByRole('option', { name: /^Background,/ }).click();
    await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
    const background = await getStatus(page);
    const backgroundSelection = await page.evaluateHandle(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().document?.selection;
    });
    expect(background.selection?.bounds).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Invert / }).click();
    await expect.poll(() => coverage(page)).toEqual({ corner: 0, center: 1 });
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).selection).toEqual(background.selection);
    expect(await page.evaluate(async (selection) => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().document?.selection === selection;
    }, backgroundSelection)).toBe(true);

    await page.keyboard.press('m');
    const subjectButton = page.getByRole('button', { name: SUBJECT_SELECTION_COPY.subject, exact: true });
    await expect(subjectButton).toBeVisible();
    await subjectButton.click({ modifiers: ['Shift'] });
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(background.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).selection).toEqual(background.selection);
    expect(await page.evaluate(async (selection) => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().document?.selection === selection;
    }, backgroundSelection)).toBe(true);
    await backgroundSelection.dispose();
    await expect(page.getByRole('button', { name: SUBJECT_SELECTION_COPY.background, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Subject', exact: true }).click({ modifiers: ['Shift'] });
    await expect.poll(() => coverage(page)).toEqual({ corner: 1, center: 1 });
    await subjectButton.click({ modifiers: ['Alt'] });
    await expect.poll(() => coverage(page)).toEqual({ corner: 1, center: 0 });
    await subjectButton.click({ modifiers: ['Shift', 'Alt'] });
    await expect.poll(() => coverage(page)).toEqual({ corner: 0, center: 0 });
    await subjectButton.click();
    await expect.poll(() => coverage(page)).toEqual({ corner: 0, center: 1 });
    await page.getByRole('button', { name: SUBJECT_SELECTION_COPY.background, exact: true }).click();
    await expect.poll(() => coverage(page)).toEqual({ corner: 1, center: 0 });
    await subjectButton.click();
    await expect.poll(() => coverage(page)).toEqual({ corner: 0, center: 1 });
    if (width === 1440) {
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Feather…', exact: true }).click();
      const refinement = page.locator('[data-selection-refinement]');
      await refinement.getByLabel(SELECTION_REFINEMENT_COPY.radius, { exact: true }).fill('2');
      await refinement.getByRole('button', { name: SELECTION_REFINEMENT_COPY.apply, exact: true }).click();
      await expect.poll(async () => (await getStatus(page)).selection?.feather).toBe(2);
      await refinement.getByRole('button', { name: SELECTION_REFINEMENT_COPY.done, exact: true }).click();
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await getStatus(page)).selection?.feather).toBe(0);
      const selected = await getStatus(page);
      await page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.layer.add-mask-from-selection' }));
      await expect.poll(async () => (await getStatus(page)).activeLayer?.hasMask).toBe(true);
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await getStatus(page)).activeLayer?.hasMask).toBe(false);
      expect((await getStatus(page)).selection).toEqual(selected.selection);
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Save Selection…', exact: true }).click();
      const save = page.getByRole('dialog', { name: 'Save Selection', exact: true });
      await save.getByLabel('Name', { exact: true }).fill('Subject');
      await save.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(save).toBeHidden();
      expect(await page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        return useEditorStore.getState().savedSelectionsForDocument().length;
      })).toBe(1);
      await page.keyboard.press('ControlOrMeta+z');
      expect(await page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        return useEditorStore.getState().savedSelectionsForDocument().length;
      })).toBe(0);
    }

  });

  test(`manual Subject previews separate parts and keeps the chosen selection at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'detached-product.png', mimeType: 'image/png', buffer: productPhoto(true) });
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(400);
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
    await settleRender(page);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(() => coverage(page)).toEqual({ corner: 1, center: 1 });
    const before = await getStatus(page);
    const preceding = await page.evaluateHandle(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().document?.selection;
    });
    const expectPreceding = async () => {
      expect(await page.evaluate(async (selection) => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        return useEditorStore.getState().document?.selection === selection;
      }, preceding)).toBe(true);
      expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
    };
    const openSubject = async () => {
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Subject', exact: true }).click();
    };
    const review = page.getByRole('region', { name: SUBJECT_SELECTION_COPY.partsTitle, exact: true });
    const all = review.getByRole('button', { name: SUBJECT_SELECTION_COPY.allParts, exact: true });
    const largest = review.getByRole('button', { name: SUBJECT_SELECTION_COPY.largestPart, exact: true });
    const keep = review.getByRole('button', { name: SUBJECT_SELECTION_COPY.keep.replace, exact: true });

    await openSubject();
    await expect(all).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
    await expect.poll(() => markPreviewVisible(page)).toBe(true);
    await expectPreceding();
    const heading = review.getByRole('heading');
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(all).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(largest).toBeFocused();
    await page.keyboard.press('Space');
    await expect(largest).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => markPreviewVisible(page)).toBe(false);
    await expectPreceding();
    await page.keyboard.press('Escape');
    await expect(review).toBeHidden();
    await expectPreceding();

    await openSubject();
    await largest.click();
    await keep.click();
    await expect(review).toBeHidden();
    await expect.poll(() => coverage(page)).toEqual({ corner: 0, center: 1 });
    expect(await markCoverage(page)).toBe(0);
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expectPreceding();

    await openSubject();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await keep.click();
    await expect(review).toBeHidden();
    await expect.poll(() => markCoverage(page)).toBe(1);
    expect(await coverage(page)).toEqual({ corner: 0, center: 1 });
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expectPreceding();

    await page.keyboard.press('m');
    await page.getByRole('button', { name: SUBJECT_SELECTION_COPY.subject, exact: true }).click({ modifiers: ['Alt'] });
    await largest.click();
    await expectPreceding();
    await review.getByRole('button', { name: SUBJECT_SELECTION_COPY.keep.subtract, exact: true }).click();
    await expect(review).toBeHidden();
    await expect.poll(() => coverage(page)).toEqual({ corner: 1, center: 0 });
    expect(await markCoverage(page)).toBe(1);
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expectPreceding();
    await preceding.dispose();
  });
}

test('Magic Wand advertises the hover preview and click gesture in editor status', async ({ page }) => {
  await openFreshEditor(page);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'wand-product.png', mimeType: 'image/png', buffer: productPhoto() });
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(400);
  await page.keyboard.press('w');
  await expect(page.getByRole('contentinfo', { name: 'Editor status' }).getByTitle(WAND_TOOL_HINT, { exact: true })).toBeVisible();
});

test('an absent subject leaves the document and History unchanged', async ({ page }) => {
  await openFreshEditor(page);
  const png = new PNG({ width: 32, height: 32 }); png.data.fill(255);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'empty-subject.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(32);
  const before = await getStatus(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Subject', exact: true }).click();
  await expect(page.getByText(SUBJECT_SELECTION_COPY.noSubject, { exact: true })).toBeVisible({ timeout: 60_000 });
  const after = await getStatus(page);
  expect(after.selection).toEqual(before.selection);
  expect(after.history).toEqual(before.history);
  expect(after.document).toEqual(before.document);
});
