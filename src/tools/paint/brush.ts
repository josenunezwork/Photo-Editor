import { selectionValueAt, type Selection } from '@/model/Selection';

export type PaintToolKind = 'brush' | 'pencil' | 'eraser';

export interface BrushOptions {
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  kind: PaintToolKind;
}

export interface BrushSample {
  x: number;
  y: number;
  pressure: number;
}

export interface BrushStroke {
  width: number;
  height: number;
  documentOffset: {
    x: number;
    y: number;
  };
  coverage: Float32Array;
  last: BrushSample;
  distanceSinceLastDab: number;
  bounds: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null;
}

export function beginBrushStroke(
  width: number,
  height: number,
  documentOffset: { x: number; y: number },
  sample: BrushSample,
  options: BrushOptions,
  selection: Selection | null,
): BrushStroke {
  const stroke: BrushStroke = {
    width,
    height,
    documentOffset,
    coverage: new Float32Array(width * height),
    last: sample,
    distanceSinceLastDab: 0,
    bounds: null,
  };
  stampDab(stroke, sample, options, selection);
  return stroke;
}

export function extendBrushStroke(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const distance = Math.hypot(dx, dy);
  const pitch = Math.max(0.5, options.size * Math.max(1, options.spacing) / 100);

  if (distance <= 0.0001) {
    return;
  }

  let next = pitch - stroke.distanceSinceLastDab;

  while (next <= distance) {
    const t = next / distance;
    stampDab(
      stroke,
      {
        x: stroke.last.x + dx * t,
        y: stroke.last.y + dy * t,
        pressure: stroke.last.pressure + (sample.pressure - stroke.last.pressure) * t,
      },
      options,
      selection,
    );
    next += pitch;
  }

  stroke.distanceSinceLastDab = (stroke.distanceSinceLastDab + distance) % pitch;
  stroke.last = sample;
}

export function coverageToTextureBytes(coverage: Float32Array): Uint8Array {
  const pixels = new Uint8Array(coverage.length * 4);

  for (let index = 0; index < coverage.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, coverage[index] ?? 0)) * 255);
    const offset = index * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }

  return pixels;
}

function stampDab(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null): void {
  const pressure = Math.min(1, Math.max(0.05, sample.pressure || 1));
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  const flow = Math.min(1, Math.max(0, options.flow / 100)) * pressure;
  const minX = Math.max(0, Math.floor(sample.x - radius - 1));
  const minY = Math.max(0, Math.floor(sample.y - radius - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + radius + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + radius + 1));
  const hardness = options.kind === 'pencil' ? 1 : Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * stroke.width;

    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - sample.x;
      const dy = y + 0.5 - sample.y;
      const distance = Math.hypot(dx, dy);
      const mask = options.kind === 'pencil'
        ? distance <= radius ? 1 : 0
        : brushValue(distance, radius, exponent);

      if (mask <= 0) {
        continue;
      }

      const selectionValue = selectionValueAt(selection, stroke.documentOffset.x + x, stroke.documentOffset.y + y);
      const dab = mask * selectionValue;

      if (dab <= 0) {
        continue;
      }

      const index = row + x;
      const current = stroke.coverage[index] ?? 0;

      if (flow > current) {
        stroke.coverage[index] = Math.min(flow, current + (flow - current) * dab);
      }

      extendBounds(stroke, x, y);
    }
  }
}

function brushValue(distance: number, radius: number, exponent: number): number {
  if (distance >= radius + 1) {
    return 0;
  }

  const f = Math.min(1, Math.max(0, (distance / radius) ** exponent));
  return f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
}

function extendBounds(stroke: BrushStroke, x: number, y: number): void {
  if (!stroke.bounds) {
    stroke.bounds = { x0: x, y0: y, x1: x, y1: y };
    return;
  }

  stroke.bounds.x0 = Math.min(stroke.bounds.x0, x);
  stroke.bounds.y0 = Math.min(stroke.bounds.y0, y);
  stroke.bounds.x1 = Math.max(stroke.bounds.x1, x);
  stroke.bounds.y1 = Math.max(stroke.bounds.y1, y);
}
