import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';
import {
  clamp01,
  createSelectionFromMask,
  createSelectionFromNormalizedMask,
  selectionBoundsInWindow,
  type Selection,
  type SelectionBounds,
} from '@/model/Selection';

import {
  isTiledStrokeCoverageReader,
  type BrushSample,
  type BrushStroke,
  type PaintToolKind,
  type StrokeDirtyRect,
} from './brush';
import type { StrokeSmoother } from './strokeSmoothing';

/**
 * One in-flight quick-mask paint gesture.
 *
 * The stroke runs in plain document space (identity geometry, no layer, no
 * selection clipping — the mask being edited must not clip itself) and its
 * Float32 coverage buffer composes against the committed selection on
 * pointer-up. The session is shared by ref with the CanvasView overlay loop,
 * which re-tints the screen region under the stroke whenever `revision` moves.
 */
export interface QuickMaskStrokeSession {
  pointerId: number;
  /** The committed selection when the gesture began — the compose base. Never mutated. */
  baseSelection: Selection | null;
  stroke: BrushStroke;
  smoother: StrokeSmoother;
  lastRaw: BrushSample;
  /** Shift held during the drag: the straight line the stroke is kept on. */
  axisLock?: { readonly origin: { x: number; y: number }; axis: 'x' | 'y' | null } | null;
  /** `lumaSrgb` of the foreground color at gesture start: white selects, black deselects. */
  gray: number;
  kind: PaintToolKind;
  /** Brush opacity in percent (0..100) at gesture start. */
  opacity: number;
  /** Monotonic dab-batch counter; the overlay refreshes its tint when this moves. */
  revision: number;
}

/**
 * The per-pixel quick-mask compose rule, shared verbatim by the commit path and
 * the live tint refresher so the preview can never disagree with the commit.
 *
 * Matches the app's own layer-mask paint semantics: brush/pencil pull the mask
 * value toward the foreground's sRGB luma (white paints selection in, black
 * paints it out, mid-grays paint partial coverage); the eraser scales coverage
 * toward 0 independently of the foreground. `opacityFraction` is the brush
 * opacity as a 0..1 fraction; inputs are 0..1, and the result stays 0..1.
 */
export function composeQuickMaskValue(
  base: number,
  coverage: number,
  gray: number,
  kind: PaintToolKind,
  opacityFraction: number,
): number {
  const effective = clamp01(coverage * opacityFraction);

  if (kind === 'eraser') {
    return base * (1 - effective);
  }

  return base + (gray - base) * effective;
}

/**
 * Compose one completed quick-mask stroke into a fresh Selection.
 *
 * - `base === null` is treated as an all-zero mask (nothing selected).
 * - When `dirtyRect` is given, only pixels inside it are composed; every other
 *   pixel is copied from `base` bit-exact (float end to end, no quantization).
 * - Returns `null` when the composed mask has no nonzero coverage, matching
 *   Select ▸ None semantics — a bounds-less husk would silently make every
 *   selection-respecting tool inert.
 * - Never mutates `base.data`; commits through `createSelectionFromMask`, which
 *   clamps and recomputes bounds.
 *
 * `opacity` is the brush opacity in percent (0..100), exactly as the tool
 * options store it.
 */
