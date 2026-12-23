import { describe, expect, it } from 'vitest';
import type {
  Layer,
  LayerProgram,
  MatteExpr,
  MatteWriteScope,
  PartAtlas,
  PartAtlasPartMeta,
  PartRef,
  PixelRect,
  Source,
} from './layerProgramTypes';
import { markCollarProtectedParts } from './markCollarRepair';
import { projectWriteScope } from './matteExpr';
import { excludeBevelPerson, admitsDonorBevelRim, admitBevelRim, projectBevelRimToNative, layerWriteScope, paidMarkWriteScope, paidZoneWriteScope, protectedMarkWriteScope, reliableEdgeProtectedMask, withContainmentFence } from './matteWriteScope';

interface SyntheticPart {
  readonly id: string;
  readonly kind: string;
  readonly rect: PixelRect;
  readonly edgeProtected?: boolean;
  readonly reliable?: boolean;
  readonly missingMask?: boolean;
  readonly objectFind?: true;
  /** The finder's own answer, where the target was grown past it. */
  readonly found?: PixelRect;
  readonly label?: string;
}

function rectMask(width: number, height: number, rect: PixelRect): Uint8Array {
  const mask = new Uint8Array(width * height);
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  for (let y = y0; y < y1; y++) {
    mask.fill(255, y * width + x0, y * width + x1);
  }
  return mask;
}

function makeSyntheticAtlas(
  working: { width: number; height: number },
  parts: readonly SyntheticPart[],
  native: { width: number; height: number } = working,
): PartAtlas {
  const masks = new Map<string, Uint8Array>();
  const meta = new Map<string, PartAtlasPartMeta>();
  const unreliable = new Set<string>();
  const missing = new Set<string>();
  const edgeProtected: string[] = [];

  for (const part of parts) {
    const mask = rectMask(working.width, working.height, part.rect);
    masks.set(part.id, mask);
    if (part.reliable === false) unreliable.add(part.id);
    if (part.missingMask) missing.add(part.id);
    if (part.edgeProtected) edgeProtected.push(part.id);
    const pixels = part.rect.width * part.rect.height;
    meta.set(part.id, {
      id: part.id,
      kind: part.kind,
      label: part.label ?? part.id,
      box: {
        left: Math.round((part.rect.x / working.width) * 10000),
        top: Math.round((part.rect.y / working.height) * 10000),
        right: Math.round(((part.rect.x + part.rect.width) / working.width) * 10000),
        bottom: Math.round(((part.rect.y + part.rect.height) / working.height) * 10000),
      },
      coverage: pixels / (working.width * working.height),
      dominantRgb: [120, 120, 120],
      reliable: part.reliable !== false,
      ...(part.objectFind ? { objectFind: part.objectFind } : {}),
    });
  }

  const resolveId = (ref: PartRef) => ('part' in ref ? ref.part : `pick-${ref.pick}`);

  return {
    workingSize: working,
    nativeSize: native,
    getMask(ref, grid, roi) {
      const id = resolveId(ref);
      if (missing.has(id)) return null;
      const base = masks.get(id);
      if (!base) return null;
      const targetSize = grid === 'working' ? working : native;
      const crop = roi ?? { x: 0, y: 0, width: targetSize.width, height: targetSize.height };
      if (grid === 'working' && crop.x === 0 && crop.y === 0
        && crop.width === working.width && crop.height === working.height) {
        return base.slice();
      }
      return projectWriteScope(base, working, targetSize, crop);
    },
    getFoundMask: ref => {
      const part = parts.find(entry => entry.id === resolveId(ref));
      return part?.objectFind ? rectMask(working.width, working.height, part.found ?? part.rect) : null;
    },
    isReliable: ref => !unreliable.has(resolveId(ref)) && masks.has(resolveId(ref)),
    listPicks: () => [],
    listParts: () => parts.map(part => part.id),
    listEdgeProtectedParts: () => edgeProtected,
    getPartMeta: ref => meta.get(resolveId(ref)) ?? null,
    listPartMeta: () => [...meta.values()],
  };
}

function makeProgram(
  source: Source,
  options?: { protect?: MatteExpr; over?: Layer },
): { program: LayerProgram; layer: Extract<Layer, { kind: 'patch' }> } {
  const layer: Extract<Layer, { kind: 'patch' }> = {
    id: 'remove',
    kind: 'patch',
    where: { part: 'mark' },
    ...(options?.protect ? { protect: options.protect } : {}),
    ...(options?.over ? { over: options.over.id } : {}),
    source,
    detail: 'none',
  };
  const pre: Layer[] = options?.over ? [options.over, layer] : [layer];
  const program: LayerProgram = {
    programId: 'host-scope-test',
    sourceSha256: 'a'.repeat(64),
    steerEpoch: 0,
    intent: [{ id: 'i1', layerId: layer.id, say: 'Remove the mark.' }],
    queries: [],
    pre,
    reframe: null,
    post: [],
    attempts: [],
  };
  return { program, layer };
}

