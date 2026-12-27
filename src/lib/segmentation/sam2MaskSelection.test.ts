import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clickContactSeeds,
  clickFollowUpPoint,
  clickSeedPoints,
  fillSmallHoles,
  pickClickCandidate,
  promptCandidateStats,
  removeSmallIslands,
  resolveClickMarkMask,
  resolveClickMask,
  resolveClickPairMask,
  resolveStrokeMask,
  resolveSurfaceMask,
  selectClickMarkPlane,
  selectClickPairPlane,
  selectClickPlane,
  selectClickSeedPlane,
  selectStrokePlane,
  upsamplePromptLogits,
  type PromptCandidateStats,
  type PromptPointDecode,
} from './sam2MaskSelection';

const M = 256;

/** A decoder answer whose candidates are axis-aligned boxes in 256-square plane cells: [x0, y0, x1, y1) or null. */
function decodeOf(boxes: readonly ([number, number, number, number] | null)[], iou: readonly number[]) {
  const logits = new Float32Array(3 * M * M).fill(-8);
  boxes.forEach((box, k) => {
    if (!box) return;
    const [x0, y0, x1, y1] = box;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) logits[k * M * M + y * M + x] = 8;
  });
  return { logits, iou };
}

// Click statistics measured by the markseg spike (raw/results.json, 2026-12-08) on 8 demo and 8 untuned cross-check
// photos: per candidate [predicted IoU, coverage, holds the click]. The last column is what the plan's
// "largest valid candidate" rule picked. Frame-edge counts were not recorded; these masks are object-sized.
const SPIKE_CLICKS: readonly [string, readonly (readonly [number, number, number])[], number][] = [
  ['lamp', [[0.620, 0.1050, 1], [0.825, 0.0567, 1], [0.911, 0.0775, 1]], 2],
  ['sneaker', [[0.185, 0.4333, 1], [0.833, 0.0538, 1], [0.371, 0.1635, 1]], 1],
  ['watch-face', [[0.017, 0.0434, 1], [0.274, 0.0003, 1], [0.844, 0.0011, 1]], 2],
  ['cable', [[0.305, 0.0559, 1], [0.111, 0.0037, 1], [0.265, 0.0117, 1]], 0],
  ['headphones', [[0.254, 0.2292, 1], [0.844, 0.0294, 1], [0.442, 0.0716, 1]], 1],
  ['mug', [[0.934, 0.1747, 1], [0.894, 0.1504, 1], [0.919, 0.1572, 1]], 0],
  ['backpack', [[0.893, 0.0511, 1], [0.055, 0.0024, 1], [0.638, 0.0365, 1]], 0],
  ['watch-dial', [[0.004, 0.0437, 1], [0.786, 0.0001, 0], [0.007, 0.0309, 1]], 1],
  ['bottle', [[0.844, 0.1398, 1], [0.618, 0.0696, 1], [0.818, 0.1248, 1]], 0],
  ['cat-backpack2', [[0.134, 0.3224, 1], [0.621, 0.0244, 1], [0.891, 0.0385, 1]], 2],
  ['cat-bottle2', [[0.953, 0.2572, 1], [0.817, 0.2052, 1], [0.916, 0.2319, 1]], 0],
  ['cat-candle2', [[0.958, 0.2214, 1], [0.791, 0.1705, 1], [0.938, 0.2197, 1]], 0],
  ['cat-headphones2', [[0.288, 0.1870, 1], [0.822, 0.0285, 1], [0.812, 0.0336, 1]], 2],
  ['cat-lamp2', [[0.744, 0.0925, 1], [0.971, 0.0636, 1], [0.882, 0.0637, 1]], 2],
  ['cat-mug2', [[0.964, 0.1922, 1], [0.848, 0.1529, 1], [0.990, 0.1920, 1]], 0],
  ['cat-sneaker2', [[0.478, 0.1116, 1], [0.002, 0.0001, 1], [0.120, 0.0069, 1]], 0],
  ['cat-vase2', [[0.989, 0.2806, 1], [0.199, 0.0697, 1], [0.989, 0.2802, 1]], 0],
];

const stats = (rows: readonly (readonly [number, number, number])[], edges = 0): PromptCandidateStats[] =>
  rows.map(([iou, coverage, contains], index) => ({ index, iou, coverage, contains, edges }));

