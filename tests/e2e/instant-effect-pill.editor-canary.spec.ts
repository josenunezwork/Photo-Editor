import { expect, test, type Page } from '@playwright/test';

import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

/** Real-pointer strength, exact Undo, focus, and canvas-seat checks for instant effects. */

interface Box { readonly x: number; readonly y: number; readonly r: number; readonly b: number }

const pill = (page: Page) => page.locator('[data-instant-effect-pill="true"]');

async function runFromMenu(page: Page, operation: 'Auto Contrast' | 'Gaussian Blur' | 'Vivid'): Promise<void> {
  if (operation === 'Vivid') {
    await page.getByRole('button', { name: /^Open Search Commands/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Search Commands' });
    await dialog.getByRole('combobox').fill('Apply Vivid Look');
    await dialog.getByRole('option', { name: /Apply Vivid Look/ }).click();
    return;
  }
  if (operation === 'Auto Contrast') {
    await page.getByRole('button', { name: 'Image', exact: true }).first().click();
    await page.getByRole('menuitem', { name: /^Auto Contrast/ }).click();
    return;
  }
  await page.getByRole('button', { name: 'Filter', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /^Blur/ }).first().hover();
  await page.getByRole('menuitem', { name: /^Gaussian Blur/ }).first().click();
}

function corner(page: Page): Promise<Record<string, Box | null>> {
  return page.evaluate(() => {
    const find = (selector: string): Box | null => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 ? { b: rect.bottom, r: rect.right, x: rect.x, y: rect.y } : null;
    };
    return {
      dock: find('#editor-panel-dock'),
      bell: find('button[aria-label^="Recent notifications,"]'),
      launcher: find('[data-automation-jobs-launcher="true"]'),
      pill: find('[data-instant-effect-pill="true"]'),
      strip: find('[data-contextual-action-bar="true"], [data-contextual-action-bar-collapsed="true"]'),
      viewBar: find('[data-canvas-bottom-controls="true"]'),
    };
  });
}

const meets = (a: Box, b: Box) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;

for (const [width, height, operation, label] of [
  [1440, 900, 'Auto Contrast', 'Auto Contrast'],
  [1440, 900, 'Gaussian Blur', 'Gaussian Blur'],
  [1280, 720, 'Auto Contrast', 'Auto Contrast'],
  [1440, 900, 'Vivid', 'Vivid'],
  [1280, 720, 'Vivid', 'Vivid'],
] as const) {
  test.describe(`at ${width.toString()} x ${height.toString()}`, () => {
    test.use({ viewport: { height, width } });

    test(`${operation} answers back with a pill that steps and undoes it`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page);
      await openFreshEditor(page);
      await openLayeredSample(page);
      await settleRender(page);
      const baseline = await getStatus(page);
      const before = await canvasArtifact(page, testInfo, 'before');

      await runFromMenu(page, operation);
      await expect(pill(page)).toBeVisible();
      await expect(pill(page)).toContainText(label + (operation === 'Gaussian Blur' ? ' Radius 1.5 px' : ' Opacity 100%'));
      if (operation === 'Gaussian Blur') {
        const more = pill(page).getByRole('button', { name: 'More ' + label });
        await expect(more).toBeEnabled();
        await more.click();
        await expect(pill(page)).toContainText('Radius 2 px');
        await pill(page).getByRole('button', { name: 'Less ' + label }).click();
        await expect(pill(page)).toContainText('Radius 1.5 px');
      } else {
        await expect(pill(page).getByRole('button', { name: 'More ' + label })).toBeDisabled();
      }
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-instant-effect-pill]')))).toBe(false);
      await settleRender(page);

      const seats = await corner(page);
      const pillBox = seats.pill!;
      for (const name of ['viewBar', 'bell', 'launcher', 'strip', 'dock'] as const) {
        const other = seats[name];
        if (other) expect(meets(pillBox, other), `pill meets the ${name}`).toBe(false);
      }

      await testInfo.attach('canvas-seats', { body: JSON.stringify(seats, null, 2), contentType: 'application/json' });
      expect((await getStatus(page)).structure.effectCount).toBe(baseline.structure.effectCount + (operation === 'Vivid' ? 2 : 1));
      const added = await canvasArtifact(page, testInfo, 'added');
      const less = pill(page).getByRole('button', { name: 'Less ' + label });
      for (const value of operation === 'Gaussian Blur' ? ['Radius 1 px', 'Radius 0.5 px', 'Radius 0 px'] : ['Opacity 80%', 'Opacity 60%', 'Opacity 40%']) {
        await less.click();
        await expect(pill(page)).toContainText(value);
      }
      expect((await getStatus(page)).history.undoCount).toBe(baseline.history.undoCount + (operation === 'Gaussian Blur' ? 6 : 4));
      if (operation === 'Vivid') {
        const opacities = await page.evaluate(async () => {
          const { useEditorStore } = await import('/src/state/editorStore.ts');
          const state = useEditorStore.getState();
          return state.document?.layers.find((layer) => layer.id === state.activeLayerId)?.effects.slice(-2).map((effect) => effect.opacity);
        });
        expect(opacities).toEqual([0.4, 0.4]);
      }
      const lessened = await canvasArtifact(page, testInfo, 'lessened');
      expect(lessened.hash).not.toBe(added.hash);
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-instant-effect-pill]')))).toBe(false);

      await pill(page).getByRole('button', { name: 'Undo ' + label }).click();
      await expect(pill(page)).toHaveCount(0);
      expect((await getStatus(page)).history.undoCount).toBe(baseline.history.undoCount);
      expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'undone'), before, { maxChangedPixelRatio: 0, maxChannelDelta: 0 });
      errors.assertClean();
    });
  });
}

