/**
 * The one permille-to-pixel mapping for Design Spec V2 geometry.
 *
 * The arithmetic is V1's, deliberately: `mapStudioFrameToPixelsV1` rounds each
 * edge independently and then floors the extent at one pixel, and two mappings
 * that disagree by a pixel would make a V1 and a V2 rendering of the same
 * composition subtly different for no stated reason.
 *
 * It is a separate function rather than a call into V1 because V1's takes a
 * `CreativeStudioLayoutFrameV1` — a nine-field authored frame carrying a role, a
 * palette token and an emphasis — and a V2 frame has none of those. Widening
 * V1's parameter type would put a V2 concern inside the V1 grammar's file for
 * the sake of four numbers. `frameMappingV2.test.ts` asserts the two agree on a
 * table of frames and canvases, so the duplication is pinned rather than
 * trusted.
 */
import type { DesignFrameV2 } from '@/lib/automation/studio/grammar/designSpecV2';

export interface DesignPixelFrameV2 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const rounded = (unit: number, total: number): number => Math.round((unit * total) / 10_000);

/**
 * Map an authored permille frame onto a canvas.
 *
 * Returns `null` for a canvas the mapping cannot serve. The edge clamp is a
 * floor of the destination grid — the parser has already refused geometry that
 * leaves the canvas — so it never acts as a repair of authored coordinates.
 */
export function mapDesignFrameToPixelsV2(
  frame: DesignFrameV2,
  canvasWidth: number,
  canvasHeight: number,
): DesignPixelFrameV2 | null {
  if (!Number.isSafeInteger(canvasWidth) || !Number.isSafeInteger(canvasHeight)
    || canvasWidth < 1 || canvasHeight < 1) return null;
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

/**
 * Permille of the canvas MIN EDGE, in pixels.
 *
 * The reference is the min edge and not the height, so a wide banner and a tall
 * poster compiled from one specification both get sane type — DT0 states this as
 * `DESIGN_TYPE_SIZE_REFERENCE_V2` rather than leaving it to be inferred, and
 * this is the only place it is applied. Also used for stroke width, so a stroke
 * keeps its weight when a direction is re-rendered at another size.
 */
export function mapDesignMinEdgePermilleToPixelsV2(
  permille: number,
  canvasWidth: number,
  canvasHeight: number,
): number {
  return Math.round((permille * Math.min(canvasWidth, canvasHeight)) / 10_000);
}
