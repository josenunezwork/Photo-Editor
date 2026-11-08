import { describe, expect, it, vi } from 'vitest';
import { rawTextureMatchesSnapshot, type RawTextureSnapshot } from './rawTextureSnapshot';

describe('bounded native comparison', () => {
  it.each([
    [1, 1], [7, 129], [513, 3], [259, 65],
  ])('bounds scratch to the %i × %i texture for float sources and RGBA8 masks', (width, height) => {
    for (const storage of ['rgba16f-float32', 'rgba8'] as const) {
      const source = storage === 'rgba16f-float32' ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
      for (let index = 0; index < source.length; index++) source[index] = storage === 'rgba16f-float32' ? (index % 19) / 8 : index % 251;
      const role = storage === 'rgba16f-float32' ? 'resource-color' : 'resource-mask';
      const snapshot: RawTextureSnapshot = storage === 'rgba16f-float32'
        ? { version: 1, role, width, height, origin: 'webgl-lower-left', storage, data: (source as Float32Array).slice() }
        : { version: 1, role, width, height, origin: 'webgl-lower-left', storage, data: (source as Uint8Array).slice() };
      const buffers: number[] = [];
      const values = new Map<number, unknown>([[1, null], [2, null], [3, 4], [4, 0], [5, 0], [6, 0], [7, null]]);
      const gl = {
        READ_FRAMEBUFFER_BINDING: 1, DRAW_FRAMEBUFFER_BINDING: 2, PACK_ALIGNMENT: 3, PACK_ROW_LENGTH: 4, PACK_SKIP_ROWS: 5, PACK_SKIP_PIXELS: 6, PIXEL_PACK_BUFFER_BINDING: 7,
        READ_FRAMEBUFFER: 8, DRAW_FRAMEBUFFER: 9, PIXEL_PACK_BUFFER: 10, RGBA16F: 11, RGBA8: 12, R16F: 13, R8: 14, RED: 15, RGBA: 16, FLOAT: 17, HALF_FLOAT: 18, UNSIGNED_BYTE: 19,
        COLOR_ATTACHMENT0: 20, TEXTURE_2D: 21, FRAMEBUFFER_COMPLETE: 22, NO_ERROR: 0,
        isContextLost: () => false, getError: () => 0, getParameter: (key: number) => values.get(key),
        createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(),
        checkFramebufferStatus: () => 22, bindBuffer: vi.fn(), pixelStorei: vi.fn(),
        readPixels: (x: number, y: number, w: number, h: number, _format: number, _type: number, pixels: Float32Array | Uint8Array) => {
          buffers.push(pixels.buffer.byteLength);
          for (let row = 0; row < h; row++) for (let col = 0; col < w * 4; col++) pixels[row * w * 4 + col] = source[((y + row) * width + x) * 4 + col]!;
        },
      } as unknown as WebGL2RenderingContext;
      const texture = { width, height, format: 16, internalFormat: storage === 'rgba16f-float32' ? 11 : 12, type: storage === 'rgba16f-float32' ? 17 : 19, handle: {} as WebGLTexture };
      const expectedBytes = Math.min(width, 256) * Math.min(height, 64) * 4 * source.BYTES_PER_ELEMENT;
      expect(rawTextureMatchesSnapshot(gl, texture, snapshot, role)).toBe(true);
      expect(buffers).toHaveLength(Math.ceil(width / 256) * Math.ceil(height / 64));
      expect(new Set(buffers)).toEqual(new Set([expectedBytes]));
      expect(expectedBytes).toBeLessThanOrEqual(source.byteLength);
      source[source.length - 1] = source[source.length - 1]! + 1;
      expect(rawTextureMatchesSnapshot(gl, texture, snapshot, role)).toBe(false);
    }
  });

  it('restores separate framebuffer and pack state even after a readback error', () => {
    const read = {}, draw = {}, pbo = {}, framebuffer = {};
    const values = new Map<number, unknown>([[1, read], [2, draw], [3, 8], [4, 13], [5, 2], [6, 3], [7, pbo]]);
    let error = 0;
    const gl = {
      READ_FRAMEBUFFER_BINDING: 1, DRAW_FRAMEBUFFER_BINDING: 2, PACK_ALIGNMENT: 3, PACK_ROW_LENGTH: 4, PACK_SKIP_ROWS: 5, PACK_SKIP_PIXELS: 6, PIXEL_PACK_BUFFER_BINDING: 7,
      READ_FRAMEBUFFER: 8, DRAW_FRAMEBUFFER: 9, PIXEL_PACK_BUFFER: 10, RGBA16F: 11, RGBA8: 12, R16F: 13, R8: 14, RED: 15, RGBA: 16, FLOAT: 17, HALF_FLOAT: 18, UNSIGNED_BYTE: 19,
      COLOR_ATTACHMENT0: 20, TEXTURE_2D: 21, FRAMEBUFFER_COMPLETE: 22, NO_ERROR: 0,
      isContextLost: () => false, getError: () => { const result = error; error = 0; return result; }, getParameter: (key: number) => values.get(key),
      createFramebuffer: () => framebuffer, deleteFramebuffer: vi.fn(),
      bindFramebuffer: (target: number, value: unknown) => values.set(target === 8 ? 1 : 2, value),
      framebufferTexture2D: vi.fn(), checkFramebufferStatus: () => 22,
      bindBuffer: (_target: number, value: unknown) => values.set(7, value), pixelStorei: (key: number, value: number) => values.set(key, value),
      readPixels: () => { error = 0x502; },
    } as unknown as WebGL2RenderingContext;
    const snapshot: RawTextureSnapshot = { version: 1, role: 'resource-color', width: 1, height: 1, origin: 'webgl-lower-left', storage: 'rgba8', data: new Uint8Array(4) };
    expect(() => rawTextureMatchesSnapshot(gl, { width: 1, height: 1, format: 16, internalFormat: 12, type: 19, handle: {} as WebGLTexture }, snapshot, 'resource-color', 4096)).toThrow(/readback failed/);
    expect([...values.values()]).toEqual([read, draw, 8, 13, 2, 3, pbo]);
    expect(gl.deleteFramebuffer).toHaveBeenCalledWith(framebuffer);
  });
});
