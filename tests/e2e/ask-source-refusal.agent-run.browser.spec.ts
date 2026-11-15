import { PNG } from 'pngjs';
import { expect, test } from '@playwright/test';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { readCcDocument } from './cc-fixtures';
import { openPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask visibly explains a transparent-photo background refusal at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    const image = new PNG({ width: 80, height: 60 });
    image.data.fill(200);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = i < image.data.length / 2 ? 255 : 128;
    await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
      name: 'Transparent source.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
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
