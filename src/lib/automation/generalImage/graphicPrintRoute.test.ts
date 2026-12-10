import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';
import { alphaBounds, measureGraphicFidelity, type GraphicFidelityFailure } from './graphicFidelity';
import { composeGraphicPrint, GRAPHIC_PRINT_ROUTE, graphicPrintMask, graphicPrintPrompt, graphicPrintRetryKind, graphicPrintRetryPrompt, inkOutsideMask, judgeGraphicPrint, planGraphicPrint } from './graphicPrintRoute';
import { fitGraphicSurfaceReference } from './graphicSurfaceReference';
import type { InkColour } from './graphicSubstrate';

// Synthetic mark drawn here: a navy ring, an orange diamond and four 5x7 block glyphs, in asset units.
const NAVY = [0x1b, 0x2a, 0x4a] as const;
const ORANGE = [0xf2, 0x8c, 0x28] as const;
const GLYPHS: Record<string, readonly string[]> = {
  K: ['X...X', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.', 'X...X'],
  I: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', 'XXXXX'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  L: ['X....', 'X....', 'X....', 'X....', 'X....', 'X....', 'XXXXX'],
  E: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'XXXXX'],
};
const ASSET_W = 340, ASSET_H = 100;
const W = 1024, H = 640;
const CENTRE = { x: 512, y: 320 };
const PX = 1.2;
const HALF = ASSET_W * PX / 2;
const REGION: Rect = { x: 200, y: 160, width: 640, height: 320 };

function assetInk(u: number, v: number, word: string): 0 | 1 | 2 {
  if (u < 0 || v < 0 || u > ASSET_W || v > ASSET_H) return 0;
  if (Math.abs(u - 50) / 19 + Math.abs(v - 50) / 30 <= 1) return 2;
  const r = Math.hypot(u - 50, v - 50);
  if (r >= 35 && r <= 44) return 1;
  for (let g = 0; g < word.length; g++) {
    const col = Math.floor((u - 108 - g * 60) / 10), row = Math.floor((v - 15) / 10);
    if (col >= 0 && col < 5 && row >= 0 && row < 7 && GLYPHS[word[g]!]![row]![col] === 'X') return 1;
  }
  return 0;
}

function surface(colour: readonly number[] = [180, 150, 110]): RgbaImage {
  const data = new Uint8Array(W * H * 4);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, g = 0.9 + 0.1 * x / W, n = (rand() - 0.5) * 10;
    for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(colour[c]! * g + n)));
    data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

interface Draw {
  readonly word?: string;
  readonly navy?: readonly number[];
  /** Linear-light multiplier on the ink. */
  readonly light?: number;
  /** Frame offset from the centre (pixels) → offset on the flat print (pixels), i.e. the inverse of the print's shape. */
  readonly unbend?: (dx: number, dy: number) => [number, number];
}

function place(base: RgbaImage, spec: Draw = {}): { image: RgbaImage; alpha: Uint8Array } {
  const { word = 'KITE', navy = NAVY, light = 1, unbend = (dx, dy) => [dx, dy] } = spec;
  const data = new Uint8Array(base.data);
  const alpha = new Uint8Array(W * H);
  for (let y = CENTRE.y - 130; y < CENTRE.y + 130; y++) for (let x = CENTRE.x - 270; x < CENTRE.x + 270; x++) {
    let n = 0, o = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const [fx, fy] = unbend(x + (i + 0.5) / 3 - CENTRE.x, y + (j + 0.5) / 3 - CENTRE.y);
      const ink = assetInk(fx / PX + ASSET_W / 2, fy / PX + ASSET_H / 2, word);
      if (ink === 1) n++;
      if (ink === 2) o++;
    }
    if (!n && !o) continue;
    const a = (n + o) / 9, p = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) {
      const ink = (SRGB8_TO_LINEAR[navy[c]!]! * n + SRGB8_TO_LINEAR[ORANGE[c]!]! * o) / (n + o) * light;
      data[p + c] = encodeLinear(SRGB8_TO_LINEAR[base.data[p + c]!]! * (1 - a) + ink * a);
    }
    alpha[y * W + x] = Math.round(a * 255);
  }
  return { image: { width: W, height: H, data }, alpha };
}

