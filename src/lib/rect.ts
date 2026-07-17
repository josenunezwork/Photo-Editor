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

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
 * Photoshop-style Fixed Size marquee placement: anchor a rect of the exact
 * configured `width`×`height` with its top-left corner at `anchor`, clamped so
 * the whole rect stays within `bounds`. The size is preserved (only shrunk if it
 * cannot fit the document at all); the position is nudged inward to fit.
 */
export function fixedSizeRect(anchor: RectPoint, width: number, height: number, bounds: RectBounds): RectShape {
  const w = clampNumber(width, 0, bounds.width);
  const h = clampNumber(height, 0, bounds.height);

  return {
    x: clampNumber(anchor.x, 0, Math.max(0, bounds.width - w)),
    y: clampNumber(anchor.y, 0, Math.max(0, bounds.height - h)),
    w,
    h,
  };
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
    const moving = {
      x: (handle.includes('e') ? rect.x + rect.w : rect.x) + dx,
      y: (handle.includes('s') ? rect.y + rect.h : rect.y) + dy,
    };
    next = constrainedRectFromPoints(anchor, moving, { aspectRatio: ratio });
  } else if (ratio && (handle === 'e' || handle === 'w')) {
    const centerY = rect.y + rect.h * 0.5;
    const width = Math.max(minSize, handle === 'e' ? rect.w + dx : rect.w - dx);
    const height = Math.max(minSize, width / ratio);
    next = {
      x: handle === 'e' ? rect.x : rect.x + rect.w - width,
      y: centerY - height * 0.5,
      w: width,
      h: height,
    };
  } else if (ratio) {
    const centerX = rect.x + rect.w * 0.5;
    const height = Math.max(minSize, handle === 's' ? rect.h + dy : rect.h - dy);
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

  if (next.w < minSize || next.h < minSize) {
    next = { ...next, w: Math.max(minSize, next.w), h: Math.max(minSize, next.h) };
  }

  return bounds ? clampRectToBounds(next, bounds) : next;
}
