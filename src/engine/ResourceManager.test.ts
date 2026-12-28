import { describe, expect, it, vi } from 'vitest';

import {
  ResourceManager,
  float32ToHalf,
  assertValidResourceManagerSnapshot,
  type ResourceManagerSnapshot,
} from './ResourceManager';
import { Compositor } from './Compositor';
import { IncrementalResourceCheckpoint } from './incrementalResourceCheckpoint';
import type { GLTextureFormats } from './gl/context';
import { Framebuffer } from './gl/framebuffer';
import { Texture } from './gl/texture';
import { TextureRefusedError } from './gl/textureRefusedError';
import { checkedRawTextureSnapshotByteLength, HALF_BITS_OF_BYTE, MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from './gl/rawTextureSnapshot';
import { CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES } from '@/ui/canvas/snapshot/snapshotEncode';
import { planRegionTileHistoryFromRects } from '@/ui/canvas/pixelOps/regionTileHistory';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { transformAgentDocumentGeometryResourceBundle, type AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';

interface FakeGlHarness {
  gl: WebGL2RenderingContext;
  createTexture: ReturnType<typeof vi.fn>;
  readPixels: ReturnType<typeof vi.fn>;
  readbackBuffers: Array<Float32Array | Uint16Array | Uint8Array>;
}

function fakeHalfBitsToFloat(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

function fakeGlHarness(): FakeGlHarness {
  const constants = {
    ACTIVE_TEXTURE: 0x84e0,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    FLOAT: 0x1406,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    PACK_ALIGNMENT: 0x0d05, PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_ROWS: 0x0d03, PACK_SKIP_PIXELS: 0x0d04, PIXEL_PACK_BUFFER: 0x88eb, PIXEL_PACK_BUFFER_BINDING: 0x88ed,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    HALF_FLOAT: 0x140b,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    RED: 0x1903,
    R16F: 0x822d,
    R8: 0x8229,
    UNPACK_ALIGNMENT: 0x0cf5,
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
  const texturePixels = new Map<WebGLTexture, Float32Array | Uint16Array | Uint8Array>();
  const textureWidths = new Map<WebGLTexture, number>();
  const textureChannels = new Map<WebGLTexture, number>();
  const framebufferTextures = new Map<WebGLFramebuffer, WebGLTexture>();
  const createTexture = vi.fn(() => ({ id: nextTextureId++ }) as unknown as WebGLTexture);
  const readbackBuffers: Array<Float32Array | Uint16Array | Uint8Array> = [];
  const readPixels = vi.fn((
    x: number,
    y: number,
    width: number,
    height: number,
    _format: number,
    _type: number,
    destination: Float32Array | Uint16Array | Uint8Array,
  ) => {
    readbackBuffers.push(destination);
    if (!boundFramebuffer) throw new Error('No framebuffer bound.');
    const attached = framebufferTextures.get(boundFramebuffer);
    if (!attached) throw new Error('No texture attached.');
    const pixels = texturePixels.get(attached);
    if (!pixels) throw new Error('No pixels allocated.');
    const textureWidth = textureWidths.get(attached)!;
    const count = textureChannels.get(attached)!;
    for (let row = 0; row < height; row++) destination.set(pixels.subarray(((y + row) * textureWidth + x) * count, ((y + row) * textureWidth + x + width) * count), row * width * count);
  });
  const gl = {
    ...constants,
    activeTexture: vi.fn((unit: number) => {
      activeTexture = unit;
    }),
    bindFramebuffer: vi.fn((_target: number, framebuffer: WebGLFramebuffer | null) => {
      boundFramebuffer = framebuffer;
    }),
    bindBuffer: vi.fn(),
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
      if (parameter === constants.FRAMEBUFFER_BINDING || parameter === constants.READ_FRAMEBUFFER_BINDING) return boundFramebuffer;
      if (parameter === constants.PACK_ALIGNMENT) return 4;
      if ([constants.PACK_ROW_LENGTH, constants.PACK_SKIP_ROWS, constants.PACK_SKIP_PIXELS].includes(parameter)) return 0;
      if (parameter === constants.MAX_TEXTURE_SIZE) return 16_384;
      if (parameter === constants.TEXTURE_BINDING_2D) return boundTextures.get(activeTexture) ?? null;
      if (parameter === constants.UNPACK_ALIGNMENT) return 4;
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
      data: Float32Array | Uint16Array | Uint8Array | null,
    ) => {
      const texture = boundTextures.get(activeTexture);
      if (!texture) throw new Error('No texture bound.');
      const channels = internalFormat === constants.R16F || internalFormat === constants.R8 ? 1 : 4;
      textureWidths.set(texture, width); textureChannels.set(texture, channels);
      const valueLength = width * height * channels;

      if (internalFormat === constants.RGBA16F) {
        // RGBA16F accepts FLOAT values or native HALF_FLOAT bits (a checkpoint restore uploads the latter).
        texturePixels.set(texture, data instanceof Float32Array ? data.slice()
          : data instanceof Uint16Array ? Float32Array.from(data, fakeHalfBitsToFloat) : new Float32Array(valueLength));
      } else if (internalFormat === constants.R16F) {
        texturePixels.set(texture, data instanceof Uint16Array ? data.slice() : new Uint16Array(valueLength));
      } else {
        texturePixels.set(texture, data instanceof Uint8Array ? data.slice() : new Uint8Array(valueLength));
      }
    }),
    texSubImage2D: vi.fn((_target: number, _level: number, x: number, y: number, width: number, height: number, _format: number, _type: number, data: Float32Array | Uint16Array | Uint8Array) => {
      const texture = boundTextures.get(activeTexture)!;
      const pixels = texturePixels.get(texture)!;
      const stride = textureWidths.get(texture)!;
      const channels = textureChannels.get(texture)!;
      for (let row = 0; row < height; row++) pixels.set(data.subarray(row * width * channels, (row + 1) * width * channels), ((y + row) * stride + x) * channels);
    }),
    texParameteri: vi.fn(),
    pixelStorei: vi.fn(),
    viewport: vi.fn((x: number, y: number, width: number, height: number) => {
      viewport = [x, y, width, height];
    }),
  } as unknown as WebGL2RenderingContext;

  return { gl, createTexture, readPixels, readbackBuffers };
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
  it('keeps a live source available until a same-sized staging source is admitted', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const live = manager.createLayerTexture('live', 2, 1);
    const wrongSizeStage = manager.createLayerTexture('wrong-size-stage', 1, 1);

    expect(manager.replaceLayerSourceFromStage('live', 'wrong-size-stage')).toBe(false);
    expect(manager.getTexture('live')).toBe(live);
    expect(manager.getTexture('wrong-size-stage')).toBe(wrongSizeStage);

    const stage = manager.createLayerTexture('stage', 2, 1);
    expect(manager.replaceLayerSourceFromStage('live', 'stage')).toBe(true);
    expect(manager.getTexture('live')).toBe(stage);
    expect(manager.getTexture('stage')).toBeNull();
  });

  it('rounds Float32 coverage to IEEE-754 binary16 nearest-even boundaries', () => {
    const input = new Float32Array([
      0,
      -0,
      1,
      0.499900013,
      1e-14,
      1 + 2 ** -11,
      1 + 3 * 2 ** -11,
      65504,
      65520,
      2 ** -24,
      2 ** -25,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
    ]);
    expect(Array.from(float32ToHalf(input))).toEqual([
      0x0000,
      0x8000,
      0x3c00,
      0x3800,
      0x0000,
      0x3c00,
      0x3c02,
      0x7bff,
      0x7c00,
      0x0001,
      0x0000,
      0x7c00,
      0xfc00,
      0x7e00,
    ]);
  });

  it('keeps mask backups in RGBA8 so small strokes retain replayable tile history', () => {
    const { gl } = fakeGlHarness();
    const manager = new ResourceManager(gl, floatFormats(gl));
    manager.createLayerTexture('photo', 8, 8);
    manager.uploadMaskData('photo', 8, 8, new Float32Array(64).fill(0.25));
    const rects = [{ x: 0, y: 0, width: 2, height: 2 }];
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl,
      resources: manager,
      copyTexture: (source: Texture, destination: Texture) => {
        const [tile] = manager.captureDrawableTiles('photo', 'mask', 'photo', [{ x: 0, y: 0, width: 8, height: 8 }]);
        expect(destination.internalFormat).toBe(source.internalFormat);
        destination.uploadPixels(tile!.data, gl.RGBA, gl.UNSIGNED_BYTE);
      },
      bumpLayerSourceRevision: vi.fn(),
    }) as unknown as Compositor;
    compositor.copyMaskTexture('photo', 'before');
    manager.uploadMaskData('photo', 8, 8, new Float32Array(64).fill(0.75));
    const plan = planRegionTileHistoryFromRects({
      captureTiles: (id, captureRects) => manager.captureDrawableTiles('photo', 'mask', id, captureRects),
    }, 'before', 'photo', rects, 8, 8);
    expect(plan.status).toBe('tiles');
    if (plan.status !== 'tiles') throw new Error('Mask history did not retain tiles.');
    expect(plan.diff.before[0]!.storage).toBe('rgba8');
    manager.restoreDrawableTilesChecked('photo', 'mask', plan.diff.before, plan.diff.after);
    expect(manager.captureDrawableTiles('photo', 'mask', 'photo', rects)).toEqual(plan.diff.before);
    manager.restoreDrawableTilesChecked('photo', 'mask', plan.diff.after, plan.diff.before);
    expect(manager.captureDrawableTiles('photo', 'mask', 'photo', rects)).toEqual(plan.diff.after);
  });

  it('uses and restores one-byte unpack alignment for odd-width R16F selection uploads', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.updateSelectionTexture(3, 2, new Float32Array([0, 0.25, 0.5, 0.75, 0.875, 1]));
    expect((harness.gl.pixelStorei as ReturnType<typeof vi.fn>).mock.calls).toContainEqual([harness.gl.UNPACK_ALIGNMENT, 1]);
    expect((harness.gl.pixelStorei as ReturnType<typeof vi.fn>).mock.calls).toContainEqual([harness.gl.UNPACK_ALIGNMENT, 4]);
  });

  it('advances the exact mask generation on a same-texture upload', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 2, 1);
    manager.uploadMaskData('layer', 2, 1, new Float32Array([0, 1]));
    const mask = manager.getMask('layer');
    const maskGeneration = manager.getMaskGeneration('layer');
    manager.uploadMaskData('layer', 2, 1, new Float32Array([1, 0]));
    expect(manager.getMask('layer')).toBe(mask);
    expect(manager.getMaskGeneration('layer')).toBeGreaterThan(maskGeneration);

  });

  it('hydrates upper-left mask pixels while preserving the native-row upload contract', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const coverage = Float32Array.from([0, 64 / 255, 1, 192 / 255, 32 / 255, 128 / 255]);
    const original = coverage.slice();
    manager.createLayerTexture('persisted', 3, 2);
    manager.createLayerTexture('native', 3, 2);

    manager.uploadMaskDataTopDown('persisted', 3, 2, coverage);
    manager.uploadMaskData('native', 3, 2, coverage);

    const persisted = manager.captureLayerResourceSnapshot('persisted', 4096);
    const native = manager.captureLayerResourceSnapshot('native', 4096);
    expect(Array.from(persisted!.mask!.data).filter((_, index) => index % 4 === 0))
      .toEqual([192, 32, 128, 0, 64, 255]);
    expect(Array.from(native!.mask!.data).filter((_, index) => index % 4 === 0))
      .toEqual([0, 64, 255, 192, 32, 128]);
    expect(coverage).toEqual(original);

    const generation = manager.getMaskGeneration('persisted');
    manager.uploadMaskDataTopDown('persisted', 3, 2, new Float32Array(6));
    expect(manager.getMaskGeneration('persisted')).toBeGreaterThan(generation);
    manager.restoreLayerResourceSnapshot(persisted!, 4096);
    expect(manager.captureLayerResourceSnapshot('persisted', 4096)!.mask!.data).toEqual(persisted!.mask!.data);
  });

  it('refuses invalid canonical mask dimensions before changing resources or generation', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 3, 2);
    const existing = manager.uploadMaskDataTopDown('layer', 3, 2, new Float32Array(6));
    const generation = manager.getMaskGeneration('layer');
    const creates = harness.createTexture.mock.calls.length;

    for (const [width, height, length] of [[3, 2, 5], [2, 3, 6], [0, 2, 0], [3, 1.5, 6]]) {
      expect(() => manager.uploadMaskDataTopDown('layer', width!, height!, new Float32Array(length!))).toThrow();
      expect(manager.getMask('layer')).toBe(existing);
      expect(manager.getMaskGeneration('layer')).toBe(generation);
      expect(harness.createTexture).toHaveBeenCalledTimes(creates);
    }
    expect(() => manager.uploadMaskDataTopDown('missing', 3, 2, new Float32Array(6))).toThrow();
  });

  it('keeps the previous mask and generation when a replacement allocation fails', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 3, 2);
    const previous = manager.uploadMaskData('layer', 1, 1, new Float32Array([1]));
    const generation = manager.getMaskGeneration('layer');
    harness.createTexture.mockReturnValueOnce(null);

    expect(() => manager.uploadMaskDataTopDown('layer', 3, 2, new Float32Array(6))).toThrow('Unable to create WebGL texture');
    expect(manager.getMask('layer')).toBe(previous);
    expect(manager.getMaskGeneration('layer')).toBe(generation);
  });

  it('keeps the previous mask alive when an empty replacement cannot be allocated', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 3, 2);
    const previous = manager.createMaskTexture('layer', 3, 2);
    const generation = manager.getMaskGeneration('layer');
    harness.createTexture.mockReturnValueOnce(null);

    expect(() => manager.createMaskTexture('layer', 3, 2)).toThrow('Unable to create WebGL texture');
    // The layer must not be left pointing at a deleted mask handle.
    expect(harness.gl.deleteTexture).not.toHaveBeenCalled();
    expect(manager.getMask('layer')).toBe(previous);
    expect(manager.getMaskGeneration('layer')).toBe(generation);
  });

  it('keeps the previous selection alive when a resized replacement cannot be allocated', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.updateSelectionTexture(2, 1, new Float32Array([1, 0]));
    const previous = manager.getSelectionTexture();
    harness.createTexture.mockReturnValueOnce(null);

    expect(() => manager.updateSelectionTexture(3, 1, new Float32Array([1, 0, 1]))).toThrow('Unable to create WebGL texture');
    // The compositor keeps sampling this texture; it must not be a deleted handle.
    expect(harness.gl.deleteTexture).not.toHaveBeenCalled();
    expect(manager.getSelectionTexture()).toBe(previous);
    expect(manager.allocationStats().selectionBytes).toBe(4);
  });

  it('cleans up a failed staged mask upload before replacing the old resource', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 3, 2);
    const previous = manager.uploadMaskData('layer', 1, 1, new Float32Array([1]));
    const generation = manager.getMaskGeneration('layer');
    const upload = vi.spyOn(Texture.prototype, 'uploadPixels').mockImplementationOnce(() => {
      throw new Error('Injected upload failure');
    });

    try {
      expect(() => manager.uploadMaskDataTopDown('layer', 3, 2, new Float32Array(6))).toThrow('Injected upload failure');
      expect(manager.getMask('layer')).toBe(previous);
      expect(manager.getMaskGeneration('layer')).toBe(generation);
      expect(harness.gl.deleteTexture).toHaveBeenCalledTimes(1);
    } finally {
      upload.mockRestore();
    }
  });

  it('invalidates real layer and document witnesses after direct public texture uploads', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 1, height: 1, hasMask: true });
    const texture = manager.createLayerSourceTexture(layer);
    texture.uploadPixels(new Float32Array([0, 0, 0, 1]), harness.gl.RGBA, harness.gl.FLOAT);
    manager.uploadMaskData(layer.id, 1, 1, new Float32Array([1]));
    const document = createDocument({ id: 'document', name: 'Document', width: 1, height: 1, layers: [layer] });
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: harness.gl,
      resources: manager,
      sourceRevisions: new Map<string, number>(),
      layerResourceWitnesses: new WeakMap<object, object>(),
      documentResourceWitnesses: new WeakMap<object, object>(),
    }) as unknown as Compositor;

    const layerBeforeSource = compositor.captureLayerResourceWitness(layer.id, 1, 1);
    const documentBeforeSource = compositor.captureDocumentResourceWitness(document);
    expect(layerBeforeSource).not.toBeNull();
    expect(documentBeforeSource).not.toBeNull();
    manager.getTexture(layer.id)!.uploadPixels(new Float32Array([1, 0, 0, 1]), harness.gl.RGBA, harness.gl.FLOAT);
    expect(compositor.layerResourceWitnessMatches(layerBeforeSource!)).toBe(false);
    expect(compositor.documentResourceWitnessMatches(documentBeforeSource!)).toBe(false);

    const layerBeforeMask = compositor.captureLayerResourceWitness(layer.id, 1, 1);
    const documentBeforeMask = compositor.captureDocumentResourceWitness(document);
    expect(layerBeforeMask).not.toBeNull();
    expect(documentBeforeMask).not.toBeNull();
    manager.getMask(layer.id)!.uploadSubPixels(0, 0, 1, 1, new Uint8Array([0, 0, 0, 255]), harness.gl.RGBA, harness.gl.UNSIGNED_BYTE);
    expect(compositor.layerResourceWitnessMatches(layerBeforeMask!)).toBe(false);
    expect(compositor.documentResourceWitnessMatches(documentBeforeMask!)).toBe(false);
  });

  it('compares every odd-sized native tile with bounded reusable storage', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const width = 513, height = 129;
    const source = manager.createLayerTexture('odd', width, height);
    const values = Float32Array.from({ length: width * height * 4 }, (_, index) => (index % 97 - 48) / 8);
    source.uploadPixels(values, harness.gl.RGBA, harness.gl.FLOAT);
    const mask = manager.createMaskTexture('odd', width, height);
    const maskBytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 251);
    mask.uploadPixels(maskBytes, harness.gl.RGBA, harness.gl.UNSIGNED_BYTE);
    const expected = manager.captureLayerResourceSnapshot('odd', 8_000_000)!;
    const start = harness.readbackBuffers.length;
    expect(manager.layerResourceSnapshotMatchesChecked(expected, 8_000_000)).toBe(true);
    const reads = harness.readbackBuffers.slice(start);
    expect(reads).toHaveLength(18);
    expect(new Set(reads.slice(0, 9).map(data => data.buffer)).size).toBe(1);
    expect(new Set(reads.slice(9).map(data => data.buffer)).size).toBe(1);
    expect(Math.max(...reads.map(data => data.byteLength))).toBe(256 * 64 * 16);
    for (const index of [0, expected.source.data.length - 1]) {
      const changed = structuredClone(expected); changed.source.data[index] = changed.source.data[index]! + 1;
      expect(manager.layerResourceSnapshotMatchesChecked(changed, 8_000_000)).toBe(false);
    }
    const changedMask = structuredClone(expected); const last = changedMask.mask!.data.length - 1; changedMask.mask!.data[last] = (changedMask.mask!.data[last] ?? 0) ^ 1;
    expect(manager.layerResourceSnapshotMatchesChecked(changedMask, 8_000_000)).toBe(false);
  });

  it('rolls back the staged resource when the checked comparator is replaced', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const texture = manager.createLayerTexture('layer', 2, 2);
    texture.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    manager.layerResourceSnapshotMatchesChecked = () => { manager.layerResourceSnapshotMatchesChecked = () => true; return true; };
    expect(() => manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toThrow(/did not exactly reproduce/);
    expect(manager.getTexture('layer')).toBe(texture);
  });

  it('does not replace or destroy a foreign resource installed during verification', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const original = manager.createLayerTexture('layer', 2, 2);
    original.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    const foreign = manager.createLayerTexture('foreign', 2, 2);
    const internal = manager as unknown as { resources: Map<string, { texture: Texture }> };
    const foreignResource = internal.resources.get('foreign')!;
    const read = harness.readPixels.getMockImplementation()!;
    harness.readPixels.mockImplementationOnce((...args: Parameters<typeof read>) => { read(...args); internal.resources.set('layer', foreignResource); });
    expect(() => manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toThrow(/changed during native verification/);
    expect(manager.getTexture('layer')).toBe(foreign);
    expect(manager.getTexture('foreign')).toBe(foreign);
    expect(harness.gl.deleteTexture).not.toHaveBeenCalledWith(foreign.handle);
    expect(harness.gl.deleteTexture).toHaveBeenCalledWith(original.handle);
  });

  it('does not destroy a candidate adopted by another resource during verification', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const original = manager.createLayerTexture('layer', 2, 2);
    original.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    const foreign = manager.createLayerTexture('foreign', 2, 2);
    const internal = manager as unknown as { resources: Map<string, { texture: Texture }> };
    const foreignResource = internal.resources.get('foreign')!;
    const read = harness.readPixels.getMockImplementation()!;
    harness.readPixels.mockImplementationOnce((...args: Parameters<typeof read>) => {
      read(...args); internal.resources.set('adopted', internal.resources.get('layer')!); internal.resources.set('layer', foreignResource);
    });
    expect(() => manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toThrow(/changed during native verification/);
    const adopted = manager.getTexture('adopted')!;
    expect(adopted).not.toBe(original); expect(manager.getTexture('layer')).toBe(foreign);
    expect(harness.gl.deleteTexture).not.toHaveBeenCalledWith(adopted.handle);
  });

  it('preserves a prior texture adopted by another resource during successful verification', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const original = manager.createLayerTexture('layer', 2, 2);
    original.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    const internal = manager as unknown as { resources: Map<string, { texture: Texture }> };
    const originalResource = internal.resources.get('layer')!;
    const read = harness.readPixels.getMockImplementation()!;
    harness.readPixels.mockImplementationOnce((...args: Parameters<typeof read>) => { read(...args); internal.resources.set('adopted-original', originalResource); });
    expect(manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toBe('layer');
    expect(manager.getTexture('adopted-original')).toBe(original);
    expect(harness.gl.deleteTexture).not.toHaveBeenCalledWith(original.handle);
  });

  it('preserves a prior texture adopted while a foreign resource replaces the candidate', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const original = manager.createLayerTexture('layer', 2, 2);
    original.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    const foreign = manager.createLayerTexture('foreign', 2, 2);
    const internal = manager as unknown as { resources: Map<string, { texture: Texture }> };
    const originalResource = internal.resources.get('layer')!, foreignResource = internal.resources.get('foreign')!;
    const read = harness.readPixels.getMockImplementation()!;
    harness.readPixels.mockImplementationOnce((...args: Parameters<typeof read>) => { read(...args); internal.resources.set('adopted-original', originalResource); internal.resources.set('layer', foreignResource); });
    expect(() => manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toThrow(/changed during native verification/);
    expect(manager.getTexture('adopted-original')).toBe(original); expect(manager.getTexture('layer')).toBe(foreign);
    expect(harness.gl.deleteTexture).not.toHaveBeenCalledWith(original.handle);
  });

  it('keeps the original resource if native verification loses the context', () => {
    const harness = fakeGlHarness(); const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const texture = manager.createLayerTexture('layer', 2, 2);
    texture.uploadPixels(new Float32Array(16).fill(0.5), harness.gl.RGBA, harness.gl.FLOAT);
    const snapshot = manager.captureLayerResourceSnapshot('layer', 4096)!;
    const read = harness.readPixels.getMockImplementation()!;
    harness.readPixels.mockImplementationOnce((...args: Parameters<typeof read>) => {
      read(...args); vi.mocked(harness.gl.isContextLost).mockReturnValue(true);
    });
    expect(() => manager.restoreLayerResourceSnapshotChecked(snapshot, 4096)).toThrow(/context is lost/);
    expect(manager.getTexture('layer')).toBe(texture);
  });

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

  it('binds geometry preparation per manager and prepares later replacements synchronously', async () => {
    const firstHarness = fakeGlHarness();
    const secondHarness = fakeGlHarness();
    const first = new ResourceManager(firstHarness.gl, floatFormats(firstHarness.gl));
    const existingSecond = new ResourceManager(secondHarness.gl, floatFormats(secondHarness.gl));
    const firstAllocations = firstHarness.createTexture.mock.calls.length;
    const firstReadbacks = firstHarness.readPixels.mock.calls.length;

    expect(() => first.captureAgentDocumentGeometryResources([], 1)).toThrow(/not been prepared/);
    expect(() => first.restoreAgentDocumentGeometryResourcesChecked([], { entries: [], byteLength: 0 }, 1)).toThrow(/not been prepared/);
    expect(firstHarness.createTexture).toHaveBeenCalledTimes(firstAllocations);
    expect(firstHarness.readPixels).toHaveBeenCalledTimes(firstReadbacks);

    await first.prepareAgentDocumentGeometryResources();
    expect(first.captureAgentDocumentGeometryResources([], 1)).toEqual({ entries: [], byteLength: 0 });
    expect(() => existingSecond.captureAgentDocumentGeometryResources([], 1)).toThrow(/not been prepared/);

    const replacementHarness = fakeGlHarness();
    const replacement = new ResourceManager(replacementHarness.gl, floatFormats(replacementHarness.gl));
    expect(replacement.captureAgentDocumentGeometryResources([], 1)).toEqual({ entries: [], byteLength: 0 });
    await existingSecond.prepareAgentDocumentGeometryResources();
    expect(existingSecond.captureAgentDocumentGeometryResources([], 1)).toEqual({ entries: [], byteLength: 0 });
  });

  it('stages a geometry subset atomically, includes mask-only entries, and preserves unplanned identities', async () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    await manager.prepareAgentDocumentGeometryResources();
    const raster = manager.createLayerTexture('raster', 3, 2);
    raster.uploadPixels(Float32Array.from({ length: 24 }, (_, index) => index + 1), harness.gl.RGBA, harness.gl.FLOAT);
    manager.uploadMaskData('raster', 3, 2, new Float32Array([0, .2, .4, .6, .8, 1]));
    manager.createLayerTexture('group', 3, 2);
    manager.uploadMaskData('group', 3, 2, new Float32Array([1, .8, .6, .4, .2, 0]));
    const unplanned = manager.createLayerTexture('unplanned', 1, 1);
    const plan: readonly AgentDocumentGeometryResourcePlanEntry[] = [
      { layerId: 'raster', source: true, mask: true, width: 3, height: 2 },
      { layerId: 'group', source: false, mask: true, width: 3, height: 2 },
    ];
    const before = manager.captureAgentDocumentGeometryResources(plan, 4096);
    const after = transformAgentDocumentGeometryResourceBundle(plan, before, 'rotate-90-clockwise', 4096);
    const afterPlan = plan.map((entry) => ({ ...entry, width: 2, height: 3 }));
    const readbacksBeforeRestore = harness.readbackBuffers.length;
    manager.restoreAgentDocumentGeometryResourcesChecked(afterPlan, after, 4096);
    const verificationBuffers = harness.readbackBuffers.slice(readbacksBeforeRestore);
    expect(verificationBuffers).toHaveLength(3);
    expect(verificationBuffers.every((data) => data.every((value) => value === 0))).toBe(true);
    expect(manager.captureAgentDocumentGeometryResources(afterPlan, 4096)).toEqual(after);
    expect(manager.getTexture('group')).not.toBeNull();
    expect(manager.getTexture('unplanned')).toBe(unplanned);
  });

  it('leaves every live geometry component untouched when entry-N staged readback fails', async () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    await manager.prepareAgentDocumentGeometryResources();
    for (const id of ['first', 'second']) {
      const texture = manager.createLayerTexture(id, 2, 1);
      texture.uploadPixels(new Float32Array(id === 'first' ? [1, 2, 3, 4, 5, 6, 7, 8] : [9, 10, 11, 12, 13, 14, 15, 16]), harness.gl.RGBA, harness.gl.FLOAT);
      manager.uploadMaskData(id, 2, 1, new Float32Array([0, 1]));
    }
    const plan: readonly AgentDocumentGeometryResourcePlanEntry[] = [
      { layerId: 'first', source: true, mask: true, width: 2, height: 1 },
      { layerId: 'second', source: true, mask: true, width: 2, height: 1 },
    ];
    const before = manager.captureAgentDocumentGeometryResources(plan, 4096);
    const sourceIdentities = plan.map((entry) => manager.getTexture(entry.layerId));
    const maskIdentities = plan.map((entry) => manager.getMask(entry.layerId));
    const desired = transformAgentDocumentGeometryResourceBundle(plan, before, 'flip-horizontal', 4096);
    const normalRead = harness.readPixels.getMockImplementation()!;
    harness.readPixels
      .mockImplementationOnce(normalRead)
      .mockImplementationOnce(normalRead)
      .mockImplementationOnce(normalRead)
      .mockImplementationOnce((_x, _y, _w, _h, _format, _type, destination: Float32Array | Uint16Array | Uint8Array) => {
        harness.readbackBuffers.push(destination);
        destination.fill(99);
      });
    const readbacksBeforeRestore = harness.readbackBuffers.length;
    expect(() => manager.restoreAgentDocumentGeometryResourcesChecked(plan, desired, 4096)).toThrow(/readback did not match/);
    const verificationBuffers = harness.readbackBuffers.slice(readbacksBeforeRestore);
    expect(verificationBuffers).toHaveLength(4);
    expect(verificationBuffers.every((data) => data.every((value) => value === 0))).toBe(true);
    expect(plan.map((entry) => manager.getTexture(entry.layerId))).toEqual(sourceIdentities);
    expect(plan.map((entry) => manager.getMask(entry.layerId))).toEqual(maskIdentities);
    expect(manager.captureAgentDocumentGeometryResources(plan, 4096)).toEqual(before);
  });

  it('zeroizes completed geometry captures when a later entry readback throws', async () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    await manager.prepareAgentDocumentGeometryResources();
    for (const id of ['first', 'second']) {
      manager.createLayerTexture(id, 1, 1).uploadPixels(
        new Float32Array(id === 'first' ? [1, 2, 3, 4] : [5, 6, 7, 8]),
        harness.gl.RGBA,
        harness.gl.FLOAT,
      );
    }
    const plan = [
      { layerId: 'first', source: true, mask: false, width: 1, height: 1 },
      { layerId: 'second', source: true, mask: false, width: 1, height: 1 },
    ] as const;
    const normalRead = harness.readPixels.getMockImplementation()!;
    harness.readPixels
      .mockImplementationOnce(normalRead)
      .mockImplementationOnce(() => { throw new Error('Injected later capture fault.'); });

    expect(() => manager.captureAgentDocumentGeometryResources(plan, 1024)).toThrow(/later capture fault/);
    expect(harness.readbackBuffers).toHaveLength(1);
    expect(harness.readbackBuffers[0]!.every((value) => value === 0)).toBe(true);
  });

  it('rejects exhausted mask generations before staging or swapping geometry resources', async () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    await manager.prepareAgentDocumentGeometryResources();
    manager.createLayerTexture('layer', 2, 1).uploadPixels(
      new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]),
      harness.gl.RGBA,
      harness.gl.FLOAT,
    );
    manager.uploadMaskData('layer', 2, 1, new Float32Array([0, 1]));
    const plan = [{ layerId: 'layer', source: true, mask: true, width: 2, height: 1 }] as const;
    const before = manager.captureAgentDocumentGeometryResources(plan, 1024);
    const sourceIdentity = manager.getTexture('layer');
    const maskIdentity = manager.getMask('layer');
    const allocationsBefore = harness.createTexture.mock.calls.length;
    (manager as unknown as { nextMaskGeneration: number }).nextMaskGeneration = Number.MAX_SAFE_INTEGER;

    expect(() => manager.restoreAgentDocumentGeometryResourcesChecked(plan, before, 1024)).toThrow(/generation exhausted/);
    expect(harness.createTexture).toHaveBeenCalledTimes(allocationsBefore);
    expect(manager.getTexture('layer')).toBe(sourceIdentity);
    expect(manager.getMask('layer')).toBe(maskIdentity);
    expect(manager.captureAgentDocumentGeometryResources(plan, 1024)).toEqual(before);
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
    // Stored bytes: RGBA16F colour as half bits (8 B/px x 3 px), the gray RGBA8 mask (1 B/px x 2), R16F selection (2 B/px x 2).
    expect(snapshot.byteLength).toBe(30);
    expect(snapshot.resources.map((resource) => resource.source.storage)).toEqual(['rgba16f-half', 'rgba16f-half']);
    expect(snapshot.selection?.role).toBe('selection-mask');
    expect(snapshot.selection?.storage).toBe('r16f-half');
    if (!snapshot.selection || !(snapshot.selection.data instanceof Uint16Array)) throw new Error('Expected R16F selection bits.');
    expect(Array.from(snapshot.selection.data)).toEqual([0x3400, 0x3c00]);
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

  it('fails the aggregate floor before performing any GPU readback', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);

    // Floor: 2 px of colour at its 8-bit size (8 B) + 2 px of mask as gray (2 B) = 10 stored bytes.
    expect(() => manager.captureSnapshot(9)).toThrow(/configured limit/);
    expect(() => manager.residentCheckpointTargets(9)).toThrow(/configured limit/);
    expect(harness.readPixels).not.toHaveBeenCalled();
    // The zero layer is 8-bit exact; the zero mask has no opaque alpha, so it is kept as RGBA8.
    expect(manager.captureSnapshot(16).byteLength).toBe(16);
  });

  it('holds 8-bit-exact colour at 4 B/px, keeps a non-exact layer as half, and restores byte-identical', async () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    // An RGBA16F texture holds half bits; an 8-bit photo's are exactly the codes' halves.
    const codes = (count: number, seed: number) => Uint16Array.from({ length: count * 4 }, (_, index) => HALF_BITS_OF_BYTE[(index * 29 + seed) % 256]!);
    for (let layer = 0; layer < 4; layer += 1) {
      manager.createLayerTexture('layer-' + layer, 3, 2).uploadPixels(codes(6, layer), harness.gl.RGBA, harness.gl.HALF_FLOAT);
    }
    manager.uploadMaskData('layer-0', 3, 2, new Float32Array([0, 0.5, 1, 0.25, 0.75, 1]));
    manager.updateSelectionTexture(3, 2, new Float32Array([0, 0.25, 0.5, 0.75, 1, 1]));

    // 4 x 6 px x 4 B colour + 6 px x 1 B gray mask + 6 px x 2 B selection; all-half colour would need 4 x 48 + 18 = 210 B.
    const exactTotal = 4 * 24 + 6 + 12;
    const snapshot = manager.captureSnapshot(exactTotal);
    expect(snapshot.byteLength).toBe(exactTotal);
    expect(snapshot.resources.map((resource) => resource.source.storage)).toEqual(Array(4).fill('rgba16f-u8'));
    expect(() => manager.captureSnapshot(exactTotal - 1)).toThrow(/configured limit/);
    const asyncSnapshot = await manager.captureSnapshotAsync(exactTotal);
    expect(asyncSnapshot.byteLength).toBe(exactTotal);
    expect(snapshotArrays(asyncSnapshot)).toEqual(snapshotArrays(snapshot));

    const restoredHarness = fakeGlHarness();
    const restored = new ResourceManager(restoredHarness.gl, floatFormats(restoredHarness.gl));
    restored.restoreSnapshot(snapshot, exactTotal);
    const roundTrip = restored.captureSnapshot(exactTotal);
    expect(roundTrip.byteLength).toBe(exactTotal);
    expect(snapshotArrays(roundTrip)).toEqual(snapshotArrays(snapshot));
    // The restored RGBA16F textures hold the same values the originals did, read as plain Float32.
    for (let layer = 0; layer < 4; layer += 1) {
      const id = 'layer-' + layer;
      expect(Array.from(restored.captureLayerResourceSnapshot(id, 1024)!.source.data))
        .toEqual(Array.from(manager.captureLayerResourceSnapshot(id, 1024)!.source.data));
    }

    // One value a filter left between codes: that layer alone stays half bits.
    manager.getTexture('layer-2')!.uploadPixels(Uint16Array.from(codes(6, 2), (bits, index) => (index === 5 ? bits + 1 : bits)), harness.gl.RGBA, harness.gl.HALF_FLOAT);
    const mixed = manager.captureSnapshot(exactTotal + 24);
    expect(mixed.resources.map((resource) => resource.source.storage)).toEqual(['rgba16f-u8', 'rgba16f-u8', 'rgba16f-half', 'rgba16f-u8']);
    expect(mixed.byteLength).toBe(exactTotal + 24);
    const mixedRestored = new ResourceManager(fakeGlHarness().gl, floatFormats(harness.gl));
    mixedRestored.restoreSnapshot(mixed, exactTotal + 24);
    expect(snapshotArrays(mixedRestored.captureSnapshot(exactTotal + 24))).toEqual(snapshotArrays(mixed));

    // Over the cap once the non-exact layer is counted at its real size: refused whole, sync and async.
    expect(() => manager.captureSnapshot(exactTotal + 23)).toThrow(/configured limit/);
    await expect(manager.captureSnapshotAsync(exactTotal + 23)).rejects.toThrow(/configured limit/);
  });

  it('admits a 12 MP x 4-layer 8-bit document (plus a history backup and mask) under the context checkpoint cap', () => {
    const harness = fakeGlHarness();
    // No pixel storage: this measures the pre-readback floor only.
    (harness.gl as unknown as { texImage2D: () => void }).texImage2D = () => undefined;
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    for (const id of ['a', 'b', 'c', 'd', 'history-backup:1']) manager.createLayerTexture(id, 4000, 3000);
    manager.createMaskTexture('a', 4000, 3000);
    const cap = CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES;
    const colour8 = checkedRawTextureSnapshotByteLength(4000, 3000, 'rgba16f-u8', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    const colourHalf = checkedRawTextureSnapshotByteLength(4000, 3000, 'rgba16f-half', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    const mask = 4000 * 3000;
    expect(colour8).toBe(48_000_000);
    // Before: five half-bit colour textures + the mask = 492 MB > 384 MiB, so the checkpoint was refused.
    expect(5 * colourHalf + mask).toBeGreaterThan(cap);
    // Now: the floor is admitted, and five 8-bit-exact textures and the mask hold 252 MB.
    expect(manager.residentCheckpointTargets(cap).byteLength).toBe(5 * colour8 + mask);
    expect(5 * colour8 + mask).toBeLessThanOrEqual(cap);
    // If one of the four layers is not 8-bit exact the actual total is 300 MB: still under the cap.
    expect(4 * colour8 + colourHalf + mask).toBeLessThanOrEqual(cap);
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

  it('brings back the mask copies History keeps, and loses a damaged or left out copy but never the photo', async () => {
    const harness = fakeGlHarness();
    const { gl } = harness;
    const manager = new ResourceManager(gl, floatFormats(gl));
    manager.createLayerTexture('photo', 2, 1).uploadPixels(new Uint16Array(8).fill(0x3556), gl.RGBA, gl.HALF_FLOAT);
    manager.createMaskBackupTexture('older-mask', 2, 1).uploadPixels(new Uint8Array([9, 9, 9, 255, 8, 8, 8, 255]), gl.RGBA, gl.UNSIGNED_BYTE);
    manager.createMaskBackupTexture('newer-mask', 2, 1).uploadPixels(new Uint8Array([7, 7, 7, 255, 1, 2, 3, 0]), gl.RGBA, gl.UNSIGNED_BYTE);
    manager.readPhotoLayerIds = () => ['photo'];
    const capture = async (room: number) => (await new IncrementalResourceCheckpoint()
      .capture(gl, () => manager.residentCheckpointTargets(room), () => 0, room)).snapshot;
    const restore = (snapshot: ResourceManagerSnapshot) => {
      const restored = new ResourceManager(fakeGlHarness().gl, floatFormats(gl));
      restored.restoreSnapshot(snapshot, 1024);
      return restored;
    };

    const whole = await capture(1024);
    const restored = restore(whole);
    expect(restored.hasLostCopies()).toBe(false);
    for (const id of ['photo', 'older-mask', 'newer-mask']) {
      expect(restored.captureLayerResourceSnapshot(id, 1024)).toEqual(manager.captureLayerResourceSnapshot(id, 1024));
    }

    // 16 B photo + 8 B newer copy: no room for the 2 B of the older one.
    const tight = await capture(25);
    expect(tight.leftOut).toEqual(['older-mask']);
    // A layer that the newest step took off the photo is old in the map, and still the one to keep.
    manager.readCopiesNewestFirst = () => ['older-mask', 'newer-mask'];
    expect((await capture(25)).leftOut).toEqual(['newer-mask']);
    manager.readCopiesNewestFirst = null;
    const withoutOlder = restore(tight);
    expect(withoutOlder.hasLostCopies()).toBe(true);
    // Until somebody is known to own it, it may be anyone's; from then on only the owner's.
    expect([withoutOlder.hasLostCopies('open-photo'), withoutOlder.hasLostCopies('resting-photo', true)]).toEqual([true, false]);
    withoutOlder.rememberDocumentResourceIds('resting-photo', ['older-mask']);
    expect([withoutOlder.hasLostCopies('open-photo'), withoutOlder.hasLostCopies('resting-photo'), withoutOlder.hasLostCopies('resting-photo', true)]).toEqual([false, true, true]);
    withoutOlder.dispose('older-mask');
    expect(withoutOlder.hasLostCopies()).toBe(false);

    const damage = (id: string) => ({ ...whole, resources: whole.resources.map((resource) => (resource.id === id
      ? { ...resource, source: { ...resource.source, data: resource.source.data.slice(1) } as typeof resource.source } : resource)) });
    expect(restore(damage('older-mask')).getTexture('photo')).not.toBeNull();
    expect(() => restore(damage('photo'))).toThrow(/data length/);
    // A layer of the photo that is only 8 bits deep is not what a 16-bit context held.
    expect(() => restore({ ...whole, photoIds: ['photo', 'older-mask'] })).toThrow(/lossy restore/);
  });

  it('restores legacy RGBA8 selection snapshots exactly, then migrates them on the next live update', () => {
    const sourceHarness = fakeGlHarness();
    const source = new ResourceManager(sourceHarness.gl, floatFormats(sourceHarness.gl));
    source.createLayerTexture('layer', 1, 1);
    const current = source.captureSnapshot(1024);
    const legacy = {
      ...current,
      byteLength: current.byteLength + 8,
      selection: {
        version: 1 as const,
        role: 'selection-mask' as const,
        width: 2,
        height: 1,
        origin: 'webgl-lower-left' as const,
        storage: 'rgba8' as const,
        data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]),
      },
    };
    const restored = new ResourceManager(fakeGlHarness().gl, floatFormats(sourceHarness.gl));
    restored.restoreSnapshot(legacy, 1024);
    expect(restored.captureSnapshot(1024).selection).toEqual(legacy.selection);

    restored.updateSelectionTexture(2, 1, new Float32Array([0.5, 1]));
    expect(restored.captureSnapshot(1024).selection?.storage).toBe('r16f-half');
  });

  it('uploads the whole selection mask after a snapshot restore, then windows again', () => {
    const harness = fakeGlHarness();
    const manager = new ResourceManager(harness.gl, floatFormats(harness.gl));
    const texSubImage2D = harness.gl.texSubImage2D as unknown as ReturnType<typeof vi.fn>;
    const texImage2D = harness.gl.texImage2D as unknown as ReturnType<typeof vi.fn>;
    const at = (index: number, value: number) => { const data = new Float32Array(16); data[index] = value; return data; };
    manager.updateSelectionTexture(4, 4, at(5, 1), { x: 1, y: 1, w: 1, h: 1 });
    const snapshot = manager.captureSnapshot(4096);
    manager.updateSelectionTexture(4, 4, at(6, 0.5), { x: 2, y: 1, w: 1, h: 1 });
    expect(texSubImage2D).toHaveBeenCalledTimes(1);

    manager.restoreSnapshot(snapshot, 4096);
    const fullUploads = texImage2D.mock.calls.filter((call) => call[8] instanceof Uint16Array && call[2] === harness.gl.R16F).length;
    manager.updateSelectionTexture(4, 4, at(10, 0.25), { x: 2, y: 2, w: 1, h: 1 });
    expect(texSubImage2D).toHaveBeenCalledTimes(1);
    expect(texImage2D.mock.calls.filter((call) => call[8] instanceof Uint16Array && call[2] === harness.gl.R16F).length).toBe(fullUploads + 1);
    expect(manager.captureSnapshot(4096).selection?.data).toEqual(
      (() => { const other = new ResourceManager(fakeGlHarness().gl, floatFormats(harness.gl)); other.updateSelectionTexture(4, 4, at(10, 0.25)); return other.captureSnapshot(4096).selection?.data; })(),
    );

    manager.updateSelectionTexture(4, 4, at(11, 1), { x: 3, y: 2, w: 1, h: 1 });
    expect(texSubImage2D).toHaveBeenCalledTimes(2);
  });
});


