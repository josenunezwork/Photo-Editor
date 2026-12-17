import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { canonicalStableJson, sha256Bytes } from '@/lib/automation/core';
import { creativePartnerEditCoverageV1, digestCreativePartnerNativeFrameV1, creativePartnerMaskedFramesMatchV1, creativePartnerMaskedSampleBoundV1,
  creativePartnerProtectedFramesMatchV1, creativePartnerProtectionBindingsMatchV1, proveCreativePartnerMaskedGraphV1 } from './creativePartnerNativeProof';

describe('Creative Partner masked native arithmetic', () => {
  const frame = (value: number): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 1, height: 1,
    storage: 'rgba16f-float32', data: new Float32Array([value, value, value, 1]) });
  it.each([[-65504, 64992, 128], [-4, 3.96875, 128], [2 ** -24, 0, 128], [1.9990234375, 2, 128], [65504, 65504, 128]])(
    'bounds destination quantization without accepting material corruption (%s,%s,%s)', (outside, inside, mask) => {
      const expected = outside * (1 - mask / 255) + inside * mask / 255;
      const bound = creativePartnerMaskedSampleBoundV1(outside, inside, mask, 'rgba16f-float32');
      expect(Number.isFinite(bound)).toBe(true);
      expect(creativePartnerMaskedFramesMatchV1(frame(outside), frame(inside), frame(expected), new Uint8Array([mask]))).toBe(true);
      expect(creativePartnerMaskedFramesMatchV1(frame(outside), frame(inside), frame(expected + Math.max(bound * 4, 0.01)), new Uint8Array([mask]))).toBe(false);
    });
  it('keeps cancellation bounds tied to the destination and endpoints exact', () => {
    expect(creativePartnerMaskedSampleBoundV1(-65504, 64992, 128, 'rgba16f-float32')).toBeLessThan(0.1);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(-2), new Uint8Array([0]))).toBe(true);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(-1.999), new Uint8Array([0]))).toBe(false);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(4), new Uint8Array([255]))).toBe(true);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(4.001), new Uint8Array([255]))).toBe(false);
  });
  it.each([NaN, Infinity, -Infinity, 65505])('refuses non-native output %s', value => {
    expect(creativePartnerMaskedFramesMatchV1(frame(0), frame(1), frame(value), new Uint8Array([128]))).toBe(false);
  });
});

describe('Creative Partner frozen protection semantics', () => {
  const binding = { regionId: 'region', referenceBranchId: 'branch-4', referenceFrameId: 'cp-kept-frame-1', referenceGraphDigest: 'd'.repeat(64) };
  // The canonical draft sorts its keys; the live binding is built in semantic order.
  const canonical = JSON.parse(canonicalStableJson(binding, { maxDepth: 8, maxNodes: 64, maxStringCodeUnits: 4096, maxUtf8Bytes: 8192 })) as typeof binding;

  it('matches the same frozen reference whatever order its keys were serialized in', () => {
    expect(Object.keys(canonical)).not.toEqual(Object.keys(binding));
    expect(JSON.stringify(canonical)).not.toEqual(JSON.stringify(binding));
    expect(creativePartnerProtectionBindingsMatchV1(binding, canonical)).toBe(true);
    expect(creativePartnerProtectionBindingsMatchV1(null, null)).toBe(true);
  });
  it.each(['regionId', 'referenceBranchId', 'referenceFrameId', 'referenceGraphDigest'] as const)('refuses a binding naming another %s', field => {
    expect(creativePartnerProtectionBindingsMatchV1(binding, { ...canonical, [field]: 'other-value' })).toBe(false);
    expect(creativePartnerProtectionBindingsMatchV1(binding, null)).toBe(false);
    expect(creativePartnerProtectionBindingsMatchV1(null, canonical)).toBe(false);
  });

  const frame = (value: number): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 1, height: 1,
    storage: 'rgba8', data: Uint8Array.from([value, value, value, 255]) });
  it('reads protected coverage p as edit coverage 255 - p exactly once', () => {
    expect(creativePartnerEditCoverageV1(255)).toBe(0);
    expect(creativePartnerEditCoverageV1(0)).toBe(255);
    expect(creativePartnerEditCoverageV1(170)).toBe(85);
    for (const invalid of [-1, 256, 0.5, NaN]) expect(Number.isNaN(creativePartnerEditCoverageV1(invalid))).toBe(true);
  });
  it('holds the frozen reference exactly where edit coverage is zero', () => {
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(200), new Uint8Array([255]))).toBe(true);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(199), new Uint8Array([255]))).toBe(false);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(40), new Uint8Array([255]))).toBe(false);
  });
  it('preserves the edited stack exactly where the area is unprotected', () => {
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(40), new Uint8Array([0]))).toBe(true);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(41), new Uint8Array([0]))).toBe(false);
  });
  it('blends feathered protection toward the reference as coverage rises', () => {
    // Protected coverage p = 32 leaves edit coverage 223: reference * (1 - 223/255) + edited * 223/255.
    const expected = Math.round(200 * (32 / 255) + 40 * (223 / 255));
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(expected), new Uint8Array([32]))).toBe(true);
    // Reading p as the edit's coverage over the reference, rather than 255 - p, is a different appearance.
    expect(creativePartnerMaskedFramesMatchV1(frame(200), frame(40), frame(expected), new Uint8Array([32]))).toBe(false);
    // Exchanging the frozen reference for the edited stack is likewise a different appearance.
    expect(creativePartnerProtectedFramesMatchV1(frame(200), frame(40), frame(expected), new Uint8Array([32]))).toBe(false);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(expected + 8), new Uint8Array([32]))).toBe(false);
  });
});

