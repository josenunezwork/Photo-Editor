import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

import { collectBrowserErrors, getStatus, openFreshEditor } from './helpers';

for (const [width, height] of [[1440, 900], [1280, 720]]) {
  test(`exact unavailable Undo stays inert at ${width} × ${height}`, async ({ page, context }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize({ width, height });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openFreshEditor(page);
    await page.locator('input[type="file"]').first().setInputFiles(resolve('samples/scene.png'));
    await expect.poll(async () => (await getStatus(page)).document?.name).toBe('scene');
    const before = await getStatus(page);
    await page.evaluate(() => navigator.clipboard.writeText('Search intent clipboard sentinel'));
    await page.getByRole('button', { name: /^Open Search Commands/ }).first().click();
    const dialog = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
    const input = dialog.getByRole('combobox');
    await input.pressSequentially('undo');
    const exact = dialog.getByRole('option').first();
    await expect(exact).toHaveAccessibleName(/^Undo, Edit, shortcut [^,]+, unavailable:/);
    await expect(exact).toHaveAttribute('data-active', 'true');
    await expect(exact).toHaveAttribute('aria-disabled', 'true');
    await expect(exact).toHaveAttribute('title', /\S/);
    await input.press('Enter');
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Search intent clipboard sentinel');
    const after = await getStatus(page);
    expect(after.document).toEqual(before.document);
    expect(after.history).toEqual(before.history);
    errors.assertClean();
  });

  test(`blur distinguishes the photo filter from its brush at ${width} × ${height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await page.locator('input[type="file"]').first().setInputFiles(resolve('samples/scene.png'));
    await expect.poll(async () => (await getStatus(page)).document?.name).toBe('scene');
    const before = await getStatus(page);
    await page.getByRole('button', { name: /^Open Search Commands/ }).first().click();
    const dialog = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
    const input = dialog.getByRole('combobox');
    await input.pressSequentially('blur');
    await expect(dialog.getByRole('option').first()).toHaveAccessibleName(/^Gaussian Blur,/);
    await expect(dialog.getByRole('option', { name: /^Blur \/ Sharpen Brush,/ })).toBeVisible();
    await input.press('Enter');
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await getStatus(page)).activeLayer?.effectCount).toBe(1);
    const filtered = await getStatus(page);
    expect(filtered.activeTool).toBe(before.activeTool);
    expect(filtered.history.undoCount).toBe(before.history.undoCount + 1);
    await page.getByRole('button', { name: /^Open Search Commands/ }).first().click();
    await input.pressSequentially('blur brush');
    await expect(dialog.getByRole('option').first()).toHaveAccessibleName(/^Blur \/ Sharpen Brush,/);
    await dialog.getByRole('option').first().click();
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe('blurSharpen');
    expect((await getStatus(page)).history).toEqual(filtered.history);
    errors.assertClean();
  });

  test(`text excludes texture aliases but texture remains searchable at ${width} × ${height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await page.locator('input[type="file"]').first().setInputFiles(resolve('samples/scene.png'));
    await expect.poll(async () => (await getStatus(page)).document?.name).toBe('scene');
    const before = await getStatus(page);
    await page.getByRole('button', { name: /^Open Search Commands/ }).first().click();
    const dialog = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
    const input = dialog.getByRole('combobox');
    await input.pressSequentially('text');
    await expect(dialog.getByRole('option').first()).toHaveAccessibleName(/^Text, Tools/);
    await expect(dialog.getByRole('option', { name: /^Add Text Layer,/ })).toBeVisible();
    await expect(dialog.getByRole('option', { name: /^(Normal Map|Film Grain),/ })).toHaveCount(0);
    await input.press('ControlOrMeta+A');
    await input.pressSequentially('texture');
    await expect(dialog.getByRole('option', { name: /^Normal Map,/ })).toBeVisible();
    await expect(dialog.getByRole('option', { name: /^Film Grain,/ })).toBeVisible();
    await input.press('Escape');
    const after = await getStatus(page);
    expect(after.document).toEqual(before.document);
    expect(after.history).toEqual(before.history);
    errors.assertClean();
  });
}
