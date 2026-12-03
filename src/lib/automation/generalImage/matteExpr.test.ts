import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { Layer, LayerProgram, MatteExpr, PartAtlas, PartRef, PixelRect, Raster, RgbCrop } from './layerProgramTypes';
import {
  collectMatteRefs,
  backdropComplementProductRef,
  protectedPartMask,
  cornerProtectionCounts,
  backdropBridgeWriteScope,
  compositeThroughMatte,
  computeHolesOf,
  computeRing,
  countMatteTerms,
  extractMatteCrop,
  normalizeMatteExpr,
  parseMatteExpr,
  resolveMatte,
  silhouetteProtection,
} from './matteExpr';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import { runSource } from './sources/runSource';

function makeRectMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number, val = 255): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) m[y * w + x] = val;
  }
  return m;
}

describe('backdrop protection during program execution', () => {
  const width = 100;
  const height = width;
  const product = { part: 'product' };
  const whole = { part: 'whole-photo' };
  const white = [255, 255, 255] as const;
  const truth = makeRectMask(width, height, 15, 20, 85, 80);
  const stamp = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (Math.abs(y - x) <= 2) stamp[y * width + x] = 255;
  }
  const carved = truth.map((value, i) => stamp[i] ? 0 : value);
  const photos = (scale: number, mark = stamp): Raster => {
    const edge = width * scale;
    const data = new Uint8Array(edge * edge * 4);
    for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
      const sample = Math.floor(y / scale) * width + Math.floor(x / scale);
      data.set(mark[sample] ? [211, 22, 38, 255] : truth[sample] ? [88, 75, 63, 255] : [197, 199, 201, 255],
        (y * edge + x) * 4);
    }
    return { width: edge, height: edge, data };
  };
  const atlasWith = (productMask: Uint8Array, scale: number, kind?: string, blocker?: string): PartAtlas => {
    const masks = { product: productMask, 'whole-photo': new Uint8Array(width * height).fill(255), stamp,
      ...(blocker ? { blocker: stamp } : {}) };
    const atlas = makeTestAtlas(width, height, masks, scale);
    const meta = (id: string, kind: string) => ({
      id, kind, reliable: true, label: id,
      box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.5, dominantRgb: [200, 30, 30] as const,
    });
    const parts = [meta('product', 'product'), ...(kind ? [meta('stamp', kind)] : []), ...(blocker ? [meta('blocker', blocker)] : [])];
    return { ...atlas, listPartMeta: () => parts,
      getPartMeta: ref => parts.find(part => 'part' in ref && part.id === ref.part) ?? null };
  };
  const fill: Layer = { id: 'backdrop', kind: 'patch', source: { fill: white }, where: whole, protect: product, detail: 'none' };
  const removal: Layer = { id: 'remove', kind: 'patch', source: { inpaint: 'donor' }, where: { part: 'stamp' }, detail: 'none' };
  const execute = (atlas: PartAtlas, pre: readonly Layer[] = [fill], nativeSource?: Raster) => {
    const program: LayerProgram = {
      programId: 'backdrop-protection', sourceSha256: '0'.repeat(64), steerEpoch: 0, queries: [], pre, reframe: null, post: [],
      intent: [], attempts: [],
    };
    return executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: photos(1), nativeSource,
      resolveMatte: adaptResolveMatteForRunner(), runSource: (source, crop, alpha, ring) =>
        'inpaint' in source ? crop : runSource(source, crop, alpha, ring),
    });
  };
  function counts(before: Raster, after: Raster, scale: number) {
    let insideChanged = 0, outsideRed = 0;
    for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
      const sample = Math.floor(y / scale) * width + Math.floor(x / scale);
      const i = (y * before.width + x) * 4;
      if (truth[sample] && (before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1]
        || before.data[i + 2] !== after.data[i + 2] || before.data[i + 3] !== after.data[i + 3])) insideChanged++;
      if (!truth[sample] && stamp[sample] && after.data[i] === 211) outsideRed++;
    }
    return { insideChanged, outsideRed };
  }

  it('does not whiten a diagonal stamp carved out of product, and still whitens the stamp outside', async () => {
    const baseline = await execute(atlasWith(carved, 1));
    expect(counts(photos(1), baseline.raster, 1).insideChanged).toBeGreaterThan(0);
    const execution = await execute(atlasWith(carved, 1, 'text'));
    expect(counts(photos(1), execution.raster, 1)).toEqual({ insideChanged: 0, outsideRed: 0 });
  });

  it('uses another removal target as evidence inside a nested backdrop exclusion', async () => {
    const where = { intersect: [whole, { not: product }] };
    const execution = await execute(atlasWith(carved, 1, 'custom'), [removal, { ...fill, where, protect: undefined }]);
    expect(counts(photos(1), execution.raster, 1)).toEqual({ insideChanged: 0, outsideRed: 0 });
    const positive = await execute(atlasWith(carved, 1, 'text'), [{ ...fill, where: product, protect: undefined }]);
    expect(positive.raster.data[(49 * width + 50) * 4]).toBe(211);
  });

  it.each([
    { op: 'replace-background', params: { mode: 'solid', red: 255, green: 255, blue: 255 } },
    { op: 'cutout-background', params: { mode: 'transparent' } },
  ] as const)('protects product through the $op compositor', async source => {
    const before = photos(1);
    const layer: Layer = { ...fill, source, where: { not: product }, protect: undefined };
    const execution = await execute(atlasWith(carved, 1, 'logo'), [layer]);
    expect(counts(before, execution.raster, 1).insideChanged).toBe(0);
    expect(execution.raster.data.slice(20 * width * 4, 20 * width * 4 + 4))
      .not.toEqual(before.data.slice(20 * width * 4, 20 * width * 4 + 4));
  });

  it.each(['person', 'hardware'])('does not use %s as removal evidence or bridge across its pixels', async kind => {
    const baseline = await execute(atlasWith(carved, 1));
    const atlas = atlasWith(carved, 1, kind);
    const program: LayerProgram = {
      programId: 'excluded-evidence', sourceSha256: '0'.repeat(64), steerEpoch: 0, queries: [],
      pre: [removal, fill], reframe: null, post: [], intent: [], attempts: [],
    };
    expect(backdropBridgeWriteScope(program, fill, atlas)).toBeUndefined();
    if (kind === 'person') {
      await expect(execute(atlas, [removal, fill])).rejects.toThrow(COPY.localPersonRemovalRefused);
    } else {
      const onlyExcluded = await execute(atlas, [removal, fill]);
      expect(onlyExcluded.raster.data).toEqual(baseline.raster.data);
    }
    const adjacent = await execute(atlasWith(carved, 1, 'text', kind));
    expect(adjacent.raster.data).toEqual(baseline.raster.data);
  });

  it('keeps a two-leg gap byte-identical when the atlas has no overlays', async () => {
    const twoLegs = truth.map((value, i) => {
      const x = i % width;
      return x >= 35 && x < 66 ? 0 : value;
    });
    const atlas = atlasWith(twoLegs, 1);
    const baseline = await execute({ ...atlas, listPartMeta: undefined, getPartMeta: undefined });
    const execution = await execute(atlas);
    expect(execution.raster.data).toEqual(baseline.raster.data);
    expect(execution.raster.data[(65 * width + 50) * 4]).toBe(255);
  });

  it('protects the same product at working size and on retained 4000 × 4000 Keep', async () => {
    const scale = 40;
    const native = photos(scale);
    const baseline = await execute(atlasWith(carved, scale), [fill], native);
    const baselineKept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(baseline).programSteps!).after;
    const execution = await execute(atlasWith(carved, scale, 'label'), [fill], native);
    const retained = buildLayerProgramOperationRaster(execution);
    const kept = renderLayerProgramPublication(native, retained.programSteps!).after;
    const nativeCounts = counts(native, kept, scale);
    const baselineCounts = counts(native, baselineKept, scale);
    expect(baselineCounts.insideChanged).toBeGreaterThan(0);
    expect(nativeCounts.insideChanged).toBe(0);
    expect(nativeCounts.outsideRed).toBeLessThanOrEqual(baselineCounts.outsideRed);
    expect(counts(photos(1), execution.raster, 1)).toEqual({ insideChanged: 0, outsideRed: 0 });
  }, 30_000);
});

