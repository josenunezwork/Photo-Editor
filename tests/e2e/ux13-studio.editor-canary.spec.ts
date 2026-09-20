import { expect, test, type Locator, type Page } from '@playwright/test';

import { collectBrowserErrors, openFreshEditor, openLayeredSample } from './helpers';

async function completeStudioPreview(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Creative Studio…', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Creative Studio', exact: true });
  await expect(studio).toBeVisible();
  await studio
    .getByPlaceholder('Describe the audience, feeling, and non-negotiables')
    .fill('A considered local campaign with a clear hierarchy');
  await studio.getByPlaceholder('Who should this reach?').fill('Returning customers');
  await studio.getByPlaceholder('What should be created?').fill('Launch poster');
  await studio.getByPlaceholder('Exact supporting copy for the design').fill('Now shipping');
  await studio.getByRole('button', { name: 'Continue', exact: true }).click();
  await studio.getByRole('button', { name: 'Continue', exact: true }).click();
  await studio
    .getByRole('button', { name: 'Generate Three Local Previews', exact: true })
    .click();
  await expect(
    studio.getByRole('img', { name: /^Local candidate preview:/ }),
  ).toHaveCount(3, { timeout: 90_000 });
  return studio;
}

test('UX13 Studio retains previews until the person explicitly discards them, then returns focus to its opener', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const studio = await completeStudioPreview(page);
  const preview = studio.getByRole('img', { name: /^Local candidate preview:/ }).first();

  await studio.getByRole('button', { name: 'Close Creative Studio', exact: true }).click();
  const confirmation = page.getByRole('dialog', {
    exact: true,
    name: 'Leave Creative Studio?',
  });
  const keepReviewing = confirmation.getByRole('button', {
    exact: true,
    name: 'Keep Reviewing',
  });
  await expect(confirmation).toBeVisible();
  await expect(keepReviewing).toBeFocused();
  await keepReviewing.click();
  await expect(confirmation).toHaveCount(0);
  await expect(preview).toBeVisible();

  await studio.getByRole('button', { name: 'Close Creative Studio', exact: true }).click();
  await confirmation
    .getByRole('button', { exact: true, name: 'Discard Previews' })
    .click();
  await expect(studio).toBeHidden();
  await expect(page.getByRole('button', { name: 'Window', exact: true })).toBeFocused();
  browserErrors.assertClean();
});
