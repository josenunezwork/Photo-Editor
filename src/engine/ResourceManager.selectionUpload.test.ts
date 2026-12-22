import { describe, expect, it, vi } from 'vitest';
import { ResourceManager } from './ResourceManager';
import type { GLTextureFormats } from './gl/context';
import type { SelectionBounds } from '@/model/Selection';
import { Compositor } from './Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

// Selection uploads convert and send only the union of the previous and the new selection bounds.
// The fake GL keeps every texture's texels, so a windowed upload is compared byte for byte with a full one.

type Pixels = Uint16Array | Uint8Array;

const C = {
  CLAMP_TO_EDGE: 0x812f, HALF_FLOAT: 0x140b, NEAREST: 0x2600, RED: 0x1903, R16F: 0x822d, R8: 0x8229,
  RGBA: 0x1908, RGBA16F: 0x881a, RGBA8: 0x8058, TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, UNPACK_ALIGNMENT: 0x0cf5,
  UNSIGNED_BYTE: 0x1401, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
};

interface Upload { kind: 'full' | 'sub'; texels: number }

function fakeGl() {
  let active = C.TEXTURE0;
  let nextId = 1;
  let lost = false;
  const bound = new Map<number, WebGLTexture | null>();
  const pixels = new Map<WebGLTexture, { width: number; data: Pixels }>();
  const uploads: Upload[] = [];
  const current = (): WebGLTexture => {
    const texture = bound.get(active);
    if (!texture) throw new Error('No texture bound.');
    return texture;
  };
  const gl = {
    ...C,
    activeTexture: (unit: number) => { active = unit; },
    bindTexture: (_target: number, texture: WebGLTexture | null) => { bound.set(active, texture); },
    createTexture: () => ({ id: nextId++ }) as unknown as WebGLTexture,
    deleteTexture: (texture: WebGLTexture) => { pixels.delete(texture); },
    getParameter: (parameter: number) => (parameter === C.UNPACK_ALIGNMENT ? 4 : null),
    isContextLost: () => lost,
    pixelStorei: () => undefined,
    texParameteri: () => undefined,
    texImage2D: (_t: number, _l: number, internalFormat: number, width: number, height: number, _b: number, _f: number, _ty: number, data: Pixels | null) => {
      if (lost) return;
      const length = width * height;
      const store = internalFormat === C.R16F ? new Uint16Array(length) : new Uint8Array(length);
      if (data) {
        if (data.length !== length) throw new Error('Full upload size mismatch.');
        store.set(data);
        uploads.push({ kind: 'full', texels: length });
      }
      pixels.set(current(), { width, data: store });
    },
    texSubImage2D: (_t: number, _l: number, x: number, y: number, width: number, height: number, _f: number, _ty: number, data: Pixels) => {
      if (lost) return;
      const target = pixels.get(current())!;
      if (data.length !== width * height) throw new Error('Sub upload size mismatch.');
      for (let row = 0; row < height; row += 1) {
        target.data.set(data.subarray(row * width, (row + 1) * width), (y + row) * target.width + x);
      }
      uploads.push({ kind: 'sub', texels: width * height });
    },
  } as unknown as WebGL2RenderingContext;
  return {
    gl,
    uploads,
    setLost: (value: boolean) => { lost = value; },
    texels: (handle: WebGLTexture) => pixels.get(handle)!.data,
  };
}

function formats(float: boolean): GLTextureFormats {
  return float
    ? { internalFormat: C.RGBA16F, format: C.RGBA, type: C.HALF_FLOAT }
    : { internalFormat: C.RGBA8, format: C.RGBA, type: C.UNSIGNED_BYTE };
}

/** A mask that is non-zero exactly inside `rect`, with fractional, 1, and NaN values; bounds are `rect`. */
function mask(width: number, height: number, rect: SelectionBounds | null, seed = 1): { data: Float32Array; bounds: SelectionBounds | null } {
  const data = new Float32Array(width * height);
  if (!rect) return { data, bounds: null };
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const n = (x * 31 + y * 17 + seed * 7) % 23;
      data[y * width + x] = n === 0 ? 1 : n === 1 ? Number.NaN : n === 2 ? 1.75 : (n + 1) / 24;
    }
  }
  // Tight corners so the stated bounds are the real bounds.
  data[rect.y * width + rect.x] = 0.5;
  data[(rect.y + rect.h - 1) * width + rect.x + rect.w - 1] = 0.25;
  return { data, bounds: { ...rect } };
}

