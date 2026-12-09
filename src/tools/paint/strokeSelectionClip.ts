import type { Selection } from '@/model/Selection';

/**
 * A selection a deferred (GPU) stroke is clipped by. It exists only when the layer maps
 * to the document by translation alone, so source texel (x, y) reads selection texel
 * (x + shiftX, y + shiftY) by integer index and the GPU fetch equals the CPU lookup.
 */
export interface StrokeSelectionClip {
  readonly selection: Selection;
  readonly shiftX: number;
  readonly shiftY: number;
}

/**
 * The integer texel shift for `selectionValueAt(sourceToDocumentPoint(x + 0.5, y + 0.5))`,
 * or null when rotation, display scale or a perspective quad makes that map more than a
 * translation. Such strokes keep the per-pixel CPU stamper.
 */
export function selectionClipTexelShift(
  geometry: {
    readonly offset: { readonly x: number; readonly y: number };
    readonly rotation: number;
    readonly size: { readonly w: number; readonly h: number };
    readonly quad?: unknown;
  },
  width: number,
  height: number,
): { shiftX: number; shiftY: number } | null {
  if (
    geometry.quad
    || Math.abs(Number.isFinite(geometry.rotation) ? geometry.rotation : 0) > 1e-12
    || geometry.size.w !== width
    || geometry.size.h !== height
    || !Number.isFinite(geometry.offset.x)
    || !Number.isFinite(geometry.offset.y)
  ) {
    return null;
  }
  return { shiftX: Math.floor(geometry.offset.x + 0.5), shiftY: Math.floor(geometry.offset.y + 0.5) };
}

/** Whether an inclusive source-texel rect reaches the selection's bounds at all. */
export function dabRectTouchesSelection(clip: StrokeSelectionClip, x0: number, y0: number, x1: number, y1: number): boolean {
  const bounds = clip.selection.bounds;
  return bounds !== null
    && x1 + clip.shiftX >= bounds.x
    && y1 + clip.shiftY >= bounds.y
    && x0 + clip.shiftX < bounds.x + bounds.w
    && y0 + clip.shiftY < bounds.y + bounds.h;
}

/**
 * CPU form of one deferred dab under a selection, for when the GPU flush is refused
 * mid-stroke. Visits each texel with `mask * selection`, the amount the per-pixel
 * stamper accumulates, so the fallback never paints outside the selection.
 */
export function forEachClippedDabTexel(
  dab: { readonly x: number; readonly y: number; readonly radiusX: number; readonly radiusY: number; readonly hardness: number; readonly pencil: boolean },
  clip: StrokeSelectionClip,
  width: number,
  height: number,
  brushValue: (normalizedDistance: number, normalizedEdge: number, exponent: number) => number,
  visit: (x: number, y: number, amount: number) => void,
): void {
  const minX = Math.max(0, Math.floor(dab.x - dab.radiusX - 1));
  const minY = Math.max(0, Math.floor(dab.y - dab.radiusY - 1));
  const maxX = Math.min(width - 1, Math.ceil(dab.x + dab.radiusX + 1));
  const maxY = Math.min(height - 1, Math.ceil(dab.y + dab.radiusY + 1));
  const exponent = 1 - dab.hardness < 4e-7 ? 1e6 : 0.4 / (1 - dab.hardness);
  const edge = 1 / Math.max(0.5, Math.min(dab.radiusX, dab.radiusY));
  const { selection, shiftX, shiftY } = clip;
  for (let y = minY; y <= maxY; y += 1) {
    const selY = y + shiftY;
    if (selY < 0 || selY >= selection.height) continue;
    const selRow = selY * selection.width;
    for (let x = minX; x <= maxX; x += 1) {
      const selX = x + shiftX;
      if (selX < 0 || selX >= selection.width) continue;
      const selected = selection.data[selRow + selX] ?? 0;
      if (selected <= 0) continue;
      const distance = Math.hypot((x + 0.5 - dab.x) / dab.radiusX, (y + 0.5 - dab.y) / dab.radiusY);
      const mask = dab.pencil ? (distance <= 1 ? 1 : 0) : brushValue(distance, edge, exponent);
      if (mask > 0) visit(x, y, mask * selected);
    }
  }
}
