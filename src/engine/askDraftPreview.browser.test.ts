import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('Ask preview compositor', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('maps cold and changed gradient ramps from the photo in native and display previews', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const differences = await page.evaluate(async () => {
        const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const { createDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const { createAdjustmentNode, defaultGradientRamp } = await (0, eval)('import("/src/engine/ops/registry.ts")') as typeof import('./ops/registry');
        const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32;
        const renderer = new Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        const image = document.createElement('canvas'); image.width = 32; image.height = 32;
        const context = image.getContext('2d')!;
        context.fillStyle = '#151515'; context.fillRect(0, 0, 32, 16);
        context.fillStyle = '#eeeeee'; context.fillRect(0, 16, 32, 16);
        const source = createRasterLayer({ name: 'Photo', width: 32, height: 32 });
        renderer.uploadImageToLayer(source.id, image);
        const node = createAdjustmentNode('gradient-map');
        const base = createDocument({ name: 'Gradient source binding', width: 32, height: 32, layers: [source] });
        const results: number[] = [];
        try {
          for (const mode of ['native', 'display'] as const) {
            for (const offset of [0, 0.01]) {
              const ramp = defaultGradientRamp();
              const adjusted = { ...node, params: { ...node.params, gradient: { stops: ramp.stops.map((stop, index) => index === 0 ? { ...stop, offset } : stop) } } };
              const model = { ...base, layers: [{ ...base.layers[0]!, effects: [adjusted] }], revision: results.length + 2 };
              if (mode === 'native') renderer.render(model, { zoom: 1, panX: 0, panY: 0 }, { width: 32, height: 32, dpr: 1 });
              else renderer.renderDraftPreview(model, { zoom: 1, panX: 0, panY: 0 }, { width: 32, height: 32, dpr: 1 });
              const low = new Uint8Array(4), high = new Uint8Array(4);
              gl.readPixels(16, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, low);
              gl.readPixels(16, 24, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, high);
              results.push(Math.abs(high[0]! - low[0]!));
            }
          }
          return results;
        } finally { renderer.dispose(); }
      });
      expect(differences).toHaveLength(4);
      differences.forEach(difference => expect(difference).toBeGreaterThan(30));
    } finally { await page.close(); }
  }, 120_000);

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

  it('samples multiple starter looks from one shared downscaled source, frees its render targets on dispose and everything with the compositor', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const thumbs = await (0, eval)('import("/src/ui/canvas/agent/partner/askStarterThumbnails.ts")') as typeof import('@/ui/canvas/agent/partner/askStarterThumbnails');
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 300;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;

        const width = 4000;
        const height = 3000;
        const image = document.createElement('canvas');
        image.width = width;
        image.height = height;
        const context = image.getContext('2d')!;
        const gradient = context.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, '#1e3557');
        gradient.addColorStop(0.55, '#8c6a52');
        gradient.addColorStop(1, '#e9c78f');
        context.fillStyle = gradient;
        context.fillRect(0, 0, width, height);
        const source = layers.createRasterLayer({ id: 'photo-source', name: 'photo', width, height });
        renderer.uploadImageToLayer(source.id, image);
        const model = docs.createDocument({ name: 'starter-photo', width, height, layers: [source] });
        const witness = renderer.captureDocumentResourceWitness(model);

        const liveTextures = new Set<WebGLTexture>();
        const liveFramebuffers = new Set<WebGLFramebuffer>();
        const liveBuffers = new Set<WebGLBuffer>();
        const livePrograms = new Set<WebGLProgram>();
        const liveVaos = new Set<WebGLVertexArrayObject>();

        const origCreateTexture = gl.createTexture.bind(gl);
        const origDeleteTexture = gl.deleteTexture.bind(gl);
        const origCreateFramebuffer = gl.createFramebuffer.bind(gl);
        const origDeleteFramebuffer = gl.deleteFramebuffer.bind(gl);
        const origCreateBuffer = gl.createBuffer.bind(gl);
        const origDeleteBuffer = gl.deleteBuffer.bind(gl);
        const origCreateProgram = gl.createProgram.bind(gl);
        const origDeleteProgram = gl.deleteProgram.bind(gl);
        const origCreateVertexArray = gl.createVertexArray.bind(gl);
        const origDeleteVertexArray = gl.deleteVertexArray.bind(gl);

        gl.createTexture = () => { const value = origCreateTexture(); if (value) liveTextures.add(value); return value; };
        gl.deleteTexture = value => { if (value) liveTextures.delete(value); origDeleteTexture(value); };
        gl.createFramebuffer = () => { const value = origCreateFramebuffer(); if (value) liveFramebuffers.add(value); return value; };
        gl.deleteFramebuffer = value => { if (value) liveFramebuffers.delete(value); origDeleteFramebuffer(value); };
        gl.createBuffer = () => { const value = origCreateBuffer(); if (value) liveBuffers.add(value); return value; };
        gl.deleteBuffer = value => { if (value) liveBuffers.delete(value); origDeleteBuffer(value); };
        gl.createProgram = () => { const value = origCreateProgram(); if (value) livePrograms.add(value); return value; };
        gl.deleteProgram = value => { if (value) livePrograms.delete(value); origDeleteProgram(value); };
        gl.createVertexArray = () => { const value = origCreateVertexArray(); if (value) liveVaos.add(value); return value; };
        gl.deleteVertexArray = value => { if (value) liveVaos.delete(value); origDeleteVertexArray(value); };

        try {
          const sampler = renderer.createDraftThumbnailSampler(model, 320);
          if (!sampler) throw new Error('Expected thumbnail sampler');
          const plain = sampler.sample(model);
          const differences: number[] = [];
          let peakTextures = liveTextures.size;
          for (const text of ['golden hour', 'noir', 'cinematic', 'vignette', 'grain', 'glow', 'sepia']) {
            const compiled = thumbs.compileAskStarterDocumentV1(model, text, null);
            if (!compiled) throw new Error(`Failed to compile ${text}`);
            const sample = sampler.sample(compiled);
            peakTextures = Math.max(peakTextures, liveTextures.size);
            let total = 0;
            for (let index = 0; index < plain.data.length; index += 4) {
              total += Math.abs(sample.data[index]! - plain.data[index]!)
                + Math.abs(sample.data[index + 1]! - plain.data[index + 1]!)
                + Math.abs(sample.data[index + 2]! - plain.data[index + 2]!);
            }
            differences.push(total / ((plain.width * plain.height) * 3));
          }
          sampler.dispose();
          // The compositor keeps one sampling child between samplers so the next
          // set of tiles does not recompile its shaders. Its programs and quad
          // geometry stay; every texture and framebuffer must be gone.
          const leakedTextures = liveTextures.size;
          const leakedFramebuffers = liveFramebuffers.size;
          const retained = { buffers: liveBuffers.size, programs: livePrograms.size, vaos: liveVaos.size };
          const witnessUnchanged = witness !== null && renderer.documentResourceWitnessMatches(witness);

          // A second sampler reuses that child: nothing new may outlive it.
          const second = renderer.createDraftThumbnailSampler(model, 320);
          if (!second) throw new Error('Expected a second thumbnail sampler');
          for (const text of ['noir', 'glow']) {
            const compiled = thumbs.compileAskStarterDocumentV1(model, text, null);
            if (!compiled) throw new Error(`Failed to compile ${text}`);
            second.sample(compiled);
          }
          second.dispose();
          const afterSecond = {
            textures: liveTextures.size, framebuffers: liveFramebuffers.size,
            buffers: liveBuffers.size, programs: livePrograms.size, vaos: liveVaos.size,
          };
          const glError = gl.getError();

          // Disposing the compositor releases the retained child with it.
          renderer.dispose();
          return {
            width: sampler.width,
            height: sampler.height,
            peakTextures,
            differences,
            witnessUnchanged,
            leakedTextures,
            leakedFramebuffers,
            retained,
            afterSecond,
            afterCompositorDispose: {
              textures: liveTextures.size, framebuffers: liveFramebuffers.size,
              buffers: liveBuffers.size, programs: livePrograms.size, vaos: liveVaos.size,
            },
            glError,
          };
        } finally {
          gl.createTexture = origCreateTexture;
          gl.deleteTexture = origDeleteTexture;
          gl.createFramebuffer = origCreateFramebuffer;
          gl.deleteFramebuffer = origDeleteFramebuffer;
          gl.createBuffer = origCreateBuffer;
          gl.deleteBuffer = origDeleteBuffer;
          gl.createProgram = origCreateProgram;
          gl.deleteProgram = origDeleteProgram;
          gl.createVertexArray = origCreateVertexArray;
          gl.deleteVertexArray = origDeleteVertexArray;
          renderer.dispose();
        }
      });
      expect(result.width).toBe(320);
      expect(result.height).toBe(240);
      expect(result.peakTextures).toBeGreaterThan(0);
      for (const diff of result.differences) {
        expect(diff).toBeGreaterThan(1);
      }
      expect(result.witnessUnchanged).toBe(true);
      expect(result.leakedTextures).toBe(0);
      expect(result.leakedFramebuffers).toBe(0);
      expect(result.afterSecond).toEqual({ textures: 0, framebuffers: 0, ...result.retained });
      expect(result.afterCompositorDispose).toEqual({ textures: 0, framebuffers: 0, buffers: 0, programs: 0, vaos: 0 });
      expect(result.glError).toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('refines only the visible region at 100% zoom on a 24 MP photo, reuses cached draft textures on edits, and matches full-size Keep', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 300;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;

        const width = 6000;
        const height = 4000;
        const image = document.createElement('canvas');
        image.width = width;
        image.height = height;
        const ctx = image.getContext('2d')!;
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, '#183456');
        gradient.addColorStop(0.5, '#7c5d49');
        gradient.addColorStop(1, '#e8c488');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#f3ece0';
        for (let y = 1400; y < 1900; y += 8) {
          ctx.fillRect(2300, y, 500, 3);
        }

        try {
          const source = layers.createRasterLayer({ id: 'photo-24mp', name: 'photo', width, height });
          renderer.uploadImageToLayer(source.id, image);
          const makeDoc = (temp: number) => docs.createDocument({
            id: 'zoom-parity',
            name: 'zoom-parity',
            width,
            height,
            layers: [
              {
                ...source,
                effects: [
                  { id: 'temp', type: 'color-temperature', enabled: true, params: { temperature: temp, tint: 0 } },
                  { id: 'blur', type: 'gaussian-blur', enabled: true, params: { stdDevX: 2.5, stdDevY: 2.5 } },
                  { id: 'grain', type: 'film-grain', enabled: true, params: { intensity: 0.1, size: 1.5, seed: 19, monochrome: true } },
                  { id: 'vig', type: 'vignette', enabled: true, params: { amount: -0.45, midpoint: 0.45, roundness: 0.5, feather: 0.45 } },
                ],
              },
            ],
          });

          const viewport = { zoom: 1, panX: -2350, panY: -1450 };
          const canvasSize = { width: 400, height: 300, dpr: 1 };
          const docA = makeDoc(0.25);
          renderer.renderDraftPreview(docA, viewport, canvasSize);

          const internal = renderer as unknown as {
            askDraftDocument: { width: number; height: number } | null;
            askDraftWindow: { cropped: boolean; width: number; height: number } | null;
            askDraftActive: boolean;
          };
          const windowAfterFirst = internal.askDraftWindow;
          const previewPixels = (internal.askDraftDocument?.width ?? 0) * (internal.askDraftDocument?.height ?? 0);
          // One steer before counting. Since 22db981d5c ("effect caches keep the pass target
          // instead of copying it") a cache adopts its pool lease and hands its previous
          // framebuffer back to the pool, so the first recompute after a cold render refills
          // the pool once. Every later steer must allocate nothing.
          renderer.renderDraftPreview(makeDoc(0.32), viewport, canvasSize);

          let texturesCreatedOnSteerAndSmallPan = 0;
          const origCreateTexture = gl.createTexture.bind(gl);
          gl.createTexture = () => {
            texturesCreatedOnSteerAndSmallPan += 1;
            return origCreateTexture();
          };
          const docB = makeDoc(0.4);
          try {
            renderer.renderDraftPreview(docB, viewport, canvasSize);
            renderer.renderDraftPreview(docB, { zoom: 1, panX: -2380, panY: -1470 }, canvasSize);
          } finally {
            gl.createTexture = origCreateTexture;
          }

          const zoomDraftPixels = new Uint8Array(400 * 300 * 4);
          renderer.renderDraftPreview(docB, viewport, canvasSize);
          gl.readPixels(0, 0, 400, 300, gl.RGBA, gl.UNSIGNED_BYTE, zoomDraftPixels);

          const fullKeptPixels = new Uint8Array(400 * 300 * 4);
          renderer.render(docB, viewport, canvasSize);
          gl.readPixels(0, 0, 400, 300, gl.RGBA, gl.UNSIGNED_BYTE, fullKeptPixels);

          let diffSum = 0;
          let maxDiff = 0;
          for (let i = 0; i < zoomDraftPixels.length; i += 1) {
            if (i % 4 === 3) continue;
            const d = Math.abs(zoomDraftPixels[i]! - fullKeptPixels[i]!);
            diffSum += d;
            if (d > maxDiff) maxDiff = d;
          }
          const draftInactiveAfterFullRender = internal.askDraftActive === false;
          const draftRetainedWarmAfterFullRender = internal.askDraftDocument !== null;
          renderer.pool.retireIdle(1_000);
          renderer.pool.retireIdle(16_000);
          return {
            cropped: windowAfterFirst?.cropped ?? false,
            previewPixels,
            texturesCreatedOnSteerAndSmallPan,
            meanChannelDiff: diffSum / (400 * 300 * 3),
            maxChannelDiff: maxDiff,
            draftInactiveAfterFullRender,
            draftRetainedWarmAfterFullRender,
            draftReleasedAfterIdleRetirement: internal.askDraftDocument === null,
            glError: gl.getError(),
          };
        } finally {
          renderer.dispose();
        }
      });

      expect(result.glError).toBe(0);
      expect(result.cropped).toBe(true);
      expect(result.previewPixels).toBeLessThan(1_200_000);
      expect(result.texturesCreatedOnSteerAndSmallPan).toBe(0);
      expect(result.meanChannelDiff).toBeLessThan(0.5);
      expect(result.maxChannelDiff).toBeLessThanOrEqual(2);
      expect(result.draftInactiveAfterFullRender).toBe(true);
      expect(result.draftRetainedWarmAfterFullRender).toBe(true);
      expect(result.draftReleasedAfterIdleRetirement).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('draws a drag deep in a stack close to full size, and the release exactly as if no draft had been drawn', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const { createDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const width = 1500, height = 1000, viewport = { zoom: 0.25, panX: 0, panY: 0 }, size = { width: 375, height: 250, dpr: 1 };
        const open = () => {
          const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
          const renderer = new Compositor(canvas);
          const layers = (['normal', 'normal', 'multiply', 'screen', 'normal'] as const).map((blendMode, index) => {
            const image = document.createElement('canvas'); image.width = width; image.height = height;
            const context = image.getContext('2d')!;
            const ramp = context.createLinearGradient(0, 0, width, height);
            ramp.addColorStop(0, `hsl(${index * 70} 55% 65%)`); ramp.addColorStop(1, `hsl(${index * 70 + 90} 55% 30%)`);
            context.fillStyle = ramp; context.fillRect(0, 0, width, height);
            const layer = createRasterLayer({ id: `layer-${index}`, name: 'Layer', width, height, blendMode, opacity: index === 0 ? 1 : 0.6 });
            renderer.uploadImageToLayer(layer.id, image);
            return layer;
          });
          return { renderer, gl: canvas.getContext('webgl2')!, base: createDocument({ id: 'stack', name: 'Stack', width, height, layers }) };
        };
        const moved = (base: ReturnType<typeof open>['base'], step: number) => ({
          ...base, revision: base.revision + step, layers: base.layers.map((layer, index) => (index === 1 ? { ...layer, offset: { x: step * 40, y: step * 24 } } : layer)),
        });
        const read = (gl: WebGL2RenderingContext) => { const data = new Uint8Array(size.width * size.height * 4); gl.readPixels(0, 0, size.width, size.height, gl.RGBA, gl.UNSIGNED_BYTE, data); return data; };
        const dragged = open(), plain = open();
        try {
          dragged.renderer.render(dragged.base, viewport, size);
          let draft = new Uint8Array();
          for (let step = 1; step <= 5; step += 1) { dragged.renderer.renderDraftPreview(moved(dragged.base, step), viewport, size); draft = read(dragged.gl); }
          dragged.renderer.render(moved(dragged.base, 5), viewport, size);
          const released = read(dragged.gl);
          plain.renderer.render(moved(plain.base, 5), viewport, size);
          const expected = read(plain.gl);
          plain.renderer.render(plain.base, viewport, size);
          const start = read(plain.gl);
          const mean = (a: Uint8Array, b: Uint8Array) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]!), 0) / a.length;
          return { releasedDiffers: released.filter((value, index) => value !== expected[index]).length, draftMean: mean(draft, expected), movedMean: mean(start, expected) };
        } finally { dragged.renderer.dispose(); plain.renderer.dispose(); }
      });
      expect(result.releasedDiffers).toBe(0);
      // The drag moves the picture far more than the draft's softer sampling does.
      expect(result.movedMean).toBeGreaterThan(1);
      expect(result.draftMean * 5).toBeLessThan(result.movedMean);
    } finally { await page.close(); }
  }, 120_000);
});
