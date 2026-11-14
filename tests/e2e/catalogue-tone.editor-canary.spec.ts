import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { openFreshEditor } from './helpers';

const policy = {
  allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
  caps: { exposure: 500, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
  target: { exposure: .3, whiteBalance: 'keep-cast' as const }, holdIfUncertain: false,
};

test('applies measured effects once and undoes them; invalid policy cannot publish', async ({ page }) => {
  await openFreshEditor(page);
  const png = new PNG({ width: 64, height: 64 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([90, 90, 90, 255], i);
  const dataUrl = 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
  await page.evaluate(async data => window.gimpshopAutomation!.openImageDataUrl({ dataUrl: data, name: 'tone.png' }), dataUrl);
  const sample = () => page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return Array.from(useEditorStore.getState().resourceBridge!.captureCompositeSample(256)!.data);
  });
  const originalPixels = await sample();
  const before = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  const report = await page.evaluate(p => window.gimpshopAutomation!.correctPhotoTone(p), policy);
  expect(report.operations.length).toBeGreaterThan(0);
  expect(await sample()).not.toEqual(originalPixels);
  const after = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  expect(after.history.undoCount).toBe(before.history.undoCount + 1);
  expect(after.structure.effectCount).toBe(before.structure.effectCount + report.operations.length);
  await expect(page.evaluate(() => window.gimpshopAutomation!.correctPhotoTone({} as never))).rejects.toThrow();
  expect(await page.evaluate(() => window.gimpshopAutomation!.getStatus())).toEqual(after);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation!.getStatus().history.undoCount)).toBe(before.history.undoCount);
  const undone = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  expect(undone.structure.effectCount).toBe(before.structure.effectCount);
  expect(undone.structure.layerCount).toBe(before.structure.layerCount);
  expect(await sample()).toEqual(originalPixels);
});
