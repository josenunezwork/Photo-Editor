// Reads the light's colours and outline from the photo; `energy.ts` holds the view every lit edge starts with.
import type { EnergyTints } from './energy';

const linear = (byte: number): number => {
  const unit = byte / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance of an sRGB byte triple. */
export function energyLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function energyContrast(first: number, second: number): number {
  const high = Math.max(first, second), low = Math.min(first, second);
  return (high + 0.05) / (low + 0.05);
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = (((hue % 360) + 360) % 360) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const [r, g, b] = sector < 1 ? [chroma, second, 0] : sector < 2 ? [second, chroma, 0] : sector < 3 ? [0, chroma, second]
    : sector < 4 ? [0, second, chroma] : sector < 5 ? [second, 0, chroma] : [chroma, 0, second];
  const lift = lightness - chroma / 2;
  return [Math.round((r + lift) * 255), Math.round((g + lift) * 255), Math.round((b + lift) * 255)];
}

const BINS = 24;
const BIN_DEGREES = 360 / BINS;
/** Below this mean chroma (of 255) a photo reads as grey and its "dominant hue" is noise. */
const MIN_MEAN_CHROMA = 14;
/** The edge is a graphical object, so it has to clear the 3:1 non-text floor against what it sits on. */
export const ENERGY_MIN_CONTRAST = 3;

export interface EnergySample {
  /** Mean relative luminance of the opaque samples, or null when there were none. */
  readonly luminance: number | null;
  readonly hueA: number | null;
  readonly hueB: number | null;
  readonly saturation: number;
}

/**
 * Reads the dominant hue and a second, clearly different hue from a handful of RGBA samples.
 * Each sample votes for its hue with its chroma, so a small saturated subject outvotes a large grey wall.
 */
export function energySample(rgba: ArrayLike<number>): EnergySample {
  const votes = new Float64Array(BINS);
  let count = 0, luminance = 0, chromaSum = 0, saturationSum = 0, saturationWeight = 0;
  for (let offset = 0; offset + 3 < rgba.length; offset += 4) {
    if ((rgba[offset + 3] ?? 0) < 128) continue;
    const r = rgba[offset] ?? 0, g = rgba[offset + 1] ?? 0, b = rgba[offset + 2] ?? 0;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
    count += 1;
    luminance += energyLuminance(r, g, b);
    chromaSum += chroma;
    if (chroma === 0) continue;
    const hue = 60 * (max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4);
    const bin = Math.floor(hue / BIN_DEGREES) % BINS;
    votes[bin] = (votes[bin] ?? 0) + chroma;
    saturationSum += (chroma / max) * chroma;
    saturationWeight += chroma;
  }
  if (count === 0) return { luminance: null, hueA: null, hueB: null, saturation: 0 };
  const mean = luminance / count;
  if (chromaSum / count < MIN_MEAN_CHROMA) return { luminance: mean, hueA: null, hueB: null, saturation: 0 };
  let peak = 0;
  for (let bin = 1; bin < BINS; bin += 1) if ((votes[bin] ?? 0) > (votes[peak] ?? 0)) peak = bin;
  let second = -1;
  for (let bin = 0; bin < BINS; bin += 1) {
    const apart = Math.min(Math.abs(bin - peak), BINS - Math.abs(bin - peak)) * BIN_DEGREES;
    if (apart < 60 || (votes[bin] ?? 0) < (votes[peak] ?? 0) * 0.25) continue;
    if (second < 0 || (votes[bin] ?? 0) > (votes[second] ?? 0)) second = bin;
  }
  const centre = (bin: number) => bin * BIN_DEGREES + BIN_DEGREES / 2;
  // One colour only: the second tone is its warmer or cooler neighbour, so the light still has a direction.
  return { luminance: mean, hueA: centre(peak), hueB: second >= 0 ? centre(second) : (centre(peak) + 40) % 360, saturation: saturationWeight > 0 ? saturationSum / saturationWeight : 0 };
}

/** The lightest or darkest step of a hue that clears the floor against the backdrop, starting from a luminous tone. */
function tone(hue: number, saturation: number, backdrop: number): { css: string; contrast: number } {
  const lighten = backdrop <= 0.4;
  let best = { css: '', contrast: 0 };
  for (let step = 0; step <= 4; step += 1) {
    const lightness = lighten ? 0.66 + step * 0.06 : 0.36 - step * 0.05;
    const [r, g, b] = hslToRgb(hue, saturation, lightness);
    const contrast = energyContrast(energyLuminance(r, g, b), backdrop);
    if (contrast > best.contrast) best = { css: `rgb(${String(r)} ${String(g)} ${String(b)})`, contrast };
    if (contrast >= ENERGY_MIN_CONTRAST) break;
  }
  return best;
}

/**
 * The light's colours for one request, or null when the theme's own `--energy-*` tones should stand.
 * `backdrop` is the luminance the light is drawn on when the caller knows it (the canvas surround for a
 * whole photo). Left out, it is the samples' own mean luminance times `veil`: inside a photo the light
 * carries a dark casing (`--energy-veil`), so it is judged against the photo as darkened by that casing.
 */
export function energyTints(rgba: ArrayLike<number>, options: Readonly<{ backdrop?: number; veil?: number }> = {}): EnergyTints | null {
  const sample = energySample(rgba);
  const against = options.backdrop ?? (sample.luminance === null ? null : sample.luminance * (options.veil ?? 1));
  if (against === null) return null;
  const white = energyContrast(1, against), black = energyContrast(0, against);
  const neutral = white >= black ? 'rgb(255 255 255 / 0.85)' : 'rgb(0 0 0 / 0.8)';
  if (sample.hueA === null || sample.hueB === null) {
    // No colour to take: keep the theme's tones and always draw the neutral line, since nothing here measured them.
    return { a: '', b: '', key: neutral, source: 'accent', contrast: 0 };
  }
  const saturation = Math.min(0.9, Math.max(0.6, sample.saturation));
  const a = tone(sample.hueA, saturation, against), b = tone(sample.hueB, saturation, against);
  const clears = Math.min(a.contrast, b.contrast) >= ENERGY_MIN_CONTRAST;
  return { a: a.css, b: b.css, key: clears ? 'transparent' : neutral, source: 'photo', contrast: a.contrast };
}