function makeTestAtlas(w: number, h: number, masks: Record<string, Uint8Array>, scale = 1): PartAtlas {
  const names = Object.keys(masks);
  const byPick = new Map<number, string>(names.map((name, i) => [i + 1, name]));
  const lookup = (ref: PartRef) => ('pick' in ref ? byPick.get(ref.pick) : ref.part);
  return {
    workingSize: { width: w, height: h },
    nativeSize: { width: w * scale, height: h * scale },
    getMask(ref, grid, roi?: PixelRect) {
      const name = lookup(ref);
      const src = name ? masks[name] : undefined;
      if (!src) return null;
      if (grid === 'working') {
        if (!roi) return src;
        const out = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          for (let x = 0; x < roi.width; x++) {
            out[y * roi.width + x] = src[(roi.y + y) * w + (roi.x + x)]!;
          }
        }
        return out;
      }
      const r = roi ?? { x: 0, y: 0, width: w * scale, height: h * scale };
      const out = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) {
        const wy = Math.min(h - 1, Math.floor((r.y + y) / scale));
        for (let x = 0; x < r.width; x++) {
          const wx = Math.min(w - 1, Math.floor((r.x + x) / scale));
          out[y * r.width + x] = src[wy * w + wx]!;
        }
      }
      return out;
    },
    isReliable(ref) {
      const name = lookup(ref);
      return Boolean(name && masks[name]);
    },
    listPicks() {
      return [...byPick.keys()];
    },
    listParts() {
      return names;
    },
  };
}

