import { expect, test, type Locator, type Page } from '@playwright/test';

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

const PHONE_WIDTHS = [480, 375] as const;

async function expectWithinViewport(page: Page, locator: Locator, label: string): Promise<void> {
  await expect(locator, label + ' should be visible').toBeVisible();
  const viewport = page.viewportSize();
  const box = await locator.boundingBox();

  expect(viewport, 'Playwright should expose a viewport for ' + label).not.toBeNull();
  expect(box, label + ' should have a layout box').not.toBeNull();

  if (!viewport || !box) {
    return;
  }

  expect(box.width, label + ' should have positive width').toBeGreaterThan(0);
  expect(box.x, label + ' should not start left of the viewport').toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    label + ' should not extend beyond the viewport',
  ).toBeLessThanOrEqual(viewport.width + 1);
}

async function expectResponsiveShellBounded(page: Page): Promise<void> {
  await assertNoViewportOverflow(page);

  const regions: Array<[string, Locator]> = [
    ['app shell', page.locator('.app-chrome')],
    ['tool options', page.locator('section[data-document-state]').first()],
    ['main editor', page.locator('main')],
    ['tool rail', page.locator('aside[aria-label="Editor tools"]')],
    ['canvas workspace', page.locator('#canvas-workspace')],
    ['status bar', page.locator('footer[aria-label="Editor status"]')],
  ];

  for (const [label, locator] of regions) {
    await expectWithinViewport(page, locator, label);
  }
}

async function expectCriticalStatusVisible(page: Page, documentName: string): Promise<void> {
  const status = page.locator('footer[aria-label="Editor status"]');
  const zoom = status.locator('[aria-label^="Viewport zoom "]');
  const saveState = status.locator('[aria-label^="Document save state: "]');

  await expect(status).toContainText(documentName);
  await expectWithinViewport(page, zoom, 'status zoom');
  await expectWithinViewport(page, saveState, 'document save state');
}

async function dispatchPrimaryK(target: Locator, modifier: 'ctrl' | 'meta'): Promise<boolean> {
  return target.evaluate((element, primaryModifier) => element.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    code: 'KeyK',
    ctrlKey: primaryModifier === 'ctrl',
    key: 'k',
    metaKey: primaryModifier === 'meta',
  })), modifier);
}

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

test('Inspector drawer is modal and restores focus after Escape at the narrow breakpoint', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 699, height: 900 });
  await openFreshEditor(page);

  const trigger = page.getByRole('button', { name: 'Open Inspector drawer' });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const drawer = page.getByRole('dialog', { name: 'Inspector' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('[data-narrow-panel-sheet-overlay="true"]')).toBeVisible();
  await assertNoViewportOverflow(page);
  await expect.poll(() => drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  // A modal focus scope must reclaim even a programmatic attempt to focus the
  // skip link outside the drawer, then continue to contain keyboard traversal.
  await page.locator('a[href="#canvas-workspace"]').evaluate((element) => {
    (element as HTMLElement).focus();
  });
  await expect.poll(() => drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  // Put focus on the modal surface itself so Escape exercises the drawer layer,
  // not a transient tooltip layer.
  await drawer.focus();
  await expect(drawer).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
  browserErrors.assertClean();
});

test('phone-width shells keep critical status inside the viewport in Essentials and Pro', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);

  for (const width of PHONE_WIDTHS) {
    await test.step(width.toString() + 'px Essentials empty workspace', async () => {
      await page.setViewportSize({ width, height: 820 });
      await openFreshEditor(page);
      await expect(page.locator('section[data-document-state="empty"]')).toBeVisible();
      await expect(page.locator('footer[data-document-state="empty"]')).toContainText('No document');
      await expectResponsiveShellBounded(page);
    });

    await test.step(width.toString() + 'px Essentials document workspace', async () => {
      await openLayeredSample(page);
      const status = await getStatus(page);

      expect(status.document).not.toBeNull();
      await expectResponsiveShellBounded(page);
      await expectCriticalStatusVisible(page, status.document?.name ?? '');
    });

    await test.step(width.toString() + 'px Pro document workspace', async () => {
      await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
      await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');

      const inspector = page.getByRole('dialog', { name: 'Inspector' });
      if (await inspector.isVisible()) {
        await page.keyboard.press('Escape');
        await expect(inspector).toBeHidden();
      }

      await settleRender(page);
      const status = await getStatus(page);
      expect(status.document).not.toBeNull();
      await expectResponsiveShellBounded(page);
      await expectCriticalStatusVisible(page, status.document?.name ?? '');
    });
  }

  browserErrors.assertClean();
});

test('Cmd and Ctrl K stay with an editable layer search instead of opening Command Center', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 720, height: 900 });
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layerSearch = page.getByRole('searchbox', { name: 'Search layers' });
  const commandCenter = page.locator('[role="dialog"][aria-label="Command center"]');
  await expect(layerSearch).toBeVisible();
  await layerSearch.fill('foreground');

  for (const modifier of ['ctrl', 'meta'] as const) {
    await layerSearch.focus();
    expect(await dispatchPrimaryK(layerSearch, modifier)).toBe(true);
    await expect(commandCenter).toBeHidden();
    await expect(layerSearch).toBeFocused();
    await expect(layerSearch).toHaveValue('foreground');
  }

  // Prove the same global shortcut is live when focus leaves the editable control.
  await page.locator('#canvas-workspace').focus();
  expect(await dispatchPrimaryK(page.locator('#canvas-workspace'), 'ctrl')).toBe(false);
  await expect(commandCenter).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(commandCenter).toBeHidden();
  browserErrors.assertClean();
});
