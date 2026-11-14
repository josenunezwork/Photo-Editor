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
    await expect(exact).toHaveAccessibleName(/^Undo, Edit, unavailable:/);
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
}
