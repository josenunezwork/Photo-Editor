import { expect, test, type Locator, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

import {
  assertNoViewportOverflow,
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  expectHitTarget,
  getStatus,
  libraryApi,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

const PHONE_WIDTHS = [480, 375] as const;

async function expectWithinViewport(
  page: Page,
  locator: Locator,
  label: string,
): Promise<void> {
  await expect(locator, label + ' should be visible').toBeVisible();
  const viewport = page.viewportSize();
  const box = await locator.boundingBox();

  expect(
    viewport,
    'Playwright should expose a viewport for ' + label,
  ).not.toBeNull();
  expect(box, label + ' should have a layout box').not.toBeNull();

  if (!viewport || !box) {
    return;
  }

  expect(box.width, label + ' should have positive width').toBeGreaterThan(0);
  expect(
    box.x,
    label + ' should not start left of the viewport',
  ).toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    label + ' should not extend beyond the viewport',
  ).toBeLessThanOrEqual(viewport.width + 1);
}

// The shell renders two distinct bounded surfaces: the editor (Toolbar / tool
// options / tool rail / status bar around the canvas) and the IMP8 Project Hub
// (a full-bleed sibling of the WebGL canvas inside #canvas-workspace, with the
// editor chrome hidden). Each has its own region list.
type ShellMode = 'editor' | 'hub';

async function expectResponsiveShellBounded(
  page: Page,
  mode: ShellMode,
): Promise<void> {
  await assertNoViewportOverflow(page);

  const regions: Array<[string, Locator]> =
    mode === 'hub'
      ? [
          // Hub mode: Toolbar / ToolOptionsBar / StatusBar are intentionally
          // hidden (AppShell hides them like zenMode), so only the persistent
          // shell, main, workspace, and the hub layer itself are bounded.
          ['app shell', page.locator('.app-chrome')],
          ['main editor', page.locator('main')],
          ['canvas workspace', page.locator('#canvas-workspace')],
          ['project hub', page.locator('#project-hub')],
        ]
      : [
          ['app shell', page.locator('.app-chrome')],
          [
            'tool options',
            page.locator('section[data-document-state]').first(),
          ],
          ['main editor', page.locator('main')],
          ['tool rail', page.locator('aside[aria-label="Editor tools"]')],
          ['canvas workspace', page.locator('#canvas-workspace')],
          ['status bar', page.locator('footer[aria-label="Editor status"]')],
        ];

  for (const [label, locator] of regions) {
    await expectWithinViewport(page, locator, label);
  }

  if (mode === 'hub') {
    // Below `sm` (640px) the hub nav rail collapses to a horizontal segmented
    // row while the vertical rail is hidden. Assert the collapse so the
    // narrow-width hub layout stays bounded and the wide rail is not what is on
    // screen at phone widths. IMP10 unified the rail to `aria-current` on both
    // breakpoints and DROPPED `role="tablist"` on mobile, so the segmented row is
    // now a plain labelled `div` (the wide rail stays the only `nav` with the
    // label, keeping the two selectors unambiguous).
    const viewport = page.viewportSize();
    if (viewport && viewport.width < 640) {
      const segmentedRail = page.locator(
        'div[aria-label="Project Hub sections"]',
      );
      await expectWithinViewport(
        page,
        segmentedRail,
        'hub section rail (segmented)',
      );
      await expect(
        page.locator('nav[aria-label="Project Hub sections"]'),
        'the wide hub nav rail should collapse below sm',
      ).toBeHidden();
    }
  }
}

async function expectCriticalStatusVisible(
  page: Page,
  documentName: string,
): Promise<void> {
  const status = page.locator('footer[aria-label="Editor status"]');
  const zoom = status.locator('[aria-label^="Viewport zoom "]');
  const saveState = status.locator('[aria-label^="Document save state: "]');

  await expect(status).toContainText(documentName);
  await expectWithinViewport(page, zoom, 'status zoom');
  await expectWithinViewport(page, saveState, 'document save state');
}

async function dispatchPrimaryK(
  target: Locator,
  modifier: 'ctrl' | 'meta',
): Promise<boolean> {
  return target.evaluate(
    (element, primaryModifier) =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          code: 'KeyK',
          ctrlKey: primaryModifier === 'ctrl',
          key: 'k',
          metaKey: primaryModifier === 'meta',
        }),
      ),
    modifier,
  );
}

