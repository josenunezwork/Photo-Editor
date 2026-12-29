import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('the stored picture of a photo painted on by hand', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('is what the stored layers show when they are opened again, and leaves the open photo alone', async () => {
    const [w, h] = (process.env.KEEPHAND_SIZE ?? '96x64').split('x').map(Number) as [number, number];
    const page = await host.browser.newPage();
    await page.goto(host.url);
    const result = await page.evaluate(async ([width, height]) => {
      const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<never>;
      const { Compositor } = await load('/src/engine/Compositor.ts') as typeof import('@/engine/Compositor');
      const { createDocument } = await load('/src/model/Document.ts') as typeof import('@/model/Document');
      const { createRasterLayer } = await load('/src/model/Layer.ts') as typeof import('@/model/Layer');
      const { drawStoredLayers } = await load('/src/ui/canvas/snapshot/storedLayersPicture.ts') as typeof import('./storedLayersPicture');
      const { readPhoto } = await load('/src/ui/canvas/hooks/photoAtSave.ts') as typeof import('@/ui/canvas/hooks/photoAtSave');
      const canvas = document.createElement('canvas');
      const gpu = new Compositor(canvas);
      const names = ['Photo', 'Soft edge', 'Shade', 'Light'];
      const layers = names.map((name) => createRasterLayer({ name, width: width!, height: height! }));
      const noise = (seed: number, opaque: boolean) => {
        const data = new Uint8Array(width! * height! * 4);
        for (let i = 0; i < data.length; i += 1) data[i] = i % 4 === 3 && opaque ? 255 : (i * 73 + seed * 31 + (i >> 7)) & 255;
        return data;
      };
      layers.forEach((layer, i) => { gpu.uploadPixelsToLayer(layer.id, width!, height!, noise(i, i === 0)); });
      // What a brush leaves: values between two 8-bit codes.
      const half = new Float32Array(width! * height! * 4);
      for (let i = 0; i < half.length; i += 4) { const a = (i / half.length); half[i] = 0.31 * a; half[i + 1] = 0.077 * a; half[i + 2] = 0.52 * a; half[i + 3] = a; }
      const { float32ToHalf } = await load('/src/engine/ResourceManager.ts') as typeof import('@/engine/ResourceManager');
      gpu.uploadDeepPixelsToLayer(layers[1]!.id, { format: 'rgba16f-linear', width: width!, height: height!, data: float32ToHalf(half) } as never);
      const doc = createDocument({ name: 'Photo', width: width!, height: height!, layers });
      const live = gpu.readCompositePixelsSrgb(doc).data.slice();
      const times: number[] = [], plain: number[] = [];
      let pixels!: Awaited<ReturnType<typeof readPhoto>>;
      for (let i = 0; i < 3; i += 1) {
        let at = performance.now();
        pixels = await readPhoto(gpu, { document: doc, lost: [], unreadable: [], older: [] } as never, 'editable');
        plain.push(performance.now() - at);
        at = performance.now();
        await drawStoredLayers(gpu, doc, { layer: (layer) => pixels.layers.get(layer.id) ?? null, mask: () => null });
        times.push(performance.now() - at);
      }
      const again = await drawStoredLayers(new Compositor(document.createElement('canvas')), doc,
        { layer: (layer) => pixels.layers.get(layer.id) ?? null, mask: () => null });
      const differ = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1; return n; };
      return { times, plain, float: gpu.caps.colorBufferFloat, liveVsReopened: differ(live, again.data), savedVsReopened: differ(pixels.composite.data, again.data),
        liveAfter: differ(live, gpu.readCompositePixelsSrgb(doc).data) };
    }, [w, h]);
    if (process.env.KEEPHAND_SIZE) console.log(JSON.stringify(result));
    expect(result.liveVsReopened).toBeGreaterThan(0);
    expect(result.liveAfter).toBe(0);
    expect(result.savedVsReopened).toBe(0);
  }, 120_000);
});
