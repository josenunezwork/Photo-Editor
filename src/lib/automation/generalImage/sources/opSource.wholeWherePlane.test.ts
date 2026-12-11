import { describe, expect, it } from 'vitest';
import type { PartAtlas, PartAtlasPartMeta, ResolvedMatte, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderLayerSource } from './layerSourceComposite';
import * as opSource from './opSource';
import { runSource } from './runSource';

// Read through the namespace so this file still loads against main's opSource.ts (failing-first run).
const ns = opSource as unknown as { wholeWhereBackdropReached?: { count: number }; wholeWherePlaneDropped?: { count: number } };
const reached = ns.wholeWhereBackdropReached ?? { count: 0 };
const dropped = ns.wholeWherePlaneDropped ?? { count: 0 };

const W = 64, H = 48;
const WALL = [200, 196, 188, 255] as const;
const FLOOR = [120, 104, 92, 255] as const;
const PRODUCT = [70, 32, 155, 255] as const;
const PRODUCT_B = [20, 120, 60, 255] as const;
const FLOOR_Y = 34;

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[]) => {
  const m = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 255;
  return m;
};
const minus = (a: Uint8Array, ...b: Uint8Array[]) => a.map((v, i) => (v && !b.some(m => m[i]) ? 255 : 0));
const or = (...ms: Uint8Array[]) => ms[0]!.map((_, i) => (ms.some(m => m[i]) ? 255 : 0));
const area = (m: Uint8Array) => m.reduce((n, v) => n + (v ? 1 : 0), 0);
const overlapCount = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] && b[i]) n++; return n; };

/** A wall above FLOOR_Y and a floor below, with the given objects painted on top. */
function photo(paint: readonly { mask: Uint8Array; rgba: readonly number[] }[]): RgbCrop {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set(Math.floor(i / W) >= FLOOR_Y ? FLOOR : WALL, i * 4);
  for (const { mask, rgba } of paint) for (let i = 0; i < W * H; i++) if (mask[i]) data.set(rgba, i * 4);
  return { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
}

type Part = Readonly<{ id: string; kind: string; mask: Uint8Array; reliable?: boolean }>;
function atlas(parts: readonly Part[]): PartAtlas {
  const meta = (p: Part): PartAtlasPartMeta => ({ id: p.id, kind: p.kind, label: p.id, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
    coverage: 0, dominantRgb: [0, 0, 0], reliable: p.reliable !== false });
  return {
    workingSize: { width: W, height: H },
    nativeSize: { width: W, height: H },
    getMask: ref => ('part' in ref ? parts.find(p => p.id === ref.part)?.mask.slice() ?? null : null),
    isReliable: () => true,
    listPicks: () => [],
    listParts: () => parts.map(p => p.id),
    listPartMeta: () => parts.map(meta),
  };
}

const cutout = (mode: 'solid' | 'transparent') =>
  ({ op: 'cutout-background', params: { mode, red: 255, green: 255, blue: 255 } }) as unknown as Extract<Source, { op: string }>;
const replace = (mode: 'solid' | 'transparent') =>
  ({ op: 'replace-background', params: { mode, red: 255, green: 255, blue: 255 } }) as unknown as Extract<Source, { op: string }>;
const matteOf = (): ResolvedMatte => ({ roi: { x: 0, y: 0, width: W, height: H }, alpha: new Uint8Array(W * H).fill(255),
  band: new Uint8Array(W * H), reliable: true });

async function render(source: Source, crop: RgbCrop, parts: readonly Part[]) {
  const stage = { raster: { width: W, height: H, data: crop.data }, atlas: atlas(parts), grid: 'working' as const, frame: null,
    where: { part: 'whole-photo' } };
  return renderLayerSource(source, crop, matteOf(), stage, runSource, { width: W, height: H, data: crop.data }, 'none');
}
const outcome = (run: Promise<Awaited<ReturnType<typeof render>>>) =>
  run.then(r => ({ raster: Array.from(r.raster.data), alpha: Array.from(r.alpha) }), (e: Error) => e.message);

/** Kept subject from the retained Keep alpha (0 = subject), the matte native Keep replays. */
const keptAlpha = (alpha: Uint8Array) => alpha.map(v => (v ? 0 : 255));
/** Kept subject from a transparent preview. */
const keptPreview = (data: Uint8Array) => { const k = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) k[i] = data[i * 4 + 3]! >= 128 ? 255 : 0; return k; };

const isPlane = (p: Part) => p.kind === 'floor' || p.kind === 'wall';
const withoutPlanes = (parts: readonly Part[]) => parts.filter(p => !isPlane(p));

