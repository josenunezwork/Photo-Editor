import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';
import { buildTestIccProfile, SRGB_PARA } from './tiffIcc.testing';

/**
 * Real-Chromium proof for the sRGB-canvas branch of `decodeImageSurface`: a colour-tagged PNG with
 * partial alpha is decoded by the browser, drawn through the sRGB canvas, then uploaded the way
 * `Compositor.uploadScaledImageToLayer` uploads it (straight alpha, no colour conversion) and read
 * back from the texture. The profile is sRGB-equivalent, so any change to RGB is the alpha path's.
 */

const SOURCE = [
  [200, 120, 40, 64],
  [255, 255, 255, 128],
  [30, 160, 220, 200],
  [90, 90, 90, 255],
] as const;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (-(crc & 1) & 0xedb88320);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** An 8-bit RGBA PNG of `SOURCE` (one row), with the given ancillary chunks before IDAT. */
function rgbaPng(extra: Uint8Array[]): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, SOURCE.length);
  view.setUint32(4, 1);
  header[8] = 8;
  header[9] = 6;
  const raw = Uint8Array.from([0, ...SOURCE.flat()]);
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function iccpChunk(): Uint8Array {
  const profile = deflateSync(buildTestIccProfile({ curve: SRGB_PARA() }));
  const name = new TextEncoder().encode('sRGB-equivalent');
  return chunk('iCCP', Uint8Array.from([...name, 0, 0, ...profile]));
}

function gamaChunk(): Uint8Array {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, 45455);
  return chunk('gAMA', data);
}