test('Essentials and Pro stay usable without viewport overflow at a narrow desktop width', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await assertNoViewportOverflow(page);

  await openLayeredSample(page);
  const essentials = await canvasArtifact(page, testInfo, 'narrow-essentials');
  expect((await getStatus(page)).experienceMode).toBe('essentials');
  await assertNoViewportOverflow(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect
    .poll(async () => (await getStatus(page)).experienceMode)
    .toBe('pro');
  await settleRender(page);
  const pro = await canvasArtifact(page, testInfo, 'narrow-pro');

  expectCanvasArtifactsEqual(pro, essentials);
  await assertNoViewportOverflow(page);
  browserErrors.assertClean();
});

test('Inspector drawer contains focus, supports portaled controls, and restores focus after Escape at the narrow breakpoint', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 699, height: 900 });
  await openFreshEditor(page);
  // The Inspector drawer trigger is editor chrome (hidden while the hub is open),
  // so enter the editor with a document before the narrow-panel drawer exists.
  await openLayeredSample(page);

  const trigger = page.getByRole('button', { name: 'Open Inspector drawer' });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const drawer = page.getByRole('dialog', { name: 'Inspector' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute('aria-modal', 'true');
  await expect(
    page.locator('[data-narrow-panel-sheet-overlay="open"]'),
  ).toBeVisible();
  await assertNoViewportOverflow(page);
  await expect
    .poll(() =>
      drawer.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  // A modal focus scope must reclaim even a programmatic attempt to focus the
  // skip link outside the drawer, then continue to contain keyboard traversal.
  await page.locator('a[href="#canvas-workspace"]').evaluate((element) => {
    (element as HTMLElement).focus();
  });
  await expect
    .poll(() =>
      drawer.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  const closeDrawer = drawer.getByRole('button', {
    name: 'Close Inspector drawer',
  });
  await closeDrawer.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(closeDrawer).not.toBeFocused();
  await expect
    .poll(() =>
      drawer.evaluate(
        (element) =>
          element.contains(document.activeElement) &&
          document.activeElement !== element,
      ),
    )
    .toBe(true);
  await page.keyboard.press('Tab');
  await expect(closeDrawer).toBeFocused();

  const blendMode = drawer.getByRole('combobox', {
    name: /Blend mode for layer/,
  });
  await blendMode.click();
  const blendListbox = page.getByRole('listbox');
  await expect(blendListbox).toBeVisible();
  await expect(blendListbox).toHaveAttribute(
    'data-gimpshop-focus-layer',
    'true',
  );
  await expect
    .poll(() =>
      blendListbox.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() =>
      blendListbox.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  // Apply the keyboard-highlighted blend choice; Radix must close the portal
  // and return focus to its trigger without the drawer reclaiming it.
  await page.keyboard.press('Enter');
  await expect(blendMode).toBeFocused();

  await drawer.getByRole('tab', { name: /^Inspector panel/ }).click();
  const fontBrowser = drawer.getByRole('button', { name: /^Font:/ });
  await fontBrowser.click();
  const fontSearch = page.getByRole('searchbox', {
    name: 'Search font families',
  });
  await expect(fontSearch).toBeFocused();
  await expect(
    fontSearch.locator('xpath=ancestor::*[@data-gimpshop-focus-layer="true"]'),
  ).toHaveAttribute('data-state', 'open');
  await fontSearch.fill('mono');
  await expect(fontSearch).toHaveValue('mono');
  await page.keyboard.press('Escape');
  await expect(fontBrowser).toBeFocused();

  await drawer.getByRole('tab', { name: /^Layers panel/ }).click();

  await drawer.getByRole('button', { name: 'Add raster layer' }).click();
  const addMask = drawer.getByRole('button', {
    name: /Add layer mask to/,
  });
  await expect(addMask).toBeEnabled();
  await addMask.click();
  const maskMenu = page.getByRole('menu');
  await expect(maskMenu).toBeVisible();
  await expect(maskMenu).toHaveAttribute(
    'data-gimpshop-focus-layer',
    'true',
  );
  await expect
    .poll(() =>
      maskMenu.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() =>
      maskMenu.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(addMask).toBeFocused();

  const activeLayerName = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    const active = current?.layers.find(
      (layer) => layer.id === current.activeLayerId,
    );
    if (!active) throw new Error('Active layer unavailable for context menu.');
    return active.name;
  });
  const activeLayerButton = drawer.getByRole('button', {
    exact: true,
    name: activeLayerName,
  });
  await activeLayerButton.focus();
  await activeLayerButton.click({ button: 'right' });
  const layerContextMenu = page.getByRole('menu');
  await expect(layerContextMenu).toBeVisible();
  await expect(layerContextMenu).toHaveAttribute(
    'data-gimpshop-focus-layer',
    'true',
  );
  await expect
    .poll(() =>
      layerContextMenu.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() =>
      layerContextMenu.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(activeLayerButton).toBeFocused();

  // Put focus on the modal surface itself so Escape exercises the drawer layer,
  // not a transient tooltip layer.
  await drawer.focus();
  await expect(drawer).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
  browserErrors.assertClean();
});

test('phone-width shells keep critical status inside the viewport in Essentials and Pro', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);

  for (const width of PHONE_WIDTHS) {
    await test.step(width.toString() + 'px Project Hub landing', async () => {
      // The no-document landing is now the Project Hub (closing the last tab
      // returns here — an empty editor state no longer exists). Its intent is
      // unchanged: the no-document surface must render bounded at phone widths.
      await page.setViewportSize({ width, height: 820 });
      await openFreshEditor(page);
      await expectResponsiveShellBounded(page, 'hub');
    });

    await test.step(
      width.toString() + 'px Essentials document workspace',
      async () => {
        await openLayeredSample(page);
        const status = await getStatus(page);

        expect(status.document).not.toBeNull();
        await expectResponsiveShellBounded(page, 'editor');
        await expectCriticalStatusVisible(page, status.document?.name ?? '');
      },
    );

    await test.step(
      width.toString() + 'px Pro document workspace',
      async () => {
        await page
          .getByRole('button', { name: /Switch to Pro workspace/ })
          .click();
        await expect(page.locator('html')).toHaveAttribute(
          'data-experience',
          'pro',
        );
        await expect
          .poll(async () => (await getStatus(page)).experienceMode)
          .toBe('pro');

        const inspector = page.getByRole('dialog', { name: 'Inspector' });
        if (await inspector.isVisible()) {
          await page.keyboard.press('Escape');
          await expect(inspector).toBeHidden();
        }

        await settleRender(page);
        const status = await getStatus(page);
        expect(status.document).not.toBeNull();
        await expectResponsiveShellBounded(page, 'editor');
        await expectCriticalStatusVisible(page, status.document?.name ?? '');
      },
    );
  }

  browserErrors.assertClean();
});

/**
 * D5-2 — `<main>` is the positioned ancestor of both floating dock buttons and
 * the document tab strip is its first row, so a `top-3` wrapper put a
 * `min-h-11` trigger's lower half over the strip at `z-30`. Visibility could
 * never see it: the New-tab button stayed perfectly visible while a press at
 * its own centre landed on the floating button above it. `expectHitTarget` is
 * the assertion that can, and it is asserted for BOTH controls so the repair
 * cannot be "solved" by moving the floating button somewhere unpressable.
 */
test('the floating dock buttons never take a press meant for the document tab strip', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 699, height: 900 });
  await openFreshEditor(page);
  // The strip and both buttons are editor chrome, hidden while the hub is open.
  await openLayeredSample(page);

  const newTab = page.getByRole('button', {
    exact: true,
    name: 'Create a new blank document tab',
  });

  // Narrow: the Inspector drawer trigger is the tallest of the three wrappers,
  // so it is the one that reached furthest down over the 32 px strip.
  for (const width of [699, 480, 375]) {
    await test.step(width.toString() + 'px narrow Inspector trigger', async () => {
      await page.setViewportSize({ width, height: 900 });
      const trigger = page.getByRole('button', {
        exact: true,
        name: 'Open Inspector drawer',
      });
      await expect(trigger).toBeVisible();
      await settleRender(page);
      await expectHitTarget(newTab);
      await expectHitTarget(trigger);
    });
  }

  // Desktop with the dock hidden: the restore button takes the same corner.
  // Driven by command id rather than by menu route, because the menu tree is
  // being renested elsewhere in this round and the id is the stable contract.
  await test.step('1280px Show panels restore button', async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await libraryApi(page).runEditorCommand('editor.view.toggle-panels');
    const restore = page.getByRole('button', { exact: true, name: 'Show panels' });
    await expect(restore).toBeVisible();
    await settleRender(page);
    await expectHitTarget(newTab);
    await expectHitTarget(restore);
  });

  browserErrors.assertClean();
});

test('Cmd and Ctrl K stay with an editable layer search instead of opening Command Center', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 720, height: 900 });
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layerSearch = page.getByRole('searchbox', { name: 'Search layers' });
  // CP17 renamed the palette's public identity to Search Commands; import it
  // rather than pinning the retired literal, which matched nothing and let the
  // negative half of this canary pass vacuously.
  const commandCenter = page.getByRole('dialog', {
    name: ASK_ENTRY_COPY.searchTitle,
    exact: true,
  });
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
  expect(
    await dispatchPrimaryK(page.locator('#canvas-workspace'), 'ctrl'),
  ).toBe(false);
  await expect(commandCenter).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(commandCenter).toBeHidden();
  browserErrors.assertClean();
});
