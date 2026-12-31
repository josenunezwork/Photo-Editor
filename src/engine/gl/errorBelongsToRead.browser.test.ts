import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, expect, it } from 'vitest';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

it('refuses a waiting read whose error somebody else asked for first', async () => {
  const page = await host.browser.newPage();
  try {
    await page.goto(host.url);
    const taken = await page.evaluate(async () => {
      const load = (path: string) => (0, eval)(`import("/src/engine/${path}.ts")`) as Promise<never>;
      const tiles = await load('gl/rawTextureTileSnapshot') as typeof import('./rawTextureTileSnapshot');
      const { glBatchClean } = await load('gl/glErrorPolicy') as typeof import('./glErrorPolicy');
      const { CompositorReadback } = await load('CompositorReadback') as typeof import('../CompositorReadback');
      const { Compositor } = await load('Compositor') as typeof import('../Compositor');
      const gl = document.createElement('canvas').getContext('webgl2')!;
      gl.getExtension('EXT_color_buffer_float');
      const texture = (internalFormat: number, type: number) => {
        const handle = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, handle);
        gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, 8, 8);
        return { handle, width: 8, height: 8, internalFormat, format: gl.RGBA, type } as never;
      };
      const bytes = texture(gl.RGBA8, gl.UNSIGNED_BYTE), halves = texture(gl.RGBA16F, gl.HALF_FLOAT);
      const rect = { x: 0, y: 0, width: 8, height: 8 };
      const batch = () => { glBatchClean(gl); };
      // Another caller with a question of its own: putting a mask back asks for errors before and after.
      const mask = () => {
        Compositor.prototype.reinstallMask.call({ gl, resources: {}, uploadMaskDataTopDown: () => {}, deleteMaskResource: () => {} } as never,
          { type: 'raster', id: 'a' } as never, 1, 1, new Float32Array(1));
      };
      const answer = async (read: () => unknown) => { try { return await read() ? 'taken' : 'refused'; } catch { return 'refused'; } };
      const stroke = (of: never) => () => { const pending = tiles.beginAsyncRawTextureTilePairCapture(gl, of, of, 'resource-color', [rect], { preferHalfFloat: true })!; return () => pending.finishSync(); };
      const reads: Record<string, () => () => unknown> = {
        page: () => { const read = tiles.captureRawTextureTileAsync(gl, bytes, 'resource-color', rect); read.catch(() => {}); return () => read; },
        stroke8: stroke(bytes),
        stroke16: stroke(halves),
        buffer: () => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, (bytes as { handle: WebGLTexture }).handle, 0);
          const pending = CompositorReadback.prototype.submitBoundFramebufferPboRead.call({ gl } as never, 8, 8)!;
          return () => CompositorReadback.prototype.finishPboReadRgba8Async.call({ gl } as never, pending);
        },
      };
      const out: Record<string, string> = {};
      for (const [name, start] of Object.entries(reads)) {
        glBatchClean(gl);
        out[`${name}, no error`] = await answer(start());
        for (const [asker, ask] of Object.entries({ batch, mask })) {
          const finish = start();
          gl.enable(0x1234); // The card refuses something of this read.
          ask();
          out[`${name}, ${asker}`] = await answer(finish);
        }
      }
      return out;
    });
    expect(taken).toEqual(Object.fromEntries(['page', 'stroke8', 'stroke16', 'buffer'].flatMap(name => [
      [`${name}, no error`, 'taken'], [`${name}, batch`, 'refused'], [`${name}, mask`, 'refused'],
    ])));
  } finally { await page.close(); }
}, 60_000);
