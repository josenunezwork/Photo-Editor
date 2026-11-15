import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';
import { openPublicAsk } from './cp-acceptance-fixtures';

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
