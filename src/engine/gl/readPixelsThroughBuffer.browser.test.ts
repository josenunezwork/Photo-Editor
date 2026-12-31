import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, expect, it } from 'vitest';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

it('gives the bytes a plain read gives, leaves padding alone and passes errors on', async () => {
  const page = await host.browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async () => {
      const { readPixelsThroughBuffer } = await (0, eval)('import("/src/engine/gl/readPixelsThroughBuffer.ts")') as typeof import('./readPixelsThroughBuffer');
      const { glBatchClean } = await (0, eval)('import("/src/engine/gl/glErrorPolicy.ts")') as typeof import('./glErrorPolicy');
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 with float targets is unavailable');
      const width = 701, height = 503, x = 7, y = 11, w = 601, h = 467;
      let buffers = 0;
      const make = gl.createBuffer.bind(gl);
      gl.createBuffer = () => { buffers += 1; return make(); };
      const kinds = [
        [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array, gl.UNSIGNED_BYTE, Uint8Array],
        [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, Uint16Array, gl.FLOAT, Float32Array],
        [gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, Uint32Array, gl.UNSIGNED_INT, Uint32Array],
      ] as const;
      const same = kinds.map(([inner, format, uploadType, Upload, type, Into]) => {
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texStorage2D(gl.TEXTURE_2D, 1, inner, width, height);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, uploadType, new Upload(Array.from({ length: width * height * 4 }, (_, at) => (at * 7919) % 0x7c00)));
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture, 0);
        const plain = new Into(w * h * 4), through = new Into(w * h * 4);
        gl.readPixels(x, y, w, h, format, type, plain);
        readPixelsThroughBuffer(gl, x, y, w, h, format, type, through);
        return plain.some(value => value !== 0) && plain.every((value, at) => Object.is(value, through[at]));
      });
      const used = buffers;
      // One value a pixel in rows of odd length: the card leaves a gap after each row, and what lies there stays.
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, width, height);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture, 0);
      const padded = new Uint8Array(704 * height).fill(9);
      readPixelsThroughBuffer(gl, 0, 0, width, height, gl.RED, gl.UNSIGNED_BYTE, padded);
      const gap = [padded[700], padded[701], padded[703]];
      const cleanBefore = gl.getError();
      gl.enable(0x1234);
      readPixelsThroughBuffer(gl, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(width * height * 4));
      return { same, used, gap, cleanBefore, bound: gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as unknown, earlierErrorStillTold: !glBatchClean(gl), cleanAfter: gl.getError() };
    });
    expect(result).toEqual({ same: [true, true, true], used: 3, gap: [0, 9, 9], cleanBefore: 0, bound: null, earlierErrorStillTold: true, cleanAfter: 0 });
  } finally { await page.close(); }
}, 30_000);

it('leaves a lost graphics card for the caller to hear of', async () => {
  const page = await host.browser.newPage();
  try {
    await page.goto(host.url);
    const clean = await page.evaluate(async () => {
      const { readPixelsThroughBuffer } = await (0, eval)('import("/src/engine/gl/readPixelsThroughBuffer.ts")') as typeof import('./readPixelsThroughBuffer');
      const { glBatchClean } = await (0, eval)('import("/src/engine/gl/glErrorPolicy.ts")') as typeof import('./glErrorPolicy');
      return ['before', 'during'].map(when => {
        const gl = document.createElement('canvas').getContext('webgl2')!;
        const lose = () => gl.getExtension('WEBGL_lose_context')!.loseContext();
        if (when === 'before') lose();
        else {
          const read = gl.getBufferSubData.bind(gl);
          gl.getBufferSubData = (...given: Parameters<typeof read>) => { read(...given); lose(); };
        }
        readPixelsThroughBuffer(gl, 0, 0, 300, 300, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(300 * 300 * 4));
        return glBatchClean(gl);
      });
    });
    expect(clean).toEqual([false, false]);
  } finally { await page.close(); }
}, 30_000);