// Scene: a real product on the floor at left; a second "product" answer that is really a stretch of floor at right.
const real = rectMask([[6, 8, 26, 40]]);
const floorFake = rectMask([[34, 36, 62, 48]]);
// A SAM-grounded floor: the floor band minus the real product, but its mask leaves 10% of the fake out (ragged edge).
const samFloor = minus(rectMask([[0, FLOOR_Y, W, H]]), real, rectMask([[34, 36, 62, 37]]), rectMask([[34, 37, 37, 38]]));
const samWall = minus(rectMask([[0, 0, W, FLOOR_Y]]), real);
const crop = photo([{ mask: real, rgba: PRODUCT }]);

describe('whole-photo where drops a product part that is really the floor or wall plane', () => {
  it('the fake part is at least 90% floor and the real product is 0% plane (cell set-up)', () => {
    expect(overlapCount(floorFake, samFloor) / area(floorFake)).toBeGreaterThanOrEqual(0.9);
    expect(overlapCount(floorFake, samFloor) / area(floorFake)).toBeLessThan(1);
    expect(overlapCount(real, or(samFloor, samWall))).toBe(0);
  });

  for (const make of [cutout, replace]) {
    it(`${make('solid').op}: subject is the real product only (main: both), at preview and native Keep`, async () => {
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: floorFake },
        { id: 'sam-floor', kind: 'floor', mask: samFloor }, { id: 'sam-wall', kind: 'wall', mask: samWall }];
      const r0 = reached.count, d0 = dropped.count;
      const solid = await render(make('solid'), crop, parts);
      expect(Array.from(keptAlpha(solid.alpha))).toEqual(Array.from(real));
      // Every pixel of the floor stretch is painted white (no product pixels written on the plane).
      for (let i = 0; i < W * H; i++) if (floorFake[i]) expect(solid.raster.data.subarray(i * 4, i * 4 + 3)).toEqual(new Uint8Array([255, 255, 255]));
      const transparent = await render(make('transparent'), crop, parts);
      expect(overlapCount(keptPreview(transparent.patch.data), floorFake)).toBe(0);
      expect(reached.count - r0).toBe(2);
      expect(dropped.count - d0).toBe(2);
    });
  }
});

describe('adversarial neighbours keep a real product whole', () => {
  const second = rectMask([[40, 6, 58, 30]]);
  const crop2 = photo([{ mask: real, rgba: PRODUCT }, { mask: second, rgba: PRODUCT_B }]);
  const cases: readonly { name: string; crop: RgbCrop; parts: Part[]; subject: Uint8Array }[] = (() => {
    // Resting on the floor: the grounded floor runs under the product's contact band (its bottom 2 rows, 6%).
    const contactFloor = minus(rectMask([[0, FLOOR_Y, W, H]]), minus(real, rectMask([[6, 38, 26, 40]])));
    // Same colour as the wall and touching it: the grounded wall bleeds into 45% of the product.
    const wallMatch = rectMask([[40, 6, 58, 30]]);
    const bleedWall = minus(rectMask([[0, 0, W, FLOOR_Y]]), rectMask([[40, 17, 58, 30]]), real);
    const wallCrop = photo([{ mask: real, rgba: PRODUCT }, { mask: wallMatch, rgba: WALL }]);
    // The product's own mask bleeds over the floor (the mask runs 8 rows below the product: 25%).
    const bleedProduct = rectMask([[40, 6, 58, 30], [40, FLOOR_Y, 58, FLOOR_Y + 8]]);
    const samFloor2 = minus(rectMask([[0, FLOOR_Y, W, H]]), real);
    return [
      { name: 'a product resting on the floor (contact band on the floor mask)', crop: crop2,
        parts: [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: second },
          { id: 'sam-floor', kind: 'floor', mask: contactFloor }], subject: or(real, second) },
      { name: 'a product the colour of the wall, touching it (wall mask bleeds 45% in)', crop: wallCrop,
        parts: [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: wallMatch },
          { id: 'sam-wall', kind: 'wall', mask: bleedWall }], subject: or(real, wallMatch) },
      { name: 'a product whose own mask spills onto the floor', crop: crop2,
        parts: [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: bleedProduct },
          { id: 'sam-floor', kind: 'floor', mask: samFloor2 }], subject: or(real, bleedProduct) },
    ];
  })();

  it('wall-bleed cell set-up: 45% of the wall-coloured product lies on the wall mask', () => {
    const c = cases[1]!;
    const wallMatch = c.parts[1]!.mask, wall = c.parts[2]!.mask;
    expect(overlapCount(wallMatch, wall) / area(wallMatch)).toBeCloseTo(0.4583, 3);
  });

  for (const c of cases) {
    for (const make of [cutout, replace]) {
      it(`${c.name} (${make('solid').op}) keeps every product, byte-identical to the scene without plane parts`, async () => {
        const d0 = dropped.count;
        const solid = await render(make('solid'), c.crop, c.parts);
        expect(Array.from(keptAlpha(solid.alpha))).toEqual(Array.from(c.subject));
        expect(await outcome(render(make('solid'), c.crop, c.parts))).toEqual(await outcome(render(make('solid'), c.crop, withoutPlanes(c.parts))));
        expect(dropped.count - d0).toBe(0);
      });
    }
  }
});

