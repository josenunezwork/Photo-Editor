import { expect, test } from '@playwright/test';

import { collectBrowserErrors, openFreshEditor } from './helpers';

test('Open exposes the native file-import entry without browser errors', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const open = page.getByRole('button', { name: /open/i }).first();
  await expect(open).toBeVisible();
  await expect(open).toBeEnabled();

  browserErrors.assertClean();
});
