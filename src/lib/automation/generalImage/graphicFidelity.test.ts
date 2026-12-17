import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';
import { measureGraphicFidelity, type GraphicFidelityInput } from './graphicFidelity';
import type { InkColour } from './graphicSubstrate';

// Synthetic mark, drawn in the test: a navy ring, an orange diamond and four 5x7 block glyphs, in asset units.
const NAVY = [0x1b, 0x2a, 0x4a] as const;
const ORANGE = [0xf2, 0x8c, 0x28] as const;
const GLYPHS: Record<string, readonly string[]> = {
  K: ['X...X', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.', 'X...X'],
  I: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', 'XXXXX'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  L: ['X....', 'X....', 'X....', 'X....', 'X....', 'X....', 'XXXXX'],
  E: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'XXXXX'],
  S: ['.XXXX', 'X....', 'X....', '.XXX.', '....X', '....X', 'XXXX.'],
};
const ASSET_W = 340, ASSET_H = 100;
const FRAME_W = 1024, FRAME_H = 640;
const CENTRE = { x: 512, y: 320 };
const PX_PER_UNIT = 1.2;
const REGION: Rect = { x: 230, y: 200, width: 600, height: 240 };

/** 0 = paper, 1 = navy, 2 = orange. */
function assetInk(u: number, v: number, word: string, bold = 0): 0 | 1 | 2 {
  const r = Math.hypot(u - 50, v - 50);
  if (Math.abs(u - 50) / 19 + Math.abs(v - 50) / 30 <= 1) return 2;
  if (r >= 35 && r <= 44) return 1;
  const cell = 10, top = 15;
  for (let g = 0; g < word.length; g++) {
    const left = 108 + g * 60;
    // `bold` grows every stroke by that many units on each side.
    for (const [du, dv] of bold ? [[0, 0], [bold, 0], [-bold, 0], [0, bold], [0, -bold], [bold, bold], [-bold, -bold], [bold, -bold], [-bold, bold]] : [[0, 0]]) {
      const col = Math.floor((u + du! - left) / cell), row = Math.floor((v + dv! - top) / cell);
      if (col >= 0 && col < 5 && row >= 0 && row < 7 && GLYPHS[word[g]!]![row]![col] === 'X') return 1;
    }
  }
  return 0;
}

function surface(colour: readonly number[] = [180, 150, 110]): RgbaImage {
  // Kraft-like substrate: a soft gradient plus deterministic fibre noise.
  const data = new Uint8Array(FRAME_W * FRAME_H * 4);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let y = 0; y < FRAME_H; y++) for (let x = 0; x < FRAME_W; x++) {
    const o = (y * FRAME_W + x) * 4, g = 0.9 + 0.1 * x / FRAME_W, n = (rand() - 0.5) * 10;
    data[o] = Math.round(colour[0]! * g + n); data[o + 1] = Math.round(colour[1]! * g + n); data[o + 2] = Math.round(colour[2]! * g + n); data[o + 3] = 255;
  }
  return { width: FRAME_W, height: FRAME_H, data };
}

interface Draw {
  readonly word?: string;
  readonly dx?: number;
  readonly dy?: number;
  readonly sx?: number;
  readonly sy?: number;
  readonly navy?: readonly number[];
  readonly orange?: readonly number[];
  readonly bold?: number;
  readonly hatch?: boolean;
  /** Linear-light multiplier on the ink, by position. */
  readonly shade?: (x: number, y: number) => number;
}

