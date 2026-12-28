import { describe, expect, it } from 'vitest';

import { captureCheckpointTextureSnapshot, captureRawTextureSnapshot } from './gl/rawTextureSnapshot';
import type { Texture } from './gl/texture';
import { IncrementalResourceCheckpoint, type ResidentCheckpointTargets } from './incrementalResourceCheckpoint';

const RGBA16F = 0x881a;
const RGBA8 = 0x8058;
const RGBA = 0x1908;
const FLOAT = 0x1406;
const UNSIGNED_BYTE = 0x1401;
const MAX_BYTES = 64 * 1024 * 1024;

/** A texture whose pixels live in a typed array in WebGL row order (row 0 is the bottom row). */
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

function fakeTexture(width: number, height: number, mask = false): FakeTexture {
  const pixels = mask ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 1) pixels[index] = mask ? index % 251 : index / 7;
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

/** Paints `value` into a top-down rectangle, the space the compositor reports region edits in. */
function paint(texture: FakeTexture, rect: { x: number; y: number; w: number; h: number }, value: number): void {
  for (let row = rect.y; row < rect.y + rect.h; row += 1) {
    const glRow = texture.height - 1 - row;
    for (let column = rect.x; column < rect.x + rect.w; column += 1) {
      texture.pixels.fill(value, (glRow * texture.width + column) * 4, (glRow * texture.width + column) * 4 + 4);
    }
  }
}

/** A context without fence sync, so captures take the blocking path and need no PBO emulation. */
function fakeGl(textures: () => readonly FakeTexture[]): { gl: WebGL2RenderingContext; onRead: { hook: (() => void) | null } } {
  let attached: FakeTexture | null = null;
  const onRead = { hook: null as (() => void) | null };
  const gl = {
    COLOR_ATTACHMENT0: 0x8ce0, FLOAT, HALF_FLOAT: 0x140b, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, PACK_ALIGNMENT: 0x0d05, RGBA, RGBA16F, RGBA8, RED: 0x1903,
    R16F: 0x822d, R8: 0x8229, TEXTURE_2D: 0x0de1, UNSIGNED_BYTE, VIEWPORT: 0x0ba2,
    bindFramebuffer: () => undefined,
    checkFramebufferStatus: () => 0x8cd5,
    createFramebuffer: () => ({}) as WebGLFramebuffer,
    deleteFramebuffer: () => undefined,
    framebufferTexture2D: (_target: number, _attachment: number, _kind: number, handle: WebGLTexture) => {
      attached = textures().find((texture) => texture.handle === handle) ?? null;
    },
    getError: () => 0,
    getParameter: (key: number) => (key === 0x0ba2 ? new Int32Array([0, 0, 1, 1]) : key === 0x0d05 ? 4 : null),
    isContextLost: () => false,
    pixelStorei: () => undefined,
    viewport: () => undefined,
    readPixels: (x: number, y: number, width: number, height: number, _format: number, _type: number, out: Float32Array | Uint8Array) => {
      const source = attached!;
      for (let row = 0; row < height; row += 1) {
        const start = ((y + row) * source.width + x) * 4;
        out.set(source.pixels.subarray(start, start + width * 4), row * width * 4);
      }
      onRead.hook?.();
    },
  };
  return { gl: gl as unknown as WebGL2RenderingContext, onRead };
}