export function composeQuickMaskSelection(
  base: Selection | null,
  docWidth: number,
  docHeight: number,
  coverage: Float32Array | StrokeCoverageReader,
  gray: number,
  kind: PaintToolKind,
  opacity: number,
  dirtyRect: StrokeDirtyRect | null,
): Selection | null {
  const coverageSize = coverage instanceof Float32Array ? coverage.length : coverage.width * coverage.height;
  if (coverageSize !== docWidth * docHeight) {
    throw new Error('Quick mask coverage size does not match the document dimensions.');
  }

  const rect = dirtyRect ?? { x: 0, y: 0, w: docWidth, h: docHeight };
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(docWidth, rect.x + rect.w);
  const y1 = Math.min(docHeight, rect.y + rect.h);
  const shrinking = kind === 'eraser' || gray <= 0;

  // Shrinking an empty selection can never create coverage; skip allocating a full-frame mask.
  if (shrinking && (base === null || base.bounds === null)) {
    return null;
  }

  const result = new Float32Array(docWidth * docHeight);

  if (base) {
    result.set(base.data.subarray(0, result.length));
  }

  const opacityFraction = clamp01(opacity / 100);

  // Sparse tiled fast path for all modes (growing white/mid-gray and shrinking black/eraser):
  // texels with zero coverage compose to `base`, so only allocated tiles are visited, `result`
  // stays normalized in [0, 1], and bounds are tracked directly or rescanned strictly inside
  // the relevant window via `selectionBoundsInWindow` (avoiding a second full-frame allocation
  // and full-plane scan at 24 MP).
  if (isTiledStrokeCoverageReader(coverage)) {
    if (!shrinking && gray <= 1 && (base === null || base.bounds !== null)) {
      let minX = base?.bounds ? base.bounds.x : docWidth;
      let minY = base?.bounds ? base.bounds.y : docHeight;
      let maxX = base?.bounds ? base.bounds.x + base.bounds.w - 1 : -1;
      let maxY = base?.bounds ? base.bounds.y + base.bounds.h - 1 : -1;

      coverage.forEachAllocatedTile({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, (tx0, ty0, tx1, ty1, tile, stride, tileX, tileY) => {
        for (let y = ty0; y < ty1; y += 1) {
          const tileRow = (y - tileY) * stride - tileX;
          const row = y * docWidth;

          for (let x = tx0; x < tx1; x += 1) {
            const cv = tile[tileRow + x] ?? 0;

            if (cv <= 0) {
              continue;
            }

            const index = row + x;
            const value = composeQuickMaskValue(result[index] ?? 0, cv, gray, kind, opacityFraction);
            result[index] = value;

            if (value > 0) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
      });

      const bounds: SelectionBounds | null = maxX < minX || maxY < minY
        ? null
        : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
      return bounds
        ? createSelectionFromNormalizedMask(docWidth, docHeight, result, base?.feather ?? 0, bounds)
        : null;
    }

    if (shrinking && base?.bounds) {
      const b = base.bounds;
      const bx1 = b.x + b.w;
      const by1 = b.y + b.h;
      const wx0 = Math.max(x0, b.x);
      const wy0 = Math.max(y0, b.y);
      const wx1 = Math.min(x1, bx1);
      const wy1 = Math.min(y1, by1);
      let touchedBoundary = false;

      if (wx1 > wx0 && wy1 > wy0) {
        coverage.forEachAllocatedTile({ x: wx0, y: wy0, w: wx1 - wx0, h: wy1 - wy0 }, (tx0, ty0, tx1, ty1, tile, stride, tileX, tileY) => {
          for (let y = ty0; y < ty1; y += 1) {
            const tileRow = (y - tileY) * stride - tileX;
            const row = y * docWidth;
            const yOnBoundary = y === b.y || y === by1 - 1;

            for (let x = tx0; x < tx1; x += 1) {
              const cv = tile[tileRow + x] ?? 0;

              if (cv <= 0) {
                continue;
              }

              const index = row + x;
              const prev = result[index] ?? 0;
              if (prev <= 0) {
                continue;
              }

              const value = clamp01(composeQuickMaskValue(prev, cv, gray, kind, opacityFraction));
              result[index] = value;
              if (value <= 0 && (yOnBoundary || x === b.x || x === bx1 - 1)) {
                touchedBoundary = true;
              }
            }
          }
        });
      }

      const bounds = touchedBoundary
        ? selectionBoundsInWindow(docWidth, result, b.x, bx1, b.y, by1)
        : { ...b };
      return bounds
        ? createSelectionFromNormalizedMask(docWidth, docHeight, result, base.feather, bounds)
        : null;
    }

    coverage.forEachAllocatedTile({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, (tx0, ty0, tx1, ty1, tile, stride, tileX, tileY) => {
      for (let y = ty0; y < ty1; y += 1) {
        const tileRow = (y - tileY) * stride - tileX;
        const row = y * docWidth;

        for (let x = tx0; x < tx1; x += 1) {
          const cv = tile[tileRow + x] ?? 0;

          if (cv <= 0) {
            continue;
          }

          const index = row + x;
          result[index] = clamp01(composeQuickMaskValue(result[index] ?? 0, cv, gray, kind, opacityFraction));
        }
      }
    });

    const scanX0 = base?.bounds ? Math.min(base.bounds.x, x0) : x0;
    const scanY0 = base?.bounds ? Math.min(base.bounds.y, y0) : y0;
    const scanX1 = base?.bounds ? Math.max(base.bounds.x + base.bounds.w, x1) : x1;
    const scanY1 = base?.bounds ? Math.max(base.bounds.y + base.bounds.h, y1) : y1;
    const bounds = selectionBoundsInWindow(docWidth, result, scanX0, scanX1, scanY0, scanY1);
    return bounds
      ? createSelectionFromNormalizedMask(docWidth, docHeight, result, base?.feather ?? 0, bounds)
      : null;
  }

  if (coverage instanceof Float32Array) {
    for (let y = y0; y < y1; y += 1) {
      const row = y * docWidth;

      for (let x = x0; x < x1; x += 1) {
        const index = row + x;
        result[index] = composeQuickMaskValue(result[index] ?? 0, coverage[index] ?? 0, gray, kind, opacityFraction);
      }
    }
  } else {
    for (let y = y0; y < y1; y += 1) {
      const row = y * docWidth;

      for (let x = x0; x < x1; x += 1) {
        const index = row + x;
        result[index] = composeQuickMaskValue(result[index] ?? 0, coverage.coverageAt(x, y), gray, kind, opacityFraction);
      }
    }
  }

  const next = createSelectionFromMask(docWidth, docHeight, result, base?.feather ?? 0);
  return next.bounds ? next : null;
}
