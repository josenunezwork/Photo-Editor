import { describe, expect, it, vi } from 'vitest';

import {
  ResourceManager,
  assertValidResourceManagerSnapshot,
  type ResourceManagerSnapshot,
} from './ResourceManager';
import type { GLTextureFormats } from './gl/context';

interface FakeGlHarness {
  gl: WebGL2RenderingContext;
  createTexture: ReturnType<typeof vi.fn>;
  readPixels: ReturnType<typeof vi.fn>;
}

function fakeGlHarness(): FakeGlHarness {
  const constants = {
    ACTIVE_TEXTURE: 0x84e0,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    FLOAT: 0x1406,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    HALF_FLOAT: 0x140b,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNSIGNED_BYTE: 0x1401,
    VIEWPORT: 0x0ba2,
  };
  let activeTexture = constants.TEXTURE0;
  let boundFramebuffer: WebGLFramebuffer | null = null;
  let viewport: [number, number, number, number] = [0, 0, 800, 600];
  let nextTextureId = 1;
  let nextFramebufferId = 1;
  const boundTextures = new Map<number, WebGLTexture | null>();
  const texturePixels = new Map<WebGLTexture, Float32Array | Uint8Array>();
  const framebufferTextures = new Map<WebGLFramebuffer, WebGLTexture>();
  const createTexture = vi.fn(() => ({ id: nextTextureId++ }) as unknown as WebGLTexture);
  const readPixels = vi.fn((
    _x: number,
    _y: number,
    _width: number,
    _height: number,
    _format: number,
    _type: number,
    destination: Float32Array | Uint8Array,
  ) => {
    if (!boundFramebuffer) throw new Error('No framebuffer bound.');
    const attached = framebufferTextures.get(boundFramebuffer);
    if (!attached) throw new Error('No texture attached.');
    const pixels = texturePixels.get(attached);
    if (!pixels) throw new Error('No pixels allocated.');
    destination.set(pixels);
  });
  const gl = {
    ...constants,
    activeTexture: vi.fn((unit: number) => {
      activeTexture = unit;
    }),
    bindFramebuffer: vi.fn((_target: number, framebuffer: WebGLFramebuffer | null) => {
      boundFramebuffer = framebuffer;
    }),
    bindTexture: vi.fn((_target: number, texture: WebGLTexture | null) => {
      boundTextures.set(activeTexture, texture);
    }),
    checkFramebufferStatus: vi.fn(() => constants.FRAMEBUFFER_COMPLETE),
    createFramebuffer: vi.fn(() => ({ id: nextFramebufferId++ }) as unknown as WebGLFramebuffer),
    createTexture,
    deleteFramebuffer: vi.fn((framebuffer: WebGLFramebuffer) => {
      framebufferTextures.delete(framebuffer);
    }),
    deleteTexture: vi.fn((texture: WebGLTexture) => {
      texturePixels.delete(texture);
    }),
    framebufferTexture2D: vi.fn((
      _target: number,
      _attachment: number,
      _textarget: number,
      texture: WebGLTexture,
    ) => {
      if (!boundFramebuffer) throw new Error('No framebuffer bound.');
      framebufferTextures.set(boundFramebuffer, texture);
    }),
    getError: vi.fn(() => constants.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === constants.ACTIVE_TEXTURE) return activeTexture;
      if (parameter === constants.FRAMEBUFFER_BINDING) return boundFramebuffer;
      if (parameter === constants.MAX_TEXTURE_SIZE) return 16_384;
      if (parameter === constants.TEXTURE_BINDING_2D) return boundTextures.get(activeTexture) ?? null;
      if (parameter === constants.VIEWPORT) return new Int32Array(viewport);
      return null;
    }),
    isContextLost: vi.fn(() => false),
    readPixels,
    texImage2D: vi.fn((
      _target: number,
      _level: number,
      internalFormat: number,
      width: number,
      height: number,
      _border: number,
      _format: number,
      _type: number,
      data: Float32Array | Uint8Array | null,
    ) => {
      const texture = boundTextures.get(activeTexture);
      if (!texture) throw new Error('No texture bound.');
      const valueLength = width * height * 4;

      if (internalFormat === constants.RGBA16F) {
        texturePixels.set(texture, data instanceof Float32Array ? data.slice() : new Float32Array(valueLength));
      } else {
        texturePixels.set(texture, data instanceof Uint8Array ? data.slice() : new Uint8Array(valueLength));
      }
    }),
    texParameteri: vi.fn(),
    viewport: vi.fn((x: number, y: number, width: number, height: number) => {
      viewport = [x, y, width, height];
    }),
  } as unknown as WebGL2RenderingContext;

  return { gl, createTexture, readPixels };
}

function floatFormats(gl: WebGL2RenderingContext): GLTextureFormats {
  return {
    internalFormat: gl.RGBA16F,
    format: gl.RGBA,
    type: gl.HALF_FLOAT,
  };
}

function snapshotArrays(snapshot: ResourceManagerSnapshot): number[][] {
  return [
    ...snapshot.resources.flatMap((resource) => [
      Array.from(resource.source.data),
      ...(resource.mask ? [Array.from(resource.mask.data)] : []),
    ]),
    ...(snapshot.selection ? [Array.from(snapshot.selection.data)] : []),
  ];
}

