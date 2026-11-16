import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { attachCpEvidence, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { openFreshEditor } from './helpers';

test('background Keep opens an enclosed studio hole while protecting a white label and the original photo', async ({ page }, testInfo) => {
  const diagnostics: string[] = [], failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    const known = /^INFO: \[(?:environment|accelerator_registry|gpu_registry|cpu_registry|gpu_environment|compiled_model)\.(?:cc|h):\d+\] /u.test(text)
      || text === 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'
      || /^WARNING: \[npu_registry\.cc:\d+\] NPU accelerator could not be loaded and registered: kLiteRtStatusErrorInvalidArgument\.$/u.test(text);
    (known ? diagnostics : failures).push(text);
  });
  await openFreshEditor(page);
  const size = 1000, png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const body = x >= 200 && x < 800 && y >= 150 && y < 850;
    const hole = (x - 500) ** 2 + (y - 550) ** 2 < 90 ** 2;
    const label = x >= 350 && x < 650 && y >= 230 && y < 330;
    png.data.set(body && !hole && !label ? [80, 40, 20, 255] : [255, 255, 255, 255], (y * size + x) * 4);
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"]').setInputFiles({ name: 'studio cutout.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().document?.width)).toBe(size);
  const read = () => page.evaluate(async () => {
    const state = (await import('/src/state/editorStore.ts')).useEditorStore.getState();
    const doc = state.document!, source = doc.layers.find(layer => layer.type === 'raster')!;
    const pixels = state.resourceBridge?.readLayerPixels?.(source);
    const digest = pixels ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(pixels.data)))) : null;
    const adjustment = doc.layers.find(layer => layer.type === 'adjustment');
    const mask = adjustment && state.resourceBridge?.readMaskPixels?.(adjustment);
    const at = (x: number, y: number) => mask ? mask.data[(y * mask.width + x) * 4] : null;
    return { undo: state.history.undoStack.length, layers: doc.layers.length, digest, hole: at(500, 550), label: at(500, 280), body: at(300, 550) };
  });
  const original = await read();
  const host = await openPublicAsk(page);
  const keep = await submitPublicAsk(page, 'Darken the background');
  expect(await read()).toEqual(original);
  await keep.click();
  await expect(host.locator('[data-ask-kept-receipt="true"]')).toBeVisible();
  expect(await read()).toMatchObject({ undo: 1, layers: 2, digest: original.digest, hole: 255, label: 0, body: 0 });
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toEqual(original);
  await attachCpEvidence(testInfo, 'local-model-diagnostics.json', JSON.stringify(diagnostics), 'application/json');
  expect(failures).toEqual([]);
});