/** Composites the mark onto `base` in linear light with 3x3 supersampled coverage; returns the image and coverage. */
function place(base: RgbaImage, spec: Draw = {}): { image: RgbaImage; alpha: Uint8Array } {
  const { word = 'KITE', dx = 0, dy = 0, sx = 1, sy = 1, navy = NAVY, orange = ORANGE, bold = 0, hatch = false, shade = () => 1 } = spec;
  const data = new Uint8Array(base.data);
  const alpha = new Uint8Array(FRAME_W * FRAME_H);
  const sxPx = PX_PER_UNIT * sx, syPx = PX_PER_UNIT * sy;
  const left = CENTRE.x + dx - ASSET_W / 2 * sxPx, top = CENTRE.y + dy - ASSET_H / 2 * syPx;
  const units = Math.max(ASSET_W, 108 + 60 * word.length);
  for (let y = Math.floor(top) - 4; y < top + ASSET_H * syPx + 4; y++) {
    for (let x = Math.floor(left) - 4; x < left + units * sxPx + 4; x++) {
      let n = 0, o = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
        const ink = assetInk((x + (i + 0.5) / 3 - left) / sxPx, (y + (j + 0.5) / 3 - top) / syPx, word, bold);
        if (ink === 1) n++;
        if (ink === 2) o++;
      }
      if (!n && !o || hatch && (x % 3 === 0)) continue;
      const a = (n + o) / 9, k = shade(x, y), p = (y * FRAME_W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const ink = (SRGB8_TO_LINEAR[navy[c]!]! * n + SRGB8_TO_LINEAR[orange[c]!]! * o) / (n + o) * k;
        data[p + c] = encodeLinear(SRGB8_TO_LINEAR[base.data[p + c]!]! * (1 - a) + ink * a);
      }
      alpha[y * FRAME_W + x] = Math.round(a * 255);
    }
  }
  return { image: { width: FRAME_W, height: FRAME_H, data }, alpha };
}

const INKS: readonly InkColour[] = [
  { hex: '#1b2a4a', rgb: NAVY, lab: { l: 17.6, a: 3.2, b: -21.6 }, share: 0.75 },
  { hex: '#f28c28', rgb: ORANGE, lab: { l: 67.0, a: 30.0, b: 64.0 }, share: 0.25 },
];

const before = surface();
const local = place(before, { shade: (x, y) => 0.95 + 0.05 * Math.sin(x / 90 + y / 70) });

function judge(paid: RgbaImage, extra: Partial<GraphicFidelityInput> = {}) {
  return measureGraphicFidelity({ before, paid, localProjection: local.image, inkAlpha: local.alpha, region: REGION, inkColours: INKS, ...extra });
}

/** The paid model's lighting: a broad falloff across the print, darker on one side. */
const sceneLight = (x: number) => 0.7 + 0.3 * (x - 300) / 420;

