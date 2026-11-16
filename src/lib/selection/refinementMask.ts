import { borderSelection, featherSelection, growSelection, shrinkSelection, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import type { SelectionAdjustKind } from './selectionAdjust';

export type RefinementKind = SelectionAdjustKind | 'smooth' | 'edge';
export type RefinementViewMode = 'ants' | 'overlay' | 'black' | 'white' | 'mask';

/** Uses the native command math; the returned coverage is also the publication payload. */
export function refinementMask(source: Selection, kind: Exclude<RefinementKind, 'edge'>, radius: number): Selection {
  if (kind === 'feather') return featherSelection(source, radius, true);
  if (kind === 'grow') return growSelection(source, radius);
  if (kind === 'shrink') return shrinkSelection(source, radius, true);
  if (kind === 'border') return borderSelection(source, radius, true);
  // Closing fills small gaps and opening removes small protrusions without blurring coverage.
  return growSelection(shrinkSelection(shrinkSelection(growSelection(source, radius), radius, true), radius, true), radius);
}

export function edgeRefinementSeed(source: Selection): Uint8Array {
  return Uint8Array.from(source.data, (value) => Math.round(value * 255));
}

export function edgeRefinementMask(source: Selection, alpha: Uint8Array): Selection {
  return createSelectionFromNormalizedMask(source.width, source.height, Float32Array.from(alpha, (value) => value / 255));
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
