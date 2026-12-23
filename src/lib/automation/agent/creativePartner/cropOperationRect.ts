import type { CreativeAssignmentOperationValueV1, CreativeAssignmentSourceV1 } from './assignmentTypes';

// Apart from geometryAndNoise so the set-pixels worker can read a crop without that file's word readers, which pull in Ask.

export type CropOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'crop' }>;

export interface CropRectV1 {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly aspectWidth: number;
  readonly aspectHeight: number;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function reduceAspectRatioV1(width: number, height: number): Readonly<{ aspectWidth: number; aspectHeight: number }> {
  if (width <= 0 || height <= 0) return { aspectWidth: 0, aspectHeight: 0 };
  const divisor = gcd(width, height);
  let aw = Math.round(width / divisor);
  let ah = Math.round(height / divisor);
  if (aw > 65535 || ah > 65535) {
    const scale = 65535 / Math.max(aw, ah);
    aw = Math.max(1, Math.round(aw * scale));
    ah = Math.max(1, Math.round(ah * scale));
  }
  return { aspectWidth: aw, aspectHeight: ah };
}

export function cropRectFromOperationV1(
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  operation: CropOperationValueV1 | null | undefined,
): CropRectV1 {
  if (!operation) {
    return { x: 0, y: 0, w: source.width, h: source.height, aspectWidth: 0, aspectHeight: 0 };
  }
  const x = Math.max(0, Math.min(source.width - 1, operation.leftPixels));
  const y = Math.max(0, Math.min(source.height - 1, operation.topPixels));
  const w = Math.max(1, source.width - x - Math.max(0, operation.rightPixels));
  const h = Math.max(1, source.height - y - Math.max(0, operation.bottomPixels));
  const uncropped = x === 0 && y === 0 && w === source.width && h === source.height;
  return {
    x,
    y,
    w,
    h,
    aspectWidth: uncropped ? 0 : operation.aspectWidth,
    aspectHeight: uncropped ? 0 : operation.aspectHeight,
  };
}

export function cropOperationFromRectV1(
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  rect: Readonly<{ x: number; y: number; w: number; h: number }>,
  aspectWidth: number,
  aspectHeight: number,
): CropOperationValueV1 {
  const w = Math.max(1, Math.min(source.width, Math.round(rect.w)));
  const h = Math.max(1, Math.min(source.height, Math.round(rect.h)));
  const x = Math.max(0, Math.min(source.width - w, Math.round(rect.x)));
  const y = Math.max(0, Math.min(source.height - h, Math.round(rect.y)));
  const leftPixels = x;
  const topPixels = y;
  const rightPixels = source.width - x - w;
  const bottomPixels = source.height - y - h;
  const uncropped = leftPixels === 0 && topPixels === 0 && rightPixels === 0 && bottomPixels === 0;
  const reduced = uncropped ? { aspectWidth: 0, aspectHeight: 0 }
    : aspectWidth > 0 && aspectHeight > 0 ? reduceAspectRatioV1(aspectWidth, aspectHeight)
      : reduceAspectRatioV1(w, h);
  return Object.freeze({
    kind: 'crop',
    leftPixels,
    topPixels,
    rightPixels,
    bottomPixels,
    aspectWidth: reduced.aspectWidth,
    aspectHeight: reduced.aspectHeight,
  });
}
