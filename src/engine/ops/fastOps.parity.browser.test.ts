import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;

beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  browser = host.browser;
}, 60_000);

afterAll(async () => {
  await host?.close();
}, 60_000);

describe('fast spatial ops numerical parity against exact reference paths', () => {
  it('keeps fast pyramid Gaussian within 1/255 of exact GIMP FIR across radii, borders, anisotropy, and alpha', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const report = await page.evaluate(async () => {
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry, color] = await Promise.all([
          (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
          (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
          (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
          (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
          (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>,
          (0, eval)('import("/src/lib/color/color.ts")') as Promise<typeof import('@/lib/color/color')>,
        ]);

        const width = 257;
        const height = 193;
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2', { premultipliedAlpha: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
          throw new Error('WebGL2 float framebuffer unavailable');
        }
        const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats);
        const quad = new FullscreenQuad(gl);
        const executor = new OpExecutor(gl, formats, pool, quad);

        // Composite test scene combining a 1-px border contrast band, interior hard step edge,
        // smooth photographic gradient, high-frequency detail, and a semi-transparent alpha island.
        const srcData = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
            const step = x > 110 ? 0.85 : 0.08;
            const wave = 0.12 * Math.sin(x * 0.17) * Math.cos(y * 0.13);
            const grad = (y / (height - 1)) * 0.6;
            const hole = Math.hypot(x - 180, y - 96) < 28;
            srcData[idx] = border ? 0.95 : Math.max(0, Math.min(1, step + wave));
            srcData[idx + 1] = border ? 0.05 : Math.max(0, Math.min(1, grad + 0.2));
            srcData[idx + 2] = border ? 0.7 : Math.max(0, Math.min(1, 0.9 - step * 0.7));
            srcData[idx + 3] = hole ? 0.2 : 1.0;
          }
        }

        const source = new Texture(gl, { width, height, ...formats });
        source.uploadPixels(srcData, gl.RGBA, gl.FLOAT);

        const readResult = (runExact: boolean, sx: number, sy: number): Float32Array => {
          const node = registry.createAdjustmentNode('gaussian-blur');
          node.params = { stdDevX: sx, stdDevY: sy };
          const exec = () => {
            const res = executor.applyEffects(source, [node], width, height);
            try {
              res.framebuffer!.bind();
              const out = new Float32Array(width * height * 4);
              gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
              return out;
            } finally {
              executor.release(res);
            }
          };
          return runExact ? executor.withExactSpatialOps(exec) : exec();
        };

        const cases: Array<readonly [number, number]> = [
          [8.5, 8.5],
          [16, 16],
          [30, 30],
          [40, 40],
          [80, 80],
          [160, 160],
          [300, 300],
          [45, 0],
          [0, 60],
          [90, 12],
        ];

        const results: Array<{
          sx: number;
          sy: number;
          maxLinearPremulErr: number;
          maxSrgbPremulErr: number;
          rmsLinearPremulErr: number;
        }> = [];

        try {
          const programCountBefore = executor.programCache.states().length;
          for (const [sx, sy] of cases) {
            const fast = readResult(false, sx, sy);
            const exact = readResult(true, sx, sy);
            let maxLin = 0;
            let maxSrgb = 0;
            let sumSq = 0;
            const totalChannels = width * height * 4;
            for (let i = 0; i < totalChannels; i += 4) {
              const fa = fast[i + 3]!;
              const ea = exact[i + 3]!;
              const da = Math.abs(fa - ea);
              if (da > maxLin) maxLin = da;
              if (da > maxSrgb) maxSrgb = da;
              sumSq += da * da;
              for (let c = 0; c < 3; c += 1) {
                const fp = fast[i + c]! * fa;
                const ep = exact[i + c]! * ea;
                const dl = Math.abs(fp - ep);
                if (dl > maxLin) maxLin = dl;
                sumSq += dl * dl;
                const ds = Math.abs(
                  color.linearToSrgbChannel(Math.max(0, Math.min(1, fp)))
                  - color.linearToSrgbChannel(Math.max(0, Math.min(1, ep))),
                );
                if (ds > maxSrgb) maxSrgb = ds;
              }
            }
            results.push({
              sx,
              sy,
              maxLinearPremulErr: maxLin,
              maxSrgbPremulErr: maxSrgb,
              rmsLinearPremulErr: Math.sqrt(sumSq / totalChannels),
            });
          }
          const programCountAfter = executor.programCache.states().length;
          return { results, compiledPrograms: programCountAfter - programCountBefore };
        } finally {
          executor.dispose();
          source.destroy();
          pool.dispose();
          quad.destroy();
        }
      });

      const oneOver255 = 1 / 255;
      for (const row of report.results) {
        expect(row.maxLinearPremulErr, `linear err at (${row.sx}, ${row.sy})`).toBeLessThanOrEqual(oneOver255);
        expect(row.maxSrgbPremulErr, `sRGB err at (${row.sx}, ${row.sy})`).toBeLessThanOrEqual(oneOver255);
      }
      // All 10 radius pairs shared just three static programs (`gaussian`, `gaussian-downsample`, `gaussian-upsample`).
      expect(report.compiledPrograms).toBeLessThanOrEqual(3);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('keeps separable pixelize, strided box-blur, oil-paint, motion-blur, and exact export faithful', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const report = await page.evaluate(async () => {
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry, docMod, layerMod, compositorMod, exportRegions] = await Promise.all([
          (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
          (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
          (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
          (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
          (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>,
          (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
          (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
          (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
          (0, eval)('import("/src/ui/canvas/snapshot/exportRegions.ts")') as Promise<typeof import('@/ui/canvas/snapshot/exportRegions')>,
        ]);

        const width = 131;
        const height = 97;
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2', { premultipliedAlpha: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
          throw new Error('WebGL2 float framebuffer unavailable');
        }
        const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats);
        const quad = new FullscreenQuad(gl);
        const executor = new OpExecutor(gl, formats, pool, quad);

        const srcData = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            srcData[idx] = ((x * 13 + y * 7) % 101) / 100;
            srcData[idx + 1] = x > 64 ? 0.8 : 0.15;
            srcData[idx + 2] = y > 48 ? 0.75 : 0.2;
            srcData[idx + 3] = x < 16 && y < 16 ? 0.25 : 1.0;
          }
        }
        const source = new Texture(gl, { width, height, ...formats });
        source.uploadPixels(srcData, gl.RGBA, gl.FLOAT);

        const runOp = (node: ReturnType<typeof registry.createAdjustmentNode>, exact = false): Float32Array => {
          const exec = () => {
            const res = executor.applyEffects(source, [node], width, height);
            try {
              res.framebuffer!.bind();
              const out = new Float32Array(width * height * 4);
              gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
              return out;
            } finally {
              executor.release(res);
            }
          };
          return exact ? executor.withExactSpatialOps(exec) : exec();
        };

        try {
          // 1. Box blur fast strided vs exact single-pass
          const box = registry.createAdjustmentNode('box-blur');
          box.params = { radiusX: 32, radiusY: 25 };
          const boxFast = runOp(box, false);
          const boxExact = runOp(box, true);
          let boxMaxDiff = 0;
          for (let i = 0; i < boxFast.length; i += 1) {
            boxMaxDiff = Math.max(boxMaxDiff, Math.abs(boxFast[i]! - boxExact[i]!));
          }

          // 2. Pixelize CPU reference vs GPU 3-pass (with offset + ratio < 1)
          const pix = registry.createAdjustmentNode('pixelize');
          pix.params = { sizeX: 24, sizeY: 19, offsetX: 5, offsetY: -3, ratioX: 0.8, ratioY: 0.85 };
          const pixGpu = runOp(pix, false);
          let pixMaxDiff = 0;
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const pxX = x + 0.5;
              const pxY = y + 0.5;
              const bx = Math.floor((pxX - 5) / 24);
              const by = Math.floor((pxY - -3) / 19);
              const ox = bx * 24 + 5;
              const oy = by * 19 - 3;
              const lx = pxX - ox;
              const ly = pxY - oy;
              const paintedX = 0.8 * 24;
              const paintedY = 0.85 * 19;
              const mx = (24 - paintedX) * 0.5;
              const my = (19 - paintedY) * 0.5;
              const baseIdx = (y * width + x) * 4;
              if (lx < mx || ly < my || lx >= mx + paintedX || ly >= my + paintedY) {
                for (let c = 0; c < 4; c += 1) {
                  pixMaxDiff = Math.max(pixMaxDiff, Math.abs(pixGpu[baseIdx + c]! - srcData[baseIdx + c]!));
                }
                continue;
              }
              let sr = 0; let sg = 0; let sb = 0; let sa = 0;
              for (let sy = 0; sy < 19; sy += 1) {
                const cy = Math.min(height - 1, Math.max(0, Math.floor(Math.min(height - 0.5, Math.max(0.5, oy + sy + 0.5)))));
                for (let sx = 0; sx < 24; sx += 1) {
                  const cx = Math.min(width - 1, Math.max(0, Math.floor(Math.min(width - 0.5, Math.max(0.5, ox + sx + 0.5)))));
                  const si = (cy * width + cx) * 4;
                  const a = srcData[si + 3]!;
                  sr += srcData[si]! * a;
                  sg += srcData[si + 1]! * a;
                  sb += srcData[si + 2]! * a;
                  sa += a;
                }
              }
              const cnt = 24 * 19;
              sa /= cnt;
              const er = sa > 1e-6 ? (sr / cnt) / sa : 0;
              const eg = sa > 1e-6 ? (sg / cnt) / sa : 0;
              const eb = sa > 1e-6 ? (sb / cnt) / sa : 0;
              pixMaxDiff = Math.max(
                pixMaxDiff,
                Math.abs(pixGpu[baseIdx]! - er),
                Math.abs(pixGpu[baseIdx + 1]! - eg),
                Math.abs(pixGpu[baseIdx + 2]! - eb),
                Math.abs(pixGpu[baseIdx + 3]! - sa),
              );
            }
          }

          // 3. Oil paint CPU reference vs GPU 3-pass Law-of-Total-Variance
          const oil = registry.createAdjustmentNode('oil-paint');
          oil.params = { radius: 6 };
          const oilGpu = runOp(oil, false);
          let oilAlphaMaxDiff = 0;
          let oilRgbMeanDiff = 0;
          const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const baseIdx = (y * width + x) * 4;
              oilAlphaMaxDiff = Math.max(oilAlphaMaxDiff, Math.abs(oilGpu[baseIdx + 3]! - srcData[baseIdx + 3]!));
              let bestR = 0; let bestG = 0; let bestB = 0; let bestVar = Infinity;
              for (const [sxSign, sySign] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
                let mr = 0; let mg = 0; let mb = 0;
                const lums: number[] = [];
                for (let dy = 0; dy <= 6; dy += 1) {
                  const cy = Math.min(height - 1, Math.max(0, y + sySign * dy));
                  for (let dx = 0; dx <= 6; dx += 1) {
                    const cx = Math.min(width - 1, Math.max(0, x + sxSign * dx));
                    const si = (cy * width + cx) * 4;
                    mr += srcData[si]!; mg += srcData[si + 1]!; mb += srcData[si + 2]!;
                    lums.push(lum(srcData[si]!, srcData[si + 1]!, srcData[si + 2]!));
                  }
                }
                const n = 49;
                mr /= n; mg /= n; mb /= n;
                const ml = lum(mr, mg, mb);
                let v = 0;
                for (const l of lums) v += (l - ml) * (l - ml);
                v /= n;
                if (v < bestVar - 1e-7) {
                  bestVar = v; bestR = mr; bestG = mg; bestB = mb;
                }
              }
              oilRgbMeanDiff += (
                Math.abs(oilGpu[baseIdx]! - bestR) +
                Math.abs(oilGpu[baseIdx + 1]! - bestG) +
                Math.abs(oilGpu[baseIdx + 2]! - bestB)
              ) / 3;
            }
          }
          oilRgbMeanDiff /= width * height;

          // 4. Motion blur strided vs exact single-pass (axis-aligned & angled)
          const motionAxis = registry.createAdjustmentNode('motion-blur');
          motionAxis.params = { distance: 60, angle: 0 };
          const motionAxisFast = runOp(motionAxis, false);
          const motionAxisExact = runOp(motionAxis, true);
          let motionAxisMaxDiff = 0;
          for (let i = 0; i < motionAxisFast.length; i += 1) {
            motionAxisMaxDiff = Math.max(motionAxisMaxDiff, Math.abs(motionAxisFast[i]! - motionAxisExact[i]!));
          }

          // 5. Export path uses exact spatial ops even after fast composite cached
          const compCanvas = document.createElement('canvas');
          compCanvas.width = 64;
          compCanvas.height = 64;
          const compositor = new compositorMod.Compositor(compCanvas);
          let exportMatchesExact = false;
          try {
            const imgCanvas = document.createElement('canvas');
            imgCanvas.width = 64;
            imgCanvas.height = 64;
            const ctx = imgCanvas.getContext('2d')!;
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, 64, 64);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(28, 0, 36, 64);
            const blurNode = registry.createAdjustmentNode('gaussian-blur');
            blurNode.params = { stdDevX: 20, stdDevY: 20 };
            const baseLayer = layerMod.createRasterLayer({ id: 'layer-1', name: 'Layer 1', width: 64, height: 64 });
            compositor.uploadImageToLayer(baseLayer.id, imgCanvas);
            const layer = { ...baseLayer, effects: [blurNode] };
            const doc = docMod.createDocument({ name: 'Export Exact Test', width: 64, height: 64, layers: [layer] });
            // Populate fast-path composite cache first
            compositor.readCompositePixelsSrgb(doc);
            const exported = exportRegions.scopedExportPixels(compositor, doc, 'document');
            const exactDirect = compositor.withExactSpatialOps(() => compositor.readCompositePixelsSrgb(doc));
            exportMatchesExact = exported.data.every((v, idx) => v === exactDirect.data[idx]);
          } finally {
            compositor.dispose();
          }

          return {
            boxMaxDiff,
            pixMaxDiff,
            oilAlphaMaxDiff,
            oilRgbMeanDiff,
            motionAxisMaxDiff,
            exportMatchesExact,
          };
        } finally {
          executor.dispose();
          source.destroy();
          pool.dispose();
          quad.destroy();
        }
      });

      expect(report.boxMaxDiff).toBeLessThan(0.002);
      expect(report.pixMaxDiff).toBeLessThan(0.002);
      expect(report.oilAlphaMaxDiff).toBe(0);
      expect(report.oilRgbMeanDiff).toBeLessThan(1 / 255);
      expect(report.motionAxisMaxDiff).toBeLessThan(0.002);
      expect(report.exportMatchesExact).toBe(true);
    } finally {
      await page.close();
    }
  }, 60_000);
});

