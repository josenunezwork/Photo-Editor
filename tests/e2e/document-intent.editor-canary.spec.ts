import { resolve } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { CLOSE_DOCUMENT_DIALOG_COPY as CLOSE } from '@/ui/dialogs/CloseDocumentDialog.copy';

import { collectBrowserErrors, getStatus, mainCanvas, openFreshEditor, settleRender } from './helpers';

async function dropPhoto(page: Page, target: { x: number; y: number }): Promise<void> {
  const session = await page.context().newCDPSession(page);
  try {
    const data = { items: [], files: [resolve('samples/scene.png')], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await session.send('Input.dispatchDragEvent', { type, ...target, data });
    }
  } finally {
    await session.detach();
  }
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test.describe(`document intent at ${viewport.width.toString()} × ${viewport.height.toString()}`, () => {
    test.use({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });

    test('keeps Hub imports, clean Undo, close-copy delivery, and parameter History truthful', async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page);
      await openFreshEditor(page);
      await page.locator('input[type="file"]').first().setInputFiles(resolve('samples/scene.png'));
      await expect(page.locator('#project-hub')).toBeHidden();
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
      await expect(page.getByRole('tab', { name: 'scene', exact: true })).toBeVisible();

      const canvas = mainCanvas(page);
      await canvas.hover({ position: { x: 200, y: 200 } });
      const bounds = (await canvas.boundingBox())!;
      await page.mouse.down();
      await page.mouse.move(bounds.x + 230, bounds.y + 225, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
      await expect(page.getByRole('tab', { name: 'scene', exact: true })).toBeVisible();
      await expect(page.getByText('No unsaved changes', { exact: true })).toBeVisible();
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('clean-undo.png') });
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(page.getByRole('tab', { name: 'scene, unsaved changes', exact: true })).toBeVisible();

      await page.getByRole('button', { name: 'Close scene, unsaved changes', exact: true }).click();
      const close = page.getByRole('alertdialog', { name: 'Close Document', exact: true });
      await expect(close.getByRole('button', { name: CLOSE.saveCopy, exact: true })).toBeVisible();
      await expect(close.getByRole('button', { name: 'Save and Close', exact: true })).toHaveCount(0);
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('close-save-copy.png') });
      const download = page.waitForEvent('download');
      await close.getByRole('button', { name: CLOSE.saveCopy, exact: true }).click();
      expect((await download).suggestedFilename()).toBe('scene.gimpshop');
      await expect(close.getByText(CLOSE.copyRequested, { exact: true })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'scene, unsaved changes', exact: true, includeHidden: true })).toHaveCount(1);
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('copy-needs-close-decision.png') });
      await close.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(close).toBeHidden();

      await page.getByRole('button', { name: 'Back to the Project Hub', exact: true }).click();
      await page.locator('[data-hub-nav="start"]').click();
      const target = page.getByRole('heading', { name: START_SECTION_COPY.dropHeadline, exact: true });
      await target.hover(); const dropBounds = (await target.boundingBox())!;
      await dropPhoto(page, { x: dropBounds.x + 20, y: dropBounds.y + 10 });
      await expect(page.locator('#project-hub')).toBeHidden();
      await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('hub-drop-opens.png') });

      const tabs = page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab');
      await tabs.first().click();
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
      await tabs.last().click();
      await canvas.hover({ position: { x: 220, y: 220 } });
      const canvasBounds = (await canvas.boundingBox())!;
      await dropPhoto(page, { x: canvasBounds.x + 220, y: canvasBounds.y + 220 });
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);
      await expect(tabs).toHaveCount(2);
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);

      await page.getByRole('button', { name: 'Back to the Project Hub', exact: true }).click();
      await page.evaluate(async () => {
        const response = await fetch('/samples/scene.png');
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await response.blob() })]);
      });
      await page.locator('#project-hub').getByRole('heading', { name: START_SECTION_COPY.dropHeadline, exact: true }).click();
      await page.keyboard.press('ControlOrMeta+v');
      await expect(page.locator('#project-hub')).toBeHidden();
      await expect(tabs).toHaveCount(3);
      await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
      await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);

      await page.getByRole('button', { name: 'Filter', exact: true }).first().click();
      await page.getByRole('menuitem', { name: /^Blur/ }).first().hover();
      await page.getByRole('menuitem', { name: /^Gaussian Blur/ }).first().click();
      await page.locator('[data-instant-effect-pill]').getByRole('button', { name: /Gaussian Blur/ }).first().click();
      const size = page.getByRole('spinbutton', { name: 'Size X value', exact: true });
      await size.fill('4'); await size.press('Enter');
      await page.getByRole('tab', { name: /History/ }).click();
      await expect(page.getByText('Gaussian Blur: Size X', { exact: true }).first()).toBeVisible();
      await settleRender(page);
      await page.screenshot({ path: testInfo.outputPath('effect-parameter-history.png') });
      errors.assertClean();
    });
  });
}