/** A print wrapped on an upright cylinder of the given half-angle, seen slightly from above (the baseline bows). */
const wrap = (halfAngle: number, bow: number, sx = 1, sy = 1) => (dx: number, dy: number): [number, number] => {
  const R = HALF / halfAngle;
  const t = Math.max(-1, Math.min(1, dx / (R * Math.sin(halfAngle)) * Math.sin(halfAngle)));
  const along = R * Math.asin(Math.max(-0.999, Math.min(0.999, t)));
  const u = along / HALF;
  return [along / sx, (dy - bow * HALF * u * u) / sy];
};

const INKS: readonly InkColour[] = [
  { hex: '#1b2a4a', rgb: NAVY, lab: { l: 17.6, a: 3.2, b: -21.6 }, share: 0.75 },
  { hex: '#f28c28', rgb: ORANGE, lab: { l: 67.0, a: 30.0, b: 64.0 }, share: 0.25 },
];

const before = surface();
const local = place(before);
const LOOSE = graphicPrintMask(local.alpha, W, H, 40);
const TIGHT = graphicPrintMask(local.alpha, W, H, 10);
const judge = (paid: RgbaImage, mask = LOOSE) =>
  judgeGraphicPrint({ before, paid, localProjection: local.image, inkAlpha: local.alpha, mask, region: REGION, inkColours: INKS });
const WRAP = wrap(0.6, 0.06);

describe('planGraphicPrint', () => {
  it('refuses a same-colour surface before any spend and builds no mask', () => {
    const navySurface = surface([0x1c, 0x21, 0x30]);
    const plan = planGraphicPrint({ source: navySurface, region: REGION, inkAlpha: local.alpha, inkColours: INKS });
    expect(plan.refused).toBe(true);
    expect(plan).toMatchObject({ reason: 'same-colour-surface' });
    expect('mask' in plan).toBe(false);
  });

  it('sends the ink footprint grown by a few pixels, never the whole region', () => {
    const plan = planGraphicPrint({ source: before, region: REGION, inkAlpha: local.alpha, inkColours: INKS, surfaceWords: 'the box side' });
    if (plan.refused) throw new Error('refused');
    let maskPixels = 0, inkOutside = 0;
    for (let i = 0; i < plan.mask.length; i++) {
      if (plan.mask[i]) maskPixels++;
      else if (local.alpha[i]) inkOutside++;
    }
    expect(inkOutside).toBe(0);
    // 4% of the 109 px ink height; the old tenth (11 px) is what let the model grow the graphic into the slack.
    expect(plan.marginPx).toBe(4);
    expect(maskPixels).toBeLessThan(REGION.width * REGION.height * 0.3);
    expect(plan.prompt).toContain('#1B2A4A, #F28C28');
    expect(plan.prompt).toContain('the box side');
    // The size is said in words, and the model is told not to grow the graphic into the slack.
    const box = alphaBounds(local.alpha, W, H)!;
    expect(plan.prompt).toContain(`about ${String(box.width)} by ${String(box.height)} pixels`);
    expect(plan.prompt).toContain('Do not enlarge the graphic');
    expect(plan.prompt).not.toMatch(/fill that outline|exact outline/);
    expect(plan.prompt).toContain('do not tint the inks toward the surface colour');
  });

  it('caps the margin in pixels for a large graphic, and leaves a calibration margin as given', () => {
    const tall = new Uint8Array(W * H);
    for (let y = 100; y < 500; y++) for (let x = 300; x < 700; x++) if (Math.abs(Math.hypot(x - 500, y - 300) - 180) < 14) tall[y * W + x] = 255;
    const plan = planGraphicPrint({ source: before, region: REGION, inkAlpha: tall, inkColours: INKS });
    if (plan.refused) throw new Error('refused');
    expect(plan.marginPx).toBe(GRAPHIC_PRINT_ROUTE.maxMarginPx);
    // A ring keeps its hole in the outline that is sent.
    expect(plan.mask[300 * W + 500]).toBe(0);
    const calibration = planGraphicPrint({ source: before, region: REGION, inkAlpha: local.alpha, inkColours: INKS, maskMargin: 0.1 });
    if (calibration.refused) throw new Error('refused');
    expect(calibration.marginPx).toBe(11);
  });

  it('asks again with one sentence for what the first reply got wrong', () => {
    const verdict = (reason: 'ink-outside-mask' | 'surface-bend-at-bound' | 'fidelity', failures: readonly GraphicFidelityFailure[] = []) =>
      ({ reason, fidelity: reason === 'fidelity' ? { accepted: false, reason: failures[0]!, failures, measures: null } : null });
    expect(graphicPrintRetryKind(null)).toBe('size');
    expect(graphicPrintRetryKind(verdict('ink-outside-mask'))).toBe('size');
    expect(graphicPrintRetryKind(verdict('surface-bend-at-bound'))).toBe('size');
    expect(graphicPrintRetryKind(verdict('fidelity', ['stretched', 'colour-shift']))).toBe('size');
    expect(graphicPrintRetryKind(verdict('fidelity', ['transform-at-bound']))).toBe('size');
    expect(graphicPrintRetryKind(verdict('fidelity', ['missing-ink', 'colour-shift']))).toBe('shape');
    expect(graphicPrintRetryKind(verdict('fidelity', ['colour-shift']))).toBe('colour');
    expect(graphicPrintRetryKind(verdict('fidelity', ['lightness-shift']))).toBe('colour');
    const first = graphicPrintPrompt(INKS);
    const again = (['size', 'colour', 'shape'] as const).map(kind => graphicPrintRetryPrompt(first, kind));
    expect(new Set([first, ...again]).size).toBe(4);
    for (const prompt of again) expect(prompt.startsWith(`${first} A previous attempt`)).toBe(true);
    expect(again[0]).toContain('smaller');
    expect(again[1]).toContain('ink colours');
  });

  it('does not name an anti-aliased edge cluster as an ink', () => {
    expect(graphicPrintPrompt([...INKS, { hex: '#8e96a6', rgb: [142, 150, 166], lab: { l: 62, a: 0, b: -9 }, share: 0.03 }])).not.toContain('8E96A6');
  });
});