test('Inspector Looks keeps its own inline Undo without a canvas pill', async ({ page }) => {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().focusPanel('properties');
  });
  const disclosure = page.locator('[data-inspector-section="looks"] > button');
  if (await disclosure.getAttribute('aria-expanded') !== 'true') await disclosure.click();
  const look = page.locator('button[data-look-preset-id="vivid"]');
  await look.scrollIntoViewIfNeeded();
  const before = await getStatus(page);
  await look.click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
  await expect(page.locator('[data-selected-effect-toolbar] button[aria-label^="Undo Apply"]')).toBeVisible();
  await expect(pill(page)).toHaveCount(0);
});

test('Inspector Add picker applies without a canvas pill', async ({ page }) => {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().focusPanel('properties');
  });
  const before = await getStatus(page);
  await page.locator('[data-inspector-primary]').getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search filters and adjustments' }).fill('Gaussian Blur');
  await page.getByRole('button', { name: /^Add Gaussian Blur to / }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
  await expect(pill(page)).toHaveCount(0);
  const inlineUndo = page.locator('[data-selected-effect-toolbar]').getByRole('button', { name: 'Undo Gaussian Blur', exact: true });
  await expect(inlineUndo).toBeVisible();
  await inlineUndo.click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  expect((await getStatus(page)).structure.effectCount).toBe(before.structure.effectCount);
});

test('Next keeps the Auto Contrast follow-ups through Less and More', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Base gradient plate');
    if (!layer) throw new Error('The sample has no base gradient layer.');
    state.setActiveLayer(layer.id);
  });
  const auto = page.locator('[data-contextual-action="editor.image.auto-contrast"]');
  await expect(auto).toBeVisible();
  await runFromMenu(page, 'Auto Contrast');
  await expect(pill(page)).toBeVisible();
  await expect(auto).toHaveCount(0);
  for (const direction of ['Less', 'More']) {
    await pill(page).getByRole('button', { name: direction + ' Auto Contrast', exact: true }).click();
    await expect(pill(page)).toContainText(direction === 'Less' ? '80%' : '100%');
    await expect(auto).toHaveCount(0);
  }
  await pill(page).getByRole('button', { name: 'Undo Auto Contrast', exact: true }).click();
  await expect(auto).toBeVisible();
});
