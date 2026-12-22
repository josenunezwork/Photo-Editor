import { clampNumber } from '@/lib/mathUtils';

export interface RectPoint {
  x: number;
  y: number;
}

export interface RectShape {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RectBounds {
  width: number;
  height: number;
}

export interface RectConstraintOptions {
  aspectRatio?: number | null;
  fromCenter?: boolean;
  square?: boolean;
}

export type RectResizeHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface RectResizeOptions {
  aspectRatio?: number | null;
  bounds?: RectBounds | null;
  minSize?: number;
}

function normalizedRectFromEdges(left: number, top: number, right: number, bottom: number): RectShape {
  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    w: Math.abs(right - left),
    h: Math.abs(bottom - top),
  };
}

function clampRectToBounds(rect: RectShape, bounds: RectBounds): RectShape {
  const x0 = clampNumber(rect.x, 0, bounds.width);
  const y0 = clampNumber(rect.y, 0, bounds.height);
  const x1 = clampNumber(rect.x + rect.w, 0, bounds.width);
  const y1 = clampNumber(rect.y + rect.h, 0, bounds.height);

  return normalizedRectFromEdges(x0, y0, x1, y1);
}

export function constrainedRectFromPoints(
  start: RectPoint,
  end: RectPoint,
  { aspectRatio = null, fromCenter = false, square = false }: RectConstraintOptions = {},
): RectShape {
  const ratio = square ? 1 : aspectRatio;
  let dx = end.x - start.x;
  let dy = end.y - start.y;

  if (ratio && Number.isFinite(ratio) && ratio > 0) {
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (absDx > 0 || absDy > 0) {
      if (absDy === 0 || absDx / absDy > ratio) {
        dy = Math.sign(dy || 1) * (absDx / ratio);
      } else {
        dx = Math.sign(dx || 1) * (absDy * ratio);
      }
    }
  }

  const x0 = fromCenter ? start.x - dx : start.x;
  const y0 = fromCenter ? start.y - dy : start.y;
  const x1 = start.x + dx;
  const y1 = start.y + dy;

  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

export function moveRectWithinBounds(rect: RectShape, dx: number, dy: number, bounds: RectBounds): RectShape {
  const width = Math.min(Math.max(0, rect.w), bounds.width);
  const height = Math.min(Math.max(0, rect.h), bounds.height);

  return {
    x: clampNumber(rect.x + dx, 0, Math.max(0, bounds.width - width)),
    y: clampNumber(rect.y + dy, 0, Math.max(0, bounds.height - height)),
    w: width,
    h: height,
  };
}

/**
 * The whole-pixel box a rectangular marquee selects. Position and size round
 * separately, so the size matches the readout shown while dragging and a square
 * stays square; the box then moves inward if rounding pushed it off the photo.
 */
export function snapRectToPixels(rect: RectShape, bounds: RectBounds): RectShape {
  const w = clampNumber(Math.round(rect.w), 0, bounds.width);
  const h = clampNumber(Math.round(rect.h), 0, bounds.height);

  return {
    x: clampNumber(Math.round(rect.x), 0, bounds.width - w),
    y: clampNumber(Math.round(rect.y), 0, bounds.height - h),
    w,
    h,
  };
}

/**
 * Photoshop-style Fixed Size marquee placement: a box of the configured
 * `width`×`height` with its top-left corner on the whole pixel nearest `anchor`,
 * moved inward to stay within `bounds` and shrunk only if it cannot fit at all.
 */
export function fixedSizeRect(anchor: RectPoint, width: number, height: number, bounds: RectBounds): RectShape {
  return snapRectToPixels({ x: anchor.x, y: anchor.y, w: width, h: height }, bounds);
}

export function clampSizedRectWithinBounds(rect: RectShape, bounds: RectBounds, minSize = 1): RectShape {
  const width = clampNumber(rect.w, Math.min(minSize, bounds.width), bounds.width);
  const height = clampNumber(rect.h, Math.min(minSize, bounds.height), bounds.height);

  return {
    x: clampNumber(rect.x, 0, Math.max(0, bounds.width - width)),
    y: clampNumber(rect.y, 0, Math.max(0, bounds.height - height)),
    w: width,
    h: height,
  };
}

export function resizeRectFromHandle(
  rect: RectShape,
  dx: number,
  dy: number,
  handle: RectResizeHandle,
  { aspectRatio = null, bounds = null, minSize = 1 }: RectResizeOptions = {},
): RectShape {
  const ratio = aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : null;
  let next: RectShape;

  if (ratio && handle.length === 2) {
    const anchor = {
      x: handle.includes('w') ? rect.x + rect.w : rect.x,
      y: handle.includes('n') ? rect.y + rect.h : rect.y,
    };
    const rawMoving = {
      x: (handle.includes('e') ? rect.x + rect.w : rect.x) + dx,
      y: (handle.includes('s') ? rect.y + rect.h : rect.y) + dy,
    };

    if (bounds) {
      // Cap the moving point and resulting size against the available space from the anchor
      // before placing the rect, so clamping to bounds never breaks the locked aspect ratio.
      const clampedAnchor = {
        x: clampNumber(anchor.x, 0, bounds.width),
        y: clampNumber(anchor.y, 0, bounds.height),
      };
      const moving = {
        x: clampNumber(rawMoving.x, 0, bounds.width),
        y: clampNumber(rawMoving.y, 0, bounds.height),
      };
      const mdx = moving.x - clampedAnchor.x;
      const mdy = moving.y - clampedAnchor.y;
      const signX = mdx === 0 ? (handle.includes('w') ? -1 : 1) : Math.sign(mdx);
      const signY = mdy === 0 ? (handle.includes('n') ? -1 : 1) : Math.sign(mdy);
      const absDx = Math.abs(mdx);
      const absDy = Math.abs(mdy);
      const desiredWidth = absDx === 0 && absDy === 0
        ? 0
        : absDy === 0 || absDx / absDy > ratio
          ? absDx
          : absDy * ratio;
      const maxW = Math.max(0, signX < 0 ? clampedAnchor.x : bounds.width - clampedAnchor.x);
      const maxH = Math.max(0, signY < 0 ? clampedAnchor.y : bounds.height - clampedAnchor.y);
      const maxFitWidth = Math.min(maxW, maxH * ratio);
      const maxDocWidth = Math.min(bounds.width, bounds.height * ratio);
      const minWidth = Math.min(Math.max(minSize, minSize * ratio), maxDocWidth);
      const width = Math.max(minWidth, Math.min(desiredWidth, maxFitWidth));
      const height = width / ratio;

      return {
        x: clampNumber(signX < 0 ? clampedAnchor.x - width : clampedAnchor.x, 0, Math.max(0, bounds.width - width)),
        y: clampNumber(signY < 0 ? clampedAnchor.y - height : clampedAnchor.y, 0, Math.max(0, bounds.height - height)),
        w: width,
        h: height,
      };
    }

    next = constrainedRectFromPoints(anchor, rawMoving, { aspectRatio: ratio });
  } else if (ratio && (handle === 'e' || handle === 'w')) {
    const centerY = rect.y + rect.h * 0.5;
    const requestedWidth = handle === 'e' ? rect.w + dx : rect.w - dx;

    if (bounds) {
      const anchorX = clampNumber(handle === 'e' ? rect.x : rect.x + rect.w, 0, bounds.width);
      const maxW = Math.max(0, handle === 'e' ? bounds.width - anchorX : anchorX);
      const maxFitWidth = Math.min(maxW, bounds.height * ratio);
      const maxDocWidth = Math.min(bounds.width, bounds.height * ratio);
      const minWidth = Math.min(Math.max(minSize, minSize * ratio), maxDocWidth);
      const width = Math.max(minWidth, Math.min(requestedWidth, maxFitWidth));
      const height = width / ratio;

      return {
        x: clampNumber(handle === 'e' ? anchorX : anchorX - width, 0, Math.max(0, bounds.width - width)),
        y: clampNumber(centerY - height * 0.5, 0, Math.max(0, bounds.height - height)),
        w: width,
        h: height,
      };
    }

    const width = Math.max(minSize, requestedWidth);
    const height = Math.max(minSize, width / ratio);
    next = {
      x: handle === 'e' ? rect.x : rect.x + rect.w - width,
      y: centerY - height * 0.5,
      w: width,
      h: height,
    };
  } else if (ratio) {
    const centerX = rect.x + rect.w * 0.5;
    const requestedHeight = handle === 's' ? rect.h + dy : rect.h - dy;

    if (bounds) {
      const anchorY = clampNumber(handle === 's' ? rect.y : rect.y + rect.h, 0, bounds.height);
      const maxH = Math.max(0, handle === 's' ? bounds.height - anchorY : anchorY);
      const maxFitHeight = Math.min(maxH, bounds.width / ratio);
      const maxDocHeight = Math.min(bounds.height, bounds.width / ratio);
      const minHeight = Math.min(Math.max(minSize, minSize / ratio), maxDocHeight);
      const height = Math.max(minHeight, Math.min(requestedHeight, maxFitHeight));
      const width = height * ratio;

      return {
        x: clampNumber(centerX - width * 0.5, 0, Math.max(0, bounds.width - width)),
        y: clampNumber(handle === 's' ? anchorY : anchorY - height, 0, Math.max(0, bounds.height - height)),
        w: width,
        h: height,
      };
    }

    const height = Math.max(minSize, requestedHeight);
    const width = Math.max(minSize, height * ratio);
    next = {
      x: centerX - width * 0.5,
      y: handle === 's' ? rect.y : rect.y + rect.h - height,
      w: width,
      h: height,
    };
  } else {
    let left = rect.x;
    let top = rect.y;
    let right = rect.x + rect.w;
    let bottom = rect.y + rect.h;

    if (handle.includes('w')) {
      left += dx;
    }

    if (handle.includes('e')) {
      right += dx;
    }

    if (handle.includes('n')) {
      top += dy;
    }

    if (handle.includes('s')) {
      bottom += dy;
    }

    next = normalizedRectFromEdges(left, top, right, bottom);
  }

  if (bounds) {
    // Clamp edges first so the anchored side stays put, then enforce minSize inside bounds so
    // dragging a handle past the opposite canvas boundary cannot collapse width or height to 0.
    return clampSizedRectWithinBounds(clampRectToBounds(next, bounds), bounds, minSize);
  }

  if (next.w < minSize || next.h < minSize) {
    next = { ...next, w: Math.max(minSize, next.w), h: Math.max(minSize, next.h) };
  }

  return next;
}
