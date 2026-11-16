import { expect, test, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';

import { clickStartMoreOption, collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';

const NEW_DOCUMENT_SETUP_LABEL = 'Open New Document setup to choose canvas size, DPI, and fill';

test.use({ viewport: { height: 1000, width: 1440 } });

async function createQuickCanvas(page: Page): Promise<void> {
  await clickStartMoreOption(page);
  await expect.poll(async () => {
    const document = (await getStatus(page)).document;
    return document ? document.width.toString() + 'x' + document.height.toString() : null;
  }).toBe('1600x1000');
}

test('primary New Canvas opens the canonical New Document setup', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  // The New Document tile lives on the hub's Start pane on a fresh boot (zero
  // extra clicks). Scope to the Start pane so the assertion targets the primary
  // tile and not the hub header's compact "New" quick-action, which shares this
  // verbatim accessible name.
  await page
    .locator('[data-hub-section="start"]')
    .getByRole('button', { name: NEW_DOCUMENT_SETUP_LABEL })
    .click();

  const dialog = page.getByRole('dialog', { name: 'New Document' });
  await expect(dialog).toBeVisible();
  // The dialog shows its canonical setup in the fields themselves; no summary line restates them.
  await expect(dialog.getByRole('spinbutton', { name: 'Width in pixels', exact: true })).toHaveValue('1600');
  await expect(dialog.getByRole('spinbutton', { name: 'Height in pixels', exact: true })).toHaveValue('1000');
  await expect(dialog.getByRole('spinbutton', { name: 'DPI', exact: true })).toHaveValue('72');
  await expect(dialog.getByRole('combobox', { name: 'Document fill', exact: true })).toHaveText('Transparent');
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  expect((await getStatus(page)).document).toBeNull();

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  browserErrors.assertClean();
});

test('Quick canvas creates the labeled 1600 by 1000 transparent document', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  await createQuickCanvas(page);

  expect((await getStatus(page)).document).toMatchObject({
    height: 1000,
    name: 'Untitled',
    width: 1600,
  });
  expect((await getStatus(page)).structure.layerCount).toBe(1);
  browserErrors.assertClean();
});

test('new text prioritizes layout and keeps its Inspector editing path available', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await createQuickCanvas(page);

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add Text Layer…' }).click();

  const textDialog = page.getByRole('dialog', { name: 'Add Text Layer' });
  await expect(textDialog).toBeVisible();
  await textDialog.getByRole('textbox', { name: 'Text', exact: true }).fill('Context-first typography');
  await textDialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);

  // D2-6 — the Focus Dock's tab strip already says which panel is open, so the
  // h-9 header that repeated that name and its badge below the strip is gone.
  // The active panel's name must appear exactly once in the dock.
  await expect(
    page.locator('[data-essential-focus-dock="true"]').getByText('Layers', { exact: true }),
  ).toHaveCount(1);

  const contextualBar = page.locator('[data-contextual-action-bar="true"]');
  await expect(contextualBar).toBeVisible();
  const firstAction = contextualBar.locator('[data-contextual-action]').first();
  await expect(firstAction).toHaveAttribute('data-contextual-action', 'editor.layer.fit-text-to-canvas');
  await expect(contextualBar.locator('[data-contextual-action]').nth(1))
    .toHaveAttribute('data-contextual-action', 'editor.layer.center-text-in-canvas');
  const historyBefore = (await getStatus(page)).history.undoCount;
  await firstAction.click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);

  await expect(firstAction).toHaveAttribute('data-contextual-action', 'editor.window.focus-properties-panel');
  await expect(firstAction).toHaveAccessibleName(
    'Run Edit Text. Edit the text, its font, and its color in the Inspector.',
  );
  await firstAction.click();
  await expect(page.getByRole('tab', { name: /^Inspector panel\./ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-inspector-primary="text"] textarea')).toHaveValue('Context-first typography');
  browserErrors.assertClean();
});

