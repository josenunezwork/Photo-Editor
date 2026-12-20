import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

// Real WebGL2 (headless Chromium): Gradient Overlay must span the layer's visible pixels, not its (often canvas-sized) box.
describe('Gradient Overlay spans the visible pixels', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;

  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);

  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it.each(['rgba16f-float32', 'rgba8'] as const)('fits the whole gradient inside a shape on a canvas-sized layer in %s', async storage => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async storage => {
        const [{ Compositor }, { createDocument }, { createRasterLayer, createLayerStyle }, { LayerStyleRenderer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/engine/LayerStyleRenderer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('./LayerStyleRenderer')];
        type Layer = import('@/model/Layer').Layer;
        type Style = Layer['styles'][number];
        const width = 200;
        const height = 120;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const getExtension = gl.getExtension.bind(gl);
        if (storage === 'rgba8') gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : getExtension(name);
        let readbacks = 0;
        const readPixels = gl.readPixels.bind(gl) as (...args: unknown[]) => void;
        (gl as unknown as { readPixels: (...args: unknown[]) => void }).readPixels = (...args: unknown[]) => {
          readbacks++;
          readPixels(...args);
        };
        const renderer = new Compositor(canvas);
        let styleRenders = 0;
        const renderStyles = LayerStyleRenderer.prototype.render;
        LayerStyleRenderer.prototype.render = function (this: InstanceType<typeof LayerStyleRenderer>, ...args) {
          styleRenders++;
          return renderStyles.call(this, ...args);
        };
        let nextId = 0;
        // Canvas-sized layer (like a shape or text layer) whose only opaque pixels are the w x h rectangle at (x, y).
        const canvasLayerWithRect = (x: number, y: number, w: number, h: number) => {
          const layer = createRasterLayer({ id: `shape-${nextId++}`, name: 'Shape', width, height, offset: { x: 0, y: 0 } });
          const pixels = new Uint8Array(width * height * 4);
          for (let py = y; py < y + h; py++) pixels.fill(255, (py * width + x) * 4, (py * width + x + w) * 4);
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          return layer;
        };
        // Layer whose box is exactly the w x h opaque rectangle at (x, y).
        const filledBox = (x: number, y: number, w: number, h: number) => {
          const layer = createRasterLayer({ id: `box-${nextId++}`, name: 'Box', width: w, height: h, offset: { x, y } });
          renderer.uploadPixelsToLayer(layer.id, w, h, new Uint8Array(w * h * 4).fill(255));
          return layer;
        };
        const model = (layer: Layer, styles: Style[]) =>
          createDocument({ id: `doc-${nextId++}`, name: 'Styles', width, height, layers: [{ ...layer, styles }] });
        const snapshot = (doc: ReturnType<typeof createDocument>) => {
          renderer.invalidate();
          const shot = renderer.captureCreativeNativeSnapshot(doc);
          if (!shot) throw new Error('Native snapshot unavailable');
          return shot;
        };
        const read = (layer: Layer, style: Style) => {
          const shot = snapshot(model(layer, [style]));
          const scale = shot.storage === 'rgba8' ? 1 / 255 : 1;
          const data = Array.from(shot.data, value => value * scale);
          // Snapshot rows are GL rows: row 0 is the document's bottom edge.
          return (x: number, y: number) => data.slice(((height - 1 - y) * width + x) * 4, ((height - 1 - y) * width + x) * 4 + 4);
        };
        const gradient = (angle: number): Style => {
          const style = createLayerStyle('gradient-overlay');
          style.params = { ...style.params, color1: '#ff0000', color2: '#0000ff', angle, opacity: 1 };
          return style;
        };
        const ends = (at: (x: number, y: number) => number[], x0: number, y0: number, x1: number, y1: number) => ({
          first: at(x0, y0), last: at(x1, y1),
        });
        const hash = async (data: ArrayBufferView) => {
          const bytes = new Uint8Array(data.byteLength);
          bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
        };
        try {
          // 80 x 60 rectangle centred on a canvas-sized layer, as in the reported Shape-tool case.
          const shape = canvasLayerWithRect(60, 30, 80, 60);
          const shapeH = read(shape, gradient(0));
          const shapeV = read(shape, gradient(90));
          const horizontal = ends(shapeH, 60, 60, 139, 60);
          const vertical = ends(shapeV, 100, 89, 100, 30);
          // Same rectangle cut out by a mask from a fully opaque canvas-sized layer: bounds follow the mask.
          const masked = createRasterLayer({ id: `masked-${nextId++}`, name: 'Masked', width, height, offset: { x: 0, y: 0 } });
          renderer.uploadPixelsToLayer(masked.id, width, height, new Uint8Array(width * height * 4).fill(255));
          const maskData = new Float32Array(width * height);
          for (let py = 30; py < 90; py++) maskData.fill(1, py * width + 60, py * width + 140);
          renderer.uploadMaskDataTopDown(masked.id, width, height, maskData);
          const maskedLayer: Layer = { ...masked, hasMask: true, maskEnabled: true };
          const maskedH = ends(read(maskedLayer, gradient(0)), 60, 60, 139, 60);

          // Warm frame: changing only the angle must not read pixels back again.
          const warmLayer = canvasLayerWithRect(20, 20, 40, 40);
          // The same style (same id) with a new angle, as the Inspector slider does.
          const warmStyle = gradient(0);
          renderer.invalidate();
          renderer.composite(model(warmLayer, [warmStyle]));
          const coldReadbacks = readbacks;
          readbacks = 0;
          renderer.invalidate();
          renderer.composite(model(warmLayer, [{ ...warmStyle, params: { ...warmStyle.params, angle: 45 } }]));
          renderer.invalidate();
          renderer.composite(model(warmLayer, [{ ...warmStyle, params: { ...warmStyle.params, angle: 90 } }]));
          const warmReadbacks = readbacks;

          // Byte-identity fingerprints: every style on a full-canvas opaque layer and on a filled box, plus no style.
          const fingerprints: Record<string, string> = {};
          const full = filledBox(0, 0, width, height);
          const box = filledBox(40, 30, 50, 40);
          const types = ['drop-shadow', 'outer-glow', 'inner-shadow', 'inner-glow', 'stroke', 'color-overlay', 'gradient-overlay', 'bevel-emboss'] as const;
          for (const [name, layer] of [['full', full], ['box', box]] as const) {
            fingerprints[`${name}:none`] = await hash(snapshot(model(layer, [])).data);
            for (const type of types) {
              fingerprints[`${name}:${type}`] = await hash(snapshot(model(layer, [createLayerStyle(type)])).data);
            }
          }
          return { horizontal, vertical, maskedH, coldReadbacks, warmReadbacks, fingerprints, glError: gl.getError(), styleRenders };
        } finally {
          LayerStyleRenderer.prototype.render = renderStyles;
          renderer.dispose();
        }
      }, storage);

      console.info(`${storage}: ${result.styleRenders} LayerStyleRenderer.render calls`);
      console.info(`${storage} fingerprints ${JSON.stringify(result.fingerprints)}`);
      expect(result.glError).toBe(0);
      // 3 reads + 3 warm composites + 2 x 8 styled fingerprints (unstyled layers skip the renderer).
      expect(result.styleRenders).toBe(3 + 3 + 16);
      // 0 degrees: color1 (red) at the shape's left edge, color2 (blue) at its right edge.
      expect(result.horizontal.first[0], 'shape left red').toBeGreaterThan(0.95);
      expect(result.horizontal.last[2], 'shape right blue').toBeGreaterThan(0.95);
      // 90 degrees: color1 at the bottom, color2 at the top.
      expect(result.vertical.first[0], 'shape bottom red').toBeGreaterThan(0.95);
      expect(result.vertical.last[2], 'shape top blue').toBeGreaterThan(0.95);
      expect(result.maskedH.first[0], 'masked left red').toBeGreaterThan(0.95);
      expect(result.maskedH.last[2], 'masked right blue').toBeGreaterThan(0.95);
      console.info(`${storage}: ${result.coldReadbacks} readbacks on the cold frame, ${result.warmReadbacks} on two angle-only frames`);
      expect(result.coldReadbacks, 'cold frame measures the visible bounds').toBeGreaterThan(0);
      expect(result.warmReadbacks, 'readbacks when only the angle changes').toBe(0);
    } finally {
      await page.close();
    }
  }, 180_000);
});
