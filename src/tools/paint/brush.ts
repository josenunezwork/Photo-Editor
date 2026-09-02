import { selectionValueAt, type Selection } from '@/model/Selection';
import { sourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { followDirectionAngle, sampleTip, type BrushTip } from './brushTip';

export type PaintToolKind = 'brush' | 'pencil' | 'eraser';

export interface BrushOptions {
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  kind: PaintToolKind;
  tip?: BrushTip | null;
  tipAngle?: number;
  tipFollowDirection?: boolean;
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
  rotation: number;
  displaySize: { w: number; h: number };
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
  rotationOrGeometry: number | RasterLayerGeometry = 0,
): BrushStroke {
  const geometry: RasterLayerGeometry = typeof rotationOrGeometry === 'number'
    ? {
        offset: documentOffset,
        rotation: rotationOrGeometry,
        size: { w: width, h: height },
        sourceSize: { w: width, h: height },
      }
    : rotationOrGeometry;
  const stroke: BrushStroke = {
    width,
    height,
    documentOffset,
    rotation: geometry.rotation,
    displaySize: { ...geometry.size },
    coverage: new Float32Array(width * height),
    last: sample,
    distanceSinceLastDab: 0,
    bounds: null,
  };
  stampDab(stroke, sample, options, selection, 0);
  return stroke;
}

/**
 * Create a sibling stroke that SHARES `source`'s coverage buffer (and geometry) but keeps
 * its own polyline continuity (`last`/`distanceSinceLastDab`) and bounds. Used by symmetry
 * painting for each mirror image: every mirrored dab composites into the one shared coverage
 * buffer — so a symmetric stroke is a single undo snapshot — while each image interpolates its
 * own dab spacing independently of the others.
 */
export function forkBrushStroke(
  source: BrushStroke,
  sample: BrushSample,
  options: BrushOptions,
  selection: Selection | null,
): BrushStroke {
  const stroke: BrushStroke = {
    width: source.width,
    height: source.height,
    documentOffset: source.documentOffset,
    rotation: source.rotation,
    displaySize: source.displaySize,
    coverage: source.coverage,
    last: sample,
    distanceSinceLastDab: 0,
    bounds: null,
  };
  stampDab(stroke, sample, options, selection, 0);
  return stroke;
}

export function extendBrushStroke(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null): void {
  const dx = sample.x - stroke.last.x;
  const dy = sample.y - stroke.last.y;
  const displayDx = dx * stroke.displaySize.w / Math.max(1, stroke.width);
  const displayDy = dy * stroke.displaySize.h / Math.max(1, stroke.height);
  const distance = Math.hypot(displayDx, displayDy);
  const directionAngle = followDirectionAngle(displayDx, displayDy);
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
      directionAngle,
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

/** A clamped, non-empty axis-aligned sub-rectangle in stroke/source pixel space. */
export interface StrokeDirtyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Derive the stroke's dirty sub-rectangle (inclusive bounds → x/y/w/h) clamped to the
 * coverage buffer. Returns `null` when the stroke has touched nothing (degenerate/empty),
 * signalling callers to fall back to the full-canvas coverage path.
 */
export function strokeDirtyRect(stroke: BrushStroke): StrokeDirtyRect | null {
  const bounds = stroke.bounds;

  if (!bounds) {
    return null;
  }

  const maxX = stroke.width - 1;
  const maxY = stroke.height - 1;

  if (maxX < 0 || maxY < 0) {
    return null;
  }

  const x0 = Math.max(0, Math.min(bounds.x0, bounds.x1));
  const y0 = Math.max(0, Math.min(bounds.y0, bounds.y1));
  const x1 = Math.min(maxX, Math.max(bounds.x0, bounds.x1));
  const y1 = Math.min(maxY, Math.max(bounds.y0, bounds.y1));

  if (x1 < x0 || y1 < y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Union the dirty sub-rectangles of several strokes that share one coverage buffer (e.g. a
 * symmetry stroke's primary + mirror images). Returns the smallest rect covering every stroke's
 * touched pixels, or `null` when none of them touched anything (callers fall back to full-canvas).
 */
export function combinedStrokeDirtyRect(strokes: readonly BrushStroke[]): StrokeDirtyRect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;

  for (const stroke of strokes) {
    const rect = strokeDirtyRect(stroke);

    if (!rect) {
      continue;
    }

    x0 = Math.min(x0, rect.x);
    y0 = Math.min(y0, rect.y);
    x1 = Math.max(x1, rect.x + rect.w - 1);
    y1 = Math.max(y1, rect.y + rect.h - 1);
  }

  if (x1 < x0 || y1 < y0) {
    return null;
  }

  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Encode only the `rect` sub-region of `coverage` (row-major, `width` wide) into a tightly
 * packed grayscale RGBA byte buffer of size `rect.w * rect.h * 4`. Rows/columns outside the
 * rect are never visited, so the cost scales with the stroke's dirty area, not the canvas.
 */
export function coverageToTextureBytesRegion(
  coverage: Float32Array,
  width: number,
  rect: StrokeDirtyRect,
): Uint8Array {
  const pixels = new Uint8Array(rect.w * rect.h * 4);

  for (let row = 0; row < rect.h; row += 1) {
    const sourceRow = (rect.y + row) * width + rect.x;
    const destRow = row * rect.w * 4;

    for (let col = 0; col < rect.w; col += 1) {
      const value = Math.round(Math.min(1, Math.max(0, coverage[sourceRow + col] ?? 0)) * 255);
      const offset = destRow + col * 4;
      pixels[offset] = value;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }

  return pixels;
}

function stampDab(stroke: BrushStroke, sample: BrushSample, options: BrushOptions, selection: Selection | null, directionAngle: number): void {
  const pressure = Math.min(1, Math.max(0.05, sample.pressure || 1));
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  let radiusX = Math.max(0.5, radius * stroke.width / Math.max(1, stroke.displaySize.w));
  let radiusY = Math.max(0.5, radius * stroke.height / Math.max(1, stroke.displaySize.h));
  const flow = Math.min(1, Math.max(0, options.flow / 100)) * pressure;
  const tip = options.kind === 'pencil' ? null : options.tip;
  if (tip) {
    const largestTipEdge = Math.max(tip.width, tip.height);
    radiusX *= tip.width / largestTipEdge;
    radiusY *= tip.height / largestTipEdge;
  }
  const tipAngle = ((options.tipAngle ?? 0) * Math.PI / 180) + (options.tipFollowDirection ? directionAngle : 0);
  const tipCosine = Math.cos(-tipAngle);
  const tipSine = Math.sin(-tipAngle);
  const extentX = tip ? Math.abs(tipCosine) * radiusX + Math.abs(tipSine) * radiusY : radiusX;
  const extentY = tip ? Math.abs(tipSine) * radiusX + Math.abs(tipCosine) * radiusY : radiusY;
  const minX = Math.max(0, Math.floor(sample.x - extentX - 1));
  const minY = Math.max(0, Math.floor(sample.y - extentY - 1));
  const maxX = Math.min(stroke.width - 1, Math.ceil(sample.x + extentX + 1));
  const maxY = Math.min(stroke.height - 1, Math.ceil(sample.y + extentY + 1));
  const hardness = options.kind === 'pencil' ? 1 : Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * stroke.width;

    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - sample.x;
      const dy = y + 0.5 - sample.y;
      const distance = Math.hypot(dx / radiusX, dy / radiusY);
      const edge = 1 / Math.max(0.5, Math.min(radiusX, radiusY));
      let mask: number;
      if (tip) {
        const localX = dx * tipCosine - dy * tipSine;
        const localY = dx * tipSine + dy * tipCosine;
        const u = 0.5 + localX / (radiusX * 2);
        const v = 0.5 + localY / (radiusY * 2);
        mask = sampleTip(tip, u, v);
      } else {
        mask = options.kind === 'pencil'
          ? distance <= 1 ? 1 : 0
          : brushValue(distance, edge, exponent);
      }

      if (mask <= 0) {
        continue;
      }

      const documentPoint = sourceToDocumentPoint(
        {
          offset: stroke.documentOffset,
          rotation: stroke.rotation,
          size: stroke.displaySize,
          sourceSize: { w: stroke.width, h: stroke.height },
        },
        { x: x + 0.5, y: y + 0.5 },
      );
      const selectionValue = selectionValueAt(selection, documentPoint.x, documentPoint.y);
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

function brushValue(normalizedDistance: number, normalizedEdge: number, exponent: number): number {
  if (normalizedDistance >= 1 + normalizedEdge) {
    return 0;
  }

  const f = Math.min(1, Math.max(0, normalizedDistance ** exponent));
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