test('Pro groups advanced layer operations into discoverable submenus', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await page.getByRole('button', { name: 'Layer', exact: true }).click();

  const expectedGroups = [
    'Clipping & Scope',
    'Transform',
    'Align & Snap',
    'Selection',
    'Arrange',
    'Visibility & Locking',
    'Specialist Tools',
    'Groups',
    'Labels',
    'Masks',
  ];

  for (const label of expectedGroups) {
    await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeAttached();
  }

  await page.getByRole('menuitem', { name: 'Clipping & Scope', exact: true }).click();
  const clipping = page.getByRole('menu', { name: 'Clipping & Scope' });
  await expect(clipping).toBeVisible();
  // A leaf's accessible name carries its shortcut chord after the label
  // ('Create Clipping Mask Cmd+Alt+G'), so the label is anchored at the start.
  await expect(clipping.getByRole('menuitem', { name: /^Create Clipping Mask\b/ })).toBeVisible();
  browserErrors.assertClean();
});

/**
 * The smallest viewport the editor claims to support. Before UI round 3 the
 * Image menu held 1,715 px of rows in a 694 px scroll box here, so 59% of it
 * sat below the fold with nothing saying so. These cases assert the grouped
 * shape and that each menu box actually lands inside the viewport.
 */
test.describe('grouped editor menus at 1280 x 720', () => {
  test.use({ viewport: { height: 720, width: 1280 } });

  async function openProSampleWithActiveLayer(page: Page): Promise<void> {
    await openFreshEditor(page);
    await openLayeredSample(page);
    await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
    await page
      .getByRole('treegrid', { name: 'Layers' })
      .getByRole('row', { name: 'Hero glass card', exact: true })
      .click();
  }

  /** A menu that scrolls silently is the defect; a menu inside the viewport is the fix. */
  async function expectInsideViewport(page: Page, menuName: string): Promise<void> {
    const menu = page.getByRole('menu', { name: menuName });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    if (!box) throw new Error(`The "${menuName}" menu reported no bounds.`);
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('The test viewport reported no size.');
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(await menu.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  }

  test('Filter presents one row per op category and reaches Lens Correction through Distort', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openProSampleWithActiveLayer(page);

    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    const filter = page.getByRole('menu', { name: 'Filter' });
    await expectInsideViewport(page, 'Filter');

    // Five categories carry two or more ops and become submenus; Pixel carries
    // one and contributes its op inline instead of a single-item hop.
    for (const label of ['Blur', 'Sharpen', 'Noise', 'Pixelize', 'Stylize', 'Distort']) {
      await expect(filter.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
    }
    await expect(filter.getByRole('menuitem')).toHaveCount(6);

    const effectsBefore = (await getStatus(page)).structure.effectCount;
    await filter.getByRole('menuitem', { name: 'Distort', exact: true }).click();
    await expectInsideViewport(page, 'Distort');

    // Filter ▸ Sharpen ▸ Sharpen is the familiar GIMP shape, so every leaf here
    // is scoped through its own submenu rather than by `exact` alone.
    const lensCorrection = page
      .getByRole('menu', { name: 'Distort' })
      .getByRole('menuitem', { name: 'Lens Correction', exact: true });
    await expect(lensCorrection).toBeEnabled();
    await lensCorrection.click();
    await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(effectsBefore + 1);
    browserErrors.assertClean();
  });

  test('Image fits the viewport and reaches Dehaze through Repair & Detail', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openProSampleWithActiveLayer(page);

    await page.getByRole('button', { name: 'Image', exact: true }).click();
    const image = page.getByRole('menu', { name: 'Image' });
    await expectInsideViewport(page, 'Image');

    // The five named groups plus the geometry block a person looks for first,
    // all above the fold rather than 59% of the menu below it. Image Size…
    // prints its chord in its accessible name, so it is anchored at the start.
    for (const name of [/^Tone$/, /^Color$/, /^Repair & Detail$/, /^Artistic$/, /^Image Size…/]) {
      await expect(image.getByRole('menuitem', { name })).toBeVisible();
    }

    await image.getByRole('menuitem', { name: 'Repair & Detail', exact: true }).click();
    await expectInsideViewport(page, 'Repair & Detail');
    await page
      .getByRole('menu', { name: 'Repair & Detail' })
      .getByRole('menuitem', { name: 'Dehaze…', exact: true })
      .click();
    await expect(page.getByRole('dialog', { name: 'Dehaze' })).toBeVisible();
    browserErrors.assertClean();
  });

  test('Layer and View keep their last groups above the fold', async ({ page }) => {
    await openProSampleWithActiveLayer(page);
    for (const name of ['Layer', 'View']) {
      await page.getByRole('button', { name, exact: true }).click();
      await expectInsideViewport(page, name);
      const submenu = name === 'Layer' ? 'Masks' : 'Guides';
      await page.getByRole('menu', { name, exact: true }).getByRole('menuitem', { name: submenu, exact: true }).click();
      await expectInsideViewport(page, submenu);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
  });

  test('Edit keeps its editing commands above the fold and files the colour utilities', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openProSampleWithActiveLayer(page);

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('menu', { name: 'Edit' });
    await expectInsideViewport(page, 'Edit');

    // 26 handoff and colour commands used to sit between Paste and these.
    // A leaf's accessible name carries its shortcut chord after the label
    // ('Paste / Place Image Cmd+V'), so `exact` on the label alone matches
    // nothing for the two rows that have one. Anchor at the start instead; no
    // sibling in this menu shares a prefix with any of these five.
    for (const name of [
      /^Paste \/ Place Image\b/,
      /^Handoff & Status$/,
      /^Color Palette$/,
      /^Free Transform\b/,
      /^Preferences…$/,
    ]) {
      await expect(edit.getByRole('menuitem', { name })).toBeVisible();
    }

    await edit.getByRole('menuitem', { name: 'Color Palette', exact: true }).click();
    await expectInsideViewport(page, 'Color Palette');
    const cssTokens = page
      .getByRole('menu', { name: 'Color Palette' })
      .getByRole('menuitem', { name: 'Copy Color CSS Tokens', exact: true });
    await expect(cssTokens).toBeEnabled();
    await cssTokens.click();
    await expect(edit).toBeHidden();
    browserErrors.assertClean();
  });
});

