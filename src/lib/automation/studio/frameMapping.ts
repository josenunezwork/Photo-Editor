import type { CreativeStudioLayoutFrameV1 } from './contracts';

export interface StudioPixelFrameV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const rounded = (unit: number, total: number): number => Math.round((unit * total) / 10_000);

/** Shared compiler/materializer edge rounding for normalized Studio frames. */
export function mapStudioFrameToPixelsV1(
  frame: CreativeStudioLayoutFrameV1,
  canvasWidth: number,
  canvasHeight: number,
): StudioPixelFrameV1 | null {
  if (!Number.isSafeInteger(canvasWidth) || !Number.isSafeInteger(canvasHeight) || canvasWidth < 1 || canvasHeight < 1) return null;
  const x = Math.min(canvasWidth - 1, Math.max(0, rounded(frame.x, canvasWidth)));
  const y = Math.min(canvasHeight - 1, Math.max(0, rounded(frame.y, canvasHeight)));
  const right = Math.min(canvasWidth, Math.max(x + 1, rounded(frame.x + frame.width, canvasWidth)));
  const bottom = Math.min(canvasHeight, Math.max(y + 1, rounded(frame.y + frame.height, canvasHeight)));
  const width = right - x;
  const height = bottom - y;
  return [x, y, width, height].every(Number.isSafeInteger) && width > 0 && height > 0
    ? Object.freeze({ x, y, width, height })
    : null;
}
