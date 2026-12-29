import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';
import { buildPng } from '@/test/pngFixtures';

/**
 * The production import path, in a real browser, for the transparent
 * interchange encodings that used to be normalized through a premultiplied
 * Canvas2D surface. Nothing here injects a decoder: the file goes through
 * `openImageFile` exactly as a user's drop does, and the pixels are read back
 * from an uploaded GL texture using the engine's own unpack settings
 * (`src/engine/gl/texture.ts:115`), never from a composited canvas.
 */

const ALPHAS = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
const COLORS = [[200, 100, 37], [255, 128, 1], [17, 233, 91]];
const WIDTH = ALPHAS.length;
const HEIGHT = COLORS.length;
const SWEEP = COLORS.flatMap((color) => ALPHAS.flatMap((alpha) => [...color, alpha]));

/**
 * `cwebp -lossless -exact` of the same sweep. `-exact` is what keeps the RGB
 * beneath alpha 0 in the file, so this fixture can prove the decode path does
 * too. Held as base64 rather than a binary blob so the bytes stay reviewable.
 */
const SWEEP_WEBP_BASE64
  = 'UklGRlwAAABXRUJQVlA4TFAAAAAvDoAAELkyRPQ/dhHR/4BCNpKgghze7w9xCoTZRmWYzPn/Dosg26Yykzr7YRS1jeRmt'
  + '/4XQN87DIfhJiAfAoFAEBgKhqFx4fh4wNgB8LwGHw==';

const sweepSample = (x: number, y: number, channel: number): number =>
  channel === 3 ? ALPHAS[x]! : COLORS[y]![channel]!;

const interlacedRgba = buildPng({
  width: WIDTH, height: HEIGHT, bitDepth: 8, colorType: 6, interlace: 1, sample: sweepSample,
});

/** One palette entry and one `tRNS` byte per pixel carries the sweep exactly. */
const palettedRgba = buildPng({
  width: WIDTH, height: HEIGHT, bitDepth: 8, colorType: 3,
  palette: COLORS.flatMap((color) => ALPHAS.map(() => color).flat()),
  transparency: COLORS.flatMap(() => ALPHAS),
  sample: (x, y) => y * WIDTH + x,
});

interface Fixture {
  name: string;
  type: string;
  bytes: number[];
}

const fixtures: Fixture[] = [
  { name: 'interlaced.png', type: 'image/png', bytes: [...interlacedRgba] },
  { name: 'paletted.png', type: 'image/png', bytes: [...palettedRgba] },
  { name: 'lossless.webp', type: 'image/webp', bytes: [...Buffer.from(SWEEP_WEBP_BASE64, 'base64')] },
];

