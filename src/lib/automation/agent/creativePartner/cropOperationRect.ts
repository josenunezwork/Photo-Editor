import type { CreativeAssignmentOperationValueV1, CreativeAssignmentSourceV1 } from './assignmentTypes';

// Apart from geometryAndNoise so the set-pixels worker can read a crop and find the product without that file's word readers, which pull in Ask.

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

/** `crop` as a photo of this size: the frame stays, its pixels are drawn again. */
export function sizedCropV1(crop: CropOperationValueV1, size: Readonly<{ width: number; height: number }>): CropOperationValueV1 {
  return { ...crop, outputSquarePixels: size.width, outputHeightPixels: size.height };
}

/** The output size of the crop before, for a new frame: a width stays, and the height follows the new shape. */
export function cropOutputForV1(
  frame: Readonly<{ w: number; h: number }>,
  before: Pick<CropOperationValueV1, 'outputSquarePixels' | 'outputHeightPixels'> | null | undefined,
): Pick<CropOperationValueV1, 'outputSquarePixels' | 'outputHeightPixels'> {
  const width = before?.outputSquarePixels ?? 0, height = before?.outputHeightPixels ?? 0;
  if (width === 0) return {};
  if (height === 0) return { outputSquarePixels: width };
  // One pixel of rounding is the height that was asked for.
  const follows = Math.max(1, Math.round(width * frame.h / frame.w));
  return { outputSquarePixels: width, outputHeightPixels: Math.abs(width * frame.h - height * frame.w) <= Math.max(frame.w, frame.h) ? height : follows };
}

export interface CreativeAssignmentSubjectBoundsV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An opaque sample supplies no alpha evidence for a crop warning. */
export function subjectBoundsFromRgbaAlphaV1(
  sample: Readonly<{ width: number; height: number; data: Uint8Array }>,
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
): CreativeAssignmentSubjectBoundsV1 | null {
  const { width, height, data } = sample;
  if (data.length !== width * height * 4) return null;
  const alpha = new Uint8Array(width * height);
  let transparent = 0;
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = data[i * 4 + 3]!;
    if (alpha[i] === 0) transparent++;
  }
  if (transparent < Math.max(1, Math.floor(alpha.length * 0.01))) return null;
  // A closely trimmed product can cover nearly all the canvas and still have genuine source alpha.
  return subjectBoundsFromAlphaMaskV1(alpha, width, height, source.width, source.height, 0.01);
}

/**
 * Extracts a document-space subject bounding box from an alpha8 foreground mask without triggering
 * new segmentation work. Degenerate empty or full-frame masks return null so crop placement falls
 * back to centred framing.
 */
export function subjectBoundsFromAlphaMaskV1(
  alpha8: Uint8Array | null | undefined,
  maskWidth: number,
  maskHeight: number,
  targetWidth: number,
  targetHeight: number,
  minimumBackground = 0.04,
): CreativeAssignmentSubjectBoundsV1 | null {
  if (
    !alpha8
    || !Number.isSafeInteger(maskWidth) || !Number.isSafeInteger(maskHeight)
    || maskWidth < 1 || maskHeight < 1 || alpha8.length !== maskWidth * maskHeight
    || !Number.isSafeInteger(targetWidth) || !Number.isSafeInteger(targetHeight)
    || targetWidth < 1 || targetHeight < 1
  ) {
    return null;
  }
  const total = maskWidth * maskHeight;
  let minX = maskWidth;
  let minY = maskHeight;
  let maxX = -1;
  let maxY = -1;
  let count = 0;
  for (let y = 0; y < maskHeight; y += 1) {
    const row = y * maskWidth;
    for (let x = 0; x < maskWidth; x += 1) {
      if ((alpha8[row + x] ?? 0) >= 96) {
        count += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count < Math.max(4, Math.floor(total * 0.002)) || count > Math.floor(total * (1 - minimumBackground)) || maxX < minX || maxY < minY) {
    return null;
  }
  const scaleX = targetWidth / maskWidth;
  const scaleY = targetHeight / maskHeight;
  const x = Math.max(0, Math.min(targetWidth - 1, Math.floor(minX * scaleX)));
  const y = Math.max(0, Math.min(targetHeight - 1, Math.floor(minY * scaleY)));
  const right = Math.max(x + 1, Math.min(targetWidth, Math.ceil((maxX + 1) * scaleX)));
  const bottom = Math.max(y + 1, Math.min(targetHeight, Math.ceil((maxY + 1) * scaleY)));
  return Object.freeze({ x, y, width: right - x, height: bottom - y });
}
