import type { PointShape, RectShape } from '@/model/Selection';
import { selectionBoundsFromPoints } from '@/lib/selection/selectionInteraction';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { inkCasing, inkHandleFill, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import type { MagneticLassoInteraction } from '@/ui/canvas/hooks/interactionTypes';

function clampRectToBounds(
  rect: RectShape,
  bounds: { readonly width: number; readonly height: number },
): RectShape {
  const x0 = Math.max(0, Math.min(bounds.width, rect.x));
  const y0 = Math.max(0, Math.min(bounds.height, rect.y));
  const x1 = Math.max(0, Math.min(bounds.width, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(bounds.height, rect.y + rect.h));
  return {
    x: x0,
    y: y0,
    w: Math.max(0, x1 - x0),
    h: Math.max(0, y1 - y0),
  };
}

/** One ink and one casing for every selection drag, so Marquee, Lasso and Magnetic Lasso draw the same line. */
function dragStrokes(ink: CanvasInk): { readonly inner: string; readonly halo: string } {
  return { inner: ink.ink, halo: inkCasing(ink, 0.8) };
}

const CANVAS_EDGE_MARGIN = 6;
const POINTER_OFFSET_X = 14;
const POINTER_OFFSET_Y = 14;
const POINTER_FLIP_GAP = 12;
const FLOATING_CHROME_RESERVE_WIDTH = 112;
const FLOATING_CHROME_RESERVE_HEIGHT = 160;

export function snapScreenCoordToDeviceHalfPixel(value: number, dpr: number): number {
  const safeDpr = dpr > 0 ? dpr : 1;
  return (Math.round(value * safeDpr - 0.5) + 0.5) / safeDpr;
}

export function pointerSizeReadoutPlacement(
  pointerScreen: LocalPoint,
  badgeSize: { readonly width: number; readonly height: number },
  canvasSize: { readonly width: number; readonly height: number },
): LocalPoint {
  const maxX = Math.max(CANVAS_EDGE_MARGIN, canvasSize.width - badgeSize.width - CANVAS_EDGE_MARGIN);
  const maxY = Math.max(CANVAS_EDGE_MARGIN, canvasSize.height - badgeSize.height - CANVAS_EDGE_MARGIN);

  let x = Math.round(pointerScreen.x + POINTER_OFFSET_X);
  let y = Math.round(pointerScreen.y + POINTER_OFFSET_Y);

  if (x > maxX) {
    x = Math.round(pointerScreen.x - badgeSize.width - POINTER_FLIP_GAP);
  }
  if (y > maxY) {
    y = Math.round(pointerScreen.y - badgeSize.height - POINTER_FLIP_GAP);
  }

  const hasBottomRightChrome = canvasSize.width >= FLOATING_CHROME_RESERVE_WIDTH + badgeSize.width + 24
    && canvasSize.height >= FLOATING_CHROME_RESERVE_HEIGHT + badgeSize.height + 24;
  if (hasBottomRightChrome) {
    const reserveLeft = canvasSize.width - FLOATING_CHROME_RESERVE_WIDTH;
    const reserveTop = canvasSize.height - FLOATING_CHROME_RESERVE_HEIGHT;
    if (x + badgeSize.width > reserveLeft && y + badgeSize.height > reserveTop) {
      const flippedLeft = Math.round(pointerScreen.x - badgeSize.width - POINTER_FLIP_GAP);
      if (flippedLeft >= CANVAS_EDGE_MARGIN && flippedLeft + badgeSize.width <= reserveLeft) {
        x = flippedLeft;
      } else {
        y = Math.min(y, reserveTop - badgeSize.height - CANVAS_EDGE_MARGIN);
      }
    }
  }

  return {
    x: Math.min(maxX, Math.max(CANVAS_EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(CANVAS_EDGE_MARGIN, y)),
  };
}

export function drawPointerSizeReadout(
  context: CanvasRenderingContext2D,
  widthPx: number,
  heightPx: number,
  pointerScreen: LocalPoint,
  canvasSize: { readonly width: number; readonly height: number },
): void {
  const roundedW = Math.round(widthPx);
  const roundedH = Math.round(heightPx);
  if (roundedW < 1 || roundedH < 1) {
    return;
  }
  drawPointerReadout(context, dimensionText(roundedW, roundedH), pointerScreen, canvasSize);
}

/** Where a carried outline would land, in the words the status bar uses for a selection's origin. */
export function drawSelectionCarryReadout(
  context: CanvasRenderingContext2D,
  origin: LocalPoint,
  pointerScreen: LocalPoint,
  canvasSize: { readonly width: number; readonly height: number },
): void {
  drawPointerReadout(context, 'x ' + origin.x.toString() + ', y ' + origin.y.toString(), pointerScreen, canvasSize);
}

function drawPointerReadout(
  context: CanvasRenderingContext2D,
  label: string,
  pointerScreen: LocalPoint,
  canvasSize: { readonly width: number; readonly height: number },
): void {
  const padX = 6;
  const height = 20;

  context.save();
  context.font = '11px Inter, system-ui, sans-serif';
  context.textBaseline = 'middle';
  const width = Math.ceil(context.measureText(label).width) + padX * 2;
  const { x, y } = pointerSizeReadoutPlacement(pointerScreen, { width, height }, canvasSize);

  context.setLineDash([]);
  context.fillStyle = 'rgba(24,24,28,0.94)';
  context.strokeStyle = 'rgba(82,86,98,0.95)';
  context.lineWidth = 1;
  context.fillRect(x, y, width, height);
  context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  context.fillStyle = '#f2f2f6';
  context.fillText(label, x + padX, y + height / 2);
  context.restore();
}

export function drawMarqueeDragOverlay(
  context: CanvasRenderingContext2D,
  options: {
    readonly rect: RectShape;
    readonly currentDocPoint: LocalPoint;
    readonly shape: 'rectangle' | 'ellipse';
    readonly documentBounds: { readonly width: number; readonly height: number } | null;
    readonly toScreen: (point: LocalPoint) => LocalPoint;
    readonly dpr: number;
    readonly canvasSize: { readonly width: number; readonly height: number };
    readonly cursorScreen: LocalPoint | null;
    readonly ink: CanvasInk;
  },
): void {
  const {
    rect,
    currentDocPoint,
    shape,
    documentBounds,
    toScreen,
    dpr,
    canvasSize,
    cursorScreen,
    ink,
  } = options;
  const clamped = documentBounds ? clampRectToBounds(rect, documentBounds) : rect;
  if (clamped.w <= 0 || clamped.h <= 0) {
    return;
  }

  const { inner: innerStroke, halo: outerStroke } = dragStrokes(ink);

  context.save();
  context.setLineDash([]);

  if (shape === 'ellipse') {
    if (documentBounds) {
      const docTopLeft = toScreen({ x: 0, y: 0 });
      const docBottomRight = toScreen({ x: documentBounds.width, y: documentBounds.height });
      context.beginPath();
      context.rect(
        docTopLeft.x,
        docTopLeft.y,
        docBottomRight.x - docTopLeft.x,
        docBottomRight.y - docTopLeft.y,
      );
      context.clip();
    }
    const ellipseTopLeft = toScreen({ x: rect.x, y: rect.y });
    const ellipseBottomRight = toScreen({ x: rect.x + rect.w, y: rect.y + rect.h });
    const cx = (ellipseTopLeft.x + ellipseBottomRight.x) * 0.5;
    const cy = (ellipseTopLeft.y + ellipseBottomRight.y) * 0.5;
    const rx = Math.max(0.5, (ellipseBottomRight.x - ellipseTopLeft.x) * 0.5);
    const ry = Math.max(0.5, (ellipseBottomRight.y - ellipseTopLeft.y) * 0.5);

    context.beginPath();
    context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    context.lineWidth = 2.25;
    context.strokeStyle = outerStroke;
    context.stroke();

    context.beginPath();
    context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    context.lineWidth = 1.15;
    context.strokeStyle = innerStroke;
    context.stroke();
  } else {
    const topLeft = toScreen({ x: clamped.x, y: clamped.y });
    const bottomRight = toScreen({ x: clamped.x + clamped.w, y: clamped.y + clamped.h });
    const sx0 = snapScreenCoordToDeviceHalfPixel(topLeft.x, dpr);
    const sy0 = snapScreenCoordToDeviceHalfPixel(topLeft.y, dpr);
    const sx1 = snapScreenCoordToDeviceHalfPixel(bottomRight.x, dpr);
    const sy1 = snapScreenCoordToDeviceHalfPixel(bottomRight.y, dpr);
    const sw = Math.max(0, sx1 - sx0);
    const sh = Math.max(0, sy1 - sy0);

    context.lineWidth = 2.25;
    context.strokeStyle = outerStroke;
    context.strokeRect(sx0, sy0, sw, sh);

    context.lineWidth = 1;
    context.strokeStyle = innerStroke;
    context.strokeRect(sx0, sy0, sw, sh);
  }

  context.restore();

  const pointer = cursorScreen ?? toScreen(currentDocPoint);
  drawPointerSizeReadout(context, clamped.w, clamped.h, pointer, canvasSize);
}

/**
 * Whether the pointer sits on the first vertex's close target: within 4
 * document px or 8 screen px. Same rule as `lassoStartVertexClose`, which
 * decides the click (document distance <= max(4, 8 / zoom)).
 */
function lassoCloseTargetHit(
  first: PointShape | undefined,
  cursor: PointShape | undefined | null,
  toScreen: (point: LocalPoint) => LocalPoint,
): boolean {
  if (!first || !cursor) return false;
  if (Math.hypot(cursor.x - first.x, cursor.y - first.y) <= 4) return true;
  const a = toScreen(first);
  const b = toScreen(cursor);
  return Math.hypot(b.x - a.x, b.y - a.y) <= 8;
}

export function drawLassoDragOverlay(
  context: CanvasRenderingContext2D,
  options: {
    readonly mode: 'freehand' | 'polygon' | 'ring-assist';
    readonly points: readonly PointShape[];
    readonly preview?: PointShape;
    readonly toScreen: (point: LocalPoint) => LocalPoint;
    readonly canvasSize: { readonly width: number; readonly height: number };
    readonly cursorScreen: LocalPoint | null;
    readonly ink: CanvasInk;
  },
): void {
  const { mode, points, preview, toScreen, canvasSize, cursorScreen } = options;
  const { inner, halo } = dragStrokes(options.ink);
  if (points.length === 0) {
    return;
  }

  const tracePath = () => {
    context.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const screen = toScreen(points[i]!);
      if (i === 0) {
        context.moveTo(screen.x, screen.y);
      } else {
        context.lineTo(screen.x, screen.y);
      }
    }
    if (mode === 'polygon' && preview) {
      const previewScreen = toScreen(preview);
      context.lineTo(previewScreen.x, previewScreen.y);
    }
  };

  context.save();
  context.setLineDash([]);
  context.lineJoin = 'round';
  context.lineCap = 'round';

  tracePath();
  context.lineWidth = 2.25;
  context.strokeStyle = halo;
  context.stroke();

  tracePath();
  context.lineWidth = 1.15;
  context.strokeStyle = inner;
  context.stroke();

  if (mode === 'polygon') {
    const canClose = points.length >= 3 && lassoCloseTargetHit(points[0], preview, toScreen);
    context.strokeStyle = inner;
    context.lineWidth = 1;
    for (let i = 0; i < points.length; i += 1) {
      const screen = toScreen(points[i]!);
      context.fillStyle = i === 0 && canClose ? inner : inkHandleFill(options.ink);
      context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
      context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
    }
  }
  context.restore();

  if (mode !== 'ring-assist') {
    const bounds = selectionBoundsFromPoints(points, mode === 'polygon' ? preview : null);
    if (bounds && bounds.w >= 1 && bounds.h >= 1) {
      const fallbackPoint = preview ?? points[points.length - 1]!;
      drawPointerSizeReadout(
        context,
        bounds.w,
        bounds.h,
        cursorScreen ?? toScreen(fallbackPoint),
        canvasSize,
      );
    }
  }
}

export function drawMagneticLassoDragOverlay(
  context: CanvasRenderingContext2D,
  interaction: MagneticLassoInteraction,
  options: {
    readonly toScreen: (point: LocalPoint) => LocalPoint;
    readonly canvasSize: { readonly width: number; readonly height: number };
    readonly cursorScreen: LocalPoint | null;
    readonly ink: CanvasInk;
  },
): void {
  const { toScreen, canvasSize, cursorScreen } = options;
  const { inner, halo } = dragStrokes(options.ink);
  const strokePolyline = (points: readonly { x: number; y: number }[]) => {
    if (points.length < 2) {
      return;
    }
    context.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const screen = toScreen(points[i]!);
      if (i === 0) {
        context.moveTo(screen.x, screen.y);
      } else {
        context.lineTo(screen.x, screen.y);
      }
    }
    context.stroke();
  };

  context.save();
  context.setLineDash([]);
  context.lineWidth = 2.25;
  context.strokeStyle = halo;
  for (const segment of interaction.segments) {
    strokePolyline(segment);
  }
  strokePolyline(interaction.livePath);
  context.lineWidth = 1.15;
  context.strokeStyle = inner;
  for (const segment of interaction.segments) {
    strokePolyline(segment);
  }

  // The casing stays solid under a dashed fallback, so neither state fades into the photo.
  context.lineWidth = 2.25;
  context.strokeStyle = halo;
  strokePolyline(interaction.livePath);
  context.setLineDash(interaction.livePathFallback ? [4, 4] : []);
  context.lineWidth = 1.15;
  context.strokeStyle = interaction.livePathFallback ? '#a6a6b0' : inner;
  strokePolyline(interaction.livePath);
  context.setLineDash([]);

  const firstAnchor = interaction.anchors[0];
  const canClose = interaction.anchors.length >= 2
    && interaction.cursor
    && lassoCloseTargetHit(firstAnchor, interaction.cursor, toScreen);

  context.lineWidth = 1;
  interaction.anchors.forEach((point, index) => {
    const screen = toScreen(point);
    const isClosingTarget = index === 0 && canClose;
    context.fillStyle = isClosingTarget ? inner : inkHandleFill(options.ink);
    context.strokeStyle = inner;
    context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
    context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
  });
  context.restore();

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const includePoints = (pts: readonly PointShape[]) => {
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i]!;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  };
  includePoints(interaction.anchors);
  for (const segment of interaction.segments) {
    includePoints(segment);
  }
  includePoints(interaction.livePath);
  if (Number.isFinite(minX) && maxX - minX >= 1 && maxY - minY >= 1) {
    const fallback = interaction.cursor ?? interaction.anchors[interaction.anchors.length - 1];
    if (fallback) {
      drawPointerSizeReadout(
        context,
        maxX - minX,
        maxY - minY,
        cursorScreen ?? toScreen(fallback),
        canvasSize,
      );
    }
  }
}