describe('click rule (c0-first)', () => {
  it('takes the whole-object candidate on every spike click, where the plan rule did not', () => {
    let planDisagrees = 0;
    for (const [id, rows, planPick] of SPIKE_CLICKS) {
      expect(pickClickCandidate(stats(rows)), id).toBe(0);
      if (planPick !== 0) planDisagrees++;
    }
    // The plan's ranking left c0 on 8 of 17 clicks (lamp shade, one sneaker panel, watch hands, one earcup...).
    expect(planDisagrees).toBe(8);
  });

  it('falls back to the largest object-sized candidate that holds the click when c0 is the background', () => {
    expect(pickClickCandidate(stats([[0.9, 0.82, 1], [0.86, 0.05, 1], [0.88, 0.12, 1]]))).toBe(2);
    // c0 misses the click.
    expect(pickClickCandidate(stats([[0.9, 0.2, 0], [0.86, 0.05, 1], [0.7, 0.12, 1]]))).toBe(1);
  });

  it('refuses a background click instead of answering with the best-scoring wall', () => {
    // The untuned white-on-white sneaker stroke point: c0 covered 0.82 and the spike's argmax fallback let it through.
    expect(pickClickCandidate(stats([[0.95, 0.82, 1], [0.9, 0.78, 1], [0.92, 0.7, 1]]))).toBeNull();
    // Object-sized but spread across three frame edges: the table top.
    expect(pickClickCandidate([
      { index: 0, iou: 0.9, coverage: 0.8, contains: 1, edges: 4 },
      { index: 1, iou: 0.9, coverage: 0.5, contains: 1, edges: 3 },
      { index: 2, iou: 0.3, coverage: 0.01, contains: 1, edges: 0 },
    ])).toBeNull();
  });
});

describe('click rule: a thin thing lying on a surface', () => {
  // First-decode stats measured on the thinselect set (real SAM 2.1 Tiny, 2026-12-08): per candidate
  // [predicted IoU, coverage, frame edges, share inside candidate 0]; every candidate holds the click.
  const measured = (rows: readonly (readonly [number, number, number, number])[]): PromptCandidateStats[] =>
    rows.map(([iou, coverage, edges, insideFirst], index) => ({ index, iou, coverage, contains: 1, edges, insideFirst }));

  it('takes the thin thing, not the surface c0 found beside it', () => {
    // A spoon on its saucer: c0 is the saucer, c2 the whole spoon.
    expect(pickClickCandidate(measured([[0.12, 0.207, 0, 1], [0.54, 0.024, 0, 0.49], [0.94, 0.031, 0, 0.44]]))).toBe(2);
    // A chain on linen: c0 is the linen the chain encloses, c2 the chain.
    expect(pickClickCandidate(measured([[0.05, 0.262, 1, 1], [0.49, 0.014, 0, 0.7], [0.74, 0.024, 0, 0.68]]))).toBe(2);
    // A stroke point on a bag's strap: c0 is the backdrop between strap and bag, c1 the strap.
    expect(pickClickCandidate(measured([[0.02, 0.403, 1, 1], [0.68, 0.011, 0, 0.08], [0.04, 0.047, 0, 0.58]]))).toBe(1);
  });

  it('keeps c0 when the confident small candidate is a part of c0, the model is unsure, or c0 is the backdrop', () => {
    // Teapot handle, pendant: parts inside the whole object.
    expect(pickClickCandidate(measured([[0.1, 0.412, 0, 1], [0.93, 0.038, 0, 0.95], [0.91, 0.038, 0, 0.95]]))).toBe(0);
    expect(pickClickCandidate(measured([[0.13, 0.023, 0, 1], [0.95, 0.002, 0, 0.99], [0.84, 0.003, 0, 0.98]]))).toBe(0);
    // Pickguard: c2 is partly outside c0, but the model is not confident about it.
    expect(pickClickCandidate(measured([[0.15, 0.211, 0, 1], [0.98, 0.019, 0, 0.99], [0.54, 0.04, 0, 0.63]]))).toBe(0);
    // A lamp cord: c0 is the backdrop; the cord-sized c1 scores 0.02 (left as it is: no signal to act on).
    expect(pickClickCandidate(measured([[0.95, 0.193, 3, 1], [0.02, 0.004, 0, 0.71], [0.8, 0.182, 3, 0.99]]))).toBe(0);
    // A backdrop click whose c1 is a confident piece of the same backdrop.
    expect(pickClickCandidate(measured([[0.23, 0.634, 3, 1], [0.85, 0.113, 1, 1], [0.79, 0.147, 2, 0.99]]))).toBe(0);
    // Stats without the inside share (older callers) read as inside: c0-first as before.
    expect(pickClickCandidate(stats([[0.12, 0.207, 1], [0.54, 0.024, 1], [0.94, 0.031, 1]]))).toBe(0);
  });

  it('turns a stroke along a chain on linen into the chain', () => {
    const W = 1536, H = 1024;
    const at = (cx: number, cy: number) => ({ x: (cx * W) / M, y: (cy * H) / M });
    // Each point's c0 is a patch of linen beside the chain (alternating sides); c2 is the chain, a 2-cell line.
    const point = (cx: number, side: number): PromptPointDecode => ({
      ...decodeOf([side ? [cx - 20, 100, cx + 20, 129] : [cx - 20, 127, cx + 20, 160], null, [40, 127, 220, 129]], [0.05, 0.3, 0.74]),
      point: at(cx, 128),
    });
    const choice = selectStrokePlane([point(60, 0), point(100, 1), point(140, 0), point(180, 1)], W, H)!;
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(180 * 2);
  });
});

