import { startModuleBrowser } from '@/test/moduleBrowser';
import type { MaskProperties } from '@/lib/layer/maskProperties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('composite sampling lifetime on WebGL', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each([2, 3])('preserves a %i-root composite through display and sampling', async rootCount => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async count => {
        const [{ Compositor }, docs, layers, raw] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'), (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'), (0, eval)('import("/src/engine/gl/rawTextureTileSnapshot.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('./gl/rawTextureTileSnapshot')];
        type Texture = import('./gl/texture').Texture;
        const width = 17, height = 19, canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float WebGL2 required');
        const renderer = new Compositor(canvas);
        try {
          const roots = Array.from({ length: count }, (_, index) => layers.createRasterLayer({ id: `r${index}`, name: `R${index}`, width, height, blendMode: index === 1 ? 'color-dodge' : 'normal' }));
          for (const [index, layer] of roots.entries()) {
            const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 80 + (Math.floor(i / 4) * 17) % 176 : index ? 235 + (i * 7) % 21 : (i * 31 + 37) % 240);
            renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          }
          const adjustment = layers.createAdjustmentLayer({ id: 'neutral', name: 'Neutral', width, height, effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 0, blackLevel: 0 } }] });
          const model = docs.createDocument({ id: 'sampling', name: 'Sampling', width, height, layers: [...roots, adjustment] });
          const native = () => Array.from(raw.captureRawTextureTiles(gl, renderer.composite(model).texture, 'resource-color', [{ x: 0, y: 0, width, height }])[0]!.data);
          const rgba = () => Array.from(renderer.readCompositePixelsSrgb(model).data);
          const filter = (texture: Texture) => { texture.bind(0); return [gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER), gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER)]; };
          const equal = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
          const beforeNative = native(), beforeRgba = rgba(), checks = [];
          if (!beforeNative.every(Number.isFinite)) throw new Error('Nonfinite native baseline');
          for (const zoom of [0.25, 0.75, 1, 2]) {
            renderer.present(renderer.composite(model), { zoom, panX: 0, panY: 0 }, { width, height, dpr: 1 }, model);
            const presentFilter = filter(renderer.composite(model).texture);
            renderer.invalidate();
            const nextNative = native();
            checks.push({ zoom, presentFilter, finite: nextNative.every(Number.isFinite), native: equal(beforeNative, nextNative), rgba: equal(beforeRgba, rgba()) });
          }
          const access = renderer as unknown as { readTextureSrgb: (texture: Texture, w: number, h: number, mask: boolean) => { data: Uint8Array } };
          const originalRead = access.readTextureSrgb.bind(renderer); const observed: number[][] = [];
          access.readTextureSrgb = (texture, w, h, mask) => { observed.push(filter(texture)); return originalRead(texture, w, h, mask); };
          const full = Array.from(renderer.captureCompositeSample(model, Math.max(width, height)).data);
          const reduced = renderer.captureCompositeSample(model, 8);
          const afterSampleFilter = filter(renderer.composite(model).texture);
          const afterSampleNative = equal(beforeNative, native()), afterSampleRgba = equal(beforeRgba, rgba());
          return { checks, nearest: gl.NEAREST, linear: gl.LINEAR, observed, afterSampleFilter, afterSampleNative, afterSampleRgba, fullExact: equal(full, beforeRgba), reducedSize: [reduced.width, reduced.height], error: gl.getError() };
        } finally { renderer.dispose(); }
      }, rootCount);
      expect(result.error).toBe(0);
      for (const check of result.checks) { expect(check.finite).toBe(true); expect(check.native).toBe(true); expect(check.rgba).toBe(true); expect(check.presentFilter).toEqual([result.nearest, result.nearest]); }
      expect(result.fullExact).toBe(true); expect(result.afterSampleNative).toBe(true); expect(result.afterSampleRgba).toBe(true);
      // The reduced sample takes its linear tap into a float target first (CoverageTap), then reads that 1:1.
      expect(result.observed).toEqual([[result.nearest, result.nearest], [result.nearest, result.nearest], [result.nearest, result.nearest]]);
      expect(result.afterSampleFilter).toEqual([result.nearest, result.nearest]);
      expect(result.reducedSize).toEqual([7, 8]);
    } finally { await page.close(); }
  }, 60_000);

  it('matches an incremental region replay to a fresh full composite and preserves outside pixels', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, docs, layers, raw] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'), (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'), (0, eval)('import("/src/engine/gl/rawTextureTileSnapshot.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('./gl/rawTextureTileSnapshot')];
        const width = 517, height = 519, canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float WebGL2 required');
        const renderer = new Compositor(canvas);
        try {
          const layer = layers.createRasterLayer({ id: 'base', name: 'Base', width, height });
          const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 190 : (i * 17 + 53) % 256);
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          const model = docs.createDocument({ id: 'incremental', name: 'Incremental', width, height, layers: [layer] });
          const capture = () => Array.from(raw.captureRawTextureTiles(gl, renderer.composite(model).texture, 'resource-color', [{ x: 0, y: 0, width, height }])[0]!.data);
          const before = capture();
          renderer.present(renderer.composite(model), { zoom: 0.25, panX: 0, panY: 0 }, { width, height, dpr: 1 }, model);
          const texture = renderer.resources.getTexture(layer.id); if (!texture) throw new Error('Missing source');
          texture.uploadSubPixels(10, height - 11, 1, 1, new Float32Array([0.9, 0.2, 0.4, 0.5]), gl.RGBA, gl.FLOAT);
          const access = renderer as unknown as { bumpLayerSourceRevisionRegion: (id: string, kind: 'layer', rect: { x: number; y: number; w: number; h: number }) => void };
          access.bumpLayerSourceRevisionRegion(layer.id, 'layer', { x: 10, y: 10, w: 1, h: 1 });
          const incremental = capture(), stats = renderer.getPerfStats();
          renderer.invalidate(); const full = capture();
          const equal = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
          let outside = true;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let channel = 0; channel < 4; channel++) {
            if (x < 256 && y < 256) continue;
            const offset = ((height - 1 - y) * width + x) * 4 + channel;
            if (before[offset] !== incremental[offset]) outside = false;
          }
          return { finite: [before, incremental, full].every(values => values.every(Number.isFinite)), incrementalCount: stats.incrementalComposites, fullEqual: equal(incremental, full), changed: !equal(before, incremental), outside, error: gl.getError() };
        } finally { renderer.dispose(); }
      });
      expect(result.error).toBe(0); expect(result.finite).toBe(true); expect(result.incrementalCount).toBeGreaterThan(0); expect(result.changed).toBe(true); expect(result.outside).toBe(true); expect(result.fullEqual).toBe(true);
    } finally { await page.close(); }
  }, 60_000);

  it('reads small pictures of a photo right after it got another size', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, { createDocument }, { createRasterLayer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'), (0, eval)('import("/src/model/Document.ts")'), (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        const renderer = new Compositor(document.createElement('canvas'));
        // Two layers: the pixels of a lone one are read as they are, without a composite.
        const photo = (id: string, width: number, height: number) => createDocument({ id, name: id, width, height, layers: ['below', 'above'].map((name) => {
          const layer = createRasterLayer({ id: `${id}-${name}`, name, width, height });
          renderer.uploadPixelsToLayer(layer.id, width, height, new Uint8Array(width * height * 4).fill(200));
          return layer;
        }) });
        try {
          const before = photo('before', 64, 48), after = photo('after', 80, 60);
          const small = async () => { const read = await renderer.captureCompositeSampleAsync(after, 40); return read && [read.width, read.height, read.data[0]]; };
          // The frame on screen leaves its composite bound to be sampled, a composite alone leaves it bound to be drawn on.
          renderer.present(renderer.composite(before), { zoom: 1, panX: 0, panY: 0 }, { width: 64, height: 48, dpr: 1 }, before);
          const afterFrame = await small();
          renderer.composite(before);
          return { afterFrame, afterComposite: await small() };
        } finally { renderer.dispose(); }
      });
      expect(result).toEqual({ afterFrame: [40, 30, 200], afterComposite: [40, 30, 200] });
    } finally { await page.close(); }
  }, 60_000);

  const maskCases: { name: string; properties: MaskProperties; crossesTile: boolean }[] = [
    { name: 'plain', properties: {}, crossesTile: false },
    { name: 'inverted', properties: { inverted: true, density: 0.8 }, crossesTile: false },
    { name: 'feathered and inverted', properties: { inverted: true, feather: 24 }, crossesTile: true },
    { name: 'displaced', properties: { offset: { x: -60, y: 0 } }, crossesTile: true },
  ];

  it.each(maskCases)('matches fresh full pixels after regional painting of a $name mask', async ({ properties, crossesTile }) => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async (maskProperties) => {
        const [{ Compositor }, { createDocument }, { createRasterLayer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        const width = 768;
        const height = 768;
        const size = 400;
        const canvas = document.createElement('canvas');
        const renderer = new Compositor(canvas);
        try {
          const layer = {
            ...createRasterLayer({ id: 'base', name: 'Base', width: size, height: size, offset: { x: 20, y: 200 } }),
            hasMask: true,
            maskProperties,
          };
          renderer.uploadPixelsToLayer(layer.id, size, size, new Uint8Array(size * size * 4).fill(255));
          renderer.uploadMaskDataTopDown(layer.id, size, size, new Float32Array(size * size).fill(1));
          const model = createDocument({ name: 'Mask paint', width, height, layers: [layer] });
          const capture = () => renderer.readCompositePixelsSrgb(model).data;
          const before = capture();
          renderer.copyMaskTexture(layer.id, 'backup');
          const rect = { x: 248, y: 157, w: 36, h: 36 };
          const coverage = new Uint8Array(rect.w * rect.h * 4).fill(255);
          const maskBefore = renderer.sampleMaskPixelSrgb(layer, rect.x + 4, rect.y + 4);
          const statsBefore = renderer.getPerfStats();
          renderer.applyCoverageRegionToDrawable(layer.id, 'mask', 'backup', size, size, rect, coverage, [0, 0, 0, 1], 1);
          const maskAfter = renderer.sampleMaskPixelSrgb(layer, rect.x + 4, rect.y + 4);
          const immediate = capture();
          const statsAfter = renderer.getPerfStats();
          const maskImmediate = await renderer.readEffectiveMaskPixelsSrgbAsync(layer);

          // Force both a full frame and a new processed-mask texture for the oracle.
          renderer.composite({ ...model, layers: [{ ...layer, maskProperties: { ...maskProperties, inverted: !maskProperties.inverted } }] });
          const full = capture();
          const maskFull = await renderer.readEffectiveMaskPixelsSrgbAsync(layer);
          const changed = immediate.some((value, index) => value !== before[index]);
          let changedAcrossTile = false;
          let changedFarAway = false;
          for (let i = 3; i < immediate.length; i += 4) {
            if (immediate[i] === before[i]) continue;
            const pixel = (i - 3) / 4;
            const x = pixel % width;
            const y = Math.floor(pixel / width);
            if (x < 256) changedAcrossTile = true;
            if (x < 128 || x >= 512 || y < 256 || y >= 512) changedFarAway = true;
          }
          renderer.restoreMaskTexture('backup', layer.id);
          const restored = capture();
          return {
            maskBefore, maskAfter, changed, changedAcrossTile, changedFarAway,
            passes: [statsAfter.incrementalComposites - statsBefore.incrementalComposites, statsAfter.fullComposites - statsBefore.fullComposites],
            matchesFull: immediate.every((value, index) => value === full[index]),
            maskMatchesFull: !!maskImmediate && !!maskFull && maskImmediate.data.every((value, index) => value === maskFull.data[index]),
            restored: restored.every((value, index) => value === before[index]),
          };
        } finally {
          renderer.dispose();
        }
      }, properties);
      expect(result).toEqual({
        maskBefore: 1, maskAfter: 0, changed: true, changedAcrossTile: crossesTile, changedFarAway: false,
        passes: [1, 0], matchesFull: true, maskMatchesFull: true, restored: true,
      });
    } finally {
      await page.close();
    }
  }, 60_000);
});
