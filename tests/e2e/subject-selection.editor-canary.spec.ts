import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { getStatus, openFreshEditor } from './helpers';

function productPhoto() {
  const png = new PNG({ width: 400, height: 300 });
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
    const o = (y * 400 + x) * 4;
    const subject = x > 130 && x < 270 && y > 60 && y < 240;
    png.data[o] = subject ? 160 : 250; png.data[o + 1] = subject ? 30 : 250;
    png.data[o + 2] = subject ? 50 : 250; png.data[o + 3] = 255;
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
}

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