describe('candidate statistics from logits', () => {
  it('measures coverage, click containment and frame edges on the 256 plane', () => {
    const decode = decodeOf([[64, 128, 128, 192], [0, 0, 256, 128], null], [0.5, 0.9, 0.1]);
    const [a, b, c] = promptCandidateStats(decode, [{ x: 400, y: 600 }], 1024, 1024);
    expect(a).toMatchObject({ coverage: 1 / 16, contains: 1, edges: 0 });
    expect(b).toMatchObject({ coverage: 0.5, contains: 0, edges: 3 });
    expect(c).toMatchObject({ coverage: 0, contains: 0, edges: 0 });
  });

  it('measures the share of each candidate inside candidate 0', () => {
    const decode = decodeOf([[0, 0, 100, 100], [50, 0, 150, 100], [0, 0, 20, 20]], [0.5, 0.9, 0.9]);
    expect(promptCandidateStats(decode, [], 1024, 1024).map((s) => s.insideFirst)).toEqual([1, 0.5, 1]);
  });

  it('refuses a decoder answer of the wrong shape', () => {
    expect(() => promptCandidateStats({ logits: new Float32Array(10), iou: [0, 0, 0] }, [], 10, 10)).toThrow();
  });
});

describe('stroke rule (E)', () => {
  const W = 1536, H = 1024;
  const at = (cx: number, cy: number) => ({ x: (cx * W) / M, y: (cy * H) / M });

  it('unions the per-point whole-object masks of a multi-part object', () => {
    const shade: PromptPointDecode = { ...decodeOf([[40, 20, 100, 60], null, null], [0.3, 0.9, 0.9]), point: at(70, 40) };
    const base: PromptPointDecode = { ...decodeOf([[60, 60, 80, 120], null, null], [0.2, 0.9, 0.9]), point: at(70, 100) };
    const choice = selectStrokePlane([shade, base], W, H)!;
    expect(choice.dropped).toBe(0);
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(60 * 40 + 20 * 60);
  });

  it('drops a stroke point that landed on the background, or whose mask is a coverage outlier', () => {
    const object = (cx: number, cy: number): PromptPointDecode => ({ ...decodeOf([[100, 100, 140, 140], null, null], [0.9, 0.5, 0.5]), point: at(cx, cy) });
    const backdrop: PromptPointDecode = { ...decodeOf([[0, 0, 256, 220], [0, 0, 256, 200], [0, 0, 256, 190]], [0.95, 0.9, 0.92]), point: at(10, 10) };
    const floor: PromptPointDecode = { ...decodeOf([[60, 150, 256, 240], null, null], [0.8, 0.1, 0.1]), point: at(200, 200) };
    const choice = selectStrokePlane([object(110, 110), object(130, 130), backdrop, floor], W, H)!;
    expect(choice.dropped).toBe(2);
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(40 * 40);
  });

  it('drops the tail of a stroke that ran off the object onto the table beside it', () => {
    // As measured in the Ask browser proof: five sampled points on the mug give the mug; three past its edge give a
    // table region that is object-sized, touches two frame edges and is under 3x the median coverage, so only the
    // stroke-share rule (3/8 against 5/8) tells it apart.
    const mug = (cx: number, cy: number): PromptPointDecode => ({ ...decodeOf([[80, 60, 160, 170], null, null], [0.9, 0.5, 0.5]), point: at(cx, cy) });
    const table = (cx: number, cy: number): PromptPointDecode => ({ ...decodeOf([[160, 150, 256, 256], null, null], [0.8, 0.5, 0.5]), point: at(cx, cy) });
    const choice = selectStrokePlane([mug(90, 70), mug(110, 90), mug(130, 110), mug(150, 130), mug(140, 150), table(180, 200), table(210, 220), table(240, 240)], W, H)!;
    expect(choice.dropped).toBe(3);
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(80 * 110);
  });

  it('keeps a headphone stroke as tight as a Point pick: one loose hull and one point on the fabric add nothing', () => {
    // Measured on the headphones demo photo: five points give the headphones, one a hull that also takes a rim of
    // fabric, one the fabric inside the band (no overlap with the rest).
    const tight = (cx: number, cy: number): PromptPointDecode => ({ ...decodeOf([[60, 60, 200, 200], null, null], [0.9, 0.5, 0.5]), point: at(cx, cy) });
    const hull: PromptPointDecode = { ...decodeOf([[40, 40, 220, 220], null, null], [0.4, 0.5, 0.5]), point: at(70, 70) };
    const fabric: PromptPointDecode = { ...decodeOf([[10, 10, 50, 50], null, null], [0.6, 0.5, 0.5]), point: at(20, 20) };
    const choice = selectStrokePlane([tight(70, 100), tight(100, 70), tight(150, 70), tight(190, 100), tight(150, 190), hull, fabric], W, H)!;
    expect(choice.dropped).toBe(1);
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(140 * 140);
  });

  it('keeps every part of a lamp whose points each saw a different overlapping part', () => {
    // Measured on the lamp: arm+shade, shade, arm+base, arm+base: each pixel is seen by at least two points.
    const armShade = (cy: number): PromptPointDecode => ({ ...decodeOf([[20, 20, 120, 200], null, null], [0.6, 0.5, 0.5]), point: at(30, cy) });
    const armBase = (cy: number): PromptPointDecode => ({ ...decodeOf([[20, 100, 120, 250], null, null], [0.6, 0.5, 0.5]), point: at(30, cy) });
    const choice = selectStrokePlane([armShade(30), armShade(60), armBase(150), armBase(200)], W, H)!;
    expect(choice.dropped).toBe(0);
    let area = 0;
    for (const v of choice.plane) if (v > 0) area++;
    expect(area).toBe(100 * 230);
  });

  it('keeps both objects of a stroke split evenly between them, for the Brush gate to judge', () => {
    const left = (cy: number): PromptPointDecode => ({ ...decodeOf([[20, 100, 80, 160], null, null], [0.9, 0.5, 0.5]), point: at(50, cy) });
    const right = (cy: number): PromptPointDecode => ({ ...decodeOf([[150, 100, 210, 160], null, null], [0.9, 0.5, 0.5]), point: at(180, cy) });
    expect(selectStrokePlane([left(110), left(130), right(110), right(130)], W, H)!.dropped).toBe(0);
  });

  it('returns null when every stroke point is background', () => {
    const backdrop: PromptPointDecode = { ...decodeOf([[0, 0, 256, 256], [0, 0, 256, 256], [0, 0, 256, 256]], [0.9, 0.9, 0.9]), point: at(5, 5) };
    expect(selectStrokePlane([backdrop], W, H)).toBeNull();
    expect(resolveStrokeMask([backdrop], W, H)).toBeNull();
  });
});

