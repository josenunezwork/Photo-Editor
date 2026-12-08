import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clickFollowUpPoint,
  fillSmallHoles,
  pickClickCandidate,
  promptCandidateStats,
  removeSmallIslands,
  resolveClickMask,
  resolveClickPairMask,
  resolveStrokeMask,
  selectClickPairPlane,
  selectClickPlane,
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

describe('candidate statistics from logits', () => {
  it('measures coverage, click containment and frame edges on the 256 plane', () => {
    const decode = decodeOf([[64, 128, 128, 192], [0, 0, 256, 128], null], [0.5, 0.9, 0.1]);
    const [a, b, c] = promptCandidateStats(decode, [{ x: 400, y: 600 }], 1024, 1024);
    expect(a).toMatchObject({ coverage: 1 / 16, contains: 1, edges: 0 });
    expect(b).toMatchObject({ coverage: 0.5, contains: 0, edges: 3 });
    expect(c).toMatchObject({ coverage: 0, contains: 0, edges: 0 });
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
