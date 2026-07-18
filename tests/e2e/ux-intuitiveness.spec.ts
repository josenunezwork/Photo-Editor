import { expect, test, type Page } from '@playwright/test';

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
  await page.getByRole('menuitem', { name: 'Add Text Layer...' }).click();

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
