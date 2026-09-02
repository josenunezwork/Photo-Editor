import type { Point } from '@/model/types';
import type { Size } from '@/model/types';
import { documentToLayerPoint, layerToDocumentPoint } from '@/lib/layer/layerTransform';

export interface CloneSampleOffsetResult {
  offset: Point;
  nextAlignedOffset: Point | null;
}

export interface ClonePreviewSourceOptions {
  aligned: boolean;
  alignedOffset: Point | null;
  sampleMerged: boolean;
  targetOffset: Point;
  targetRotation?: number;
  targetSize?: Size;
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
  { aligned, alignedOffset, sampleMerged, targetOffset, targetRotation, targetSize }: ClonePreviewSourceOptions,
): Point {
  const targetGeometry = {
    offset: targetOffset,
    rotation: targetRotation ?? 0,
    size: targetSize ?? { w: 0, h: 0 },
  };
  const sourceBufferPoint = sampleMerged
    ? sourcePoint
    : documentToLayerPoint(targetGeometry, sourcePoint);
  const brushBufferPoint = sampleMerged
    ? brushPoint
    : documentToLayerPoint(targetGeometry, brushPoint);
  const offset = cloneSampleOffset(sourceBufferPoint, brushBufferPoint, alignedOffset, aligned).offset;
  const previewBufferPoint = {
    x: brushBufferPoint.x + offset.x,
    y: brushBufferPoint.y + offset.y,
  };

  return sampleMerged
    ? previewBufferPoint
    : layerToDocumentPoint(targetGeometry, previewBufferPoint);
}