describe('matteExpr and resolveMatte', () => {
  it('carries branch bounds through set operations without applying an inverted positive bound', () => {
    const a = { part: 'a' } as const;
    const b = { part: 'b' } as const;
    const c = { part: 'c' } as const;
    const roi = { x: 0, y: 0, width: 5, height: 1 };
    const masks = { a: Uint8Array.of(255, 0, 0, 0, 0), b: Uint8Array.of(0, 0, 255, 0, 0), c: Uint8Array.of(0, 0, 0, 0, 255) };
    const bounds = { a: Uint8Array.of(255, 255, 255, 0, 0), b: Uint8Array.of(0, 0, 255, 255, 0) };
    const atlas: PartAtlas = {
      ...makeTestAtlas(5, 1, masks),
      getWriteScope: ref => 'part' in ref && (ref.part === 'a' || ref.part === 'b') ? () => bounds[ref.part as 'a' | 'b'] : undefined,
    };
    const write = (expr: MatteExpr) => resolveMatte(expr, undefined, atlas, 'working').writeScope?.('working', roi);
    expect(write({ intersect: [a, b] })).toEqual(Uint8Array.of(0, 0, 255, 0, 0));
    expect(write({ union: [a, b] })).toEqual(Uint8Array.of(255, 255, 255, 255, 0));
    expect(write({ union: [a, c] })).toEqual(Uint8Array.of(255, 255, 255, 0, 255));
    expect(write({ intersect: [a, { not: b }] })).toEqual(Uint8Array.of(255, 255, 0, 0, 0));
    expect(write({ not: a })).toBeUndefined();
    expect(write({ not: { not: a } })).toEqual(bounds.a);
    expect(write({ minus: [a, b] })).toEqual(bounds.a);
    expect(write({ ring: a, px: 2 })).toEqual(bounds.a);
    expect(write({ holesOf: a })).toEqual(bounds.a);
  });

  it('flattens equivalent host expressions while keeping union order and soft alpha', () => {
    const first = { part: 'first' } as const;
    const second = { part: 'second' } as const;
    const expr: MatteExpr = { union: [first, { union: [first, { intersect: [{ not: { not: second } }, second] }] }] };
    const normalized = normalizeMatteExpr(expr, 6);
    expect(normalized).toEqual({ union: [first, second] });
    const atlas = makeTestAtlas(24, 24, {
      first: makeRectMask(24, 24, 3, 3, 15, 13, 85),
      second: makeRectMask(24, 24, 8, 5, 18, 15, 120),
    }, 2);
    expect(resolveMatte(normalized, undefined, atlas, 'working')).toEqual(resolveMatte(expr, undefined, atlas, 'working'));
    expect(resolveMatte(normalized, undefined, atlas, 'native-roi')).toEqual(resolveMatte(expr, undefined, atlas, 'native-roi'));
  });
  it('evaluates union, intersect, minus, not, ring, holesOf, and clamp01(where - protect)', () => {
    const w = 40;
    const h = 40;
    // Hollow frame (outer 8..32, inner hole 14..26).
    const frame = makeRectMask(w, h, 8, 8, 32, 32);
    for (let y = 14; y < 26; y++) {
      for (let x = 14; x < 26; x++) frame[y * w + x] = 0;
    }
    const badge = makeRectMask(w, h, 26, 26, 36, 36);
    const guard = makeRectMask(w, h, 28, 28, 34, 34);
    const atlas = makeTestAtlas(w, h, { frame, badge, guard });

    // holesOf isolates the enclosed 14..26 interior hole, excluding exterior backdrop.
    const holes = resolveMatte({ holesOf: { pick: 1 } }, undefined, atlas, 'working');
    expect(holes.reliable).toBe(true);
    expect(holes.alpha[20 * w + 20]).toBe(255);
    expect(holes.alpha[10 * w + 10]).toBe(0);
    expect(holes.alpha[2 * w + 2]).toBe(0);

    // ring (outer px > 0 and inner px < 0).
    const outerRing = computeRing(badge, w, h, 2);
    expect(outerRing[25 * w + 30]).toBe(255);
    expect(outerRing[30 * w + 30]).toBe(0);
    const innerRing = computeRing(badge, w, h, -2);
    expect(innerRing[26 * w + 30]).toBe(255);
    expect(innerRing[30 * w + 30]).toBe(0);
    // A soft mask counts from half coverage: 127 is outside the matte the ring surrounds, 128 is inside.
    const soft = new Uint8Array(w * h);
    soft[20 * w + 20] = 128; soft[20 * w + 30] = 127;
    const softRing = computeRing(soft, w, h, 1);
    expect([softRing[20 * w + 21], softRing[20 * w + 20], softRing[20 * w + 31], softRing[20 * w + 30]]).toEqual([255, 0, 0, 0]);

    // Effective matte = clamp01(where - protect).
    const expr: MatteExpr = { union: [{ part: 'badge' }, { intersect: [{ pick: 1 }, { ring: { part: 'badge' }, px: 2 }] }] };
    const resolved = resolveMatte(expr, { part: 'guard' }, atlas, 'working');
    expect(resolved.reliable).toBe(true);
    expect(resolved.alpha[30 * w + 30]).toBe(0); // protected by guard
    expect(resolved.alpha[27 * w + 27]).toBe(255); // badge outside guard
    expect(resolved.alpha[25 * w + 28]).toBe(255); // ring intersecting frame
    expect(resolved.band.some(v => v === 255)).toBe(true);
    expect(countMatteTerms(expr)).toBe(3);
    expect(collectMatteRefs(expr)).toHaveLength(3);

    // Direct computeHolesOf check.
    const holeDirect = computeHolesOf(frame, w, h);
    expect(holeDirect[20 * w + 20]).toBe(255);
  });

  it('resolves native-roi lazily without allocating a full 12 MP mask for a small edit', () => {
    const w = 100;
    const h = 100;
    const scale = 40; // 4000 x 4000 = 16 MP native grid!
    const mark = makeRectMask(w, h, 45, 45, 50, 50); // 5x5 on working -> 200x200 on native
    const atlas = makeTestAtlas(w, h, { mark }, scale);
    const nativeMatte = resolveMatte({ part: 'mark' }, undefined, atlas, 'native-roi');
    expect(nativeMatte.reliable).toBe(true);
    // ROI is tightly bounded around the mark + ring/band pad (well under 16M bytes!).
    expect(nativeMatte.alpha.length).toBe(nativeMatte.roi.width * nativeMatte.roi.height);
    expect(nativeMatte.alpha.length).toBeLessThan(1_000_000);
    expect(nativeMatte.roi.width).toBeGreaterThanOrEqual(200);
    expect(nativeMatte.roi.width).toBeLessThan(900);

    const sliced = extractMatteCrop(nativeMatte, atlas.nativeSize, nativeMatte.roi);
    expect(sliced.alpha).toBe(nativeMatte.alpha);
  });

  it('strictly rejects rectangle/box objects in parseMatteExpr so no path rasterises a box', () => {
    expect(parseMatteExpr({ left: 100, top: 100, right: 2000, bottom: 2000 })).toBeNull();
    expect(parseMatteExpr({ box: { left: 0, top: 0, right: 1000, bottom: 1000 } })).toBeNull();
    expect(parseMatteExpr({ pick: 0 })).toBeNull();
    expect(parseMatteExpr({ ring: { pick: 1 }, px: 0 })).toBeNull();
    const valid = parseMatteExpr({
      minus: [{ pick: 1 }, { union: [{ holesOf: { pick: 1 } }, { part: 'hw_1' }] }],
    });
    expect(valid).not.toBeNull();
    expect(countMatteTerms(valid!)).toBe(3);
  });

  it('guarantees zero outside-matte delta under a hostile Source in compositeThroughMatte', () => {
    const w = 80;
    const h = 80;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = (i * 17) & 255;
      data[i * 4 + 1] = (i * 31 + 50) & 255;
      data[i * 4 + 2] = (i * 7 + 120) & 255;
      data[i * 4 + 3] = 255;
    }
    const base: Raster = { width: w, height: h, data };
    const roi: PixelRect = { x: 10, y: 12, width: 40, height: 36 };
    const hostileData = new Uint8Array(roi.width * roi.height * 4);
    for (let i = 0; i < hostileData.length; i += 4) {
      hostileData[i] = 255;
      hostileData[i + 1] = 0;
      hostileData[i + 2] = 255;
      hostileData[i + 3] = 123;
    }
    const hostileCrop: RgbCrop = { width: roi.width, height: roi.height, roi, data: hostileData };
    const alpha = makeRectMask(roi.width, roi.height, 8, 6, 26, 22);
    const out = compositeThroughMatte(base, hostileCrop, alpha);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inCrop = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
        const a = inCrop ? alpha[(y - roi.y) * roi.width + (x - roi.x)]! : 0;
        const o = (y * w + x) * 4;
        if (a === 0) {
          expect(out.data[o]).toBe(base.data[o]);
          expect(out.data[o + 1]).toBe(base.data[o + 1]);
          expect(out.data[o + 2]).toBe(base.data[o + 2]);
          expect(out.data[o + 3]).toBe(base.data[o + 3]);
        } else {
          expect(out.data[o]).toBe(255);
          expect(out.data[o + 1]).toBe(0);
          expect(out.data[o + 2]).toBe(255);
          expect(out.data[o + 3]).toBe(255); // base alpha preserved
        }
      }
    }
  });

  it('integrates end-to-end with buildTier0SceneModel().toPartAtlas()', () => {
    const w = 120;
    const h = 120;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 248; data[i * 4 + 1] = 248; data[i * 4 + 2] = 248; data[i * 4 + 3] = 255;
    }
    for (let y = 24; y < 96; y++) {
      for (let x = 28; x < 92; x++) {
        const o = (y * w + x) * 4;
        data[o] = 35; data[o + 1] = 85; data[o + 2] = 165;
      }
    }
    const pixels = encodeGeneralImagePixels(w, h, data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: { width: w * 4, height: h * 4 }, documentRevision: 'atlas-e2e' })!;
    const atlas = scene.toPartAtlas();
    const matte = resolveMatte({ pick: 1 }, undefined, atlas, 'working');
    expect(matte.reliable).toBe(true);
    expect(matte.alpha[60 * w + 60]).toBe(255);
    expect(matte.alpha[5 * w + 5]).toBe(0);
  });
});