describe('click follow-up (two positive points)', () => {
  const W = 1536, H = 1024;
  const at = (cx: number, cy: number) => ({ x: ((cx + 0.5) * W) / M, y: ((cy + 0.5) * H) / M });
  const click = at(100, 60);
  // The click alone: a bottle without its cap (body 80..120 x 40..200).
  const body = decodeOf([[80, 40, 120, 200], null, null], [0.85, 0.6, 0.8]);
  const pairOf = (boxes: Parameters<typeof decodeOf>[0], iou: readonly number[], far = at(100, 198)) =>
    ({ ...decodeOf(boxes, iou), point: far, points: [click, far] });
  const area = (plane: Float32Array) => plane.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);

  it('asks again at the interior cell of the mask farthest from the click', () => {
    const far = clickFollowUpPoint(body, click, W, H)!;
    // Farthest interior cell: one cell in from the body's far corner (x 81 or 118, y 198).
    expect(Math.round((far.y * M) / H - 0.5)).toBe(198);
    expect([81, 118]).toContain(Math.round((far.x * M) / W - 0.5));
    const backdrop = decodeOf([[0, 0, 256, 256], [0, 0, 256, 256], [0, 0, 256, 256]], [0.9, 0.9, 0.9]);
    expect(clickFollowUpPoint(backdrop, click, W, H)).toBeNull();
  });

  it('adds an attached part the click alone missed (the bottle cap)', () => {
    const withCap = pairOf([[80, 30, 120, 200], null, null], [0.8, 0.5, 0.5]);
    const decision = selectClickPairPlane(body, withCap, click, W, H);
    expect(decision.reason).toBe('pair');
    expect(area(decision.choice!.plane)).toBe(40 * 170);
  });

  it('takes the qualifying candidate the model rates highest', () => {
    const two = pairOf([[80, 30, 120, 200], [80, 20, 120, 200], null], [0.4, 0.9, 0.5]);
    expect(area(selectClickPairPlane(body, two, click, W, H).choice!.plane)).toBe(40 * 180);
  });

  it('keeps exactly the click alone when the second answer is not the same object plus a part', () => {
    const alone = selectClickPlane(body, click, W, H)!.plane;
    const cases: [string, Parameters<typeof decodeOf>[0]][] = [
      // The table under it: more than doubles the mask.
      ['grows-too-much', [[40, 40, 200, 240], null, null]],
      // Reaches the frame's bottom edge, which the click alone did not touch (the lamp's base, measured).
      ['more-frame-edges', [[80, 40, 120, 256], null, null]],
      // A second object elsewhere in the frame, not touching the first.
      ['detached', [[0, 0, 256, 0], null, null]],
      // Shifted onto a neighbour: keeps under 90 % of the first.
      ['loses-first', [[100, 40, 160, 200], null, null]],
      // Nothing worth a change.
      ['no-growth', [[80, 39, 120, 200], null, null]],
      // Frame-sized: the background.
      ['no-pair-candidate', [[0, 0, 256, 256], null, null]],
    ];
    for (const [reason, boxes] of cases) {
      const second = reason === 'detached'
        ? { ...pairOf([[80, 40, 120, 200], null, null], [0.8, 0.5, 0.5]), logits: (() => {
          const d = decodeOf([[80, 30, 120, 200], null, null], [0.8, 0.5, 0.5]).logits;
          for (let y = 100; y < 140; y++) for (let x = 180; x < 220; x++) d[y * M + x] = 8;
          return d;
        })() }
        : pairOf(boxes, [0.8, 0.5, 0.5]);
      const decision = selectClickPairPlane(body, second, click, W, H);
      expect(decision.reason, reason).toBe(reason);
      expect(decision.choice!.plane, reason).toEqual(alone);
    }
  });

  it('is the click alone without a second decode, and nothing on a background click', () => {
    expect(selectClickPairPlane(body, null, click, W, H)).toMatchObject({ reason: 'first-only' });
    const small = { x: (click.x * 64) / W, y: (click.y * 48) / H };
    expect(resolveClickPairMask(body, null, small, 64, 48)!.alpha).toEqual(resolveClickMask(body, small, 64, 48)!.alpha);
    const backdrop = decodeOf([[0, 0, 256, 256], [0, 0, 256, 256], [0, 0, 256, 256]], [0.9, 0.9, 0.9]);
    expect(selectClickPairPlane(backdrop, null, click, W, H)).toEqual({ choice: null, reason: 'no-object' });
  });
});

