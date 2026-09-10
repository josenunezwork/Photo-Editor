import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

describe('production PNG decode pixel fidelity', () => {
  let session: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { session = await startModuleBrowser(); }, 30_000);
  afterAll(async () => { await session?.close(); });

  it('restores the alpha sweep and opens it without premultiplied storage', async () => {
    const page = await session.browser.newPage();
    try {
      await page.goto(session.url);
      const result = await page.evaluate(async () => {
        const { snapshotToSyncArchive, syncArchiveToSnapshot } = await (0, eval)('import("/src/lib/library/syncArchive.ts")') as typeof import('./syncArchive');
        const { encodeRgba8Png } = await (0, eval)('import("/src/lib/export/pngWriter.ts")') as typeof import('@/lib/export/pngWriter');
        const { createDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const { openImageFile, decodeBlobToSrgbBitmap } = await (0, eval)('import("/src/lib/image/open.ts")') as typeof import('@/lib/image/open');
        const alphas = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
        const colors = [[200, 100, 37], [255, 128, 1], [17, 233, 91]];
        const pixels = {
          width: alphas.length, height: colors.length,
          data: Uint8Array.from(colors.flatMap((color) => alphas.flatMap((alpha) => [...color, alpha]))),
        };
        const layer = createRasterLayer({ name: 'Soft', width: pixels.width, height: pixels.height, hasMask: true });
        const doc = createDocument({ name: 'Fidelity', width: pixels.width, height: pixels.height, layers: [layer], activeLayerId: layer.id });
        const archive = await snapshotToSyncArchive({
          document: doc, composite: pixels,
          layerPixels: new Map([[layer.id, pixels]]), maskPixels: new Map([[layer.id, pixels]]),
        });
        const restored = await syncArchiveToSnapshot(archive);
        const png = encodeRgba8Png(pixels);
        const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });

        // Historical production reader, retained only as a measured control.
        const oldBitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(pixels.width, pixels.height);
        const context = canvas.getContext('2d', { colorSpace: 'srgb' });
        if (!context) throw new Error('No measurement context.');
        context.drawImage(oldBitmap, 0, 0);
        oldBitmap.close();
        const oldPixels = context.getImageData(0, 0, pixels.width, pixels.height).data;
        let changedRgb = 0;
        let maxError = 0;
        for (let i = 0; i < pixels.data.length; i += 1) {
          if (i % 4 === 3) continue;
          const error = Math.abs(pixels.data[i]! - oldPixels[i]!);
          if (error !== 0) changedRgb += 1;
          maxError = Math.max(maxError, error);
        }

        // Read an uploaded source texture, never a rendered/composited canvas.
        // This mirrors the engine's no-premultiply/no-color-conversion upload.
        const gl = new OffscreenCanvas(pixels.width, pixels.height).getContext('webgl2');
        if (!gl) throw new Error('No WebGL2 decode witness.');
        const texture = gl.createTexture();
        const framebuffer = gl.createFramebuffer();
        const read = (source: TexImageSource) => {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete decode witness.');
          const data = new Uint8Array(pixels.data.length);
          gl.readPixels(0, 0, pixels.width, pixels.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
          if (gl.getError() !== gl.NO_ERROR) throw new Error('Failed decode witness.');
          return Array.from(data);
        };
        try {
          const opened = await openImageFile(new File([blob], 'alpha.png', { type: 'image/png' }));
          const direct = read(opened.bitmap);
          const bitmap = await decodeBlobToSrgbBitmap(blob);
          let archiveBitmap: number[];
          try { archiveBitmap = read(bitmap); } finally { bitmap.close(); }
          return {
            expected: Array.from(pixels.data), direct, archiveBitmap,
            layer: Array.from(restored.layerPixels.get(layer.id)!.data),
            mask: Array.from(restored.maskPixels.get(layer.id)!.data),
            composite: Array.from(restored.composite.data),
            measurement: { changedRgb, totalRgb: pixels.width * pixels.height * 3, maxError, alphaOne: Array.from(oldPixels.slice(4, 8)), browser: navigator.userAgent },
          };
        } finally {
          gl.deleteFramebuffer(framebuffer);
          gl.deleteTexture(texture);
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
      });
      console.info('Legacy Canvas2D decode control:', JSON.stringify(result.measurement));
      expect(result.layer).toEqual(result.expected);
      expect(result.mask).toEqual(result.expected);
      expect(result.composite).toEqual(result.expected);
      expect(result.direct).toEqual(result.expected);
      expect(result.archiveBitmap).toEqual(result.expected);
    } finally {
      await page.close();
    }
  }, 30_000);
});
