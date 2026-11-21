import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { openFreshEditor } from './helpers';
import { openPublicAsk } from './cp-acceptance-fixtures';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { TONE_KEPT_NO_PEERS } from '@/lib/marketplace/toneMatch';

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

test('Ask matches product views and backdrops while preserving an unrelated subject through Keep and Undo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  for (const [name, subject, backdrop] of [
    ['SHOE_1.png', [39, 36, 34], [227, 215, 208]],
    ['SHOE_2.png', [48, 45, 43], [236, 235, 234]],
    ['bottle.png', [170, 174, 181], [241, 239, 238]],
  ] as const) {
    const png = new PNG({ width: 240, height: 240 });
    for (let y = 0; y < 240; y += 1) {
      for (let x = 0; x < 240; x += 1) {
        png.data.set([...(x >= 60 && x < 180 && y >= 45 && y < 195 ? subject : backdrop), 255], (y * 240 + x) * 4);
      }
    }
    const dataUrl = 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
    await page.evaluate(payload => window.gimpshopAutomation!.openImageDataUrl(payload), { dataUrl, name });
  }

  const status = () => page.evaluate(() => window.gimpshopAutomation!.getStatus());
  const pixels = () => page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const { data, width, height } = useEditorStore.getState().resourceBridge!.captureCompositeSample(256)!;
    const centre = 4 * (Math.floor(height / 2) * width + Math.floor(width / 2));
    return { backdrop: Array.from(data.slice(0, 4)), subject: Array.from(data.slice(centre, centre + 4)) };
  });
  const before = await pixels();
  const beforeHistory = (await status()).history.undoCount;
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');
  await composer.fill('make all open photos consistent');
  await composer.press('Enter');
  const review = page.locator('[data-ask-set-review="true"]');
  const toneSummary = [
    ASK_SET_REVIEW_COPY.matchedProductGroups(1),
    ASK_SET_REVIEW_COPY.toneKeptNoPeersCount(1),
  ].join(' · ');
  await expect(review.getByText(toneSummary, { exact: true })).toBeVisible();
  const bottle = review.locator('article[data-ask-set-tile]').filter({ has: page.getByText('bottle', { exact: true }) });
  await expect(bottle.getByText(TONE_KEPT_NO_PEERS, { exact: false })).toBeVisible();
  expect(await pixels()).toEqual(before);
  expect((await status()).history.undoCount).toBe(beforeHistory);

  await bottle.locator('[data-ask-set-keep]').click();
  await expect.poll(async () => (await status()).history.undoCount).toBe(beforeHistory + 1);
  expect((await pixels()).subject).toEqual(before.subject);
  expect((await pixels()).backdrop).not.toEqual(before.backdrop);
  await bottle.locator('[data-ask-set-undo]').click();
  await expect.poll(pixels).toEqual(before);
  expect((await status()).history.undoCount).toBe(beforeHistory);
});
