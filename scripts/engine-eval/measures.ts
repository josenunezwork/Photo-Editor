import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import { cropRgba, resizeRgbaBilinear, type RgbaImage } from './imageIo';
import type { EvalCropBox, EvalTaskDefinition, OutsideChangeReport } from './types';

type RGB = readonly [number, number, number];

export type EvalMeasure = Readonly<{ id: string; full: number; zero: number }> & (
  | Readonly<{ kind: 'outside' }>
  | Readonly<{ kind: 'size'; width: number; height: number }>
  | Readonly<{ kind: 'margin'; inset: number }>
  | Readonly<{ kind: 'white'; crop?: string }>
  | Readonly<{ kind: 'overlay'; crop: string; color: RGB; tolerance: number }>
  | Readonly<{ kind: 'edge'; crop: string }>
  | Readonly<{ kind: 'color'; crop: string; target: RGB }>
  | Readonly<{ kind: 'tone'; crop: string; target: number }>
);

type Reading = Readonly<{
  value: number | null;
  unit: string;
  details?: Readonly<Record<string, number>>;
}>;

export interface EvalMeasureResult extends Reading {
  readonly id: string;
  readonly kind: EvalMeasure['kind'];
  readonly crop?: string;
  readonly score: number;
  readonly full: number;
  readonly zero: number;
}

const green = 0.7152;
const red = 0.2126;
const blue = 1 - red - green;

function luma(data: Uint8Array, offset: number): number {
  return data[offset]! * red + data[offset + 1]! * green + data[offset + 2]! * blue;
}

function meanLuma(image: RgbaImage): number {
  let sum = 0;
  for (let i = 0; i < image.data.length; i += 4) sum += luma(image.data, i);
  return sum / (image.width * image.height);
}

function visitBorderBand(image: RgbaImage, visit: (offset: number) => void): void {
  const { width, height } = image;
  const band = Math.max(1, Math.floor(Math.min(width, height) * 0.025));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      visit((y * width + x) * 4);
    }
  }
}

function whiteFraction(image: RgbaImage, crop: boolean): Reading {
  let count = 0;
  let samples = 0;
  const visit = (i: number) => {
    samples += 1;
    if (image.data[i]! < 250 || image.data[i + 1]! < 250 || image.data[i + 2]! < 250 || image.data[i + 3] !== 255) count += 1;
  };
  if (crop) {
    for (let i = 0; i < image.data.length; i += 4) visit(i);
  } else {
    visitBorderBand(image, visit);
  }
  return { value: 100 * count / samples, unit: '% nonwhite', details: { count, samples } };
}

function overlayResidual(image: RgbaImage, color: RGB, tolerance: number): number {
  let matched = 0;
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const delta = Math.max(Math.abs(data[i]! - color[0]), Math.abs(data[i + 1]! - color[1]), Math.abs(data[i + 2]! - color[2]));
    if (data[i + 3] !== 0 && delta <= tolerance) matched += 1;
  }
  return matched;
}

function medianColor(image: RgbaImage): RGB {
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
  let opaque = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] !== 255) continue;
    opaque += 1;
    for (let c = 0; c < 3; c += 1) histograms[c]![image.data[i + c]!]! += 1;
  }
  if (opaque === 0) return [255, 255, 255];
  const median = (hist: Uint32Array) => {
    let accumulated = 0;
    for (let i = 0; i < hist.length; i += 1) {
      accumulated += hist[i]!;
      if (accumulated > (opaque - 1) / 2) return i;
    }
    return 255;
  };
  return [median(histograms[0]), median(histograms[1]), median(histograms[2])];
}

/** RMS of a five-point luminance Laplacian on the same pixel grid for each crop. */
function edgeEnergy({ width, height, data }: RgbaImage): number {
  let sum = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = (y * width + x) * 4;
      const laplacian = 4 * luma(data, i) - luma(data, i - 4) - luma(data, i + 4)
        - luma(data, i - width * 4) - luma(data, i + width * 4);
      sum += laplacian * laplacian;
    }
  }
  return Math.sqrt(sum / Math.max(1, (width - 2) * (height - 2)));
}

/** The white catalogue backdrop provides a framing proxy for products that contrast with it. */
function margins(image: RgbaImage, inset: number): Reading {
  const { width, height, data } = image;
  const cols = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3]! >= 128 && Math.min(data[i]!, data[i + 1]!, data[i + 2]!) < 235) {
        cols[x]! += 1;
        rows[y]! += 1;
      }
    }
  }
  // Ignore isolated dust without treating a dark studio backdrop as empty space.
  const rowHit = (n: number) => n >= Math.max(1, Math.ceil(width * 0.01));
  const colHit = (n: number) => n >= Math.max(1, Math.ceil(height * 0.01));
  const x0 = cols.findIndex(colHit);
  const y0 = rows.findIndex(rowHit);
  const unit = '% of frame';
  if (x0 < 0 || y0 < 0) return { value: null, unit };
  const left = 100 * x0 / width;
  let x1 = width - 1;
  while (!colHit(cols[x1]!)) x1 -= 1;
  let y1 = height - 1;
  while (!rowHit(rows[y1]!)) y1 -= 1;
  const right = 100 * (width - 1 - x1) / width;
  const top = 100 * y0 / height;
  const bottom = 100 * (height - 1 - y1) / height;
  const limitingInset = Math.min((left + right) / 2, (top + bottom) / 2);
  const imbalance = Math.max(Math.abs(left - right), Math.abs(top - bottom));
  return {
    value: Math.max(imbalance, Math.abs(limitingInset - inset)),
    unit,
    details: { left, top, right, bottom, limitingInset, imbalance, targetInset: inset },
  };
}

