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

function surface(): RgbaImage {
  // Kraft-like substrate: a soft gradient plus deterministic fibre noise.
  const data = new Uint8Array(FRAME_W * FRAME_H * 4);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let y = 0; y < FRAME_H; y++) for (let x = 0; x < FRAME_W; x++) {
    const o = (y * FRAME_W + x) * 4, g = 0.9 + 0.1 * x / FRAME_W, n = (rand() - 0.5) * 10;
    data[o] = Math.round(180 * g + n); data[o + 1] = Math.round(150 * g + n); data[o + 2] = Math.round(110 * g + n); data[o + 3] = 255;
  }
  return { width: FRAME_W, height: FRAME_H, data };
}

interface Draw {
  readonly word?: string;
  readonly dx?: number;
  readonly dy?: number;
  readonly sx?: number;
  readonly navy?: readonly number[];
  readonly bold?: number;
  readonly hatch?: boolean;
  /** Linear-light multiplier on the ink, by position. */
  readonly shade?: (x: number, y: number) => number;
}

/** Composites the mark onto `base` in linear light with 3x3 supersampled coverage; returns the image and coverage. */
function place(base: RgbaImage, spec: Draw = {}): { image: RgbaImage; alpha: Uint8Array } {
  const { word = 'KITE', dx = 0, dy = 0, sx = 1, navy = NAVY, bold = 0, hatch = false, shade = () => 1 } = spec;
  const data = new Uint8Array(base.data);
  const alpha = new Uint8Array(FRAME_W * FRAME_H);
  const sxPx = PX_PER_UNIT * sx;
  const left = CENTRE.x + dx - ASSET_W / 2 * sxPx, top = CENTRE.y + dy - ASSET_H / 2 * PX_PER_UNIT;
  const units = Math.max(ASSET_W, 108 + 60 * word.length);
  for (let y = Math.floor(top) - 4; y < top + ASSET_H * PX_PER_UNIT + 4; y++) {
    for (let x = Math.floor(left) - 4; x < left + units * sxPx + 4; x++) {
      let n = 0, o = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
        const ink = assetInk((x + (i + 0.5) / 3 - left) / sxPx, (y + (j + 0.5) / 3 - top) / PX_PER_UNIT, word, bold);
        if (ink === 1) n++;
        if (ink === 2) o++;
      }
      if (!n && !o || hatch && (x % 3 === 0)) continue;
      const a = (n + o) / 9, k = shade(x, y), p = (y * FRAME_W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const ink = (SRGB8_TO_LINEAR[navy[c]!]! * n + SRGB8_TO_LINEAR[ORANGE[c]!]! * o) / (n + o) * k;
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

  it('rejects an 8% horizontal stretch', () => {
    const result = judge(place(before, { sx: 1.08 }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('stretched');
    expect(result.measures!.anisotropy).toBeGreaterThan(1.06);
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
    // 40 px is past the 3% bound (31 px at 1024). Vertical, because a horizontal shift near the 72 px glyph
    // pitch lets the search lock onto the neighbouring glyphs instead (still rejected, on ink, not on bound).
    const result = judge(place(before, { dy: 40 }).image);
    expect(result.accepted).toBe(false);
    expect(result.failures).toContain('transform-at-bound');
    expect(result.measures!.atBound).toContain('dy');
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
});
