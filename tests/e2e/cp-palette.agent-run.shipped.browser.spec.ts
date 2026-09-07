import { expect, test, type Locator, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

/**
 * R73 — Search Commands must be operable with the mouse in the artifact a
 * static-host user actually receives.
 *
 * Every palette case in the shipped suite activates a result with the keyboard,
 * so nothing here said the mouse worked. R73 recorded a suspected product defect
 * behind that gap: a real click on a palette result was reported
 * `element is not stable` until the test's budget expired.
 *
 * Instrumented on 2026-09-07, the row R73 clicked is the `aria-disabled="true"`
 * `Duplicate Selected Layers` row, and Playwright's own call log names two
 * different causes in sequence: a few polls of `element is not stable` — the
 * palette's 150 ms entrance animation, which scales the whole dialog — and then
 * `element is not enabled`, forever, because `aria-disabled` on `role="option"`
 * is disabled for Playwright's actionability. The palette is not at fault and is
 * unchanged. The coverage gap was real, and these cases close it on the artifact.
 *
 * Same instrument rules as the rest of the shipped suite: real UI interaction,
 * the unconditional `window.gimpshopAutomation` bridge, and DOM assertions. The
 * runtime helpers are deliberately LOCAL — this file must be provably free of a
 * `/src/**` page import, and its source imports are copy contracts the shipped
 * page never evaluates.
 */

interface ShippedStatus {
  document: { name: string; revision: number } | null;
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  structure: { layerCount: number; maskCount: number };
}

interface ShippedAutomationWindow {
  gimpshopAutomation?: { getStatus: () => ShippedStatus };
}

function collectBrowserErrors(page: Page): { assertClean: () => void } {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', (error) => {
    errors.push('pageerror: ' + error.message);
  });
  return { assertClean: () => expect(errors, errors.join('\n')).toEqual([]) };
}

/** `getStatus` throws while the lazy bridge chunk is absent, so gate on the global first. */
async function awaitAutomationBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => Boolean((window as ShippedAutomationWindow).gimpshopAutomation)), {
      message: 'The shipped automation bridge never appeared on window.',
      timeout: 30_000,
    })
    .toBe(true);
}

async function shippedStatus(page: Page): Promise<ShippedStatus> {
  return page.evaluate(() => {
    const api = (window as ShippedAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.getStatus();
  });
}

async function prepareProLayeredDocument(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await awaitAutomationBridge(page);
  await expect(page.locator('#project-hub')).toBeVisible();
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect.poll(async () => (await shippedStatus(page)).structure.layerCount, { timeout: 30_000 }).toBe(7);
  await expect(page.locator('#project-hub')).toBeHidden();
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
}

/** The visible one of the same-named palette launchers at this viewport. */
function searchCommandsLauncher(page: Page): Locator {
  return page
    .getByRole('button', { name: new RegExp('^Open ' + ASK_ENTRY_COPY.searchTitle + ',') })
    .filter({ visible: true });
}

function searchCommandsDialog(page: Page): Locator {
  return page.getByRole('dialog', { exact: true, name: ASK_ENTRY_COPY.searchTitle });
}

async function openPalette(page: Page): Promise<Locator> {
  const launcher = searchCommandsLauncher(page);
  await expect(launcher).toHaveCount(1);
  await launcher.click();
  const dialog = searchCommandsDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Waits for the surface to actually be visually settled rather than sleeping.
 * Finite CSS animations only: the palette's own 150 ms entrance scales the whole
 * dialog, and a sample taken inside it measures the entrance, not the bug.
 */
async function settlePalette(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => { resolve(); }));
    });
    await document.fonts.ready;
  });
  await expect
    .poll(
      () => page.evaluate(() => new Promise<number>((resolve) => {
        window.requestAnimationFrame(() => {
          resolve(document.getAnimations().filter((animation) => animation.playState === 'running'
            && animation.effect?.getComputedTiming().iterations !== Infinity).length);
        });
      })),
      { message: 'The palette never stopped animating.', timeout: 10_000 },
    )
    .toBe(0);
}

/** Samples across real frames — the absence of movement cannot be awaited. */
async function expectRowRestsUnderPointer(page: Page, row: Locator): Promise<void> {
  await settlePalette(page);
  const resting = await row.boundingBox();
  expect(resting).not.toBeNull();
  for (let frame = 0; frame < 12; frame += 1) {
    await page.evaluate(() => new Promise<void>((resolve) => { window.requestAnimationFrame(() => { resolve(); }); }));
    expect(await row.boundingBox(), 'the hovered result row is still moving').toEqual(resting);
  }
}

test('ships Search Commands rows that a real pointer click can run', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);
  const before = await shippedStatus(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('stamp visible');
  const stamp = dialog.getByRole('option').filter({ hasText: 'Stamp Visible' }).first();
  await expect(stamp).toHaveAttribute('aria-disabled', 'false');

  // The claim this file exists for: a real pointer click on a result row, with
  // the actionability checks left on, in the built artifact.
  await stamp.click();

  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await shippedStatus(page)).structure.layerCount).toBe(before.structure.layerCount + 1);
  expect((await shippedStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);

  // One click, one ordinary reversible native command.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await shippedStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  errors.assertClean();
});

test('ships a Search Commands list whose rows rest under the pointer, above and below the fold', async ({ page }) => {
  // Hovering a row makes it active and the active row is scrolled into view, so a
  // row the list must SCROLL to reach is where a hover / scroll-into-view fight
  // would show up. It does not, in the artifact either: the row settles under the
  // cursor and stays, and then passes every actionability check.
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('layer');
  const rows = dialog.locator('li[role="option"][aria-disabled="false"]');
  await expect.poll(() => rows.count()).toBeGreaterThan(12);

  const deep = rows.nth(11);
  await deep.scrollIntoViewIfNeeded();
  await deep.hover();
  await expect(deep).toHaveAttribute('data-active', 'true');
  await expectRowRestsUnderPointer(page, deep);

  // A trial click runs every actionability check — visible, stable, enabled,
  // receives events — and dispatches nothing, so the row is proven clickable
  // without gambling on which command a ranked row happens to be.
  await deep.click({ trial: true });

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});

test('ships an honest disabled Search Commands row that a real pointer press cannot run', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);
  const before = await shippedStatus(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('duplicate selected layers');
  const blocked = dialog.getByRole('option').filter({ hasText: 'Duplicate Selected Layers' }).first();
  await expect(blocked).toHaveAttribute('aria-disabled', 'true');
  await expect(blocked).toContainText('Select multiple layers');

  // An `aria-disabled` option is disabled for Playwright's actionability, so
  // `click()` would wait on "enabled" and prove nothing about the product.
  // Drive real pointer input at the row's own centre instead — the gesture a
  // person makes — and require the honest label to survive it.
  const box = await blocked.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(blocked).toHaveAttribute('data-active', 'true');
    await expectRowRestsUnderPointer(page, blocked);
    await page.mouse.down();
    await page.mouse.up();
  }

  await expect(dialog).toBeVisible();
  expect(await shippedStatus(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});

