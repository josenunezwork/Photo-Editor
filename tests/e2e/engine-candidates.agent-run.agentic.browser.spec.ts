import { test } from '@playwright/test';
import { exerciseEngineCandidates } from './engine-candidates-fixtures';
for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`human image choices, cost, keyboard, Keep and Undo at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await exerciseEngineCandidates(page);
  });
}
