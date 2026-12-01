import { isStructuralRemovalFill } from './structuralRemovalFill';
import type { Layer, PixelRect, Raster, Rgb } from './layerProgramTypes';

export type BackgroundReviewTarget = Rgb | 'transparent';
export type BackgroundReviewKind = 'background-alpha' | 'background-flat-fill' | 'background-residue';

interface BackgroundFinding {
  readonly kind: BackgroundReviewKind;
  readonly box: PixelRect;
}

function backgroundReviewTarget(layer: Layer): BackgroundReviewTarget | null {
  if (layer.kind !== 'patch') return null;
  const { source, where } = layer;
  if ('fill' in source) {
    const backdrop = 'part' in where && (where.part === 'backdrop' || where.part === 'background');
    return (backdrop || 'not' in where) && source.fill !== 'match-ring' && !isStructuralRemovalFill(source.fill) ? source.fill : null;
  }
  if (!('op' in source) || (source.op !== 'replace-background' && source.op !== 'cutout-background')
    || !source.params || typeof source.params !== 'object') return null;
  const { mode, red, green, blue } = source.params as Readonly<Record<string, unknown>>;
  if (mode === 'transparent') return mode;
  if (mode === 'solid' && typeof red === 'number' && typeof green === 'number' && typeof blue === 'number') {
    return [red, green, blue];
  }
  return null;
}

export function latestBackgroundReviewEdit(layers: readonly Layer[]) {
  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index]!;
    const target = backgroundReviewTarget(layer);
    if (target !== null) return { layer, target };
  }
  return null;
}

const CLEAR_ALPHA = 16;
const OPAQUE_ALPHA = 244;
const STUDIO_TOLERANCE = 8;
const RETAINED_TOLERANCE = 12;

const REGION = 1;
const SEEN = 2;
const REFERENCE = 4;

function colourDelta(data: Uint8Array, offset: number, rgb: Rgb): number {
  return Math.max(Math.abs(data[offset]! - rgb[0]), Math.abs(data[offset + 1]! - rgb[1]), Math.abs(data[offset + 2]! - rgb[2]));
}

function rgbDelta(left: Rgb, right: Rgb): number {
  return Math.max(Math.abs(left[0] - right[0]), Math.abs(left[1] - right[1]), Math.abs(left[2] - right[2]));
}

function sourceBackdrop(before: Raster): Rgb | null {
  const { width, height, data } = before;
  const channels = [[], [], []] as [number[], number[], number[]];
  const sides: number[][] = [[], [], [], []];
  for (let i = 0; i < 32; i++) {
    const x = Math.floor((i + 0.5) * width / 32);
    const y = Math.floor((i + 0.5) * height / 32);
    const offsets = [x, (height - 1) * width + x, y * width, y * width + width - 1];
    for (let side = 0; side < offsets.length; side++) {
      const offset = offsets[side]! * 4;
      if (data[offset + 3]! < OPAQUE_ALPHA) continue;
      sides[side]!.push(offset);
      channels[0].push(data[offset]!);
      channels[1].push(data[offset + 1]!);
      channels[2].push(data[offset + 2]!);
    }
  }
  if (!channels[0].length) return null;
  const [r, g, b] = channels.map(values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!);
  const median: Rgb = [r!, g!, b!];
  // Several sides must agree before a single colour can stand in for the old backdrop.
  return sides.filter(side => side.filter(offset => colourDelta(data, offset, median) <= STUDIO_TOLERANCE).length >= 22).length >= 2
    ? median : null;
}

function sampleGrid(raster: Raster, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(raster.width, raster.height));
  const width = Math.max(1, Math.round(raster.width * scale));
  const height = Math.max(1, Math.round(raster.height * scale));
  const columns = Uint32Array.from({ length: width }, (_, x) => Math.floor((x + 0.5) * raster.width / width) * 4);
  const rows = Uint32Array.from({ length: height }, (_, y) => Math.floor((y + 0.5) * raster.height / height) * raster.width * 4);
  return { width, height, size: width * height, columns, rows };
}

interface Region {
  readonly box: PixelRect;
  readonly pixels: number;
  readonly corePixels: number;
  readonly boundaryEdges: number;
  readonly referenceEdges: number;
}

