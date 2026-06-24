import type { Document } from '@/model/Document';
import type { SelectionBounds } from '@/model/Selection';

export interface CropToSelectionSummary {
  body: string;
  confirmLabel: string;
  cropHeight: number;
  cropWidth: number;
  maskCount: number;
  originalHeight: number;
  originalWidth: number;
  rasterLayerCount: number;
  selectionBounds: SelectionBounds;
  title: string;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function countLabel(count: number, singular: string, plural = singular + 's'): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
}

function dimensionLabel(width: number, height: number): string {
  return width.toString() + ' x ' + height.toString() + ' px';
}

function clampSelectionBounds(bounds: SelectionBounds, document: Document): SelectionBounds {
  const x0 = clampNumber(bounds.x, 0, document.width);
  const y0 = clampNumber(bounds.y, 0, document.height);
  const x1 = clampNumber(bounds.x + bounds.w, 0, document.width);
  const y1 = clampNumber(bounds.y + bounds.h, 0, document.height);

  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

export function cropToSelectionSummary(document: Document | null): CropToSelectionSummary | null {
  const bounds = document?.selection?.bounds ?? null;

  if (!document || !bounds) {
    return null;
  }

  const crop = clampSelectionBounds(bounds, document);

  if (crop.w < 1 || crop.h < 1) {
    return null;
  }

  const cropWidth = Math.max(1, Math.round(crop.w));
  const cropHeight = Math.max(1, Math.round(crop.h));
  const rasterLayers = document.layers.filter((layer) => layer.type === 'raster');
  const maskCount = rasterLayers.filter((layer) => layer.hasMask).length;
  const maskSentence = maskCount > 0 ? ' and ' + countLabel(maskCount, 'raster mask') : '';

  return {
    body:
      'Crop the document from ' +
      dimensionLabel(document.width, document.height) +
      ' to the active selection at x ' +
      Math.round(crop.x).toString() +
      ', y ' +
      Math.round(crop.y).toString() +
      ' (' +
      dimensionLabel(cropWidth, cropHeight) +
      ')? This crops ' +
      countLabel(rasterLayers.length, 'raster layer') +
      maskSentence +
      ', resets layer offsets to the new canvas origin, and clears the active selection. This can be undone from History.',
    confirmLabel: 'Crop to Selection',
    cropHeight,
    cropWidth,
    maskCount,
    originalHeight: document.height,
    originalWidth: document.width,
    rasterLayerCount: rasterLayers.length,
    selectionBounds: crop,
    title: 'Crop to Selection',
  };
}
