/**
 * Energy: the one visual language for "Ask is doing something here" (docs/adr/0235-draft-adr-energy-light-only-where-ask-is-working-in-the.md).
 * This file is the pure half: which state is lit, how strongly, and which colours the light takes
 * from the photo. `energyEdge.tsx` draws it; `src/theme/energy.css` animates it on the compositor.
 */

/**
 * `rest` and `drained` draw nothing: a refusal, a stop or a stall must never leave light on screen.
 * They stay separate names so a caller says which one it means and a test can tell them apart.
 */
export type EnergyState = 'rest' | 'listening' | 'reading' | 'planning' | 'working' | 'proving' | 'keeping' | 'drained';

export interface EnergyView {
  readonly state: EnergyState;
  /** 0..1: how much of the edge is lit and how strong the halo is. It follows the real phase, not a clock. */
  readonly level: number;
  /** A measured fraction when one exists. Known progress is drawn still and filling; unknown progress travels. */
  readonly progress: number | null;
}

export const ENERGY_REST: EnergyView = { state: 'rest', level: 0, progress: null };
export const ENERGY_DRAINED: EnergyView = { state: 'drained', level: 0, progress: null };

const LEVEL: Readonly<Record<EnergyState, number>> = { rest: 0, drained: 0, listening: 0.25, reading: 0.35, planning: 0.5, working: 0.75, proving: 1, keeping: 1 };

/** A state at its phase's level. A known fraction is clamped; anything that is not a finite number is unknown. */
export function energyView(state: EnergyState, progress: number | null = null): EnergyView {
  if (state === 'rest') return ENERGY_REST;
  if (state === 'drained') return ENERGY_DRAINED;
  const known = typeof progress === 'number' && Number.isFinite(progress) && progress > 0 ? Math.min(1, progress) : null;
  return { state, level: LEVEL[state], progress: known };
}

export function energyIsLit(view: EnergyView): boolean {
  return view.level > 0;
}

export interface EnergyTints {
  /** The leading tone of the light. */
  readonly a: string;
  /** The trailing tone. */
  readonly b: string;
  /** A neutral 1px line under the light, or `transparent` when the tones already clear 3:1 on their own. */
  readonly key: string;
  /** `accent`: the photo had no usable colour (grey, empty or transparent), so the theme's own tones are used. */
  readonly source: 'photo' | 'accent';
  /** Measured contrast of tone `a` against the backdrop; reported so the rule can be tested. */
  readonly contrast: number;
}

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

/**
 * Reads up to `grid × grid` pixels from base64 RGBA without decoding the rest: three pixels are twelve
 * bytes are sixteen base64 characters, so any pixel can be cut out of the string on its own.
 * `rect` is in the image's own pixels; outside the image, or unreadable input, yields no samples.
 */
export function energySampleBase64Rgba(
  pixels: Readonly<{ width: number; height: number; rgbaBase64: string }>,
  rect: Readonly<{ x: number; y: number; width: number; height: number }> | null = null,
  grid = 12,
): Uint8Array {
  const { width, height, rgbaBase64 } = pixels;
  const out = new Uint8Array(grid * grid * 4);
  if (!(width > 0 && height > 0) || typeof atob !== 'function') return out.subarray(0, 0);
  const left = Math.max(0, Math.floor(rect?.x ?? 0)), top = Math.max(0, Math.floor(rect?.y ?? 0));
  const right = Math.min(width, Math.ceil(rect ? rect.x + rect.width : width)), bottom = Math.min(height, Math.ceil(rect ? rect.y + rect.height : height));
  if (right <= left || bottom <= top) return out.subarray(0, 0);
  let written = 0;
  for (let row = 0; row < grid; row += 1) {
    for (let column = 0; column < grid; column += 1) {
      const x = Math.min(right - 1, left + Math.floor((column + 0.5) * (right - left) / grid));
      const y = Math.min(bottom - 1, top + Math.floor((row + 0.5) * (bottom - top) / grid));
      const pixel = y * width + x, group = Math.floor(pixel / 3);
      const slice = rgbaBase64.slice(group * 16, group * 16 + 16);
      if (slice.length % 4 !== 0) continue;
      let bytes: string;
      try { bytes = atob(slice); } catch { return out.subarray(0, 0); }
      const at = (pixel - group * 3) * 4;
      if (at + 3 >= bytes.length) continue;
      for (let channel = 0; channel < 4; channel += 1) out[written + channel] = bytes.charCodeAt(at + channel);
      written += 4;
    }
  }
  return out.subarray(0, written);
}

/**
 * A small picture of a marked shape's outline, from the shape's RGBA mask (alpha is the shape): two cells of
 * white just inside the edge and one cell of near-black just outside it, both opaque, everything else clear.
 * Drawn once per mask on a grid of at most `maxEdge` cells, it is the quiet track and the light's mask.
 * Null when the mask is empty or unusable, so the caller falls back to the frame.
 */
export function energyOutline(rgba: ArrayLike<number>, width: number, height: number, maxEdge = 640): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) return null;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const gridWidth = Math.max(1, Math.round(width * scale)), gridHeight = Math.max(1, Math.round(height * scale));
  const inside = new Uint8Array(gridWidth * gridHeight);
  let any = false;
  for (let y = 0; y < gridHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor((y + 0.5) * height / gridHeight));
    for (let x = 0; x < gridWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor((x + 0.5) * width / gridWidth));
      if ((rgba[(sourceY * width + sourceX) * 4 + 3] ?? 0) >= 128) { inside[y * gridWidth + x] = 1; any = true; }
    }
  }
  if (!any) return null;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < gridWidth && y < gridHeight ? inside[y * gridWidth + x]! : 0;
  const data = new Uint8ClampedArray(gridWidth * gridHeight * 4);
  for (let y = 0; y < gridHeight; y += 1) {
    for (let x = 0; x < gridWidth; x += 1) {
      const around = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1);
      const offset = (y * gridWidth + x) * 4;
      if (at(x, y)) {
        if (around < 4 || at(x - 2, y) + at(x + 2, y) + at(x, y - 2) + at(x, y + 2) < 4) { data[offset] = 255; data[offset + 1] = 255; data[offset + 2] = 255; data[offset + 3] = 255; }
      } else if (around > 0) { data[offset] = 17; data[offset + 1] = 17; data[offset + 2] = 17; data[offset + 3] = 255; }
    }
  }
  return { width: gridWidth, height: gridHeight, data };
}
