import { expect, type Page } from '@playwright/test';

export async function expectCompactEngineResult(page: Page) {
  const bar = page.locator('[data-general-image-canvas-result-bar]');
  const photo = page.locator('[data-general-image-reveal]');
  await expect(bar).toBeVisible();
  await expect.poll(async () => {
    const controls = await bar.boundingBox(), frame = await photo.boundingBox();
    return !!controls && !!frame && controls.height <= 44 && (controls.y + controls.height <= frame.y || controls.y >= frame.y + frame.height);
  }).toBe(true);
  const buttons = await bar.getByRole('button').all();
  const positions = await Promise.all(buttons.map(button => button.boundingBox()));
  expect(new Set(positions.map(position => Math.round(position!.y + position!.height / 2))).size).toBe(1);
  for (const button of buttons) {
    expect(await button.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
  }
}
