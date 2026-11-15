import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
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
    expect(background.selection?.bounds).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    await page.keyboard.press('m');
    const subjectButton = page.getByRole('button', { name: SUBJECT_SELECTION_COPY.subject, exact: true });
    await expect(subjectButton).toBeVisible();
    await subjectButton.click({ modifiers: ['Shift'] });
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(background.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).selection).toEqual(background.selection);
    await expect(page.getByRole('button', { name: SUBJECT_SELECTION_COPY.background, exact: true })).toBeVisible();
  });
}