describe('main behaviour stays where the plane rule does not apply', () => {
  for (const make of [cutout, replace]) {
    it(`${make('solid').op}: the only product part is plane-like -> main's result`, async () => {
      const d0 = dropped.count;
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: floorFake }, { id: 'sam-floor', kind: 'floor', mask: samFloor }];
      const main = await outcome(render(make('solid'), crop, withoutPlanes(parts)));
      expect(typeof main).not.toBe('string'); // main renders (keeps the floor stretch): the rule keeps that, not a refusal
      expect(await outcome(render(make('solid'), crop, parts))).toEqual(main);
      expect(dropped.count - d0).toBe(0);
    });

    it(`${make('solid').op}: Tier-0's row-split floor/wall (covers the product too) is not plane evidence`, async () => {
      const d0 = dropped.count;
      // estimateFloorWallPlanes on a scene backdrop: every pixel above the split is wall, every pixel below is floor.
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: floorFake },
        { id: 'floor', kind: 'floor', mask: rectMask([[0, FLOOR_Y, W, H]]) }, { id: 'wall', kind: 'wall', mask: rectMask([[0, 0, W, FLOOR_Y]]) }];
      expect(await outcome(render(make('solid'), crop, parts))).toEqual(await outcome(render(make('solid'), crop, withoutPlanes(parts))));
      expect(dropped.count - d0).toBe(0);
    });

    it(`${make('solid').op}: Tier-0's row split next to a grounded floor still drops the floor stretch`, async () => {
      const d0 = dropped.count;
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: floorFake },
        { id: 'floor', kind: 'floor', mask: rectMask([[0, FLOOR_Y, W, H]]) }, { id: 'wall', kind: 'wall', mask: rectMask([[0, 0, W, FLOOR_Y]]) },
        { id: 'sam-floor', kind: 'floor', mask: samFloor }];
      const out = await render(make('solid'), crop, parts);
      expect(Array.from(keptAlpha(out.alpha))).toEqual(Array.from(real));
      expect(dropped.count - d0).toBe(1);
    });

    it(`${make('solid').op}: an unreliable floor part is not plane evidence`, async () => {
      const d0 = dropped.count;
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: floorFake },
        { id: 'sam-floor', kind: 'floor', mask: samFloor, reliable: false }];
      expect(await outcome(render(make('solid'), crop, parts))).toEqual(await outcome(render(make('solid'), crop, withoutPlanes(parts))));
      expect(dropped.count - d0).toBe(0);
    });

    it(`${make('solid').op}: a backdrop part is not a plane`, async () => {
      const d0 = dropped.count;
      const parts: Part[] = [{ id: 'product', kind: 'product', mask: real }, { id: 'product:1', kind: 'product', mask: floorFake },
        { id: 'backdrop', kind: 'backdrop', mask: minus(rectMask([[0, 0, W, H]]), real) }];
      const out = await render(make('solid'), crop, parts);
      expect(Array.from(keptAlpha(out.alpha))).toEqual(Array.from(or(real, floorFake)));
      expect(dropped.count - d0).toBe(0);
    });
  }

  it('persons and margin marks are cut as on main after a plane drop', async () => {
    const person = rectMask([[20, 4, 32, 44]]);
    const onProduct = rectMask([[8, 12, 14, 16]]); // a label printed on the real product: stays
    const corner = rectMask([[54, 0, 64, 6]]); // a corner logo off the product: cut
    const scene = photo([{ mask: real, rgba: PRODUCT }, { mask: person, rgba: [190, 150, 120, 255] }]);
    const realMask = or(real, rectMask([[52, 0, 58, 6]])); // the product mask bleeds into 40% of the corner logo
    const parts: Part[] = [{ id: 'product', kind: 'product', mask: realMask }, { id: 'product:1', kind: 'product', mask: floorFake },
      { id: 'person:0', kind: 'person', mask: person }, { id: 'label', kind: 'label', mask: onProduct },
      { id: 'corner-logo', kind: 'logo', mask: corner }, { id: 'sam-floor', kind: 'floor', mask: minus(samFloor, person) }];
    const d0 = dropped.count;
    const out = await render(cutout('solid'), scene, parts);
    expect(Array.from(keptAlpha(out.alpha))).toEqual(Array.from(minus(realMask, person, corner)));
    expect(dropped.count - d0).toBe(1);
  });

  it('the bound is the exported 0.6', () => {
    expect((opSource as unknown as { WHOLE_WHERE_PLANE_SHARE?: number }).WHOLE_WHERE_PLANE_SHARE).toBe(0.6);
  });
});
