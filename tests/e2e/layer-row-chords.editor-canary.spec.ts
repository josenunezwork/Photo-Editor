import { expect, test } from '@playwright/test';

import {
  collectBrowserErrors,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

/**
 * Clicking a layer row used to disarm every command chord until the user clicked
 * the canvas again: the row is a focusable `role="row"` div, and the global
 * keymap treats that role as a shortcut boundary and early-returned for the whole
 * event. Cmd/Ctrl+Z, Cmd/Ctrl+K and Cmd/Ctrl+S were all dead there.
 *
 * The unit pins live in `src/lib/shell/keymap.test.ts` and
 * `src/lib/shell/keymap.gridChords.test.tsx`; they cannot prove the premise, which
 * is browser behaviour — that a `tabIndex=0` div genuinely takes DOM focus from a
 * click, so the keydown that follows really is targeted at the row. This canary
 * proves that both tool keys and command chords work without leaving the row.
 */
test('tool keys and command chords survive focus inside the Layers treegrid', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  // One real, undoable edit to step back from. Gate on quiet ground first: the
  // bridge arrives with a lazy chunk and `getStatus` throws while it is absent.
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  const undoBefore = (await getStatus(page)).history.undoCount;
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;

    if (!api) throw new Error('Automation bridge unavailable.');

    await api.runEditorCommand({ id: 'editor.image.desaturate' });
  });
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  await expect(layers).toBeVisible();
  const row = layers.getByRole('row', { name: 'Base gradient plate', exact: true });
  await expect(row).toBeVisible();
  await row.click({ position: { x: 105, y: 3 } });
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe('Base gradient plate');

  // The premise no unit test can reach: the click really did move DOM focus onto
  // the row, so the keydown below is genuinely targeted at the shortcut boundary.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('role') ?? null))
    .toBe('row');

  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  await page.keyboard.press('v');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('move');

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);

  // And the user never had to leave the row to get there.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('role') ?? null))
    .toBe('row');

  // The row still owns its navigation keys.
  await page.keyboard.press('ArrowUp');
  await expect(row).not.toBeFocused();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).not.toBe('Base gradient plate');

  browserErrors.assertClean();
});
