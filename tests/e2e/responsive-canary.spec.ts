import { expect, test, type Locator, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { getBlendModeDefinition } from '@/engine/blendModes';
import { TOOLBAR_COPY } from '@/ui/layout/toolbarCopy';
import { LAYER_FIND_TOOLS_COPY } from '@/ui/panels/layerFindTools';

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

/**
 * Ceiling for a blend-mode preview or apply to composite on software GL. The
 * Inspector's blend Select previews the highlighted option on the canvas
 * (`src/ui/panels/LayersPanel.tsx`, `preview` → `previewLayerBlendMode`), so
 * an ArrowDown that highlights Dissolve is a full 7-layer composite. CI run
 * 35208424979 (two cores, SwiftShader WebGL2): the ArrowDown lands at 25.39 s,
 * the very first predicate evaluate starts at 25.41 s and has not returned at
 * 35.41 s — "Timeout 10000ms exceeded while waiting on the predicate" is the
 * message Playwright prints only when NO predicate result ever arrived; the
 * trace has no frame, console line or action after 25.60 s, the failure
 * screenshot never captured, and the accessibility snapshot taken once the
 * renderer answered shows `option "Dissolve" [active]` inside the listbox, so
 * the predicate was true and only late. Sized like `DOCUMENT_OPEN_TIMEOUT_MS`
 * in `helpers.ts`; the assertions are unchanged.
 */
const BLEND_PREVIEW_COMPOSITE_TIMEOUT_MS = 60_000;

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
  // Each fact is shown once: the zoom in the canvas view bar, the document name on its tab and
  // the save state in the status bar.
  const status = page.locator('footer[aria-label="Editor status"]');
  const zoom = page.getByRole('textbox', { name: 'Canvas zoom percentage' });
  const documentTab = page.locator('[data-document-tab-active="true"]').getByRole('tab');
  const saveState = status.getByRole('button', { name: /^Document save state: / });

  await expect(documentTab).toContainText(documentName);
  await expectWithinViewport(page, zoom, 'view bar zoom');
  await expectWithinViewport(page, documentTab, 'active document tab');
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
  // UX8: `openLayeredSample` now gates on `[data-document-state="ready"]` itself
  // (the chrome-chunk window this case first measured at 52 x 38), and the
  // skeleton behind the chrome's Suspense sites keeps the workspace's area
  // during it.
  const essentials = await canvasArtifact(page, testInfo, 'narrow-essentials');
  expect((await getStatus(page)).experienceMode).toBe('essentials');
  await assertNoViewportOverflow(page);
  const rail = page.locator('aside[aria-label="Editor tools"]');
  const railWidth = () => rail.evaluate((element) => element.getBoundingClientRect().width);
  const essentialsRail = await railWidth();
  const essentialsCanvas = await readCanvasSize(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect
    .poll(async () => (await getStatus(page)).experienceMode)
    .toBe('pro');
  await settleRender(page);
  await assertNoViewportOverflow(page);

  // Pro's 26 tools take two rail columns at this height, so its rail is wider
  // than Essentials' and the canvas box narrows; an untouched fit refits to it.
  // Widen the window by exactly the rail's growth so both captures frame the
  // same box: an equal box must render equal document pixels.
  await expect(rail).toHaveAttribute('data-tool-columns', '2');
  const viewport = page.viewportSize()!;
  await page.setViewportSize({
    width: viewport.width + Math.round((await railWidth()) - essentialsRail),
    height: viewport.height,
  });
  await expect.poll(() => readCanvasSize(page)).toEqual(essentialsCanvas);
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
  // The highlight previews Dissolve on the canvas: on software GL that composite
  // holds the main thread past the 10 s poll default (see the ceiling's note).
  const dissolveLabel = getBlendModeDefinition('dissolve').label;
  await expect(blendListbox.getByRole('option', { name: dissolveLabel, exact: true }))
    .toBeFocused({ timeout: BLEND_PREVIEW_COMPOSITE_TIMEOUT_MS });
  // Apply the keyboard-highlighted blend choice; Radix must close the portal
  // and return focus to its trigger without the drawer reclaiming it. The
  // apply is a second composite on the same clock; the assertion is unchanged.
  await page.keyboard.press('Enter');
  await expect(blendMode).toBeFocused({ timeout: BLEND_PREVIEW_COMPOSITE_TIMEOUT_MS });
  await expect(blendMode).toHaveText(dissolveLabel);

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

  // UX10 C1: the seven-layer sample keeps its find tools behind Find Layers; revealing them focuses the search.
  const findLayers = page.getByRole('button', { exact: true, name: LAYER_FIND_TOOLS_COPY.reveal });
  await expectHitTarget(findLayers);
  await findLayers.click();
  const layerSearch = page.getByRole('searchbox', { name: 'Search layers' });
  await expect(layerSearch).toBeFocused();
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

/** Answers the narrow Inspector drawer when a viewport change has raised it. */
async function dismissInspectorDrawer(page: Page): Promise<void> {
  const inspector = page.getByRole('dialog', { name: 'Inspector' });

  if (await inspector.isVisible()) {
    await page.keyboard.press('Escape');
    await expect(inspector).toBeHidden();
  }
}

/** The measured canvas box the viewport's pan is expressed in. */
async function readCanvasSize(page: Page): Promise<{ height: number; width: number }> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const { height, width } = editor.useEditorStore.getState().canvasSize;
    return { height, width };
  });
}

