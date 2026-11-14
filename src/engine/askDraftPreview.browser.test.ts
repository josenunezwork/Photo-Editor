import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('Ask preview compositor', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('renders equivalent document-relative grain at fit without mutating the source', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const canvas = document.createElement('canvas'); canvas.width = 375; canvas.height = 250;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        const frames: Uint8Array[] = [];
        let unchanged = true;
        try {
          for (const width of [1500, 6000]) {
            const height = width * 2 / 3;
            const image = document.createElement('canvas'); image.width = width; image.height = height;
            const context = image.getContext('2d')!;
            const gradient = context.createLinearGradient(0, 0, width, height);
            gradient.addColorStop(0, '#193f67'); gradient.addColorStop(1, '#b2a37d');
            context.fillStyle = gradient; context.fillRect(0, 0, width, height);
            const source = layers.createRasterLayer({ id: `source-${width}`, name: 'photo', width, height });
            renderer.uploadImageToLayer(source.id, image);
            const adjustment = layers.createAdjustmentLayer({ id: `grain-${width}`, name: 'grain', width, height,
              effects: [{ id: 'grain', type: 'film-grain', enabled: true, params: { size: width / 1500, intensity: 0.08, seed: 12 } }] });
            const model = docs.createDocument({ name: 'preview', width, height, layers: [source, adjustment] });
            const witness = renderer.captureDocumentResourceWitness(model);
            renderer.renderDraftPreview(model, { zoom: 375 / width, panX: 0, panY: 0 }, { width: 375, height: 250, dpr: 1 });
            const frame = new Uint8Array(375 * 250 * 4);
            gl.readPixels(0, 0, 375, 250, gl.RGBA, gl.UNSIGNED_BYTE, frame);
            frames.push(frame);
            unchanged &&= witness !== null && renderer.documentResourceWitnessMatches(witness);
            renderer.resources.dispose(source.id);
          }
          let difference = 0;
          for (let index = 0; index < frames[0]!.length; index += 1) difference += Math.abs(frames[0]![index]! - frames[1]![index]!);
          const red = Array.from(frames[0]!.filter((_, index) => index % 4 === 0));
          return { unchanged, meanDifference: difference / frames[0]!.length, contrast: Math.max(...red) - Math.min(...red) };
        } finally { renderer.dispose(); }
      });
      expect(result.unchanged).toBe(true);
      expect(result.contrast).toBeGreaterThan(25);
      // A three-level average allows 8-bit gradient and GPU resampling rounding.
      expect(result.meanDifference).toBeLessThan(3);
    } finally { await page.close(); }
  }, 120_000);
});