describe('click contact seeds (a part the model sees as another object)', () => {
  const W = 1536, H = 1024;
  type Box = readonly [number, number, number, number];
  const at = (cx: number, cy: number) => ({ x: ((cx + 0.5) * W) / M, y: ((cy + 0.5) * H) / M });
  const cellOf = (p: { x: number; y: number }) => [Math.floor((p.x * M) / W), Math.floor((p.y * M) / H)];
  /** Like decodeOf, but each candidate is a union of boxes. */
  const partsOf = (candidates: readonly (readonly Box[])[], iou: readonly number[]) => {
    const logits = new Float32Array(3 * M * M).fill(-8);
    candidates.forEach((boxes, k) => {
      for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) logits[k * M * M + y * M + x] = 8;
    });
    return { logits, iou };
  };
  const area = (plane: Float32Array) => plane.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
  // The lamp as the model saw it (markbase, 2026-12-08): a click on the shade gives shade + neck + stem and stops at
  // the base; a point on the base gives stem + base. The stem is the shared part.
  const shade: Box = [100, 20, 180, 90], neck: Box = [40, 20, 100, 30], stem: Box = [40, 20, 50, 200], base: Box = [20, 200, 110, 240];
  const click = at(140, 50);
  const lampTop = partsOf([[shade, neck, stem], [shade], [shade, neck]], [0.6, 0.8, 0.9]);
  const first = selectClickPlane(lampTop, click, W, H)!;
  const seedOf = (boxes: readonly Box[], point = at(45, 206), iou = [0.7, 0.5, 0.9]) => ({ ...partsOf([boxes, [base], [base]], iou), point, points: [point] });
  const lampSeed = seedOf([stem, base]);

  it('seeds just beyond the outermost cells of the clicked part, ignoring specks and backdrop regions', () => {
    const seeds = clickContactSeeds(first.plane, click, W, H).map(cellOf);
    // Below the stem's foot (7 cells past row 199, at the stem's middle column), and left of the stem.
    expect(seeds).toContainEqual([45, 206]);
    expect(seeds).toContainEqual([33, 110]);
    // Above row 20 is row 13; right of the shade is column 186.
    expect(seeds.filter(([x, y]) => y === 13 || x === 186)).toHaveLength(2);
    const speck = first.plane.slice();
    speck[250 * M + 250] = 8;
    expect(clickContactSeeds(speck, click, W, H)).toEqual(clickContactSeeds(first.plane, click, W, H));
    // A wall region touching two frame edges is a backdrop: it is never grown.
    const wall = partsOf([[[0, 0, 120, 100]], [], []], [0.9, 0.1, 0.1]);
    expect(clickContactSeeds(selectClickPlane(wall, at(10, 10), W, H)!.plane, at(10, 10), W, H)).toEqual([]);
  });

  it('adds the lamp base, whose own mask shares the stem with the clicked mask', () => {
    const decision = selectClickSeedPlane(first, [lampSeed], W, H);
    expect(decision.seeds).toEqual(['joined']);
    const union = partsOf([[shade, neck, stem, base], [], []], [1, 0, 0]).logits.subarray(0, M * M);
    expect(area(decision.choice.plane)).toBe(area(union));
    expect(decision.choice.candidates).toEqual([0, 0]);
  });

  it('keeps exactly the clicked mask when a seed found something that is not a part of it', () => {
    const cases: [string, ReturnType<typeof seedOf>][] = [
      // A shadow or a neighbour touching the mask: shares nothing.
      ['no-shared-part', seedOf([base])],
      // A sliver along the outline: inside the mask but only a hair of it.
      ['no-shared-part', seedOf([[40, 195, 50, 200], [20, 200, 110, 260 - 20]])],
      // The wall behind it: object-sized by area but spanning three frame edges.
      ['backdrop', seedOf([[0, 0, 256, 150]], at(45, 100), [0.9, 0.1, 0.1])],
      // Shares the stem but reaches the frame's bottom edge, which the clicked mask did not touch.
      ['more-frame-edges', seedOf([stem, [20, 200, 110, 256]])],
      // Shares the stem but more than doubles the mask (the desk under the lamp).
      ['grows-too-much', seedOf([shade, neck, stem, [5, 150, 200, 250]])],
      // Only the stem again.
      ['no-growth', seedOf([stem], at(45, 150))],
      // The stem plus a second object elsewhere in the frame.
      ['detached', seedOf([stem, [200, 150, 240, 200]], at(45, 150))],
      // No object at the seed.
      ['no-object', { ...seedOf([[0, 0, 256, 256]], at(45, 206), [0.9, 0.9, 0.9]), logits: partsOf([[[0, 0, 256, 256]], [[0, 0, 256, 256]], [[0, 0, 256, 256]]], [0.9, 0.9, 0.9]).logits }],
    ];
    for (const [reason, seed] of cases) {
      const decision = selectClickSeedPlane(first, [seed], W, H);
      expect(decision.seeds, reason).toEqual([reason]);
      expect(decision.choice, reason).toBe(first);
    }
    // Two parts that each pass (+72 %, +71 %) but together more than double the mask: neither joins.
    const below = seedOf([stem, [10, 200, 200, 230]]);
    const beside = { ...seedOf([shade, [180, 20, 250, 100]]), point: at(186, 55) };
    expect(selectClickSeedPlane(first, [below], W, H).seeds).toEqual(['joined']);
    expect(selectClickSeedPlane(first, [beside], W, H).seeds).toEqual(['joined']);
    const both = selectClickSeedPlane(first, [below, beside], W, H);
    expect(both.seeds).toEqual(['grows-too-much', 'grows-too-much']);
    expect(both.choice).toBe(first);
  });

  it('runs the pair rule first and leaves a click without seeds byte-identical to it', () => {
    const decodes = [{ ...lampTop, point: click, points: [click] }];
    expect(selectClickMarkPlane(decodes, W, H)!.plane).toEqual(first.plane);
    expect(resolveClickMarkMask(decodes, W, H)!.alpha).toEqual(resolveClickPairMask(lampTop, null, click, W, H)!.alpha);
    expect(clickSeedPoints(decodes, W, H)).toEqual(clickContactSeeds(first.plane, click, W, H));
    expect(area(selectClickMarkPlane([...decodes, lampSeed], W, H)!.plane)).toBe(area(selectClickSeedPlane(first, [lampSeed], W, H).choice.plane));
    const backdrop = { ...partsOf([[[0, 0, 256, 256]], [[0, 0, 256, 256]], [[0, 0, 256, 256]]], [0.9, 0.9, 0.9]), point: click, points: [click] };
    expect(clickSeedPoints([backdrop], W, H)).toEqual([]);
    expect(selectClickMarkPlane([backdrop, lampSeed], W, H)).toBeNull();
  });
});

