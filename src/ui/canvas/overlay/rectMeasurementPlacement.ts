import { layerTransformSize } from '@/lib/layer/layerQuad';
import type { TransformCorners } from '@/ui/canvas/geometry/rectTransform';

export interface RectMeasurementBox {
  readonly height: number;
  readonly width: number;
}

/**
 * Where the "1600 x 1000 px" chip goes, in canvas-surface pixels.
 *
 * It is painted 8 px past the rect's bottom-right and flips to the other side
 * of an edge only when it would otherwise leave the BITMAP. That is the whole
 * of what it knew: the bitmap. The floating chrome over the same corner is DOM,
 * painted on top of this canvas and invisible to it, so with Free Transform on
 * a fit-to-window raster the chip landed underneath the Jobs launcher — the
 * user's only live readout of the size they are dragging, hidden behind a
 * button.
 *
 * The reserve is deliberately narrow. It applies ONLY when the chip would land
 * in the bottom-right corner on BOTH axes, which is the only place the stack
 * lives; every other input returns the position it returned before. A reserve
 * on one axis alone would send the chip wandering away from the corner it is
 * measuring, which is worse than the collision.
 */
export function rectMeasurementPlacement(
  anchor: { readonly x: number; readonly y: number },
  size: RectMeasurementBox,
  box: RectMeasurementBox,
  canvasSize: RectMeasurementBox,
): { x: number; y: number } {
  // The launcher's ~78px card plus its 0.75rem inset and air; its tier top at
  // 148 plus air. Both are the fine-pointer seats, which are the wider ones on
  // the horizontal and the shorter ones on the vertical, so a coarse pointer
  // reserves at least as much as it needs on the axis that matters.
  const RESERVED_RIGHT = 112;
  const RESERVED_BOTTOM = 160;
  const flippedX = anchor.x - box.width - 8;
  const flippedY = anchor.y - box.height - 8;
  let x = anchor.x + size.width + 8;
  let y = anchor.y + size.height + 8;

  if (x + box.width > canvasSize.width - 8 && flippedX >= 8) {
    x = flippedX;
  }

  if (y + box.height > canvasSize.height - 8 && flippedY >= 8) {
    y = flippedY;
  }

  if (
    x + box.width > canvasSize.width - RESERVED_RIGHT
    && y + box.height > canvasSize.height - RESERVED_BOTTOM
  ) {
    if (flippedX >= 8) {
      x = flippedX;
    }

    if (flippedY >= 8) {
      y = flippedY;
    }
  }

  return {
    x: Math.min(Math.max(8, canvasSize.width - box.width - 8), Math.max(8, x)),
    y: Math.min(Math.max(8, canvasSize.height - box.height - 8), Math.max(8, y)),
  };
}

/**
 * The size the Free Transform readout prints for a quad: the quad's own side
 * lengths (what the Transform fields show), not the layer's pre-transform box.
 */
export function transformMeasurement(corners: TransformCorners): { w: number; h: number } {
  return layerTransformSize({ size: { w: 0, h: 0 }, quad: { corners } });
}
