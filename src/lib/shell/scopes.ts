import { dimensionText } from './copyFormat';

// Video-scope synthesis: turn a composited RGBA8 (sRGB, display-referred) image
// sample into the broadcast/colorist scopes editors rely on — a luma waveform,
// an RGB parade, and a vectorscope. Everything here is a pure function over a
// plain { width, height, data } sample so it is unit-testable in Node without a
// GPU or DOM. The GPU side only has to hand us a downsampled readback.
//
// Conventions:
// - Input `data` is sRGB RGBA8 with straight/unassociated alpha, row-major,
//   top row first (matches Compositor readback).
// - Waveform/parade output: X = image column, Y = signal level with bright at the
//   top (Y=0) and black at the bottom, exactly like a hardware waveform monitor.
// - Vectorscope output: a square where the center is neutral and a pixel is
//   plotted at its chroma (R-Y / B-Y) angle+magnitude, the classic display.
// - Straight RGB chooses the signal location; alpha is coverage. Fully transparent
//   pixels contribute nothing, while partial alpha contributes proportional density
//   without moving translucent colour toward an invented black backdrop.
// All scopes accumulate density additively so overlapping samples build a glow.

export interface ScopeSource {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface ScopeImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type ScopeMode = 'waveform' | 'parade' | 'vectorscope';

export interface ScopeSampleMeta {
  ariaLabel: string;
  detailLabel: string;
  label: string;
  summaryText: string;
  tooltip: string;
}

export interface WaveformOptions {
  /** Trace brightness multiplier applied to accumulated density. */
  gain?: number;
  /** Draw the 0/25/50/75/100 IRE graticule lines. */
  graticule?: boolean;
}

export interface VectorscopeOptions {
  /** Plotted-point brightness multiplier applied to accumulated density. */
  gain?: number;
  /** Chroma magnitude that reaches the edge of the scope (1 = max saturation). */
  scale?: number;
  /** Draw the center cross + saturation rings + primary/secondary targets. */
  graticule?: boolean;
  /** Tint each plotted point with the source pixel's own color. */
  colorize?: boolean;
}

// Rec. 709 luma weights — matches lumaSrgb() in color.ts and the GPU luminance path.
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;
// Rec. 709 Pb/Pr divisors, 2·(1 − Kb) and 2·(1 − Kr), so chroma uses the same matrix as the luma
// above (sRGB shares the Rec. 709 primaries). Each axis then spans about ±0.5.
const PB_DIVISOR = 2 * (1 - LUMA_B);
const PR_DIVISOR = 2 * (1 - LUMA_R);
// The skin-tone ("I") line: 123° counter-clockwise from +B−Y, in the upper-left quadrant.
const SKIN_TONE_ANGLE = (123 * Math.PI) / 180;
const SCOPE_MODE_LABELS: Record<ScopeMode, string> = {
  parade: 'RGB parade',
  vectorscope: 'Vectorscope',
  waveform: 'Luma waveform',
};

export function scopeSampleMeta(
  mode: ScopeMode,
  sampleWidth: number,
  sampleHeight: number,
  outputWidth: number,
  outputHeight: number,
): ScopeSampleMeta {
  const modeLabel = SCOPE_MODE_LABELS[mode];
  const sampleLabel = dimensionLabel(sampleWidth, sampleHeight);
  const outputLabel = dimensionLabel(outputWidth, outputHeight);
  const summaryLines = [
    'Scope sample summary',
    'Mode: ' + modeLabel,
    'Composite sample: ' + sampleLabel,
    'Scope output: ' + outputLabel,
  ];

  return {
    ariaLabel: modeLabel + ' built from a ' + sampleLabel + ' composite sample into a ' + outputLabel + ' scope output',
    detailLabel: 'Scope ' + outputLabel,
    label: 'Sample ' + sampleLabel,
    summaryText: summaryLines.join('\n'),
    tooltip: modeLabel + ' uses a ' + sampleLabel + ' composite sample and renders a ' + outputLabel + ' scope image.',
  };
}

function createImage(width: number, height: number): ScopeImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function dimensionLabel(width: number, height: number): string {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
  const safeHeight = Number.isFinite(height) ? Math.max(0, Math.floor(height)) : 0;
  return dimensionText(safeWidth, safeHeight, '');
}

function emitTrace(
  accumulator: Float32Array,
  out: Uint8ClampedArray,
  outWidth: number,
  outHeight: number,
  gain: number,
  tint: readonly [number, number, number],
  offsetX = 0,
  spanWidth = outWidth,
): void {
  // Map accumulated hit density to additive RGB so dense areas glow toward white.
  for (let x = 0; x < spanWidth; x += 1) {
    const column = offsetX + x;

    for (let y = 0; y < outHeight; y += 1) {
      const density = accumulator[x * outHeight + y];

      if (density <= 0) {
        continue;
      }

      const intensity = Math.min(1, density * gain);
      const index = (y * outWidth + column) * 4;
      out[index] += intensity * tint[0] * 255;
      out[index + 1] += intensity * tint[1] * 255;
      out[index + 2] += intensity * tint[2] * 255;
      out[index + 3] = 255;
    }
  }
}

function fillBackground(image: ScopeImage, level: number): void {
  const { data } = image;

  for (let i = 0; i < data.length; i += 4) {
    data[i] = level;
    data[i + 1] = level;
    data[i + 2] = level;
    data[i + 3] = 255;
  }
}

function drawHLine(image: ScopeImage, y: number, rgba: readonly [number, number, number, number]): void {
  if (y < 0 || y >= image.height) {
    return;
  }

  for (let x = 0; x < image.width; x += 1) {
    blend(image, x, y, rgba);
  }
}

function blend(image: ScopeImage, x: number, y: number, rgba: readonly [number, number, number, number]): void {
  if (x < 0 || x >= image.width || y < 0 || y >= image.height) {
    return;
  }

  const index = (y * image.width + x) * 4;
  const alpha = rgba[3];
  const inv = 1 - alpha;
  image.data[index] = image.data[index] * inv + rgba[0] * alpha;
  image.data[index + 1] = image.data[index + 1] * inv + rgba[1] * alpha;
  image.data[index + 2] = image.data[index + 2] * inv + rgba[2] * alpha;
  image.data[index + 3] = 255;
}

/**
 * Luma waveform: every image column becomes a vertical histogram of luminance,
 * so the trace shows the tonal range column-by-column — the single most useful
 * scope for exposure and contrast.
 */
export function buildLumaWaveform(source: ScopeSource, outWidth: number, outHeight: number, options: WaveformOptions = {}): ScopeImage {
  const image = createImage(outWidth, outHeight);
  fillBackground(image, 8);

  if (source.width <= 0 || source.height <= 0 || outWidth <= 0 || outHeight <= 0) {
    return image;
  }

  const gain = options.gain ?? 0.5;
  const accumulator = new Float32Array(outWidth * outHeight);
  const { data, width, height } = source;
  const lastRow = outHeight - 1;

  for (let sy = 0; sy < height; sy += 1) {
    for (let sx = 0; sx < width; sx += 1) {
      const offset = (sy * width + sx) * 4;
      const weight = data[offset + 3] / 255;

      if (weight <= 0) {
        continue;
      }

      const luma = (data[offset] * LUMA_R + data[offset + 1] * LUMA_G + data[offset + 2] * LUMA_B) / 255;
      const column = Math.min(outWidth - 1, Math.floor((sx / width) * outWidth));
      const row = Math.min(lastRow, Math.max(0, Math.round((1 - luma) * lastRow)));
      accumulator[column * outHeight + row] += weight;
    }
  }

  if (options.graticule ?? true) {
    drawGraticuleLines(image, [0, 0.25, 0.5, 0.75, 1]);
  }

  emitTrace(accumulator, image.data, outWidth, outHeight, gain, [0.6, 1, 0.7]);
  return image;
}

/**
 * RGB parade: three side-by-side waveforms (red, green, blue), the standard tool
 * for diagnosing color casts and white balance per tonal region.
 */
export function buildRgbParade(source: ScopeSource, outWidth: number, outHeight: number, options: WaveformOptions = {}): ScopeImage {
  const image = createImage(outWidth, outHeight);
  fillBackground(image, 8);

  if (source.width <= 0 || source.height <= 0 || outWidth <= 0 || outHeight <= 0) {
    return image;
  }

  const gain = options.gain ?? 0.5;
  const panelWidth = Math.max(1, Math.floor(outWidth / 3));
  const { data, width, height } = source;
  const lastRow = outHeight - 1;
  const tints: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0.32, 0.32],
    [0.36, 1, 0.42],
    [0.42, 0.6, 1],
  ];

  if (options.graticule ?? true) {
    drawGraticuleLines(image, [0, 0.25, 0.5, 0.75, 1]);
  }

  for (let channel = 0; channel < 3; channel += 1) {
    const accumulator = new Float32Array(panelWidth * outHeight);

    for (let sy = 0; sy < height; sy += 1) {
      for (let sx = 0; sx < width; sx += 1) {
        const offset = (sy * width + sx) * 4;
        const weight = data[offset + 3] / 255;

        if (weight <= 0) {
          continue;
        }

        const value = data[offset + channel] / 255;
        const column = Math.min(panelWidth - 1, Math.floor((sx / width) * panelWidth));
        const row = Math.min(lastRow, Math.max(0, Math.round((1 - value) * lastRow)));
        accumulator[column * outHeight + row] += weight;
      }
    }

    emitTrace(accumulator, image.data, outWidth, outHeight, gain, tints[channel], channel * panelWidth, panelWidth);
  }

  return image;
}

