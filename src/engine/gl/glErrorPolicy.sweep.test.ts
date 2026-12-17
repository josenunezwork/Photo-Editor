/**
 * The s-glsweep files on the GL error policy: in production every operation pays one
 * always-on `getError` drain at its end and one before each yield, never one per pass,
 * tile, strip or probe; an error raised mid-loop still fails the operation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setGlPerCallErrorChecks } from './glErrorPolicy';
import { Texture } from './texture';
import { createCreativePartnerGpuProofV1 } from './creativePartnerGpuProof';
import { createSubjectCutoutGpuRefiner } from './subjectCutoutGpuRefine';
import { TextureUploadVerifier } from '@/engine/TextureUploadVerifier';
import { readTextureSrgbAsync, type AsyncReadbackPorts } from '@/engine/asyncTextureReadback';
import { BoundedDocumentGeometry, GeometryTextureAllocationError, type GeometryCheckpoint } from '@/engine/boundedDocumentGeometry';
import type { RawTextureTileSnapshot } from './rawTextureTileSnapshot';
import type { ResourceManager } from '@/engine/ResourceManager';
import type { FullscreenQuad } from './quad';

vi.mock('@/engine/shaders/common', async importOriginal => ({
  ...(await importOriginal<typeof import('@/engine/shaders/common')>()),
  colorManagementGLSL: 'vec3 linear_to_srgb(vec3 c) { return c; }',
}));
vi.mock('./creativePartnerCaptureLease', () => ({
  withCreativePartnerCaptureGlStateV1: (_gl: WebGL2RenderingContext, work: () => unknown) => work(),
}));

const NO_ERROR = 0;
const INVALID_OPERATION = 0x0502;
const OUT_OF_MEMORY = 0x0505;
const CONTEXT_LOST_WEBGL = 0x9242;

type Hook = (...args: unknown[]) => void;

/** WebGL2 stand-in: sticky error flags, a getError counter and per-method hooks; every other call is a no-op. */
function createFakeGl() {
  const constants = new Map<string, number>([
    ['NO_ERROR', NO_ERROR], ['INVALID_OPERATION', INVALID_OPERATION], ['OUT_OF_MEMORY', OUT_OF_MEMORY],
    ['CONTEXT_LOST_WEBGL', CONTEXT_LOST_WEBGL], ['RGBA8', 0x8058], ['RGBA16F', 0x881a], ['RGBA', 0x1908],
    ['UNSIGNED_BYTE', 0x1401], ['FLOAT', 0x1406], ['HALF_FLOAT', 0x140b], ['FRAMEBUFFER_COMPLETE', 0x8cd5],
    ['ALREADY_SIGNALED', 0x911a], ['CONDITION_SATISFIED', 0x911c], ['WAIT_FAILED', 0x911d],
  ]);
  let nextConstant = 0x20000;
  const constant = (name: string): number => {
    let value = constants.get(name);
    if (value === undefined) { value = nextConstant++; constants.set(name, value); }
    return value;
  };
  const state = {
    getErrorCalls: 0,
    pending: new Set<number>(),
    lost: false,
    counts: new Map<string, number>(),
    hooks: new Map<string, Hook>(),
  };
  const fill = (destination: unknown) => {
    if (destination instanceof Uint8Array) destination.fill(255);
    else if (destination instanceof Float32Array) destination.fill(1);
    else if (destination instanceof Uint16Array) destination.fill(0x3c00);
  };
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    getError: () => {
      state.getErrorCalls += 1;
      const first = state.pending.values().next();
      if (first.done) return NO_ERROR;
      state.pending.delete(first.value);
      return first.value;
    },
    isContextLost: () => state.lost,
    checkFramebufferStatus: () => constant('FRAMEBUFFER_COMPLETE'),
    clientWaitSync: () => constant('ALREADY_SIGNALED'),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getParameter: (pname: unknown) => (pname === constant('VIEWPORT') || pname === constant('SCISSOR_BOX') ? new Int32Array(4) : null),
    readPixels: (...args: unknown[]) => fill(args[6]),
    getBufferSubData: (...args: unknown[]) => fill(args[2]),
  };
  const gl = new Proxy({}, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'canvas') return { addEventListener() {}, removeEventListener() {} };
      if (/^[A-Z][A-Z0-9_]*$/.test(prop)) return constant(prop);
      const base = methods[prop]
        ?? (prop.startsWith('create') || prop === 'fenceSync' ? () => ({})
          : prop.startsWith('is') ? () => true
            : () => undefined);
      return (...args: unknown[]) => {
        state.counts.set(prop, (state.counts.get(prop) ?? 0) + 1);
        state.hooks.get(prop)?.(...args);
        return base(...args);
      };
    },
  }) as WebGL2RenderingContext;
  return {
    gl,
    state,
    raise: (code = INVALID_OPERATION) => { state.pending.add(code); },
    /** Raises `code` on the n-th (1-based) call of `method`. */
    raiseOn(method: string, n: number, code = INVALID_OPERATION) {
      let seen = 0;
      state.hooks.set(method, () => { seen += 1; if (seen === n) state.pending.add(code); });
    },
    count: (method: string) => state.counts.get(method) ?? 0,
    resetCounts() { state.getErrorCalls = 0; state.counts.clear(); },
  };
}