function pair(float: boolean) {
  const windowed = fakeGl();
  const full = fakeGl();
  const a = new ResourceManager(windowed.gl, formats(float));
  const b = new ResourceManager(full.gl, formats(float));
  return {
    windowed, full, a,
    step(width: number, height: number, rect: SelectionBounds | null, seed?: number) {
      const { data, bounds } = mask(width, height, rect, seed);
      a.updateSelectionTexture(width, height, data, bounds);
      b.updateSelectionTexture(width, height, data);
      const left = windowed.texels(a.getSelectionTexture()!.handle);
      const right = full.texels(b.getSelectionTexture()!.handle);
      expect(left.constructor).toBe(right.constructor);
      expect(Buffer.from(left.buffer, left.byteOffset, left.byteLength).equals(Buffer.from(right.buffer, right.byteOffset, right.byteLength))).toBe(true);
      return windowed.uploads.at(-1)!;
    },
  };
}

describe('ResourceManager windowed selection uploads', () => {
  it('uploads about 250k texels for a 500x500 change on a 6000x4000 selection', () => {
    const h = fakeGl();
    const manager = new ResourceManager(h.gl, formats(true));
    const width = 6000, height = 4000;
    const first = mask(width, height, { x: 1000, y: 1000, w: 500, h: 500 }, 1);
    manager.updateSelectionTexture(width, height, first.data, first.bounds);
    expect(h.uploads.at(-1)).toEqual({ kind: 'full', texels: 24_000_000 });
    const second = mask(width, height, { x: 1000, y: 1000, w: 500, h: 500 }, 2);
    manager.updateSelectionTexture(width, height, second.data, second.bounds);
    expect(h.uploads.at(-1)).toEqual({ kind: 'sub', texels: 250_000 });
  });

  for (const float of [true, false]) {
    const path = float ? 'R16F' : 'R8';
    it(`matches a full ${path} upload byte for byte through grow, shrink, move, clear and select-all`, () => {
      const p = pair(float);
      const W = 61, H = 47;
      expect(p.step(W, H, { x: 10, y: 8, w: 6, h: 5 })).toMatchObject({ kind: 'full' });
      expect(p.step(W, H, { x: 6, y: 4, w: 20, h: 15 }, 2)).toEqual({ kind: 'sub', texels: 20 * 15 }); // grow
      expect(p.step(W, H, { x: 12, y: 9, w: 3, h: 2 }, 3)).toEqual({ kind: 'sub', texels: 20 * 15 }); // shrink
      expect(p.step(W, H, { x: 40, y: 30, w: 3, h: 2 }, 4)).toEqual({ kind: 'sub', texels: (43 - 12) * (32 - 9) }); // move
      expect(p.step(W, H, { x: 0, y: 46, w: 61, h: 1 }, 5)).toMatchObject({ kind: 'sub' }); // move to an edge row
      expect(p.step(W, H, null)).toMatchObject({ kind: 'full' }); // clear: no bounds, full upload
      expect(p.step(W, H, { x: 50, y: 0, w: 11, h: 3 }, 6)).toMatchObject({ kind: 'full' }); // after unknown bounds
      expect(p.step(W, H, { x: 55, y: 1, w: 2, h: 2 }, 7)).toEqual({ kind: 'sub', texels: 11 * 3 });
      expect(p.step(W, H, { x: 0, y: 0, w: W, h: H }, 8)).toMatchObject({ kind: 'full' }); // select-all
      expect(p.step(W, H, { x: 30, y: 20, w: 4, h: 4 }, 9)).toMatchObject({ kind: 'full' }); // union is the raster
      expect(p.step(W, H, { x: 31, y: 21, w: 2, h: 2 }, 10)).toEqual({ kind: 'sub', texels: 16 });
    });
  }

  it('maps NaN coverage to 0 on the R8 path and keeps the half bits on R16F, windowed like full', () => {
    for (const float of [true, false]) {
      const h = fakeGl();
      const manager = new ResourceManager(h.gl, formats(float));
      const empty = new Float32Array(16);
      empty[0] = 1;
      manager.updateSelectionTexture(4, 4, empty, { x: 0, y: 0, w: 1, h: 1 });
      const data = new Float32Array(16);
      data[5] = Number.NaN; data[6] = 1; data[9] = 0.5; data[10] = Number.NaN;
      manager.updateSelectionTexture(4, 4, data, { x: 1, y: 1, w: 2, h: 2 });
      expect(h.uploads.at(-1)).toEqual({ kind: 'sub', texels: 9 });
      const texels = Array.from(h.texels(manager.getSelectionTexture()!.handle));
      expect(texels[0]).toBe(0);
      expect([texels[5], texels[6], texels[9], texels[10]]).toEqual(float ? [0x7e00, 0x3c00, 0x3800, 0x7e00] : [0, 255, 128, 0]);
    }
  });

  describe('resets to a full upload', () => {
    const W = 32, H = 24;
    const small = (seed: number) => mask(W, H, { x: 4, y: 4, w: 5, h: 5 }, seed);
    const prime = (float = true) => {
      const h = fakeGl();
      const fmt = formats(float);
      const manager = new ResourceManager(h.gl, fmt);
      const first = small(1);
      manager.updateSelectionTexture(W, H, first.data, first.bounds);
      const second = small(2);
      manager.updateSelectionTexture(W, H, second.data, second.bounds);
      expect(h.uploads.at(-1)!.kind).toBe('sub');
      return { h, manager, fmt };
    };
    const next = (manager: ResourceManager, width = W, height = H) => {
      const m = mask(width, height, { x: 4, y: 4, w: 5, h: 5 }, 3);
      manager.updateSelectionTexture(width, height, m.data, m.bounds);
    };

    it('after the texture is dropped and recreated', () => {
      const { h, manager } = prime();
      manager.updateSelectionTexture(W, H, null);
      next(manager);
      expect(h.uploads.at(-1)!.kind).toBe('full');
    });

    it('after a size change', () => {
      const { h, manager } = prime();
      next(manager, W + 1, H);
      expect(h.uploads.at(-1)).toEqual({ kind: 'full', texels: (W + 1) * H });
      next(manager, W + 1, H);
      expect(h.uploads.at(-1)!.kind).toBe('sub');
    });

    it('after a format change', () => {
      const { h, manager, fmt } = prime(true);
      (fmt as { internalFormat: number }).internalFormat = C.RGBA8;
      next(manager);
      expect(h.uploads.at(-1)!.kind).toBe('full');
      expect(manager.getSelectionTexture()!.internalFormat).toBe(C.R8);
    });

    it('for missing, null and invalid bounds, and on the upload after them', () => {
      for (const bounds of [undefined, null, { x: -1, y: 0, w: 3, h: 3 }, { x: 30, y: 0, w: 3, h: 3 }, { x: 0.5, y: 0, w: 3, h: 3 }, { x: 0, y: 0, w: 0, h: 3 }]) {
        const { h, manager } = prime();
        manager.updateSelectionTexture(W, H, small(4).data, bounds);
        expect(h.uploads.at(-1)!.kind).toBe('full');
        next(manager);
        expect(h.uploads.at(-1)!.kind).toBe('full');
      }
    });

    it('when another writer touched the texture', () => {
      const { h, manager } = prime();
      manager.getSelectionTexture()!.uploadPixels(new Uint16Array(W * H), C.RED, C.HALF_FLOAT);
      next(manager);
      expect(h.uploads.at(-1)!.kind).toBe('full');
    });

    it('when the context is lost, and on the first upload after it returns', () => {
      const { h, manager } = prime();
      const before = h.uploads.length;
      h.setLost(true);
      next(manager);
      expect(h.uploads.length).toBe(before);
      h.setLost(false);
      next(manager);
      expect(h.uploads.at(-1)!.kind).toBe('full');
    });
  });
});