function pixelAt(allowed: Uint8Array, roi: PixelRect, x: number, y: number): number {
  return allowed[(y - roi.y) * roi.width + (x - roi.x)]!;
}

describe('protectedMarkWriteScope and layerWriteScope host-surface admission', () => {
  const working = { width: 100, height: 100 };
  const fullRoi: PixelRect = { x: 0, y: 0, width: 100, height: 100 };

  it('(a) leaves host product P writable when 85% of a straddling mark overlaps P on op:remove-mark', () => {
    // Mark is 40x25 = 1000 px at x=[10..50), y=[10..35).
    // Product P covers x=[10..44), y=[0..100): overlap = 34x25 = 850 px (85% of mark, >= max(64, 250)).
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
    ]);
    const { program, layer } = makeProgram({ op: 'remove-mark', params: {} });
    const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where);
    expect(scope).toBeDefined();
    const allowed = scope!('working', fullRoi);

    // Interior of mark on product P is writable, and backdrop portion of mark is writable.
    expect(pixelAt(allowed, fullRoi, 20, 20)).toBe(255);
    expect(pixelAt(allowed, fullRoi, 46, 20)).toBe(255);
    // Product outside mark remains non-writable.
    expect(pixelAt(allowed, fullRoi, 20, 60)).toBe(0);
    // Direct protectedMarkWriteScope without opt-in still subtracts P.
    const defaultProtected = protectedMarkWriteScope({ part: 'mark' }, atlas);
    expect(defaultProtected).toBeDefined();
    expect(pixelAt(defaultProtected!('working', fullRoi), fullRoi, 20, 20)).toBe(0);
    // Direct protectedMarkWriteScope with opt-in admits P.
    const admitted = protectedMarkWriteScope({ part: 'mark' }, atlas, false, { admitHostSurface: true });
    expect(admitted).toBeUndefined();
  });

  it('also admits product-subpart and op:remove-corner-mark when straddling >= max(64 px, 25%)', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'door', kind: 'product-subpart', rect: { x: 10, y: 0, width: 34, height: 100 } },
    ]);
    const { program, layer } = makeProgram({ op: 'remove-corner-mark', params: { corner: 'bottom-right' } });
    const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!;
    const allowed = scope('working', fullRoi);
    expect(pixelAt(allowed, fullRoi, 20, 20)).toBe(255);
    expect(pixelAt(allowed, fullRoi, 46, 20)).toBe(255);
  });

  it('(b) keeps product P subtracted when a backdrop mark bleeds only 10% onto P', () => {
    // Mark is 40x25 = 1000 px at x=[10..50), y=[10..35).
    // Product P covers x=[10..14), y=[0..100): overlap = 4x25 = 100 px (10% < 25%).
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 4, height: 100 } },
    ]);
    const { program, layer } = makeProgram({ op: 'remove-mark', params: {} });
    const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!;
    const allowed = scope('working', fullRoi);

    // Every pixel on product P is subtracted; backdrop portion remains writable.
    for (let y = 10; y < 35; y++) {
      for (let x = 10; x < 14; x++) {
        expect(pixelAt(allowed, fullRoi, x, y)).toBe(0);
      }
    }
    expect(pixelAt(allowed, fullRoi, 30, 20)).toBe(255);
  });

  it('enforces exact max(64 px, 25%) threshold boundaries on working pixels', () => {
    // Case 1: small mark of 100 px (10x10). 25% is 25 px, so the 64 px floor governs.
    // Overlap of 63 px (not admitted) vs 64 px (admitted).
    const small63 = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 0, y: 0, width: 10, height: 10 } },
      // 9x7 = 63 px overlap
      { id: 'product', kind: 'product', rect: { x: 0, y: 0, width: 9, height: 7 } },
    ]);
    expect(protectedMarkWriteScope({ part: 'mark' }, small63, false, { admitHostSurface: true })).toBeDefined();

    const small64 = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 0, y: 0, width: 10, height: 10 } },
      // 8x8 = 64 px overlap
      { id: 'product', kind: 'product', rect: { x: 0, y: 0, width: 8, height: 8 } },
    ]);
    expect(protectedMarkWriteScope({ part: 'mark' }, small64, false, { admitHostSurface: true })).toBeUndefined();

    // Case 2: larger mark of 1000 px (40x25). 25% is 250 px, which exceeds 64 px.
    // 240 px (24%) stays subtracted; 250 px (25%) is admitted.
    const large24 = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 0, y: 0, width: 40, height: 25 } },
      // 10x24 = 240 px overlap
      { id: 'product', kind: 'product', rect: { x: 0, y: 0, width: 10, height: 24 } },
    ]);
    expect(protectedMarkWriteScope({ part: 'mark' }, large24, false, { admitHostSurface: true })).toBeDefined();

    const large25 = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 0, y: 0, width: 40, height: 25 } },
      // 10x25 = 250 px overlap
      { id: 'product', kind: 'product', rect: { x: 0, y: 0, width: 10, height: 25 } },
    ]);
    expect(protectedMarkWriteScope({ part: 'mark' }, large25, false, { admitHostSurface: true })).toBeUndefined();
  });

  it('(c) keeps hardware, label, person, and edge-protected parts inside the target subtracted', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
      { id: 'lock', kind: 'hardware', rect: { x: 15, y: 15, width: 6, height: 6 }, edgeProtected: true },
      { id: 'badge', kind: 'label', rect: { x: 25, y: 15, width: 6, height: 6 }, edgeProtected: true },
      { id: 'hand', kind: 'person', rect: { x: 34, y: 15, width: 6, height: 6 }, edgeProtected: true },
    ]);
    const { program, layer } = makeProgram({ op: 'remove-mark', params: {} });
    const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!;
    const allowed = scope('working', fullRoi);

    // Host product outside protected detail is writable.
    expect(pixelAt(allowed, fullRoi, 12, 12)).toBe(255);
    // Hardware, label, and person inside the mark stay subtracted.
    expect(pixelAt(allowed, fullRoi, 17, 17)).toBe(0);
    expect(pixelAt(allowed, fullRoi, 27, 17)).toBe(0);
    expect(pixelAt(allowed, fullRoi, 36, 17)).toBe(0);
  });

  it('(d) keeps a second, disjoint or barely grazing product subtracted', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      // Host product P1 covers 80% of mark: x=[10..42).
      { id: 'product-host', kind: 'product', rect: { x: 10, y: 0, width: 32, height: 100 } },
      // Second product P2 is disjoint (starts at x=60) and a third product P3 grazes 2 columns (5% = 50 px).
      { id: 'product-disjoint', kind: 'product', rect: { x: 60, y: 0, width: 30, height: 100 } },
      { id: 'product-grazing', kind: 'product', rect: { x: 48, y: 0, width: 10, height: 100 } },
    ]);
    const protectedScope = protectedMarkWriteScope({ part: 'mark' }, atlas, false, { admitHostSurface: true })!;
    const allowedProtected = protectedScope('working', fullRoi);

    expect(pixelAt(allowedProtected, fullRoi, 20, 20)).toBe(255);
    expect(pixelAt(allowedProtected, fullRoi, 70, 20)).toBe(0);
    expect(pixelAt(allowedProtected, fullRoi, 49, 20)).toBe(0);

    const { program, layer } = makeProgram({ op: 'remove-mark', params: {} });
    const allowed = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!('working', fullRoi);
    expect(pixelAt(allowed, fullRoi, 20, 20)).toBe(255);
    expect(pixelAt(allowed, fullRoi, 45, 20)).toBe(255);
    expect(pixelAt(allowed, fullRoi, 49, 20)).toBe(0);
    expect(pixelAt(allowed, fullRoi, 70, 20)).toBe(0);
  });

  it('(e) keeps inpaint:lama, inpaint:donor, and markCollarProtectedParts unchanged', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
    ]);

    for (const source of [{ inpaint: 'lama' }, { inpaint: 'donor' }, { fill: 'match-ring' }] as const) {
      const { program, layer } = makeProgram(source);
      const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!;
      const allowed = scope('working', fullRoi);
      // Product P stays subtracted on non-remove-mark sources.
      expect(pixelAt(allowed, fullRoi, 20, 20)).toBe(0);
      // Backdrop portion of mark stays writable.
      expect(pixelAt(allowed, fullRoi, 46, 20)).toBe(255);
    }

    // markCollarProtectedParts keeps product P excluded even on a remove-mark layer.
    const { layer: removeLayer } = makeProgram({ op: 'remove-mark', params: {} });
    const collarExcluded = markCollarProtectedParts(removeLayer, atlas, 'working', fullRoi)!;
    expect(pixelAt(collarExcluded, fullRoi, 20, 20)).toBe(255);
    expect(pixelAt(collarExcluded, fullRoi, 46, 20)).toBe(0);
  });

  it('(f) produces matching working and native-roi scopes on straddling marks and protected detail', () => {
    const native = { width: 200, height: 200 };
    const nativeRoi: PixelRect = { x: 0, y: 0, width: 200, height: 200 };
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
      { id: 'lock', kind: 'hardware', rect: { x: 15, y: 15, width: 6, height: 6 }, edgeProtected: true },
      { id: 'neighbor', kind: 'product', rect: { x: 48, y: 0, width: 10, height: 100 } },
    ], native);

    const { program, layer } = makeProgram({ op: 'remove-mark', params: {} });
    const scope = layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!;
    const workAllowed = scope('working', fullRoi);
    const nativeAllowed = scope('native-roi', nativeRoi);

    for (let ny = 0; ny < native.height; ny++) {
      for (let nx = 0; nx < native.width; nx++) {
        const wx = Math.floor(nx / 2);
        const wy = Math.floor(ny / 2);
        expect(pixelAt(nativeAllowed, nativeRoi, nx, ny)).toBe(pixelAt(workAllowed, fullRoi, wx, wy));
      }
    }
    // Sanity-check key points at native resolution (2x).
    expect(pixelAt(nativeAllowed, nativeRoi, 24, 24)).toBe(255);
    expect(pixelAt(nativeAllowed, nativeRoi, 34, 34)).toBe(0);
    expect(pixelAt(nativeAllowed, nativeRoi, 97, 40)).toBe(0);
  });

  it('(g) admits the paid host surface while excluding protected detail', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
      { id: 'lock', kind: 'hardware', rect: { x: 15, y: 15, width: 6, height: 6 }, edgeProtected: true },
    ]);
    const permission = { alpha: rectMask(100, 100, { x: 5, y: 5, width: 90, height: 90 }), size: working };

    // Test both a generative layer and a remove-mark layer passed into paidMarkWriteScope.
    for (const source of [
      { generative: { prompt: 'Remove the mark.', refs: [] } },
      { op: 'remove-mark', params: {} },
    ] as const) {
      const { program, layer } = makeProgram(source);
      const paid = paidMarkWriteScope(program, layer, atlas, [permission])('working', fullRoi);
      expect(pixelAt(paid, fullRoi, 24, 20)).toBe(255);
      expect(pixelAt(paid, fullRoi, 17, 17)).toBe(0);
      expect(pixelAt(paid, fullRoi, 46, 20)).toBe(255);
    }
  });

  it('fails closed on missing edge-protected masks even when admitHostSurface is true', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
      { id: 'lock', kind: 'hardware', rect: { x: 15, y: 15, width: 6, height: 6 }, edgeProtected: true, missingMask: true },
    ]);
    const scope = protectedMarkWriteScope({ part: 'mark' }, atlas, true, { admitHostSurface: true })!;
    const allowed = scope('working', fullRoi);
    expect(allowed.some(Boolean)).toBe(false);
  });

  it('keeps explicit layer.protect and ancestor non-remove-mark bounds enforced', () => {
    const atlas = makeSyntheticAtlas(working, [
      { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
      { id: 'product', kind: 'product', rect: { x: 10, y: 0, width: 34, height: 100 } },
    ]);

    // Explicit layer.protect on product still excludes P.
    const protectedCase = makeProgram({ op: 'remove-mark', params: {} }, { protect: { part: 'product' } });
    const protectedAllowed = layerWriteScope(
      protectedCase.program, protectedCase.layer, {}, atlas, undefined, protectedCase.layer.where,
    )!('working', fullRoi);
    expect(pixelAt(protectedAllowed, fullRoi, 20, 20)).toBe(0);

    // Touch-up remove-mark over a remove-mark ancestor keeps P writable.
    const rmAncestor: Layer = {
      id: 'base', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none',
    };
    const rmOverRm = makeProgram({ op: 'remove-mark', params: {} }, { over: rmAncestor });
    const rmOverRmAllowed = layerWriteScope(
      rmOverRm.program, rmOverRm.layer, {}, atlas, undefined, rmOverRm.layer.where,
    )!('working', fullRoi);
    expect(pixelAt(rmOverRmAllowed, fullRoi, 20, 20)).toBe(255);

    // Touch-up remove-mark over an inpaint:lama ancestor cannot widen onto P.
    const lamaAncestor: Layer = {
      id: 'base', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'lama' }, detail: 'none',
    };
    const rmOverLama = makeProgram({ op: 'remove-mark', params: {} }, { over: lamaAncestor });
    const rmOverLamaAllowed = layerWriteScope(
      rmOverLama.program, rmOverLama.layer, {}, atlas, undefined, rmOverLama.layer.where,
    )!('working', fullRoi);
    expect(pixelAt(rmOverLamaAllowed, fullRoi, 20, 20)).toBe(0);
  });
});


