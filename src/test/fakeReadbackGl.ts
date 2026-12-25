/**
 * A CPU stand-in for the slice of WebGL2 that async tile readback uses:
 * framebuffer attachment, readPixels into a PIXEL_PACK_BUFFER at an offset,
 * fences and getBufferSubData. Textures are RGBA8 and described by a pixel
 * function over GL (bottom-left origin) coordinates, so a 24 MP drawable
 * costs no memory until it is read.
 */
export interface FakeRgba8Texture {
  readonly handle: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly internalFormat: number;
  readonly format: number;
  readonly type: number;
  readonly uploadSubPixels: () => void;
}

export interface FakeReadbackGl {
  readonly gl: WebGL2RenderingContext;
  /** Creates an RGBA8 texture whose texel at (x, glY) is `pixel(x, glY)`. */
  texture(width: number, height: number, pixel: (x: number, glY: number) => readonly [number, number, number, number]): FakeRgba8Texture;
  /** Pack buffers created and not yet deleted. */
  livePackBuffers(): number;
  readPixelsCalls(): number;
}

const C = {
  FRAMEBUFFER: 0x8d40,
  FRAMEBUFFER_BINDING: 0x8ca6,
  COLOR_ATTACHMENT0: 0x8ce0,
  TEXTURE_2D: 0x0de1,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  PIXEL_PACK_BUFFER: 0x88eb,
  PIXEL_PACK_BUFFER_BINDING: 0x88ed,
  PACK_ALIGNMENT: 0x0d05,
  RGBA: 0x1908,
  RED: 0x1903,
  UNSIGNED_BYTE: 0x1401,
  UNSIGNED_INT: 0x1405,
  HALF_FLOAT: 0x140b,
  FLOAT: 0x1406,
  RGBA8: 0x8058,
  RGBA16F: 0x881a,
  R8: 0x8229,
  R16F: 0x822d,
  RGBA32UI: 0x8d70,
  RGBA_INTEGER: 0x8d99,
  STREAM_READ: 0x88e1,
  SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
  SYNC_FLUSH_COMMANDS_BIT: 0x00000001,
  ALREADY_SIGNALED: 0x911a,
  CONDITION_SATISFIED: 0x911c,
  TIMEOUT_EXPIRED: 0x911b,
  WAIT_FAILED: 0x911d,
} as const;

export function createFakeReadbackGl(): FakeReadbackGl {
  const textures = new Map<object, { width: number; height: number; pixel: (x: number, y: number) => readonly [number, number, number, number] }>();
  const buffers = new Map<object, Uint8Array>();
  const attachments = new Map<object, object | null>();
  let framebuffer = null as object | null;
  let packBuffer = null as object | null;
  let packAlignment = 4;
  let reads = 0;

  const gl = {
    ...C,
    NO_ERROR: 0,
    getError: () => 0,
    isContextLost: () => false,
    getParameter: (name: number) => {
      if (name === C.FRAMEBUFFER_BINDING) return framebuffer;
      if (name === C.PIXEL_PACK_BUFFER_BINDING) return packBuffer;
      if (name === C.PACK_ALIGNMENT) return packAlignment;
      return 0;
    },
    pixelStorei: (name: number, value: number) => {
      if (name === C.PACK_ALIGNMENT) packAlignment = value;
    },
    createFramebuffer: () => {
      const handle = {};
      attachments.set(handle, null);
      return handle;
    },
    deleteFramebuffer: (handle: object | null) => { if (handle) attachments.delete(handle); },
    bindFramebuffer: (_target: number, handle: object | null) => { framebuffer = handle; },
    framebufferTexture2D: (_target: number, _attachment: number, _textarget: number, texture: object) => {
      if (framebuffer) attachments.set(framebuffer, texture);
    },
    checkFramebufferStatus: () => (framebuffer && textures.has(attachments.get(framebuffer) ?? {}) ? C.FRAMEBUFFER_COMPLETE : 0),
    createBuffer: () => {
      const handle = {};
      buffers.set(handle, new Uint8Array(0));
      return handle;
    },
    deleteBuffer: (handle: object | null) => { if (handle) buffers.delete(handle); },
    bindBuffer: (_target: number, handle: object | null) => { packBuffer = handle; },
    bufferData: (_target: number, size: number) => {
      if (!packBuffer || !buffers.has(packBuffer)) throw new Error('No pack buffer bound.');
      buffers.set(packBuffer, new Uint8Array(size));
    },
    readPixels: (x: number, y: number, width: number, height: number, format: number, type: number, offset: unknown) => {
      if (format !== C.RGBA || type !== C.UNSIGNED_BYTE || typeof offset !== 'number') {
        throw new Error('The fake only reads RGBA8 into a pack buffer.');
      }
      const target = packBuffer ? buffers.get(packBuffer) : undefined;
      const texture = framebuffer ? textures.get(attachments.get(framebuffer) ?? {}) : undefined;
      if (!target || !texture) throw new Error('readPixels needs a bound pack buffer and a complete framebuffer.');
      reads += 1;
      for (let row = 0; row < height; row += 1) {
        for (let column = 0; column < width; column += 1) {
          const at = offset + (row * width + column) * 4;
          if (at + 4 > target.length) throw new Error('readPixels overran the pack buffer.');
          // Byte by byte: `set` with a four-number array is most of the cost of reading a 24 MP drawable.
          const texel = texture.pixel(x + column, y + row);
          target[at] = texel[0];
          target[at + 1] = texel[1];
          target[at + 2] = texel[2];
          target[at + 3] = texel[3];
        }
      }
    },
    getBufferSubData: (_target: number, srcOffset: number, destination: Uint8Array | Uint32Array) => {
      const source = packBuffer ? buffers.get(packBuffer) : undefined;
      if (!source) throw new Error('No pack buffer bound.');
      new Uint8Array(destination.buffer, destination.byteOffset, destination.byteLength)
        .set(source.subarray(srcOffset, srcOffset + destination.byteLength));
    },
    fenceSync: () => ({}),
    clientWaitSync: () => C.ALREADY_SIGNALED,
    deleteSync: () => undefined,
    flush: () => undefined,
  } as unknown as WebGL2RenderingContext;

  return {
    gl,
    texture: (width, height, pixel) => {
      const handle = {} as WebGLTexture;
      textures.set(handle, { width, height, pixel });
      return { handle, width, height, internalFormat: C.RGBA8, format: C.RGBA, type: C.UNSIGNED_BYTE, uploadSubPixels: () => undefined };
    },
    livePackBuffers: () => buffers.size,
    readPixelsCalls: () => reads,
  };
}
