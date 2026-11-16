import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

import { getBlendModeDefinition } from '@/engine/blendModes';
import { LAYER_GROUPING_REVIEW_COPY as GROUP } from '@/ui/panels/layer-grouping-lazy/layerGroupingReviewCopy';
import { LAYER_GROUPING_WORKFLOW_COPY as GROUP_WORKFLOW } from '@/ui/panels/layerGroupingWorkflowCopy';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as BLEND } from '@/ui/panels/layerBlendModeWorkflowCopy';
import { EFFECT_WORKSPACE_COPY as EFFECT, effectWorkspaceActionLabel } from '@/ui/panels/properties/effectWorkspaceCopy';
import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

async function openPhoto(page: Page) {
  await openFreshEditor(page);
  await page.locator('input[type=file]').first().setInputFiles(resolve('samples/scene.png'));
  await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
}
async function blur(page: Page) {
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Blur', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'Gaussian Blur', exact: true }).click();
  await page.getByRole('button', { name: 'Open Gaussian Blur in Inspector, Radius 1.5 px', exact: true }).click();
}

for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
  test.describe(`${width.toString()} × ${height.toString()} inspector review`, () => {
    test.use({ viewport: { width, height } });
    test('effects reopen three times with Inspector mounted and parameters ahead of management', async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page);
      await openPhoto(page);
      await blur(page);
      const management = page.locator('[data-effect-management]');
      await expect(management).not.toHaveAttribute('open');
      await expect(page.getByRole('button', { name: EFFECT.revealSelected })).toHaveCount(0);
      for (const name of ['Size X', 'Size Y']) {
        const slider = page.getByRole('slider', { name, exact: true });
        await expect(slider).toBeInViewport();
        const box = await slider.boundingBox();
        expect(box!.y + box!.height).toBeLessThan(height - 50);
      }
      await page.getByText(EFFECT.actions, { exact: true }).click();
      await expect(page.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'Gaussian Blur'), exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(management).not.toHaveAttribute('open');
      await page.getByRole('button', { name: 'File', exact: true }).click();
      const downloaded = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: /^Save Project(?! As)/ }).click();
      const archive = testInfo.outputPath('effects.gimpshop');
      await (await downloaded).saveAs(archive);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const tabs = await page.locator('[data-document-tab]').count();
        await page.locator('input[type=file]').first().setInputFiles(archive);
        await expect(page.locator('[data-document-tab]')).toHaveCount(tabs + 1);
        await expect(page.getByRole('navigation', { name: 'Open documents', exact: true })).toHaveAttribute('data-document-tabs-busy', 'false');
        await expect(page.getByRole('slider', { name: 'Size X', exact: true })).toBeInViewport();
        expect((await getStatus(page)).history.undoCount).toBe(0);
        expect((await getStatus(page)).structure.effectCount).toBe(1);
        await expect.poll(() => page.evaluate(async () => {
          const { useEditorStore } = await import('/src/state/editorStore.ts');
          const state = useEditorStore.getState();
          return state.selectedEffectId === state.document?.layers.find((layer) => layer.id === state.activeLayerId)?.effects[0]?.id;
        })).toBe(true);
      }
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('reopened-inspector.png') });
      errors.assertClean();
    });
    test('grouping leads with names, confirms in view, and bottom-layer blend explains checkerboard', async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page);
      await openPhoto(page);
      await page.getByRole('tab', { name: /^Layers/ }).click();
      const before = (await getStatus(page)).history.undoCount;
      await page.getByRole('button', { name: GROUP_WORKFLOW.launcher, exact: true }).click();
      await page.getByRole('menuitem', { name: GROUP_WORKFLOW.selection, exact: true }).click();
      const review = page.getByRole('dialog', { name: GROUP.title, exact: true });
      await expect(review.locator('details')).not.toHaveAttribute('open');
      await expect(review.getByText('scene', { exact: true }).first()).toBeVisible();
      await expect(review.getByRole('button', { name: GROUP.apply, exact: true })).toBeInViewport();
      expect((await getStatus(page)).history.undoCount).toBe(before);
      await review.getByRole('textbox', { name: GROUP.name, exact: true }).fill('Retouch group');
      await review.getByRole('button', { name: GROUP.apply, exact: true }).click();
      await expect(review.getByRole('status')).toHaveText(GROUP_WORKFLOW.applied('Retouch group'));
      await expect(review.getByRole('status')).toBeInViewport();
      await expect(review.getByRole('textbox')).toHaveCount(0);
      await expect(review.getByRole('button', { name: GROUP.done, exact: true }).nth(1)).toBeFocused();
      expect((await getStatus(page)).history.undoCount).toBe(before + 1);
      await page.screenshot({ path: testInfo.outputPath('group-created.png') });
      await review.getByRole('button', { name: GROUP.done, exact: true }).first().click();
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Undo / }).click();
      expect((await getStatus(page)).structure.groupCount).toBe(0);
      const blend = page.getByRole('combobox', { name: 'Blend mode for layer scene', exact: true });
      await blend.click();
      await page.getByRole('option', { name: 'Multiply', exact: true }).hover();
      expect((await getStatus(page)).history.undoCount).toBe(before);
      await page.keyboard.press('Escape');
      expect((await getStatus(page)).activeLayer?.blendMode).toBe('normal');
      await blend.click();
      await page.getByRole('option', { name: 'Multiply', exact: true }).click();
      const guidance = page.getByRole('note').getByRole('button', { name: BLEND.backdrop('Multiply'), exact: true });
      await expect(guidance).toContainText(BLEND.backdropSummary);
      await guidance.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('tooltip')).toHaveText(BLEND.backdrop('Multiply'));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('blend-explanation.png') });
      await blend.click();
      await page.getByRole('option', { name: 'Normal', exact: true }).click();
      await expect(page.getByRole('note')).toHaveCount(0);
      expect((await getStatus(page)).activeLayer?.blendMode).toBe('normal');
      for (const id of ['erase', 'split', 'color-erase'] as const) {
        const mode = getBlendModeDefinition(id);
        await blend.click();
        await page.getByRole('option', { name: mode.label, exact: true }).click();
        const removalGuidance = page.getByRole('note').getByRole('button', { name: BLEND.removesBackdrop(mode.label), exact: true });
        await expect(removalGuidance).toContainText(BLEND.removesBackdropSummary);
        await removalGuidance.click();
        await expect(page.getByRole('tooltip')).toHaveText(BLEND.removesBackdrop(mode.label));
        await page.keyboard.press('Escape');
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await blend.click();
        await page.getByRole('option', { name: 'Normal', exact: true }).click();
        await expect(page.getByRole('note')).toHaveCount(0);
      }
      errors.assertClean();
    });
  });
}