describe('paid detail classification', () => {
  it('defers only reliable edge detail and fails closed when its mask is missing', () => {
    const size = { width: 100, height: 100 };
    const roi = { x: 0, y: 0, ...size };
    for (const missingMask of [false, true]) {
      const atlas = makeSyntheticAtlas(size, [
        { id: 'mark', kind: 'mark', rect: { x: 10, y: 10, width: 40, height: 25 } },
        { id: 'digit', kind: 'hardware', rect: { x: 20, y: 20, width: 4, height: 4 }, edgeProtected: true, missingMask },
      ]);
      const mask = reliableEdgeProtectedMask({ part: 'mark' }, atlas, roi);
      if (missingMask) expect(mask).toBeNull();
      else { expect(mask?.[20 * 100 + 20]).toBe(255); expect(mask?.[10 * 100 + 10]).toBe(0); }
    }
  });
});


it.each([1, 4, 3.25])('protects enclosed corner artwork and touching detail with native scale %s', scale => {
  const size = { width: 40, height: 40 }, native = { width: 40 * scale, height: 40 * scale };
  const full = { x: 0, y: 0, ...size };
  const ref = { part: 'corner-mark:bottom-right' };
  const ink = rectMask(40, 40, { x: 20, y: 20, width: 12, height: 12 });
  for (let y = 23; y < 29; y++) ink.fill(0, y * 40 + 23, y * 40 + 29);
  const base = makeSyntheticAtlas(size, [
    { id: 'backdrop', kind: 'backdrop', rect: full },
    { id: ref.part, kind: 'logo', rect: { x: 16, y: 16, width: 22, height: 22 }, edgeProtected: true },
    { id: 'handle', kind: 'hardware', rect: { x: 32, y: 24, width: 2, height: 3 }, edgeProtected: true },
  ], native);
  const atlas: PartAtlas = { ...base, getMarkCore: () => ink };
  const target = { part: 'backdrop' };
  const mask = reliableEdgeProtectedMask(target, atlas, full)!;
  expect(mask[25 * 40 + 25]).toBe(255);
  expect(mask[17 * 40 + 17]).toBe(0);
  expect(mask[25 * 40 + 32]).toBe(255);
  const scope = protectedMarkWriteScope(target, atlas, true)!;
  const roi = { x: Math.floor(25 * scale), y: Math.floor(23 * scale), width: Math.floor(12 * scale), height: Math.floor(10 * scale) };
  const allowed = scope('native-roi', roi)!;
  const expected = projectWriteScope(mask.map(v => v ? 0 : 255), size, native, roi);
  expect(allowed).toEqual(expected);
  expect(allowed[0]).toBe(0);
  expect(allowed.some(v => v === 255)).toBe(true);
});