describe('protected corner artwork', () => {
  const size = { width: 40, height: 40 };
  const mark = { part: 'corner-mark:bottom-right' };
  const box = makeRectMask(40, 40, 20, 20, 38, 38);
  const outer = makeRectMask(40, 40, 24, 24, 35, 35);
  const inner = makeRectMask(40, 40, 27, 27, 32, 32);
  const ink = outer.map((v, i) => inner[i] ? 0 : v);
  const product = makeRectMask(40, 40, 4, 4, 16, 36);
  const backdrop = product.map(v => 255 - v);
  const parts = [
    { id: 'product', kind: 'product', pick: 1 },
    { id: 'backdrop', kind: 'backdrop', pick: 2 },
    { id: mark.part, kind: 'logo', pick: 3 },
  ].map(p => ({ ...p, reliable: true, label: p.id, box: { left: 0, top: 0, right: 10000, bottom: 10000 },
    coverage: 0.5, dominantRgb: [255, 255, 255] as const }));
  function atlasAt(scale: number): PartAtlas {
    const base = makeTestAtlas(40, 40, { product, backdrop, [mark.part]: box }, scale);
    return { ...base, getPartMeta: ref => parts.find(p => 'part' in ref ? p.id === ref.part : p.pick === ref.pick) ?? null,
      listPartMeta: () => parts, listEdgeProtectedParts: () => [mark.part],
      getMarkCore: (_ref, grid, roi) => makeTestAtlas(40, 40, { ink }, scale).getMask({ part: 'ink' }, grid, roi) };
  }
  it.each([1, 4])('recolours the plate and preserves enclosed artwork at scale %i', async scale => {
    const atlas = atlasAt(scale);
    const source: Raster = { ...size, data: new Uint8Array(40 * 40 * 4).fill(255) };
    for (let i = 0; i < ink.length; i++) if (ink[i] || product[i]) source.data.set([20, 40, 110, 255], i * 4);
    const program: LayerProgram = { programId: 'ring', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], reframe: null, post: [], pre: [{ id: 'fill', kind: 'patch',
        where: { part: 'backdrop' }, protect: { union: [{ part: 'product' }, mark] }, source: { fill: [238, 238, 238] }, detail: 'none' }] };
    const result = await executeLayerProgram({ program, atlas, workingSource: source, target: 'preview',
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource });
    expect(Array.from(result.raster.data.slice((21 * 40 + 21) * 4, (21 * 40 + 21) * 4 + 4))).toEqual([238, 238, 238, 255]);
    for (let i = 0; i < outer.length; i++) if (outer[i] || product[i]) {
      expect(result.raster.data.subarray(i * 4, i * 4 + 4)).toEqual(source.data.subarray(i * 4, i * 4 + 4));
    }
    const protection = adaptResolveMatteForRunner()(program.pre[0]!.where, program.pre[0]!.protect, atlas, 'working').silhouetteProtection;
    expect(protection).toBeDefined();
    const roi = { x: 29 * scale, y: 26 * scale, width: 9 * scale, height: 9 * scale };
    const cropped = protection!('native-roi', roi)!;
    expect(cropped[(28 * scale - roi.y) * roi.width + 30 * scale - roi.x]).toBe(255);
    expect(cropped[(28 * scale - roi.y) * roi.width + 37 * scale - roi.x]).toBe(0);
  });
  it('attaches only to the complete reliable backdrop or its own ring union', () => {
    const atlas = atlasAt(1);
    const before = cornerProtectionCounts().backdropAttachCalls;
    for (const where of [{ part: 'backdrop' }, { pick: 2 },
      { union: [{ pick: 2 }, { ring: { part: 'backdrop' }, px: 4 }] }] as MatteExpr[]) {
      expect(backdropComplementProductRef(where, atlas)).toEqual({ part: 'product' });
    }
    for (const where of [{ part: 'product' }, mark, { not: { part: 'backdrop' } },
      { ring: { part: 'backdrop' }, px: 4 }, { union: [{ part: 'backdrop' }, mark] },
      { minus: [{ part: 'backdrop' }, mark] }, { union: [] }] as MatteExpr[]) {
      expect(backdropComplementProductRef(where, atlas)).toBeNull();
    }
    expect(backdropComplementProductRef({ part: 'backdrop' }, { ...atlas, isReliable: () => false })).toBeNull();
    expect(backdropComplementProductRef({ part: 'backdrop' }, { ...atlas,
      getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'backdrop' ? new Uint8Array(1600).fill(255) : atlas.getMask(ref, grid, roi),
    })).toBeNull();
    expect(cornerProtectionCounts().backdropAttachCalls - before).toBe(3);
    console.info('backdrop eligibility', { attached: 3, rejected: 9 });
  });
  it('keeps whole-box protection without mark evidence or a corner-logo identity', () => {
    const atlas = atlasAt(1);
    for (const candidate of [{ ...atlas, getMarkCore: () => null }, { ...atlas, getMarkCore: () => new Uint8Array(2) },
      { ...atlas, getPartMeta: (ref: PartRef) => { const meta = atlas.getPartMeta!(ref); return meta ? { ...meta, kind: 'label' } : null; } }]) {
      expect(protectedPartMask(candidate, mark, 'working')).toEqual(box);
    }
  });
  it('keeps the full box when removing a corner mark', () => {
    expect(resolveMatte(mark, undefined, atlasAt(1), 'working').alpha).toEqual(box);
    expect(adaptResolveMatteForRunner()(mark, undefined, atlasAt(1), 'working').silhouetteProtection).toBeUndefined();
  });
});


