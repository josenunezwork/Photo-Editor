/** Everything a brush tool shows at the pointer, or in the middle of the photo while the ring answers a new size off it. */
import { brushInHand, brushRingMetrics, type BrushRingMark } from '@/lib/shell/brushCursorRing';
import type { Document } from '@/model/Document';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import type { BrushTip } from '@/tools/paint/brushTip';
import { mirrorPoints } from '@/tools/paint/symmetry';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  BRUSH_RING_LIGHT, BRUSH_RING_MIN_RADIUS, brushFalloffInk, brushRingCorner, drawBrushFalloff, drawBrushRing, drawBrushSign, drawBrushTip, drawBrushTrail, type BrushRingState,
} from '@/ui/canvas/overlay/brushRingShapes';
import { inkAlpha, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { drawLiquifyRingMarks } from '@/ui/canvas/overlay/overlayPainters';

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface View {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

export interface BrushRingFrame {
  readonly activeTool: ToolId;
  readonly toolOptions: ToolOptionsState;
  /** The image tip in hand, when it has one fixed angle. */
  readonly tip: BrushTip | null;
  readonly document: Pick<Document, 'width' | 'height'>;
  readonly viewport: View;
  readonly toScreen: (point: LocalPoint) => LocalPoint;
  /** The canvas inside the rulers. */
  readonly canvasBox: Box;
  /** Height the floating controls take off the canvas's bottom edge. */
  readonly controlsHeight: number;
  readonly quickMaskActive: boolean;
  readonly foregroundColor: string;
  /** The tool is up and its paint would show in the foreground color: not on a mask, and not during a stroke, which shows itself. */
  readonly hintsPaint: boolean;
  readonly canvasInk: CanvasInk;
  /** Null with the pointer off the canvas. */
  readonly pointer: LocalPoint | null;
  /** A press here would be refused, and a line below the pointer says why. */
  readonly pressBlocked: boolean;
  readonly ringHidden: boolean;
  readonly ringState: BrushRingState | null;
  readonly mark: BrushRingMark;
  readonly answer: BrushRingState['adjusting'];
  readonly answerLevel: number;
  readonly drawPlate: (text: string, anchor: LocalPoint) => void;
}

/** How much of the resize drag's fill a resting brush shows: enough to name the color, not to hide the photo. */
const PAINT_HINT = 0.55;

/** Room a value plate needs beyond its anchor. */
const PLATE_WIDTH = 90;
const PLATE_HEIGHT = 36;
const EDGE_GAP = 16;

/** The middle of the part of the photo on screen; of the canvas when it is scrolled right out of view. */
function visiblePhotoCenter({ width, height }: BrushRingFrame['document'], { panX, panY, zoom }: View, box: Box): LocalPoint {
  const middle = (from: number, to: number, start: number, end: number) => {
    const low = Math.max(from, start);
    const high = Math.min(to, end);
    return low < high ? (low + high) / 2 : (start + end) / 2;
  };
  return {
    x: middle(panX, panX + width * zoom, box.left, box.right),
    y: middle(panY, panY + height * zoom, box.top, box.bottom),
  };
}

export function paintBrushRing(context: CanvasRenderingContext2D, frame: BrushRingFrame): void {
  const { activeTool, toolOptions, document, viewport, canvasBox, canvasInk, quickMaskActive, pointer, mark } = frame;
  const { adjusting: dragging = null, trail = null } = frame.ringState ?? {};
  // A new size or hardness is answered even off the photo or where a press would be refused: it changes the brush, not the photo.
  const adjusting = dragging ?? (frame.answerLevel > 0 ? frame.answer : null);
  const ringHeld = pointer !== null && !frame.pressBlocked;
  if (dragging ? !pointer : frame.ringHidden || !(ringHeld || adjusting)) return;
  // The registry's `brush-cursor` family decides which tools have a ring; this returns null for every other tool.
  const metrics = brushRingMetrics(activeTool, toolOptions, viewport.zoom, frame.tip);
  if (!metrics) return;

  const cursor = pointer ?? visiblePhotoCenter(document, viewport, canvasBox);
  const ringInk = activeTool === 'eraser' ? '#ef4444'
    : activeTool === 'clone' || activeTool === 'heal' || activeTool === 'historyBrush' ? canvasInk.ink : '#ececf0';
  const light = (alpha: number) => inkAlpha(ringInk, alpha);
  const mirrors = !quickMaskActive && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser');
  // Only the answer's light goes out; a ring the pointer holds stays.
  const answerAlpha = dragging ? 1 : frame.answerLevel;
  const ringAlpha = ringHeld ? 1 : answerAlpha;

  const laysPaint = mirrors && activeTool !== 'eraser';
  const hinting = laysPaint && frame.hintsPaint && ringHeld;
  if ((adjusting || hinting) && metrics.outerRadius >= BRUSH_RING_MIN_RADIUS) {
    const paint = laysPaint ? frame.foregroundColor : null;
    // As the answer leaves, its fill sinks to the hint and stays there.
    const strength = Math.max(adjusting ? answerAlpha : 0, hinting ? PAINT_HINT : 0);
    context.globalAlpha = 1;
    if (frame.tip) {
      const degrees = activeTool === 'eraser' ? toolOptions.eraserTipAngle : toolOptions.brushTipAngle;
      drawBrushTip(context, cursor, metrics.outerRadius, frame.tip, degrees, paint ?? BRUSH_RING_LIGHT, 0.4 * strength);
    } else {
      const hardness = brushInHand(activeTool, toolOptions)?.hardness ?? 100;
      drawBrushFalloff(context, cursor, metrics, adjusting ?? { hardness, linear: false }, brushFalloffInk(paint, strength));
    }
  }
  context.globalAlpha = ringAlpha;
  if (trail) drawBrushTrail(context, cursor, frame.toScreen(trail), light);
  // Fainter rings where symmetry will paint too; Quick Mask strokes are never mirrored.
  if (mirrors) {
    const axis = { cx: viewport.panX + document.width * viewport.zoom / 2, cy: viewport.panY + document.height * viewport.zoom / 2 };
    const radial = { mirror: toolOptions.symmetryMirror, segments: toolOptions.symmetrySegments };
    context.globalAlpha = 0.55 * ringAlpha;
    for (const copy of mirrorPoints(cursor, toolOptions.symmetryMode, axis, radial)) {
      drawBrushRing(context, copy, { ...metrics, innerRadius: null }, light);
    }
  }
  context.globalAlpha = ringAlpha;
  drawBrushRing(context, cursor, metrics, light);

  const limit = { right: canvasBox.right - EDGE_GAP, bottom: canvasBox.bottom - Math.max(frame.controlsHeight, EDGE_GAP) };
  if (mark === 'plus' || mark === 'minus') {
    // It sits where the value plate goes, so only one of them shows; a tiny brush keeps it clear of the crosshair.
    if (!adjusting) drawBrushSign(context, brushRingCorner(cursor, Math.max(metrics.outerRadius, 8), 10, limit), mark);
  } else drawLiquifyRingMarks(context, cursor, metrics.outerRadius, mark);
  if (adjusting) {
    context.globalAlpha = answerAlpha;
    const plate = brushRingCorner(cursor, metrics.outerRadius, 0, { right: limit.right - PLATE_WIDTH, bottom: limit.bottom - PLATE_HEIGHT });
    // The refusal's line has the place below the pointer, so the value goes above it.
    const above = pointer !== null && frame.pressBlocked && !dragging;
    frame.drawPlate(adjusting.label, above ? { x: plate.x, y: 2 * cursor.y - plate.y - 50 } : plate);
  }
  context.globalAlpha = 1;
}
