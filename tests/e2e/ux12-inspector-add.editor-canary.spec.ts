import { expect, test } from '@playwright/test';

import { collectBrowserErrors, openFreshEditor, settleRender } from './helpers';

async function seedInspectorDocument(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const store = module.useEditorStore.getState();
    store.newDocument(320, 180, 'transparent');
    store.setHubOpen(false);
  });
  await settleRender(page);
  await page.getByRole('tab', { name: /^Inspector panel/u }).click();
}

test('Inspector Add picker keeps long results contained at a 360×420 CSS viewport with 200% document CSS zoom', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 360, height: 420 });
  await openFreshEditor(page);
  await seedInspectorDocument(page);
  // Playwright cannot change the browser's page-zoom setting. This exercises the
  // equivalent in-page CSS zoom geometry, including Radix's available-height cap.
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2';
  });

  const effects = page.locator('[data-inspector-primary="effects"]');
  await expect(effects).toBeVisible();
  await effects.getByRole('button', { name: 'Add', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'Search filters and adjustments', exact: true });
  await expect(search).toBeFocused();
  const results = page.locator('[data-add-picker-results="adjustments"]');
  await expect(results).toBeVisible();
  await expect(results).toHaveCSS('overscroll-behavior-y', 'contain');

  const initialPageScroll = await page.evaluate(() => window.scrollY);
  // The picker wraps at both ends. ArrowUp from the first option reaches the
  // final registry entry and must scroll it into this local results viewport.
  await search.press('ArrowUp');
  await expect(search).toBeFocused();
  await expect(page.locator('#adjustment-picker-active-option')).toContainText(/\d+ of \d+/u);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialPageScroll);
  const localReachability = await page.evaluate(() => {
    const results = document.querySelector<HTMLElement>('[data-add-picker-results="adjustments"]');
    const popup = results?.closest<HTMLElement>('[data-gimpshop-focus-layer="true"]');
    const activeOption = popup?.querySelector<HTMLElement>('button[aria-current="true"]');
    const searchControl = popup?.querySelector<HTMLElement>('input[aria-label="Search filters and adjustments"]');
    const importControl = popup?.querySelector<HTMLElement>('[role="button"][aria-label="Import 3D LUT…"], button[aria-label="Import 3D LUT…"]');
    if (!results || !popup || !activeOption || !searchControl || !importControl) throw new Error('Expected the complete Add picker.');
    const rect = (element: HTMLElement) => element.getBoundingClientRect();
    return {
      active: rect(activeOption),
      importControl: rect(importControl),
      popup: rect(popup),
      results: rect(results),
      scrollTop: results.scrollTop,
      search: rect(searchControl),
      viewport: { height: window.innerHeight, width: window.innerWidth },
    };
  });
  expect(localReachability.popup.top).toBeGreaterThanOrEqual(0);
  expect(localReachability.popup.left).toBeGreaterThanOrEqual(0);
  expect(localReachability.popup.bottom).toBeLessThanOrEqual(localReachability.viewport.height);
  expect(localReachability.popup.right).toBeLessThanOrEqual(localReachability.viewport.width);
  expect(localReachability.scrollTop).toBeGreaterThan(0);
  expect(localReachability.active.top).toBeGreaterThanOrEqual(localReachability.results.top);
  expect(localReachability.active.bottom).toBeLessThanOrEqual(localReachability.results.bottom);
  expect(localReachability.search.top).toBeGreaterThanOrEqual(localReachability.popup.top);
  expect(localReachability.search.bottom).toBeLessThanOrEqual(localReachability.popup.bottom);
  expect(localReachability.importControl.top).toBeGreaterThanOrEqual(localReachability.popup.top);
  expect(localReachability.importControl.bottom).toBeLessThanOrEqual(localReachability.popup.bottom);

  await search.fill('Vibrance');
  await expect(page.locator('#adjustment-picker-active-option')).toHaveText(/^Vibrance, 2 of 2\./u);
  await search.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Search filters and adjustments', exact: true })).toBeHidden();
  await expect.poll(() => page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layers.find((layer) => layer.id === module.useEditorStore.getState().activeLayerId)?.effects.at(-1)?.type;
  })).toBe('vibrance');
  browserErrors.assertClean();
});

test('Inspector LUT import blocks groups before the file picker and accepts an adjustment layer', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await seedInspectorDocument(page);
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const store = module.useEditorStore.getState();
    store.addAdjustmentLayer('curves');
    document.querySelector<HTMLInputElement>('input[aria-label="Import 3D LUT"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      document.documentElement.dataset.lutPickerOpened = 'true';
    });
  });

  const effects = page.locator('[data-inspector-primary="effects"]');
  await effects.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Import 3D LUT…', exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-lut-picker-opened')).toBe('true');
  await page.keyboard.press('Escape');

  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    module.useEditorStore.getState().addGroup({ name: 'LUT-blocked group' });
    document.documentElement.dataset.lutPickerOpened = 'false';
  });
  await effects.getByRole('button', { name: 'Add', exact: true }).click();
  const blockedImport = page.getByRole('button', {
    name: 'Import 3D LUT…',
    exact: true,
  });
  await expect(blockedImport).toHaveAttribute('aria-disabled', 'true');
  await blockedImport.focus();
  await expect(blockedImport).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveText('Select a raster or adjustment layer to import a 3D LUT');
  await blockedImport.click();
  await expect(page.locator('html')).toHaveAttribute('data-lut-picker-opened', 'false');
  browserErrors.assertClean();
});
