import { expect, test, type Page } from '@playwright/test';

import { MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';

const NEW_DOCUMENT_SETUP_LABEL = 'Open New Document setup to choose canvas size, DPI, and fill';
const QUICK_CANVAS_LABEL = 'Create a quick 1600 by 1000 pixel transparent canvas';

test.use({ viewport: { height: 1000, width: 1440 } });

async function createQuickCanvas(page: Page): Promise<void> {
  await page.getByRole('button', { name: QUICK_CANVAS_LABEL }).click();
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
  await expect(dialog.getByText('1600 x 1000 px · 72 DPI · Transparent background')).toBeVisible();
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

test('editable text prioritizes its Inspector editing path in contextual actions', async ({ page }) => {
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

  const contextualBar = page.locator('[data-contextual-action-bar="true"]');
  await expect(contextualBar).toBeVisible();
  const firstAction = contextualBar.locator('[data-contextual-action]').first();
  await expect(firstAction).toHaveAttribute('data-contextual-action', 'editor.window.focus-properties-panel');
  await expect(firstAction).toHaveAccessibleName(
    'Run Edit Text. Open text properties to edit content, type, and color.',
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
    'Text',
    'Handoff',
    'Groups',
    'Labels',
    'Masks',
  ];

  for (const label of expectedGroups) {
    await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeAttached();
  }

  await page.getByRole('menuitem', { name: 'Clipping & Scope', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Clipping & Scope' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Create Clipping Mask', exact: true })).toBeVisible();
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
    // all above the fold rather than 59% of the menu below it.
    for (const label of ['Tone', 'Color', 'Repair & Detail', 'Artistic', 'Image Size…']) {
      await expect(image.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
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

  test('Edit keeps its editing commands above the fold and files the colour utilities', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openProSampleWithActiveLayer(page);

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('menu', { name: 'Edit' });
    await expectInsideViewport(page, 'Edit');

    // 26 handoff and colour commands used to sit between Paste and these.
    for (const label of ['Paste / Place Image', 'Handoff & Status', 'Color Palette', 'Free Transform', 'Preferences…']) {
      await expect(edit.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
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
