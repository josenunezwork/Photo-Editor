import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('Subject cutout GPU refinement and packed feathering', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it('matches CPU refineSubjectCutout on non-multiple-of-4 dimensions and frees all GL resources on dispose', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const refineMod = await (0, eval)('import("/src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts")') as typeof import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement');

        const width = 317;
        const height = 211;
        const rgba = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const dx = (x - width * 0.48) / (width * 0.24);
            const dy = (y - height * 0.52) / (height * 0.34);
            const inside = dx * dx + dy * dy <= 1 + 0.08 * Math.sin(y * 0.4);
            const o = (y * width + x) * 4;
            rgba[o] = inside ? 218 : 42 + ((x * 3 + y) % 19);
            rgba[o + 1] = inside ? 164 : 88 + ((x + y * 5) % 23);
            rgba[o + 2] = inside ? 122 : 146 + ((x * 7 + y * 2) % 17);
            rgba[o + 3] = 255;
          }
        }
        const grid = { width: 64, height: 43 };
        const seed = new Uint8Array(grid.width * grid.height);
        for (let gy = 0; gy < grid.height; gy += 1) {
          for (let gx = 0; gx < grid.width; gx += 1) {
            const px = Math.min(width - 1, Math.floor((gx + 0.5) * width / grid.width));
            const py = Math.min(height - 1, Math.floor((gy + 0.5) * height / grid.height));
            const dx = (px - width * 0.48) / (width * 0.24);
            const dy = (py - height * 0.52) / (height * 0.34);
            const d = Math.sqrt(dx * dx + dy * dy);
            seed[gy * grid.width + gx] = d <= 0.9 ? 255 : d >= 1.15 ? 0 : Math.round(255 * (1.15 - d) / 0.25);
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 120;
        const gl = canvas.getContext('webgl2')!;
        const livePrograms = new Set<WebGLProgram>();
        const liveVaos = new Set<WebGLVertexArrayObject>();
        const liveTextures = new Set<WebGLTexture>();
        const liveFbos = new Set<WebGLFramebuffer>();
        const liveBuffers = new Set<WebGLBuffer>();
        const liveSyncs = new Set<WebGLSync>();

        const origCreateProgram = gl.createProgram.bind(gl);
        const origDeleteProgram = gl.deleteProgram.bind(gl);
        const origCreateVao = gl.createVertexArray.bind(gl);
        const origDeleteVao = gl.deleteVertexArray.bind(gl);
        const origCreateTexture = gl.createTexture.bind(gl);
        const origDeleteTexture = gl.deleteTexture.bind(gl);
        const origCreateFbo = gl.createFramebuffer.bind(gl);
        const origDeleteFbo = gl.deleteFramebuffer.bind(gl);
        const origCreateBuffer = gl.createBuffer.bind(gl);
        const origDeleteBuffer = gl.deleteBuffer.bind(gl);
        const origFenceSync = gl.fenceSync.bind(gl);
        const origDeleteSync = gl.deleteSync.bind(gl);

        gl.createProgram = () => { const p = origCreateProgram(); if (p) livePrograms.add(p); return p; };
        gl.deleteProgram = p => { if (p) livePrograms.delete(p); origDeleteProgram(p); };
        gl.createVertexArray = () => { const v = origCreateVao(); if (v) liveVaos.add(v); return v; };
        gl.deleteVertexArray = v => { if (v) liveVaos.delete(v); origDeleteVao(v); };
        gl.createTexture = () => { const t = origCreateTexture(); if (t) liveTextures.add(t); return t; };
        gl.deleteTexture = t => { if (t) liveTextures.delete(t); origDeleteTexture(t); };
        gl.createFramebuffer = () => { const f = origCreateFbo(); if (f) liveFbos.add(f); return f; };
        gl.deleteFramebuffer = f => { if (f) liveFbos.delete(f); origDeleteFbo(f); };
        gl.createBuffer = () => { const b = origCreateBuffer(); if (b) liveBuffers.add(b); return b; };
        gl.deleteBuffer = b => { if (b) liveBuffers.delete(b); origDeleteBuffer(b); };
        gl.fenceSync = (condition, flags) => { const s = origFenceSync(condition, flags); if (s) liveSyncs.add(s); return s; };
        gl.deleteSync = s => { if (s) liveSyncs.delete(s); origDeleteSync(s); };

        const compositor = new engine.Compositor(canvas);
        const layer = layers.createRasterLayer({ id: 'src', name: 'Source', width, height });
        compositor.installLayerPixelsChecked(layer, width, height, rgba);
        const doc = docs.createDocument({ id: 'doc', name: 'test', width, height, layers: [layer] });

        let readPixelsCalls = 0;
        let readPixelsBytes = 0;
        let usedAsyncPbo = false;
        const origReadPixels = gl.readPixels.bind(gl);
        const origGetBufferSubData = gl.getBufferSubData.bind(gl);
        gl.readPixels = ((...args: Parameters<WebGL2RenderingContext['readPixels']>) => {
          readPixelsCalls += 1;
          const out = args[6];
          if (out && typeof out === 'object' && 'byteLength' in out) {
            readPixelsBytes += (out as ArrayBufferView).byteLength;
          } else if (typeof out === 'number') {
            usedAsyncPbo = true;
          }
          return origReadPixels(...args);
        }) as WebGL2RenderingContext['readPixels'];
        gl.getBufferSubData = ((target, srcByteOffset, dstData, dstOffset, length) => {
          if (target === gl.PIXEL_PACK_BUFFER) {
            readPixelsBytes += dstData.byteLength;
          }
          return origGetBufferSubData(target, srcByteOffset, dstData, dstOffset, length);
        }) as WebGL2RenderingContext['getBufferSubData'];

        const texBefore = liveTextures.size;
        const fboBefore = liveFbos.size;
        const bufBefore = liveBuffers.size;

        const gpuAlpha = await compositor.refineSubjectCutoutGpu(doc, seed, grid);
        const cpuAlpha = refineMod.refineSubjectCutout({ width, height, rgba }, seed, grid);

        const scratchLeaked = (liveTextures.size - texBefore) !== 0
          || (liveFbos.size - fboBefore) !== 0
          || (liveBuffers.size - bufBefore) !== 0
          || liveSyncs.size !== 0;

        let maxDiff = 0;
        let sumDiff = 0;
        if (gpuAlpha && gpuAlpha.length === cpuAlpha.length) {
          for (let i = 0; i < cpuAlpha.length; i += 1) {
            const diff = Math.abs(gpuAlpha[i]! - cpuAlpha[i]!);
            if (diff > maxDiff) maxDiff = diff;
            sumDiff += diff;
          }
        }

        compositor.dispose();
        return {
          hasGpuAlpha: gpuAlpha instanceof Uint8Array && gpuAlpha.length === width * height,
          readPixelsCalls,
          readPixelsBytes,
          usedAsyncPbo,
          maxDiff,
          meanDiff: sumDiff / (width * height),
          scratchLeaked,
          leakedPrograms: livePrograms.size,
          leakedVaos: liveVaos.size,
          leakedTextures: liveTextures.size,
          leakedFbos: liveFbos.size,
          leakedBuffers: liveBuffers.size,
          leakedSyncs: liveSyncs.size,
        };
      });

      expect(result.hasGpuAlpha).toBe(true);
      expect(result.readPixelsCalls).toBe(1);
      expect(result.usedAsyncPbo).toBe(true);
      expect(result.readPixelsBytes).toBe(Math.ceil(317 / 4) * 211 * 4);
      expect(result.maxDiff).toBeLessThanOrEqual(1);
      expect(result.meanDiff).toBeLessThan(0.05);
      expect(result.scratchLeaked).toBe(false);
      expect(result.leakedPrograms).toBe(0);
      expect(result.leakedVaos).toBe(0);
      expect(result.leakedTextures).toBe(0);
      expect(result.leakedFbos).toBe(0);
      expect(result.leakedBuffers).toBe(0);
      expect(result.leakedSyncs).toBe(0);
    } finally {
      await page.close();
    }
  });
  it('keeps held coverage on flat colour and matches the CPU twin with a full-size seed (Refine Edge)', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const refineMod = await (0, eval)('import("/src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts")') as typeof import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement');
        const width = 203, height = 141;
        const rect = { x: 50, y: 30, w: 101, h: 77 };
        const inRect = (x: number, y: number) => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
        const hard = new Uint8Array(width * height);
        const seed = new Uint8Array(width * height);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            hard[y * width + x] = inRect(x, y) ? 255 : 0;
            // A soft band around the rectangle, as Refine Edge's feathered seed gives the refiner.
            const dx = Math.max(rect.x - x, x - (rect.x + rect.w - 1), 0), dy = Math.max(rect.y - y, y - (rect.y + rect.h - 1), 0);
            const outside = Math.hypot(dx, dy);
            const inside = inRect(x, y) ? Math.min(x - rect.x, rect.x + rect.w - 1 - x, y - rect.y, rect.y + rect.h - 1 - y) : 0;
            seed[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + (inRect(x, y) ? inside + 0.5 : -outside) / 16)));
          }
        }
        const run = async (rgba: Uint8Array, cellPx = 2) => {
          const grid = { width: Math.ceil(width / cellPx), height: Math.ceil(height / cellPx), hardCoverage: hard };
          const canvas = document.createElement('canvas');
          canvas.width = 64; canvas.height = 64;
          const compositor = new engine.Compositor(canvas);
          const layer = layers.createRasterLayer({ id: 'src', name: 'Source', width, height });
          compositor.installLayerPixelsChecked(layer, width, height, rgba);
          const doc = docs.createDocument({ id: 'doc', name: 'test', width, height, layers: [layer] });
          const gpu = await compositor.refineSubjectCutoutGpu(doc, seed, grid);
          const cpu = refineMod.refineSubjectCutout({ width, height, rgba }, seed, grid);
          compositor.dispose();
          let maxDiff = 0, heldDiff = 0;
          if (gpu) for (let i = 0; i < cpu.length; i += 1) {
            maxDiff = Math.max(maxDiff, Math.abs(gpu[i]! - cpu[i]!));
            heldDiff = Math.max(heldDiff, Math.abs(gpu[i]! - hard[i]!));
          }
          return { ok: gpu instanceof Uint8Array && gpu.length === cpu.length, maxDiff, heldDiff };
        };
        const flat = new Uint8Array(width * height * 4);
        for (let i = 0; i < width * height; i += 1) flat.set([120, 140, 160, 255], i * 4);
        const edged = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          const subject = x >= rect.x + 3 && x < rect.x + rect.w - 3 && y >= rect.y + 3 && y < rect.y + rect.h - 3;
          edged.set(subject ? [200, 70, 40, 255] : [235, 235, 235, 255], (y * width + x) * 4);
        }
        return { flat: await run(flat), edged: await run(edged), wideFlat: await run(flat, 12.5), wide: await run(edged, 12.5), part: await run(edged, 2.5) };
      });
      expect(result.flat).toEqual({ ok: true, maxDiff: 0, heldDiff: 0 });
      expect(result.edged.ok).toBe(true);
      expect(result.edged.maxDiff).toBeLessThanOrEqual(1);
      expect(result.edged.heldDiff).toBeGreaterThan(100);
      // Wider cells: the held coverage also labels the grid cells (heldSideWeight 0.5 and 1).
      expect(result.wideFlat).toEqual({ ok: true, maxDiff: 0, heldDiff: 0 });
      for (const wide of [result.wide, result.part]) {
        expect(wide.ok).toBe(true);
        expect(wide.maxDiff).toBeLessThanOrEqual(1);
        expect(wide.heldDiff).toBeGreaterThan(100);
      }
    } finally {
      await page.close();
    }
  });
});