describe('native resource allocation accounting', () => {
  it('includes history IDs, masks and selection without readback or handle exposure', () => {
    const h = fakeGlHarness(), manager = new ResourceManager(h.gl, floatFormats(h.gl));
    manager.createLayerTexture('document-layer', 4, 3); manager.createLayerTexture('history-backup', 4, 3);
    manager.createMaskTexture('document-layer', 4, 3); manager.updateSelectionTexture(2, 2, new Float32Array(4));
    const stats = manager.allocationStats();
    expect(stats).toEqual({ textures: 4, sourceBytes: 192, maskBytes: 48, selectionBytes: 8, estimatedTextureBytes: 248, unclassifiedTextures: 0 });
    expect(h.readPixels).not.toHaveBeenCalled(); manager.disposeAll(); expect(manager.allocationStats().estimatedTextureBytes).toBe(0);
  });

  it('holds a mask and one pixel for a layer without pixels, and a picture only once the layer gets one', () => {
    const { gl } = fakeGlHarness();
    const manager = new ResourceManager(gl, floatFormats(gl));
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 30, height: 20, hasMask: true });
    manager.ensureLayerSourceTexture(group);
    expect(() => manager.uploadMaskDataTopDown('group', 20, 30, new Float32Array(600))).toThrow('do not match');
    const mask = manager.uploadMaskDataTopDown('group', 30, 20, new Float32Array(600).fill(0.5));
    expect(manager.ensureLayerSourceTexture(group)).toBe(manager.getTexture('group'));
    expect(manager.allocationStats()).toMatchObject({ sourceBytes: 8, maskBytes: 30 * 20 * 4 });
    expect(manager.getLayerExtent('group')).toMatchObject({ width: 30, height: 20 });

    manager.ensureLayerTexture('group', 30, 20);
    expect(manager.getMask('group')).toBe(mask);
    expect(manager.allocationStats()).toMatchObject({ sourceBytes: 30 * 20 * 8, maskBytes: 30 * 20 * 4 });

    manager.ensureLayerSourceTexture({ ...group, id: 'other' });
    manager.createMaskTexture('other', 30, 20);
    manager.setMask('other', undefined);
    expect(manager.getLayerExtent('other')).toEqual({ width: 30, height: 20 });
    manager.disposeAll();
  });

  it('asks the card whether it can draw on a texture once for each storage, and refuses one it had no room for', () => {
    const { gl } = fakeGlHarness();
    const asked = vi.mocked(gl.checkFramebufferStatus);
    const texture = new Texture(gl, { width: 2, height: 2, internalFormat: gl.RGBA8 });
    const draw = () => { new Framebuffer(gl, texture).destroy(); return asked.mock.calls.length; };
    expect([draw(), draw()]).toEqual([1, 1]);
    texture.uploadSubPixels(0, 0, 1, 1, new Uint8Array(4));
    expect(draw()).toBe(1);

    const newStorage = [
      () => texture.uploadPixels(new Uint8Array(16)),
      () => { vi.mocked(gl.texImage2D).mockImplementationOnce(() => undefined); texture.uploadImage({ width: 2, height: 2 } as ImageBitmap); },
      () => texture.resize(3, 3),
    ];
    for (const give of newStorage) {
      give();
      asked.mockReturnValueOnce(0x8cd6);
      expect(draw).toThrow(TextureRefusedError);
      const before = asked.mock.calls.length;
      expect([draw(), draw()]).toEqual([before + 1, before + 1]);
    }

    vi.mocked(gl.isContextLost).mockReturnValue(true);
    asked.mockReturnValueOnce(0x8cdd);
    expect(draw).toThrow(TextureRefusedError);
  });
});