describe('proven bevel write admission', () => {
  it('admits only exterior band pixels with full exclusion permission', () => {
    const limit = Uint8Array.of(255, 0, 0, 0, 0, 0);
    const bevel = new Uint8Array(6).fill(255);
    const authored = Uint8Array.of(255, 0, 0, 0, 1, 0);
    const band = Uint8Array.of(0, 255, 255, 255, 255, 0);
    const exclusions = Uint8Array.of(255, 255, 0, 128, 255, 255);
    expect([...admitBevelRim(limit, bevel, authored, band, exclusions)]).toEqual([255, 255, 0, 0, 0, 0]);
    expect([...limit]).toEqual([255, 0, 0, 0, 0, 0]);
    expect(admitBevelRim(limit, bevel, authored, band, new Uint8Array(6))).toBe(limit);
    expect(admitBevelRim(limit, bevel.subarray(1), authored, band, exclusions)).toBe(limit);
  });

  it('projects only the working rim coverage at 3x and fractional native scales', () => {
    const roi = { x: 1, y: 1, width: 2, height: 2 };
    const rim = Uint8Array.of(255, 0, 0, 255);
    const size = { width: 4, height: 4 };
    const nativeRoi = { x: 0, y: 0, width: 12, height: 12 };
    const projected = projectBevelRimToNative(rim, roi, size, nativeRoi, nativeRoi);
    expect(projected.filter(Boolean)).toHaveLength(18);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      expect(projected[y * 12 + x]).toBe((x >= 3 && x < 6 && y >= 3 && y < 6)
        || (x >= 6 && x < 9 && y >= 6 && y < 9) ? 255 : 0);
    }
    expect(projectBevelRimToNative(rim, roi, size, roi, size)).toEqual(rim);
    const fractional = { x: 0, y: 0, width: 6, height: 6 };
    expect(projectBevelRimToNative(rim, roi, size, fractional, fractional).filter(Boolean)).toHaveLength(5);
    expect(projectBevelRimToNative(rim.subarray(1), roi, size, nativeRoi, nativeRoi).some(Boolean)).toBe(false);
  });

  it('omits only the exact mark bound and preserves protected parts, protect and permission at both grids', () => {
    const size = { width: 20, height: 20 };
    const atlas = makeSyntheticAtlas(size, [
      { id: 'mark', kind: 'mark', rect: { x: 7, y: 7, width: 6, height: 6 } },
      { id: 'product', kind: 'product', rect: { x: 0, y: 0, width: 20, height: 20 } },
      { id: 'lock', kind: 'hardware', edgeProtected: true, rect: { x: 5, y: 5, width: 2, height: 10 } },
      { id: 'seam', kind: 'product-subpart', rect: { x: 10, y: 0, width: 3, height: 20 } },
    ], { width: 60, height: 60 });
    const { layer, program } = makeProgram({ inpaint: 'donor' }, { protect: { part: 'seam' } });
    const permission = new Uint8Array(400).fill(255);
    permission[5 * 20 + 8] = 0;
    const beforePaid = paidMarkWriteScope(program, layer, atlas, [{ alpha: permission, size }]);
    const exclusions = layerWriteScope(program, layer, {}, atlas, { alpha: permission, size }, layer.where, { includeMark: false })!;
    for (const scale of [1, 3]) {
      const grid = scale === 1 ? 'working' : 'native-roi';
      const roi = { x: 0, y: 0, width: 20 * scale, height: 20 * scale };
      const allowed = exclusions(grid, roi);
      expect(pixelAt(allowed, roi, 8 * scale, 6 * scale)).toBe(255);
      expect(pixelAt(allowed, roi, 6 * scale, 8 * scale)).toBe(0);
      expect(pixelAt(allowed, roi, 11 * scale, 6 * scale)).toBe(0);
      expect(pixelAt(allowed, roi, 8 * scale, 5 * scale)).toBe(0);
      expect(beforePaid(grid, roi).filter(Boolean)).toHaveLength(319 * scale * scale);
      expect(pixelAt(beforePaid(grid, roi), roi, scale, scale)).toBe(255);
    }
  });
});