describe('decodeImageSurface keeps straight alpha on the sRGB-canvas path (real Chromium)', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each([
    ['untagged (pure decoder, control)', () => rgbaPng([])],
    ['iCCP sRGB-equivalent profile', () => rgbaPng([iccpChunk()])],
    ['gAMA 1/2.2', () => rgbaPng([gamaChunk()])],
  ])('%s: uploaded texels keep the source colour under partial alpha', async (_label, build) => {
    const bytes = Array.from(build());
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async ({ bytes: input, width }) => {
        const { decodeImageSurface } = await (0, eval)('import("/src/lib/image/decodeImageSurface.ts")') as typeof import('./decodeImageSurface');
        const content = Uint8Array.from(input);
        const file = new File([content], 'edge.png', { type: 'image/png' });
        const payload = await decodeImageSurface({ file, width, height: 1, resized: false, preview: false }, content);
        const kind = 'pixels' in payload ? 'pixels' : 'bitmap' in payload ? 'bitmap' : 'deep';
        const source: TexImageSource = 'pixels' in payload
          ? new ImageData(new Uint8ClampedArray(payload.pixels.data), payload.pixels.width, payload.pixels.height, { colorSpace: 'srgb' })
          : 'bitmap' in payload ? payload.bitmap : (() => { throw new Error('unexpected deep payload'); })();
        const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        const texels = new Uint8Array(width * 4);
        gl.readPixels(0, 0, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, texels);
        return { kind, texels: Array.from(texels), glError: gl.getError() };
      }, { bytes, width: SOURCE.length });
      expect(result.glError).toBe(0);
      const texels = SOURCE.map((_, index) => result.texels.slice(index * 4, index * 4 + 4));
      // Alpha is exact; an opaque pixel's colour is exact; otherwise colour may move by the premultiplied 8-bit
      // quantum (255 / alpha, rounded) at most.
      SOURCE.forEach((pixel, index) => {
        const got = texels[index]!;
        expect(got[3], `alpha of pixel ${index} (${result.kind})`).toBe(pixel[3]);
        const tolerance = pixel[3] === 255 ? 0 : Math.ceil(255 / pixel[3] / 2) + 1;
        for (let channel = 0; channel < 3; channel += 1) {
          expect(Math.abs(got[channel]! - pixel[channel]!), `channel ${channel} of pixel ${index} (${result.kind}): got ${got.join(',')}`).toBeLessThanOrEqual(tolerance);
        }
      });
    } finally { await page.close(); }
  }, 60_000);

  it('a tagged PNG still opens through the bitmap route when the straight-alpha readback cannot be allocated', async () => {
    const bytes = Array.from(rgbaPng([iccpChunk()]));
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async ({ bytes: input, width }) => {
        const { decodeImageSurface } = await (0, eval)('import("/src/lib/image/decodeImageSurface.ts")') as typeof import('./decodeImageSurface');
        // The size a huge photo hits near the texture limit: Chromium refuses the ImageData allocation.
        let refused = 0;
        OffscreenCanvasRenderingContext2D.prototype.getImageData = function refuse(): ImageData {
          refused += 1;
          throw new RangeError('Out of memory at ImageData creation');
        };
        const content = Uint8Array.from(input);
        const file = new File([content], 'huge.png', { type: 'image/png' });
        const payload = await decodeImageSurface({ file, width, height: 1, resized: false, preview: false }, content);
        if (!('bitmap' in payload)) return { kind: 'deep' in payload ? 'deep' : 'pixels', refused, texels: [] as number[] };
        const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false })!;
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, payload.bitmap);
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
        const texels = new Uint8Array(width * 4);
        gl.readPixels(0, 0, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, texels);
        return { kind: 'bitmap', refused, texels: Array.from(texels) };
      }, { bytes, width: SOURCE.length });
      expect(result.refused).toBe(1);
      expect(result.kind).toBe('bitmap');
      SOURCE.forEach((pixel, index) => {
        const got = result.texels.slice(index * 4, index * 4 + 4);
        expect(got[3], `alpha of pixel ${index}`).toBe(pixel[3]);
        // An opaque pixel is unchanged by the premultiplied bitmap route.
        if (pixel[3] === 255) expect(got.slice(0, 3)).toEqual(pixel.slice(0, 3));
      });
    } finally { await page.close(); }
  }, 60_000);

  it('an ICCP-tagged WebP decodes to the same straight texels as the untagged file; a JPEG keeps its bitmap', async () => {
    const profile = Array.from(buildTestIccProfile({ curve: SRGB_PARA() }));
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async ({ source, profile: iccProfile }) => {
        const { decodeImageSurface } = await (0, eval)('import("/src/lib/image/decodeImageSurface.ts")') as typeof import('./decodeImageSurface');
        const width = source.length;
        const encode = async (type: string) => {
          const canvas = new OffscreenCanvas(width, 1);
          const context = canvas.getContext('2d')!;
          context.putImageData(new ImageData(Uint8ClampedArray.from(source.flat()), width, 1), 0, 0);
          return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 1 })).arrayBuffer());
        };
        // Chromium's encoder writes its own ICCP. Rebuild the RIFF as extended WebP: VP8X (alpha, plus the ICC
        // flag when tagged), the test profile's ICCP when tagged, then the image chunks.
        const rebuild = (webp: Uint8Array, tagged: boolean) => {
          const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
          const chunks: Uint8Array[] = [];
          for (let at = 12; at + 8 <= webp.length;) {
            const size = view.getUint32(at + 4, true);
            const type = String.fromCharCode(...webp.subarray(at, at + 4));
            if (type !== 'VP8X' && type !== 'ICCP') chunks.push(webp.subarray(at, at + 8 + size + (size & 1)));
            at += 8 + size + (size & 1);
          }
          const riffChunk = (type: string, data: Uint8Array) => {
            const out = new Uint8Array(8 + data.length + (data.length & 1));
            for (let index = 0; index < 4; index += 1) out[index] = type.charCodeAt(index);
            new DataView(out.buffer).setUint32(4, data.length, true);
            out.set(data, 8);
            return out;
          };
          const vp8x = new Uint8Array(10);
          vp8x[0] = tagged ? 0x20 | 0x10 : 0x10;
          vp8x[4] = width - 1;
          const body = [riffChunk('VP8X', vp8x), ...(tagged ? [riffChunk('ICCP', Uint8Array.from(iccProfile))] : []), ...chunks];
          const total = body.reduce((sum, part) => sum + part.length, 0);
          const out = new Uint8Array(12 + total);
          out.set([...'RIFF'].map(c => c.charCodeAt(0)), 0);
          new DataView(out.buffer).setUint32(4, total + 4, true);
          out.set([...'WEBP'].map(c => c.charCodeAt(0)), 8);
          let at = 12;
          for (const part of body) { out.set(part, at); at += part.length; }
          return out;
        };
        const decodeAndUpload = async (content: Uint8Array, type: string) => {
          const file = new File([content as Uint8Array<ArrayBuffer>], 'edge', { type });
          const payload = await decodeImageSurface({ file, width, height: 1, resized: false, preview: false }, content);
          const kind = 'pixels' in payload ? 'pixels' : 'bitmap' in payload ? 'bitmap' : 'deep';
          const texSource: TexImageSource = 'pixels' in payload
            ? new ImageData(new Uint8ClampedArray(payload.pixels.data), payload.pixels.width, payload.pixels.height, { colorSpace: 'srgb' })
            : 'bitmap' in payload ? payload.bitmap : (() => { throw new Error('unexpected deep payload'); })();
          const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false })!;
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, texSource);
          gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
          const texels = new Uint8Array(width * 4);
          gl.readPixels(0, 0, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, texels);
          return { kind, texels: Array.from(texels) };
        };
        const webp = await encode('image/webp');
        const untagged = await decodeAndUpload(rebuild(webp, false), 'image/webp');
        const tagged = await decodeAndUpload(rebuild(webp, true), 'image/webp');
        const jpeg = await decodeAndUpload(await encode('image/jpeg'), 'image/jpeg');
        return { untagged, tagged, jpegKind: jpeg.kind, jpegAlpha: jpeg.texels.filter((_, index) => index % 4 === 3) };
      }, { source: SOURCE.map(pixel => [...pixel]), profile });
      expect(result.untagged.kind).toBe('bitmap');
      expect(result.tagged.kind).toBe('pixels');
      SOURCE.forEach((pixel, index) => {
        const reference = result.untagged.texels.slice(index * 4, index * 4 + 4);
        const got = result.tagged.texels.slice(index * 4, index * 4 + 4);
        expect(got[3]).toBe(reference[3]);
        const tolerance = pixel[3] === 255 ? 0 : Math.ceil(255 / pixel[3] / 2) + 1;
        for (let channel = 0; channel < 3; channel += 1) {
          expect(Math.abs(got[channel]! - reference[channel]!), `channel ${channel} of pixel ${index}: tagged ${got.join(',')} vs untagged ${reference.join(',')}`).toBeLessThanOrEqual(tolerance);
        }
      });
      expect(result.jpegKind).toBe('bitmap');
      expect(result.jpegAlpha).toEqual([255, 255, 255, 255]);
    } finally { await page.close(); }
  }, 60_000);
});
