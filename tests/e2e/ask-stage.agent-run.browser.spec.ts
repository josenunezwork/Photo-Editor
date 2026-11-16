import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';
import { openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  for (const mode of ['essentials', 'pro'] as const) {
    test(`Ask stage restores the dock and respects a panel: ${size.width}, ${mode}`, async ({ page }, testInfo) => {
      await page.setViewportSize(size);
      const errors = collectBrowserErrors(page);
      await openFreshEditor(page);
      await openLayeredSample(page);
      if (mode === 'pro') await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
      const layout = () => page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        const state = useEditorStore.getState();
        return { width: state.panelWidth, selected: state.activeEssentialPanel, collapsed: state.collapsedPanels, shown: state.showPanels };
      });
      const before = await layout();
      const entry = page.locator('[data-agent-run-topbar-shortcut]');
      const host = await openPublicAsk(page);
      const composer = host.locator('[data-ask-composer]');
      await expect(composer).toBeFocused();
      const rail = page.locator('[data-ask-panel-rail]');
      await expect(rail).toBeVisible();
      await expect(page.locator('[data-contextual-action-bar]')).toBeHidden();
      expect(await layout()).toEqual(before);
      const canvas = (await page.locator('#canvas-workspace').boundingBox())!;
      expect(canvas.width).toBeGreaterThanOrEqual(mode === 'pro' ? 776 : 812);
      await expect.poll(() => page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        return useEditorStore.getState().viewportFollowsCanvas;
      })).toBe(true);
      const row = await page.locator('[data-canvas-bottom-controls], [data-canvas-notification-seat], [data-automation-jobs-launcher]').evaluateAll(elements => elements
        .filter(element => element.getClientRects().length > 0)
        .map(element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
      for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) {
        expect(row[i]!.right <= row[j]!.left || row[j]!.right <= row[i]!.left).toBe(true);
        expect(Math.abs(row[i]!.bottom - row[j]!.bottom)).toBeLessThanOrEqual(1);
      }
      await testInfo.attach('ask-stage.png', { body: await page.screenshot(), contentType: 'image/png' });
      await testInfo.attach('ask-stage-geometry.json', { body: JSON.stringify({ size, mode, canvas, row }), contentType: 'application/json' });
      await host.getByRole('button', { name: ASK_COPY.close, exact: true }).click();
      await expect(rail).toBeHidden();
      await expect(entry).toBeFocused();
      expect(await layout()).toEqual(before);
      await expect(page.locator('#editor-panel-dock')).toBeVisible();
      await entry.click();
      await expect(rail).toBeVisible();
      await rail.getByRole('button', { name: 'History', exact: true }).click();
      await expect(rail).toBeHidden();
      await expect(page.locator('#editor-panel-dock')).toBeVisible();
      await expect(host).toBeVisible();
      await composer.fill('Keep these words');
      await entry.click();
      await expect(rail).toBeHidden();
      await expect(composer).toHaveValue('Keep these words');
      const zoom = page.locator('[data-canvas-bottom-controls] input');
      await zoom.fill('75'); await zoom.press('Enter');
      await expect(zoom).toHaveValue('75');
      const beforeEdit = await getStatus(page);
      const framed = beforeEdit.viewport;
      await page.locator('#canvas-workspace').focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeEdit.history.undoCount + 1);
      expect((await getStatus(page)).viewport).toEqual(framed);
      await host.getByRole('button', { name: ASK_COPY.close, exact: true }).click();
      await entry.click();
      await expect(rail).toBeVisible();
      errors.assertClean();
    });
  }
}


for (const appearance of ['dark', 'light'] as const) {
test(`draft review preserves ${appearance} control contrast for pointer, keyboard and contrast preferences`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: appearance });
  const fadedOpacity = appearance === 'dark' ? '0.6' : '1';
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  const host = await openPublicAsk(page);
  const rail = page.locator('#editor-tool-rail');
  const options = page.locator('section.graphite-top[data-document-state="ready"]');
  const dock = page.locator('[data-ask-panel-rail]');
  const canvas = page.locator('#canvas-workspace');
  const regions = [rail, options, dock];
  for (const region of regions) await expect(region).toHaveCSS('opacity', '1');
  await submitPublicAsk(page, 'Make it warmer');
  const bar = page.locator('[data-ask-draft-bar]');
  await expect(bar).toBeVisible();
  await canvas.hover({ position: { x: 100, y: 300 } });
  for (const region of regions) await expect(region).toHaveCSS('opacity', fadedOpacity);
  await expect(host).toHaveCSS('opacity', '1');
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(canvas).toHaveCSS('opacity', '1');
  for (const region of regions) {
    await region.hover();
    await expect(region).toHaveCSS('opacity', '1');
    await canvas.hover({ position: { x: 100, y: 300 } });
    await region.locator('input:not([disabled]), button:not([disabled]), [tabindex="0"]').first().focus();
    await page.keyboard.press('Tab');
    await expect(region).toHaveCSS('opacity', '1');
    await host.locator('[data-ask-composer]').focus();
    await expect(region).toHaveCSS('opacity', fadedOpacity);
  }
  const before = bar.getByRole('button', { name: ASK_COPY.holdBefore, exact: true });
  await expect(before).toBeEnabled();
  await before.focus();
  await page.keyboard.down('Space');
  await expect(page.locator('[data-ask-before-layer="hold"]')).toBeVisible();
  for (const region of regions) await expect(region).toHaveCSS('opacity', fadedOpacity);
  await page.keyboard.up('Space');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const region of regions) await expect(region).toHaveCSS('transition-property', 'none');
  await page.emulateMedia({ contrast: 'more' });
  for (const region of regions) await expect(region).toHaveCSS('opacity', '1');
  await page.emulateMedia({ contrast: 'no-preference' });
  const marquee = rail.getByRole('button', { name: 'Marquee tool, shortcut M', exact: true });
  await marquee.click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('marquee');
  await expect(rail).toHaveCSS('opacity', '1');
  await host.locator('[data-ask-composer]').focus();
  await canvas.hover({ position: { x: 100, y: 300 } });
  await expect(rail).toHaveCSS('opacity', fadedOpacity);
  await bar.getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
  await expect(bar).toBeHidden();
  for (const region of regions) await expect(region).toHaveCSS('opacity', '1');
  await canvas.focus();
  await page.keyboard.down('Backslash');
  await expect(canvas).toHaveAttribute('data-effect-comparison-mode', 'peek');
  for (const region of regions) await expect(region).toHaveCSS('opacity', fadedOpacity);
  await page.keyboard.up('Backslash');
  for (const region of regions) await expect(region).toHaveCSS('opacity', '1');
});
}
