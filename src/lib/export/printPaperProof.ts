import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './exportFormats';
import type { PrintPaperStock } from './printPlan';

export interface PaperStockProfile {
  readonly id: PrintPaperStock;
  readonly label: string;
  /** Subtle paper white color for the preview sheet when "Look on paper" is enabled. */
  readonly sheetColorHex: string;
  /** Minimum linear light reflected by maximum ink black (Dmax). */
  readonly blackFloorLinear: number;
  /** Maximum linear reflectance of unprinted paper relative to screen white. */
  readonly whiteCeilingLinear: number;
  /** Linear-light shadow roll-off simulating ink absorption on uncoated/matte stocks. */
  readonly shadowCrush: number;
  /** Chromatic saturation retained on this paper stock (1 = full sRGB screen). */
  readonly saturation: number;
  /** Paper tint multiplier in linear RGB. */
  readonly paperTintLinear: readonly [number, number, number];
  /** Strength of the one-press print-only shadow lift calibrated for this paper. */
  readonly shadowLiftAmount: number;
}

export const PRINT_PAPER_PROFILES: Readonly<Record<PrintPaperStock, PaperStockProfile>> = {
  glossy: {
    id: 'glossy',
    label: 'Glossy',
    sheetColorHex: '#fcfbf9',
    blackFloorLinear: 0.004,
    whiteCeilingLinear: 0.965,
    shadowCrush: 0.05,
    saturation: 0.96,
    paperTintLinear: [1.0, 0.993, 0.978],
    shadowLiftAmount: 0.45,
  },
  matt: {
    id: 'matt',
    label: 'Matt',
    sheetColorHex: '#f6f4ef',
    blackFloorLinear: 0.01,
    whiteCeilingLinear: 0.925,
    shadowCrush: 0.14,
    saturation: 0.89,
    paperTintLinear: [0.988, 0.976, 0.948],
    shadowLiftAmount: 1.15,
  },
  plain: {
    id: 'plain',
    label: 'Plain',
    sheetColorHex: '#f0eee7',
    blackFloorLinear: 0.021,
    whiteCeilingLinear: 0.875,
    shadowCrush: 0.22,
    saturation: 0.78,
    paperTintLinear: [0.968, 0.954, 0.916],
    shadowLiftAmount: 2.5,
  },
};

const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    lut[i] = srgbToLinearChannel(i / 255);
  }
  return lut;
})();

const LINEAR_LUT_MAX = 16_384;
const LINEAR_TO_SRGB_LUT = (() => {
  const lut = new Uint8Array(LINEAR_LUT_MAX + 1);
  for (let i = 0; i <= LINEAR_LUT_MAX; i += 1) {
    lut[i] = Math.max(0, Math.min(255, Math.round(linearToSrgbChannel(i / LINEAR_LUT_MAX) * 255)));
  }
  return lut;
})();

const SHADOW_LUT_MAX = 4096;
/**
 * Precomputed shadow-recovery gain factor anchored at 0:
 * `(lum / (lum + 0.003)) * (1 - lum)^3 / (1 + lum / 0.055)`.
 * Keeps pure black at 0 and caps gain near black so dark JPEG chroma noise never blooms,
 * while opening lower-mid shadows cleanly and leaving highlights untouched.
 */
const SHADOW_LIFT_GAIN_LUT = (() => {
  const lut = new Float32Array(SHADOW_LUT_MAX + 1);
  for (let i = 0; i <= SHADOW_LUT_MAX; i += 1) {
    const lum = i / SHADOW_LUT_MAX;
    const inv = 1 - lum;
    const toeFade = lum / (lum + 0.003);
    lut[i] = (toeFade * inv * inv * inv) / (1 + lum / 0.055);
  }
  return lut;
})();

/**
 * Lifts deep shadows in linear light while keeping blacks grounded, highlights anchored, and hues steady.
 * Applied ONLY to the print / PDF output when the person turns on shadow lift — never
 * changes the open photo or History.
 */