describe('measureGraphicFidelity', () => {
  it('accepts the exact projection with scene shading applied and a small shift', () => {
    const result = judge(place(before, { dx: 3, dy: -2, shade: sceneLight }).image);
    expect(result.failures).toEqual([]);
    expect(result.accepted).toBe(true);
    expect(result.measures!.edgeF1).toBeGreaterThan(0.9);
    expect(Math.abs(result.measures!.transform.dx - 3)).toBeLessThan(1.5);
  });

  it('accepts it without asset inks too, judging colour against the local projection', () => {
    expect(judge(place(before, { shade: sceneLight }).image, { inkColours: undefined }).accepted).toBe(true);
  });

  it('rejects a swapped glyph (KILE for KITE) as missing and extra ink', () => {
    const result = judge(place(before, { word: 'KILE' }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toEqual(expect.arrayContaining(['missing-ink', 'extra-ink']));
  });

  it('rejects an invented extra glyph as extra ink', () => {
    const result = judge(place(before, { word: 'KITES' }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('extra-ink');
    expect(result.failures).not.toContain('missing-ink');
  });

  it('rejects a 14% horizontal stretch and measures an 8% one', () => {
    const result = judge(place(before, { sx: 1.14 }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('stretched');
    expect(result.measures!.anisotropy).toBeGreaterThan(1.12);
    // 8% is inside the limit since the recalibration; the reading itself must still be right.
    const mild = judge(place(before, { sx: 1.08 }).image);
    expect(mild.failures).not.toContain('stretched');
    expect(mild.measures!.anisotropy).toBeGreaterThan(1.06);
    expect(mild.measures!.anisotropy).toBeLessThan(1.1);
  });

  it('accepts a print 11% larger and rejects one 16% larger at the scale bound', () => {
    const grown = (k: number) => judge(place(before, { sx: k, sy: k }).image);
    expect(grown(1.11).failures).toEqual([]);
    const large = grown(1.16);
    expect(large.accepted).toBe(false);
    expect(large.failures).toContain('transform-at-bound');
    expect(large.measures!.atBound).toContain('scale');
  });

  it('aligns a print darker than its surface with an on-device render lighter than it', () => {
    // Mid-dark kraft. The on-device render paints the ink lighter than the surface, the real print is darker, so
    // every edge has the opposite sign in the two images; a signed correlation locks onto the wrong place.
    const kraft = surface([100, 80, 58]);
    const green = [60, 170, 95] as const, dark = [15, 50, 25] as const, amber = [0xf2, 0x8c, 0x28] as const;
    const inks: readonly InkColour[] = [
      { hex: '#3caa5f', rgb: green, lab: { l: 62, a: -48, b: 30 }, share: 0.75 },
      { hex: '#f28c28', rgb: amber, lab: { l: 67, a: 30, b: 64 }, share: 0.25 },
    ];
    const placed = place(kraft, { navy: green });
    const result = measureGraphicFidelity({
      before: kraft, paid: place(kraft, { navy: dark, dx: 2, dy: 1 }).image, localProjection: placed.image, inkAlpha: placed.alpha, region: REGION, inkColours: inks,
    });
    expect(Math.abs(result.measures!.transform.dx - 2)).toBeLessThan(1.5);
    expect(Math.abs(result.measures!.transform.dy - 1)).toBeLessThan(1.5);
    expect(result.measures!.missingInk).toBeLessThan(0.02);
    expect(result.measures!.extraInk).toBeLessThan(0.02);
    expect(result.measures!.edgeF1).toBeGreaterThan(0.9);
    expect(result.failures.filter(f => f !== 'colour-shift' && f !== 'lightness-shift')).toEqual([]);
  });

  it('keeps a small accent ink out of the main ink it sits in', () => {
    // The diamond is a bright teal accent declared under a tenth of the graphic: it is not judged, and its pixels
    // must not be averaged into the navy (which then reads as a navy that lost its colour).
    const teal = [0x2e, 0xc4, 0xb6] as const;
    const inks: readonly InkColour[] = [
      { hex: '#1b2a4a', rgb: NAVY, lab: { l: 17.6, a: 3.2, b: -21.6 }, share: 0.93 },
      { hex: '#2ec4b6', rgb: teal, lab: { l: 72, a: -42, b: -5 }, share: 0.07 },
    ];
    const placed = place(before, { orange: teal });
    const result = measureGraphicFidelity({
      before, paid: place(before, { orange: teal, shade: sceneLight }).image, localProjection: placed.image, inkAlpha: placed.alpha, region: REGION, inkColours: inks,
    });
    expect(result.failures).toEqual([]);
    expect(result.measures!.colours).toHaveLength(1);
    expect(result.measures!.colours[0]!.chromaRatio).toBeGreaterThan(0.8);
    // The navy itself is still judged: a navy turned green is caught with the accent present.
    const recoloured = measureGraphicFidelity({
      before, paid: place(before, { orange: teal, navy: [0x1b, 0x3a, 0x20] }).image, localProjection: placed.image, inkAlpha: placed.alpha, region: REGION, inkColours: inks,
    });
    expect(recoloured.failures).toEqual(['colour-shift']);
  });

  it('rejects a lighter repaint of the navy even though its hue survives', () => {
    const result = judge(place(before, { navy: [0x4f, 0x6f, 0xa8] }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toEqual(['lightness-shift']);
  });

  it('rejects a recoloured ink (navy printed as dark green at the same lightness)', () => {
    const result = judge(place(before, { navy: [0x1b, 0x3a, 0x20] }).image);
    expect(result.failures).toEqual(['colour-shift']);
  });

  it('rejects a misplaced graphic at the translation bound', () => {
    // 32 px is just past the 3% bound (31 px at 1024). Vertical, because a horizontal shift near the 72 px glyph
    // pitch lets the search lock onto the neighbouring glyphs instead (still rejected, on ink, not on bound).
    const result = judge(place(before, { dy: 32 }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('transform-at-bound');
    expect(result.measures!.atBound).toContain('dy');
    // Further out the fit may settle on other strokes inside the window; the ink checks reject it either way.
    const far = judge(place(before, { dy: 40 }).image);
    expect(far.accepted).toBe(false);
    expect(far.failures).toEqual(expect.arrayContaining(['missing-ink', 'extra-ink']));
  });

  it('rejects a hatched print (substrate showing through every third column) on edge agreement', () => {
    // The 1 px gaps sit inside the missing-ink tolerance and add no ink outside; the ink checks pass it.
    const result = judge(place(before, { hatch: true }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('low-edge-agreement');
    expect(result.failures).not.toContain('missing-ink');
    expect(result.failures).not.toContain('extra-ink');
  });

  it('reads edges from a colour channel when the ink is as light as the surface (luma is blind to it)', () => {
    // Green with the kraft surface's luma: the glyphs make no luma edge, so a luma-only edge map cannot tell
    // a right print from a hatched one.
    const green = [60, 190, 90] as const;
    const flat = place(before, { navy: green });
    const input = { before, localProjection: flat.image, inkAlpha: flat.alpha, region: REGION };
    const good = measureGraphicFidelity({ ...input, paid: place(before, { navy: green, shade: () => 0.95 }).image });
    expect(good.failures).toEqual([]);
    expect(good.measures!.edgeF1).toBeGreaterThan(0.9);
    const hatched = measureGraphicFidelity({ ...input, paid: place(before, { navy: green, hatch: true }).image });
    expect(hatched.failures).toContain('low-edge-agreement');
  });

  it('refuses mismatched sizes and an empty reference', () => {
    expect(judge({ width: 10, height: 10, data: new Uint8Array(400) }).reason).toBe('size-mismatch');
    expect(judge(before, { inkAlpha: new Uint8Array(FRAME_W * FRAME_H) }).reason).toBe('no-reference-ink');
  });

  describe('surface tint', () => {
    const TERRACOTTA = [172, 81, 36] as const, STEEL = [156, 156, 156] as const;
    const GREEN = [31, 111, 74] as const, CRIMSON = [194, 39, 75] as const;
    const FERN: readonly InkColour[] = [
      { hex: '#1f6f4a', rgb: GREEN, lab: { l: 41.6, a: -35.5, b: 13.6 }, share: 0.75 },
      { hex: '#c2274b', rgb: CRIMSON, lab: { l: 42.6, a: 61.6, b: 19.6 }, share: 0.25 },
    ];
    /** An ink as a surface of this colour shows it: cast by the surface's chromaticity, at the ink's own luminance. */
    const cast = (ink: readonly number[], under: readonly number[], tint: number): number[] => {
      const lin = (v: number) => SRGB8_TO_LINEAR[v]!, y = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
      const u = under.map(lin), i = ink.map(lin);
      const mixed = i.map((v, c) => v * (u[c]! / y(u)) ** tint);
      return mixed.map(v => encodeLinear(Math.min(1, v * y(i) / y(mixed))));
    };
    const scene = (colour: readonly number[], inks: { navy?: readonly number[]; orange?: readonly number[] }) => {
      const base = surface(colour), placed = place(base, inks);
      return (paid: { navy?: readonly number[]; orange?: readonly number[] }, options = {}) => measureGraphicFidelity(
        { before: base, paid: place(base, { ...inks, ...paid }).image, localProjection: placed.image, inkAlpha: placed.alpha, region: REGION, inkColours: inks.navy ? FERN : INKS }, options);
    };

    it('accepts green and crimson that took on a terracotta surface, which the absolute rule rejected', () => {
      const judgeOn = scene(TERRACOTTA, { navy: GREEN, orange: CRIMSON });
      const paid = { navy: cast(GREEN, TERRACOTTA, 0.5), orange: cast(CRIMSON, TERRACOTTA, 0.5) };
      const result = judgeOn(paid);
      expect(result.failures).toEqual([]);
      expect(result.measures!.surfaceTint!.tint).toBeGreaterThan(0.3);
      expect(judgeOn(paid, { colourRule: 'absolute' }).failures).toEqual(['colour-shift']);
    });

    it('accepts inks greyed a little by steel', () => {
      const judgeOn = scene(STEEL, { navy: GREEN, orange: CRIMSON });
      const grey = (ink: readonly number[]) => ink.map(v => Math.round(v * 0.8 + 120 * 0.2));
      expect(judgeOn({ navy: grey(GREEN), orange: grey(CRIMSON) }).failures).toEqual([]);
    });

    it('rejects orange printed as red on a neutral surface', () => {
      expect(scene(STEEL, {})({ orange: [220, 50, 40] }).failures).toEqual(['colour-shift']);
      expect(judge(place(before, { orange: [220, 50, 40] }).image).failures).toEqual(['colour-shift']);
    });

    it('rejects orange printed as full red even on terracotta, where a smaller shift is the surface', () => {
      const judgeOn = scene(TERRACOTTA, {});
      expect(judgeOn({ orange: cast(ORANGE, TERRACOTTA, 0.3) }).failures).toEqual([]);
      expect(judgeOn({ orange: [205, 30, 40] }).failures).toEqual(['colour-shift']);
      // More cast than a surface gives: the ink seen as if entirely through terracotta glass, and then some.
    });

    it('rejects inks that are mostly the surface showing through', () => {
      const judgeOn = scene(TERRACOTTA, { navy: GREEN, orange: CRIMSON });
      const soaked = (ink: readonly number[]) => ink.map((v, c) => encodeLinear(SRGB8_TO_LINEAR[v]! * 0.3 + SRGB8_TO_LINEAR[TERRACOTTA[c]!]! * 0.7));
      const result = judgeOn({ navy: soaked(GREEN), orange: soaked(CRIMSON) });
      expect(result.failures).toContain('colour-shift');
      expect(result.measures!.surfaceTint!.residual).toBeGreaterThan(9);
    });

    it('rejects more cast than a surface gives', () => {
      const judgeOn = scene(TERRACOTTA, { navy: GREEN, orange: CRIMSON });
      const result = judgeOn({ navy: cast(GREEN, TERRACOTTA, 1.5), orange: cast(CRIMSON, TERRACOTTA, 1.5) });
      expect(result.failures).toContain('colour-shift');
      expect(result.measures!.surfaceTint!.residual).toBeGreaterThan(9);
    });

    it('rejects navy printed as mid blue on a neutral surface', () => {
      expect(scene(STEEL, {})({ navy: [0x3a, 0x5f, 0xb0] }).accepted).toBe(false);
    });

    it('rejects green printed in another hue family, on a neutral and on a tinting surface', () => {
      for (const colour of [STEEL, TERRACOTTA]) {
        const judgeOn = scene(colour, { navy: GREEN, orange: CRIMSON });
        expect(judgeOn({ navy: [20, 110, 130] }).failures, colour.join()).toContain('colour-shift');
        expect(judgeOn({ navy: [110, 140, 40] }).failures, colour.join()).toContain('colour-shift');
        expect(judgeOn({ navy: [30, 80, 160] }).failures, colour.join()).toContain('colour-shift');
      }
    });

    it('rejects one ink shifted against the surface while the other stays', () => {
      // Crimson pushed toward magenta: away from terracotta, so no shared tint explains it.
      const judgeOn = scene(TERRACOTTA, { navy: GREEN, orange: CRIMSON });
      expect(judgeOn({ orange: [190, 40, 150] }).failures).toContain('colour-shift');
    });
  });
});
