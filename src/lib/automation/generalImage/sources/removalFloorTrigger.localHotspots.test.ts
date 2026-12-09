import { describe, expect, it } from 'vitest';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureMarkContourAgreement, measureSegmentedMarkContour } from './generatedDraftSelection';
import { measureRemovalDraftDefects, shouldEscalateRemoval } from './removalFloorTrigger';

/**
 * Local-hotspot witness reads: a defect confined to one stretch of the outline, a few interior blocks, small mark
 * components, or a shadow longer than the near band. Each case is synthetic; each pairs a dirty draft with its clean
 * fill of the same scene.
 */

type Rgb = readonly [number, number, number];

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeRaster(width: number, height: number, pixel: (x: number, y: number) => Rgb): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const [r, g, b] = pixel(x, y);
      data[o] = Math.max(0, Math.min(255, Math.round(r)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function maskOf(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (inside(x, y)) alpha[y * width + x] = 255;
  return alpha;
}

function matteOf(width: number, height: number, inside: (x: number, y: number) => boolean): ResolvedMatte {
  return { roi: { x: 0, y: 0, width, height }, alpha: maskOf(width, height, inside), band: new Uint8Array(width * height), reliable: true };
}

function field(width: number, height: number, seed: number, pixel: (x: number, y: number, noise: number) => Rgb): Rgb[] {
  const noise = rng(seed);
  const out: Rgb[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.push(pixel(x, y, noise() - 0.5));
  return out;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const overlaps = (box: PixelRect, x0: number, y0: number, x1: number, y1: number) =>
  box.x < x1 && box.x + box.width > x0 && box.y < y1 && box.y + box.height > y0;

describe('contour-segment: a ghost outline across a light and a dark backdrop', () => {
  // A mid-grey cable crosses pale board (left) and a dark mat (right): its inward step is negative on one side and
  // positive on the other, so the whole-outline sum cancels.
  const W = 180, H = 100;
  const ground = field(W, H, 11, (x, _y, n) => (x < 90 ? [205 + 6 * n, 200 + 6 * n, 192 + 6 * n] : [48 + 6 * n, 46 + 6 * n, 44 + 6 * n]));
  const groundAt = (x: number, y: number) => ground[y * W + x]!;
  const onCable = (x: number, y: number) => x >= 12 && x < W - 12 && y >= 46 && y <= 53;
  const cable: Rgb = [128, 124, 120];
  const before = makeRaster(W, H, (x, y) => (onCable(x, y) ? cable : groundAt(x, y)));
  const matte = matteOf(W, H, (x, y) => x >= 10 && x < W - 10 && y >= 44 && y <= 55);
  const core = maskOf(W, H, onCable);
  const ghost = makeRaster(W, H, (x, y) => (onCable(x, y) ? mix(groundAt(x, y), cable, 0.45) : groundAt(x, y)));
  const clean = makeRaster(W, H, groundAt);

  it('the whole-outline read returns nothing on the ghost (the cancellation the segment read fixes)', () => {
    expect(measureMarkContourAgreement(before, ghost, core, true)).toBeNull();
    const segmented = measureSegmentedMarkContour(before, ghost, core);
    expect(segmented?.retained).toBeGreaterThan(0.4);
    expect(segmented?.cells).toBeGreaterThanOrEqual(4);
  });

  it('flags the ghost as contour-segment with a box on the cable, and escalates it', () => {
    const witness = measureRemovalDraftDefects({ before, draft: ghost, matte, core });
    expect(witness.kinds).toContain('contour-segment');
    const spot = witness.localHotspots?.find(item => item.kind === 'contour-segment');
    expect(spot?.advisory).toBe(false);
    expect(overlaps(spot!.box, 12, 46, W - 12, 54)).toBe(true);
    expect(shouldEscalateRemoval(witness).reason).toContain('contour-segment');
  });

  it('keeps the clean fill of the same cable clean', () => {
    const witness = measureRemovalDraftDefects({ before, draft: clean, matte, core });
    expect(witness.kinds).toEqual([]);
    expect(witness.localHotspots).toBeUndefined();
  });
});

describe('small-object (advisory): specks narrower than the outline ring', () => {
  // Wood: warm base, wavy grain, per-pixel noise. Three dark specks 7 px across: the tonal ring needs 7 px of interior.
  const W = 200, H = 140;
  const wood = field(W, H, 7, (x, y, n) => {
    const grain = 22 * Math.sin(y * 0.85 + 1.6 * Math.sin(x * 0.045)) + 9 * Math.sin(y * 2.3 + x * 0.11);
    return [150 + grain + 12 * n, 104 + grain * 0.8 + 12 * n, 62 + grain * 0.5 + 12 * n];
  });
  const woodAt = (x: number, y: number) => wood[y * W + x]!;
  const specks = [[50, 40], [120, 92], [160, 58]] as const;
  const near = (x: number, y: number, r: number) => specks.some(([cx, cy]) => Math.hypot(x - cx, y - cy) <= r);
  const ink: Rgb = [34, 26, 22];
  const before = makeRaster(W, H, (x, y) => (near(x, y, 3.5) ? ink : woodAt(x, y)));
  const matte = matteOf(W, H, (x, y) => near(x, y, 6.5));
  const core = maskOf(W, H, (x, y) => near(x, y, 3.5));
  const ghost = makeRaster(W, H, (x, y) => (near(x, y, 3.5) ? mix(woodAt(x, y), ink, 0.55) : woodAt(x, y)));
  const clean = makeRaster(W, H, woodAt);

  it('boxes specks left at half strength as an advisory hotspot (never a kind: see review 1)', () => {
    const witness = measureRemovalDraftDefects({ before, draft: ghost, matte, core }, { advisory: true });
    expect(witness.kinds).not.toContain('small-object');
    expect(witness.kinds).not.toContain('tonal-ring');
    const spot = witness.localHotspots!.find(item => item.kind === 'small-object')!;
    expect(spot.advisory).toBe(true);
    for (const [cx, cy] of specks) expect(overlaps(spot.box, cx - 1, cy - 1, cx + 1, cy + 1)).toBe(true);
    // Not read at all without the advisory option.
    expect(measureRemovalDraftDefects({ before, draft: ghost, matte, core }).localHotspots).toBeUndefined();
  });

  it('keeps the clean fill of the same specks clean', () => {
    expect(measureRemovalDraftDefects({ before, draft: clean, matte, core }).kinds).toEqual([]);
  });
});

describe('advisory hotspots: boxed for review, never a defect on their own', () => {
  const W = 200, H = 120;
  const ground = field(W, H, 5, (_x, _y, n) => [150 + 6 * n, 140 + 6 * n, 128 + 6 * n]);
  const groundAt = (x: number, y: number) => ground[y * W + x]!;
  const inBox = (x: number, y: number) => x >= 40 && x < 160 && y >= 40 && y < 80;
  const before = makeRaster(W, H, (x, y) => (inBox(x, y) ? [70, 60, 50] : groundAt(x, y)));
  const matte = matteOf(W, H, inBox);

  it('boxes a sharp step along one 24 px stretch of a long edge (seam-local)', () => {
    const stepped = (x: number, y: number) => inBox(x, y) && x >= 96 && x < 120 && y < 46;
    const draft = makeRaster(W, H, (x, y) => (stepped(x, y) ? mix(groundAt(x, y), [255, 255, 255], 0.25) : groundAt(x, y)));
    const witness = measureRemovalDraftDefects({ before, draft, matte }, { advisory: true });
    const spot = witness.localHotspots?.find(item => item.kind === 'seam-local');
    expect(spot?.advisory).toBe(true);
    expect(overlaps(spot!.box, 96, 40, 120, 46)).toBe(true);
    expect(witness.kinds).not.toContain('seam-local');
  });

  it('boxes a flat patch over a quarter of a textured fill (blur-local)', () => {
    const W2 = 220, H2 = 140;
    const wood = field(W2, H2, 9, (x, y, n) => {
      const grain = 22 * Math.sin(y * 0.85 + 1.6 * Math.sin(x * 0.045)) + 9 * Math.sin(y * 2.3 + x * 0.11);
      return [150 + grain + 12 * n, 104 + grain * 0.8 + 12 * n, 62 + grain * 0.5 + 12 * n];
    });
    const woodAt = (x: number, y: number) => wood[y * W2 + x]!;
    const inFill = (x: number, y: number) => x >= 30 && x < 190 && y >= 30 && y < 110;
    const flat = (x: number, y: number) => x >= 140 && x < 188 && y >= 32 && y < 80;
    const beforeWood = makeRaster(W2, H2, (x, y) => (inFill(x, y) ? [60, 50, 40] : woodAt(x, y)));
    const draft = makeRaster(W2, H2, (x, y) => (flat(x, y) ? [150, 104, 62] : woodAt(x, y)));
    const witness = measureRemovalDraftDefects({ before: beforeWood, draft, matte: matteOf(W2, H2, inFill) }, { advisory: true });
    expect(witness.kinds).not.toContain('texture-collapse');
    const spot = witness.localHotspots?.find(item => item.kind === 'blur-local');
    expect(spot?.advisory).toBe(true);
    expect(overlaps(spot!.box, 140, 32, 188, 80)).toBe(true);
    expect(witness.kinds).not.toContain('blur-local');
  });

  // A soft shadow reaching 36 px out on every side: the near test's 12-24 px reference ring sits inside it, so the plane
  // fitted there is the shadow and the 1-10 px band reads unshaded.
  it('boxes a 36 px cast shadow the 1-10 px band misses (cast-shadow-far)', () => {
    const W3 = 260, H3 = 200;
    const floor = field(W3, H3, 3, (_x, _y, n) => [190 + 3 * n, 180 + 3 * n, 168 + 3 * n]);
    const object = (x: number, y: number) => x >= 80 && x < 140 && y >= 70 && y < 130;
    const shadow = (x: number, y: number) => x >= 42 && x < 178 && y >= 32 && y < 168;
    const floorAt = (x: number, y: number): Rgb => {
      const c = floor[y * W3 + x]!;
      return shadow(x, y) ? [c[0] * 0.62, c[1] * 0.62, c[2] * 0.62] : c;
    };
    const beforeFloor = makeRaster(W3, H3, (x, y) => (object(x, y) ? [40, 60, 120] : floorAt(x, y)));
    const objectMatte = matteOf(W3, H3, (x, y) => x >= 78 && x < 142 && y >= 68 && y < 132);
    // The fill continues the shadowed floor (the object's own footprint is in its shadow too).
    const draft = makeRaster(W3, H3, floorAt);
    const witness = measureRemovalDraftDefects({ before: beforeFloor, draft, matte: objectMatte }, { advisory: true });
    expect(witness.kinds).not.toContain('cast-shadow');
    // Only on request: the deciding witness skips the advisory reads.
    expect(measureRemovalDraftDefects({ before: beforeFloor, draft, matte: objectMatte }).localHotspots).toBeUndefined();
    const spot = witness.localHotspots?.find(item => item.kind === 'cast-shadow-far');
    expect(spot?.advisory).toBe(true);
    expect(overlaps(spot!.box, 150, 80, 175, 125) && overlaps(spot!.box, 45, 35, 75, 60)).toBe(true);
    expect(witness.defect).toBe(false);
  });

  it('reports no hotspot on a clean fill of the same box', () => {
    const witness = measureRemovalDraftDefects({ before, draft: makeRaster(W, H, groundAt), matte }, { advisory: true });
    expect(witness.localHotspots).toBeUndefined();
    expect(witness.kinds).toEqual([]);
  });
});
