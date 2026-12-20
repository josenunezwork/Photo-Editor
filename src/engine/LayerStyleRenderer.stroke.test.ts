import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

// Real WebGL2 (headless Chromium): the style shaders only fail at runtime, so these read composited pixels.
describe('Layer Style Stroke geometry', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;

  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);

  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it.each(['rgba16f-float32', 'rgba8'] as const)('draws solid bands of the asked width in %s', async storage => {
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
        const renderer = new Compositor(canvas);
        let styleRenders = 0;
        const renderStyles = LayerStyleRenderer.prototype.render;
        LayerStyleRenderer.prototype.render = function (this: InstanceType<typeof LayerStyleRenderer>, ...args) {
          styleRenders++;
          return renderStyles.call(this, ...args);
        };
        let nextId = 0;
        // Opaque white rectangle of w x h at (x, y), document coordinates (y down).
        const shape = (x: number, y: number, w: number, h: number) => {
          const layer = createRasterLayer({ id: `shape-${nextId++}`, name: 'Shape', width: w, height: h, offset: { x, y } });
          renderer.uploadPixelsToLayer(layer.id, w, h, new Uint8Array(w * h * 4).fill(255));
          return layer;
        };
        const read = (layer: Layer, style: Style) => {
          const model = createDocument({ id: `doc-${nextId++}`, name: 'Styles', width, height, layers: [{ ...layer, styles: [style] }] });
          renderer.invalidate();
          const snapshot = renderer.captureCreativeNativeSnapshot(model);
          if (!snapshot) throw new Error('Native snapshot unavailable');
          const scale = snapshot.storage === 'rgba8' ? 1 / 255 : 1;
          const data = Array.from(snapshot.data, value => value * scale);
          // Snapshot rows are GL rows: row 0 is the document's bottom edge.
          return (x: number, y: number) => data.slice(((height - 1 - y) * width + x) * 4, ((height - 1 - y) * width + x) * 4 + 4);
        };
        const stroke = (placement: 'inside' | 'outside' | 'center', strokeWidth: number): Style => {
          const style = createLayerStyle('stroke');
          style.params = { ...style.params, color: '#ff0000', opacity: 1, width: strokeWidth, placement };
          return style;
        };
        // Per pixel along a row: 'S' stroke (red), 'L' layer (white), '.' empty, '?' mixed.
        const row = (at: (x: number, y: number) => number[], y: number, from: number, to: number) => {
          let text = '';
          for (let x = from; x < to; x++) {
            const [r, g, , a] = at(x, y);
            text += a < 0.02 ? '.' : a > 0.98 && r > 0.98 && g < 0.02 ? 'S' : a > 0.98 && r > 0.98 && g > 0.98 ? 'L' : '?';
          }
          return text;
        };
        try {
          // A 2 px vertical bar: an Outside stroke wider than the bar must stay a solid band hugging it.
          const bar = shape(98, 20, 2, 80);
          const outside = [1, 3, 10, 24, 50, 64].map(strokeWidth => ({
            strokeWidth,
            right: row(read(bar, stroke('outside', strokeWidth)), 60, 100, 100 + strokeWidth + 2),
          }));
          // 40 x 40 square at (80, 40): Inside and Center bands across its left edge (x = 80).
          const square = shape(80, 40, 40, 40);
          const inside = [1, 8, 16].map(strokeWidth => ({ strokeWidth, row: row(read(square, stroke('inside', strokeWidth)), 60, 60, 102) }));
          const center = [2, 10, 24].map(strokeWidth => ({ strokeWidth, row: row(read(square, stroke('center', strokeWidth)), 60, 60, 102) }));
          // Rounded outer corner: distance from the square's top-left corner pixel decides coverage.
          const corner = read(square, stroke('outside', 24));
          const cornerAlpha = (dx: number, dy: number) => corner(80 - dx, 40 - dy)[3];
          return {
            outside,
            inside,
            center,
            corner: { near: cornerAlpha(10, 10), onRadius: cornerAlpha(16, 16), beyond: cornerAlpha(18, 18), axis: cornerAlpha(0, 24), axisBeyond: cornerAlpha(0, 25) },
            glError: gl.getError(),
            styleRenders,
          };
        } finally {
          LayerStyleRenderer.prototype.render = renderStyles;
          renderer.dispose();
        }
      }, storage);

      console.info(`${storage}: ${result.styleRenders} LayerStyleRenderer.render calls`);
      expect(result.glError).toBe(0);
      expect(result.styleRenders).toBe(6 + 3 + 3 + 1);
      for (const { strokeWidth, right } of result.outside) {
        expect(right, `Outside ${strokeWidth} px`).toBe(`${'S'.repeat(strokeWidth)}..`);
      }
      for (const { strokeWidth, row } of result.inside) {
        expect(row, `Inside ${strokeWidth} px`).toBe(`${'.'.repeat(20)}${'S'.repeat(strokeWidth)}${'L'.repeat(22 - strokeWidth)}`);
      }
      for (const { strokeWidth, row } of result.center) {
        const half = strokeWidth / 2;
        expect(row, `Center ${strokeWidth} px`).toBe(`${'.'.repeat(20 - half)}${'S'.repeat(strokeWidth)}${'L'.repeat(22 - half)}`);
      }
      // Euclidean distance from the corner pixel: 14.1 and 22.6 px are inside a 24 px band, 25.5 px is not.
      expect(result.corner.near).toBeGreaterThan(0.98);
      expect(result.corner.onRadius).toBeGreaterThan(0.98);
      expect(result.corner.beyond).toBeLessThan(0.02);
      expect(result.corner.axis).toBeGreaterThan(0.98);
      expect(result.corner.axisBeyond).toBeLessThan(0.02);
    } finally {
      await page.close();
    }
  }, 120_000);
});
