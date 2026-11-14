import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('Ask preview compositor', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each(['film-grain', 'gaussian-blur', 'glow'] as const)('renders equivalent document-relative %s at fit without mutating the source', async type => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async type => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const canvas = document.createElement('canvas'); canvas.width = 375; canvas.height = 250;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        const frames: Uint8Array[] = [], nativeFrames: Uint8Array[] = [];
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
            const factor = width / 1500;
            const params: Record<string, number> = type === 'film-grain' ? { size: factor, intensity: 0.08, seed: 12 }
              : type === 'gaussian-blur' ? { stdDevX: 3 * factor, stdDevY: 3 * factor } : { radius: 8 * factor, brightness: 0.15 };
            const adjustment = layers.createAdjustmentLayer({ id: `grain-${width}`, name: 'grain', width, height,
              effects: [{ id: 'treatment', type, enabled: true, params }] });
            const model = docs.createDocument({ name: 'preview', width, height, layers: [source, adjustment] });
            const witness = renderer.captureDocumentResourceWitness(model);
            renderer.renderDraftPreview(model, { zoom: 375 / width, panX: 0, panY: 0 }, { width: 375, height: 250, dpr: 1 });
            const frame = new Uint8Array(375 * 250 * 4);
            gl.readPixels(0, 0, 375, 250, gl.RGBA, gl.UNSIGNED_BYTE, frame);
            frames.push(frame);
            renderer.invalidate();
            nativeFrames.push(renderer.captureCompositeSample(model, 375).data.slice());
            unchanged &&= witness !== null && renderer.documentResourceWitnessMatches(witness);
            renderer.resources.dispose(source.id);
          }
          let difference = 0, nativeDifference = 0;
          for (let index = 0; index < frames[0]!.length; index += 1) difference += Math.abs(frames[0]![index]! - frames[1]![index]!);
          for (let index = 0; index < nativeFrames[0]!.length; index += 1) nativeDifference += Math.abs(nativeFrames[0]![index]! - nativeFrames[1]![index]!);
          const red = Array.from(frames[0]!.filter((_, index) => index % 4 === 0));
          return { unchanged, meanDifference: difference / frames[0]!.length, nativeMeanDifference: nativeDifference / nativeFrames[0]!.length, contrast: Math.max(...red) - Math.min(...red) };
        } finally { renderer.dispose(); }
      }, type);
      expect(result.unchanged).toBe(true);
      expect(result.contrast).toBeGreaterThan(25);
      // A three-level average allows 8-bit gradient and GPU resampling rounding.
      expect(result.meanDifference).toBeLessThan(3);
      expect(result.nativeMeanDifference).toBeLessThan(3);
    } finally { await page.close(); }
  }, 120_000);
});
