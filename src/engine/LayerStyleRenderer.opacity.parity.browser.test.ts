import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

describe('whole-layer opacity with layer styles', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;

  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);

  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it.each(['rgba16f-float32', 'rgba8'] as const)('fades the completed style stack in %s', async storage => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const { actualStorage, backdrop, cases, glError, styleRenders } = await page.evaluate(async storage => {
        const [{ Compositor }, { createDocument }, { createRasterLayer, createLayerStyle }, { LayerStyleRenderer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/engine/LayerStyleRenderer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'), typeof import('./LayerStyleRenderer')];
        type Layer = import('@/model/Layer').Layer;
        const width = 48;
        const height = 28;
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
        try {
          const background = createRasterLayer({ id: 'backdrop', name: 'Backdrop', width, height });
          const source = createRasterLayer({ id: 'source', name: 'Source', width: 12, height: 12, offset: { x: 14, y: 8 } });
          const backgroundColor = [145, 116, 209];
          renderer.uploadPixelsToLayer(background.id, width, height, Uint8Array.from({ length: width * height * 4 }, (_, index) => {
            const x = Math.floor(index / 4) % width;
            return index % 4 === 3 ? (x < 16 ? 255 : x < 24 ? 105 : 0) : backgroundColor[index % 4];
          }));
          const sourceColor = [247, 185, 97];
          renderer.uploadPixelsToLayer(source.id, 12, 12, Uint8Array.from({ length: 12 * 12 * 4 }, (_, index) => {
            const x = Math.floor(index / 4) % 12;
            return index % 4 === 3 ? (x === 0 || x === 11 ? 150 : 255) : sourceColor[index % 4];
          }));
          const read = (entries: Layer[]) => {
            const model = createDocument({ id: 'styles', name: 'Style opacity', width, height, layers: entries });
            renderer.invalidate();
            const snapshot = renderer.captureCreativeNativeSnapshot(model);
            if (!snapshot) throw new Error('Native snapshot unavailable');
            return { storage: snapshot.storage, pixels: Array.from(snapshot.data, value => snapshot.storage === 'rgba8' ? value / 255 : value) };
          };
          const backdrop = read([background]);
          const styles = (['drop-shadow', 'outer-glow', 'inner-shadow', 'inner-glow', 'stroke', 'color-overlay',
            'gradient-overlay', 'bevel-emboss'] as const).map(createLayerStyle);
          styles[0].params = { ...styles[0].params, distance: 8, angle: 0, size: 4 };
          styles[1].params.size = 4;
          const readSource = (layer: Layer) => read([background, layer]).pixels;
          const measure = (name: string, layer: Layer) => ({
            name,
            unstyled: readSource({ ...layer, styles: [] }),
            full: readSource(layer),
            zero: readSource({ ...layer, opacity: 0 }),
            fades: [0.01, 0.45].map(opacity => ({ opacity, pixels: readSource({ ...layer, opacity }) })),
          });
          const cases = styles.map(style => measure(style.type, { ...source, styles: [style] }));
          cases.push(measure('stack', { ...source, styles }));
          const masked = {
            ...source, styles, hasMask: true, clipToBelow: true, blendMode: 'multiply',
            blendIf: { channel: 'red', thisLayer: { blackFull: 0, blackFade: 20, whiteFade: 230, whiteFull: 255 },
              underlying: { blackFull: 0, blackFade: 90, whiteFade: 190, whiteFull: 255 } },
          } satisfies Layer;
          renderer.createMask(masked, 1);
          renderer.resources.uploadMaskData(masked.id, 12, 12, Float32Array.from({ length: 12 * 12 }, (_, index) => index % 12 > 4 ? 0.5 : 1));
          cases.push(measure('masked, clipped multiply stack with Blend If', masked));
          return { actualStorage: backdrop.storage, backdrop: backdrop.pixels, cases, glError: gl.getError(), styleRenders };
        } finally {
          LayerStyleRenderer.prototype.render = renderStyles;
          renderer.dispose();
        }
      }, storage);

      expect(actualStorage).toBe(storage);
      expect(glError).toBe(0);
      expect(styleRenders).toBe(cases.length * 3);
      for (const { name, unstyled, full, zero } of cases) {
        expect(zero, `${name} at 0%`).toEqual(backdrop);
        expect(full.some((value, index) => Math.abs(value - unstyled[index]) > 0.02), `${name} changes visible pixels`).toBe(true);
      }
      const endpoints = createHash('sha256').update(JSON.stringify(cases.map(({ full }) => full))).digest('hex');
      console.info(`${storage}: ${styleRenders} LayerStyleRenderer.render calls, full-opacity SHA-256 ${endpoints}`);

      for (const { name, full, fades } of cases) {
        for (const { opacity, pixels } of fades) {
          let worstError = 0;
          let unchanged = 0;
          for (let offset = 0; offset < full.length; offset += 4) {
            const baseAlpha = backdrop[offset + 3];
            const fullAlpha = full[offset + 3];
            const alpha = baseAlpha * (1 - opacity) + fullAlpha * opacity;
            const identical = [0, 1, 2, 3].every(channel => backdrop[offset + channel] === full[offset + channel]);
            if (identical) {
              expect(pixels.slice(offset, offset + 4), `${name}, untouched pixel ${offset / 4}`).toEqual(backdrop.slice(offset, offset + 4));
              unchanged++;
              continue;
            }
            for (let channel = 0; channel < 4; channel++) {
              const index = offset + channel;
              const expected = channel === 3 ? alpha : alpha > 0
                ? (backdrop[index] * baseAlpha * (1 - opacity) + full[index] * fullAlpha * opacity) / alpha
                : 0;
              const magnitude = Math.max(Math.abs(expected), Math.abs(pixels[index]), 2 ** -24);
              const step = storage === 'rgba8' ? 1 / 255 : 2 ** Math.max(-24, Math.floor(Math.log2(magnitude)) - 10);
              worstError = Math.max(worstError, Math.abs(pixels[index] - expected) / step);
            }
          }
          expect(unchanged, `${name}, unaffected neighbors`).toBeGreaterThan(0);
          // A clipping run re-composites the already rounded fade onto the document backdrop.
          const tolerance = name.startsWith('masked') ? 2.001 : 1.001;
          expect(worstError, `${name} at ${opacity * 100}% (native storage steps)`).toBeLessThanOrEqual(tolerance);
        }
      }
    } finally {
      await page.close();
    }
  }, 60_000);
});
