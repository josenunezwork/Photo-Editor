import { PNG } from 'pngjs';
import { expect, test } from '@playwright/test';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { readCcDocument } from './cc-fixtures';
import { openPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask visibly explains an empty transparent-layer background refusal at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    const image = new PNG({ width: 80, height: 60 });
    image.data.fill(0);
    await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
      name: 'Empty transparent source.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
    });
    await expect.poll(async () => (await readCcDocument(page))?.width).toBe(80);
    const original = await readCcDocument(page);
    const host = await openPublicAsk(page);
    await host.locator('[data-ask-composer="true"]').fill('blur the background');
    await expect(host.locator('form button[type="submit"]')).toBeEnabled();
    await host.locator('[data-ask-composer="true"]').press('Enter');
    const status = host.getByRole('status').filter({ hasText: SUBJECT_BACKGROUND_REFUSAL_COPY.translucent });
    await expect(status).toContainText(SUBJECT_BACKGROUND_REFUSAL_COPY.translucent);
    await expect(status).not.toHaveClass(/sr-only/u);
    await expect(status).toBeInViewport();
    await expect(host.locator('[data-ask-reply="true"]')).toHaveCount(0);
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
    expect(await readCcDocument(page)).toEqual(original);
    errors.assertClean();
  });
}

test('Ask admits a single-layer cutout PNG on-device and drafts pure white background before Keep', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  const image = new PNG({ width: 80, height: 60 });
  for (let y = 0; y < 60; y += 1) {
    for (let x = 0; x < 80; x += 1) {
      const i = (y * 80 + x) * 4;
      const inside = x >= 20 && x < 60 && y >= 10 && y < 50;
      image.data[i] = inside ? 36 : 255;
      image.data[i + 1] = inside ? 92 : 0;
      image.data[i + 2] = inside ? 168 : 0;
      image.data[i + 3] = inside ? 255 : 0;
    }
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
    name: 'Cutout product.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
  });
  await expect.poll(async () => (await readCcDocument(page))?.width).toBe(80);
  const original = await readCcDocument(page);
  const host = await openPublicAsk(page);
  await host.locator('[data-ask-composer="true"]').fill('make the background pure white');
  await expect(host.locator('form button[type="submit"]')).toBeEnabled();
  await host.locator('[data-ask-composer="true"]').press('Enter');
  const keepButton = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keepButton).toBeVisible();
  await expect(keepButton).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(original);
  await keepButton.click();
  await expect.poll(async () => (await readCcDocument(page))?.revision).toBe((original?.revision ?? 0) + 1);
  errors.assertClean();
});
