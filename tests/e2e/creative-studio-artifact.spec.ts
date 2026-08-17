import { expect, test } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample, settleRender } from './helpers';

test.use({ viewport: { height: 720, width: 390 } });

test('Creative Studio renders and approves three local candidates without changing the source document', async ({ page }) => {
  test.setTimeout(120_000);
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const before = await getStatus(page);

  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Creative Studio…', exact: true }).click();

  const studio = page.getByRole('region', { name: 'Creative Studio' });
  await expect(studio).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Brief' })).toBeFocused();
  await expect(page.locator('.app-chrome')).toHaveAttribute('inert', '');

  await expect.poll(() => studio.evaluate((root) => ({
    bodyWidth: document.body.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    rootClientWidth: root.clientWidth,
    rootScrollWidth: root.scrollWidth,
    viewportWidth: window.innerWidth,
  }))).toEqual({ bodyWidth: 390, documentWidth: 390, rootClientWidth: 390, rootScrollWidth: 390, viewportWidth: 390 });

  const visibleButtonHeights = await studio.locator('button:not([disabled])').evaluateAll((buttons) => buttons
    .filter((button) => button.getClientRects().length > 0)
    .map((button) => button.getBoundingClientRect().height));
  expect(visibleButtonHeights.length).toBeGreaterThan(0);
  expect(Math.min(...visibleButtonHeights)).toBeGreaterThanOrEqual(44);

  await page.getByPlaceholder('Describe the audience, feeling, and non-negotiables').fill('A precise local campaign with clear hierarchy');
  await page.getByPlaceholder('Who should this reach?').fill('Returning customers');
  await page.getByPlaceholder('What should be created?').fill('Launch poster');
  await page.getByPlaceholder('Exact supporting copy for the design').fill('Now shipping');
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'References' })).toBeFocused();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Directions' })).toBeFocused();

  await studio.getByRole('button', { name: 'Generate Three Local Previews' }).click();
  const previews = studio.getByRole('img', { name: /^Local candidate preview:/ });
  await expect(previews).toHaveCount(3, { timeout: 90_000 });
  await expect.poll(async () => previews.evaluateAll((images) => images.every((image) => {
    const preview = image as HTMLImageElement;
    return preview.complete && preview.naturalWidth > 0 && preview.naturalHeight > 0;
  })), { timeout: 30_000 }).toBe(true);

  for (const direction of ['Editorial Signal', 'Expressive Color', 'Quiet Precision']) {
    await expect(studio.getByRole('radio', { name: new RegExp(`^${direction}`) })).toBeVisible();
  }
  await studio.getByRole('radio', { name: /^Editorial Signal/ }).click();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Review & Approve' })).toBeFocused();
  await studio.getByRole('button', { name: 'Show Verification Details' }).click();
  await expect(studio.getByRole('region', { name: 'Verification Details' })).toBeVisible();
  const approve = studio.getByRole('button', { name: 'Approve Exact Direction' });
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(studio.getByRole('button', { name: 'Exact Direction Approved' })).toBeVisible();

  await settleRender(page);
  const after = await getStatus(page);
  expect(after).toEqual(before);

  await studio.getByRole('button', { name: 'Close Creative Studio' }).click();
  await expect(studio).toBeHidden();
  await expect(page.getByRole('button', { name: 'Window', exact: true })).toBeFocused();
  browserErrors.assertClean();
});