it('excludes every native pixel that overlaps a caller person at fractional scale', () => {
  const exclusion = { personMask: new Uint8Array([255, 0]), targetsPerson: () => false };
  const allowed = new Uint8Array([255, 255, 255]);
  expect(excludeBevelPerson(allowed, exclusion, { part: 'mark' }, { width: 2, height: 1 },
    { width: 3, height: 1 }, { x: 0, y: 0, width: 3, height: 1 })).toEqual(new Uint8Array([0, 0, 255]));
});

it('admits only worker donor pre-frame exclusions', () => {
  const context = { personMask: null, targetsPerson: () => false };
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'pre', null, true, context)).toBe(true);
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'pre', null, false, context)).toBe(false);
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'pre', null, undefined, context)).toBe(false);
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'pre', null, true)).toBe(false);
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'post', null, true, context)).toBe(false);
  expect(admitsDonorBevelRim({ inpaint: 'donor' }, 'pre', {}, true, context)).toBe(false);
  expect(admitsDonorBevelRim({ fill: 'match-ring' }, 'pre', null, true, context)).toBe(false);
  expect(admitsDonorBevelRim({ inpaint: 'lama' }, 'pre', null, true, context)).toBe(false);
});

describe('walls of a combined target', () => {
  const size = { width: 64, height: 64 };
  const full: PixelRect = { x: 0, y: 0, ...size };
  const cable: PixelRect = { x: 8, y: 8, width: 8, height: 8 }, plug: PixelRect = { x: 40, y: 40, width: 8, height: 8 };
  const shirt: PixelRect = { x: 36, y: 36, width: 16, height: 16 };
  const boxScope = (rect: PixelRect): MatteWriteScope => (_grid, roi, output) => projectWriteScope(rectMask(64, 64, rect), size, output ?? size, roi);
  /** A find with a `near` box: all hint. With `within`, that part is its wall. */
  const found = (near: PixelRect, within?: PixelRect) => withContainmentFence(boxScope(near), within ? boxScope(within) : null);
  const setup = (scopes: Record<string, MatteWriteScope>, extent?: 'paste-back' | 'request') => {
    const atlas = { ...makeSyntheticAtlas(size, [{ id: 'cable', kind: 'custom', rect: cable }, { id: 'plug', kind: 'custom', rect: plug },
      { id: 'mug', kind: 'custom', rect: { x: 18, y: 8, width: 8, height: 8 } }]),
      getWriteScope: (ref: PartRef) => 'part' in ref ? scopes[ref.part] : undefined };
    return (where: MatteExpr) => {
      const layer = { ...makeProgram({ generative: { prompt: 'Remove it.', refs: [] } }).layer, where };
      const allowed = paidZoneWriteScope(layer, atlas, [], extent)('working', full);
      return (x: number, y: number) => pixelAt(allowed, full, x, y);
    };
  };
  const where: MatteExpr = { union: [{ part: 'cable' }, { part: 'plug' }] };

  it('search boxes of the parts are no wall, alone or nested', () => {
    const at = setup({ cable: found(cable), plug: found(plug) });
    for (const expr of [where, { union: [where, { part: 'cable' }] }, { intersect: [{ part: 'cable' }, { part: 'plug' }] }] as MatteExpr[]) {
      const open = at(expr);
      expect([open(12, 12), open(20, 12), open(30, 30), open(63, 0)], JSON.stringify(expr)).toEqual([255, 255, 255, 255]);
    }
  });

  it('a part that must stay inside another keeps that wall, and only for itself', () => {
    const at = setup({ cable: found(cable), plug: found(plug, shirt) })(where);
    expect([at(44, 44), at(37, 50)], 'inside the wall, past the box').toEqual([255, 255]);
    expect([at(34, 44), at(44, 54), at(60, 60)], 'past the wall, beside the walled part').toEqual([0, 0, 0]);
    expect([at(2, 2), at(20, 14)], 'beside the free part').toEqual([255, 255]);
  });

  it('every wall of an intersection holds, and so does a part it names to stay out of', () => {
    const both = setup({ cable: found(cable, { x: 0, y: 0, width: 32, height: 64 }), plug: found(plug, { x: 0, y: 0, width: 64, height: 20 }) })({ intersect: [{ part: 'cable' }, { part: 'plug' }] });
    expect([both(20, 12), both(40, 12), both(20, 30)]).toEqual([255, 0, 0]);
    const kept = setup({ cable: found(cable) })({ intersect: [{ part: 'cable' }, { not: { part: 'mug' } }] });
    expect([kept(17, 12), kept(20, 12), kept(30, 12)]).toEqual([255, 0, 255]);
  });

  it('a part the target leaves out is a wall, with or without search boxes, unless another part covers it', () => {
    const mug: MatteExpr = { part: 'mug' };
    for (const scopes of [{ cable: found(cable), plug: found(plug) }, { cable: found(cable) }, {}] as Record<string, MatteWriteScope>[]) {
      for (const expr of [{ minus: [where, mug] }, { union: [{ minus: [{ part: 'cable' }, mug] }, { part: 'plug' }] }, { intersect: [where, { not: mug }] },
        { minus: [{ part: 'cable' }, mug] }] as MatteExpr[]) {
        const at = setup(scopes)(expr);
        expect([at(18, 8), at(25, 15), at(17, 12), at(26, 12), at(20, 18)], JSON.stringify([Object.keys(scopes), expr])).toEqual([0, 0, 255, 255, 255]);
      }
    }
    expect(setup({ cable: found(cable) })({ union: [{ minus: [where, mug] }, mug] })(20, 12), 'another part takes it back').toBe(255);
  });

  it('a limit to another part holds beside a boxed part, though neither of its sides has a box', () => {
    const limited: MatteExpr = { intersect: [{ part: 'plug' }, { part: 'mug' }] };
    const at = setup({ cable: found(cable) })({ union: [{ part: 'cable' }, { intersect: [{ part: 'plug' }, { rect: { left: 6250, top: 6250, right: 7000, bottom: 7000 } }] }] });
    expect([at(42, 42), at(46, 46), at(52, 52), at(20, 12)]).toEqual([255, 0, 0, 255]);
    const parts = setup({ cable: found(cable) })({ union: [{ part: 'cable' }, { intersect: [{ part: 'plug' }, { part: 'plug' }] }] });
    expect([parts(44, 44), parts(50, 44), parts(60, 60), parts(20, 12)]).toEqual([255, 0, 0, 255]);
    expect(setup({})(limited)(60, 60), 'on its own it never had a bound').toBe(255);
  });

  it('the request keeps every search box, so what is sent does not grow with the paste-back', () => {
    const boxes = { cable: found(cable), plug: found(plug) };
    const at = setup(boxes, 'request')(where);
    expect([at(12, 12), at(44, 44), at(20, 12), at(30, 30)]).toEqual([255, 255, 0, 0]);
    expect(setup(boxes, 'request')({ part: 'cable' })(30, 30), 'a single part was already sent past its box').toBe(255);
  });

  it('an authored rectangle stays a wall for its own side of a combination', () => {
    const at = setup({ cable: found(cable) })({ union: [{ part: 'cable' }, { rect: { left: 6250, top: 6250, right: 7500, bottom: 7500 } }] });
    expect([at(44, 44), at(52, 44), at(20, 12)]).toEqual([255, 0, 255]);
  });
});

