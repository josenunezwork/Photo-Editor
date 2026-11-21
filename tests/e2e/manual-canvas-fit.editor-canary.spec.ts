import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { expectStableAcrossFrames, getStatus, mainCanvas, openFreshEditor, type CanaryStatus } from './helpers';

const IMAGE_SIZE = 1000;
const LOGO_X = 867;
const LOGO_ROWS = [942, 973];

function cornerLogoPhoto() {
  const photo = new PNG({ width: IMAGE_SIZE, height: IMAGE_SIZE });
  photo.data.fill(255);
  for (const row of LOGO_ROWS) {
    for (let y = row - 3; y <= row + 3; y += 1) {
      for (let x = 860; x <= 968; x += 1) {
        const offset = (y * IMAGE_SIZE + x) * 4;
        photo.data.fill(32, offset, offset + 3);
      }
    }
  }
  return { name: 'Corner logo.png', mimeType: 'image/png', buffer: PNG.sync.write(photo) };
}

async function expectClearLogo(page: Page) {
  const { viewport } = await getStatus(page);
  const canvas = mainCanvas(page);
  const { x, y } = (await canvas.boundingBox())!;
  const seat = (await page.locator('[data-contextual-action-seat]').boundingBox())!;
  const photoBottom = y + viewport.panY + IMAGE_SIZE * viewport.zoom;
  expect(seat.y - photoBottom, 'the entire photo clears the reserved row').toBeGreaterThanOrEqual(7);

  for (const row of LOGO_ROWS) {
    const point = { x: x + viewport.panX + LOGO_X * viewport.zoom, y: y + viewport.panY + row * viewport.zoom };
    await page.mouse.move(point.x, point.y);
    expect(await canvas.evaluate((element, { x, y }) => document.elementFromPoint(x, y) === element, point),
      `the canvas takes the pointer on logo line ${row}`).toBe(true);
  }
}

async function expectFixedViewport(page: Page, viewport: CanaryStatus['viewport']) {
  await expectStableAcrossFrames(page, async () => (await getStatus(page)).viewport, { frames: 3 });
  expect((await getStatus(page)).viewport).toEqual(viewport);
}

for (const screen of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Fit keeps the corner logo reachable at ${screen.width} × ${screen.height}`, async ({ page }) => {
    await page.setViewportSize(screen);
    await openFreshEditor(page);
    await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles(cornerLogoPhoto());
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(IMAGE_SIZE);
    const hide = page.getByRole('button', { name: 'Hide contextual actions', exact: true });
    const show = page.getByRole('button', { name: /^Show contextual actions,/ });
    await expect(hide).toBeVisible();
    const initial = await getStatus(page);

    await page.getByRole('button', { name: 'Actual size, 100%', exact: true }).click();
    await page.getByRole('button', { name: 'Fit on screen', exact: true }).click();
    await expectClearLogo(page);
    const fitted = (await getStatus(page)).viewport;

    await hide.click();
    await expect(show).toBeFocused();
    await expectClearLogo(page);
    await expectFixedViewport(page, fitted);
    await show.press('Enter');
    await expect(hide).toBeFocused();
    await expectClearLogo(page);
    await expectFixedViewport(page, fitted);

    await page.getByRole('button', { name: 'Actual size, 100%', exact: true }).click();
    const canvas = (await mainCanvas(page).boundingBox())!;
    const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
    const centered = (await getStatus(page)).viewport;
    await page.mouse.move(center.x, center.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(center.x + 48, center.y - 32, { steps: 4 });
    await page.mouse.up({ button: 'middle' });
    const manual = (await getStatus(page)).viewport;
    expect(manual).toEqual({ zoom: 1, panX: centered.panX + 48, panY: centered.panY - 32 });

    await page.getByRole('button', { name: /^Crop tool,/ }).click();
    await expect(hide).toBeHidden();
    await expectFixedViewport(page, manual);
    await page.getByRole('button', { name: /^Move tool,/ }).click();
    await expect(hide).toBeVisible();
    await expectFixedViewport(page, manual);
    const after = await getStatus(page);
    expect(after.history).toEqual(initial.history);
    expect(after.document).toEqual(initial.document);
  });
}