function harness() {
  const resources = new Map<string, { texture: FakeTexture; mask?: FakeTexture }>();
  const revisions = new Map<string, number>();
  const all = () => [...resources.values()].flatMap((resource) => (resource.mask ? [resource.texture, resource.mask] : [resource.texture]));
  const { gl, onRead } = fakeGl(all);
  const checkpoint = new IncrementalResourceCheckpoint();
  const targets = (): ResidentCheckpointTargets => ({
    byteLength: all().reduce((sum, texture) => sum + texture.pixels.byteLength, 0),
    resources: [...resources].map(([id, resource]) => ({
      id,
      texture: resource.texture as unknown as Texture,
      mask: resource.mask as unknown as Texture | undefined,
    })),
    selection: null,
  });
  const revisionOf = (id: string) => revisions.get(id) ?? 0;
  const capture = (maxBytes = MAX_BYTES) => checkpoint.capture(gl, targets, revisionOf, maxBytes);
  /** Region edit as the compositor reports it: note the region, then advance the revision. */
  const regionEdit = (id: string, kind: 'layer' | 'mask', rect: { x: number; y: number; w: number; h: number }, value: number) => {
    const resource = resources.get(id)!;
    paint(kind === 'mask' ? resource.mask! : resource.texture, rect, value);
    checkpoint.noteRegion(id, kind, rect, revisionOf(id));
    revisions.set(id, revisionOf(id) + 1);
  };
  /** Whole-texture edit: the revision advances with no region. */
  const fullEdit = (id: string, value: number) => {
    const texture = resources.get(id)!.texture;
    paint(texture, { x: 0, y: 0, w: texture.width, h: texture.height }, value);
    revisions.set(id, revisionOf(id) + 1);
  };
  /** Asserts the incremental snapshot equals a fresh full capture of every texture. */
  const expectEqualsFullCapture = (snapshot: Awaited<ReturnType<typeof capture>>['snapshot']) => {
    expect(snapshot.resources.map((resource) => resource.id)).toEqual([...resources.keys()]);
    for (const captured of snapshot.resources) {
      const resource = resources.get(captured.id)!;
      const full = captureCheckpointTextureSnapshot(gl, resource.texture as unknown as Texture, 'resource-color', MAX_BYTES);
      expect(captured.source).toEqual(full);
      if (resource.mask) {
        expect(captured.mask).toEqual(captureRawTextureSnapshot(gl, resource.mask as unknown as Texture, 'resource-mask', MAX_BYTES));
      } else {
        expect(captured.mask).toBeNull();
      }
    }
  };
  return { capture, checkpoint, expectEqualsFullCapture, gl, fullEdit, onRead, regionEdit, resources, revisions, revisionOf };
}

/** RGBA16F colour is checkpointed as native half bits: 8 B/px. */
const LAYER_BYTES = 8 * 6 * 4 * 2;

