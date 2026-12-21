import { borderSelection, featherSelectionFast, growSelection, shrinkSelection, createSelectionFromNormalizedMask, type Selection, type SelectionBounds } from '@/model/Selection';
import type { SelectionAdjustKind } from './selectionAdjust';

export type RefinementKind = SelectionAdjustKind | 'smooth' | 'edge';
export type RefinementViewMode = 'ants' | 'overlay' | 'black' | 'white' | 'mask';

/** Uses the native command math; the returned coverage is also the publication payload. */
export function refinementMask(source: Selection, kind: Exclude<RefinementKind, 'edge'>, radius: number): Selection {
  if (kind === 'feather') return featherSelectionFast(source, radius, true);
  if (kind === 'grow') return growSelection(source, radius);
  if (kind === 'shrink') return shrinkSelection(source, radius, true);
  if (kind === 'border') return borderSelection(source, radius, true);
  // Closing fills small gaps and opening removes small protrusions without blurring coverage.
  // The closing's shrink and the opening's shrink run as one: two edge-locked box minimums of r equal one of 2r.
  const r = Math.max(0, Math.round(radius));
  return growSelection(shrinkSelection(growSelection(source, r), r * 2, true), r);
}

/** The colour grid Refine Edge hands the GPU edge refiner (`useSelectionRefinementWorkflow` refineEdge, inline there): four cells per radius, never finer than 2 px. */
export function edgeRefinementGrid(width: number, height: number, radius: number): { width: number; height: number } {
  const spacing = Math.max(2, radius / 4);
  return { width: Math.max(1, Math.ceil(width / spacing)), height: Math.max(1, Math.ceil(height / spacing)) };
}

export function edgeRefinementSeed(source: Selection): Uint8Array {
  // Plain loops here and below: the mapping form of `TypedArray.from` runs the iterator protocol per pixel.
  const seed = new Uint8Array(source.data.length);
  for (let index = 0; index < seed.length; index += 1) seed[index] = Math.round(source.data[index]! * 255);
  return seed;
}

export function edgeRefinementMask(source: Selection, alpha: Uint8Array, area?: SelectionBounds | null): Selection {
  if (area) return limitEdgeRefinement(source, index => alpha[index]! / 255, area);
  const data = new Float32Array(alpha.length);
  for (let index = 0; index < data.length; index += 1) data[index] = alpha[index]! / 255;
  return createSelectionFromNormalizedMask(source.width, source.height, data);
}

export function limitEdgeRefinement(source: Selection, refinedCoverage: (index: number) => number, area: SelectionBounds): Selection {
  const data = source.data.slice();
  const left = Math.max(0, Math.floor(area.x)), right = Math.min(source.width, Math.ceil(area.x + area.w));
  const top = Math.max(0, Math.floor(area.y)), bottom = Math.min(source.height, Math.ceil(area.y + area.h));
  const fade = Math.max(1, Math.min(8, (right - left) / 3, (bottom - top) / 3));
  // Sides on the canvas border have no unrefined neighbour to blend into; fade only interior sides.
  const fadeLeft = left > 0, fadeRight = right < source.width;
  const fadeTop = top > 0, fadeBottom = bottom < source.height;
  for (let y = top; y < bottom; y++) {
    const yDistance = Math.min(fadeTop ? y - top : Infinity, fadeBottom ? bottom - y - 1 : Infinity);
    const rowOffset = y * source.width;
    for (let x = left; x < right; x++) {
      const distance = Math.min(yDistance, fadeLeft ? x - left : Infinity, fadeRight ? right - x - 1 : Infinity);
      const weight = Math.min(1, (distance + 0.5) / fade);
      const index = rowOffset + x;
      data[index] += (refinedCoverage(index) - data[index]) * weight;
    }
  }
  return createSelectionFromNormalizedMask(source.width, source.height, data, source.feather);
}

/** Samples a bounded display grid; full-size coverage is prepared separately before Apply is enabled. */
export function screenRefinementSource(source: Selection, maxSide: number): Selection {
  const scale = Math.min(1, Math.max(1, maxSide) / Math.max(source.width, source.height));
  if (scale === 1) return source;
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const data = new Float32Array(width * height);
  const srcWidth = source.width;
  const srcHeight = source.height;
  const srcData = source.data;
  const xLookup = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    xLookup[x] = Math.min(srcWidth - 1, Math.floor((x + 0.5) * srcWidth / width));
  }
  for (let y = 0; y < height; y++) {
    const sy = Math.min(srcHeight - 1, Math.floor((y + 0.5) * srcHeight / height));
    const srcRow = sy * srcWidth;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      data[dstRow + x] = srcData[srcRow + xLookup[x]!]!;
    }
  }
  return createSelectionFromNormalizedMask(width, height, data, source.feather * scale);
}