describe('production import fidelity for transparent interchange formats', () => {
  let session: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { session = await startModuleBrowser(); }, 30_000);
  afterAll(async () => { await session?.close(); });

  it('uploads straight alpha for every supported unscaled source, and never a premultiplied surface', async () => {
    const page = await session.browser.newPage();
    try {
      await page.goto(session.url);
      const results = await page.evaluate(async (input: { fixtures: Fixture[]; width: number; height: number }) => {
        const { openImageFile } = await (0, eval)('import("/src/lib/image/open.ts")') as typeof import('./open');
        const { width, height } = input;
        const gl = new OffscreenCanvas(width, height).getContext('webgl2');
        if (!gl) throw new Error('No WebGL2 decode witness.');
        const texture = gl.createTexture();
        const framebuffer = gl.createFramebuffer();
        // The engine's upload settings, verbatim: no premultiply, no colour
        // conversion. A straight-alpha source survives; a premultiplied one
        // arrives already damaged and no readback can recover it.
        const read = (source: TexImageSource): number[] => {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete decode witness.');
          const data = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
          if (gl.getError() !== gl.NO_ERROR) throw new Error('Failed decode witness.');
          return Array.from(data);
        };

        try {
          const out = [];
          for (const fixture of input.fixtures) {
            const blob = new Blob([Uint8Array.from(fixture.bytes)], { type: fixture.type });
            const opened = await openImageFile(new File([blob], fixture.name, { type: fixture.type }));
            const uploaded = read(opened.bitmap);

            // Historical production reader, retained only as a measured control.
            const control = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: 'srgb' });
            if (!control) throw new Error('No measurement context.');
            const controlBitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
            control.drawImage(controlBitmap, 0, 0);
            controlBitmap.close();
            const canvasPixels = control.getImageData(0, 0, width, height).data;

            out.push({
              name: fixture.name,
              uploaded,
              canvasPixels: Array.from(canvasPixels),
              exactPixels: opened.pixels ? Array.from(opened.pixels.data) : null,
              usedCanvas: typeof HTMLCanvasElement !== 'undefined' && opened.bitmap instanceof HTMLCanvasElement,
            });
          }
          return out;
        } finally {
          gl.deleteFramebuffer(framebuffer);
          gl.deleteTexture(texture);
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
      }, { fixtures, width: WIDTH, height: HEIGHT });

      for (const result of results) {
        let changedRgb = 0;
        let maxError = 0;
        for (let index = 0; index < SWEEP.length; index += 1) {
          if (index % 4 === 3) continue;
          const error = Math.abs(SWEEP[index]! - result.canvasPixels[index]!);
          if (error !== 0) changedRgb += 1;
          maxError = Math.max(maxError, error);
        }
        console.info(`Legacy Canvas2D decode control for ${result.name}:`, JSON.stringify({
          changedRgb, totalRgb: WIDTH * HEIGHT * 3, maxError,
        }));

        expect(result.usedCanvas, `${result.name} still normalizes through Canvas2D`).toBe(false);
        expect(result.uploaded, `${result.name} did not upload straight alpha`).toEqual(SWEEP);
      }

      // The two PNG encodings take the exact byte decoder, so they also expose
      // straight pixels for Library snapshot persistence; WebP has no byte
      // decoder here and legitimately exposes none.
      expect(results.map((result) => result.exactPixels !== null)).toEqual([true, true, false]);
      expect(results[0]!.exactPixels).toEqual(SWEEP);
      expect(results[1]!.exactPixels).toEqual(SWEEP);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('opens a JPEG that lacks only its end mark exactly like the whole one, says so, and still refuses it in a batch', async () => {
    const page = await session.browser.newPage();
    try {
      await page.goto(session.url);
      const result = await page.evaluate(async () => {
        const { decodeToDocument } = await (0, eval)('import("/src/lib/image/open.ts")') as typeof import('./open');
        const canvas = new OffscreenCanvas(96, 64);
        const context = canvas.getContext('2d')!;
        for (let at = 0; at < 24; at += 1) {
          context.fillStyle = `hsl(${(at * 15).toString()} 70% 50%)`;
          context.fillRect((at % 6) * 16, Math.floor(at / 6) * 16, 16, 16);
        }
        const whole = new File([await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })], 'photo.jpg', { type: 'image/jpeg' });
        const cut = new File([whole.slice(0, -2)], 'photo.jpg', { type: 'image/jpeg' });
        const resources = { createLayerSourceTexture: () => undefined, dispose: () => undefined, disposeAll: () => undefined } as unknown as Parameters<typeof decodeToDocument>[1];
        const open = async (file: File, progressive: boolean) => {
          let pixels = '';
          const upload = (_layerId: string, source: TexImageSource) => {
            const read = new OffscreenCanvas(96, 64).getContext('2d')!;
            read.drawImage(source as CanvasImageSource, 0, 0);
            pixels = read.getImageData(0, 0, 96, 64).data.join();
          };
          const { warning } = await decodeToDocument(file, resources, upload, { progressive, uploadPreviewToLayer: upload });
          return { pixels, warning };
        };
        const inBatch = await open(cut, false).then(() => 'opened', () => 'refused');
        const [wholePhoto, cutPhoto] = [await open(whole, true), await open(cut, true)];
        // Revert and a lost graphics context read the same file again, without asking for it.
        const again = await open(cut, false);
        return {
          inBatch, sameAsWhole: cutPhoto.pixels === wholePhoto.pixels, sameAgain: again.pixels === cutPhoto.pixels,
          wholeSaysNothing: wholePhoto.warning === null, cutSaysSo: Boolean(cutPhoto.warning),
        };
      });
      expect(result).toEqual({ inBatch: 'refused', sameAsWhole: true, sameAgain: true, wholeSaysNothing: true, cutSaysSo: true });
    } finally {
      await page.close();
    }
  }, 60_000);
});
