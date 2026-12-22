import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Straighten Auto must read the horizon of the photo, not the straight edge of a look's mask. */
describe('Straighten Auto on a photo with masked looks', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('proposes the same angle with and without them', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const found = await page.evaluate(async () => {
        const [{ Compositor }, docs, layers, crop, straighten] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/tools/cropGeometry.ts")'),
          (0, eval)('import("/src/tools/autoStraighten.ts")'),
        ]) as [typeof import('@/engine/Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('./cropGeometry'), typeof import('./autoStraighten')];
        const width = 1200, height = 800, k = width / 700;
        const pixels = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const at = (y - 400) * Math.cos(.06) - (x - 600) * Math.sin(.06);
          pixels.set([...(at < -40 ? [170, 190, 225] : at < 0 ? [60, 70, 90] : [120, 140, 100]), 255], (y * width + x) * 4);
        }
        const box = (x0: number, y0: number, w: number, h: number) => Float32Array.from({ length: width * height }, (_, i) => {
          const x = i % width, y = Math.floor(i / width);
          return x >= Math.round(x0 * k) && x < Math.round((x0 + w) * k) && y >= Math.round(y0 * k) && y < Math.round((y0 + h) * k) ? 1 : 0;
        });
        const look = (id: string, exposure: number, maskProperties: object) => {
          const effect = { id: `${id}-exposure`, type: 'exposure' as const, enabled: true, params: { exposure, blackLevel: 0 } };
          return { ...layers.createAdjustmentLayer({ id, name: id, width, height, effects: [effect] }), hasMask: true, maskProperties };
        };
        const top = box(0, 0, 700, 250), middle = box(200, 120, 260, 200);
        const cases = {
          none: [], inverted: [[look('a', 1, { inverted: true, offset: { x: -40.5, y: 22.7 } }), middle] as const],
          several: [[look('a', .8, { offset: { x: 60, y: 30 } }), top] as const, [look('b', -.8, { offset: { x: -80.5, y: 60 } }), middle] as const],
        };
        const out: Record<string, { seen: number; proposed: number }> = {};
        for (const [name, looks] of Object.entries(cases)) {
          const renderer = new Compositor(document.createElement('canvas'));
          const photo = layers.createRasterLayer({ id: 'photo', name: 'Photo', width, height });
          const model = docs.createDocument({ id: name, name, width, height, layers: [photo, ...looks.map(([layer]) => layer)] });
          renderer.uploadPixelsToLayer('photo', width, height, pixels);
          for (const [layer, mask] of looks) { renderer.uploadPixelsToLayer(layer.id, width, height, new Uint8Array(width * height * 4)); renderer.resources.uploadMaskData(layer.id, width, height, mask); }
          const degrees = (sampled: typeof model) => (straighten.proposeStraighten(renderer.captureCompositeSample(sampled, 384))?.angle ?? NaN) * 180 / Math.PI;
          out[name] = { seen: degrees(model), proposed: degrees(crop.documentForStraightenAuto(model)) };
          renderer.dispose();
        }
        return out;
      });
      expect(found.none!.proposed).toBeCloseTo(-3.5, 5);
      expect(found.inverted!.proposed).toBeCloseTo(-3.5, 5);
      expect(found.several!.proposed).toBeCloseTo(-3.5, 5);
      // The photo as shown does mislead it, which is what this test is about.
      expect(found.inverted!.seen).toBeCloseTo(0, 5);
      expect(found.several!.seen).toBeCloseTo(0, 5);
    } finally { await page.close(); }
  }, 60_000);
});