/** The queue retains the component for follow-up measurements without rescanning its bounding box. */
function collectRegion(labels: Uint8Array, queue: Uint32Array, width: number, height: number, seed: number): Region {
  let pixels = 1, corePixels = 0, boundaryEdges = 0, referenceEdges = 0;
  let left = width, right = 0, top = height, bottom = 0;
  queue[0] = seed;
  labels[seed] = REGION | SEEN;
  const steps = [-1, 1, -width, width];
  for (let head = 0; head < pixels; head++) {
    const index = queue[head]!;
    const x = index % width, y = Math.floor(index / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    let neighbours = 0;
    for (let direction = 0; direction < steps.length; direction++) {
      if ((direction === 0 && x === 0) || (direction === 1 && x === width - 1)
        || (direction === 2 && y === 0) || (direction === 3 && y === height - 1)) continue;
      const next = index + steps[direction]!;
      const label = labels[next]!;
      if (label & REGION) {
        neighbours++;
        if (!(label & SEEN)) {
          labels[next] = REGION | SEEN;
          queue[pixels++] = next;
        }
      } else {
        boundaryEdges++;
        if (label === REFERENCE) referenceEdges++;
      }
    }
    if (neighbours === 4) corePixels++;
  }
  return { box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, pixels, corePixels, boundaryEdges, referenceEdges };
}

function measureTransparentRegion(
  region: Region,
  queue: Uint32Array,
  grid: ReturnType<typeof sampleGrid>,
  before: Uint8Array,
  after: Uint8Array,
  oldBackdrop: Rgb | null,
): BackgroundReviewKind | null {
  if (region.referenceEdges < region.boundaryEdges * 0.8 || region.referenceEdges === 0) return null;
  let opaque = 0, wasClear = 0, oldColour = 0, retainedColour = 0, changed = 0;
  let minR = 255, minG = 255, minB = 255, maxR = 0, maxG = 0, maxB = 0;
  for (let i = 0; i < region.pixels; i++) {
    const index = queue[i]!;
    const offset = grid.rows[Math.floor(index / grid.width)]! + grid.columns[index % grid.width]!;
    if (after[offset + 3]! < OPAQUE_ALPHA) continue;
    opaque++;
    const r = after[offset]!, g = after[offset + 1]!, b = after[offset + 2]!;
    minR = Math.min(minR, r);
    minG = Math.min(minG, g);
    minB = Math.min(minB, b);
    maxR = Math.max(maxR, r);
    maxG = Math.max(maxG, g);
    maxB = Math.max(maxB, b);
    if (before[offset + 3]! <= CLEAR_ALPHA) {
      wasClear++;
    } else {
      if (oldBackdrop && colourDelta(before, offset, oldBackdrop) <= STUDIO_TOLERANCE) {
        oldColour++;
        if (colourDelta(after, offset, oldBackdrop) <= STUDIO_TOLERANCE) retainedColour++;
      }
      if (Math.max(Math.abs(before[offset]! - r), Math.abs(before[offset + 1]! - g),
        Math.abs(before[offset + 2]! - b)) >= 16) changed++;
    }
  }
  if (opaque < region.pixels * 0.85) return null;
  if (wasClear >= opaque * 0.9 || retainedColour >= opaque * 0.9) return 'background-alpha';
  const { width, height } = region.box;
  // Real detached pieces may be opaque. Require a filled rectangle supported partly by old
  // backdrop and partly by lost source detail before calling it a newly painted flat region.
  if (width >= 6 && height >= 6 && opaque >= width * height * 0.85
    && Math.max(maxR - minR, maxG - minG, maxB - minB) <= STUDIO_TOLERANCE
    && oldColour + wasClear >= opaque * 0.25 && changed >= opaque * 0.2) return 'background-flat-fill';
  return null;
}

/**
 * Positive evidence only. A retained backdrop patch needs continuity with actually replaced source
 * backdrop, and an opaque island needs corroboration from the source pixels. Thin/mixed-alpha edges
 * and lookalike foreground alone are ambiguous.
 */
export function measureBackgroundReview(before: Raster, after: Raster, target: BackgroundReviewTarget): readonly BackgroundFinding[] {
  if (before.width !== after.width || before.height !== after.height
    || before.data.length !== before.width * before.height * 4 || after.data.length !== before.data.length
    || before.width < 16 || before.height < 16) return [];
  const oldBackdrop = sourceBackdrop(before);
  if (target !== 'transparent' && (!oldBackdrop || rgbDelta(oldBackdrop, target) < 24)) return [];
  // Narrow gaps in solid fills need a finer grid than detached opaque patches.
  const grid = sampleGrid(after, target === 'transparent' ? 512 : 1024);
  const labels = new Uint8Array(grid.size);
  const { width, height, rows, columns } = grid;
  let references = 0;
  for (let y = 0; y < height; y++) {
    const row = rows[y]!;
    for (let x = 0; x < width; x++) {
      const offset = row + columns[x]!;
      const alpha = after.data[offset + 3]!;
      const index = y * width + x;
      if (target === 'transparent') {
        if (alpha <= CLEAR_ALPHA) {
          labels[index] = REFERENCE;
          references++;
        } else {
          labels[index] = REGION;
        }
      } else if (alpha >= OPAQUE_ALPHA && before.data[offset + 3]! >= OPAQUE_ALPHA
        && colourDelta(before.data, offset, oldBackdrop!) <= STUDIO_TOLERANCE) {
        if (colourDelta(after.data, offset, target) <= STUDIO_TOLERANCE) {
          labels[index] = REFERENCE;
          references++;
        } else if (colourDelta(after.data, offset, oldBackdrop!) <= RETAINED_TOLERANCE) {
          labels[index] = REGION;
        }
      }
    }
  }
  if (references < grid.size * 0.05) return [];
  const minimumArea = Math.max(16, Math.ceil(grid.size * 0.00006));
  const queue = new Uint32Array(grid.size);
  const largest = new Map<BackgroundReviewKind, Region>();
  for (let index = 0; index < labels.length; index++) {
    if (labels[index] !== REGION) continue;
    const region = collectRegion(labels, queue, width, height, index);
    if (region.pixels < minimumArea || region.corePixels < 4) continue;
    const kind = target === 'transparent'
      ? measureTransparentRegion(region, queue, grid, before.data, after.data, oldBackdrop)
      : region.referenceEdges >= Math.max(8, region.boundaryEdges * 0.08) ? 'background-residue' : null;
    if (kind && region.pixels > (largest.get(kind)?.pixels ?? 0)) largest.set(kind, region);
  }
  return [...largest].map(([kind, { box }]) => {
    const left = Math.floor(box.x * after.width / width);
    const top = Math.floor(box.y * after.height / height);
    const right = Math.ceil((box.x + box.width) * after.width / width);
    const bottom = Math.ceil((box.y + box.height) * after.height / height);
    return { kind, box: { x: left, y: top, width: right - left, height: bottom - top } };
  });
}