export function applyPrintShadowLift(source: PixelBuffer, stock: PrintPaperStock): PixelBuffer {
  const { width, height, data } = source;
  checkedRgba8BufferByteLength(width, height, 'Print shadow lift');
  const amount = PRINT_PAPER_PROFILES[stock].shadowLiftAmount;
  const out = new Uint8Array(data.byteLength);
  const s2l = SRGB_TO_LINEAR_LUT;
  const l2s = LINEAR_TO_SRGB_LUT;
  const gainLut = SHADOW_LIFT_GAIN_LUT;

  for (let i = 0; i < data.byteLength; i += 4) {
    const lr = s2l[data[i]!]!;
    const lg = s2l[data[i + 1]!]!;
    const lb = s2l[data[i + 2]!]!;

    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    if (lum <= 1e-6) {
      out[i] = data[i]!;
      out[i + 1] = data[i + 1]!;
      out[i + 2] = data[i + 2]!;
      out[i + 3] = data[i + 3]!;
      continue;
    }

    const lumIdx = lum >= 1 ? SHADOW_LUT_MAX : ((lum * SHADOW_LUT_MAX + 0.5) | 0);
    const ratio = 1 + amount * gainLut[lumIdx]!;
    // Slightly restrain chroma amplification in the deepest toe so dark compression noise stays neutral.
    const chromaMix = lum < 0.012 ? 0.85 + (lum / 0.012) * 0.15 : 1;
    const targetLum = lum * ratio;
    const rr = targetLum + (lr * ratio - targetLum) * chromaMix;
    const rg = targetLum + (lg * ratio - targetLum) * chromaMix;
    const rb = targetLum + (lb * ratio - targetLum) * chromaMix;

    out[i] = rr <= 0 ? 0 : rr >= 1 ? 255 : l2s[(rr * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 1] = rg <= 0 ? 0 : rg >= 1 ? 255 : l2s[(rg * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 2] = rb <= 0 ? 0 : rb >= 1 ? 255 : l2s[(rb * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 3] = data[i + 3]!;
  }

  return { width, height, data: out };
}

/**
 * Simulates how a photo looks printed on glossy, matt, or plain paper (preview only — never baked
 * into the actual printed sheet or PDF). Operates in linear light: ink black floor (Dmax),
 * reflective white ceiling, uncoated shadow roll-off, gamut softening, and subtle paper tint.
 */
export function applyPaperSoftProof(source: PixelBuffer, stock: PrintPaperStock): PixelBuffer {
  const { width, height, data } = source;
  checkedRgba8BufferByteLength(width, height, 'Print paper proof');
  const profile = PRINT_PAPER_PROFILES[stock];
  const { blackFloorLinear, whiteCeilingLinear, shadowCrush, saturation, paperTintLinear } = profile;
  const span = Math.max(0.05, whiteCeilingLinear - blackFloorLinear);
  const tintR = paperTintLinear[0];
  const tintG = paperTintLinear[1];
  const tintB = paperTintLinear[2];
  const out = new Uint8Array(data.byteLength);
  const s2l = SRGB_TO_LINEAR_LUT;
  const l2s = LINEAR_TO_SRGB_LUT;

  for (let i = 0; i < data.byteLength; i += 4) {
    const lr = s2l[data[i]!]!;
    const lg = s2l[data[i + 1]!]!;
    const lb = s2l[data[i + 2]!]!;

    // 1. Subtle shadow compression on uncoated/matte stocks where deep darks lose separation.
    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    const inv = lum >= 1 ? 0 : 1 - (lum <= 0 ? 0 : lum);
    const crushFactor = 1 - shadowCrush * inv * inv * inv;

    // 2. Desaturate toward linear luminance according to paper ink gamut.
    const rSat = (lum + (lr - lum) * saturation) * crushFactor;
    const gSat = (lum + (lg - lum) * saturation) * crushFactor;
    const bSat = (lum + (lb - lum) * saturation) * crushFactor;

    // 3. Map into paper's reflective dynamic range [blackFloor, whiteCeiling] and paper white tint.
    const pr = (blackFloorLinear + (rSat <= 0 ? 0 : rSat >= 1 ? 1 : rSat) * span) * tintR;
    const pg = (blackFloorLinear + (gSat <= 0 ? 0 : gSat >= 1 ? 1 : gSat) * span) * tintG;
    const pb = (blackFloorLinear + (bSat <= 0 ? 0 : bSat >= 1 ? 1 : bSat) * span) * tintB;

    out[i] = pr <= 0 ? 0 : pr >= 1 ? 255 : l2s[(pr * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 1] = pg <= 0 ? 0 : pg >= 1 ? 255 : l2s[(pg * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 2] = pb <= 0 ? 0 : pb >= 1 ? 255 : l2s[(pb * LINEAR_LUT_MAX + 0.5) | 0]!;
    out[i + 3] = data[i + 3]!;
  }

  return { width, height, data: out };
}
