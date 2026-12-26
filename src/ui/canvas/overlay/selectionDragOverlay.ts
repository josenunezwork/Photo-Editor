import type { PointShape, RectShape, SelectionCombineMode } from '@/model/Selection';
import { readHeldCombineMode, subscribeHeldCombineMode } from '@/lib/selection/heldCombineMode';
import { combineModeWithSelection, selectionBoundsFromPoints } from '@/lib/selection/selectionInteraction';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { useEditorStore } from '@/state/editorStore';
import { inkAlpha, inkCasing, inkVeil, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { READOUT, drawHandle, drawReadout, setCasingDash } from '@/ui/canvas/overlay/markPainters';
import { overlayRepaint } from '@/ui/canvas/overlay/overlayMotion';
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

// ── What the drag will do ─────────────────────────────────────────────────

// Shift or Alt can change the mode while the pointer stands still.
subscribeHeldCombineMode(overlayRepaint);

/** The mode the drag will commit with, from the same source as the options bar and the cursor's badge. */
function dragCombineMode(): SelectionCombineMode {
  const { document, quickMaskActive, toolOptions } = useEditorStore.getState();
  // The held mode is not published under Quick Mask, so say nothing rather than the wrong thing.
  if (quickMaskActive) return 'replace';
  return combineModeWithSelection(readHeldCombineMode() ?? toolOptions.selectionMode, Boolean(document?.selection?.bounds));
}

interface DragLine {
  readonly dash: readonly [] | readonly [number, number];
  readonly cap: CanvasLineCap;
  readonly width: number;
  readonly casing: number;
}

const SOLID_LINE: DragLine = { dash: [], cap: 'round', width: 1.15, casing: 2.25 };
/** Told apart by shape alone, since the photo carries one ink: solid adds, dashed takes away, dotted keeps the overlap. */
const DRAG_LINES: Readonly<Record<SelectionCombineMode, DragLine>> = {
  replace: SOLID_LINE,
  add: SOLID_LINE,
  subtract: { dash: [6, 4], cap: 'butt', width: 1.25, casing: 2.75 },
  intersect: { dash: [0, 6], cap: 'round', width: 2.5, casing: 4 },
};

/** Shorter and fainter than Subtract's dash: a line that is coming, not one that was drawn. */
const CLOSING_LINE: DragLine = { dash: [3, 4], cap: 'butt', width: 1.15, casing: 2.25 };
const CLOSING_LINE_ALPHA = 0.85;

const VEIL_ALPHA = 0.24;
const HATCH_ALPHA = 0.6;
const HATCH_CASING_ALPHA = 0.3;
const HATCH_GAP = 14;

/** One ink and one casing for every selection drag, so Marquee, Lasso and Magnetic Lasso draw the same line. */
function strokeDragLine(context: CanvasRenderingContext2D, ink: CanvasInk, line: DragLine, trace: () => void): void {
  context.setLineDash([...line.dash]);
  context.lineCap = line.cap;
  // A round end carries the casing round itself; a square one needs it longer than the dash.
  if (line.dash.length === 2 && line.cap === 'butt') setCasingDash(context, line.dash, (line.casing - line.width) / 2);
  context.lineWidth = line.casing;
  context.strokeStyle = inkCasing(ink, 0.8);
  context.beginPath();
  trace();
  context.stroke();
  context.setLineDash([...line.dash]);
  context.lineDashOffset = 0;
  context.lineWidth = line.width;
  context.strokeStyle = ink.ink;
  context.beginPath();
  trace();
  context.stroke();
  context.setLineDash([]);
}

/** Fills the shape `trace` adds to the path, inside the photo: a veil where it will be selected, a hatch where it will be let go. */
function fillDragShape(
  context: CanvasRenderingContext2D,
  ink: CanvasInk,
  mode: SelectionCombineMode,
  toScreen: (point: LocalPoint) => LocalPoint,
  trace: () => void,
): void {
  const { document } = useEditorStore.getState();
  if (mode === 'replace' || !document) return;
  const { width, height } = context.canvas;
  const from = toScreen({ x: 0, y: 0 });
  const to = toScreen({ x: document.width, y: document.height });
  const left = Math.max(0, from.x);
  const top = Math.max(0, from.y);
  const right = Math.min(width, to.x);
  const bottom = Math.min(height, to.y);
  if (right <= left || bottom <= top) return;
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  context.beginPath();
  trace();
  // The rule the finished lasso is filled by, so a loop that crosses itself shows its hole.
  context.clip('evenodd');
  if (mode === 'subtract') {
    // Counted from the canvas corner, not the shape's, so the lines stand still while the shape grows over them.
    const drop = bottom - top;
    context.beginPath();
    for (let x = Math.ceil((left + top) / HATCH_GAP) * HATCH_GAP - top; x < right + drop; x += HATCH_GAP) {
      context.moveTo(x, top);
      context.lineTo(x - drop, bottom);
    }
    context.lineWidth = 2;
    context.strokeStyle = inkCasing(ink, HATCH_CASING_ALPHA);
    context.stroke();
    context.lineWidth = 1;
    context.strokeStyle = inkAlpha(ink.ink, HATCH_ALPHA);
    context.stroke();
  } else {
    context.fillStyle = inkVeil(VEIL_ALPHA);
    context.fillRect(left, top, right - left, bottom - top);
  }
  context.restore();
}

/** Adds `points` to the current path as one run of lines. */
function tracePoints(context: CanvasRenderingContext2D, points: readonly PointShape[], toScreen: (point: LocalPoint) => LocalPoint, joined = false): void {
  points.forEach((point, index) => {
    const { x, y } = toScreen(point);
    if (index === 0 && !joined) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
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
  drawPointerReadout(context, dimensionText(roundedW, roundedH), pointerScreen, canvasSize, dragCombineMode());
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
  mode: SelectionCombineMode = 'replace',
): void {
  const markRoom = mode === 'replace' ? 0 : MODE_MARK_SIZE + 5;
  const { left, top, bottom } = drawReadout(context, label, (size) => pointerSizeReadoutPlacement(pointerScreen, size, canvasSize), markRoom);
  if (mode === 'replace') return;
  context.save();
  drawModeMark(context, mode, { x: left + READOUT.padX + MODE_MARK_SIZE / 2, y: (top + bottom) / 2 });
  context.restore();
}

const MODE_MARK_SIZE = 7;

/** The cursor badge's own plus, minus or cross, drawn because the text's `×` would read as part of the size. */
function drawModeMark(context: CanvasRenderingContext2D, mode: Exclude<SelectionCombineMode, 'replace'>, { x, y }: LocalPoint): void {
  const arm = MODE_MARK_SIZE / 2;
  context.beginPath();
  if (mode === 'intersect') {
    const reach = arm * 0.8;
    context.moveTo(x - reach, y - reach);
    context.lineTo(x + reach, y + reach);
    context.moveTo(x + reach, y - reach);
    context.lineTo(x - reach, y + reach);
  } else {
    context.moveTo(x - arm, y);
    context.lineTo(x + arm, y);
    if (mode === 'add') {
      context.moveTo(x, y - arm);
      context.lineTo(x, y + arm);
    }
  }
  context.lineCap = mode === 'intersect' ? 'round' : 'butt';
  context.lineWidth = 2;
  context.strokeStyle = READOUT.text;
  context.stroke();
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

  const mode = dragCombineMode();

  context.save();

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
    const trace = () => { context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); };
    fillDragShape(context, ink, mode, toScreen, trace);
    strokeDragLine(context, ink, DRAG_LINES[mode], trace);
  } else {
    const topLeft = toScreen({ x: clamped.x, y: clamped.y });
    const bottomRight = toScreen({ x: clamped.x + clamped.w, y: clamped.y + clamped.h });
    const sx0 = snapScreenCoordToDeviceHalfPixel(topLeft.x, dpr);
    const sy0 = snapScreenCoordToDeviceHalfPixel(topLeft.y, dpr);
    const sx1 = snapScreenCoordToDeviceHalfPixel(bottomRight.x, dpr);
    const sy1 = snapScreenCoordToDeviceHalfPixel(bottomRight.y, dpr);
    fillDragShape(context, ink, mode, toScreen, () => { context.rect(sx0, sy0, sx1 - sx0, sy1 - sy0); });
    const line = DRAG_LINES[mode];
    strokeDragLine(context, ink, line === SOLID_LINE ? { ...line, width: 1 } : line, () => {
      if (line === SOLID_LINE) {
        context.rect(sx0, sy0, sx1 - sx0, sy1 - sy0);
        return;
      }
      // Each side is dashed from the end the drag holds still, so the dashes do not run while the other end moves.
      const [heldX, movingX] = currentDocPoint.x > rect.x + rect.w / 2 ? [sx0, sx1] : [sx1, sx0];
      const [heldY, movingY] = currentDocPoint.y > rect.y + rect.h / 2 ? [sy0, sy1] : [sy1, sy0];
      for (const y of [heldY, movingY]) {
        context.moveTo(heldX, y);
        context.lineTo(movingX, y);
      }
      for (const x of [heldX, movingX]) {
        context.moveTo(x, heldY);
        context.lineTo(x, movingY);
      }
    });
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
  const { mode, points, preview, toScreen, canvasSize, cursorScreen, ink } = options;
  if (points.length === 0) {
    return;
  }

  const combine = mode === 'ring-assist' ? 'replace' : dragCombineMode();
  const tracePath = () => {
    tracePoints(context, points, toScreen);
    if (mode === 'polygon' && preview) tracePoints(context, [preview], toScreen, true);
  };

  context.save();
  context.lineJoin = 'round';
  fillDragShape(context, ink, combine, toScreen, tracePath);
  if (mode === 'freehand' && points.length >= 3) {
    // The straight cut a release makes. Drawn from the first point, so its dashes hold still at that end.
    context.save();
    context.globalAlpha = CLOSING_LINE_ALPHA;
    strokeDragLine(context, ink, CLOSING_LINE, () => { tracePoints(context, [points[0]!, points[points.length - 1]!], toScreen); });
    context.restore();
  }
  strokeDragLine(context, ink, DRAG_LINES[combine], tracePath);

  if (mode === 'polygon') {
    const canClose = points.length >= 3 && lassoCloseTargetHit(points[0], preview, toScreen);
    context.lineJoin = 'miter';
    points.forEach((point, index) => {
      drawHandle(context, 'anchor', toScreen(point), ink, index === 0 && canClose ? 'active' : 'rest');
    });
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
  const { toScreen, canvasSize, cursorScreen, ink } = options;
  const mode = dragCombineMode();
  const line = DRAG_LINES[mode];

  context.save();
  context.lineJoin = 'round';
  fillDragShape(context, ink, mode, toScreen, () => {
    [...interaction.segments, interaction.livePath].forEach((run, index) => { tracePoints(context, run, toScreen, index > 0); });
  });
  strokeDragLine(context, ink, line, () => {
    for (const segment of interaction.segments) tracePoints(context, segment, toScreen);
  });
  const traceLive = () => { tracePoints(context, interaction.livePath, toScreen); };
  if (interaction.livePathFallback) {
    // The casing stays solid under a dashed fallback, so neither state fades into the photo.
    context.beginPath();
    traceLive();
    context.lineWidth = 2.25;
    context.strokeStyle = inkCasing(ink, 0.8);
    context.stroke();
    context.setLineDash([4, 4]);
    context.lineWidth = 1.15;
    context.strokeStyle = '#a6a6b0';
    context.stroke();
    context.setLineDash([]);
  } else {
    strokeDragLine(context, ink, line, traceLive);
  }

  const firstAnchor = interaction.anchors[0];
  const canClose = interaction.anchors.length >= 2
    && interaction.cursor
    && lassoCloseTargetHit(firstAnchor, interaction.cursor, toScreen);

  interaction.anchors.forEach((point, index) => {
    drawHandle(context, 'anchor', toScreen(point), ink, index === 0 && canClose ? 'active' : 'rest');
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