describe('incremental context checkpoint', () => {
  it('reads everything once, then nothing while nothing changes', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6), mask: fakeTexture(8, 6, true) });

    const first = await h.capture();
    expect(first.stats).toEqual({ bytesRead: LAYER_BYTES * 2 + 8 * 6 * 4, texturesKept: 0, texturesPatched: 0, texturesRead: 3 });
    h.expectEqualsFullCapture(first.snapshot);

    const second = await h.capture();
    expect(second.stats).toEqual({ bytesRead: 0, texturesKept: 3, texturesPatched: 0, texturesRead: 0 });
    h.expectEqualsFullCapture(second.snapshot);
  });

  it('re-reads only the edited rectangle, at the right rows, and leaves other layers alone', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    await h.capture();

    // Two dabs near the top edge: a row flip in the wrong direction would refresh the bottom rows instead.
    h.regionEdit('a', 'layer', { x: 1, y: 0, w: 2, h: 1 }, -3);
    h.regionEdit('a', 'layer', { x: 4, y: 1, w: 1, h: 1 }, -5);
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: 4 * 2 * 4 * 2, texturesKept: 1, texturesPatched: 1, texturesRead: 0 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('keeps the colour texture when only the mask was painted', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6), mask: fakeTexture(8, 6, true) });
    await h.capture();

    h.regionEdit('a', 'mask', { x: 2, y: 4, w: 3, h: 2 }, 9);
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: 3 * 2 * 4, texturesKept: 1, texturesPatched: 1, texturesRead: 0 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('reads the whole layer after an edit that reported no region', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    await h.capture();

    h.fullEdit('a', 2);
    const next = await h.capture();
    expect(next.stats.texturesRead).toBe(1);
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('reads the whole layer when a regionless edit sits between region edits', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    await h.capture();

    h.regionEdit('a', 'layer', { x: 0, y: 0, w: 1, h: 1 }, -1);
    h.fullEdit('a', 4);
    h.regionEdit('a', 'layer', { x: 7, y: 5, w: 1, h: 1 }, -2);
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: LAYER_BYTES, texturesKept: 0, texturesPatched: 0, texturesRead: 1 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('reads the whole layer when a regionless edit follows the region edits', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    await h.capture();

    h.regionEdit('a', 'layer', { x: 0, y: 0, w: 1, h: 1 }, -1);
    h.fullEdit('a', 4);
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: LAYER_BYTES, texturesKept: 0, texturesPatched: 0, texturesRead: 1 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('reads the whole layer when its texture was replaced or re-uploaded under an unchanged revision', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    await h.capture();

    const replacement = fakeTexture(8, 6);
    replacement.pixels.fill(11);
    h.resources.set('a', { texture: replacement });
    let next = await h.capture();
    expect(next.stats.texturesRead).toBe(1);
    h.expectEqualsFullCapture(next.snapshot);

    replacement.pixels.fill(12);
    replacement.storageMutationGeneration += 1;
    next = await h.capture();
    expect(next.stats.texturesRead).toBe(1);
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('does not mistake a restarted revision counter for the tail of an earlier region run', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.revisions.set('a', 5);
    h.regionEdit('a', 'layer', { x: 0, y: 0, w: 1, h: 1 }, -1);
    h.regionEdit('a', 'layer', { x: 1, y: 0, w: 1, h: 1 }, -1);

    // The layer is disposed and its id reused: the counter restarts and climbs past the old run.
    h.checkpoint.forget('a');
    h.revisions.set('a', 6);
    await h.capture();
    h.fullEdit('a', 3);
    h.regionEdit('a', 'layer', { x: 2, y: 2, w: 1, h: 1 }, -4);
    const next = await h.capture();
    expect(next.stats.texturesRead).toBe(1);
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('commits nothing when a layer changes while reads are pending, then recovers', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    await h.capture();

    h.regionEdit('a', 'layer', { x: 0, y: 0, w: 2, h: 2 }, -1);
    h.onRead.hook = () => {
      h.onRead.hook = null;
      h.fullEdit('b', 8);
    };
    await expect(h.capture()).rejects.toThrow('changed during async checkpoint capture');

    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: 2 * 2 * 4 * 2 + LAYER_BYTES, texturesKept: 0, texturesPatched: 1, texturesRead: 1 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('drops layers that left the resource map and reads new ones whole', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    await h.capture();

    h.resources.delete('a');
    h.resources.set('c', { texture: fakeTexture(4, 4) });
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: 4 * 4 * 4 * 2, texturesKept: 1, texturesPatched: 0, texturesRead: 1 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('holds 8-bit-exact colour at 4 B/px, upgrades it on a non-exact region edit, and counts the actual bytes', async () => {
    const h = harness();
    const exact = fakeTexture(8, 6);
    for (let index = 0; index < exact.pixels.length; index += 1) exact.pixels[index] = (index % 256) / 255;
    h.resources.set('photo', { texture: exact });
    h.resources.set('filtered', { texture: fakeTexture(8, 6) });

    const first = await h.capture();
    expect(first.snapshot.resources.map((resource) => resource.source.storage)).toEqual(['rgba16f-u8', 'rgba16f-half']);
    expect(first.snapshot.byteLength).toBe(LAYER_BYTES / 2 + LAYER_BYTES);
    h.expectEqualsFullCapture(first.snapshot);

    h.regionEdit('photo', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 64 / 255);
    const stillExact = await h.capture();
    expect(stillExact.stats.texturesPatched).toBe(1);
    expect(stillExact.snapshot.resources[0]!.source.storage).toBe('rgba16f-u8');
    h.expectEqualsFullCapture(stillExact.snapshot);

    h.regionEdit('photo', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 0.3);
    const upgraded = await h.capture();
    expect(upgraded.stats.texturesPatched).toBe(1);
    expect(upgraded.snapshot.resources[0]!.source.storage).toBe('rgba16f-half');
    expect(upgraded.snapshot.byteLength).toBe(2 * LAYER_BYTES);
    h.expectEqualsFullCapture(upgraded.snapshot);
  });

  it('refuses whole, keeping no pixels, when the actual total passes the limit after readback', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    // The targets' floor (half of LAYER_BYTES each) fits; the non-exact layers' half bits do not.
    await expect(h.capture(2 * LAYER_BYTES - 1)).rejects.toThrow(/configured limit/);
    const next = await h.capture();
    expect(next.stats.texturesRead).toBe(2);
    expect(next.snapshot.byteLength).toBe(2 * LAYER_BYTES);
  });

  it('goes back to 8-bit when a region edit makes a half snapshot exact again (paint then undo)', async () => {
    const h = harness();
    const exact = fakeTexture(8, 6);
    for (let index = 0; index < exact.pixels.length; index += 1) exact.pixels[index] = (index % 256) / 255;
    h.resources.set('photo', { texture: exact });
    await h.capture();
    h.regionEdit('photo', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 0.3);
    expect((await h.capture()).snapshot.resources[0]!.source.storage).toBe('rgba16f-half');
    h.regionEdit('photo', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 64 / 255);
    const undone = await h.capture();
    expect(undone.stats.texturesPatched).toBe(1);
    expect(undone.snapshot.resources[0]!.source.storage).toBe('rgba16f-u8');
    h.expectEqualsFullCapture(undone.snapshot);
  });

  it('does not refuse after paint-then-undo a document whose full capture fits the limit', async () => {
    const h = harness();
    for (const id of ['a', 'b', 'c']) {
      const exact = fakeTexture(8, 6);
      for (let index = 0; index < exact.pixels.length; index += 1) exact.pixels[index] = (index % 256) / 255;
      h.resources.set(id, { texture: exact });
    }
    const limit = 2 * LAYER_BYTES; // two 8-bit layers + one half layer
    await h.capture(limit);
    h.regionEdit('a', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 0.3);
    await h.capture(limit);
    h.regionEdit('a', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 64 / 255); // undo: a is exact again
    h.regionEdit('b', 'layer', { x: 1, y: 1, w: 2, h: 2 }, 0.3);
    const full = [...h.resources.values()].reduce(
      (sum, resource) => sum + captureCheckpointTextureSnapshot(h.gl, resource.texture as unknown as Texture, 'resource-color', MAX_BYTES).data.byteLength,
      0,
    );
    expect(full).toBeLessThanOrEqual(limit);
    const next = await h.capture(limit);
    expect(next.snapshot.byteLength).toBe(full);
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('refuses an unchanged document it already refused after readback without reading it again', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    let reads = 0;
    h.onRead.hook = () => { reads += 1; };
    await expect(h.capture(2 * LAYER_BYTES - 1)).rejects.toThrow(/configured limit/);
    const afterFirst = reads;
    expect(afterFirst).toBeGreaterThan(0);
    await expect(h.capture(2 * LAYER_BYTES - 1)).rejects.toThrow(/configured limit/);
    expect(reads).toBe(afterFirst);
    // A change to one layer forgets only what was known about that layer: still over, still no readback.
    h.fullEdit('a', 0.3);
    await expect(h.capture(LAYER_BYTES - 1)).rejects.toThrow(/configured limit/);
    expect(reads).toBe(afterFirst);
    // A limit the known sizes fit reads again.
    const next = await h.capture();
    expect(next.snapshot.byteLength).toBe(2 * LAYER_BYTES);
  });
});

describe('the previous checkpoint survives a capture that cannot start', () => {
  const copyOf = (snapshot: Awaited<ReturnType<IncrementalResourceCheckpoint['capture']>>['snapshot']) =>
    snapshot.resources.map((resource) => [resource.id, resource.source.storage, Array.from(resource.source.data)] as const);

  it('keeps its cache through a refusal raised before any readback and reuses it once the document fits again', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    let refuse = false;
    const targets = () => {
      if (refuse) throw new Error('GPU resource snapshot requires at least 1 bytes; the configured limit is 0 bytes.');
      return {
        byteLength: 0,
        resources: [...h.resources].map(([id, resource]) => ({ id, texture: resource.texture as unknown as Texture, mask: undefined })),
        selection: null,
      };
    };
    let mutations = 0;
    const capture = () => h.checkpoint.capture(h.gl, targets, h.revisionOf, MAX_BYTES, undefined, () => { mutations += 1; });
    const first = await capture();
    const before = copyOf(first.snapshot);

    // A whole-layer filter's transient textures push the resident total over the limit.
    refuse = true;
    await expect(capture()).rejects.toThrow(/configured limit/);
    expect(mutations).toBe(0);
    expect(copyOf(first.snapshot)).toEqual(before);

    // Back under the limit, a brush dab: the kept cache is patched rather than read whole.
    refuse = false;
    h.regionEdit('a', 'layer', { x: 1, y: 1, w: 2, h: 2 }, -2);
    const next = await capture();
    expect(next.stats).toEqual({ bytesRead: 2 * 2 * 4 * 2, texturesKept: 0, texturesPatched: 1, texturesRead: 0 });
    expect(mutations).toBe(1);
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('keeps its cache through a refusal from sizes already known to be over the limit', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    await h.capture();
    h.resources.set('c', { texture: fakeTexture(8, 6) });
    const keeping = (maxBytes: number) => h.checkpoint.capture(h.gl, () => ({
      byteLength: 0,
      resources: [...h.resources].map(([id, resource]) => ({ id, texture: resource.texture as unknown as Texture, mask: undefined })),
      selection: null,
    }), h.revisionOf, maxBytes, undefined, () => undefined);
    // The third layer's readback learns its size; the total is then over and every later try is refused before readback.
    await expect(keeping(2 * LAYER_BYTES)).rejects.toThrow(/configured limit/);
    await expect(keeping(2 * LAYER_BYTES)).rejects.toThrow(/configured limit/);
    h.resources.delete('c');
    const next = await keeping(MAX_BYTES);
    expect(next.stats).toEqual({ bytesRead: 0, texturesKept: 2, texturesPatched: 0, texturesRead: 0 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('drops its cache on a refusal when the caller did not opt in, as before', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    await h.capture();
    h.resources.set('c', { texture: fakeTexture(8, 6) });
    await expect(h.capture(2 * LAYER_BYTES)).rejects.toThrow(/configured limit/);
    h.resources.delete('c');
    const next = await h.capture();
    expect(next.stats).toEqual({ bytesRead: 2 * LAYER_BYTES, texturesKept: 0, texturesPatched: 0, texturesRead: 2 });
    h.expectEqualsFullCapture(next.snapshot);
  });

  it('says it is about to rewrite the previous checkpoint before any of its pixels change, and only then', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    const first = await h.checkpoint.capture(h.gl, () => ({
      byteLength: 0,
      resources: [...h.resources].map(([id, resource]) => ({ id, texture: resource.texture as unknown as Texture, mask: undefined })),
      selection: null,
    }), h.revisionOf, MAX_BYTES);
    const before = copyOf(first.snapshot);
    const seenAtSignal: unknown[] = [];
    const targets = () => ({
      byteLength: 0,
      resources: [...h.resources].map(([id, resource]) => ({ id, texture: resource.texture as unknown as Texture, mask: undefined })),
      selection: null,
    });
    let previous = first;
    const capture = () => h.checkpoint.capture(h.gl, targets, h.revisionOf, MAX_BYTES, undefined,
      () => { seenAtSignal.push(copyOf(previous.snapshot)); });

    // Nothing changed: every texture is kept, nothing is rewritten.
    await capture();
    expect(seenAtSignal).toHaveLength(0);
    // A regionless edit reads that layer into a new array: the previous one is untouched.
    h.fullEdit('b', 3);
    const afterFull = await capture();
    expect(seenAtSignal).toHaveLength(0);
    expect(copyOf(first.snapshot)).toEqual(before);
    previous = afterFull;
    const beforePatch = copyOf(afterFull.snapshot);

    // Region edits on both layers: one signal, raised while the previous pixels are still intact.
    h.regionEdit('a', 'layer', { x: 0, y: 0, w: 2, h: 2 }, -1);
    h.regionEdit('b', 'layer', { x: 3, y: 3, w: 2, h: 2 }, -1);
    const patched = await capture();
    expect(patched.stats.texturesPatched).toBe(2);
    expect(seenAtSignal).toEqual([beforePatch]);
    expect(copyOf(afterFull.snapshot)).not.toEqual(beforePatch);
    h.expectEqualsFullCapture(patched.snapshot);
  });

  it('does not signal, and leaves the previous pixels alone, when an edit interrupts the capture before a patch', async () => {
    const h = harness();
    h.resources.set('a', { texture: fakeTexture(8, 6) });
    h.resources.set('b', { texture: fakeTexture(8, 6) });
    const first = await h.capture();
    const before = copyOf(first.snapshot);

    // 'a' is re-read whole; a brush stroke on 'b' lands during that read, before 'b' would be patched.
    h.fullEdit('a', 5);
    h.regionEdit('b', 'layer', { x: 0, y: 0, w: 1, h: 1 }, -1);
    h.onRead.hook = () => {
      h.onRead.hook = null;
      h.regionEdit('b', 'layer', { x: 2, y: 2, w: 1, h: 1 }, -7);
    };
    let mutations = 0;
    await expect(h.checkpoint.capture(h.gl, () => ({
      byteLength: 0,
      resources: [...h.resources].map(([id, resource]) => ({ id, texture: resource.texture as unknown as Texture, mask: undefined })),
      selection: null,
    }), h.revisionOf, MAX_BYTES, undefined, () => { mutations += 1; })).rejects.toThrow('changed during async checkpoint capture');
    expect(mutations).toBe(0);
    expect(copyOf(first.snapshot)).toEqual(before);
  });
});

describe('incrementalResourceCheckpoint.staging', () => {
  /**
   * Review round 1 of the context-loss checkpoint: a capture that is refused,
   * interrupted or invalidated must neither rewrite the previous checkpoint's
   * pixels nor tell its caller to drop it. Uses a fake context with the
   * PBO + fence path, which the main suite's blocking fake does not exercise.
   */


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
      ).rejects.toThrow(/invalidated while awaiting GPU fence|context is lost/);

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
});
