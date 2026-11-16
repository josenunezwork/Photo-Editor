import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

import { CURVE_EDIT_COPY } from '@/ui/panels/properties/toneWidgetsCopy';
import { openFreshEditor, openLayeredSample, settleRender } from './helpers';

async function openPhoto(page: Page) {
  await openFreshEditor(page);
  await page.locator('#canvas-workspace input[type="file"][accept*=".gimpshop"]').setInputFiles(resolve('samples/scene.png'));
  await expect(page.getByRole('tab', { name: /^Layers panel\./ })).toBeVisible();
}

async function expectCurrentVisible(page: Page) {
  const current = page.locator('[aria-label="History timeline"] [aria-current="step"]');
  await expect(current).toBeVisible();
  await expect.poll(() => current.evaluate(row => {
    const box = row.getBoundingClientRect();
    let top = 0, bottom = innerHeight;
    for (let parent = row.parentElement; parent; parent = parent.parentElement) {
      if (/auto|scroll|hidden/.test(getComputedStyle(parent).overflowY)) {
        const bounds = parent.getBoundingClientRect();
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
    return box.top >= top - 1 && box.bottom <= bottom + 1;
  })).toBe(true);
}

for (const [width, height] of [[1440, 900], [1280, 720]]) {
  test.describe(`dock at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });

    test('Pro keeps text editing first when the selected text layer also has an effect', async ({ page }) => {
      await openFreshEditor(page);
      await openLayeredSample(page);
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Blur/ }).first().hover();
      await page.getByRole('menuitem', { name: /^Gaussian Blur/ }).click();
      await page.getByRole('button', { name: /Current workspace: Essentials/ }).click();
      await expect(page.locator('[data-inspector-primary="effects-secondary"] [data-effect-editor]')).toHaveCount(1);
      await expect.poll(() => page.locator('[data-inspector-primary="text"]').evaluate(element => {
        const box = element.getBoundingClientRect();
        const viewport = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
        return box.top >= viewport.top && box.top < viewport.bottom;
      })).toBe(true);
    });

    test('Pro reveals effect controls and expanded panels, and retains a real divider drag', async ({ page }) => {
      await openPhoto(page);
      for (let index = 0; index < 2; index += 1) await page.getByRole('button', { name: 'Add raster layer', exact: true }).click();
      await page.getByRole('button', { name: /Current workspace: Essentials/ }).click();
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Blur/ }).first().hover();
      await page.getByRole('menuitem', { name: /^Gaussian Blur/ }).click();
      const editor = page.locator('[data-effect-editor]');
      const visibleInInspector = () => editor.evaluate(element => {
        const viewport = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
        const slider = element.querySelector('[role="slider"][aria-label="Size X"]');
        if (!slider) return false;
        const box = slider.getBoundingClientRect();
        return box.top >= viewport.top && box.bottom <= viewport.bottom;
      });
      await editor.getByRole('slider', { name: 'Size X' }).focus();
      await expect.poll(visibleInInspector).toBe(true);
      const focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
      await settleRender(page);
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(focus);
      await page.getByRole('button', { name: /^Expand History panel/ }).click();
      await expectCurrentVisible(page);
      await page.getByRole('button', { name: /^Expand Color panel/ }).click();
      const spectrum = page.getByRole('group', { name: 'Color spectrum with saturation, value, and hue controls' });
      await expect(spectrum).toBeVisible();
      expect(await page.getByRole('button', { name: /^Expand History panel/ }).evaluate(element => element.closest('section')!.getBoundingClientRect().height)).toBe(37);
      for (const control of [spectrum, page.locator('#color-panel-active-hex'),
        page.getByRole('spinbutton', { name: 'Foreground blue channel', exact: true })]) {
        await expect.poll(() => control.evaluate(element => {
          const viewport = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return box.top >= viewport.top && box.bottom <= viewport.bottom;
        })).toBe(true);
      }
      await expect(page.getByRole('region', { name: 'History', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: /^Expand History panel/ }).click();
      await expectCurrentVisible(page);
      await page.getByRole('button', { name: /^Expand Color panel/ }).click();
      const layers = page.getByRole('region', { name: 'Layers', exact: true });
      await expect(layers).toBeInViewport();
      await expect.poll(() => page.locator('[data-layer-list-scroll]').evaluate(element => element.clientHeight)).toBeGreaterThanOrEqual(53);
      const separator = page.getByRole('separator', { name: /Resize Pro dock groups/ });
      const box = (await separator.boundingBox())!;
      const before = Number(await separator.getAttribute('aria-valuenow'));
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 6 });
      await page.mouse.up();
      const saved = await separator.getAttribute('aria-valuenow');
      expect(Number(saved)).toBeLessThan(before);
      await expect.poll(() => page.locator('[data-pro-dock-group="inspector"]').evaluate(group => {
        const panel = group.querySelector('section')!;
        return Math.abs(panel.getBoundingClientRect().height - group.clientHeight) < 2;
      })).toBe(true);
      const placedHeight = await page.locator('[data-pro-dock-group="stack"]').evaluate(element => element.clientHeight);
      await page.getByRole('button', { name: /^Collapse Color panel/ }).click();
      await page.getByRole('button', { name: /^Expand Color panel/ }).click();
      expect(await page.locator('[data-pro-dock-group="stack"]').evaluate(element => element.clientHeight)).toBe(placedHeight);
      expect(await page.evaluate(() => localStorage.getItem('gimpshop:proPanelDockSplit'))).toBe(saved);
      await page.getByRole('button', { name: /Current workspace: Pro/ }).click();
      await page.getByRole('button', { name: /Current workspace: Essentials/ }).click();
      await expect(separator).toHaveAttribute('aria-valuenow', saved!);
      await expect(page.locator('[data-pro-panel-dock]')).toHaveAttribute('data-pro-dock-custom-split', 'true');
    });

    test('twelve layers retain rows, Find stays explicit, and tone controls fit', async ({ page }) => {
      await openFreshEditor(page);
      await openLayeredSample(page);
      await page.getByRole('button', { name: /Current workspace: Essentials/ }).click();
      for (let index = 0; index < 5; index += 1) await page.getByRole('button', { name: 'Add raster layer', exact: true }).click();
      const list = page.locator('[data-layer-list-scroll]');
      await expect.poll(() => list.evaluate(element => element.clientHeight)).toBe((height === 720 ? 5 : 8) * 53);
      await expect(page.getByRole('searchbox', { name: 'Search layers' })).toHaveCount(0);
      const find = page.locator('header [data-layer-find-tools]');
      await find.focus();
      await page.keyboard.press('ControlOrMeta+f');
      await expect(page.getByRole('searchbox', { name: 'Search layers' })).toBeFocused();
      const beforeFind = await page.getByRole('separator', { name: /Resize Pro dock groups/ }).boundingBox();
      await page.keyboard.press('Escape');
      await expect(find).toBeFocused();
      expect(await page.getByRole('separator', { name: /Resize Pro dock groups/ }).boundingBox()).toEqual(beforeFind);
      await page.getByRole('row', { name: 'Layer 9', exact: true }).click();
      for (const type of ['Levels', 'Curves']) {
        await page.getByRole('button', { name: 'Layer', exact: true }).click();
        await page.getByRole('menuitem', { name: 'New Adjustment Layer', exact: true }).hover();
        await page.getByRole('menuitem', { name: 'New ' + type + ' Adjustment Layer', exact: true }).click();
        await expect(page.locator('[data-layer-id][aria-selected="true"]')).toHaveCount(1);
        await expect.poll(() => list.evaluate(element => element.clientHeight)).toBe((height === 720 ? 2 : 4) * 53);
        await expect(page.locator('[data-layer-id][aria-selected="true"]')).toBeInViewport({ ratio: 1 });
        const primary = type === 'Levels' ? page.locator('[data-levels-fields] > div').nth(height === 720 ? 0 : 1)
          : page.locator('[data-tone-primary="curves"]');
        await expect.poll(() => primary.evaluate(element => {
          const box = element.getBoundingClientRect();
          const viewport = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
          return box.top >= viewport.top && box.bottom <= viewport.bottom;
        })).toBe(true);
      }
    });

    test('primary filter controls fit without scrolling', async ({ page }) => {
      await openPhoto(page);
      for (let index = 0; index < 4; index += 1) await page.getByRole('button', { name: 'Add raster layer', exact: true }).click();
      await page.getByRole('button', { name: /Current workspace: Essentials/ }).click();
      for (const [menu, category, effect, controls] of [
        ['Filter', 'Blur', 'Gaussian Blur', ['Size X', 'Size Y']],
        ['Filter', 'Sharpen', 'Unsharp Mask', ['Radius', 'Amount', 'Threshold']],
        ['Image', 'Color', 'Hue-Saturation', ['Hue ranges Master', 'Saturation ranges Master', 'Lightness ranges Master']],
      ] as const) {
        await page.getByRole('button', { name: menu, exact: true }).click();
        await page.getByRole('menuitem', { name: new RegExp('^' + category) }).first().hover();
        await page.getByRole('menuitem', { name: new RegExp('^' + effect) }).click();
        const editor = page.locator('[data-effect-editor]');
        for (const name of controls) {
          for (const control of [editor.getByRole('slider', { name, exact: true }), editor.getByRole('spinbutton', { name: name + ' value', exact: true })]) {
            await expect.poll(() => control.evaluate(element => {
              const box = element.getBoundingClientRect();
              const viewport = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
              return box.top >= viewport.top && box.bottom <= viewport.bottom;
            })).toBe(true);
          }
        }
      }
    });

    test('History reveals current on first visit and on edits without taking focus or following manual scroll', async ({ page }) => {
      await openPhoto(page);
      for (let edit = 0; edit < 20; edit += 1) {
        await page.locator('[data-layer-id]').first().getByRole('button', { name: /^(Hide|Show) / }).click();
      }
      const tab = page.getByRole('tab', { name: /^History panel\./ });
      await tab.click();
      await expectCurrentVisible(page);
      await expect(tab).toBeFocused();
      await page.getByRole('button', { name: 'Image', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Auto Contrast/ }).click();
      await expectCurrentVisible(page);
      if (height === 720) {
        const outer = page.locator('[data-essential-panel-scroll="history"]');
        await expect.poll(() => outer.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
        await page.locator('[data-history-current-state]').hover();
        await page.mouse.wheel(0, -1200);
        await expect.poll(() => outer.evaluate(element => element.scrollTop)).toBe(0);
        await page.getByRole('button', { name: 'Image', exact: true }).click();
        await page.getByRole('menuitem', { name: /^Auto Contrast/ }).click();
        await settleRender(page);
        expect(await outer.evaluate(element => element.scrollTop)).toBe(0);
      }
      const timeline = page.getByRole('listbox', { name: 'History timeline' });
      await timeline.hover();
      await page.mouse.wheel(0, -1800);
      await expect.poll(() => timeline.evaluate(element => element.scrollTop)).toBe(0);
      await page.getByRole('button', { name: 'Image', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Auto Contrast/ }).click();
      await settleRender(page);
      expect(await timeline.evaluate(element => element.scrollTop)).toBe(0);
    });
  });
}
