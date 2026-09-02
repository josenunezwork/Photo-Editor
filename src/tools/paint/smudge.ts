import { selectionValueAt, type Selection } from '@/model/Selection';
import type { RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { BrushSample } from '@/tools/paint/brush';

export interface SmudgeOptions {
  size: number;
  hardness: number;
  spacing: number;
  rate: number;
}

/** Inclusive pixel bounds of everything a smudge stroke has written. */
export interface SmudgeStrokeBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SmudgeStroke {
  width: number;
  height: number;
  /** Null until the first dab actually writes a pixel. */
  bounds: SmudgeStrokeBounds | null;
  pixels: Uint8Array;
  accumulator: Float32Array;
  accumulatorSet: Uint8Array;
  accumulatorSize: number;
  last: BrushSample;
  distanceSinceLastDab: number;
  geometry: RasterLayerGeometry;
  selection: Selection | null;
}

export function beginSmudgeStroke(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  geometry: RasterLayerGeometry,
  sample: BrushSample,
  options: SmudgeOptions,
  selection: Selection | null,
): SmudgeStroke {
  const output = new Uint8Array(width * height * 4);
  for (let index = 0; index < output.length; index += 1) output[index] = pixels[index] ?? 0;
  const accumulatorSize = Math.max(3, Math.ceil(options.size) + 4);
  const stroke: SmudgeStroke = {
    width,
    height,
    bounds: null,
    pixels: output,
    accumulator: new Float32Array(accumulatorSize * accumulatorSize * 4),
    accumulatorSet: new Uint8Array(accumulatorSize * accumulatorSize),
    accumulatorSize,
    last: sample,
    distanceSinceLastDab: 0,
    geometry,
    selection,
  };
  applySmudgeDab(stroke, sample, options);
  return stroke;
}

export function extendSmudgeStroke(stroke: SmudgeStroke, sample: BrushSample, options: SmudgeOptions): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const displayDx = dx * stroke.geometry.size.w / Math.max(1, stroke.width);
  const displayDy = dy * stroke.geometry.size.h / Math.max(1, stroke.height);
  const distance = Math.hypot(displayDx, displayDy);
  if (distance <= 0.0001) return;

  const pitch = Math.max(0.5, options.size * Math.max(1, options.spacing) / 100);
  let next = pitch - stroke.distanceSinceLastDab;
  while (next <= distance) {
    const t = next / distance;
    applySmudgeDab(stroke, {
      x: stroke.last.x + dx * t,
      y: stroke.last.y + dy * t,
      pressure: stroke.last.pressure + (sample.pressure - stroke.last.pressure) * t,
    }, options);
    next += pitch;
  }
  stroke.distanceSinceLastDab = (stroke.distanceSinceLastDab + distance) % pitch;
  stroke.last = sample;
}

export function applySmudgeDab(stroke: SmudgeStroke, sample: BrushSample, options: SmudgeOptions): void {
  const pressure = Math.min(1, Math.max(0.05, sample.pressure || 1));
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  const radiusX = Math.max(0.5, radius * stroke.width / Math.max(1, stroke.geometry.size.w));
  const radiusY = Math.max(0.5, radius * stroke.height / Math.max(1, stroke.geometry.size.h));
  const hardness = Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
  const minX = Math.max(0, Math.floor(sample.x - radiusX - 1));
  const minY = Math.max(0, Math.floor(sample.y - radiusY - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + radiusX + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + radiusY + 1));
  const gridCenter = (stroke.accumulatorSize - 1) * 0.5;
  const rate = Math.min(1, Math.max(0, options.rate / 100));
  const cos = Math.cos(stroke.geometry.rotation);
  const sin = Math.sin(stroke.geometry.rotation);

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const nx = (x + 0.5 - sample.x) / radiusX;
      const ny = (y + 0.5 - sample.y) / radiusY;
      const distance = Math.hypot(nx, ny);
      const edge = 1 / Math.max(0.5, Math.min(radiusX, radiusY));
      if (distance >= 1 + edge) continue;
      const f = Math.min(1, Math.max(0, distance ** exponent));
      const mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
      if (mask <= 0) continue;

      const scaledX = (x + 0.5) * stroke.geometry.size.w / Math.max(1, stroke.width) - stroke.geometry.size.w * 0.5;
      const scaledY = (y + 0.5) * stroke.geometry.size.h / Math.max(1, stroke.height) - stroke.geometry.size.h * 0.5;
      const documentX = stroke.geometry.offset.x + stroke.geometry.size.w * 0.5 + scaledX * cos - scaledY * sin;
      const documentY = stroke.geometry.offset.y + stroke.geometry.size.h * 0.5 + scaledX * sin + scaledY * cos;
      const coverage = mask * selectionValueAt(stroke.selection, documentX, documentY);
      if (coverage <= 0) continue;

      const gx = Math.round(gridCenter + nx * radius);
      const gy = Math.round(gridCenter + ny * radius);
      if (gx < 0 || gy < 0 || gx >= stroke.accumulatorSize || gy >= stroke.accumulatorSize) continue;
      const accumulatorPixel = gy * stroke.accumulatorSize + gx;
      const target = (y * stroke.width + x) * 4;
      const accumulatorOffset = accumulatorPixel * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const canvas = stroke.pixels[target + channel] ?? 0;
        const previous = stroke.accumulatorSet[accumulatorPixel]
          ? stroke.accumulator[accumulatorOffset + channel] ?? canvas
          : canvas;
        const picked = rate * previous + (1 - rate) * canvas;
        stroke.accumulator[accumulatorOffset + channel] = picked;
        stroke.pixels[target + channel] = Math.round(canvas + (picked - canvas) * coverage);
      }
      stroke.accumulatorSet[accumulatorPixel] = 1;
      const bounds = stroke.bounds;

      if (!bounds) {
        stroke.bounds = { x0: x, y0: y, x1: x, y1: y };
      } else {
        if (x < bounds.x0) bounds.x0 = x;
        if (x > bounds.x1) bounds.x1 = x;
        if (y < bounds.y0) bounds.y0 = y;
        if (y > bounds.y1) bounds.y1 = y;
      }
    }
  }
}

/**
 * Dirty sub-rectangle of everything the stroke has smudged so far (inclusive
 * bounds → x/y/w/h), or `null` when no pixel has been touched. Region-scoped
 * compositing and byte-bounded history both read this instead of assuming the
 * whole drawable changed.
 */
export function smudgeStrokeDirtyRect(stroke: SmudgeStroke): { x: number; y: number; w: number; h: number } | null {
  const bounds = stroke.bounds;

  if (!bounds || stroke.width <= 0 || stroke.height <= 0) {
    return null;
  }

  const x0 = Math.max(0, bounds.x0);
  const y0 = Math.max(0, bounds.y0);
  const x1 = Math.min(stroke.width - 1, bounds.x1);
  const y1 = Math.min(stroke.height - 1, bounds.y1);

  return x1 < x0 || y1 < y0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