/**
 * Where the document's own centre lands on screen, through the same mapping the
 * canvas uses: the workspace box, plus the viewport pan, plus the document
 * coordinate scaled by zoom.
 */
async function documentCentroidOnScreen(page: Page): Promise<{
  box: { height: number; width: number; x: number; y: number };
  pan: { x: number; y: number };
  point: { x: number; y: number };
  zoom: number;
}> {
  const box = await page.locator('#canvas-workspace').boundingBox();

  if (!box) {
    throw new Error('The canvas workspace has no layout box.');
  }

  const status = await getStatus(page);
  const document = status.document;

  if (!document) {
    throw new Error('No document is open for the centroid measurement.');
  }

  return {
    box,
    pan: { x: status.viewport.panX, y: status.viewport.panY },
    point: {
      x: box.x + status.viewport.panX + (document.width / 2) * status.viewport.zoom,
      y: box.y + status.viewport.panY + (document.height / 2) * status.viewport.zoom,
    },
    zoom: status.viewport.zoom,
  };
}

/** Names the whole frame in a failure message, so one red run explains itself. */
function describeFrame(
  label: string,
  frame: { box: { height: number; width: number; x: number; y: number }; pan: { x: number; y: number }; zoom: number },
  canvas: { height: number; width: number },
): string {
  return label
    + ' (workspace x ' + Math.round(frame.box.x).toString()
    + '..' + Math.round(frame.box.x + frame.box.width).toString()
    + ', store canvas ' + Math.round(canvas.width).toString() + 'x' + Math.round(canvas.height).toString()
    + ', pan ' + Math.round(frame.pan.x).toString() + ',' + Math.round(frame.pan.y).toString()
    + ', zoom ' + frame.zoom.toFixed(3) + ')';
}

function expectPointInside(
  point: { x: number; y: number },
  box: { height: number; width: number; x: number; y: number },
  label: string,
): void {
  expect(point.x, 'the document centroid should not sit left of ' + label).toBeGreaterThanOrEqual(box.x);
  expect(point.x, 'the document centroid should not sit right of ' + label).toBeLessThanOrEqual(box.x + box.width);
  expect(point.y, 'the document centroid should not sit above ' + label).toBeGreaterThanOrEqual(box.y);
  expect(point.y, 'the document centroid should not sit below ' + label).toBeLessThanOrEqual(box.y + box.height);
}

/**
 * D5-1 — pan is an absolute offset in canvas-box pixels, so it is only correct
 * for the box it was computed against. A window resize, the dock, the Ask
 * column or Zen all change that box, and the view used to keep the old pan and
 * slide the picture toward an edge. `setCanvasSize` now translates the pan by
 * half the box delta and never touches zoom.
 *
 * The existing Essentials-vs-Pro crop comparison cannot see any of this: that
 * mode switch asserts EQUAL crop dimensions, so the box does not change there
 * and a size-change-only re-anchor is a deliberate no-op for it.
 */
