import { expect, test, type Page } from '@playwright/test';

import {
  ADJUSTMENT_PICKER_ACTIVE_OPTION_ID,
  LUT_IMPORT_ACTION_LABEL,
  LUT_IMPORT_INPUT_LABEL,
  LUT_IMPORT_UNAVAILABLE_TOOLTIP,
} from '@/ui/panels/properties/addPickerCopy';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

async function seedInspectorDocument(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }).click();
  await expect.poll(async () => {
    const document = (await getStatus(page)).document;
    return document ? document.width.toString() + 'x' + document.height.toString() : null;
  }).toBe('1600x1000');
  await settleRender(page);

  const drawerTrigger = page.getByRole('button', { name: 'Open Inspector drawer' });
  if (await drawerTrigger.isVisible()) {
    await drawerTrigger.click();
    const drawer = page.getByRole('dialog', { name: 'Inspector' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('tab', { name: /^Inspector panel/u }).click();
    return;
  }

  await page.getByRole('tab', { name: /^Inspector panel/u }).click();
}

async function assertAddPickerGeometry(
  page: Page,
  viewport: { height: number; width: number },
  documentCssZoom: number,
): Promise<void> {
  await page.setViewportSize(viewport);
  await openFreshEditor(page);
  await seedInspectorDocument(page);
  if (documentCssZoom !== 1) {
    // Playwright cannot change browser page zoom. This explicitly tests only
    // in-page CSS zoom geometry and Radix's available-height cap.
    await page.evaluate((zoom) => {
      document.documentElement.style.zoom = zoom.toString();
    }, documentCssZoom);
  }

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
  await expect(page.locator('#' + ADJUSTMENT_PICKER_ACTIVE_OPTION_ID)).toContainText(/\d+ of \d+/u);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialPageScroll);
  const localReachability = await page.evaluate(({ actionLabel }) => {
    const results = document.querySelector<HTMLElement>('[data-add-picker-results="adjustments"]');
    const popup = results?.closest<HTMLElement>('[data-gimpshop-focus-layer="true"]');
    const activeOption = popup?.querySelector<HTMLElement>('button[aria-current="true"]');
    const searchControl = popup?.querySelector<HTMLElement>('input[aria-label="Search filters and adjustments"]');
    const importCandidates = popup ? [...popup.querySelectorAll<HTMLElement>('[aria-label]')] : [];
    const importControl = importCandidates.find((element) => element.getAttribute('aria-label') === actionLabel);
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
  }, { actionLabel: LUT_IMPORT_ACTION_LABEL });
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
  await expect(page.locator('#' + ADJUSTMENT_PICKER_ACTIVE_OPTION_ID)).toHaveText(/^Vibrance, 2 of 2\./u);
  await search.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Search filters and adjustments', exact: true })).toBeHidden();
  await expect.poll(() => page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layers.find((layer) => layer.id === module.useEditorStore.getState().activeLayerId)?.effects.at(-1)?.type;
  })).toBe('vibrance');
}

test('Inspector Add picker contains its long list in a 360×420 narrow viewport', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await assertAddPickerGeometry(page, { height: 420, width: 360 }, 1);
  browserErrors.assertClean();
});

test('Inspector Add picker contains its long list with 200% document CSS zoom', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await assertAddPickerGeometry(page, { height: 840, width: 720 }, 2);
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
  });

  const effects = page.locator('[data-inspector-primary="effects"]');
  await effects.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel(LUT_IMPORT_INPUT_LABEL, { exact: true }).evaluate((input) => {
    input.addEventListener('click', (event) => {
      event.preventDefault();
      document.documentElement.dataset.lutPickerOpened = 'true';
    });
  });
  await page.getByRole('button', { name: LUT_IMPORT_ACTION_LABEL, exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-lut-picker-opened')).toBe('true');
  await page.keyboard.press('Escape');

  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    module.useEditorStore.getState().addGroup({ name: 'LUT-blocked group' });
    document.documentElement.dataset.lutPickerOpened = 'false';
  });
  await effects.getByRole('button', { name: 'Add', exact: true }).click();
  const blockedImport = page.getByRole('button', {
    name: LUT_IMPORT_ACTION_LABEL,
    exact: true,
  });
  await expect(blockedImport).toHaveAttribute('aria-disabled', 'true');
  await blockedImport.focus();
  await expect(blockedImport).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveText(LUT_IMPORT_UNAVAILABLE_TOOLTIP);
  await blockedImport.click();
  await expect(page.locator('html')).toHaveAttribute('data-lut-picker-opened', 'false');
  browserErrors.assertClean();
});
