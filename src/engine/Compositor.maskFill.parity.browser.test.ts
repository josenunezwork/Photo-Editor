import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/** Bucket Fill on a mask sends only the filled rectangle; the mask must end up as the whole-drawable pass left it. */
describe('mask fill through the selection seam', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('gives the same mask bytes as the whole-drawable pass, for soft and solid fills', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const results = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const W = 96, H = 64, rect = { x: 11, y: 7, w: 61, h: 40 };
        const renderer = new engine.Compositor(document.createElement('canvas'));
        try {
          const layer = layers.createRasterLayer({ id: 'photo', name: 'photo', width: W, height: H, hasMask: true });
          const image = document.createElement('canvas'); image.width = W; image.height = H;
          image.getContext('2d')!.fillRect(0, 0, W, H);
          renderer.uploadImageToLayer(layer.id, image);
          const start = Float32Array.from({ length: W * H }, (_, i) => ((i * 37) % 256) / 255);
          const out: { differing: number; changed: number; applied: boolean }[] = [];
          for (const solid of [false, true]) {
            for (const gray of [0, 128 / 255, 1]) {
              for (const opacity of [0.35, 1]) {
                const bytes = Uint8Array.from({ length: rect.w * rect.h }, (_, i) => solid ? 255 : (i * 53) % 256);
                const whole = new Uint8Array(W * H * 4);
                for (let i = 3; i < whole.length; i += 4) whole[i] = 255;
                for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
                  whole.fill(bytes[y * rect.w + x]!, ((rect.y + y) * W + rect.x + x) * 4, ((rect.y + y) * W + rect.x + x) * 4 + 3);
                }
                const color = [gray, gray, gray, 1] as const;
                renderer.uploadMaskDataTopDown(layer.id, W, H, start);
                const before = renderer.readMaskPixelsSrgb(layer)!.data.slice();
                renderer.applyCoverageToDrawable(layer.id, 'mask', W, H, whole, color, opacity);
                const reference = renderer.readMaskPixelsSrgb(layer)!.data.slice();
                renderer.uploadMaskDataTopDown(layer.id, W, H, start);
                renderer.copyMaskTexture(layer.id, 'backup');
                const applied = renderer.applySelectionCoverageToDrawable(
                  layer.id, 'mask', 'backup', W, H, rect, solid ? null : bytes, color, false, opacity,
                );
                const actual = renderer.readMaskPixelsSrgb(layer)!.data;
                const count = (a: ArrayLike<number>, b: ArrayLike<number>) => {
                  let n = 0;
                  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1;
                  return n;
                };
                out.push({ applied, differing: count(reference, actual), changed: count(before, actual) });
              }
            }
          }
          return out;
        } finally {
          renderer.dispose();
        }
      });
      expect(results).toHaveLength(12);
      for (const result of results) {
        expect(result.applied).toBe(true);
        expect(result.changed).toBeGreaterThan(1000);
        expect(result.differing).toBe(0);
      }
    } finally {
      await page.close();
    }
  }, 60_000);
});