type FakeGl = ReturnType<typeof createFakeGl>;

function rgba8Texture(fake: FakeGl, width: number, height: number): Texture {
  return new Texture(fake.gl, {
    width, height, internalFormat: fake.gl.RGBA8, format: fake.gl.RGBA, type: fake.gl.UNSIGNED_BYTE,
    filter: fake.gl.NEAREST, wrap: fake.gl.CLAMP_TO_EDGE,
  });
}

beforeEach(() => { setGlPerCallErrorChecks(false); });
afterEach(() => { setGlPerCallErrorChecks(null); vi.restoreAllMocks(); });

describe('creativePartnerGpuProof', () => {
  const live = { signal: new AbortController().signal, isCurrent: () => true };

  it('pays one drain before the fence and one at the end of a multi-pass reduce, not one per pass', async () => {
    const fake = createFakeGl();
    const proof = createCreativePartnerGpuProofV1(fake.gl);
    const texture = rgba8Texture(fake, 4096, 4096);
    fake.resetCounts();
    expect(await proof.isTextureOpaque(texture, () => true)).toBe(true);
    expect(fake.count('drawArrays')).toBe(2);
    expect(fake.state.getErrorCalls).toBe(2);
  });

  it('still refuses a reduce whose second pass raises an error, and leaves the queue drained', async () => {
    const fake = createFakeGl();
    const proof = createCreativePartnerGpuProofV1(fake.gl);
    const texture = rgba8Texture(fake, 4096, 4096);
    fake.raiseOn('drawArrays', 2);
    expect(await proof.isTextureOpaque(texture, () => true)).toBe(false);
    expect(fake.state.pending.size).toBe(0);
  });

  it('refuses on an error pending at entry (it may come from the texture under proof) in both modes', async () => {
    for (const perCall of [false, true]) {
      setGlPerCallErrorChecks(perCall);
      const fake = createFakeGl();
      const proof = createCreativePartnerGpuProofV1(fake.gl);
      const texture = rgba8Texture(fake, 1024, 1024);
      fake.raise(OUT_OF_MEMORY);
      fake.resetCounts();
      expect(await proof.isTextureOpaque(texture, () => true)).toBe(false);
      expect(fake.state.pending.size).toBe(0);
      // Dev builds blame it before drawing; production finds it at the pre-fence boundary.
      expect(fake.count('drawArrays')).toBe(perCall ? 0 : 1);
      // The next proof is not blamed for it.
      expect(await proof.isTextureOpaque(texture, () => true)).toBe(true);
    }
  });

  it('pays two drains per complement proof (pre-fence and end) and refuses a mid-loop error', async () => {
    const fake = createFakeGl();
    const proof = createCreativePartnerGpuProofV1(fake.gl);
    const before = rgba8Texture(fake, 4096, 4096);
    const after = rgba8Texture(fake, 4096, 4096);
    const coverage = new Uint8Array(4096 * 4096);
    fake.resetCounts();
    const pending = proof.submitComplement(before, after, coverage, live);
    expect(pending).not.toBeNull();
    expect(await proof.finishComplement(pending!)).toBe(true);
    expect(fake.count('drawArrays')).toBe(2);
    expect(fake.state.getErrorCalls).toBe(2);

    fake.raiseOn('drawArrays', 2);
    expect(proof.submitComplement(before, after, coverage, live)).toBeNull();
    expect(fake.state.pending.size).toBe(0);
  });

  it('refuses when the read after the fence fails', async () => {
    const fake = createFakeGl();
    const proof = createCreativePartnerGpuProofV1(fake.gl);
    const texture = rgba8Texture(fake, 1024, 1024);
    fake.raiseOn('readPixels', 1);
    expect(await proof.isTextureOpaque(texture, () => true)).toBe(false);
  });
});

