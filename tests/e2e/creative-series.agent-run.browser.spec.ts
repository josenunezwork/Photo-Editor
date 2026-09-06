import { expect, test } from '@playwright/test';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/** Pixel proof for the real production adapter; the rollout spec owns its reachable UI mount. */
test('actual-recipe rehearsal renders both saved sources through GL and releases every preview', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const result = await page.evaluate(async () => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot, loadProjectDocumentComposite } = await import('/src/lib/library/projectDocuments.ts');
    const { createProjectSeriesRehearsalHostV1 } = await import('/src/ui/automation/agentRun/project/projectSeriesRehearsalAdapter.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const beforeDocument = useEditorStore.getState().document;
    const targets = [];
    for (const value of [64, 96]) {
      const document = createBlankDocument(320, 160, `Neutral ${value}`);
      const data = new Uint8Array(320 * 160 * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255; }
      const pixels = { width: 320, height: 160, data };
      const tileDocumentId = await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
      targets.push({ documentRefId: document.id, title: document.name, tileDocumentId });
    }
    const host = createProjectSeriesRehearsalHostV1();
    await new Promise<void>((resolve) => {
      const unsubscribe = host.subscribe((state) => { if (state.status === 'complete' || state.status === 'unavailable') { unsubscribe(); resolve(); } });
      host.start({ targets, steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 1, blackLevel: 0 } }] });
    });
    const state = host.getState();
    const faces = [];
    const urls: string[] = [];
    for (const tile of state.tiles) {
      const samples = [];
      for (const url of [tile.beforeUrl, tile.afterUrl]) {
        if (!url) throw new Error('Expected both actual preview faces.');
        urls.push(url);
        const bitmap = await createImageBitmap(await (await fetch(url)).blob());
        // Incidental decode/readback only: filters and compositing ran in the production GL adapter.
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const context = canvas.getContext('2d'); if (!context) throw new Error('Readback unavailable.');
        context.drawImage(bitmap, 0, 0); bitmap.close();
        samples.push({ width: canvas.width, height: canvas.height, pixel: [...context.getImageData(0, 0, 1, 1).data] });
      }
      faces.push(samples);
    }
    host.release();
    const sourceValues = [];
    for (const target of targets) sourceValues.push((await loadProjectDocumentComposite(target.tileDocumentId))?.data[0]);
    return { status: state.status, faces, sourceValues, editorUnchanged: useEditorStore.getState().document === beforeDocument, releasedTiles: host.getState().tiles.length, uniqueUrls: new Set(urls).size };
  });
  expect(result.status).toBe('complete');
  expect(result.sourceValues).toEqual([64, 96]);
  expect(result.editorUnchanged).toBe(true);
  expect(result.releasedTiles).toBe(0);
  expect(result.uniqueUrls).toBe(4);
  for (let index = 0; index < result.faces.length; index += 1) {
    const [before, after] = result.faces[index];
    expect([before.width, before.height, after.width, after.height]).toEqual([192, 96, 192, 96]);
    const original = [64, 96][index];
    expect(before.pixel).toEqual([original, original, original, 255]);
    const srgb = original / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    const doubled = linear * 2;
    const expected = Math.round((doubled <= 0.0031308 ? doubled * 12.92 : 1.055 * doubled ** (1 / 2.4) - 0.055) * 255);
    for (const channel of after.pixel.slice(0, 3)) expect(Math.abs(channel - expected)).toBeLessThanOrEqual(1);
    expect(after.pixel[3]).toBe(255);
  }
  errors.assertClean();
});
