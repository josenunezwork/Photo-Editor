import { expect, test, type Page } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { COMMAND_PALETTE_PAGE_COPY } from '@/lib/command/commandPaletteCopy';
import { colorChannelInputMeta, colorHexInputMeta } from '@/lib/shell/toolbarColors';

import { collectBrowserErrors, openFreshEditor, openLayeredSample } from './helpers';

async function colors(page: Page): Promise<{ background: string; foreground: string; recent: readonly string[] }> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    return { background: state.backgroundColor, foreground: state.foregroundColor, recent: state.recentColors };
  });
}

async function openColorPanel(page: Page): Promise<void> {
  await page.locator('[data-essential-panel-tab="color"]').click();
  await expect(page.locator('#color-panel-active-hex')).toBeVisible();
}

async function openPalette(page: Page): Promise<void> {
  const outcome = await page.evaluate(async () => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({ allowUi: true, id: 'editor.edit.command-palette' });
  });
  expect(outcome.outcome).toBe('opened-ui');
  await expect(page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true })).toBeVisible();
}

test('UX13 command palette crosses its sixty-result presentation page with keyboard navigation', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setExperienceMode('pro');
  });
  await openPalette(page);

  const input = page.getByRole('combobox', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  const pagination = page.getByRole('navigation', { name: COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel, exact: true });
  await expect(pagination).toBeVisible();
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await input.press('ControlOrMeta+End');
  await expect(input).toHaveAttribute('aria-activedescendant', /command-option-/);
  const activeId = await input.getAttribute('aria-activedescendant');
  expect(activeId).not.toBeNull();
  await expect(page.locator('#' + activeId)).toHaveAttribute('data-active', 'true');
  await expect(page.locator('#' + activeId)).toHaveAttribute('aria-selected', 'true');
  await expect(pagination.getByRole('button', { name: COMMAND_PALETTE_PAGE_COPY.nextAriaLabel, exact: true })).toBeDisabled();
  browserErrors.assertClean();
});

test('UX13 command palette preserves a usable active row when ArrowDown crosses page sixty', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setExperienceMode('pro');
  });
  await openPalette(page);

  const input = page.getByRole('combobox', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  const pagination = page.getByRole('navigation', { name: COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel, exact: true });
  await expect(pagination).toBeVisible();
  await input.press('ControlOrMeta+Home');
  await input.press('ArrowUp');
  const activeId = await input.getAttribute('aria-activedescendant');
  expect(activeId).not.toBeNull();
  await expect(page.locator('#' + activeId)).toHaveAttribute('data-active', 'true');
  await expect(page.locator('#' + activeId)).toHaveAttribute('aria-selected', 'true');
  await expect(pagination.getByRole('button', { name: COMMAND_PALETTE_PAGE_COPY.nextAriaLabel, exact: true })).toBeDisabled();
  browserErrors.assertClean();
});

test('UX13 HEX Escape restores the draft and retains field focus', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  const before = await colors(page);
  const hex = page.getByRole('textbox', { name: colorHexInputMeta('foreground', before.foreground).ariaLabel, exact: true });

  await hex.fill('#123456');
  await hex.press('Escape');
  await expect(hex).toBeFocused();
  await expect(hex).toHaveValue(before.foreground);
  expect(await colors(page)).toEqual(before);
  browserErrors.assertClean();
});

test('UX13 RGB Escape restores its gesture but Enter publishes one final color', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  const before = await colors(page);
  const red = page.getByRole('spinbutton', { name: colorChannelInputMeta('foreground', 'r').ariaLabel, exact: true });

  await red.fill('12');
  await red.press('Escape');
  expect(await colors(page)).toEqual(before);

  await red.fill('12');
  await red.press('Enter');
  await expect.poll(() => colors(page)).toMatchObject({ foreground: '#0c' + before.foreground.slice(3) });
  const after = await colors(page);
  expect(after.recent).toContain(after.foreground);
  browserErrors.assertClean();
});

test('UX13 HEX Enter commits the normalized color without publishing an intermediate draft', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await openColorPanel(page);
  const before = await colors(page);
  const hex = page.getByRole('textbox', { name: colorHexInputMeta('foreground', before.foreground).ariaLabel, exact: true });

  await hex.fill('#1a2');
  await hex.press('Enter');
  await expect.poll(() => colors(page)).toMatchObject({ foreground: '#11aa22' });
  await expect(hex).toHaveValue('#11aa22');
  expect((await colors(page)).recent).toEqual(before.recent);
  browserErrors.assertClean();
});