describe('TextureUploadVerifier', () => {
  function setup() {
    const fake = createFakeGl();
    const quad = { drawFullscreen: () => { fake.gl.drawArrays(fake.gl.TRIANGLES, 0, 3); } } as unknown as FullscreenQuad;
    const verifier = new TextureUploadVerifier({ gl: fake.gl, quad, withGlState: operation => operation() });
    return { fake, verifier, installed: rgba8Texture(fake, 4096, 4096), upload: rgba8Texture(fake, 4096, 4096) };
  }

  it('pays one drain before the fence and one at the end, not one at entry', async () => {
    const { fake, verifier, installed, upload } = setup();
    fake.resetCounts();
    expect(await verifier.verify(installed, upload, 4096, 4096, false)).toBe(true);
    expect(fake.count('drawArrays')).toBe(2);
    expect(fake.state.getErrorCalls).toBe(2);
  });

  it('fails on a mid-reduce error and on an error pending at entry', async () => {
    const { fake, verifier, installed, upload } = setup();
    fake.raiseOn('drawArrays', 2);
    expect(await verifier.verify(installed, upload, 4096, 4096, false)).toBe(false);
    expect(fake.state.pending.size).toBe(0);
    fake.state.hooks.clear();
    fake.raise();
    expect(await verifier.verify(installed, upload, 4096, 4096, false)).toBe(false);
    expect(await verifier.verify(installed, upload, 4096, 4096, false)).toBe(true);
  });
});

describe('asyncTextureReadback', () => {
  function ports(fake: FakeGl): AsyncReadbackPorts {
    return {
      gl: fake.gl,
      withGlState: (operation: () => unknown) => operation(),
      assertNoGlError: () => {},
      renderRegionSample: () => {},
      renderThumbnail: () => {},
    } as unknown as AsyncReadbackPorts;
  }

  it('pays one drain at the end when it does not yield', async () => {
    const fake = createFakeGl();
    const texture = rgba8Texture(fake, 4096, 1024);
    // A frozen clock: under machine load real time between strips can pass the 8 ms slice and yield.
    vi.spyOn(performance, 'now').mockReturnValue(0);
    fake.resetCounts();
    const result = await readTextureSrgbAsync(ports(fake), texture, 4096, 1024, false);
    expect(result?.data.length).toBe(4096 * 1024 * 4);
    expect(fake.count('getBufferSubData')).toBe(2);
    expect(fake.state.getErrorCalls).toBe(1);
  });

  it('drains before each yield between strips, so a failed strip stops the read there', async () => {
    const fake = createFakeGl();
    const texture = rgba8Texture(fake, 4096, 1024);
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
    fake.raiseOn('getBufferSubData', 1);
    fake.resetCounts();
    expect(await readTextureSrgbAsync(ports(fake), texture, 4096, 1024, false)).toBeNull();
    expect(fake.count('getBufferSubData')).toBe(1);
    expect(fake.state.pending.size).toBe(0);
  });
});

describe('subjectCutoutGpuRefine', () => {
  it('discards a stale error at entry and pays one drain at the end', () => {
    const fake = createFakeGl();
    const refiner = createSubjectCutoutGpuRefiner(fake.gl);
    const source = rgba8Texture(fake, 2800, 2800);
    const seed = new Uint8Array(28 * 28).fill(255);
    fake.raise();
    fake.resetCounts();
    expect(refiner.refine(source, seed, { width: 28, height: 28 })).not.toBeNull();
    // Entry discard: the stale flag and the NO_ERROR that ends the drain; then the end boundary.
    expect(fake.state.getErrorCalls).toBe(3);
    fake.raiseOn('readPixels', 1);
    expect(refiner.refine(source, seed, { width: 28, height: 28 })).toBeNull();
    refiner.dispose();
  });

  it('drains before the fence wait and at the end of the async path', async () => {
    const fake = createFakeGl();
    const refiner = createSubjectCutoutGpuRefiner(fake.gl);
    const source = rgba8Texture(fake, 2800, 2800);
    const seed = new Uint8Array(28 * 28).fill(255);
    fake.resetCounts();
    expect(await refiner.refineAsync(source, seed, { width: 28, height: 28 })).not.toBeNull();
    expect(fake.state.getErrorCalls).toBe(3);
    fake.raiseOn('drawArrays', 1);
    expect(await refiner.refineAsync(source, seed, { width: 28, height: 28 })).toBeNull();
    refiner.dispose();
  });
});