/** Rec. 709 B−Y (u) and R−Y (v) chroma of a 0..1 sRGB colour; trace and targets both use this. */
function rec709Chroma(r: number, g: number, b: number): { u: number; v: number } {
  const y = r * LUMA_R + g * LUMA_G + b * LUMA_B;
  return { u: (b - y) / PB_DIVISOR, v: (r - y) / PR_DIVISOR };
}

/**
 * Vectorscope: plots every pixel by chroma (B-Y on X, R-Y on Y) so hue is angle
 * and saturation is radius. Skin tones land near the "I" line; primaries land at
 * their target boxes. The most direct read on color balance and saturation.
 */
export function buildVectorscope(source: ScopeSource, size: number, options: VectorscopeOptions = {}): ScopeImage {
  const image = createImage(size, size);
  fillBackground(image, 8);

  if (source.width <= 0 || source.height <= 0 || size <= 0) {
    return image;
  }

  const gain = options.gain ?? 0.5;
  const scale = options.scale ?? 1;
  const colorize = options.colorize ?? true;
  const center = (size - 1) / 2;
  const radius = center;
  const density = new Float32Array(size * size);
  const colorR = colorize ? new Float32Array(size * size) : null;
  const colorG = colorize ? new Float32Array(size * size) : null;
  const colorB = colorize ? new Float32Array(size * size) : null;
  const { data, width, height } = source;

  for (let p = 0; p < width * height; p += 1) {
    const offset = p * 4;
    const weight = data[offset + 3] / 255;

    if (weight <= 0) {
      continue;
    }

    const r = data[offset] / 255;
    const g = data[offset + 1] / 255;
    const b = data[offset + 2] / 255;
    // A full-saturation primary plots near half the radius, on its target box.
    const chroma = rec709Chroma(r, g, b);
    const u = chroma.u * scale;
    const v = chroma.v * scale;
    const px = Math.round(center + u * radius);
    const py = Math.round(center - v * radius);

    if (px < 0 || px >= size || py < 0 || py >= size) {
      continue;
    }

    const index = py * size + px;
    density[index] += weight;

    if (colorR && colorG && colorB) {
      colorR[index] += r * weight;
      colorG[index] += g * weight;
      colorB[index] += b * weight;
    }
  }

  if (options.graticule ?? true) {
    drawVectorscopeGraticule(image, center, radius, scale);
  }

  for (let i = 0; i < density.length; i += 1) {
    const hits = density[i];

    if (hits <= 0) {
      continue;
    }

    const intensity = Math.min(1, hits * gain);
    const index = i * 4;

    if (colorR && colorG && colorB) {
      const inv = 1 / hits;
      image.data[index] += intensity * colorR[i] * inv * 255;
      image.data[index + 1] += intensity * colorG[i] * inv * 255;
      image.data[index + 2] += intensity * colorB[i] * inv * 255;
    } else {
      image.data[index] += intensity * 200;
      image.data[index + 1] += intensity * 255;
      image.data[index + 2] += intensity * 200;
    }

    image.data[index + 3] = 255;
  }

  return image;
}