describe('backdrop shadow protection during program execution', () => {
  const size = { width: 48, height: 48 };
  const productRef = { part: 'product' };
  const product = makeRectMask(48, 48, 12, 8, 36, 24);
  const shadow = makeRectMask(48, 48, 12, 28, 36, 34);
  const roi = { x: 0, y: 0, ...size };
  const fill: Layer = { id: 'backdrop', kind: 'patch', where: { part: 'backdrop' },
    protect: productRef, source: { fill: [238, 238, 238] }, detail: 'none' };
  function fixture(kind: 'contact-shadow' | 'cast-shadow') {
    const backdrop = product.map((value, i) => 255 - Math.max(value, kind === 'cast-shadow' ? shadow[i]! : 0));
    const base = makeTestAtlas(48, 48, { product, backdrop, [kind]: shadow });
    const parts = ['product', 'backdrop', kind].map(id => ({ id, kind: id, label: id, reliable: true,
      box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.2, dominantRgb: [128, 128, 128] as const }));
    const atlas: PartAtlas = { ...base, listPartMeta: () => parts, listEdgeProtectedParts: () => [kind],
      getPartMeta: ref => parts.find(p => 'part' in ref && ref.part === p.id) ?? null };
    const source: Raster = { ...size, data: new Uint8Array(48 * 48 * 4) };
    for (let i = 0; i < product.length; i++) source.data.set(product[i] ? [40, 60, 80, 255]
      : shadow[i] ? [128, 130, 132, 255] : [255, 255, 255, 255], i * 4);
    return { atlas, source };
  }
  async function render(kind: 'contact-shadow' | 'cast-shadow', pre: readonly Layer[], legacy = false) {
    const { atlas, source } = fixture(kind);
    const resolve = adaptResolveMatteForRunner();
    const program: LayerProgram = { programId: 'shadow-protection', sourceSha256: 'a'.repeat(64),
      steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [], pre };
    return executeLayerProgram({ program, atlas, workingSource: source, target: 'preview',
      cache: createLayerRenderCache(), runSource, resolveMatte: (where, protect, a, grid) => {
        const matte = resolve(where, protect, a, grid);
        return legacy ? { ...matte, silhouetteProtection: silhouetteProtection(a, protect, productRef) } : matte;
      } });
  }
  function expectShadowPixels(after: Raster, expected: Raster | readonly number[]) {
    for (let i = 0; i < shadow.length; i++) if (shadow[i]) {
      const pixel = Array.from(after.data.subarray(i * 4, i * 4 + 4));
      expect(pixel).toEqual('data' in expected ? Array.from(expected.data.subarray(i * 4, i * 4 + 4)) : expected);
    }
  }
  it('excludes implicit contact shadows from the protection mask and fills their pixels', async () => {
    const { atlas } = fixture('contact-shadow');
    const matte = adaptResolveMatteForRunner()(fill.where, fill.protect, atlas, 'working');
    expect(matte.silhouetteProtection).toBeDefined();
    const mask = matte.silhouetteProtection!('working', roi)!;
    expect.soft(mask.filter((value, i) => shadow[i] && value).length).toBe(0);
    expectShadowPixels((await render('contact-shadow', [fill])).raster, [238, 238, 238, 255]);
  });
  it('keeps explicitly protected contact shadows byte-identical to the source', async () => {
    const { source } = fixture('contact-shadow');
    const layer: Layer = { ...fill, protect: { union: [productRef, { part: 'contact-shadow' }] } };
    expectShadowPixels((await render('contact-shadow', [layer])).raster, source);
  });
  it.each(['contact-shadow', 'cast-shadow'] as const)('keeps the negated-product %s route byte-identical', async kind => {
    const layer: Layer = { ...fill, where: { not: productRef } };
    const result = await render(kind, [layer]);
    const beforeFix = await render(kind, [layer], true);
    expect(result.raster.data).toEqual(beforeFix.raster.data);
    expectShadowPixels(result.raster, fixture(kind).source);
  });
  it('does not restore a cast shadow removed by an earlier layer', async () => {
    const removal: Layer = { id: 'remove-shadow', kind: 'patch', where: { part: 'cast-shadow' },
      source: { fill: [255, 255, 255] }, detail: 'none' };
    const { atlas } = fixture('cast-shadow');
    const matte = adaptResolveMatteForRunner()(fill.where, fill.protect, atlas, 'working');
    expect(matte.silhouetteProtection).toBeDefined();
    const mask = matte.silhouetteProtection!('working', roi)!;
    expect.soft(mask.filter((value, i) => shadow[i] && value).length).toBe(0);
    const result = await render('cast-shadow', [removal, fill]);
    expectShadowPixels(result.raster, [255, 255, 255, 255]);
  });
});