function readMeasure(
  measure: EvalMeasure,
  source: RgbaImage,
  result: RgbaImage,
  alignedResult: () => RgbaImage,
  crop: EvalCropBox | undefined,
  outside: OutsideChangeReport | null,
): Reading {
  switch (measure.kind) {
    case 'outside': {
      const diff = outside?.outsideTarget;
      if (!diff || diff.totalPixels === 0 || source.width !== result.width || source.height !== result.height) {
        return { value: null, unit: '% pixels >5' };
      }
      return {
        value: 100 * diff.changedGt5 / diff.totalPixels,
        unit: '% pixels >5',
        details: { changed: diff.changedGt5, pixels: diff.totalPixels, exactChanged: diff.changedGt0, maxDelta: diff.maxDelta },
      };
    }
    case 'size':
      return {
        value: Math.max(Math.abs(result.width - measure.width), Math.abs(result.height - measure.height)),
        unit: 'px error',
        details: { width: result.width, height: result.height, targetWidth: measure.width, targetHeight: measure.height },
      };
    case 'margin':
      return margins(result, measure.inset);
    case 'white':
      return whiteFraction(crop ? cropRgba(alignedResult(), crop) : result, !!crop);
    case 'overlay': {
      const count = overlayResidual(cropRgba(alignedResult(), crop!), measure.color, measure.tolerance);
      const pixels = crop!.width * crop!.height;
      return { value: 100 * count / pixels, unit: '% overlay colour', details: { count, pixels } };
    }
    case 'edge': {
      const before = edgeEnergy(cropRgba(source, crop!));
      const after = edgeEnergy(cropRgba(alignedResult(), crop!));
      const ratio = before > 0 ? after / before : null;
      return {
        value: ratio === null ? null : 100 * Math.abs(1 - ratio),
        unit: '% edge energy change',
        details: { sourceRms: before, resultRms: after, ...(ratio === null ? {} : { ratio }) },
      };
    }
    case 'color': {
      const [r, g, b] = medianColor(cropRgba(alignedResult(), crop!));
      return { value: deltaE2000Srgb8(r, g, b, ...measure.target), unit: 'ΔE00', details: { r, g, b } };
    }
    case 'tone': {
      const code = meanLuma(cropRgba(alignedResult(), crop!));
      return { value: Math.abs(code - measure.target), unit: 'luma code error', details: { code, target: measure.target } };
    }
  }
}

export function scoreEvalMeasures(
  task: EvalTaskDefinition, source: RgbaImage, result: RgbaImage, outside: OutsideChangeReport | null,
): readonly EvalMeasureResult[] {
  const crops = new Map(task.cropBoxes.map(box => [box.label, box]));
  let aligned: RgbaImage | undefined;
  const onSourceGrid = () => aligned ??= source.width === result.width && source.height === result.height
    ? result
    : resizeRgbaBilinear(result, source.width, source.height);
  return (task.measures ?? []).map(measure => {
    const label = 'crop' in measure ? measure.crop : undefined;
    const reading = readMeasure(measure, source, result, onSourceGrid, label === undefined ? undefined : crops.get(label), outside);
    const score = reading.value === null ? 0 : Math.max(0, Math.min(1, (measure.zero - reading.value) / (measure.zero - measure.full)));
    return { id: measure.id, kind: measure.kind, ...(label ? { crop: label } : {}), full: measure.full, zero: measure.zero, ...reading, score };
  });
}

export interface EvalFollowupDelta {
  readonly improved: boolean;
  readonly primaryImproved: boolean;
  readonly preservationHeld: boolean;
  readonly checks: readonly Readonly<{ id: string; before: EvalMeasureResult; after: EvalMeasureResult; delta: number | null }>[];
}

export function compareFollowupMeasures(
  primaryId: string, before: readonly EvalMeasureResult[], after: readonly EvalMeasureResult[],
): EvalFollowupDelta {
  const checks = before.map(prior => {
    const next = after.find(check => check.id === prior.id);
    if (!next) throw new Error(`Missing follow-up measure ${prior.id}.`);
    return { id: prior.id, before: prior, after: next, delta: prior.value === null || next.value === null ? null : prior.value - next.value };
  });
  const primary = checks.find(check => check.id === primaryId);
  const primaryImproved = (primary?.delta ?? 0) > 1e-6;
  const preservationHeld = checks.every(check => check.id === primaryId || (check.after.value !== null && check.after.score >= check.before.score));
  return { improved: primaryImproved && preservationHeld, primaryImproved, preservationHeld, checks };
}