describe('mask finishing', () => {
  it('upsamples smoothly and keeps the plane registered to the frame', () => {
    const plane = new Float32Array(M * M).fill(-4);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) plane[y * M + x] = 4;
    const mask = upsamplePromptLogits(plane, 1000, 600);
    expect(mask[0]).toBe(255);
    expect(mask[290 * 1000 + 490]).toBe(255);
    expect(mask[310 * 1000 + 510]).toBe(0);
    expect(mask[599 * 1000 + 999]).toBe(0);
  });

  it('fills small enclosed speckle holes but keeps a large hole and background at the edge', () => {
    const w = 100, h = 100, mask = new Uint8Array(w * h);
    for (let y = 10; y < 90; y++) for (let x = 0; x < 90; x++) mask[y * w + x] = 255;
    mask[50 * w + 50] = 0; // speckle
    for (let y = 30; y < 50; y++) for (let x = 20; x < 40; x++) mask[y * w + x] = 0; // handle hole, 400 px > 1 %
    for (let y = 70; y < 72; y++) mask[y * w + 0] = 0; // notch open to the frame edge
    const filled = fillSmallHoles(mask, w, h);
    expect(filled).toBe(1);
    expect(mask[50 * w + 50]).toBe(255);
    expect(mask[40 * w + 30]).toBe(0);
    expect(mask[70 * w + 0]).toBe(0);
  });

  it('removes stray islands unless a prompt point is on them', () => {
    const w = 100, h = 100, mask = new Uint8Array(w * h);
    for (let y = 10; y < 90; y++) for (let x = 10; x < 60; x++) mask[y * w + x] = 255;
    mask[5 * w + 80] = 255; // speck on a neighbour
    mask[95 * w + 95] = 255; // speck the person clicked
    mask[50 * w + 60] = 255; mask[51 * w + 61] = 255; // diagonal tail joined to the body (8-connected)
    const removed = removeSmallIslands(mask, w, h, [{ x: 95.4, y: 95.6 }]);
    expect(removed).toBe(1);
    expect(mask[5 * w + 80]).toBe(0);
    expect(mask[95 * w + 95]).toBe(255);
    expect(mask[51 * w + 61]).toBe(255);
  });

  it('resolves a click end to end to a document-sized 0/255 mask', () => {
    const decode = decodeOf([[64, 64, 192, 192], null, null], [0.2, 0.9, 0.9]);
    const mask = resolveClickMask(decode, { x: 400, y: 300 }, 800, 600)!;
    expect(mask.alpha).toHaveLength(800 * 600);
    expect(mask.coverage).toBeCloseTo(0.25, 2);
    expect(resolveClickMask(decode, { x: 10, y: 10 }, 800, 600)).toBeNull();
  });

  it('admits full-frame walls and backdrops in resolveSurfaceMask without picking low-IoU backdrops or small c0 fragments', () => {
    // 80% 4-edge studio backdrop: foreground click intentionally refuses it, surface mode keeps it.
    const wall = decodeOf([[0, 0, 256, 205], null, null], [0.92, 0.2, 0.2]);
    expect(resolveClickMask(wall, { x: 400, y: 200 }, 800, 600)).toBeNull();
    const surface = resolveSurfaceMask({ ...wall, point: { x: 400, y: 200 } }, 800, 600)!;
    expect(surface).not.toBeNull();
    expect(surface.coverage).toBeCloseTo(0.80, 1);

    // Thin object extending past the 80% surface: `candidateOnSurface` still prefers the foreground object.
    const onWall = decodeOf([[0, 0, 256, 205], [100, 180, 156, 250], null], [0.90, 0.85, 0.2]);
    const spoon = resolveSurfaceMask({ ...onWall, point: { x: 400, y: 445 } }, 800, 600)!;
    expect(spoon.coverage).toBeLessThan(0.10);

    // Low-IoU backdrop in c0 (80%, iou 0.15) with confident foreground object in c1 lying INSIDE c0 (15%, iou 0.94):
    // must pick c1 (not overwrite a person/object with a low-IoU backdrop).
    const lowIouBackdrop = decodeOf([[0, 0, 256, 205], [70, 50, 170, 148], null], [0.15, 0.94, 0.1]);
    const pickedObj = resolveSurfaceMask({ ...lowIouBackdrop, point: { x: 375, y: 230 } }, 800, 600)!;
    expect(pickedObj.coverage).toBeLessThan(0.20);

    // All candidates below PROMPT_MASK_IOU_FLOOR: refuse rather than accepting a low-IoU backdrop.
    const weakOnly = decodeOf([[0, 0, 256, 205], null, null], [0.40, 0.20, 0.10]);
    expect(resolveSurfaceMask({ ...weakOnly, point: { x: 400, y: 200 } }, 800, 600)).toBeNull();

    // Small fragment in c0 (10%, iou 0.55) with full high-IoU wall/grove in c1 (85%, iou 0.94): must pick c1.
    const fragAndFull = decodeOf([[10, 10, 90, 90], [0, 0, 256, 218], null], [0.55, 0.94, 0.2]);
    const fullSurface = resolveSurfaceMask({ ...fragAndFull, point: { x: 150, y: 120 } }, 800, 600)!;
    expect(fullSurface.coverage).toBeGreaterThan(0.80);
  });
});

describe('worker safety', () => {
  it('imports only from the segmentation model files', () => {
    for (const file of ['sam2MaskSelection.ts', 'sam2PromptEncode.ts', 'promptObjectModel.ts']) {
      const source = readFileSync(resolve(import.meta.dirname, file), 'utf8');
      for (const [, from] of source.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)) expect(from, file).toMatch(/^\.\/(promptObjectModel|sam2PromptEncode)$/);
      expect(source, file).not.toMatch(/\b(document|window)\./);
    }
  });
});