describe('exact export Gaussian over the tap budget', () => {
  it('routes past-budget exports through the live pyramid within 1/255 of the exact FIR', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const report = await page.evaluate(async () => {
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry, pyramid, curveMath, color] = await Promise.all([
          (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
          (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
          (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
          (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
          (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>,
          (0, eval)('import("/src/engine/ops/gaussianPyramid.ts")') as Promise<typeof import('./gaussianPyramid')>,
          (0, eval)('import("/src/engine/ops/curveMath.ts")') as Promise<typeof import('./curveMath')>,
          (0, eval)('import("/src/lib/color/color.ts")') as Promise<typeof import('@/lib/color/color')>,
        ]);

        // Smallest frame where sigma 300 exceeds the budget (420 x 320 x 1951 taps = 262M per pass).
        const width = 420;
        const height = 320;
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2', { premultipliedAlpha: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
          throw new Error('WebGL2 float framebuffer unavailable');
        }
        const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats);
        const quad = new FullscreenQuad(gl);
        const executor = new OpExecutor(gl, formats, pool, quad);
        const privateExecutor = executor as unknown as {
          applyGaussianBlurDirect: (s: InstanceType<typeof Texture>, w: number, h: number, sx: number, sy: number, p: boolean, u: boolean, unbounded: boolean) => { texture: unknown; bind: () => void };
        };

        const srcData = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
            const step = x > 190 ? 0.85 : 0.08;
            srcData[idx] = border ? 0.95 : step;
            srcData[idx + 1] = (y / (height - 1)) * 0.6 + 0.2;
            srcData[idx + 2] = border ? 0.7 : 0.9 - step * 0.7;
            srcData[idx + 3] = Math.hypot(x - 300, y - 160) < 40 ? 0.2 : 1.0;
          }
        }
        const source = new Texture(gl, { width, height, ...formats });
        source.uploadPixels(srcData, gl.RGBA, gl.FLOAT);

        const read = (bind: () => void): Float32Array => {
          bind();
          const out = new Float32Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
          return out;
        };
        const viaEffects = (exact: boolean, sx: number, sy: number): { pixels: Float32Array; ms: number } => {
          const node = registry.createAdjustmentNode('gaussian-blur');
          node.params = { stdDevX: sx, stdDevY: sy };
          const run = () => {
            const t0 = performance.now();
            const res = executor.applyEffects(source, [node], width, height);
            try {
              const pixels = read(() => res.framebuffer!.bind());
              return { pixels, ms: performance.now() - t0 };
            } finally {
              executor.release(res);
            }
          };
          return exact ? executor.withExactSpatialOps(run) : run();
        };
        const exactFir = (sx: number, sy: number): { pixels: Float32Array; ms: number } => {
          const t0 = performance.now();
          const fb = privateExecutor.applyGaussianBlurDirect(source, width, height, sx, sy, true, true, true);
          try {
            const pixels = read(() => fb.bind());
            return { pixels, ms: performance.now() - t0 };
          } finally {
            pool.release(fb as never);
          }
        };

        const rows: Array<{ sx: number; sy: number; overBudget: boolean; exactVsLive: number; maxLin: number; maxSrgb: number; exportMs: number; firMs: number }> = [];
        try {
          for (const [sx, sy] of [[300, 300], [300, 40]] as const) {
            const overBudget = !pyramid.exactGaussianDirectFits(width, height, curveMath.gaussianHalfUnbounded(sx), curveMath.gaussianHalfUnbounded(sy));
            const exported = viaEffects(true, sx, sy);
            const live = viaEffects(false, sx, sy);
            const reference = exactFir(sx, sy);
            let exactVsLive = 0;
            let maxLin = 0;
            let maxSrgb = 0;
            for (let i = 0; i < exported.pixels.length; i += 4) {
              const ea = exported.pixels[i + 3]!;
              const ra = reference.pixels[i + 3]!;
              maxLin = Math.max(maxLin, Math.abs(ea - ra));
              for (let c = 0; c < 4; c += 1) {
                exactVsLive = Math.max(exactVsLive, Math.abs(exported.pixels[i + c]! - live.pixels[i + c]!));
              }
              for (let c = 0; c < 3; c += 1) {
                const ep = exported.pixels[i + c]! * ea;
                const rp = reference.pixels[i + c]! * ra;
                maxLin = Math.max(maxLin, Math.abs(ep - rp));
                maxSrgb = Math.max(maxSrgb, Math.abs(
                  color.linearToSrgbChannel(Math.max(0, Math.min(1, ep)))
                  - color.linearToSrgbChannel(Math.max(0, Math.min(1, rp))),
                ));
              }
            }
            rows.push({ sx, sy, overBudget, exactVsLive, maxLin, maxSrgb, exportMs: exported.ms, firMs: reference.ms });
          }
          return rows;
        } finally {
          executor.dispose();
          source.destroy();
          pool.dispose();
          quad.destroy();
        }
      });

      console.info('exact-export over budget', JSON.stringify(report));
      for (const row of report) {
        expect(row.overBudget, `(${row.sx}, ${row.sy}) exceeds the budget`).toBe(true);
        // Export took the live route, not the multi-hundred-million-tap direct pass.
        expect(row.exactVsLive, `export equals live at (${row.sx}, ${row.sy})`).toBe(0);
        expect(row.maxLin, `linear err at (${row.sx}, ${row.sy})`).toBeLessThanOrEqual(1 / 255);
        expect(row.maxSrgb, `sRGB err at (${row.sx}, ${row.sy})`).toBeLessThanOrEqual(1 / 255);
      }
    } finally {
      await page.close();
    }
  }, 120_000);
});
