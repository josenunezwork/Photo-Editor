import { clampNumber } from '@/lib/mathUtils';
import type { Document } from '@/model/Document';
import type { SelectionBounds } from '@/model/Selection';
import { dimensionText } from '@/lib/shell/copyFormat';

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

function dimensionLabel(width: number, height: number): string {
  return dimensionText(width, height);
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
  // A photo layer carries its mask along whole; a look's or group's mask is the size of the canvas, so the crop cuts it.
  const cutMasks = document.layers.some((layer) => layer.type !== 'raster' && layer.hasMask)
    ? ', except that the masks of looks and groups are cut to the new canvas' : '';

  return {
    body:
      'The canvas goes from ' +
      dimensionLabel(document.width, document.height) +
      ' to ' +
      dimensionLabel(cropWidth, cropHeight) +
      ', the box around your selection. Layer pixels and masks stay intact' + cutMasks + ', and one Undo brings the canvas back.',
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
