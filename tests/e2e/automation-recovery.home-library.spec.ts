import { expect, test, type Locator, type Page } from '@playwright/test';

import { assertNoViewportOverflow, collectBrowserErrors, openFreshEditor, openLayeredSample } from './helpers';

type EditorStoreModule = {
  useEditorStore: {
    getState: () => {
      acquireDocumentIsolation: (documentId: string) => unknown;
      document: { id: string } | null;
      quarantineDocumentIsolation: (token: unknown, reason: 'restore-integrity-failed') => void;
    };
  };
};

async function quarantineOpenDocument(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editorStore = await import('/src/state/editorStore.ts') as unknown as EditorStoreModule;
    const state = editorStore.useEditorStore.getState();
    const document = state.document;

    if (!document) {
      throw new Error('The layered sample was not available for the recovery check.');
    }

    const token = state.acquireDocumentIsolation(document.id);
    state.quarantineDocumentIsolation(token, 'restore-integrity-failed');
  });
}

async function expectFocus(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeFocused();
}

async function computedZIndex(locator: Locator): Promise<number> {
  return locator.evaluate((element) => Number.parseInt(window.getComputedStyle(element).zIndex, 10));
}

async function expectInViewport(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const visibility = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      bottom: rect.bottom,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
      visible: rect.width > 0
        && rect.height > 0
        && rect.left >= 0
        && rect.top >= 0
        && rect.right <= window.innerWidth
        && rect.bottom <= window.innerHeight,
      width: rect.width,
    };
  });
  expect(visibility.visible, JSON.stringify(visibility)).toBe(true);
}

async function expectVisibleInViewport(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const visible = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0
      && rect.height > 0
      && rect.right > 0
      && rect.bottom > 0
      && rect.left < window.innerWidth
      && rect.top < window.innerHeight;
  });
  expect(visible).toBe(true);
}

async function recoveryOverlay(page: Page, dialog: Locator): Promise<Locator> {
  const overlayIndex = await dialog.evaluate((surface) => {
    const surfaceZIndex = window.getComputedStyle(surface).zIndex;
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('[data-state="open"]'));
    return candidates.findIndex((candidate) => (
      candidate !== surface
      && candidate.classList.contains('inset-0')
      && window.getComputedStyle(candidate).zIndex === surfaceZIndex
    ));
  });
  expect(overlayIndex).toBeGreaterThanOrEqual(0);
  const candidates = page.locator('[data-state="open"]');
  return candidates.nth(overlayIndex);
}

test.describe('automation quarantine recovery', () => {
  test('keeps an operator in a non-dismissible, reload-only recovery flow', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);

    const jobsLauncher = page.getByRole('button', { name: /Open automation jobs/ });
    await expect(jobsLauncher).toBeVisible();
    await jobsLauncher.click();
    const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
    await expect(jobs).toBeVisible();

    await quarantineOpenDocument(page);

    const recovery = page.getByRole('alertdialog', { name: 'Automation Recovery Required' });
    const reload = recovery.getByRole('button', { name: 'Reload GIMPshop Web…' });
    await expect(recovery).toBeVisible();
    await expect(recovery).toHaveAttribute('aria-describedby', /.+/);
    await expect(recovery).toContainText('could not verify that the automation restored safely');
    await expect(recovery).toContainText('Editing remains blocked');
    await expect(jobs).toHaveCount(0);
    // `data-automation-workspace-host` stopped being a surface marker: the
    // keymap-boundary fix reuses it on always-mounted chrome (the Pro dock's
    // split handle, the Agent workspace resize handle), so "count 0" became
    // unsatisfiable without meaning any automation surface survived. Assert
    // the actual automation surfaces are torn down instead.
    await expect(page.locator('[data-agent-run-presentation]')).toHaveCount(0);
    await expect(page.locator('[data-agent-workspace-column]')).toHaveCount(0);
    await expectFocus(page, reload);
    const desktopRecoveryBox = await recovery.boundingBox();
    expect(desktopRecoveryBox, 'Recovery surface should have a measurable desktop box.').not.toBeNull();
    expect(desktopRecoveryBox?.width).toBeLessThanOrEqual(420);

    const outerOverlay = await recoveryOverlay(page, recovery);
    const recoveryZIndex = await computedZIndex(recovery);
    const outerOverlayZIndex = await computedZIndex(outerOverlay);
    expect(recoveryZIndex).toBeGreaterThan(50);
    expect(outerOverlayZIndex).toBeGreaterThan(50);

    await page.keyboard.press('Escape');
    await expect(recovery).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(recovery).toBeVisible();

    await page.keyboard.press('Tab');
    await expectFocus(page, reload);
    await page.keyboard.press('Shift+Tab');
    await expectFocus(page, reload);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.locator('html').evaluate((element) => { (element as HTMLElement).style.zoom = '200%'; });
    await expectInViewport(recovery);
    await assertNoViewportOverflow(page);
    for (const button of await recovery.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box, 'Recovery controls should have a measurable box.').not.toBeNull();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    await reload.click();
    const confirmation = page.getByRole('alertdialog', { name: 'Reload GIMPshop Web?' });
    const stayBlocked = confirmation.getByRole('button', { name: 'Stay Blocked' });
    await expect(confirmation).toBeVisible();
    await expectFocus(page, stayBlocked);
    await expect(confirmation).toContainText('may discard unsaved work');
    await expect(confirmation).toContainText('restarts GIMPshop Web');
    await expect(confirmation).toContainText('If you stay, this browser session remains open but editing remains blocked.');

    const confirmationOverlay = await recoveryOverlay(page, confirmation);
    expect(await computedZIndex(confirmation)).toBeGreaterThan(recoveryZIndex);
    expect(await computedZIndex(confirmationOverlay)).toBeGreaterThan(outerOverlayZIndex);
    await expectInViewport(confirmation);
    await expectVisibleInViewport(confirmationOverlay);
    for (const button of await confirmation.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box, 'Confirmation controls should have a measurable box.').not.toBeNull();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    await stayBlocked.click();
    await expect(confirmation).toHaveCount(0);
    await expect(recovery).toBeVisible();
    await expectFocus(page, reload);

    await reload.click();
    const navigated = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
    await page.getByRole('alertdialog', { name: 'Reload GIMPshop Web?' }).getByRole('button', { name: 'Reload GIMPshop Web' }).click({ noWaitAfter: true });
    await navigated;
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(() => page.evaluate(() => {
      const entries = performance.getEntriesByType('navigation');
      return (entries.at(-1) as PerformanceNavigationTiming | undefined)?.type ?? null;
    })).toBe('reload');
    await expect(page.locator('#canvas-workspace')).toBeVisible();
    await expect(page.getByRole('alertdialog', { name: 'Automation Recovery Required' })).toHaveCount(0);
    await expect(page.locator('[data-automation-workspace-host="true"]')).toHaveCount(1);
    errors.assertClean();
  });
});
