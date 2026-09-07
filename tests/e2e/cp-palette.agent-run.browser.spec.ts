import { expect, test, type Locator, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample, settleRender } from './helpers';

/**
 * R73 — the pointer half of the CP3 §12 Search Commands row.
 *
 * Every existing palette case activates a result with the keyboard, so no spec
 * had ever clicked a result and nothing said the mouse worked. R73 recorded a
 * suspected product defect behind that gap: a real click on a palette result was
 * reported `element is not stable` until the test's budget expired.
 *
 * Instrumented on 2026-09-07 (`/private/tmp/cp-claude-evidence/artifact-defects/
 * diag-3-click.log`), the row R73 clicked is the `aria-disabled="true"`
 * `Duplicate Selected Layers` row, and Playwright's own call log tells the whole
 * story: three polls report `element is not stable` — the palette's 150 ms
 * entrance animation, which scales the entire dialog — and every poll after it
 * reports `element is not enabled`, forever. `aria-disabled` on `role="option"`
 * is disabled for Playwright's actionability, so `click()` can never resolve on
 * that row. The palette is not at fault and is unchanged; the coverage gap was
 * real, and these cases close it.
 *
 * So: a real pointer click on an ENABLED row runs it, a row below the fold rests
 * under the pointer and passes every actionability check, a real pointer press
 * on a DISABLED row runs nothing, and the keyboard's scroll-into-view still
 * works. The keyboard half of the row stays where it already lives
 * (`agent-run.browser.spec.ts` and the two artifact suites).
 */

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

/** Rows are `<li role="option">`; the option role is their public handle. */
function paletteRow(dialog: Locator, title: string): Locator {
  return dialog.getByRole('option').filter({ hasText: title }).first();
}

/**
 * Samples across real frames — the absence of movement cannot be awaited.
 *
 * `settleRender` first: the palette's own 150 ms open animation scales the whole
 * surface, so a sample taken inside it measures the entrance, not the bug.
 */
async function expectRowRestsUnderPointer(page: Page, row: Locator): Promise<void> {
  await settleRender(page);
  const resting = await row.boundingBox();
  expect(resting).not.toBeNull();
  for (let frame = 0; frame < 12; frame += 1) {
    await page.evaluate(() => new Promise<void>((resolve) => { window.requestAnimationFrame(() => { resolve(); }); }));
    expect(await row.boundingBox(), 'the hovered result row is still moving').toEqual(resting);
  }
}

test('CP17 Search Commands: a real pointer click on a result row runs that command', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const before = await getStatus(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('stamp visible');
  const stamp = paletteRow(dialog, 'Stamp Visible');
  await expect(stamp).toHaveAttribute('aria-disabled', 'false');

  // The whole point of this file: a real pointer click with the actionability
  // checks left on. `force` would skip exactly the checks R73 was about.
  await stamp.click();

  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount + 1);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);

  // One click, one ordinary reversible native command.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  errors.assertClean();
});

test('CP17 Search Commands: a result row below the fold settles under the pointer and accepts a click', async ({ page }) => {
  // Hovering a row makes it active and the active row is scrolled into view, so
  // a row the list must SCROLL to reach is where a hover / scroll-into-view
  // fight would show up. It does not: the row settles under the cursor and
  // stays. Rows above the fold could never have shown that.
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('layer');
  const rows = dialog.locator('li[role="option"][aria-disabled="false"]');
  await expect.poll(() => rows.count()).toBeGreaterThan(12);

  const deep = rows.nth(11);
  await deep.scrollIntoViewIfNeeded();
  await deep.hover();

  // Hovering settles: the row under the cursor becomes the active row and the
  // list then STOPS. A list that scrolls itself would fail both assertions.
  await expect(deep).toHaveAttribute('data-active', 'true');
  await expectRowRestsUnderPointer(page, deep);

  // A trial click runs every actionability check — visible, stable, enabled,
  // receives events — and dispatches nothing, so this case proves the row is
  // clickable without gambling on which command a ranked row happens to be.
  await deep.click({ trial: true });

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});

test('CP17 Search Commands: a pointer click on a disabled row runs nothing and keeps the palette open', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const before = await getStatus(page);

  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('duplicate selected layers');
  const blocked = paletteRow(dialog, 'Duplicate Selected Layers');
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
  expect(await getStatus(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});

test('CP17 Search Commands: the keyboard scrolls the active row into view', async ({ page }) => {
  // The scroll-into-view effect is the mechanism a pointer fix would most likely
  // disturb. Nothing was changed in the palette, so this pins the behaviour that
  // a later pointer change must not cost. The list is required to OVERFLOW its
  // port first: on a list that already fits, every row is trivially "in view"
  // and this case would pass with the effect deleted.
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const dialog = await openPalette(page);
  const search = dialog.getByRole('combobox');
  await search.fill('layer');
  const options = dialog.getByRole('option');
  await expect.poll(() => options.count()).toBeGreaterThan(12);
  const last = options.last();

  const port = dialog.locator('.overflow-y-auto').first();
  const overflow = await port.evaluate((node) => ({
    clientHeight: node.clientHeight,
    scrollHeight: node.scrollHeight,
    scrollTop: node.scrollTop,
  }));
  expect(overflow.scrollHeight, 'the result list must overflow for this case to mean anything')
    .toBeGreaterThan(overflow.clientHeight + 40);
  expect(overflow.scrollTop).toBe(0);

  // Ctrl+End is the palette's own jump to the last result — the one row that is
  // certainly below the fold on an overflowing list.
  await search.press('Control+End');
  await expect(last).toHaveAttribute('data-active', 'true');
  await expect
    .poll(() => port.evaluate((node) => node.scrollTop), { message: 'the list never scrolled to the active row' })
    .toBeGreaterThan(0);

  // "Scrolled into view" means inside the scroll port, not merely rendered.
  expect(
    await last.evaluate((row) => {
      const scrollPort = row.closest('.overflow-y-auto');
      if (!scrollPort) throw new Error('The palette result list has no scroll port.');
      const rowRect = row.getBoundingClientRect();
      const portRect = scrollPort.getBoundingClientRect();
      return rowRect.top >= portRect.top - 1 && rowRect.bottom <= portRect.bottom + 1;
    }),
  ).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  errors.assertClean();
});
