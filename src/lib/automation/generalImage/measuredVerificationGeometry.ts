/**
 * The pure grid and program facts the review contract reads at load. They live apart from `measuredVerification.ts`
 * so the method contracts (which parse with the review contract) never statically pull the pixel measurements, and
 * through them the method-local subject engine. `measuredVerification.ts` re-exports every name here.
 */
import type { LayerProgram, NormRect, PixelRect } from './layerProgramTypes';

/** Canonical `0..10000` normalized grid extent shared by SceneModel, mark removal, and Doubt boxes. */
export const NORM_RECT_GRID = 10_000;

/** Canonical synthetic layer id for `LayerProgram.reframe` checks and doubts. */
export const REFRAME_LAYER_ID = '__reframe__';

/** Converts a `0..10000` `NormRect` to a clamped integer `PixelRect` within `(width, height)`. */
export function normRectToPixelRect(rect: NormRect, width: number, height: number): PixelRect {
  if (width < 1 || height < 1) return Object.freeze({ x: 0, y: 0, width: 0, height: 0 });
  const x0 = Math.max(0, Math.min(width - 1, Math.floor((rect.left / NORM_RECT_GRID) * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor((rect.top / NORM_RECT_GRID) * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((rect.right / NORM_RECT_GRID) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((rect.bottom / NORM_RECT_GRID) * height)));
  return Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

/**
 * True when a program consists solely of deterministic non-destructive adjustments (and no patches or upscaling),
 * allowing single-turn visual model review to be skipped once deterministic checks pass.
 */
export function isDeterministicOnlyProgram(program: LayerProgram): boolean {
  const allLayers = [...program.pre, ...program.post];
  if (allLayers.some(layer => layer.kind !== 'adjust')) return false;
  if (program.reframe && program.reframe.kind === 'upscale') return false;
  return allLayers.length > 0 || program.reframe !== null;
}