describe('ResourceManager raw recovery snapshots', () => {
  it('checked layer restores read back exact source and mask bytes before replacing the prior resource', () => {
    const sourceHarness = fakeGlHarness();
    const source = new ResourceManager(sourceHarness.gl, floatFormats(sourceHarness.gl));
    const desired = source.createLayerTexture('layer', 2, 1);
    desired.uploadPixels(new Float32Array([2, 3, 4, 5, 6, 7, 8, 9]), sourceHarness.gl.RGBA, sourceHarness.gl.FLOAT);
    source.uploadMaskData('layer', 2, 1, new Float32Array([0.25, 0.75]));
    const expected = source.captureLayerResourceSnapshot('layer', 1024);
    if (!expected) throw new Error('Expected source layer snapshot.');

    const targetHarness = fakeGlHarness();
    const target = new ResourceManager(targetHarness.gl, floatFormats(targetHarness.gl));
    const prior = target.createLayerTexture('layer', 2, 1);
    prior.uploadPixels(new Float32Array([9, 8, 7, 6, 5, 4, 3, 2]), targetHarness.gl.RGBA, targetHarness.gl.FLOAT);
    target.uploadMaskData('layer', 2, 1, new Float32Array([1, 0]));
    const priorSnapshot = target.captureLayerResourceSnapshot('layer', 1024);
    if (!priorSnapshot) throw new Error('Expected prior layer snapshot.');

    target.restoreLayerResourceSnapshotChecked(expected, 1024);
    expect(target.captureLayerResourceSnapshot('layer', 1024)).toEqual(expected);

    targetHarness.readPixels.mockImplementationOnce((
      _x: number,
      _y: number,
      _width: number,
      _height: number,
      _format: number,
      _type: number,
      destination: Float32Array | Uint8Array,
    ) => destination.fill(0));
    expect(() => target.restoreLayerResourceSnapshotChecked(expected, 1024)).toThrow(/did not exactly reproduce/);
    expect(target.captureLayerResourceSnapshot('layer', 1024)).toEqual(expected);

    // Prove the rollback has a meaningful baseline rather than a deleted entry.
    target.restoreLayerResourceSnapshotChecked(priorSnapshot, 1024);
    expect(target.captureLayerResourceSnapshot('layer', 1024)).toEqual(priorSnapshot);
  });

  it('round-trips the complete resource map, masks, backups, and selection exactly', () => {
    const sourceHarness = fakeGlHarness();
    const manager = new ResourceManager(sourceHarness.gl, floatFormats(sourceHarness.gl));
    const live = manager.createLayerTexture('live-layer', 2, 1);
    live.uploadPixels(new Float32Array([-0.5, 0, 1, 2, 0.25, 0.5, 0.75, 1]), sourceHarness.gl.RGBA, sourceHarness.gl.FLOAT);
    manager.uploadMaskData('live-layer', 2, 1, new Float32Array([0, 0.5]));
    const backup = manager.createLayerTexture('history-backup:1', 1, 1);
    backup.uploadPixels(new Float32Array([4, -1, 0.125, 1]), sourceHarness.gl.RGBA, sourceHarness.gl.FLOAT);
    manager.updateSelectionTexture(2, 1, new Float32Array([0.25, 1]));

    const snapshot = manager.captureSnapshot(1024);

    expect(snapshot.resources.map((resource) => resource.id)).toEqual(['live-layer', 'history-backup:1']);
    expect(snapshot.byteLength).toBe(64);
    expect(snapshot.selection?.role).toBe('selection-mask');
    expect(sourceHarness.readPixels).toHaveBeenCalledTimes(4);

    const restoredHarness = fakeGlHarness();
    const restored = new ResourceManager(restoredHarness.gl, floatFormats(restoredHarness.gl));
    restored.restoreSnapshot(snapshot, 1024);
    const roundTrip = restored.captureSnapshot(1024);

    expect(roundTrip.byteLength).toBe(snapshot.byteLength);
    expect(roundTrip.resources.map((resource) => resource.id)).toEqual(
      snapshot.resources.map((resource) => resource.id),
    );
    expect(snapshotArrays(roundTrip)).toEqual(snapshotArrays(snapshot));
  });

  it('fails the aggregate bound before performing any GPU readback', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);

    expect(() => manager.captureSnapshot(39)).toThrow(/configured limit/);
    expect(harness.readPixels).not.toHaveBeenCalled();
  });

  it('validates the declared total and duplicate resource ids', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 1, 1);
    const snapshot = manager.captureSnapshot(1024);

    expect(() => assertValidResourceManagerSnapshot({ ...snapshot, byteLength: 0 }, 1024)).toThrow(
      /byteLength/,
    );
    expect(() => assertValidResourceManagerSnapshot({
      ...snapshot,
      byteLength: snapshot.byteLength * 2,
      resources: [snapshot.resources[0]!, snapshot.resources[0]!],
    }, 1024)).toThrow(/duplicate/);
  });

  it('rejects a float checkpoint on an RGBA8 context before replacing resources', () => {
    const floatHarness = fakeGlHarness();
    const source = new ResourceManager(floatHarness.gl, floatFormats(floatHarness.gl));
    source.createLayerTexture('float-layer', 1, 1);
    const snapshot = source.captureSnapshot(1024);
    const byteHarness = fakeGlHarness();
    const target = new ResourceManager(byteHarness.gl, {
      internalFormat: byteHarness.gl.RGBA8,
      format: byteHarness.gl.RGBA,
      type: byteHarness.gl.UNSIGNED_BYTE,
    });

    expect(() => target.restoreSnapshot(snapshot, 1024)).toThrow(/lossy restore/);
    expect(byteHarness.createTexture).not.toHaveBeenCalled();
  });
});
