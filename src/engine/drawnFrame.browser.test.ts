import { startModuleBrowser } from '@/test/moduleBrowser';
import { expect, it } from 'vitest';

/** Draws one shape and one painted layer with each effect and style in turn, and looks for pixels past the frame. */
it('holds everything that any effect or style draws past the artwork', async () => {
  const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await host.browser.newPage();
    await page.goto(host.url);
    const rows = await page.evaluate(async () => {
      const [{ Compositor }, docs, layers, vectors, { createAdjustmentNode }, { OP_SPATIAL_CLASS }, { drawnFrame }] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")'), (0, eval)('import("/src/model/Document.ts")'), (0, eval)('import("/src/model/Layer.ts")'),
        (0, eval)('import("/src/model/VectorContent.ts")'), (0, eval)('import("/src/engine/ops/registry.ts")'),
        (0, eval)('import("/src/engine/ops/opSpatialClass.ts")'), (0, eval)('import("/src/engine/drawnFrame.ts")'),
      ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('@/model/VectorContent'),
        typeof import('./ops/registry'), typeof import('./ops/opSpatialClass'), typeof import('./drawnFrame')];
      type Layer = import('@/model/Layer').Layer;
      const [width, height, around] = [120, 90, 150], wide = { height: height + 2 * around, width: width + 2 * around };
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const renderer = new Compositor(canvas), side = { h: 24, w: 30 };
      renderer.uploadPixelsToLayer('shape', side.w, side.h, new Uint8Array(side.w * side.h * 4).fill(255));
      const shape: Layer = { ...layers.createRasterLayer({ height: side.h, id: 'shape', name: 'shape', offset: { x: 2, y: 3 }, width: side.w }),
        vector: { shapes: [{ fill: vectors.createVectorFill({ color: '#ffffff' }), id: 's', path: vectors.shapePathFromRect('rect', { h: side.h, w: side.w, x: 0, y: 0 }), stroke: vectors.createVectorStroke({ enabled: false }) }] } };
      const look = (name: string, more: Partial<Layer>) => {
        const layer = { ...shape, ...more }, photo = docs.createDocument({ height, layers: [layer], name, width }), frame = drawnFrame(photo);
        const canvasOf = { ...photo, ...wide, layers: [{ ...layer, offset: { x: layer.offset.x + around, y: layer.offset.y + around } }] };
        renderer.invalidate();
        const { data } = renderer.withExactSpatialOps(() => renderer.readCompositePixelsSrgb(canvasOf));
        let outside = 0, missed = 0;
        for (let y = 0; y < wide.height; y += 1) for (let x = 0; x < wide.width; x += 1) {
          if (data[(y * wide.width + x) * 4 + 3]! === 0) continue;
          const [px, py] = [x - around, y - around];
          if (px < 0 || py < 0 || px >= width || py >= height) outside += 1; else continue;
          if (!frame || px < frame.x || py < frame.y || px >= frame.x + frame.w || py >= frame.y + frame.h) missed += 1;
        }
        return { missed, name, outside };
      };
      try {
        const effects = (Object.keys(OP_SPATIAL_CLASS) as (keyof typeof OP_SPATIAL_CLASS)[]).filter((type) => type !== '3d-lut' && OP_SPATIAL_CLASS[type].kind === 'spatial')
          .map((type) => look(type, { effects: [createAdjustmentNode(type)] }));
        const styles = (['drop-shadow', 'inner-shadow', 'outer-glow', 'inner-glow', 'bevel-emboss', 'stroke', 'color-overlay', 'gradient-overlay'] as const)
          .map((type) => look(type, { styles: [layers.createLayerStyle(type)] }));
        return [...effects, ...styles, look('turned, with a wide shadow', { rotation: 0.5, styles: [{ ...layers.createLayerStyle('drop-shadow'), params: { angle: 200, color: '#000000', distance: 30, opacity: 1, size: 40 } }] })];
      } finally {
        renderer.dispose();
      }
    });
    expect(rows.filter(({ missed }) => missed > 0)).toEqual([]);
    const past = rows.filter(({ outside }) => outside > 0).map(({ name }) => name);
    expect(past).toEqual(expect.arrayContaining(['gaussian-blur', 'box-blur', 'motion-blur', 'ripple', 'drop-shadow', 'outer-glow', 'stroke', 'turned, with a wide shadow']));
    await page.close();
  } finally {
    await host.close();
  }
}, 60_000);
