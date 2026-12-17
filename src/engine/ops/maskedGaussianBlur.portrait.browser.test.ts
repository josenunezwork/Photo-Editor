import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('portrait background sampling', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowserServer>>;
  beforeAll(async () => {
    host = await startModuleBrowserServer();
    try { browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }
    catch (error) { await host.server.close(); throw error; }
  }, 60_000);
  afterAll(async () => { try { await browser?.close(); } finally { await host?.server.close(); } }, 60_000);
  it.each([[1600, 1067], [2000, 1500], [3000, 2000]])('measures the subject-removed reference at %s × %s', async (width, height) => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async ({ width, height }) => {
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, fixture, refinement, selection, color, segmentation, runtimeModule, digest] = await Promise.all([
          (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
          (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
          (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
          (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
          (0, eval)('import("/src/lib/automation/agent/creativePartner/regions/subjectPortrait.testFixture.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/regions/subjectPortrait.testFixture')>,
          (0, eval)('import("/src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement')>,
          (0, eval)('import("/src/model/Selection.ts")') as Promise<typeof import('@/model/Selection')>,
          (0, eval)('import("/src/lib/color/color.ts")') as Promise<typeof import('@/lib/color/color')>,
          (0, eval)('import("/src/lib/automation/spatial/localSegmentation.ts")') as Promise<typeof import('@/lib/automation/spatial/localSegmentation')>,
          (0, eval)('import("/src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts")') as Promise<typeof import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')>,
          (0, eval)('import("/src/lib/automation/core/digest.ts")') as Promise<typeof import('@/lib/automation/core/digest')>,
        ]);
        const photo = fixture.createSubjectPortrait(width, height);
        const grid = refinement.subjectCutoutGrid(width, height);
        const coarse = Uint8Array.from(fixture.downsampleSubjectAlpha(photo, grid.width, grid.height), value => value >= 140 ? 255 : 0);
        const nearest = Uint8Array.from(photo.alpha, (_, i) => coarse[Math.min(grid.height - 1, Math.floor(Math.floor(i / width) * grid.height / height)) * grid.width
          + Math.min(grid.width - 1, Math.floor(i % width * grid.width / width))]!);
        const beforeMask = Uint8Array.from(selection.featherSelection(selection.createSelectionFromNormalizedMask(width, height,
          Float32Array.from(nearest, value => value / 255)), 2).data, value => Math.round(value * 255));
        const start = performance.now();
        const refined = refinement.refineSubjectCutout({ ...photo, rgba: new Uint8Array(photo.rgba.buffer) }, coarse, grid);
        const refinementMs = performance.now() - start;
        const runtime = new runtimeModule.LocalSegmentationRuntime();
        let modelAlpha: Uint8Array;
        const modelStart = performance.now();
        try {
          const identity = Object.freeze({});
          const binding = { source: identity, document: identity, documentId: 'portrait-measurement', revision: 0, generation: 0,
            sourceDigest: await digest.sha256Bytes(new Uint8Array(photo.rgba.buffer)), width, height };
          const candidates = await runtime.segmentSelectionSet({ binding, rgba: new Uint8Array(photo.rgba.buffer), kinds: ['subject'] });
          const alpha = candidates[0]?.candidate && segmentation.readLocalSegmentationSelectionCandidateAlpha8(candidates[0].candidate);
          if (!alpha) throw new Error('The portrait model did not produce a mask');
          modelAlpha = alpha;
        } finally { runtime.dispose(); }
        const modelMs = performance.now() - modelStart;
        const modelBefore = Uint8Array.from(selection.featherSelection(selection.createSelectionFromNormalizedMask(width, height,
          Float32Array.from(modelAlpha, value => value / 255)), 2).data, value => Math.round(value * 255));
        const modelAfter = refinement.refineSubjectCutout({ ...photo, rgba: new Uint8Array(photo.rgba.buffer) }, modelAlpha);
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
        gl.disable(gl.BLEND);
        const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
        const source = new Texture(gl, { width, height, ...formats }), mask = new Texture(gl, { width, height, ...formats });
        const linear = Float32Array.from({ length: 256 }, (_, value) => color.srgbToLinearChannel(value / 255));
        const read = (pixels: Uint8ClampedArray, alpha: Uint8Array | null) => {
          source.uploadPixels(Float32Array.from(pixels, (value, index) => index % 4 === 3 ? value / 255 : linear[value]!), gl.RGBA, gl.FLOAT);
          if (alpha) {
            const coverage = new Float32Array(pixels.length);
            for (let i = 0; i < alpha.length; i++) { coverage[i * 4] = 1 - alpha[i]! / 255; coverage[i * 4 + 3] = 1; }
            mask.uploadPixels(coverage, gl.RGBA, gl.FLOAT);
          }
          const out = executor.applyEffects(source, [{ id: 'blur', type: 'gaussian-blur', enabled: true,
            params: { stdDevX: 8, stdDevY: 8, subjectSafeMask: true } }], width, height, null, alpha ? mask : null);
          try {
            if (!out.framebuffer) throw new Error('Missing output');
            out.framebuffer.bind(); const output = new Float32Array(pixels.length);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, output);
            if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
            return output;
          } finally { executor.release(out); }
        };
        try {
          const reference = read(photo.background, null);
          const legacy = read(photo.rgba, null), before = read(photo.rgba, beforeMask), after = read(photo.rgba, refined);
          const edge = new Uint8Array(width * height), band = new Uint8Array(edge.length), horizontal = new Uint8Array(edge.length);
          for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
            const i = y * width + x, a = photo.alpha[i]! >= 128;
            if ((photo.alpha[i - 1]! >= 128) !== a || (photo.alpha[i + 1]! >= 128) !== a
              || (photo.alpha[i - width]! >= 128) !== a || (photo.alpha[i + width]! >= 128) !== a) edge[i] = 1;
          }
          for (let y = 0; y < height; y++) {
            let sum = 0;
            for (let x = 0; x < width; x++) {
              if (x === 0) for (let k = 0; k <= 12; k++) sum += edge[y * width + k]!;
              else { if (x + 12 < width) sum += edge[y * width + x + 12]!; if (x - 13 >= 0) sum -= edge[y * width + x - 13]!; }
              horizontal[y * width + x] = sum > 0 ? 1 : 0;
            }
          }
          for (let x = 0; x < width; x++) {
            let sum = 0;
            for (let y = 0; y < height; y++) {
              if (y === 0) for (let k = 0; k <= 12; k++) sum += horizontal[k * width + x]!;
              else { if (y + 12 < height) sum += horizontal[(y + 12) * width + x]!; if (y - 13 >= 0) sum -= horizontal[(y - 13) * width + x]!; }
              band[y * width + x] = sum > 0 ? 1 : 0;
            }
          }
          const boundaryBand = (alpha: Uint8Array) => {
            const result = new Uint8Array(alpha.length);
            for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
              const i = y * width + x, a = alpha[i]! >= 128;
              if ((alpha[i - 1]! >= 128) === a && (alpha[i + 1]! >= 128) === a
                && (alpha[i - width]! >= 128) === a && (alpha[i + width]! >= 128) === a) continue;
              for (let yy = Math.max(0, y - 3); yy <= Math.min(height - 1, y + 3); yy++)
                for (let xx = Math.max(0, x - 3); xx <= Math.min(width - 1, x + 3); xx++) result[yy * width + xx] = 1;
            }
            return result;
          };
          const truthBoundary = boundaryBand(photo.alpha);
          const maskMetrics = (alpha: Uint8Array) => {
            const boundary = boundaryBand(alpha);
            let error = 0, count = 0, intersection = 0, union = 0;
            for (let i = 0; i < alpha.length; i++) {
              if (band[i]) { error += Math.abs(alpha[i]! - photo.alpha[i]!) / 255; count++; }
              if (boundary[i] && truthBoundary[i]) intersection++;
              if (boundary[i] || truthBoundary[i]) union++;
            }
            return { alphaMAE: error / count, boundaryIoU: intersection / union };
          };
          let count = 0, legacyError = 0, beforeError = 0, afterError = 0;
          for (let i = 0; i < band.length; i++) {
            if (!band[i] || photo.alpha[i]! > 0) continue;
            count++;
            let le = 0, be = 0, ae = 0;
            for (let c = 0; c < 3; c++) {
              const offset = i * 4 + c, original = linear[photo.rgba[offset]!]!, ref = reference[offset]!;
              le += (legacy[offset]! - ref) ** 2;
              be += (before[offset]! * (1 - beforeMask[i]! / 255) + original * beforeMask[i]! / 255 - ref) ** 2;
              ae += (after[offset]! * (1 - refined[i]! / 255) + original * refined[i]! / 255 - ref) ** 2;
            }
            legacyError += Math.sqrt(le); beforeError += Math.sqrt(be); afterError += Math.sqrt(ae);
          }
          return { width, height, refinementMs, count, legacy: legacyError / count, before: beforeError / count, after: afterError / count, maskBefore: maskMetrics(beforeMask), maskAfter: maskMetrics(refined), modelMs, modelBefore: maskMetrics(modelBefore), modelAfter: maskMetrics(modelAfter) };
        } finally { executor.dispose(); pool.dispose(); quad.destroy(); source.destroy(); mask.destroy(); }
      }, { width, height });
      console.info(`PORTRAIT_BLUR ${JSON.stringify(result)}`);
      expect(result.count).toBeGreaterThan(1000);
      expect(Number.isFinite(result.after)).toBe(true);
      expect(result.after).toBeLessThan(result.legacy);
      expect(result.before).toBeLessThan(result.legacy);
      expect(result.after).toBeLessThan(0.015);
      expect(result.maskAfter.alphaMAE).toBeLessThan(result.maskBefore.alphaMAE);
      expect(result.maskAfter.boundaryIoU).toBeGreaterThan(result.maskBefore.boundaryIoU);
      expect(result.maskAfter.boundaryIoU).toBeGreaterThan(0.85);
      expect(result.maskAfter.alphaMAE).toBeLessThan(0.05);
    } finally { await page.close(); }
  }, 120_000);
});