describe('Creative Partner streamed native frame', () => {
  // Two tile columns and two tile rows exercise placement, not just a single full-frame read.
  const width = 300, height = 260;
  function harness(overrides: Partial<{ ticketWidth: number; ticketHeight: number; storage: string; unavailable: boolean;
    /** R106: rows the engine leaves unwritten on the read whose 1-based ordinal this names. */
    shortRowsOnRead: readonly [read: number, rows: number] }> = {}) {
    const data = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : (index * 37 + 11) % 251);
    const state = { opened: 0, released: 0, reads: 0, live: new Set<object>(), current: true, invalidations: 0 };
    /** Returns the pixels it wrote, exactly as the engine's readback reports its own issued rectangle. */
    const readTile = (tile: { x: number; glY: number; width: number; height: number }, target: Uint8Array | Float32Array, shortRows: number) => {
      if (!(target instanceof Uint8Array)) return false;
      const rows = tile.height - shortRows;
      for (let row = 0; row < rows; row++) {
        const from = ((tile.glY + row) * width + tile.x) * 4;
        target.set(data.subarray(from, from + tile.width * 4), row * tile.width * 4);
      }
      return tile.width * rows;
    };
    const renderer = {
      invalidate: () => { state.invalidations++; },
      openCreativeNativeCapture: async () => {
        if (overrides.unavailable) return null;
        state.opened++;
        const ticket = { token: Object.freeze({}), width: overrides.ticketWidth ?? width, height: overrides.ticketHeight ?? height,
          storage: overrides.storage ?? 'rgba8', retainedBytes: data.byteLength };
        state.live.add(ticket); return ticket;
      },
      readCreativeNativeCaptureTileInto: async (ticket: object, request: { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }) => {
        state.reads++;
        const short = overrides.shortRowsOnRead?.[0] === state.reads ? overrides.shortRowsOnRead[1] : 0;
        return state.live.has(ticket) && state.current && readTile(request.tile, request.target, short);
      },
      // MAGIC1 S2: the batched read is the same per-tile read, a tile row at a time.
      async readCreativeNativeCaptureTilesInto(ticket: object, request: { reads: readonly { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }[] }) {
        const written: number[] = [];
        for (const read of request.reads) {
          const value = await (this as unknown as { readCreativeNativeCaptureTileInto: (ticket: object, request: object) => Promise<number | false> })
            .readCreativeNativeCaptureTileInto(ticket, { ...request, tile: read.tile, target: read.target });
          if (value === false) return false;
          written.push(value);
        }
        return written;
      },
      creativeNativeCaptureIsCurrent: (ticket: object) => state.live.has(ticket) && state.current,
      releaseCreativeNativeCapture: (ticket: object) => { if (state.live.delete(ticket)) state.released++; },
    } as unknown as Compositor;
    const document = createDocument({ id: 'streamed', name: 'Streamed', width, height,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
    return { data, state, renderer,
      run: (isCurrent: () => boolean = () => true) => digestCreativePartnerNativeFrameV1({ renderer, document, width, height, storage: 'rgba8', isCurrent }) };
  }

  it('reproduces the whole-frame digest, hashing the examined frame natively at or below 3 MP', async () => {
    const h = harness(); const result = await h.run();
    expect(result?.nativeDigest).toBe(createHash('sha256').update(h.data).digest('hex'));
    expect(result?.nativeDigest).toBe(await sha256Bytes(h.data));
    expect(result?.examinedBytes).toBe(width * height * 4);
    expect(result?.tileCount).toBe(Math.ceil(width / 256) * Math.ceil(height / 256));
    // MAGIC1 S2: the assembled frame and WebCrypto's copy of it are both charged, plus one batch of tiles.
    expect(result!.reservedWorkingBytes).toBe(width * height * 4 * 2 + 2 * 256 * 256 * 4 + 1024);
    expect(h.state.opened).toBe(1); expect(h.state.released).toBe(1); expect(h.state.live.size).toBe(0);
  });
  it('streams the same digest without a full-resolution carrier when WebCrypto is unavailable', async () => {
    vi.stubGlobal('crypto', undefined);
    try {
      const h = harness(); const result = await h.run();
      expect(result?.nativeDigest).toBe(createHash('sha256').update(h.data).digest('hex'));
      // One strip plus one batch of tiles: bounded by the tile edge and never by frame height.
      expect(result!.reservedWorkingBytes).toBe(width * 256 * 4 + 2 * 256 * 256 * 4 + 1024);
    } finally { vi.unstubAllGlobals(); }
  });
  it('refuses and releases nothing when the capture lease is unavailable', async () => {
    const h = harness({ unavailable: true });
    expect(await h.run()).toBeNull(); expect(h.state.opened).toBe(0); expect(h.state.released).toBe(0);
  });
  it.each([['ticketWidth', { ticketWidth: width - 1 }], ['ticketHeight', { ticketHeight: height + 1 }], ['storage', { storage: 'rgba16f-float32' }]] as const)(
    'refuses a lease whose %s does not match the admitted source, and releases it', async (_field, override) => {
      const h = harness(override);
      expect(await h.run()).toBeNull(); expect(h.state.opened).toBe(1); expect(h.state.released).toBe(1); expect(h.state.live.size).toBe(0);
    });
  it('abandons the stream when currentness drops after the first tile read', async () => {
    const h = harness(); let current = true;
    const original = h.renderer.readCreativeNativeCaptureTileInto.bind(h.renderer);
    h.renderer.readCreativeNativeCaptureTileInto = async (ticket, request) => { const value = await original(ticket, request); current = false; return value; };
    expect(await h.run(() => current)).toBeNull();
    // MAGIC1 S2: the first batch is one tile row (two tiles here). The caller's complete check runs
    // after it, and the stream stops there: the second row is never read.
    expect(h.state.reads).toBe(2); expect(h.state.released).toBe(1); expect(h.state.live.size).toBe(0);
  });
  it('evaluates the caller\'s complete currentness check only where other work can interleave', async () => {
    const h = harness(); let calls = 0;
    expect((await h.run(() => { calls++; return true; }))?.nativeDigest).toBe(createHash('sha256').update(h.data).digest('hex'));
    // Two batches over four tiles and their per-tile and per-chunk checks, yet a handful of complete
    // checks: once on entry, after the lease opens, after each awaited batch and at completion.
    expect(calls).toBeGreaterThanOrEqual(5); expect(calls).toBeLessThanOrEqual(10);
  });
  it('refuses the frame when a native read writes fewer rows than the tile it accepted', async () => {
    // R106: the engine reports its own written count, so a short driver write reaches the digest short
    // and the completeness tally refuses it in production, exactly as the port's test double does.
    const h = harness({ shortRowsOnRead: [2, 1] });
    expect(await h.run()).toBeNull();
    expect(h.state.released).toBe(1); expect(h.state.live.size).toBe(0);
    // The honest whole-frame read over the same fake still produces the frame digest.
    const honest = harness(); expect((await honest.run())?.nativeDigest).toBe(await sha256Bytes(honest.data));
  });
  it('refuses before opening a lease when the caller is already stale', async () => {
    const h = harness(); expect(await h.run(() => false)).toBeNull(); expect(h.state.opened).toBe(0);
  });
  it('uses GPU capture reduction with zero CPU tile readbacks above 3 MP for local previews, while keeping model-path streaming intact', async () => {
    const bigW = 2000, bigH = 1600;
    let cpuTileReads = 0, gpuReductions = 0, released = 0;
    const live = new Set<object>();
    const gpuDigest = '9'.repeat(64);
    const renderer = {
      invalidate: () => undefined,
      openCreativeNativeCapture: async () => {
        const ticket = { token: Object.freeze({}), width: bigW, height: bigH, storage: 'rgba16f-float32' as const, retainedBytes: bigW * bigH * 8 };
        live.add(ticket);
        return ticket;
      },
      reduceCreativeNativeCapture: async (ticket: object) => {
        gpuReductions += 1;
        if (!live.has(ticket)) return null;
        return {
          nativeDigest: gpuDigest,
          examinedBytes: bigW * bigH * 16,
          examinedChannels: bigW * bigH * 4,
          tileCount: 2,
          reservedWorkingBytes: 32_768,
        };
      },
      readCreativeNativeCaptureTileInto: async () => { cpuTileReads += 1; return false; },
      readCreativeNativeCaptureTilesInto: async () => { cpuTileReads += 1; return false; },
      creativeNativeCaptureIsCurrent: (ticket: object) => live.has(ticket),
      releaseCreativeNativeCapture: (ticket: object) => { if (live.delete(ticket)) released += 1; },
    } as unknown as Compositor;
    const document = createDocument({
      id: 'big-local',
      name: 'Big Local',
      width: bigW,
      height: bigH,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: bigW, height: bigH })],
      activeLayerId: 'base',
    });

    const local = await digestCreativePartnerNativeFrameV1({
      renderer,
      document,
      width: bigW,
      height: bigH,
      storage: 'rgba16f-float32',
      localPreview: true,
      isCurrent: () => true,
    });
    expect(local?.nativeDigest).toBe(gpuDigest);
    expect(gpuReductions).toBe(1);
    expect(cpuTileReads).toBe(0);
    expect(released).toBe(1);
    expect(live.size).toBe(0);

    // Without localPreview, model-path frames still go through the tile readback path.
    const nonLocal = await digestCreativePartnerNativeFrameV1({
      renderer,
      document,
      width: bigW,
      height: bigH,
      storage: 'rgba16f-float32',
      isCurrent: () => true,
    });
    expect(nonLocal).toBeNull();
    expect(gpuReductions).toBe(1);
    expect(cpuTileReads).toBeGreaterThan(0);
    expect(released).toBe(2);
  });
  it.each([
    { photo: 'opaque', strict: true, mostAlpha: 1, pixel: 255, tiles: false, seeThrough: false },
    { photo: 'partly hidden', strict: false, mostAlpha: 1, pixel: 255, tiles: false, seeThrough: true },
    { photo: 'nearly empty with one visible spot', strict: false, mostAlpha: 0, pixel: 16, tiles: true, seeThrough: true },
    { photo: 'too faint to see', strict: false, mostAlpha: 15 / 255, pixel: 15, tiles: true, seeThrough: null },
  ])('decides how visible a large $photo photo is from every pixel, not from block averages', async ({ strict, mostAlpha, pixel, tiles, seeThrough }) => {
    const width = 2000, height = 1600; let tileReads = 0; const live = new Set<object>();
    const renderer = {
      invalidate: () => undefined,
      openCreativeNativeCapture: async () => { const ticket = { token: {}, width, height, storage: 'rgba8', retainedBytes: width * height * 4 }; live.add(ticket); return ticket; },
      reduceCreativeNativeCapture: async (_ticket: object, input: { allowTranslucent?: boolean }) => input.allowTranslucent || strict
        ? { nativeDigest: '9'.repeat(64), examinedBytes: 1, examinedChannels: 1, tileCount: 1, reservedWorkingBytes: 1, mostAlpha } : null,
      readCreativeNativeCaptureTilesInto: async (_ticket: object, request: { reads: readonly { tile: { glY: number; x: number; width: number; height: number }; target: Uint8Array }[] }) => request.reads.map(({ tile, target }) => {
        tileReads += 1; target.fill(0, 0, tile.width * tile.height * 4);
        if (tile.x === 0 && tile.glY === 0) target[3] = pixel;
        return tile.width * tile.height;
      }),
      readCreativeNativeCaptureTileInto: async () => false,
      creativeNativeCaptureIsCurrent: (ticket: object) => live.has(ticket), releaseCreativeNativeCapture: (ticket: object) => { live.delete(ticket); },
    } as unknown as Compositor;
    const result = await digestCreativePartnerNativeFrameV1({ renderer, width, height, storage: 'rgba8', localPreview: true, allowTranslucent: true, requireVisibleAlpha: true, isCurrent: () => true,
      document: createDocument({ id: 'd', name: 'D', width, height, layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' }) });
    expect(result?.seeThrough ?? null).toBe(seeThrough);
    if (seeThrough !== null) expect(result?.nativeDigest).toBe('9'.repeat(64));
    expect(tileReads > 0).toBe(tiles); expect(live.size).toBe(0);
  });
});

/**
 * A frozen-protection graph whose retained reference, installed carrier and freeze-time digest all
 * describe the same appearance. Two rows of two pixels: edit coverage is exactly zero in column 0
 * (the candidate must equal the frozen reference) and exactly full in column 1 (it must equal the
 * edited stack underneath), so the oracle has one exact endpoint of each kind.
 */
async function protectionFixture() {
  const width = 2, height = 2;
  const source = createDocument({ id: 'protected-document', name: 'Protected', width, height,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
  const protectionLayer = { ...structuredClone(source.layers[0]!), id: 'protection-layer', name: 'Frozen reference',
    hasMask: true, maskEnabled: true, maskLinked: true, opacity: 1, effects: [] };
  const document = { ...source, layers: [...source.layers, protectionLayer] };
  const snapshot = (values: readonly number[]): RawTextureSnapshot => ({ version: 1, role: 'resource-color',
    origin: 'webgl-lower-left', width, height, storage: 'rgba8', data: Uint8Array.from(values.flatMap(v => [v, v, v, 255])) });
  // Protection coverage 255 in column 0, 0 in column 1; edit coverage is its complement.
  const alpha8 = new Uint8Array([255, 0, 255, 0]);
  const region = { ...creativeAssignmentRegionFixtureV1(), width, height,
    source: { ...creativeAssignmentRegionFixtureV1().source, width, height }, maskDigest: reviewedSelectionAlpha8DigestV1(width, height, alpha8)! };
  const reference = snapshot([10, 20, 30, 40]);
  const edited = snapshot([110, 120, 130, 140]);
  const candidate = snapshot([10, 120, 30, 140]);
  const binding = { regionId: region.regionId, referenceBranchId: 'frozen-branch', referenceFrameId: 'frozen-frame', referenceGraphDigest: 'c'.repeat(64) };
  // The installed carrier is built from the retained reference, so it shares its bytes exactly.
  const installed = reference;
  const renderer = { deepColorReadbackSupported: () => false, invalidate: () => undefined,
    resources: { getMask: () => ({ width, height }) },
    captureCreativeNativeSnapshot: (d: typeof document, sourceId?: string) => sourceId ? installed : d.layers.length === 2 ? candidate : edited } as unknown as Compositor;
  const compiled: CreativeAssignmentCompiledV1 = { code: 'compiled', strategy: 'masked-adjustment-v1', proofStages: [], document,
    resourcePlan: [{ kind: 'frozen-reference', targetLayerId: protectionLayer.id, regionId: region.regionId,
      referenceBranchId: binding.referenceBranchId, referenceFrameId: binding.referenceFrameId, referenceGraphDigest: binding.referenceGraphDigest }],
    affectedEffectIds: [], affectedLayerIds: ['base', protectionLayer.id], nativeNodeCount: 0,
    proofRequirements: ['whole-photo-exact', 'preserve-complement'] };
  const draft: CreativeAssignmentDraftV1 = { assignmentId: 'assignment', branchId: 'candidate', parentBranchId: 'parent', intentRevision: 1,
    sourceDigest: 'a'.repeat(64), graphDigest: 'b'.repeat(64),
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [region], protection: binding } };
  const referenceDigest = await sha256Bytes(new Uint8Array(reference.data.buffer, reference.data.byteOffset, reference.data.byteLength));
  return { reference, candidate, referenceDigest, input: { renderer, sourceDocument: source, compiled, draft, masks: [{ region, alpha8 }],
    protection: { binding, pixels: reference, referenceDigest }, isCurrent: () => true } };
}

describe('Creative Partner frozen protection proves an independently retained reference', () => {
  it('proves the protected stage against the reference the freeze inspected', async () => {
    const f = await protectionFixture();
    const proof = await proveCreativePartnerMaskedGraphV1(f.input);
    expect(proof?.kinds).toEqual(['whole-photo-exact', 'preserve-complement', 'protected-reference']);
  });

  it('refuses reference bytes altered after the freeze, even when the installed carrier agrees', async () => {
    // The M4 scenario: darken the frozen reference after `freezeProtection`'s own digest check, before
    // the carrier is installed and composited. The installed carrier, the retained reference and the
    // published composite then all carry the same altered appearance, so every self-consistent check
    // still agrees. Only the independently retained freeze-time digest catches it.
    const f = await protectionFixture();
    for (let index = 0; index < f.reference.data.length; index++) if (index % 4 !== 3) f.reference.data[index] = f.reference.data[index]! - 3;
    for (const pixel of [0, 2]) for (let channel = 0; channel < 3; channel++) f.candidate.data[pixel * 4 + channel] = f.candidate.data[pixel * 4 + channel]! - 3;
    const installed = f.input.renderer.captureCreativeNativeSnapshot(f.input.compiled.document, 'protection-layer');
    expect(installed?.data).toEqual(f.input.protection.pixels.data); // Self-consistency survives the corruption.
    // Every non-digest protection check still agrees with the altered appearance.
    expect(creativePartnerProtectedFramesMatchV1(f.input.renderer.captureCreativeNativeSnapshot({ ...f.input.compiled.document,
      layers: f.input.compiled.document.layers.slice(0, -1) })!, f.reference, f.candidate, f.input.masks[0]!.alpha8)).toBe(true);
    expect(await proveCreativePartnerMaskedGraphV1(f.input)).toBeNull();
  });

  it('refuses a freeze-time digest that does not describe the retained reference', async () => {
    const f = await protectionFixture();
    expect(await proveCreativePartnerMaskedGraphV1({ ...f.input,
      protection: { ...f.input.protection, referenceDigest: 'd'.repeat(64) } })).toBeNull();
  });

  /**
   * R90. `proveCreativePartnerNativeGraphV1` — the raster carrier's own prover — is gone with the
   * strategy it proved, so this is now the only native prover. A compiled graph naming any other
   * strategy is refused rather than proved by the wrong oracle: the carrier shape's preservation
   * question ("does the complement match a frozen full frame?") is not the masked stage equation.
   */
  it('refuses a compiled graph naming the retired raster-carrier strategy', async () => {
    const f = await protectionFixture();
    const compiled = { ...f.input.compiled, strategy: 'raster-carrier-v1' as unknown as typeof f.input.compiled.strategy };
    expect(await proveCreativePartnerMaskedGraphV1({ ...f.input, compiled })).toBeNull();
  });
});
