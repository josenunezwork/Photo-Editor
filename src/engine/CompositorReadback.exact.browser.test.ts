import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('exact compositor readback', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each(['rgba8', 'rgba16f'] as const)('reads exact texels regardless of source filtering in %s', async format => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async (inputFormat) => {
        const { Texture } = await (0, eval)('import("/src/engine/gl/texture.ts")') as typeof import('./gl/texture');
        const { FullscreenQuad } = await (0, eval)('import("/src/engine/gl/quad.ts")') as typeof import('./gl/quad');
        const { CompositorReadback } = await (0, eval)('import("/src/engine/CompositorReadback.ts")') as typeof import('./CompositorReadback');
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const floatTarget = !!gl.getExtension('EXT_color_buffer_float');
        if (inputFormat === 'rgba16f' && !floatTarget) throw new Error('RGBA16F render target unavailable');
        const width = 131, height = 37;
        const values = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3
          ? [0, 1, 127, 255][Math.floor(index / 4) % 4]!
          : (index * 83 + Math.floor(index / (width * 4)) * 47) % 256);
        const texture = new Texture(gl, { width, height, internalFormat: inputFormat === 'rgba16f' ? gl.RGBA16F : gl.RGBA8, format: gl.RGBA, type: inputFormat === 'rgba16f' ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, filter: gl.NEAREST });
        if (inputFormat === 'rgba16f') texture.uploadPixels(Float32Array.from(values, value => value / 255), gl.RGBA, gl.FLOAT);
        else texture.uploadPixels(values);
        const quad = new FullscreenQuad(gl);
        const readback = new CompositorReadback(gl, quad);
        const mismatch = (a: ArrayLike<number>, b: ArrayLike<number>) => {
          let count = Math.abs(a.length - b.length);
          for (let index = 0; index < Math.min(a.length, b.length); index += 1) if (a[index] !== b[index]) count += 1;
          return count;
        };
        try {
          texture.setFilter(gl.NEAREST);
          const nearest = readback.readTextureSrgb(texture, width, height, false);
          const scaledNearest = readback.readTextureSrgb(texture, 23, 9, false);
          const deepNearest = floatTarget ? readback.readTextureSrgb16(texture, width, height) : null;
          texture.setFilter(gl.LINEAR);
          const linear = readback.readTextureSrgb(texture, width, height, false);
          const scaledLinear = readback.readTextureSrgb(texture, 23, 9, false);
          const deepLinear = floatTarget ? readback.readTextureSrgb16(texture, width, height) : null;
          const x = 17, y = 12, w = 4, h = 3;
          const region = readback.readTextureRegionSrgb(texture, width, height, { x, y, w, h });
          if (!region) throw new Error('Expected region readback');
          const expectedRegion = new Uint8Array(w * h * 4);
          for (let row = 0; row < h; row += 1) expectedRegion.set(linear.data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
          const point = readback.readTexturePixelSrgb(texture, x, y);
          const expectedPoint = linear.data.subarray((y * width + x) * 4, (y * width + x + 1) * 4);
          const glError = gl.getError();
          return { fullMismatch: mismatch(nearest.data, linear.data), deepMismatch: deepNearest && deepLinear ? mismatch(deepNearest.data, deepLinear.data) : null, regionMismatch: mismatch(region.data, expectedRegion), pixelMismatch: mismatch(point, expectedPoint), scaledDifference: mismatch(scaledNearest.data, scaledLinear.data), glError };
        } finally { readback.dispose(); quad.destroy(); texture.destroy(); }
      }, format);
      expect(result.fullMismatch).toBe(0);
      expect(result.deepMismatch).toBe(0);
      expect(result.regionMismatch).toBe(0);
      expect(result.pixelMismatch).toBe(0);
      expect(result.scaledDifference).toBeGreaterThan(0);
      expect(result.glError).toBe(0);
    } finally { await page.close(); }
  }, 60_000);

  it('verifies installed masks on the GPU across multi-level pyramids and fails closed on single-texel corruption', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const { Texture } = await (0, eval)('import("/src/engine/gl/texture.ts")') as typeof import('./gl/texture');
        const { FullscreenQuad } = await (0, eval)('import("/src/engine/gl/quad.ts")') as typeof import('./gl/quad');
        const { CompositorReadback } = await (0, eval)('import("/src/engine/CompositorReadback.ts")') as typeof import('./CompositorReadback');
        const { createAdjustmentLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');

        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const compositor = new Compositor(canvas);
        const width = 517;
        const height = 523;
        const alpha8 = Uint8Array.from({ length: width * height }, (_, index) => (index * 73 + Math.floor(index / width) * 29) % 256);
        const layer = createAdjustmentLayer({ id: 'gpu-mask-check', name: 'Mask Check', width, height, effects: [] });
        layer.hasMask = true;

        try {
          const installedOk = await compositor.installLayerMaskCheckedAsync(layer, width, height, alpha8, { stripRows: 113 });
          const readback = compositor.readMaskPixelsSrgb(layer);
          let readbackMismatches = 0;
          if (!readback || readback.width !== width || readback.height !== height) {
            readbackMismatches = -1;
          } else {
            for (let i = 0; i < alpha8.length; i += 1) {
              const v = alpha8[i]!;
              const o = i * 4;
              if (readback.data[o] !== v || readback.data[o + 1] !== v || readback.data[o + 2] !== v || readback.data[o + 3] !== 255) {
                readbackMismatches += 1;
              }
            }
          }

          const gl = canvas.getContext('webgl2')!;
          const quad = new FullscreenQuad(gl);
          const verifier = new CompositorReadback(gl, quad);
          const upload = new Texture(gl, {
            width,
            height,
            internalFormat: gl.R8,
            format: gl.RED,
            type: gl.UNSIGNED_BYTE,
            filter: gl.NEAREST,
            wrap: gl.CLAMP_TO_EDGE,
          });
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          upload.uploadPixels(alpha8, gl.RED, gl.UNSIGNED_BYTE);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

          const maskTex = compositor.resources.getMask(layer.id);
          if (!maskTex) {
            upload.destroy();
            verifier.dispose();
            quad.destroy();
            return {
              installedOk,
              maskDisposed: true,
              layerDisposed: compositor.layerResourceAbsent(layer.id),
              readbackMismatches,
              exactMatch: false,
              topLeftDiff: false,
              interiorGreenDiff: false,
              bottomRightAlphaDiff: false,
              restoredMatch: false,
            };
          }
          const exactMatch = await verifier.verifyMaskMatchesUploadAlpha8Async(maskTex, upload, width, height);

          const testSingleTexelPerturbation = async (x: number, y: number, channel: 0 | 1 | 2 | 3) => {
            const glY = height - 1 - y;
            const v = alpha8[y * width + x]!;
            const pixel = new Uint8Array([v, v, v, 255]);
            pixel[channel] = channel === 3 ? 254 : (v ^ 1);
            maskTex.uploadSubPixels(x, glY, 1, 1, pixel, gl.RGBA, gl.UNSIGNED_BYTE);
            const matched = await verifier.verifyMaskMatchesUploadAlpha8Async(maskTex, upload, width, height);
            maskTex.uploadSubPixels(x, glY, 1, 1, new Uint8Array([v, v, v, 255]), gl.RGBA, gl.UNSIGNED_BYTE);
            return matched;
          };

          const topLeftDiff = await testSingleTexelPerturbation(0, 0, 0);
          const interiorGreenDiff = await testSingleTexelPerturbation(259, 311, 1);
          const bottomRightAlphaDiff = await testSingleTexelPerturbation(width - 1, height - 1, 3);
          const restoredMatch = await verifier.verifyMaskMatchesUploadAlpha8Async(maskTex, upload, width, height);

          upload.destroy();
          verifier.dispose();
          quad.destroy();
          return {
            installedOk,
            readbackMismatches,
            exactMatch,
            topLeftDiff,
            interiorGreenDiff,
            bottomRightAlphaDiff,
            restoredMatch,
          };
        } finally {
          compositor.dispose();
        }
      });

      expect(result).toEqual({
        installedOk: true,
        readbackMismatches: 0,
        exactMatch: true,
        topLeftDiff: false,
        interiorGreenDiff: false,
        bottomRightAlphaDiff: false,
        restoredMatch: true,
      });
    } finally {
      await page.close();
    }
  }, 60_000);
});