describe('composeGraphicPrint', () => {
  it.each([2, 0])('leaves every pixel outside the mask byte-identical, even when the reply changed the whole photo (feather %i)', feather => {
    const paid = place(surface([120, 160, 200]), { light: 0.8 }).image;
    const composite = composeGraphicPrint(before, paid, TIGHT, feather)!;
    let outsideChanged = 0, insideChanged = 0;
    for (let i = 0; i < TIGHT.length; i++) {
      const same = [0, 1, 2, 3].every(c => composite.data[i * 4 + c] === before.data[i * 4 + c]);
      if (!TIGHT[i] && !same) outsideChanged++;
      if (TIGHT[i] && !same) insideChanged++;
    }
    expect(outsideChanged).toBe(0);
    expect(insideChanged).toBeGreaterThan(10000);
  });

  it('refuses a reply of another size', () => {
    expect(composeGraphicPrint(before, { width: 8, height: 8, data: new Uint8Array(256) }, TIGHT)).toBeNull();
  });
});

describe('judgeGraphicPrint', () => {
  it('accepts a relit flat print and reports a flat surface', () => {
    const result = judge(place(before, { light: 0.8 }).image, TIGHT);
    expect(result.fidelity?.failures ?? []).toEqual([]);
    expect(result).toMatchObject({ accepted: true, surface: 'flat' });
  });

  it('accepts a correct wrap that the flat reference rejects', () => {
    const paid = place(before, { unbend: WRAP, light: 0.85 }).image;
    const composite = composeGraphicPrint(before, paid, LOOSE)!;
    const flatOnly = measureGraphicFidelity({ before, paid: composite, localProjection: local.image, inkAlpha: local.alpha, region: REGION, inkColours: INKS });
    expect(flatOnly.accepted).toBe(false);
    const result = judge(paid);
    expect(result.fidelity?.failures ?? []).toEqual([]);
    expect(result).toMatchObject({ accepted: true, surface: 'bent' });
    expect(result.warp!.edge).toBeGreaterThan(0.03);
    expect(result.warp!.bow).toBeGreaterThan(0.03);
  });

  it('accepts a print following a slanted, turned face', () => {
    const paid = place(before, { unbend: (dx, dy) => [dx, (dy - 0.07 * dx) / (1 + 0.05 * dx / HALF)] }).image;
    const result = judge(paid);
    expect(result).toMatchObject({ accepted: true, surface: 'bent' });
    expect(result.warp!.shear).toBeCloseTo(0.07, 1);
  });

  it('never accepts a wrapped print with a swapped letter', () => {
    const result = judge(place(before, { unbend: WRAP, word: 'KILE' }).image);
    expect(result.accepted).toBe(false);
    expect(result.fidelity!.failures).toEqual(expect.arrayContaining(['missing-ink']));
  });

  it('never accepts a wrapped print with a changed colour', () => {
    expect(judge(place(before, { unbend: WRAP, navy: [0x1b, 0x3a, 0x20] }).image).fidelity!.failures).toContain('colour-shift');
    expect(judge(place(before, { unbend: WRAP, navy: [0x4f, 0x6f, 0xa8] }).image).fidelity!.failures).toContain('lightness-shift');
  });

  it.each([
    ['8% wider, flat', (dx: number, dy: number): [number, number] => [dx / 1.08, dy]],
    ['8% taller, flat', (dx: number, dy: number): [number, number] => [dx, dy / 1.08]],
    ['8% wider, wrapped', wrap(0.6, 0.06, 1.08, 1)],
    ['8% taller, wrapped', wrap(0.6, 0.06, 1, 1.08)],
  ])('never accepts stretched proportions (%s)', (_name, unbend) => {
    const result = judge(place(before, { unbend }).image);
    expect(result.accepted).toBe(false);
  });

  it('rejects a slope steeper than the family allows', () => {
    const result = judge(place(before, { unbend: (dx, dy) => [dx, dy - 0.3 * dx] }).image, graphicPrintMask(local.alpha, W, H, 90));
    expect(result.accepted).toBe(false);
  });

  it('rejects a print drawn larger than its outline instead of clipping it', () => {
    const paid = place(before, { unbend: (dx, dy) => [dx / 1.09, dy / 1.09] }).image;
    expect(inkOutsideMask(before, paid, TIGHT, local.alpha)).toBeGreaterThan(0.02);
    expect(judge(paid, TIGHT)).toMatchObject({ accepted: false, reason: 'ink-outside-mask' });
  });

  it.each([
    ['a wrap past 44 degrees', 'edge', wrap(0.95, 0.02)],
    ['ends 16% taller', 'keystone', (dx: number, dy: number): [number, number] => [dx, dy / (1 + 0.16 * dx / HALF)]],
    // A wavy baseline: it bows like a wrap seen from above, but the ends are not foreshortened as a wrap's are.
    ['a bow with no wrap', 'bow', (dx: number, dy: number): [number, number] => [dx, dy - 0.08 * HALF * (dx / HALF) ** 2]],
  ])('rejects a bend on its bound (%s)', (_name, term, unbend) => {
    const result = judge(place(before, { unbend }).image, graphicPrintMask(local.alpha, W, H, 90));
    expect(result).toMatchObject({ accepted: false, reason: 'surface-bend-at-bound', bendAtBound: [term] });
  });

  it('accepts ends 10% taller, which a small mark with a slightly larger icon end shows', () => {
    const result = judge(place(before, { unbend: (dx, dy) => [dx, dy / (1 + 0.1 * dx / HALF)] }).image, graphicPrintMask(local.alpha, W, H, 90));
    expect(result.fidelity?.failures ?? []).toEqual([]);
    expect(result).toMatchObject({ accepted: true, surface: 'bent', bendAtBound: [] });
    expect(result.warp!.keystone).toBeGreaterThan(0.08);
  });

  it('fits the bend of a print darker than its surface against an on-device render lighter than it', () => {
    // Every edge has the opposite sign in the two images; a signed fit finds no wrap here and the gate then rejects.
    const kraft = surface([100, 80, 58]);
    const placed = place(kraft, { navy: [60, 170, 95] });
    const paid = place(kraft, { navy: [15, 50, 25], unbend: WRAP }).image;
    const result = judgeGraphicPrint({ before: kraft, paid, localProjection: placed.image, inkAlpha: placed.alpha, mask: graphicPrintMask(placed.alpha, W, H, 40), region: REGION });
    expect(result.bendAtBound).toEqual([]);
    expect(result.surface).toBe('bent');
    expect(result.warp!.edge).toBeGreaterThan(0.03);
    expect(result.fidelity!.measures!.missingInk).toBeLessThan(0.03);
    expect(result.fidelity!.measures!.extraInk).toBeLessThan(0.03);
    expect(result.fidelity!.measures!.edgeF1).toBeGreaterThan(0.85);
  });

  it('keeps the flat reference untouched when the print is flat (no bend is invented)', () => {
    const reference = fitGraphicSurfaceReference({ before, paid: place(before, { light: 0.8 }).image, localProjection: local.image, inkAlpha: local.alpha });
    expect(reference.kind).toBe('flat');
    expect(reference.localProjection).toBe(local.image);
    expect(reference.inkAlpha).toBe(local.alpha);
  });
});
