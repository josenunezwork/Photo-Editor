import type { LayerQuad } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { Size } from '@/model/types';
import { documentToLayerPoint, documentToSourcePoint, layerToDocumentPoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';

export interface CloneSampleOffsetResult {
  offset: Point;
  nextAlignedOffset: Point | null;
}

export interface ClonePreviewSourceOptions {
  aligned: boolean;
  alignedOffset: Point | null;
  sampleMerged: boolean;
  targetOffset: Point;
  /** A distorted layer's corners, which then place it instead of its offset, size and rotation. */
  targetQuad?: LayerQuad;
  targetRotation?: number;
  targetSize?: Size;
  /** The layer's pixel size when it is shown resized; clone offsets on a layer are in these pixels. */
  targetSourceSize?: Size;
  /** The offset a clone stroke in progress samples with; it decides the source whatever `aligned` says. */
  activeStrokeOffset?: Point | null;
}

export function cloneSampleOffset(
  sourcePoint: Point,
  brushPoint: Point,
  alignedOffset: Point | null,
  aligned: boolean,
): CloneSampleOffsetResult {
  const fixedOffset = {
    x: sourcePoint.x - brushPoint.x,
    y: sourcePoint.y - brushPoint.y,
  };

  if (!aligned) {
    return {
      offset: fixedOffset,
      nextAlignedOffset: null,
    };
  }

  if (alignedOffset) {
    return {
      offset: alignedOffset,
      nextAlignedOffset: alignedOffset,
    };
  }

  return {
    offset: fixedOffset,
    nextAlignedOffset: fixedOffset,
  };
}

export function clonePreviewSourcePoint(
  sourcePoint: Point,
  brushPoint: Point,
  { aligned, alignedOffset, sampleMerged, targetOffset, targetQuad, targetRotation, targetSize, targetSourceSize, activeStrokeOffset }: ClonePreviewSourceOptions,
): Point {
  const targetGeometry = {
    offset: targetOffset,
    quad: targetQuad,
    rotation: targetRotation ?? 0,
    size: targetSize ?? { w: 0, h: 0 },
  };
  const sized = targetSourceSize ? { ...targetGeometry, sourceSize: targetSourceSize } : null;
  const toBuffer = (point: Point) => sized ? documentToSourcePoint(sized, point) : documentToLayerPoint(targetGeometry, point);
  const toDocument = (point: Point) => sized ? sourceToDocumentPoint(sized, point) : layerToDocumentPoint(targetGeometry, point);
  const sourceBufferPoint = sampleMerged
    ? sourcePoint
    : toBuffer(sourcePoint);
  const brushBufferPoint = sampleMerged
    ? brushPoint
    : toBuffer(brushPoint);
  const offset = activeStrokeOffset ?? cloneSampleOffset(sourceBufferPoint, brushBufferPoint, alignedOffset, aligned).offset;
  const previewBufferPoint = {
    x: brushBufferPoint.x + offset.x,
    y: brushBufferPoint.y + offset.y,
  };

  return sampleMerged
    ? previewBufferPoint
    : toDocument(previewBufferPoint);
}
