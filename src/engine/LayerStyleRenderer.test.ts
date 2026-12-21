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

          // Cold frame measures on the GPU without reading back; the same style (same id) with a new angle, as the
          // Inspector slider does, measures nothing at all.
          const warmLayer = canvasLayerWithRect(20, 20, 40, 40);
          const warmStyle = gradient(0);
          renderer.invalidate();
          readbacks = 0;
          renderer.composite(model(warmLayer, [warmStyle]));
          const coldReadbacks = readbacks;
          readbacks = 0;
          renderer.invalidate();
          renderer.composite(model(warmLayer, [{ ...warmStyle, params: { ...warmStyle.params, angle: 45 } }]));
          renderer.invalidate();
          renderer.composite(model(warmLayer, [{ ...warmStyle, params: { ...warmStyle.params, angle: 90 } }]));
          const warmReadbacks = readbacks;

          // One stroke: N content revisions of the layer, one frame each, then a settled frame.
          const styleRenderer = (renderer as unknown as { layerStyles: { visibleBoundsMeasurements: number } }).layerStyles;
          const strokeRevisions = 6;
          const measurementsBefore = styleRenderer.visibleBoundsMeasurements;
          readbacks = 0;
          const strokePixels = new Uint8Array(width * height * 4);
          for (let step = 0; step < strokeRevisions; step++) {
            // The dab grows the shape to the right by 10 px per frame.
            for (let py = 20; py < 60; py++) strokePixels.fill(255, (py * width + 20) * 4, (py * width + 60 + step * 10) * 4);
            renderer.uploadPixelsToLayer(warmLayer.id, width, height, strokePixels);
            renderer.composite(model(warmLayer, [warmStyle]));
          }
          const strokeReadbacks = readbacks;
          const strokeMeasurements = styleRenderer.visibleBoundsMeasurements - measurementsBefore;
          renderer.invalidate();
          const settledBefore = styleRenderer.visibleBoundsMeasurements;
          const settled = read(warmLayer, warmStyle);
          const settledMeasurements = styleRenderer.visibleBoundsMeasurements - settledBefore;
          // Last dab spans x 20..109: left edge red, right edge blue.
          const settledEnds = ends(settled, 20, 40, 109, 40);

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
          return { horizontal, vertical, maskedH, coldReadbacks, warmReadbacks, strokeReadbacks, strokeMeasurements, strokeRevisions, settledMeasurements, settledEnds, fingerprints, glError: gl.getError(), styleRenders };
        } finally {
          LayerStyleRenderer.prototype.render = renderStyles;
          renderer.dispose();
        }
      }, storage);

      console.info(`${storage}: ${result.styleRenders} LayerStyleRenderer.render calls`);
      console.info(`${storage} fingerprints ${JSON.stringify(result.fingerprints)}`);
      expect(result.glError).toBe(0);
      // 3 reads + 3 warm composites + 2 x 8 styled fingerprints (unstyled layers skip the renderer).
      // 3 reads + 3 warm composites + 6 stroke frames + 1 settled read + 2 x 8 styled fingerprints (unstyled skip the renderer).
      expect(result.styleRenders).toBe(3 + 3 + 6 + 1 + 16);
      // 0 degrees: color1 (red) at the shape's left edge, color2 (blue) at its right edge.
      expect(result.horizontal.first[0], 'shape left red').toBeGreaterThan(0.95);
      expect(result.horizontal.last[2], 'shape right blue').toBeGreaterThan(0.95);
      // 90 degrees: color1 at the bottom, color2 at the top.
      expect(result.vertical.first[0], 'shape bottom red').toBeGreaterThan(0.95);
      expect(result.vertical.last[2], 'shape top blue').toBeGreaterThan(0.95);
      expect(result.maskedH.first[0], 'masked left red').toBeGreaterThan(0.95);
      expect(result.maskedH.last[2], 'masked right blue').toBeGreaterThan(0.95);
      console.info(`${storage}: ${result.coldReadbacks} readbacks on the cold frame, ${result.warmReadbacks} on two angle-only frames`);
      expect(result.coldReadbacks, 'cold frame reads nothing back').toBe(0);
      expect(result.warmReadbacks, 'readbacks when only the angle changes').toBe(0);
      console.info(`${storage}: stroke of ${result.strokeRevisions} revisions: ${result.strokeMeasurements} GPU measurements, ${result.strokeReadbacks} readbacks; settled frame: ${result.settledMeasurements} measurements`);
      expect(result.strokeReadbacks, 'readbacks during a stroke').toBe(0);
      expect(result.strokeMeasurements, 'one GPU measurement per content revision').toBe(result.strokeRevisions);
      expect(result.settledMeasurements, 'no re-measure when the content has not changed').toBe(0);
      expect(result.settledEnds.first[0], 'settled left red').toBeGreaterThan(0.95);
      expect(result.settledEnds.last[2], 'settled right blue').toBeGreaterThan(0.95);
    } finally {
      await page.close();
    }
  }, 180_000);

  it('measures exact visible bounds on the GPU for awkward coverage', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, { Framebuffer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/engine/gl/framebuffer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('./gl/framebuffer')];
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const renderer = new Compositor(canvas);
        const styles = (renderer as unknown as { layerStyles: { measureVisibleBounds: (...args: unknown[]) => void; visibleBoundsMeasurements: number } }).layerStyles;
        const box = Framebuffer.create(gl, { width: 1, height: 1, internalFormat: gl.RGBA16UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_SHORT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        type Rect = readonly [number, number, number, number];
        // Coverage of width x height with the given rects set; 'red' = R8 coverage, 'alpha' = RGBA8 with RGB noise outside.
        const measure = (width: number, height: number, rects: readonly Rect[], channel: 'red' | 'alpha', value = 255) => {
          const red = channel === 'red';
          const stride = red ? 1 : 4;
          const data = new Uint8Array(width * height * stride);
          if (!red) for (let i = 0; i < width * height; i++) data.fill(200, i * 4, i * 4 + 3);
          for (const [x, y, w, h] of rects) {
            for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) data[(py * width + px) * stride + stride - 1] = value;
          }
          const coverage = Framebuffer.create(gl, {
            width, height,
            internalFormat: red ? gl.R8 : gl.RGBA8, format: red ? gl.RED : gl.RGBA, type: gl.UNSIGNED_BYTE,
            filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
          });
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, coverage.texture.handle);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, red ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, data);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
          styles.measureVisibleBounds(box, coverage.texture, red, width, height);
          box.bind();
          const got = new Uint32Array(4);
          gl.readPixels(0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, got);
          coverage.destroy();
          // Full-resolution CPU reference over the same bytes.
          let minX = 65535, minY = 65535, maxX = 0, maxY = 0;
          for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
            if (data[(py * width + px) * stride + stride - 1]! > 0) {
              minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px + 1); maxY = Math.max(maxY, py + 1);
            }
          }
          return { got: Array.from(got).join(','), want: [minX, minY, maxX, maxY].join(',') };
        };
        const cases: Record<string, { got: string; want: string }> = {};
        const add = (name: string, ...args: Parameters<typeof measure>) => { cases[name] = measure(...args); };
        for (const channel of ['red', 'alpha'] as const) {
          add(`${channel} empty 37x23`, 37, 23, [], channel);
          for (const [x, y] of [[0, 0], [36, 22], [36, 0], [0, 22], [18, 11]] as const) add(`${channel} 1px (${x},${y}) 37x23`, 37, 23, [[x, y, 1, 1]], channel);
          add(`${channel} 1x1 covered`, 1, 1, [[0, 0, 1, 1]], channel);
          add(`${channel} 1x1 empty`, 1, 1, [], channel);
          add(`${channel} 9x9 corner`, 9, 9, [[8, 8, 1, 1]], channel);
          add(`${channel} 8x8 full`, 8, 8, [[0, 0, 8, 8]], channel);
          add(`${channel} 4100x5 far right`, 4100, 5, [[4099, 2, 1, 1]], channel);
          add(`${channel} 5x4100 far top`, 5, 4100, [[2, 4099, 1, 1]], channel);
          add(`${channel} faint 1/255 pixel`, 300, 17, [[123, 9, 1, 1]], channel, 1);
          add(`${channel} two far pixels`, 1000, 700, [[3, 690, 1, 1], [997, 4, 1, 1]], channel);
        }
        const width = 6000;
        const height = 4000;
        add('24MP 1px middle', width, height, [[2345, 1234, 1, 1]], 'red');
        add('24MP 1px last corner', width, height, [[5999, 3999, 1, 1]], 'red');
        add('24MP touches left', width, height, [[0, 1000, 1, 30]], 'red');
        add('24MP touches right', width, height, [[5999, 1000, 1, 30]], 'red');
        add('24MP touches bottom row', width, height, [[700, 0, 20, 1]], 'red');
        add('24MP touches top row', width, height, [[700, 3999, 20, 1]], 'red');
        add('24MP empty', width, height, [], 'red');
        add('24MP full', width, height, [[0, 0, width, height]], 'red');
        const glError = gl.getError();
        box.destroy();
        renderer.dispose();
        return { cases, glError };
      });
      expect(result.glError).toBe(0);
      const mismatches = Object.entries(result.cases).filter(([, { got, want }]) => got !== want);
      console.info(`exact bounds: ${Object.keys(result.cases).length} cases, ${mismatches.length} mismatches`);
      expect(mismatches).toEqual([]);
    } finally {
      await page.close();
    }
  }, 180_000);

  // Opt-in timing (GRADBOUNDS_PERF=1): one visible-bounds measurement of a 6000 x 4000 coverage texture.
  it.runIf(process.env.GRADBOUNDS_PERF === '1')('times one visible-bounds measurement at 24 MP', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const timings = await page.evaluate(async () => {
        const [{ Compositor }, { Framebuffer }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/engine/gl/framebuffer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('./gl/framebuffer')];
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const renderer = new Compositor(canvas);
        const styles = (renderer as unknown as { layerStyles: Record<string, (...args: unknown[]) => unknown> }).layerStyles;
        const width = 6000;
        const height = 4000;
        const coverage = Framebuffer.create(gl, { width, height, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        const box = Framebuffer.create(gl, { width: 1, height: 1, internalFormat: gl.RGBA16UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_SHORT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        const out: Record<string, number[]> = {};
        // Sparse (an 80 x 60 shape) and dense (filled) coverage.
        for (const [name, rect] of [['sparse', [2960, 1970, 80, 60]], ['dense', [0, 0, width, height]]] as const) {
          coverage.bind();
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(rect[0], rect[1], rect[2], rect[3]);
          gl.clearColor(1, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.disable(gl.SCISSOR_TEST);
          gl.finish();
          const runs: number[] = [];
          for (let i = 0; i < 6; i++) {
            const t0 = performance.now();
            if (typeof styles.measureCoverageBoundsUv === 'function') {
              styles.measureCoverageBoundsUv.call(styles, coverage.texture, true, width, height);
            } else {
              styles.measureVisibleBounds!.call(styles, box, coverage.texture, true, width, height);
            }
            // Read the 1 x 1 box back so the time covers the GPU work, not just its submission.
            box.bind();
            gl.readPixels(0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(4));
            runs.push(performance.now() - t0);
          }
          out[name] = runs;
        }
        // Comparators: the same sync on an empty 16 x 16 measurement (fixed readback cost), and the coverage pack pass
        // that every content revision of a Gradient Overlay layer already runs at full size.
        const tiny = Framebuffer.create(gl, { width: 16, height: 16, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        const packTarget = Framebuffer.create(gl, { width, height, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        const sync = () => {
          box.bind();
          gl.readPixels(0, 0, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(4));
        };
        out.syncOnly = [];
        out.coveragePack = [];
        for (let i = 0; i < 6; i++) {
          let t0 = performance.now();
          if (typeof styles.measureVisibleBounds === 'function') styles.measureVisibleBounds.call(styles, box, tiny.texture, true, 16, 16);
          sync();
          out.syncOnly.push(performance.now() - t0);
          t0 = performance.now();
          styles.packAlphaToTarget!.call(styles, coverage.texture, packTarget);
          sync();
          out.coveragePack.push(performance.now() - t0);
        }
        tiny.destroy();
        packTarget.destroy();
        coverage.destroy();
        box.destroy();
        renderer.dispose();
        return out;
      });
      console.info(`gradbounds perf ms ${JSON.stringify(timings)}`);
    } finally {
      await page.close();
    }
  }, 180_000);

  // Review finding: every content revision used to allocate a fresh 1 x 1 RGBA16UI box and check its framebuffer.
  it('allocates no RGBA16UI bounds target per content revision', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, { createDocument }, { createRasterLayer, createLayerStyle }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        const width = 200;
        const height = 120;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        let allocations = 0;
        let checks = 0;
        let lastAttachedInteger = false;
        const integerTextures = new Set<WebGLTexture>();
        const texImage2D = gl.texImage2D.bind(gl) as (...args: unknown[]) => void;
        (gl as unknown as { texImage2D: (...args: unknown[]) => void }).texImage2D = (...args: unknown[]) => {
          if (args[2] === gl.RGBA16UI) {
            allocations++;
            const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
            if (bound) integerTextures.add(bound);
          }
          texImage2D(...args);
        };
        const framebufferTexture2D = gl.framebufferTexture2D.bind(gl);
        gl.framebufferTexture2D = (target, attachment, textarget, texture, level) => {
          lastAttachedInteger = texture !== null && integerTextures.has(texture);
          framebufferTexture2D(target, attachment, textarget, texture, level);
        };
        const checkFramebufferStatus = gl.checkFramebufferStatus.bind(gl);
        gl.checkFramebufferStatus = (target: number) => {
          if (lastAttachedInteger) checks++;
          return checkFramebufferStatus(target);
        };
        const renderer = new Compositor(canvas);
        const styles = (renderer as unknown as { layerStyles: { visibleBoundsMeasurements: number } }).layerStyles;
        try {
          const layer = createRasterLayer({ id: 'stroke-layer', name: 'Stroke', width, height, offset: { x: 0, y: 0 } });
          const pixels = new Uint8Array(width * height * 4);
          for (let py = 20; py < 60; py++) pixels.fill(255, (py * width + 20) * 4, (py * width + 60) * 4);
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          const style = createLayerStyle('gradient-overlay');
          style.params = { ...style.params, color1: '#ff0000', color2: '#0000ff', angle: 0, opacity: 1 };
          const doc = createDocument({ id: 'doc', name: 'Doc', width, height, layers: [{ ...layer, styles: [style] }] });
          renderer.composite(doc);
          const measuredBefore = styles.visibleBoundsMeasurements;
          allocations = 0;
          checks = 0;
          for (let step = 0; step < 6; step++) {
            for (let py = 20; py < 60; py++) pixels.fill(255, (py * width + 20) * 4, (py * width + 70 + step * 10) * 4);
            renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
            renderer.composite(doc);
          }
          const upload = { allocations, checks };
          renderer.resources.ensureLayerTexture('stroke-backup', width, height);
          allocations = 0;
          checks = 0;
          for (let step = 0; step < 6; step++) {
            const rect = { x: 20 + step * 10, y: 20, w: 16, h: 16 };
            renderer.applyCoverageRegionToDrawable(
              layer.id, 'layer', 'stroke-backup', width, height, rect,
              new Uint8Array(rect.w * rect.h * 4).fill(255), [1, 1, 1, 1], 1,
            );
            renderer.composite(doc);
          }
          const paint = { allocations, checks };
          return { upload, paint, measurements: styles.visibleBoundsMeasurements - measuredBefore, glError: gl.getError() };
        } finally {
          renderer.dispose();
        }
      });
      console.info(`bounds targets per revision: ${JSON.stringify(result)}`);
      expect(result.glError).toBe(0);
      // Still measured on every revision here: no live-edit owner (onSettleFrame) is installed.
      expect(result.measurements, 'measurements across 12 revisions').toBe(12);
      expect(result.upload.allocations, 'RGBA16UI allocations per upload revision').toBe(0);
      expect(result.upload.checks, 'RGBA16UI framebuffer checks per upload revision').toBe(0);
      expect(result.paint.allocations, 'RGBA16UI allocations per paint dab').toBe(0);
      expect(result.paint.checks, 'RGBA16UI framebuffer checks per paint dab').toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('keeps the last bounds during a live edit and settles on one fresh frame', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, { createDocument }, { createRasterLayer, createLayerStyle }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        const width = 200;
        const height = 120;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const renderer = new Compositor(canvas);
        let settleFrames = 0;
        renderer.onSettleFrame = () => { settleFrames++; };
        const styles = (renderer as unknown as { layerStyles: { visibleBoundsMeasurements: number; invalidateAll(): void } }).layerStyles;
        const quiet = () => new Promise<void>(resolve => setTimeout(resolve, 400));
        const hash = async (data: ArrayBufferView) => {
          const bytes = new Uint8Array(data.byteLength);
          bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
        };
        const presented = (doc: ReturnType<typeof createDocument>) => {
          const shot = renderer.captureCreativeNativeSnapshot(doc);
          if (!shot) throw new Error('Native snapshot unavailable');
          return shot.data;
        };
        try {
          const layer = createRasterLayer({ id: 'live-layer', name: 'Live', width, height, offset: { x: 0, y: 0 } });
          const pixels = new Uint8Array(width * height * 4);
          for (let py = 20; py < 60; py++) pixels.fill(255, (py * width + 20) * 4, (py * width + 60) * 4);
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          const style = createLayerStyle('gradient-overlay');
          style.params = { ...style.params, color1: '#ff0000', color2: '#0000ff', angle: 0, opacity: 1 };
          const doc = createDocument({ id: 'doc', name: 'Doc', width, height, layers: [{ ...layer, styles: [style] }] });
          renderer.composite(doc);
          await quiet();
          const settlesAfterSetup = settleFrames;

          // A stroke: six dabs, one frame each. Only the first dab of the burst measures.
          let measured = styles.visibleBoundsMeasurements;
          for (let step = 0; step < 6; step++) {
            for (let py = 20; py < 60; py++) pixels.fill(255, (py * width + 20) * 4, (py * width + 70 + step * 10) * 4);
            renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
            renderer.composite(doc);
          }
          const strokeMeasurements = styles.visibleBoundsMeasurements - measured;
          const liveFrame = await hash(presented(doc));

          // An exact render mid-edit (export) always measures.
          measured = styles.visibleBoundsMeasurements;
          renderer.invalidate();
          renderer.withExactSpatialOps(() => renderer.composite(doc));
          const exactMeasurements = styles.visibleBoundsMeasurements - measured;
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          renderer.composite(doc);

          // The edit ends: one settle request, and the next frame measures fresh.
          await quiet();
          const settlesAfterStroke = settleFrames;
          measured = styles.visibleBoundsMeasurements;
          const settledFrame = await hash(presented(doc));
          const settleMeasurements = styles.visibleBoundsMeasurements - measured;
          await quiet();
          const settlesLater = settleFrames;

          // Reference: today's picture, everything measured fresh.
          styles.invalidateAll();
          renderer.invalidate();
          const freshFrame = await hash(presented(doc));
          return {
            settlesAfterSetup, strokeMeasurements, exactMeasurements, settlesAfterStroke, settleMeasurements, settlesLater,
            liveFrame, settledFrame, freshFrame, glError: gl.getError(),
          };
        } finally {
          renderer.dispose();
        }
      });
      console.info(`live edit: ${JSON.stringify(result)}`);
      expect(result.glError).toBe(0);
      expect(result.settlesAfterSetup, 'no settle frame when no stale box was shown').toBe(0);
      expect(result.strokeMeasurements, 'only the first dab of a burst measures').toBe(1);
      expect(result.exactMeasurements, 'exact renders measure fresh mid-edit').toBe(1);
      expect(result.settlesAfterStroke, 'one settle frame requested when the edit ends').toBe(1);
      expect(result.settleMeasurements, 'the settle frame measures fresh').toBe(1);
      expect(result.settlesLater, 'nothing more once settled').toBe(1);
      expect(result.liveFrame, 'the live frame kept the earlier bounds').not.toBe(result.freshFrame);
      expect(result.settledFrame, 'the settled picture is exactly today\'s').toBe(result.freshFrame);
    } finally {
      await page.close();
    }
  }, 120_000);

  // Review round 1: the settle frame must reach every cache and every stale slot, and only live layers stay stale.
  it('settles behind adjustments and groups, after exact reads, hidden layers and edits elsewhere', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ Compositor }, { createDocument }, { createRasterLayer, createAdjustmentLayer, createGroupLayer, createLayerStyle }] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        type Layer = import('@/model/Layer').Layer;
        const width = 200;
        const height = 120;
        const quiet = (ms = 400) => new Promise<void>(resolve => setTimeout(resolve, ms));
        const hash = async (data: ArrayBufferView) => {
          const bytes = new Uint8Array(data.byteLength);
          bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
        };
        const style = createLayerStyle('gradient-overlay');
        style.params = { ...style.params, color1: '#ff0000', color2: '#0000ff', angle: 0, opacity: 1 };
        const exposure = [{ id: 'exp', type: 'exposure', params: { exposure: 0.4, blackLevel: 0 }, enabled: true }] as unknown as Layer['effects'];
        const scene = async (run: (s: {
          renderer: InstanceType<typeof Compositor>;
          settles: () => number;
          measurements: () => number;
          styled: Layer;
          plain: Layer;
          dab: (layer: Layer, step: number) => void;
          presented: (doc: ReturnType<typeof createDocument>) => Promise<string>;
          fresh: (doc: ReturnType<typeof createDocument>) => Promise<string>;
        }) => Promise<Record<string, unknown>>) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const renderer = new Compositor(canvas);
          let settleFrames = 0;
          renderer.onSettleFrame = () => { settleFrames++; };
          const access = renderer as unknown as { layerStyles: { visibleBoundsMeasurements: number; invalidateAll(): void }; ops: { invalidateAll(): void } };
          const pixels = new Map<string, Uint8Array>();
          const dab = (layer: Layer, step: number) => {
            const data = pixels.get(layer.id) ?? new Uint8Array(width * height * 4);
            pixels.set(layer.id, data);
            for (let py = 20; py < 60; py++) data.fill(255, (py * width + 20) * 4, (py * width + 60 + step * 10) * 4);
            renderer.uploadPixelsToLayer(layer.id, width, height, data);
          };
          const styled = { ...createRasterLayer({ id: 'styled', name: 'Styled', width, height, offset: { x: 0, y: 0 } }), styles: [style] };
          const plain = createRasterLayer({ id: 'plain', name: 'Plain', width, height, offset: { x: 0, y: 0 } });
          dab(styled, 0);
          dab(plain, 0);
          const presented = async (doc: ReturnType<typeof createDocument>) => hash(renderer.captureCreativeNativeSnapshot(doc)!.data);
          const fresh = async (doc: ReturnType<typeof createDocument>) => {
            access.layerStyles.invalidateAll();
            access.ops.invalidateAll();
            renderer.invalidate();
            return presented(doc);
          };
          try {
            return await run({
              renderer, settles: () => settleFrames, measurements: () => access.layerStyles.visibleBoundsMeasurements,
              styled, plain, dab, presented, fresh,
            });
          } finally {
            renderer.dispose();
          }
        };
        const doc = (layers: Layer[]) => createDocument({ id: 'doc', name: 'Doc', width, height, layers });
        // A live stroke on the styled layer: six dabs, one frame each, then the quiet window.
        const stroke = (s: Parameters<Parameters<typeof scene>[0]>[0], d: ReturnType<typeof doc>, dabs = 6) => {
          for (let step = 1; step <= dabs; step++) {
            s.dab(s.styled, step);
            s.renderer.composite(d);
          }
        };

        const behindAdjustment = await scene(async s => {
          const d = doc([s.styled, createAdjustmentLayer({ id: 'adj', name: 'Exposure', width, height, effects: exposure })]);
          s.renderer.composite(d);
          await quiet();
          stroke(s, d);
          const live = await s.presented(d);
          await quiet();
          return { settles: s.settles(), live, settled: await s.presented(d), fresh: await s.fresh(d) };
        });
        const insideGroup = await scene(async s => {
          const group = { ...createGroupLayer({ id: 'grp', name: 'Group', width, height }), effects: exposure };
          const d = doc([group, { ...s.styled, parentId: 'grp' }]);
          s.renderer.composite(d);
          await quiet();
          stroke(s, d);
          const live = await s.presented(d);
          await quiet();
          return { settles: s.settles(), live, settled: await s.presented(d), fresh: await s.fresh(d) };
        });
        const exactReadMidEdit = await scene(async s => {
          const d = doc([s.styled]);
          s.renderer.composite(d);
          await quiet();
          stroke(s, d);
          await s.renderer.readCompositePixelsSrgbAsync(d, undefined, { exactSpatialOps: true });
          await quiet();
          return { settles: s.settles(), settled: await s.presented(d), fresh: await s.fresh(d) };
        });
        const hiddenBeforeSettle = await scene(async s => {
          const d = doc([s.plain, s.styled]);
          s.renderer.composite(d);
          await quiet();
          stroke(s, d, 3);
          const hidden = doc([s.plain, { ...s.styled, visible: false }]);
          s.renderer.composite(hidden);
          await quiet();
          s.renderer.composite(hidden);
          const before = s.settles();
          s.dab(s.plain, 4);
          s.renderer.composite(hidden);
          await quiet();
          return { settlesAfterPlainEdit: s.settles() - before };
        });
        const editElsewhere = await scene(async s => {
          const d = doc([s.plain, s.styled]);
          s.renderer.composite(d);
          await quiet();
          stroke(s, d, 3);
          const before = s.measurements();
          for (let step = 1; step <= 8; step++) {
            s.dab(s.plain, step);
            s.renderer.composite(d);
            await quiet(50);
          }
          return { styledMeasuredWhilePlainEdited: s.measurements() - before };
        });
        return { behindAdjustment, insideGroup, exactReadMidEdit, hiddenBeforeSettle, editElsewhere };
      });
      console.info(`settle review cases: ${JSON.stringify(result)}`);
      expect.soft(result.behindAdjustment.settles, 'adjustment: one settle').toBe(1);
      expect.soft(result.behindAdjustment.live, 'adjustment: live frame is stale').not.toBe(result.behindAdjustment.fresh);
      expect.soft(result.behindAdjustment.settled, 'adjustment: settled frame is today\'s').toBe(result.behindAdjustment.fresh);
      expect.soft(result.insideGroup.settles, 'group: one settle').toBe(1);
      expect.soft(result.insideGroup.live, 'group: live frame is stale').not.toBe(result.insideGroup.fresh);
      expect.soft(result.insideGroup.settled, 'group: settled frame is today\'s').toBe(result.insideGroup.fresh);
      expect.soft(result.exactReadMidEdit.settles, 'exact read mid-edit keeps the settle').toBe(1);
      expect.soft(result.exactReadMidEdit.settled, 'exact read mid-edit: settled frame is today\'s').toBe(result.exactReadMidEdit.fresh);
      expect.soft(result.hiddenBeforeSettle.settlesAfterPlainEdit, 'no settle for a plain one-shot edit later').toBe(0);
      expect.soft(result.editElsewhere.styledMeasuredWhilePlainEdited, 'styled layer measures once its own edit is quiet').toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  }, 120_000);
});