describe('boundedDocumentGeometry', () => {
  function setup(width = 1200, height = 1000) {
    const fake = createFakeGl();
    const textures = new Map<string, Texture>();
    const replaced: string[] = [];
    const resources = {
      getTexture: (id: string) => textures.get(id) ?? null,
      getMask: () => null,
      replaceDocumentGeometryLayer: (entry: { layerId: string }, source: Texture | null) => {
        replaced.push(entry.layerId);
        if (source) textures.set(entry.layerId, source);
      },
    } as unknown as ResourceManager;
    for (const id of ['a', 'b']) textures.set(id, rgba8Texture(fake, width, height));
    const formats = { internalFormat: fake.gl.RGBA8, format: fake.gl.RGBA, type: fake.gl.UNSIGNED_BYTE };
    return { fake, geometry: new BoundedDocumentGeometry(fake.gl, formats, resources), replaced };
  }
  const entry = (layerId: string, width: number, height: number) => ({ layerId, source: true, mask: false, width, height });

  it('validates every target size with one drain and still reports a failed allocation', () => {
    const { fake, geometry } = setup();
    const plan = [entry('a', 100, 100), entry('b', 4000, 3000), entry('c', 300, 200)];
    fake.resetCounts();
    geometry.validateTargets(plan);
    expect(fake.state.getErrorCalls).toBe(1);
    fake.raiseOn('texImage2D', 1, OUT_OF_MEMORY);
    expect(() => geometry.validateTargets(plan)).toThrow(GeometryTextureAllocationError);
    expect(fake.state.pending.size).toBe(0);
  });

  function checkpoint(width: number, height: number, tileRows: number): GeometryCheckpoint {
    const tiles: RawTextureTileSnapshot[] = [];
    for (let y = 0; y < height; y += tileRows) {
      const rows = Math.min(tileRows, height - y);
      tiles.push({ role: 'resource-color', storage: 'rgba8', x: 0, y, width, height: rows, glY: height - y - rows,
        data: new Uint8Array(width * rows * 4).fill(255) });
    }
    const retained = {
      forEach: (write: (tile: RawTextureTileSnapshot) => void) => tiles.forEach(write),
      forEachAsync: async (write: (tile: RawTextureTileSnapshot) => void) => {
        for (const tile of tiles) { await Promise.resolve(); write(tile); }
      },
    };
    return [{ entry: entry('a', width, height), source: retained, mask: null }] as unknown as GeometryCheckpoint;
  }

  it('compares every tile of a checkpoint with one drain, and throws on a failed tile read', () => {
    const { fake, geometry } = setup(64, 512);
    const retained = checkpoint(64, 512, 64);
    fake.resetCounts();
    expect(geometry.matches(retained)).toBe(true);
    expect(fake.count('readPixels')).toBe(8);
    expect(fake.state.getErrorCalls).toBe(1);
    fake.raiseOn('readPixels', 3);
    expect(() => geometry.matches(retained)).toThrow('Geometry GPU readback failed.');
    fake.state.hooks.clear();
    fake.state.lost = true;
    expect(() => geometry.matches(retained)).toThrow('Geometry GPU readback failed.');
  });

  it('drains before each yield of the async comparison', async () => {
    const { fake, geometry } = setup(64, 512);
    fake.resetCounts();
    expect(await geometry.matchesAsync(checkpoint(64, 512, 64))).toBe(true);
    expect(fake.state.getErrorCalls).toBe(8);
  });

  it('transforms each layer with one drain before it is replaced, and replaces nothing after a failed draw', () => {
    const { fake, geometry, replaced } = setup();
    const work = {
      beforePlan: [entry('a', 1200, 1000), entry('b', 1200, 1000)],
      afterPlan: [entry('a', 1000, 1200), entry('b', 1000, 1200)],
      operation: { kind: 'rotate-90-cw' },
    } as never;
    fake.resetCounts();
    geometry.transformSync(work);
    expect(replaced).toEqual(['a', 'b']);
    expect(fake.state.getErrorCalls).toBe(2);

    replaced.length = 0;
    const back = {
      beforePlan: [entry('a', 1000, 1200), entry('b', 1000, 1200)],
      afterPlan: [entry('a', 1200, 1000), entry('b', 1200, 1000)],
      operation: { kind: 'rotate-90-ccw' },
    } as never;
    fake.raiseOn('drawArrays', 1);
    expect(() => geometry.transformSync(back)).toThrow('Geometry GPU draw failed.');
    expect(replaced).toEqual([]);
  });

  it('drains after every strip of the async transform, before the next yield', async () => {
    const { fake, geometry } = setup(1000, 5000);
    const work = {
      beforePlan: [entry('a', 1000, 5000)],
      afterPlan: [entry('a', 1000, 5000)],
      operation: { kind: 'flip-horizontal' },
    } as never;
    const atYield: number[] = [];
    fake.resetCounts();
    await geometry.transform(work, async () => { atYield.push(fake.state.getErrorCalls); });
    // Three 2048-row strips: no drain before the first yield, then one per finished strip.
    expect(atYield).toEqual([0, 1, 2]);
    expect(fake.state.getErrorCalls).toBe(3);
  });
});