describe('lossless local photo paging', () => {
  async function localStorage() {
    const { IDBFactory } = await import('fake-indexeddb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('window', { addEventListener: vi.fn() });
  }

  it('lets Smart Object checks verify a local page and rejects a same-size source write', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      resources.createLayerTexture('photo', 3, 2);
      const original = resources.captureHistoryResourceIdentity('photo')!;
      expect(await resources.pageLayerResource('photo')).toBe(true);
      expect(resources.historyResourceIdentityMatches('photo', original)).toBe(false);
      expect(resources.historyResourceIdentityMatches('photo', original, true)).toBe(true);
      await resources.hydrateLayerResource('photo');
      expect(resources.historyResourceIdentityMatches('photo', original)).toBe(true);

      resources.getTexture('photo')!.uploadPixels(new Float32Array(24).fill(0.5), gl.FLOAT);
      expect(resources.historyResourceIdentityMatches('photo', original)).toBe(false);
      const newer = resources.captureHistoryResourceIdentity('photo')!;
      expect(await resources.pageLayerResource('photo')).toBe(true);
      expect(resources.historyResourceIdentityMatches('photo', original, true)).toBe(false);
      expect(resources.historyResourceIdentityMatches('photo', newer, true)).toBe(true);
      await resources.hydrateLayerResource('photo');
      expect(resources.historyResourceIdentityMatches('photo', original)).toBe(false);
      expect(resources.historyResourceIdentityMatches('photo', newer)).toBe(true);
    } finally {
      resources.disposeAll();
      vi.unstubAllGlobals();
    }
  });

  it('carries History identity only through exact hydration of the original raster and mask', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      resources.createLayerTexture('photo', 3, 2);
      resources.createMaskTexture('photo', 3, 2);
      const original = resources.captureLayerResourceSnapshot('photo', 1024);
      const proof = resources.captureHistoryResourceIdentity('photo')!;
      for (let pass = 0; pass < 2; pass++) {
        expect(await resources.pageLayerResource('photo')).toBe(true);
        expect(resources.historyResourceIdentityMatches('photo', proof)).toBe(false);
        await resources.hydrateLayerResource('photo');
        expect(resources.historyResourceIdentityMatches('photo', proof)).toBe(true);
        expect(resources.captureLayerResourceSnapshot('photo', 1024)).toEqual(original);
      }
      resources.getMask('photo')!.uploadPixels(new Uint8Array(24).fill(123), gl.UNSIGNED_BYTE);
      expect(resources.historyResourceIdentityMatches('photo', proof)).toBe(false);
      await resources.pageLayerResource('photo');
      await resources.hydrateLayerResource('photo');
      expect(resources.historyResourceIdentityMatches('photo', proof)).toBe(false);
      const edited = resources.captureHistoryResourceIdentity('photo')!;
      resources.dispose('photo');
      resources.createLayerTexture('photo', 3, 2);
      resources.createMaskTexture('photo', 3, 2);
      expect(resources.historyResourceIdentityMatches('photo', edited)).toBe(false);
    } finally {
      resources.disposeAll();
      vi.unstubAllGlobals();
    }
  });

  it('refuses a snapshot restore onto a paged photo instead of leaving it both resident and paged', async () => {
    await localStorage();
    const harness = fakeGlHarness();
    const { gl } = harness;
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      resources.createLayerTexture('photo', 3, 2);
      const snapshot = resources.captureLayerResourceSnapshot('photo', 1024)!;
      expect(await resources.pageLayerResource('photo')).toBe(true);
      const created = harness.createTexture.mock.calls.length;

      // Installing a texture beside the page made `getTexture` refuse a resident photo, and the
      // next hydration then overwrote the restored texture without deleting it.
      expect(() => resources.restoreLayerResourceSnapshot(snapshot, 1024)).toThrow(/local photo page/);
      expect(() => resources.restoreLayerResourceSnapshotChecked(snapshot, 1024)).toThrow(/local photo page/);
      expect(harness.createTexture.mock.calls.length).toBe(created);
      expect(resources.isLayerResourcePaged('photo')).toBe(true);

      await resources.hydrateLayerResource('photo');
      expect(resources.captureLayerResourceSnapshot('photo', 1024)).toEqual(snapshot);
      expect(resources.allocationStats().textures).toBe(1);
      expect(harness.createTexture.mock.calls.length - vi.mocked(gl.deleteTexture).mock.calls.length).toBe(1);
    } finally {
      resources.disposeAll();
      vi.unstubAllGlobals();
    }
  });

  it.each(['texImage2D', 'texSubImage2D'] as const)('keeps the stored photo when the graphics card has no room at %s, and loads it whole once there is room', async (call) => {
    await localStorage();
    const { createTexture, gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      resources.createLayerTexture('photo', 3, 2).uploadPixels(Float32Array.from({ length: 24 }, (_, index) => index / 32), gl.FLOAT);
      resources.createMaskTexture('photo', 3, 2);
      const original = resources.captureLayerResourceSnapshot('photo', 1024);
      await resources.pageLayerResource('photo');
      // The card takes the call and tells of the refusal only when asked.
      let owed = 0;
      vi.mocked(gl.getError).mockImplementation(() => { const error = owed; owed = 0; return error; });
      vi.mocked(gl[call] as (...args: unknown[]) => void).mockImplementationOnce(() => { owed = 0x0505; });

      await expect(resources.hydrateLayerResource('photo')).rejects.toBeInstanceOf(TextureRefusedError);
      expect(resources.isLayerResourcePaged('photo')).toBe(true);
      expect(createTexture.mock.calls.length).toBe(vi.mocked(gl.deleteTexture).mock.calls.length);

      await resources.hydrateLayerResource('photo');
      expect(resources.captureLayerResourceSnapshot('photo', 1024)).toEqual(original);
    } finally {
      resources.disposeAll();
      vi.unstubAllGlobals();
    }
  });

  it('writes nothing more once the layer is gone, and lets go of the strip still being read', async () => {
    const { createTexture, gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    let stored = new Blob();
    const reads: Array<{ end: () => void; fail: () => void }> = [];
    const file = {
      createWritable: async () => {
        const written: Uint8Array<ArrayBuffer>[] = [];
        return { write: async (data: Uint8Array) => { written.push(new Uint8Array(data)); }, close: async () => { stored = new Blob(written); } };
      },
      getFile: async () => ({
        slice: (from: number, to: number) => ({
          arrayBuffer: () => new Promise((resolve, reject) => {
            reads.push({ end: () => { resolve(stored.slice(from, to).arrayBuffer()); }, fail: () => { reject(new DOMException('gone', 'NotFoundError')); } });
          }),
        }),
      }),
    };
    const directory = { getFileHandle: async () => file, removeEntry: async () => {} };
    vi.stubGlobal('window', { addEventListener: vi.fn() });
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
    try {
      resources.createLayerTexture('photo', 3, 2);
      resources.createMaskTexture('photo', 3, 2);
      await resources.pageLayerResource('photo');
      const writes = vi.mocked(gl.texSubImage2D).mock.calls.length;

      const refused = expect(resources.hydrateLayerResource('photo')).rejects.toThrow('The photo changed');
      // The mask's strip is read beside the photo's. An unhandled rejection of it would fail this run.
      await vi.waitFor(() => { expect(reads).toHaveLength(2); });
      reads[0]!.end();
      resources.dispose('photo');
      reads[1]!.fail();
      await refused;
      expect(vi.mocked(gl.texSubImage2D).mock.calls.length).toBe(writes);
      expect(createTexture.mock.calls.length).toBe(vi.mocked(gl.deleteTexture).mock.calls.length);
    } finally {
      resources.disposeAll();
      vi.unstubAllGlobals();
    }
  });

  it('releases each completed source before loading the next and preserves exact pixels and masks', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    resources.createLayerTexture('visible', 2, 2);
    const originals = new Map<string, NonNullable<ReturnType<ResourceManager['captureLayerResourceSnapshot']>>>();
    for (let index = 0; index < 12; index++) {
      const id = `photo-${index}`;
      const texture = resources.createLayerTexture(id, 3, 2);
      texture.uploadPixels(Float32Array.from({ length: 24 }, (_, value) => (value + index) / 32), gl.FLOAT);
      resources.createMaskTexture(id, 3, 2);
      originals.set(id, resources.captureLayerResourceSnapshot(id, 1024)!);
      expect(resources.allocationStats().sourceBytes).toBe(2 * 2 * 8 + 3 * 2 * 8);
      expect(await resources.pageLayerResource(id)).toBe(true);
      expect(resources.allocationStats().sourceBytes).toBe(2 * 2 * 8);
      expect(() => resources.getTexture(id)).toThrow(/local photo page/);
    }
    for (const [id, original] of originals) {
      await Promise.all([resources.hydrateLayerResource(id), resources.hydrateLayerResource(id)]);
      expect(resources.captureLayerResourceSnapshot(id, 1024)).toEqual(original);
      expect(resources.allocationStats().sourceBytes).toBe(2 * 2 * 8 + 3 * 2 * 8);
      await resources.pageLayerResource(id);
      expect(resources.allocationStats().sourceBytes).toBe(2 * 2 * 8);
    }
    expect(() => resources.captureSnapshot(1024)).toThrow(/paged photos/);
    resources.disposeAll();
    expect(resources.isLayerResourcePaged('photo-0')).toBe(false);
    expect(resources.allocationStats().estimatedTextureBytes).toBe(0);
    vi.unstubAllGlobals();
  });

  it('brings the mask of a layer without pixels back from its page and from a checkpoint', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      const coverage = Float32Array.from({ length: 6 }, (_, index) => index / 5);
      resources.ensureLayerSourceTexture(createGroupLayer({ id: 'group', name: 'Group', width: 3, height: 2, hasMask: true }));
      resources.uploadMaskDataTopDown('group', 3, 2, coverage);
      const before = resources.captureLayerResourceSnapshot('group', 1024)!.mask!.data.slice();
      expect(await resources.pageLayerResource('group')).toBe(true);
      await resources.hydrateLayerResource('group');
      expect(resources.captureLayerResourceSnapshot('group', 1024)!.mask!.data).toEqual(before);
      resources.restoreSnapshot(resources.captureSnapshot(1024), 1024);
      expect(resources.captureLayerResourceSnapshot('group', 1024)!.mask!.data).toEqual(before);
      expect(resources.getLayerExtent('group')).toMatchObject({ width: 3, height: 2 });
      expect(resources.allocationStats().sourceBytes).toBe(8);
    } finally { resources.disposeAll(); vi.unstubAllGlobals(); }
  });

  it('loads a History copy of a mask back in the RGBA8 storage it was written from', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    try {
      const bytes = Uint8Array.from({ length: 24 }, (_, index) => index * 10);
      resources.createMaskBackupTexture('mask-copy', 3, 2).uploadPixels(bytes, gl.UNSIGNED_BYTE);
      expect(await resources.pageLayerResource('mask-copy')).toBe(true);
      await resources.hydrateLayerResource('mask-copy');
      expect(resources.getTexture('mask-copy')!.internalFormat).toBe(gl.RGBA8);
      expect(resources.captureLayerResourceSnapshot('mask-copy', 1024)!.source.data).toEqual(bytes);
    } finally { resources.disposeAll(); vi.unstubAllGlobals(); }
  });

  it('reuses an unchanged local page and rewrites it after source pixels change', async () => {
    await localStorage();
    const pages = await import('./documentResourcePage');
    const write = vi.spyOn(pages, 'writeDocumentResourcePage');
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    resources.createLayerTexture('photo', 3, 2);
    await resources.pageLayerResource('photo');
    await resources.hydrateLayerResource('photo');
    await resources.pageLayerResource('photo');
    expect(write).toHaveBeenCalledTimes(1);
    await resources.hydrateLayerResource('photo');
    resources.getTexture('photo')!.uploadPixels(new Float32Array(24).fill(0.5), gl.FLOAT);
    await resources.pageLayerResource('photo');
    expect(write).toHaveBeenCalledTimes(2);
    await resources.hydrateLayerResource('photo');
    const restored = resources.captureLayerResourceSnapshot('photo', 1024);
    expect(restored?.source.data).toEqual(new Float32Array(24).fill(0.5));
    resources.disposeAll();
    write.mockRestore(); vi.unstubAllGlobals();
  });

  it('invalidates a cached page after a GPU-only semantic revision and preserves other tab ownership', async () => {
    await localStorage();
    const pages = await import('./documentResourcePage');
    const write = vi.spyOn(pages, 'writeDocumentResourcePage');
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    resources.createLayerTexture('source', 3, 2);
    resources.createLayerTexture('background', 3, 2);
    resources.rememberDocumentResourceIds('background-document', ['background']);
    expect(resources.residentLayerResourceIds('source-document')).toEqual(['source']);
    await resources.pageLayerResource('source', () => true, 1);
    await resources.hydrateLayerResource('source');
    await resources.pageLayerResource('source', () => true, 2);
    expect(write).toHaveBeenCalledTimes(2);
    expect(resources.getTexture('background')).not.toBeNull();
    resources.disposeAll(); write.mockRestore(); vi.unstubAllGlobals();
  });

  it('retains the source when its owner becomes visible during a page write', async () => {
    await localStorage();
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    const original = resources.createLayerTexture('photo', 3, 2);
    expect(await resources.pageLayerResource('photo', () => false)).toBe(false);
    expect(resources.getTexture('photo')).toBe(original);
    expect(resources.isLayerResourcePaged('photo')).toBe(false);
    resources.disposeAll();
    vi.unstubAllGlobals();
  });

  it('transfers exact cold pages alongside a resident checkpoint to a replacement renderer', async () => {
    await localStorage();
    const first = fakeGlHarness();
    const original = new ResourceManager(first.gl, floatFormats(first.gl));
    original.createLayerTexture('visible', 2, 2);
    original.createLayerTexture('cold', 3, 2).uploadPixels(Float32Array.from({ length: 24 }, (_, index) => index / 32), first.gl.FLOAT);
    const pixels = original.captureLayerResourceSnapshot('cold', 1024);
    original.rememberDocumentResourceIds('cold-document', ['cold']);
    await original.pageLayerResource('cold');
    const signature = original.pagedResourceSignature();
    const snapshot = original.captureSnapshot(1024, { residentOnly: true });
    expect(snapshot.resources.map(resource => resource.id)).toEqual(['visible']);
    original.suspendPaging();
    await expect(original.hydrateLayerResource('cold')).rejects.toThrow(/renderer is being replaced/);
    const second = fakeGlHarness();
    const restored = new ResourceManager(second.gl, floatFormats(second.gl));
    restored.restoreSnapshot(snapshot, 1024);
    restored.createLayerTexture('cold', 1, 1);
    expect(() => original.transferPagedResourcesTo(restored)).toThrow(/overlap/);
    expect(original.isLayerResourcePaged('cold')).toBe(true);
    restored.dispose('cold');
    original.transferPagedResourcesTo(restored);
    original.disposeAll();
    expect(restored.pagedResourceSignature()).toBe(signature);
    expect(restored.documentResourceIds('cold-document')).toEqual(['cold']);
    await restored.hydrateLayerResource('cold');
    expect(restored.captureLayerResourceSnapshot('cold', 1024)).toEqual(pixels);
    restored.disposeAll();
    vi.unstubAllGlobals();
  });

  it('keeps a failed local-storage write fully resident and undoable', async () => {
    const pages = await import('./documentResourcePage');
    const write = vi.spyOn(pages, 'writeDocumentResourcePage').mockRejectedValueOnce(new Error('quota'));
    const { gl } = fakeGlHarness();
    const resources = new ResourceManager(gl, floatFormats(gl));
    const original = resources.createLayerTexture('photo', 3, 2);
    await expect(resources.pageLayerResource('photo')).rejects.toThrow('quota');
    expect(resources.getTexture('photo')).toBe(original);
    expect(resources.isLayerResourcePaged('photo')).toBe(false);
    write.mockRestore(); resources.disposeAll();
  });
});