test.describe('menu bar row at 375 x 812', () => {
  test.use({ viewport: { height: 812, width: 375 } });

  test('pages the menu row to the menus a phone cannot show', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await createQuickCanvas(page);

    const help = page.getByRole('button', { name: 'Help', exact: true });
    const earlier = page.getByRole('button', { name: MENU_BAR_COPY.earlierMenus });
    const later = page.getByRole('button', { name: MENU_BAR_COPY.laterMenus });

    // Nine labels need well over 400 px; this row has roughly 150-190 px.
    await expect(later).toBeVisible();
    await expect(earlier).toBeDisabled();
    await expect(help).not.toBeInViewport();

    // Page to the far end. The control disarms itself when the row runs out,
    // which is also the signal that there is nothing further to reach.
    await expect.poll(async () => {
      if (await later.isEnabled()) {
        await later.click();
      }

      return later.isDisabled();
    }).toBe(true);

    await expect(help).toBeInViewport();
    await expect(earlier).toBeEnabled();
    await help.click();
    await expect(page.getByRole('menu', { name: 'Help' })).toBeVisible();
    browserErrors.assertClean();
  });
});

/** ADR 0112 fills ordinary fields and restores outlines under increased contrast. */
test('the Pro dock keeps seven sample rows and a filling Inspector with a reachable header', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  // A raster layer, so the Inspector offers the numeric transform fields rather
  // than the text-layer primary.
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { name: 'Hero glass card', exact: true })
    .click();

  await expect.poll(() => page.locator('[data-layer-list-scroll]').evaluate(element => element.clientHeight)).toBe(7 * 53);
  await expect(page.getByRole('searchbox', { name: 'Search layers' })).toHaveCount(0);
  const inspectorGroup = page.locator('[data-pro-dock-group="inspector"]');
  const positionSection = inspectorGroup.locator('[data-inspector-section="position"]');
  await expect(positionSection).toBeVisible();
  await positionSection.getByRole('button', { name: /^Position & transform/ }).click();
  const offsetX = positionSection.getByRole('spinbutton', { exact: true, name: transformGeometryCopy.x });
  await expect(offsetX).toBeVisible();

  // Each Pro panel body is its own scroll region, named for its panel, and the
  // panel header sits outside it. Five more panels share the group's attribute.
  const inspectorScroll = inspectorGroup.locator('[data-pro-dock-scroll="inspector"][aria-label="Inspector"]');
  await expect(inspectorScroll).toBeVisible();
  const metrics = await inspectorScroll.evaluate((element) => ({
    box: element.clientHeight,
    content: element.scrollHeight,
  }));
  expect(metrics.box).toBeGreaterThan(100);
  await expect.poll(() => inspectorGroup.evaluate(group => {
    const panel = group.querySelector('section')!;
    return Math.abs(panel.getBoundingClientRect().height - group.clientHeight) < 2;
  })).toBe(true);
  expect(
    metrics.content,
    'the Inspector panel should have a body long enough to scroll',
  ).toBeGreaterThan(metrics.box);
  const inspectorHeader = inspectorGroup.getByRole('button', { name: /^Collapse Inspector panel\./ });
  await inspectorScroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => inspectorScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(inspectorHeader).toBeInViewport({ ratio: 1 });

  // WCAG 2.2 SC 2.4.11 Focus Not Obscured (Minimum). The header is no longer
  // sticky content inside the scrolling body, so a control the browser scrolls
  // into view on focus lands inside the body and below the header. Poll on
  // quiet ground: the scroll settles before anything is read.
  const panelHeader = inspectorHeader.locator('xpath=ancestor::header[1]');
  await expect(panelHeader).toBeVisible();
  await offsetX.focus();
  await expect
    .poll(async () => {
      const focused = await offsetX.boundingBox();
      const header = await panelHeader.boundingBox();
      const body = await inspectorScroll.boundingBox();
      if (!focused || !header || !body) return null;
      // Rounded to the pixel: a focused control may sit exactly at the header's
      // bottom edge and must never sit above it or below the body.
      return Math.round(focused.y) >= Math.round(header.y + header.height)
        && Math.round(focused.y + focused.height) <= Math.round(body.y + body.height);
    })
    .toBe(true);

  // What makes that true is structure: put the header back inside the scrolling
  // body and it scrolls away with it, which is the mutation this pin exists to catch.
  // `has` is matched inside each candidate, so it takes a locator with no group prefix.
  const collapseInspector = page.getByRole('button', { name: /^Collapse Inspector panel\./ });
  await expect(inspectorScroll.locator('header').filter({ has: collapseInspector })).toHaveCount(0);
  await expect(inspectorScroll.locator('xpath=preceding-sibling::header[1]').filter({ has: collapseInspector })).toHaveCount(1);

  // A short Inspector group scrolls as a group to the panels under Inspector:
  // the last header is reachable, and Inspector's is again once scrolled back.
  const lastHeader = inspectorGroup.getByRole('button', { name: /^Expand Project panel/ });
  await lastHeader.scrollIntoViewIfNeeded();
  await expect(lastHeader).toBeInViewport({ ratio: 1 });
  await inspectorHeader.scrollIntoViewIfNeeded();
  await expect(inspectorHeader).toBeInViewport({ ratio: 1 });
  browserErrors.assertClean();
});

/**
 * The palette narrows a 400-command list as you type, and the result count is
 * the one fact a sighted user reads off the strip and a screen-reader user
 * cannot. The sentence itself is derived from live command counts that every
 * menu regrouping moves, so only the channel is pinned here, never the number.
 */
test('the command palette states what it narrowed to in a polite live region', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await createQuickCanvas(page);

  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  await expect(palette).toBeVisible();

  const announcement = palette.locator('[data-command-palette-announcement]');
  await expect(announcement).toHaveAttribute('aria-live', 'polite');
  await expect(announcement).toBeEmpty();

  await palette
    .getByRole('combobox', { exact: true, name: ASK_ENTRY_COPY.searchTitle })
    .fill('layer');
  // The region settles on its own timer before it speaks, so the real signal is
  // the region filling — never a fixed wait.
  await expect(announcement).not.toBeEmpty({ timeout: 5_000 });

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  browserErrors.assertClean();
});
