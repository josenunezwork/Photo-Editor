/**
 * Scope maths: a small composite sample (sRGB RGBA8, straight alpha, top row first) turned into densities the Scopes
 * panel paints. Transparent pixels count for nothing; partial alpha counts in proportion and never moves a colour.
 */

export interface ScopeSource {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export type ScopeMode = 'histogram' | 'waveform' | 'parade' | 'vectorscope';
export type ScopeChannel = 'luma' | 'red' | 'green' | 'blue';
export type Rgb = readonly [number, number, number];

/** Hits per cell, row-major. In a waveform row 0 is white and the last row black. */
export interface ScopeTrace {
  width: number;
  height: number;
  density: Float32Array;
}

/** Shares, 0..1, of the visible pixels. `any` counts a pixel once however many of its channels are at the end. */
export interface ClippedShare {
  any: number;
  red: number;
  green: number;
  blue: number;
}

export interface ScopeClipping {
  shadows: ClippedShare;
  highlights: ClippedShare;
}

export interface ScopeColorReading {
  /** Mean chroma of the visible pixels, in vectorscope units. */
  average: Chroma;
  /** The saturation 99% of the visible pixels stay under, 0..1. */
  vivid: number;
}

export interface Chroma {
  /** B−Y, to the right. */
  u: number;
  /** R−Y, upward. */
  v: number;
}

// Rec. 709 luma weights — matches lumaSrgb() in color.ts and the GPU luminance path.
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;
// 2·(1 − Kb) and 2·(1 − Kr), so chroma uses the same matrix as the luma above and each axis spans about ±0.5.
const PB_DIVISOR = 2 * (1 - LUMA_B);
const PR_DIVISOR = 2 * (1 - LUMA_R);

export const WAVEFORM_LEVELS = 256;
/** Chroma at the vectorscope's rim. Green, the farthest primary, sits at 0.596. */
export const VECTORSCOPE_REACH = 0.6;
/** The skin-tone ("I") line: 123° counter-clockwise from +B−Y. */
export const SKIN_TONE_ANGLE = (123 * Math.PI) / 180;
/** The faintest point a trace draws, so one stray sample still shows. */
const TRACE_FLOOR = 0.16;

const CHANNEL_OFFSET = { red: 0, green: 1, blue: 2 } as const;

/** One column of levels per sampled column. */
export function buildWaveform(source: ScopeSource, channel: ScopeChannel): ScopeTrace {
  const { data, width, height } = source;
  const density = new Float32Array(width * WAVEFORM_LEVELS);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const weight = data[offset + 3]! / 255;
      if (weight <= 0) continue;
      const level = channel === 'luma'
        ? Math.round(data[offset]! * LUMA_R + data[offset + 1]! * LUMA_G + data[offset + 2]! * LUMA_B)
        : data[offset + CHANNEL_OFFSET[channel]]!;
      density[(WAVEFORM_LEVELS - 1 - level) * width + x] += weight;
    }
  }
  return { width, height: WAVEFORM_LEVELS, density };
}

/** Every pixel at its chroma. `reach` is the chroma at the rim; anything past the square is left out. */
export function buildVectorscope(source: ScopeSource, size: number, reach = VECTORSCOPE_REACH): ScopeTrace {
  const density = new Float32Array(size * size);
  const center = (size - 1) / 2;
  const { data } = source;
  for (let offset = 0; offset < source.width * source.height * 4; offset += 4) {
    const weight = data[offset + 3]! / 255;
    if (weight <= 0) continue;
    const { u, v } = rgbChroma(data[offset]! / 255, data[offset + 1]! / 255, data[offset + 2]! / 255);
    const x = Math.round(center + (u / reach) * center);
    const y = Math.round(center - (v / reach) * center);
    if (x >= 0 && x < size && y >= 0 && y < size) density[y * size + x] += weight;
  }
  return { width: size, height: size, density };
}

/**
 * Density as straight-alpha ink. The log curve keeps a thin tone visible beside a flat backdrop hundreds of times
 * denser.
 */
export function inkTrace(trace: ScopeTrace, inkAt: Rgb | ((x: number, y: number) => Rgb)): Uint8ClampedArray {
  const { density, height, width } = trace;
  const out = new Uint8ClampedArray(width * height * 4);
  let peak = 0;
  for (const hits of density) if (hits > peak) peak = hits;
  const span = Math.log1p(peak);
  for (let index = 0; index < density.length; index += 1) {
    const hits = density[index]!;
    if (hits <= 0) continue;
    const ink = typeof inkAt === 'function' ? inkAt(index % width, Math.floor(index / width)) : inkAt;
    out[index * 4] = ink[0];
    out[index * 4 + 1] = ink[1];
    out[index * 4 + 2] = ink[2];
    out[index * 4 + 3] = (TRACE_FLOOR + (1 - TRACE_FLOOR) * (Math.log1p(hits) / span)) * 255;
  }
  return out;
}

