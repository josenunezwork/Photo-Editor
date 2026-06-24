import type { Point } from '@/model/types';

export interface CloneSampleOffsetResult {
  offset: Point;
  nextAlignedOffset: Point | null;
}

export interface ClonePreviewSourceOptions {
  aligned: boolean;
  alignedOffset: Point | null;
  sampleMerged: boolean;
  targetOffset: Point;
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
  { aligned, alignedOffset, sampleMerged, targetOffset }: ClonePreviewSourceOptions,
): Point {
  const sourceBufferPoint = sampleMerged
    ? sourcePoint
    : { x: sourcePoint.x - targetOffset.x, y: sourcePoint.y - targetOffset.y };
  const brushBufferPoint = sampleMerged
    ? brushPoint
    : { x: brushPoint.x - targetOffset.x, y: brushPoint.y - targetOffset.y };
  const offset = cloneSampleOffset(sourceBufferPoint, brushBufferPoint, alignedOffset, aligned).offset;
  const previewBufferPoint = {
    x: brushBufferPoint.x + offset.x,
    y: brushBufferPoint.y + offset.y,
  };

  return sampleMerged
    ? previewBufferPoint
    : { x: previewBufferPoint.x + targetOffset.x, y: previewBufferPoint.y + targetOffset.y };
}