function drawGraticuleLines(image: ScopeImage, levels: readonly number[]): void {
  const lastRow = image.height - 1;

  for (const level of levels) {
    const y = Math.round((1 - level) * lastRow);
    const emphasis = level === 0 || level === 1 ? 0.22 : 0.12;
    drawHLine(image, y, [120, 130, 150, emphasis]);
  }
}

function drawVectorscopeGraticule(image: ScopeImage, center: number, radius: number, scale: number): void {
  const ring: readonly [number, number, number, number] = [120, 130, 150, 0.16];
  drawCircle(image, center, center, radius * 0.75, ring);
  drawCircle(image, center, center, radius * 0.5, [120, 130, 150, 0.1]);

  // Center cross.
  for (let x = 0; x < image.width; x += 1) {
    blend(image, x, Math.round(center), [120, 130, 150, 0.08]);
  }

  for (let y = 0; y < image.height; y += 1) {
    blend(image, Math.round(center), y, [120, 130, 150, 0.08]);
  }

  // Skin-tone line from the center out to the 75% ring.
  const skinLength = radius * 0.75;
  const skinSteps = Math.max(1, Math.ceil(skinLength * 2));
  for (let i = 1; i <= skinSteps; i += 1) {
    const t = (i / skinSteps) * skinLength;
    blend(image, Math.round(center + Math.cos(SKIN_TONE_ANGLE) * t), Math.round(center - Math.sin(SKIN_TONE_ANGLE) * t), [230, 170, 130, 0.3]);
  }

  // Primary/secondary target boxes where a full-saturation patch plots, from the trace's own matrix.
  const targets: ReadonlyArray<{ color: readonly [number, number, number]; rgb: readonly [number, number, number] }> = [
    { color: [1, 0, 0], rgb: [255, 80, 80] }, // Red
    { color: [1, 0, 1], rgb: [255, 80, 255] }, // Magenta
    { color: [0, 0, 1], rgb: [120, 120, 255] }, // Blue
    { color: [0, 1, 1], rgb: [120, 255, 255] }, // Cyan
    { color: [0, 1, 0], rgb: [120, 255, 120] }, // Green
    { color: [1, 1, 0], rgb: [255, 255, 120] }, // Yellow
  ];

  for (const target of targets) {
    const chroma = rec709Chroma(target.color[0], target.color[1], target.color[2]);
    const px = Math.round(center + chroma.u * scale * radius);
    const py = Math.round(center - chroma.v * scale * radius);

    for (let dx = -2; dx <= 2; dx += 1) {
      blend(image, px + dx, py, [target.rgb[0], target.rgb[1], target.rgb[2], 0.5]);
      blend(image, px, py + dx, [target.rgb[0], target.rgb[1], target.rgb[2], 0.5]);
    }
  }
}

function drawCircle(image: ScopeImage, cx: number, cy: number, r: number, rgba: readonly [number, number, number, number]): void {
  if (r <= 0) {
    return;
  }

  const steps = Math.max(48, Math.round(r * 6));

  for (let i = 0; i < steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    blend(image, Math.round(cx + Math.cos(angle) * r), Math.round(cy + Math.sin(angle) * r), rgba);
  }
}