export function readClipping(source: ScopeSource): ScopeClipping {
  const shadows = { any: 0, red: 0, green: 0, blue: 0 };
  const highlights = { any: 0, red: 0, green: 0, blue: 0 };
  let total = 0;
  const { data } = source;
  for (let offset = 0; offset < source.width * source.height * 4; offset += 4) {
    const weight = data[offset + 3]! / 255;
    if (weight <= 0) continue;
    total += weight;
    const red = data[offset]!;
    const green = data[offset + 1]!;
    const blue = data[offset + 2]!;
    if (red === 0) shadows.red += weight;
    if (green === 0) shadows.green += weight;
    if (blue === 0) shadows.blue += weight;
    if (red === 0 || green === 0 || blue === 0) shadows.any += weight;
    if (red === 255) highlights.red += weight;
    if (green === 255) highlights.green += weight;
    if (blue === 255) highlights.blue += weight;
    if (red === 255 || green === 255 || blue === 255) highlights.any += weight;
  }
  if (total > 0) {
    for (const share of [shadows, highlights]) {
      for (const key of ['any', 'red', 'green', 'blue'] as const) share[key] /= total;
    }
  }
  return { shadows, highlights };
}

export function readScopeColor(source: ScopeSource): ScopeColorReading {
  const bySaturation = new Float32Array(101);
  let total = 0;
  let u = 0;
  let v = 0;
  const { data } = source;
  for (let offset = 0; offset < source.width * source.height * 4; offset += 4) {
    const weight = data[offset + 3]! / 255;
    if (weight <= 0) continue;
    const chroma = rgbChroma(data[offset]! / 255, data[offset + 1]! / 255, data[offset + 2]! / 255);
    total += weight;
    u += chroma.u * weight;
    v += chroma.v * weight;
    bySaturation[Math.min(100, Math.round(chromaSaturation(chroma) * 100))]! += weight;
  }
  if (total === 0) return { average: { u: 0, v: 0 }, vivid: 0 };
  let above = 0;
  let vivid = 100;
  while (vivid > 0 && above + bySaturation[vivid]! < total * 0.01) {
    above += bySaturation[vivid]!;
    vivid -= 1;
  }
  return { average: { u: u / total, v: v / total }, vivid: vivid / 100 };
}

export function rgbChroma(r: number, g: number, b: number): Chroma {
  const y = r * LUMA_R + g * LUMA_G + b * LUMA_B;
  return { u: (b - y) / PB_DIVISOR, v: (r - y) / PR_DIVISOR };
}

/** The spread between the strongest and weakest channel: 1 for a pure primary, 0 for gray, at any brightness. */
export function chromaSaturation(chroma: Chroma): number {
  const [r, g, b] = chromaOffsets(chroma);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/** A colour of this hue that reads on the scope's background, whatever the brightness of the pixels behind it. */
export function chromaInk(chroma: Chroma, luma: number): Rgb {
  const saturation = chromaSaturation(chroma);
  const boost = saturation > 0 ? Math.min(0.75, saturation * 1.6 + 0.06) / saturation : 0;
  const [r, g, b] = chromaOffsets(chroma);
  const channel = (offset: number) => Math.round(Math.min(1, Math.max(0, luma + offset * boost)) * 255);
  return [channel(r), channel(g), channel(b)];
}

/** A plain name for the hue; near-gray has none. */
export function chromaName(chroma: Chroma): string {
  if (chromaSaturation(chroma) < 0.015) return 'Neutral';
  const [r, g, b] = chromaOffsets(chroma);
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  const sector = max === r ? (g - b) / spread : max === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  const hue = (sector * 60 + 360) % 360;
  return HUE_NAMES.find(([end]) => hue < end)?.[1] ?? 'Red';
}

const HUE_NAMES: ReadonlyArray<readonly [number, string]> = [
  [15, 'Red'], [45, 'Orange'], [70, 'Yellow'], [160, 'Green'], [200, 'Cyan'], [255, 'Blue'], [290, 'Purple'], [335, 'Magenta'],
];

/** Red, green and blue relative to the luma of a colour with this chroma. */
function chromaOffsets({ u, v }: Chroma): Rgb {
  const r = v * PR_DIVISOR;
  const b = u * PB_DIVISOR;
  return [r, -(LUMA_R * r + LUMA_B * b) / LUMA_G, b];
}