test('the canvas keeps the document framed when the viewport shrinks: an untouched fit refits, a held view keeps its zoom', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await settleRender(page);

  const wideCanvas = await readCanvasSize(page);
  const wide = await documentCentroidOnScreen(page);
  expectPointInside(wide.point, wide.box, describeFrame('the 1280px canvas box', wide, wideCanvas));

  // An untouched fit keeps fitting the box it is given: the whole picture stays
  // inside the narrow box, at whatever zoom that box allows.
  await page.setViewportSize({ width: 375, height: 812 });
  // Quiet ground: the box is published by the canvas view's own ResizeObserver,
  // and the re-fit is derived from it. Wait for that measurement rather than
  // for a frame count.
  await expect
    .poll(async () => (await readCanvasSize(page)).width)
    .not.toBe(wideCanvas.width);
  await dismissInspectorDrawer(page);
  await settleRender(page);

  const narrowCanvas = await readCanvasSize(page);
  const narrow = await documentCentroidOnScreen(page);
  const narrowFrame = describeFrame('the 375px canvas box', narrow, narrowCanvas)
    + ', from ' + describeFrame('1280px', wide, wideCanvas);
  expectPointInside(narrow.point, narrow.box, narrowFrame);
  const document = (await getStatus(page)).document;
  expect(document, 'the sample should still be open').not.toBeNull();
  expect(
    document!.width * narrow.zoom,
    'an untouched fit keeps the whole picture inside ' + narrowFrame,
  ).toBeLessThanOrEqual(narrow.box.width + 1);

  // A view the user has taken hold of keeps its zoom across a box change and
  // only translates, so the point under the box centre stays under it.
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    state.zoomAtPoint(state.canvasSize.width / 2, state.canvasSize.height / 2, state.viewport.zoom * 2);
  });
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBeCloseTo(narrow.zoom * 2, 3);
  const held = await documentCentroidOnScreen(page);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect
    .poll(async () => (await readCanvasSize(page)).width)
    .not.toBe(narrowCanvas.width);
  await settleRender(page);

  const backCanvas = await readCanvasSize(page);
  const back = await documentCentroidOnScreen(page);
  expect(back.zoom, 'a resize must never silently rescale a view the user has taken hold of').toBe(held.zoom);
  expectPointInside(back.point, back.box, describeFrame('the 1280px canvas box after a held resize', back, backCanvas));
  browserErrors.assertClean();
});

/**
 * The Pro rail lists 26 tools. One column is 1,036 px of buttons in a box the
 * window bounds to roughly 490 px at 1280 x 720, and `overflow-y-auto` used to
 * scroll it silently. When one column does not fit, the rail becomes two
 * column-major columns (`data-tool-columns="2"`); with a fine pointer that fits
 * every tool at 1280 x 900 and 1280 x 720, so neither chevron renders. Only
 * where the rail still does not fit — a coarse pointer's 44 px targets, or a
 * phone, which keeps one column to spare the canvas — does the rail cue its overflow with chevrons, which is the second
 * test below. `expectWithinViewport` above compares only `box.x` against the
 * viewport width, so vertical overflow of the rail is guarded only here.
 *
 * The affordance is self-withdrawing, which is what the fitting halves pin: a
 * rail that fits must render neither chevron.
 */
