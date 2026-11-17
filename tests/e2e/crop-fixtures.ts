import { expect, type Page } from '@playwright/test';

import { getStatus } from './helpers';

/** New Document prepares the first-use renderer and native pixels before crop can preview or commit. */
export async function createCropDocument(page: Page, width: number, height: number, fill: 'Transparent' | 'White' = 'Transparent'): Promise<void> {
  await page.locator('[data-hub-section="start"]').getByRole('button', {
    name: 'Open New Document setup to choose canvas size, DPI, and fill', exact: true,
  }).click();
  const dialog = page.getByRole('dialog', { name: 'New Document', exact: true });
  await dialog.getByRole('spinbutton', { name: 'Width in pixels', exact: true }).fill(String(width));
  await dialog.getByRole('spinbutton', { name: 'Height in pixels', exact: true }).fill(String(height));
  if (fill !== 'Transparent') {
    await dialog.getByRole('combobox', { name: 'Document fill', exact: true }).click();
    await page.getByRole('option', { name: fill, exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).document).toMatchObject({ width, height });
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
}
