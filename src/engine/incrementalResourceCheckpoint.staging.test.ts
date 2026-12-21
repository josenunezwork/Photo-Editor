/**
 * Review round 1 of the context-loss checkpoint: a capture that is refused,
 * interrupted or invalidated must neither rewrite the previous checkpoint's
 * pixels nor tell its caller to drop it. Uses a fake context with the
 * PBO + fence path, which the main suite's blocking fake does not exercise.
 */
import { describe, expect, it } from 'vitest';

import type { Texture } from './gl/texture';
import { IncrementalResourceCheckpoint, type ResidentCheckpointTargets } from './incrementalResourceCheckpoint';

const RGBA16F = 0x881a;
const RGBA8 = 0x8058;
const RGBA = 0x1908;
const FLOAT = 0x1406;
const HALF_FLOAT = 0x140b;
const UNSIGNED_BYTE = 0x1401;
const MAX_BYTES = 64 * 1024 * 1024;
const LAYER_BYTES = 8 * 6 * 4 * 2;

interface FakeTexture {
  handle: WebGLTexture;
  width: number;
  height: number;
  internalFormat: number;
  format: number;
  type: number;
  storageMutationGeneration: number;
  pixels: Float32Array | Uint8Array;
}

function fakeTexture(width: number, height: number, opts?: { mask?: boolean; exact8Bit?: boolean }): FakeTexture {
  const mask = opts?.mask ?? false;
  const pixels = mask ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 1) {
    pixels[i] = mask ? i % 251 : opts?.exact8Bit ? (i % 256) / 255 : i / 7;
  }
  return {
    handle: {} as WebGLTexture,
    width,
    height,
    internalFormat: mask ? RGBA8 : RGBA16F,
    format: RGBA,
    type: mask ? UNSIGNED_BYTE : FLOAT,
    storageMutationGeneration: 0,
    pixels,
  };
}

function paint(texture: FakeTexture, rect: { x: number; y: number; w: number; h: number }, value: number): void {
  for (let row = rect.y; row < rect.y + rect.h; row += 1) {
    const glRow = texture.height - 1 - row;
    for (let col = rect.x; col < rect.x + rect.w; col += 1) {
      texture.pixels.fill(value, (glRow * texture.width + col) * 4, (glRow * texture.width + col) * 4 + 4);
    }
  }
}

function fakeGl(
  textures: () => readonly FakeTexture[],
  options?: { asyncPbo?: boolean },
) {
  let attached: FakeTexture | null = null;
  let contextLost = false;
  const onRead = { hook: null as (() => void) | null };
  const onFenceWait = { hook: null as (() => void) | null };
  let boundPbo: { data: Uint8Array | null } | null = null;

  const gl: Record<string, unknown> = {
    COLOR_ATTACHMENT0: 0x8ce0,
    FLOAT,
    HALF_FLOAT,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    FRAMEBUFFER_BINDING: 0x8ca6,
    READ_FRAMEBUFFER_BINDING: 0x8caa,
    DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    NO_ERROR: 0,
    PACK_ALIGNMENT: 0x0d05,
    PACK_ROW_LENGTH: 0x0d02,
    PACK_SKIP_ROWS: 0x0d03,
    PACK_SKIP_PIXELS: 0x0d04,
    PIXEL_PACK_BUFFER: 0x88eb,
    PIXEL_PACK_BUFFER_BINDING: 0x88ed,
    STREAM_READ: 0x88e1,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    ALREADY_SIGNALED: 0x911a,
    CONDITION_SATISFIED: 0x911c,
    TIMEOUT_EXPIRED: 0x911b,
    WAIT_FAILED: 0x911d,
    RGBA,
    RGBA16F,
    RGBA8,
    RED: 0x1903,
    R16F: 0x822d,
    R8: 0x8229,
    TEXTURE_2D: 0x0de1,
    UNSIGNED_BYTE,
    VIEWPORT: 0x0ba2,
    bindFramebuffer: () => undefined,
    checkFramebufferStatus: () => 0x8cd5,
    createFramebuffer: () => ({}) as WebGLFramebuffer,
    deleteFramebuffer: () => undefined,
    framebufferTexture2D: (_t: number, _a: number, _k: number, handle: WebGLTexture) => {
      attached = textures().find((tex) => tex.handle === handle) ?? null;
    },
    getError: () => 0,
    getParameter: (key: number) => (key === 0x0ba2 ? new Int32Array([0, 0, 1, 1]) : key === 0x0d05 ? 4 : key === 0x88ed ? boundPbo : 0),
    isContextLost: () => contextLost,
    pixelStorei: () => undefined,
    viewport: () => undefined,
    readPixels: (x: number, y: number, width: number, height: number, _f: number, _t: number, outOrOffset: Float32Array | Uint8Array | number) => {
      const source = attached!;
      const out = typeof outOrOffset === 'number'
        ? new Float32Array(boundPbo!.data!.buffer, boundPbo!.data!.byteOffset + outOrOffset, width * height * 4)
        : outOrOffset;
      for (let row = 0; row < height; row += 1) {
        const start = ((y + row) * source.width + x) * 4;
        out.set(source.pixels.subarray(start, start + width * 4), row * width * 4);
      }
      onRead.hook?.();
    },
  };

  if (options?.asyncPbo) {
    let polls = 0;
    gl.createBuffer = () => ({ data: null as Uint8Array | null });
    gl.deleteBuffer = () => undefined;
    gl.bindBuffer = (_target: number, buf: { data: Uint8Array | null } | null) => { boundPbo = buf; };
    gl.bufferData = (_target: number, size: number) => {
      if (boundPbo) boundPbo.data = new Uint8Array(size);
    };
    gl.flush = () => undefined;
    gl.fenceSync = () => { polls = 0; return {} as WebGLSync; };
    gl.deleteSync = () => undefined;
    gl.clientWaitSync = () => {
      polls += 1;
      if (polls === 1) {
        onFenceWait.hook?.();
        return gl.TIMEOUT_EXPIRED;
      }
      return gl.CONDITION_SATISFIED;
    };
    gl.getBufferSubData = (_target: number, srcByteOffset: number, dst: ArrayBufferView) => {
      const src = new Uint8Array(boundPbo!.data!.buffer, boundPbo!.data!.byteOffset + srcByteOffset, dst.byteLength);
      new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(src);
    };
  }

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    onRead,
    onFenceWait,
    setContextLost: (lost: boolean) => { contextLost = lost; },
  };
}