const toolRail = (page: Page) => {
  const rail = page.locator('aside[aria-label="Editor tools"]');
  const column = rail.getByRole('toolbar', { name: 'Editor tools' });
  return {
    column,
    columnMetrics: async (): Promise<{ box: number; content: number }> =>
      column.evaluate((element) => ({ box: element.clientHeight, content: element.scrollHeight })),
    rail,
    // `exact` keeps `Show more tools` off the Essentials overflow menu trigger,
    // whose own accessible name is `More tools`.
    showMore: rail.getByRole('button', { exact: true, name: TOOLBAR_COPY.next }),
    showPrevious: rail.getByRole('button', { exact: true, name: TOOLBAR_COPY.previous }),
    // Every direct tool button, and how many sit wholly inside the rail's visible box.
    visibleTools: async (): Promise<{ total: number; visible: number }> =>
      column.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const top = box.top + element.clientTop;
        const bottom = top + element.clientHeight;
        const tools = Array.from(element.children).filter((child) => child.tagName === 'BUTTON');
        return {
          total: tools.length,
          visible: tools.filter((tool) => {
            const rect = tool.getBoundingClientRect();
            return rect.top >= top - 1 && rect.bottom <= bottom + 1;
          }).length,
        };
      }),
  };
};

test('the tool rail fits every Pro tool in two columns on a fine pointer, and shows no chevron when it fits', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  const { columnMetrics, rail, showMore, showPrevious, visibleTools } = toolRail(page);

  // Quiet ground: the chevrons are decided by the rail's own ResizeObserver, so
  // wait on the measurement they are derived from rather than on the controls
  // that measurement decides.
  await expect(rail).toHaveAttribute('data-document-state', 'ready');
  await expect.poll(async () => (await columnMetrics()).box).toBeGreaterThan(0);
  await settleRender(page);

  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const metrics = await columnMetrics();
      return metrics.content <= metrics.box + 1;
    }).toBe(true);
    await expect.poll(visibleTools).toEqual({ total: 12, visible: 12 });
    await expect(showMore).toHaveCount(0);
    await expect(showPrevious).toHaveCount(0);
    for (const name of ['Zoom tool, shortcut Z', 'Hand tool, shortcut H', 'More tools']) {
      const button = rail.getByRole('button', { name, exact: true });
      await expectHitTarget(button);
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(36);
      expect(box?.height).toBeGreaterThanOrEqual(36);
      await button.click();
      if (name === 'More tools') {
        await expect(page.getByRole('menu')).toBeVisible();
        await expect.poll(() => page.getByRole('menu').evaluate(menu => menu.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toHaveCount(0);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // The same rail, the same window: Pro's 26 tools do not fit one column, so
  // the rail takes two, and every tool is in view with no chevron.
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  for (const height of [900, 720]) {
    await page.setViewportSize({ width: 1280, height });
    await expect(rail).toHaveAttribute('data-tool-columns', '2');
    await expect
      .poll(visibleTools, 'every Pro tool is visible at 1280 x ' + height.toString() + ' on a fine pointer')
      .toEqual({ total: 26, visible: 26 });
    await expect
      .poll(async () => {
        const metrics = await columnMetrics();
        return metrics.content <= metrics.box + 1;
      })
      .toBe(true);
    await expect(showMore).toHaveCount(0);
    await expect(showPrevious).toHaveCount(0);
  }

  browserErrors.assertClean();
});

test.describe('at 1280 x 720 with a coarse pointer', () => {
  // `hasTouch` alone makes `(pointer: coarse)` true. The 44 px coarse targets
  // keep two columns too tall for this window, so here the rail must cue its
  // overflow.
  test.use({ hasTouch: true, viewport: { width: 1280, height: 720 } });

  test('the Pro tool rail cues its own vertical overflow where two columns still do not fit', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    expect(
      await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches),
      'this case is the coarse-pointer tier at desktop width',
    ).toBe(true);
    const { column, columnMetrics, rail, showMore, showPrevious, visibleTools } = toolRail(page);
    await expect(rail).toHaveAttribute('data-document-state', 'ready');
    await expect.poll(async () => (await columnMetrics()).box).toBeGreaterThan(0);
    await settleRender(page);

    await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
    await expect
      .poll(async () => {
        const metrics = await columnMetrics();
        return metrics.content > metrics.box + 1;
      })
      .toBe(true);
    const cut = await visibleTools();
    expect(cut.total).toBe(26);
    expect(cut.visible, 'some Pro tools sit below the fold on a coarse pointer').toBeLessThan(26);
    await expect(showMore).toBeVisible();
    await expect(showPrevious).toBeDisabled();

    // Page to the far end. The control disarms itself when the column runs out,
    // which is also the signal that the last tool has arrived.
    //
    // Each press starts a SMOOTH scroll (`scrollBehavior()` in Toolbar.tsx returns
    // 'smooth' unless the context asks for reduced motion), so the real signal to
    // wait on between presses is the scroll position advancing — not the button's
    // own disabled state, which cannot settle until the animation lands. Pressing
    // again mid-animation is what raced this under two-worker load.
    const scrollState = async (): Promise<{ max: number; top: number }> =>
      column.evaluate((element) => ({
        max: element.scrollHeight - element.clientHeight,
        top: element.scrollTop,
      }));
    /**
     * The landed scroll position, not merely a moved one.
     *
     * "The scroll advanced" and "the scroll finished advancing" are different
     * signals, and reading the loop's `before` on the first is what raced this
     * under two-worker load: `before.top` samples short of `max`, the break test
     * therefore says "keep going", `toBeEnabled` passes while the animation is
     * still in flight, and by the time the click hit-tests, the scroll has landed
     * and `Show more tools` has correctly disarmed itself (`atEnd` in Toolbar.tsx
     * uses the same `scrollTop >= max - 1` threshold this loop does). The click
     * then waits out the whole test timeout against a control that is right to be
     * disabled. Settle on the page's own frames instead: a scrollTop identical
     * across consecutive rAF pairs is a landed animation, and a slow machine
     * observes a LONGER real window rather than racing a fixed delay.
     */
    const settledScrollState = async (): Promise<{ max: number; top: number }> => {
      let previous = await scrollState();
      await expect
        .poll(async () => {
          await page.evaluate(() => new Promise<void>((resolve) => {
            window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
          }));
          const current = await scrollState();
          const settled = current.top === previous.top;
          previous = current;
          return settled;
        })
        .toBe(true);
      return previous;
    };

    for (let press = 0; press < 12; press += 1) {
      const before = await settledScrollState();

      if (before.top >= before.max - 1) {
        break;
      }

      await expect(showMore).toBeEnabled();
      await showMore.click();
      await expect
        .poll(async () => (await scrollState()).top)
        .toBeGreaterThan(before.top);
    }

    await expect
      .poll(async () => {
        const state = await scrollState();

        return state.top >= state.max - 1;
      })
      .toBe(true);
    await expect(showMore).toBeDisabled();
    await expect(showPrevious).toBeEnabled();
    await expect(
      page.getByRole('button', { exact: true, name: 'Hand tool, shortcut H' }),
    ).toBeInViewport();

    // A 375 x 812 phone cannot spare the canvas width a second column costs
    // (below the shell's narrow breakpoint the rail stays one column), so the
    // column overflows and the chevrons cue it.
    await test.step('375px keeps one column and cues its overflow', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await dismissInspectorDrawer(page);
      await expect(rail).toHaveAttribute('data-tool-columns', '1');
      await expect
        .poll(async () => (await visibleTools()).visible, 'some Pro tools sit below the fold at 375px')
        .toBeLessThan(26);
      await expect(showMore.or(showPrevious).first()).toBeVisible();
    });

    browserErrors.assertClean();
  });
});

/**
 * D4-4 + D5-5 — the Tool Options identity block reserved a 178 px alignment
 * floor plus an `Options` chip and a shortcut at every width. At 375 that spent
 * about 60% of the row restating the tool the rail already highlights and the
 * status bar already names, and the first real control started off the row.
 * `boundingBox` neither scrolls nor complains, so the assertion is about where
 * the control actually sits with the row unscrolled.
 */
test('the Tool Options row reaches its first real control at 375 without scrolling', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await dismissInspectorDrawer(page);

  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');

  // Quiet ground: the row publishes its overflow state from its own
  // ResizeObserver, and that state is what decides the leading chevron the
  // first control has to clear.
  await settleRender(page);
  const options = page.getByRole('region', { exact: true, name: 'Brush tool options' });
  await expectWithinViewport(
    page,
    options.getByRole('button', { name: /^Brush tip: /u }),
    'the first Tool Options control',
  );
  browserErrors.assertClean();
});
