import { expect, test } from '@playwright/test';

import {
  assertNoViewportOverflow,
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

test('Essentials and Pro stay usable without viewport overflow at a narrow desktop width', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await assertNoViewportOverflow(page);

  await openLayeredSample(page);
  const essentials = await canvasArtifact(page, testInfo, 'narrow-essentials');
  expect((await getStatus(page)).experienceMode).toBe('essentials');
  await assertNoViewportOverflow(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await settleRender(page);
  const pro = await canvasArtifact(page, testInfo, 'narrow-pro');

  expectCanvasArtifactsEqual(pro, essentials);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});