const copyOf = (snapshot: Awaited<ReturnType<IncrementalResourceCheckpoint['capture']>>['snapshot']) =>
  snapshot.resources.map((r) => [r.id, r.source.storage, Array.from(r.source.data)] as const);

describe('a capture that fails never touches or drops the previous checkpoint', () => {
  it('Finding 1a-i (NO-DELETE / CRASH-BETWEEN-WRITES): oversized capture after region edit on layer a + new layer c destroys previous checkpoint', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl } = fakeGl(() => [...resources.values()].map((r) => r.texture));
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: [...resources.values()].reduce((s, r) => s + r.texture.width * r.texture.height * 4, 0),
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6) });
    resources.set('b', { texture: fakeTexture(8, 6) });
    const limit = 2 * LAYER_BYTES;
    const first = await checkpoint.capture(gl, targets, revisionOf, limit);
    const before = copyOf(first.snapshot);

    paint(resources.get('a')!.texture, { x: 0, y: 0, w: 2, h: 2 }, -9);
    checkpoint.noteRegion('a', 'layer', { x: 0, y: 0, w: 2, h: 2 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);
    resources.set('c', { texture: fakeTexture(8, 6) });

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, limit, undefined, () => { dropped += 1; }),
    ).rejects.toThrow(/configured limit/);

    expect({ dropped, pixelsIntact: JSON.stringify(copyOf(first.snapshot)) === JSON.stringify(before) }).toEqual({
      dropped: 0,
      pixelsIntact: true,
    });
  });

  it('Finding 1a-ii (NO-DELETE / CRASH-BETWEEN-WRITES): 8-bit->half upgrade on layer a pushing total over limit corrupts and drops previous checkpoint', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl } = fakeGl(() => [...resources.values()].map((r) => r.texture));
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: [...resources.values()].reduce((s, r) => s + r.texture.width * r.texture.height * 4, 0),
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6, { exact8Bit: true }) });
    resources.set('b', { texture: fakeTexture(8, 6) });
    resources.set('c', { texture: fakeTexture(8, 6, { exact8Bit: true }) });
    const limit = 2 * LAYER_BYTES;
    const first = await checkpoint.capture(gl, targets, revisionOf, limit);
    const before = copyOf(first.snapshot);

    paint(resources.get('a')!.texture, { x: 1, y: 1, w: 2, h: 2 }, 0.3);
    checkpoint.noteRegion('a', 'layer', { x: 1, y: 1, w: 2, h: 2 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, limit, undefined, () => { dropped += 1; }),
    ).rejects.toThrow(/configured limit/);

    expect({ dropped, pixelsIntact: JSON.stringify(copyOf(first.snapshot)) === JSON.stringify(before) }).toEqual({
      dropped: 0,
      pixelsIntact: true,
    });
  });

  it('Finding 1b (NO-DELETE / CRASH-BETWEEN-WRITES): stroke interrupting layer b after layer a region patch destroys previous checkpoint', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl, onRead } = fakeGl(() => [...resources.values()].map((r) => r.texture));
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: 0,
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6) });
    resources.set('b', { texture: fakeTexture(8, 6) });
    const first = await checkpoint.capture(gl, targets, revisionOf, MAX_BYTES);
    const before = copyOf(first.snapshot);

    paint(resources.get('a')!.texture, { x: 0, y: 0, w: 1, h: 1 }, -1);
    checkpoint.noteRegion('a', 'layer', { x: 0, y: 0, w: 1, h: 1 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);

    paint(resources.get('b')!.texture, { x: 0, y: 0, w: 8, h: 6 }, 5);
    revisions.set('b', revisionOf('b') + 1);

    let reads = 0;
    onRead.hook = () => {
      reads += 1;
      if (reads === 2) {
        onRead.hook = null;
        paint(resources.get('b')!.texture, { x: 2, y: 2, w: 1, h: 1 }, -7);
        revisions.set('b', revisionOf('b') + 1);
      }
    };

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, MAX_BYTES, undefined, () => { dropped += 1; }),
    ).rejects.toThrow('changed during async checkpoint capture');

    expect({ dropped, pixelsIntact: JSON.stringify(copyOf(first.snapshot)) === JSON.stringify(before) }).toEqual({
      dropped: 0,
      pixelsIntact: true,
    });
  });

  it('Finding 2a (NO-DELETE / CRASH-BETWEEN-WRITES): context loss while awaiting GPU fence drops an untouched previous checkpoint', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl, onFenceWait, setContextLost } = fakeGl(() => [...resources.values()].map((r) => r.texture), { asyncPbo: true });
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: 0,
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6) });
    const first = await checkpoint.capture(gl, targets, revisionOf, MAX_BYTES);
    const before = copyOf(first.snapshot);

    paint(resources.get('a')!.texture, { x: 0, y: 0, w: 2, h: 2 }, -5);
    checkpoint.noteRegion('a', 'layer', { x: 0, y: 0, w: 2, h: 2 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);
    onFenceWait.hook = () => {
      onFenceWait.hook = null;
      setContextLost(true);
    };

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, MAX_BYTES, undefined, () => { dropped += 1; }),
    ).rejects.toThrow(/invalidated while awaiting GPU fence/);

    expect(copyOf(first.snapshot)).toEqual(before);
    expect(dropped).toBe(0);
  });

  it('Finding 2b (NO-DELETE): already-aborted signal fires onRewritePrevious without modifying any pixel', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl } = fakeGl(() => [...resources.values()].map((r) => r.texture));
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: 0,
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6) });
    const first = await checkpoint.capture(gl, targets, revisionOf, MAX_BYTES);
    const before = copyOf(first.snapshot);

    paint(resources.get('a')!.texture, { x: 0, y: 0, w: 2, h: 2 }, -3);
    checkpoint.noteRegion('a', 'layer', { x: 0, y: 0, w: 2, h: 2 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);
    const controller = new AbortController();
    controller.abort();

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, MAX_BYTES, controller.signal, () => { dropped += 1; }),
    ).rejects.toThrow(/aborted/);

    expect(copyOf(first.snapshot)).toEqual(before);
    expect(dropped).toBe(0);
  });

  it('Finding 2c (NO-DELETE): out-of-bounds/empty region rect fires onRewritePrevious and clears untouched cache on later overLimit', async () => {
    const resources = new Map<string, { texture: FakeTexture }>();
    const revisions = new Map<string, number>();
    const { gl } = fakeGl(() => [...resources.values()].map((r) => r.texture));
    const checkpoint = new IncrementalResourceCheckpoint();
    const revisionOf = (id: string) => revisions.get(id) ?? 0;
    const targets = (): ResidentCheckpointTargets => ({
      byteLength: 0,
      resources: [...resources].map(([id, r]) => ({ id, texture: r.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });

    resources.set('a', { texture: fakeTexture(8, 6) });
    resources.set('b', { texture: fakeTexture(8, 6) });
    const first = await checkpoint.capture(gl, targets, revisionOf, 2 * LAYER_BYTES);
    const before = copyOf(first.snapshot);

    checkpoint.noteRegion('a', 'layer', { x: 100, y: 100, w: 2, h: 2 }, revisionOf('a'));
    revisions.set('a', revisionOf('a') + 1);
    resources.set('c', { texture: fakeTexture(8, 6) });

    let dropped = 0;
    await expect(
      checkpoint.capture(gl, targets, revisionOf, 2 * LAYER_BYTES, undefined, () => { dropped += 1; }),
    ).rejects.toThrow(/configured limit/);

    expect(copyOf(first.snapshot)).toEqual(before);
    expect(dropped).toBe(0);
  });
});