describe('layerWriteScope for an object that is also a found product', () => {
  const working = { width: 100, height: 100 };
  const roi: PixelRect = { x: 0, y: 0, width: 100, height: 100 };
  const box = { x: 20, y: 20, width: 30, height: 30 };
  const scopeOf = (parts: readonly SyntheticPart[], options?: { source?: Source; protect?: MatteExpr; where?: MatteExpr }) => {
    const atlas = makeSyntheticAtlas(working, parts);
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'remove', kind: 'patch', where: options?.where ?? { part: 'box' }, source: options?.source ?? { inpaint: 'lama' }, detail: 'none',
      ...(options?.protect ? { protect: options.protect } : {}),
    };
    const program = {
      ...makeProgram(layer.source).program, pre: [layer], intent: [{ id: 'i1', layerId: 'remove', say: 'Remove the box.' }],
    } satisfies LayerProgram;
    return { program, layer, atlas, allowed: layerWriteScope(program, layer, {}, atlas, undefined, layer.where)!('working', roi) };
  };
  const target: SyntheticPart = { id: 'box', kind: 'custom', rect: box, objectFind: true };

  it('takes the object out when the same thing was also found as the product, a pixel inside its outline', () => {
    const { allowed } = scopeOf([target, { id: 'product', kind: 'product', rect: { x: 21, y: 21, width: 28, height: 28 } }]);
    expect([pixelAt(allowed, roi, 20, 20), pixelAt(allowed, roi, 35, 35)]).toEqual([255, 255]);
  });

  it('takes out only the object where the found product also holds a neighbour', () => {
    // The product part starts one row late, so it does not hold every target pixel, and runs on over a neighbour.
    const { allowed } = scopeOf([target, { id: 'product', kind: 'product', rect: { x: 20, y: 21, width: 60, height: 29 } }]);
    expect(pixelAt(allowed, roi, 35, 35)).toBe(255);
    expect(pixelAt(allowed, roi, 60, 35)).toBe(0);
  });

  it('keeps a product that shows as a strip beside the object, though the target was grown over it', () => {
    const { allowed } = scopeOf([{ ...target, rect: { x: 10, y: 19, width: 41, height: 32 }, found: box },
      { id: 'product', kind: 'product', rect: { x: 12, y: 20, width: 38, height: 30 } }]);
    expect([12, 16, 19].map(x => pixelAt(allowed, roi, x, 35))).toEqual([0, 0, 0]);
    expect([20, 35, 49].map(x => pixelAt(allowed, roi, x, 35))).toEqual([255, 255, 255]);
  });

  it('takes the rim along where the finder stopped short of the outline', () => {
    const { allowed } = scopeOf([{ ...target, found: { x: 22, y: 22, width: 26, height: 26 } },
      { id: 'product', kind: 'product', rect: { x: 21, y: 21, width: 28, height: 28 } }]);
    expect([pixelAt(allowed, roi, 20, 20), pixelAt(allowed, roi, 21, 21), pixelAt(allowed, roi, 35, 35)]).toEqual([255, 255, 255]);
  });

  it('keeps the product when a search for a part, a print or a stand answered with all of it', () => {
    const product = { id: 'product', kind: 'product', rect: { x: 21, y: 21, width: 28, height: 28 } };
    const inside = (label: string, found?: PixelRect) => pixelAt(scopeOf([{ ...target, label, found }, product]).allowed, roi, 25, 45);
    expect(['barcode', 'Door handle', 'side of the box', 'price on the box', 'metal shelves'].map(noun => inside(noun))).toEqual([0, 0, 0, 0, 0]);
    expect(['white box', 'handled basket', 'box on the shelf'].map(noun => inside(noun))).toEqual([255, 255, 255]);
    // An answer the size of a stand is the stand.
    expect(inside('display stand', { x: 20, y: 40, width: 30, height: 10 })).toBe(255);
  });

  it('keeps a neighbour, a label, a person and a protected part out of the removal', () => {
    const { allowed } = scopeOf([target,
      { id: 'neighbour', kind: 'product', rect: { x: 40, y: 20, width: 40, height: 30 } },
      { id: 'small', kind: 'product', rect: { x: 22, y: 40, width: 6, height: 6 } },
      { id: 'badge', kind: 'label', rect: { x: 22, y: 22, width: 5, height: 5 }, edgeProtected: true },
      { id: 'hand', kind: 'person', rect: { x: 30, y: 22, width: 5, height: 5 }, edgeProtected: true }]);
    expect(pixelAt(allowed, roi, 25, 33)).toBe(255);
    for (const [x, y] of [[45, 35], [24, 42], [24, 24], [32, 24]] as const) expect(pixelAt(allowed, roi, x, y)).toBe(0);
    const kept = scopeOf([target, { id: 'product', kind: 'product', rect: { x: 21, y: 21, width: 28, height: 28 } }], { protect: { part: 'product' } });
    expect(pixelAt(kept.allowed, roi, 35, 35)).toBe(0);
  });

  it('keeps a product the target only subtracts, and one under a part that is no found object', () => {
    const product = { id: 'product', kind: 'product', rect: { x: 21, y: 21, width: 28, height: 28 } };
    const other = { id: 'other', kind: 'custom', rect: { x: 0, y: 20, width: 60, height: 30 } };
    expect(pixelAt(scopeOf([target, other, product], { where: { minus: [{ part: 'other' }, { part: 'box' }] } }).allowed, roi, 35, 35)).toBe(0);
    expect(pixelAt(scopeOf([{ ...target, objectFind: undefined }, product]).allowed, roi, 35, 35)).toBe(0);
  });

  it('leaves the paid scope as it was', () => {
    // The paid scope admits a quarter overlap on its own; a product under that stays out of it, found object or not.
    const paid = (objectFind: true | undefined) => {
      const { program, layer, atlas } = scopeOf([{ ...target, objectFind }, { id: 'neighbour', kind: 'product', rect: { x: 45, y: 20, width: 40, height: 30 } }]);
      return paidMarkWriteScope(program, layer, atlas, [])('working', roi);
    };
    expect(paid(true)).toEqual(paid(undefined));
    expect(pixelAt(paid(true), roi, 47, 35)).toBe(0);
  });
});