describe('ResourceManager.maskGenerationRetention', () => {
/**
 * Minimal GL double for allocation/teardown bookkeeping only. Nothing here
 * reads pixels: these tests are about the generation counter's lifetime, not
 * about texel content.
 */
function fakeGl(): WebGL2RenderingContext {
  const constants = {
    CLAMP_TO_EDGE: 0x812f,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNSIGNED_BYTE: 0x1401,
  };
  let nextTextureId = 1;

  return {
    ...constants,
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    createTexture: vi.fn(() => ({ id: nextTextureId++ }) as unknown as WebGLTexture),
    deleteTexture: vi.fn(),
    getError: vi.fn(() => constants.NO_ERROR),
    getParameter: vi.fn((parameter: number) => (parameter === constants.MAX_TEXTURE_SIZE ? 16_384 : null)),
    isContextLost: vi.fn(() => false),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    texSubImage2D: vi.fn(),
  } as unknown as WebGL2RenderingContext;
}

function floatFormats(gl: WebGL2RenderingContext): GLTextureFormats {
  return { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
}

/**
 * `dispose()` deliberately bumps the mask generation before destroying the mask
 * and dropping the layer's resources, and deliberately keeps the resulting entry
 * in `maskGenerations`. The retained entry is the only record that a mask lived
 * and died on that id: `getMaskGeneration()` falls back to `0` for an unknown id,
 * so pruning the entry on dispose would reset a disposed masked layer to the same
 * value a never-masked layer reports, and the dispose bump would become
 * unobservable. These tests pin that retention.
 */
describe('ResourceManager mask generation retention across disposal', () => {
  it('keeps the dispose bump observable instead of resetting a disposed layer to the never-masked value', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    expect(manager.getMaskGeneration('never-masked')).toBe(0);

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    const masked = manager.getMaskGeneration('layer');
    expect(masked).toBeGreaterThan(0);

    manager.dispose('layer');

    const disposed = manager.getMaskGeneration('layer');
    expect(disposed).toBeGreaterThan(masked);
    expect(disposed).not.toBe(manager.getMaskGeneration('never-masked'));
  });

  it('does not let a re-created layer id read as never masked', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    manager.dispose('layer');
    const disposed = manager.getMaskGeneration('layer');
    expect(disposed).toBeGreaterThan(0);

    // Re-creating the source does not touch the mask generation: the id still
    // reports the generation its destroyed mask left behind.
    manager.createLayerTexture('layer', 2, 1);
    expect(manager.getMaskGeneration('layer')).toBe(disposed);
    expect(manager.getMask('layer')).toBeNull();
  });

  it('keeps the dispose bump observable through disposeAll()', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    const masked = manager.getMaskGeneration('layer');

    manager.disposeAll();

    expect(manager.getTexture('layer')).toBeNull();
    expect(manager.getMaskGeneration('layer')).toBeGreaterThan(masked);
  });

  it('refuses a document resource witness after a mask lived and died on a non-resident layer', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 1, height: 1 });
    const document = createDocument({ id: 'document', name: 'Document', width: 1, height: 1, layers: [layer] });
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl,
      resources: manager,
      sourceRevisions: new Map<string, number>(),
      layerResourceWitnesses: new WeakMap<object, object>(),
      documentResourceWitnesses: new WeakMap<object, object>(),
    }) as unknown as Compositor;

    // Captured while the layer owns no GL resources at all: texture, mask, and
    // every storage generation are null, so the mask generation is the only
    // field that can record what happens to a mask inside the witness window.
    const witness = compositor.captureDocumentResourceWitness(document);
    const revisionAtCapture = document.revision;
    expect(witness).not.toBeNull();
    expect(compositor.documentResourceWitnessMatches(witness!)).toBe(true);

    manager.createLayerTexture(layer.id, 1, 1);
    manager.createMaskTexture(layer.id, 1, 1);
    manager.dispose(layer.id);

    // The layer is non-resident again and the document object never changed, so
    // the retained generation is what proves the source moved underneath.
    expect(manager.getTexture(layer.id)).toBeNull();
    expect(manager.getMask(layer.id)).toBeNull();
    expect(document.revision).toBe(revisionAtCapture);
    expect(compositor.documentResourceWitnessMatches(witness!)).toBe(false);
  });
});
});
