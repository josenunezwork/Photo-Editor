import { sourceSelectionToDocumentOwned, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { applyFeatherRadius, type Selection } from '@/model/Selection';
import { createReducedPreviewSelection } from '@/model/selectionBlockSummary';

import { computeWandSelection, type PixelBuffer, type WandSelectOptions } from './fuzzy';
import type { WandSelectLayerToDocumentSpec } from './wandSelectWorkerProtocol';

interface ReducedSourceCopy {
  readonly width: number;
  readonly height: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly data: Uint8Array;
}

// Hover reuses one reduced copy per readback buffer: readbacks are fresh, never rewritten, so identity means same pixels.
const reducedSourceCopies = new WeakMap<PixelBuffer['data'], ReducedSourceCopy>();

function reducedSourceCopy(sourcePixels: PixelBuffer, gridWidth: number, gridHeight: number): Uint8Array {
  const { width: srcWidth, height: srcHeight, data: srcData } = sourcePixels;
  const cached = reducedSourceCopies.get(srcData);
  if (
    cached
    && cached.width === srcWidth
    && cached.height === srcHeight
    && cached.gridWidth === gridWidth
    && cached.gridHeight === gridHeight
  ) {
    return cached.data;
  }

  const subsampled = new Uint8Array(gridWidth * gridHeight * 4);
  const invScaleX = srcWidth / gridWidth;
  const invScaleY = srcHeight / gridHeight;
  for (let gy = 0; gy < gridHeight; gy += 1) {
    const sy = Math.min(srcHeight - 1, Math.floor((gy + 0.5) * invScaleY));
    const srcRow = sy * srcWidth;
    const dstRow = gy * gridWidth;

    for (let gx = 0; gx < gridWidth; gx += 1) {
      const sx = Math.min(srcWidth - 1, Math.floor((gx + 0.5) * invScaleX));
      const sOff = (srcRow + sx) * 4;
      const dOff = (dstRow + gx) * 4;
      subsampled[dOff] = srcData[sOff]!;
      subsampled[dOff + 1] = srcData[sOff + 1]!;
      subsampled[dOff + 2] = srcData[sOff + 2]!;
      subsampled[dOff + 3] = srcData[sOff + 3]!;
    }
  }
  reducedSourceCopies.set(srcData, { width: srcWidth, height: srcHeight, gridWidth, gridHeight, data: subsampled });
  return subsampled;
}

function scaleLayerGeometryForPreview(
  layer: RasterLayerGeometry,
  docScaleX: number,
  docScaleY: number,
  reducedSourceWidth: number,
  reducedSourceHeight: number,
): RasterLayerGeometry {
  return {
    offset: {
      x: layer.offset.x * docScaleX,
      y: layer.offset.y * docScaleY,
    },
    rotation: layer.rotation,
    size: {
      w: Math.max(1, layer.size.w * docScaleX),
      h: Math.max(1, layer.size.h * docScaleY),
    },
    sourceSize: {
      w: reducedSourceWidth,
      h: reducedSourceHeight,
    },
    quad: layer.quad
      ? {
          corners: [
            { x: layer.quad.corners[0].x * docScaleX, y: layer.quad.corners[0].y * docScaleY },
            { x: layer.quad.corners[1].x * docScaleX, y: layer.quad.corners[1].y * docScaleY },
            { x: layer.quad.corners[2].x * docScaleX, y: layer.quad.corners[2].y * docScaleY },
            { x: layer.quad.corners[3].x * docScaleX, y: layer.quad.corners[3].y * docScaleY },
          ],
        }
      : null,
  };
}

/**
 * Computes a fast (~1–3 ms) downsampled preview selection for interactive hover
 * and immediate click feedback on multi-megapixel images while the worker
 * computes the exact full-resolution mask.
 *
 * The returned `Selection` carries a `ReducedSelectionPreviewGrid` rather than
 * a full-document `Float32Array`, avoiding 100–200 MB allocations per frame; it
 * is strictly presentation-only and is never committed to `document.selection`.
 */
export function computeReducedWandPreview(
  sourcePixels: PixelBuffer,
  sampleX: number,
  sampleY: number,
  options: WandSelectOptions,
  layerToDocument: WandSelectLayerToDocumentSpec | null,
  featherRadius: number,
  maxEdge = 768,
  /** A document-sized selection the previewed edit cannot reach past. */
  clip: Selection | null = null,
): Selection | null {
  const srcWidth = sourcePixels.width;
  const srcHeight = sourcePixels.height;
  if (
    srcWidth <= 0
    || srcHeight <= 0
    || sampleX < 0
    || sampleY < 0
    || sampleX >= srcWidth
    || sampleY >= srcHeight
  ) {
    return null;
  }

  const scale = Math.min(1, maxEdge / Math.max(srcWidth, srcHeight));
  const gridWidth = Math.max(1, Math.round(srcWidth * scale));
  const gridHeight = Math.max(1, Math.round(srcHeight * scale));
  const srcData = sourcePixels.data;

  let reducedSelection: Selection;
  if (gridWidth === srcWidth && gridHeight === srcHeight) {
    reducedSelection = computeWandSelection(sourcePixels, sampleX, sampleY, options);
  } else {
    const subsampled = reducedSourceCopy(sourcePixels, gridWidth, gridHeight);
    const rx = Math.min(gridWidth - 1, Math.max(0, Math.floor((sampleX + 0.5) * (gridWidth / srcWidth))));
    const ry = Math.min(gridHeight - 1, Math.max(0, Math.floor((sampleY + 0.5) * (gridHeight / srcHeight))));
    // Preserve the exact clicked pixel as the reduced seed so subsampling never
    // shifts the reference colour onto an adjacent highlight or edge pixel; the
    // shared copy gets its own pixel back afterwards for the next hover.
    const exactSrcOff = (sampleY * srcWidth + sampleX) * 4;
    const seedDstOff = (ry * gridWidth + rx) * 4;
    const saved0 = subsampled[seedDstOff]!;
    const saved1 = subsampled[seedDstOff + 1]!;
    const saved2 = subsampled[seedDstOff + 2]!;
    const saved3 = subsampled[seedDstOff + 3]!;
    subsampled[seedDstOff] = srcData[exactSrcOff]!;
    subsampled[seedDstOff + 1] = srcData[exactSrcOff + 1]!;
    subsampled[seedDstOff + 2] = srcData[exactSrcOff + 2]!;
    subsampled[seedDstOff + 3] = srcData[exactSrcOff + 3]!;
    try {
      reducedSelection = computeWandSelection({ width: gridWidth, height: gridHeight, data: subsampled }, rx, ry, options);
    } finally {
      subsampled[seedDstOff] = saved0;
      subsampled[seedDstOff + 1] = saved1;
      subsampled[seedDstOff + 2] = saved2;
      subsampled[seedDstOff + 3] = saved3;
    }
  }

  const documentWidth = layerToDocument ? layerToDocument.documentWidth : srcWidth;
  const documentHeight = layerToDocument ? layerToDocument.documentHeight : srcHeight;

  if (layerToDocument) {
    const { layer } = layerToDocument;
    const isFullDocumentIdentity = layer.rotation === 0
      && !layer.quad
      && layer.offset.x === 0
      && layer.offset.y === 0
      && layer.size.w === documentWidth
      && layer.size.h === documentHeight;

    if (!isFullDocumentIdentity) {
      const docScale = Math.min(1, maxEdge / Math.max(documentWidth, documentHeight));
      const docGridWidth = Math.max(1, Math.round(documentWidth * docScale));
      const docGridHeight = Math.max(1, Math.round(documentHeight * docScale));
      const scaledLayer = scaleLayerGeometryForPreview(
        layer,
        docGridWidth / documentWidth,
        docGridHeight / documentHeight,
        gridWidth,
        gridHeight,
      );
      reducedSelection = sourceSelectionToDocumentOwned(
        reducedSelection,
        scaledLayer,
        {
          width: docGridWidth,
          height: docGridHeight,
        },
      );
    }
  }

  if (featherRadius > 0 && reducedSelection.bounds) {
    const previewFeather = featherRadius * (reducedSelection.width / Math.max(1, documentWidth));
    if (previewFeather >= 0.5) {
      reducedSelection = applyFeatherRadius(reducedSelection, previewFeather, true);
    }
  }

  if (clip) reducedSelection = clipReducedSelection(reducedSelection, clip);

  return createReducedPreviewSelection(
    documentWidth,
    documentHeight,
    {
      gridWidth: reducedSelection.width,
      gridHeight: reducedSelection.height,
      data: reducedSelection.data,
      bounds: reducedSelection.bounds,
    },
    featherRadius,
  );
}

function clipReducedSelection(selection: Selection, clip: Selection): Selection {
  const { height, width } = selection;
  const data = new Float32Array(width * height);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const clipRow = Math.min(clip.height - 1, Math.floor((y + 0.5) * clip.height / height)) * clip.width;
    for (let x = 0; x < width; x += 1) {
      const kept = clip.data[clipRow + Math.min(clip.width - 1, Math.floor((x + 0.5) * clip.width / width))]!;
      const value = selection.data[y * width + x]! * kept;
      if (value === 0) continue;
      data[y * width + x] = value;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return { ...selection, data, bounds: right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 } };
}
