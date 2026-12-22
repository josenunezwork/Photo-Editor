import type { PointShape, RectShape, SelectionCombineMode } from '@/model/Selection';
import { constrainedRectFromPoints, moveRectWithinBounds } from '@/lib/rect';

interface LocalPoint {
  x: number;
  y: number;
}

function normalizedRect(a: LocalPoint, b: LocalPoint, shiftKey: boolean, altKey: boolean, aspectRatio: number | null = null): RectShape {
  return constrainedRectFromPoints(a, b, { aspectRatio, fromCenter: altKey, square: shiftKey });
}

export type SelectionToolId = 'marquee' | 'lasso' | 'magneticLasso' | 'wand' | 'quickSelect';

export interface SelectionModifierKeys {
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export interface MarqueeGestureState {
  readonly pointerId: number;
  readonly latchedMode: SelectionCombineMode;
  constraintUnlocked: boolean;
}

export interface LassoGestureState {
  readonly pointerId: number | null;
  readonly latchedMode: SelectionCombineMode;
  /** False while the Shift that chose Add at the first point is still held, so it does not also snap the edges. */
  angleUnlocked: boolean;
}

export function isSelectionTool(tool: string): tool is SelectionToolId {
  return tool === 'marquee' || tool === 'lasso' || tool === 'magneticLasso' || tool === 'wand' || tool === 'quickSelect';
}

export function resolveModifierCombineMode(
  keys: SelectionModifierKeys,
  fallback: SelectionCombineMode,
): SelectionCombineMode {
  if (keys.shiftKey && keys.altKey) {
    return 'intersect';
  }
  if (keys.shiftKey) {
    return 'add';
  }
  if (keys.altKey) {
    return 'subtract';
  }
  return fallback;
}

/**
 * With nothing selected every mode starts a new selection. Subtracting from nothing would otherwise
 * leave an all-zero mask, which shows no outline and clips every later edit to nothing.
 */
export function combineModeWithSelection(mode: SelectionCombineMode, hasActiveSelection: boolean): SelectionCombineMode {
  return hasActiveSelection ? mode : 'replace';
}

export function beginMarqueeSelectionGesture(options: {
  readonly pointerId: number;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly defaultMode: SelectionCombineMode;
  readonly hasActiveSelection: boolean;
}): {
  readonly gesture: MarqueeGestureState;
  readonly constrainAspect: boolean;
  readonly fromCenter: boolean;
} {
  const { pointerId, shiftKey, altKey, defaultMode, hasActiveSelection } = options;
  const consumeForCombine = hasActiveSelection && (shiftKey || altKey);
  const latchedMode = consumeForCombine
    ? resolveModifierCombineMode({ shiftKey, altKey }, defaultMode)
    : combineModeWithSelection(defaultMode, hasActiveSelection);

  return {
    gesture: {
      pointerId,
      latchedMode,
      constraintUnlocked: !consumeForCombine,
    },
    constrainAspect: consumeForCombine ? false : shiftKey,
    fromCenter: consumeForCombine ? false : altKey,
  };
}

export function beginLassoSelectionGesture(
  pointerId: number | null,
  shiftKey: boolean,
  altKey: boolean,
  defaultMode: SelectionCombineMode,
  hasActiveSelection: boolean,
): LassoGestureState {
  return {
    pointerId,
    latchedMode: combineModeWithSelection(resolveModifierCombineMode({ shiftKey, altKey }, defaultMode), hasActiveSelection),
    angleUnlocked: !(shiftKey && hasActiveSelection),
  };
}

/** Whether Shift snaps the next Polygon Lasso edge to 45°. Letting go of Shift once unlocks it for the trace. */
export function resolvePolygonAngleLock(gesture: LassoGestureState | null | undefined, shiftKey: boolean): boolean {
  if (gesture && !shiftKey) gesture.angleUnlocked = true;
  return shiftKey && gesture?.angleUnlocked === true;
}

/** `point` moved onto the nearest 45° line through `from`. */
export function snapPointToAngle(from: PointShape, point: PointShape): PointShape {
  const dx = point.x - from.x;
  const dy = point.y - from.y;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const length = dx * Math.cos(angle) + dy * Math.sin(angle);
  return { x: from.x + length * Math.cos(angle), y: from.y + length * Math.sin(angle) };
}

export function peekMarqueeDragConstraints(
  gesture: MarqueeGestureState | null | undefined,
  keys: SelectionModifierKeys,
): { readonly constrainAspect: boolean; readonly fromCenter: boolean } {
  const unlocked = !gesture || gesture.constraintUnlocked || (!keys.shiftKey && !keys.altKey);
  if (!unlocked) {
    return { constrainAspect: false, fromCenter: false };
  }
  return { constrainAspect: keys.shiftKey, fromCenter: keys.altKey };
}

export function resolveMarqueeDragConstraints(
  gesture: MarqueeGestureState | null | undefined,
  keys: SelectionModifierKeys,
): { readonly constrainAspect: boolean; readonly fromCenter: boolean } {
  if (gesture && !gesture.constraintUnlocked && !keys.shiftKey && !keys.altKey) {
    gesture.constraintUnlocked = true;
  }
  return peekMarqueeDragConstraints(gesture, keys);
}

/** Freehand only. Polygon and Magnetic Lasso keep the mode of their first click: the keys mean other things mid-trace. */
export function effectiveLassoCombineMode(
  gesture: LassoGestureState | null | undefined,
  liveKeys: SelectionModifierKeys,
  fallback: SelectionCombineMode,
): SelectionCombineMode {
  if (liveKeys.shiftKey || liveKeys.altKey) {
    return resolveModifierCombineMode(liveKeys, fallback);
  }
  return gesture?.latchedMode ?? fallback;
}

export function stepMarqueeDrag(options: {
  readonly start: LocalPoint;
  readonly current: LocalPoint;
  readonly rect: RectShape;
  readonly dragKind: 'draw' | 'move';
  readonly dragStart: LocalPoint;
  readonly baseRect: RectShape;
  readonly nextDocPoint: LocalPoint;
  readonly spacePressed: boolean;
  readonly constrainAspect: boolean;
  readonly fromCenter: boolean;
  readonly aspectRatio?: number | null;
  readonly documentBounds?: { readonly width: number; readonly height: number } | null;
}): {
  readonly start: LocalPoint;
  readonly current: LocalPoint;
  readonly rect: RectShape;
  readonly dragStart: LocalPoint;
  readonly baseRect: RectShape;
} {
  const {
    start,
    current,
    rect,
    dragKind,
    dragStart,
    baseRect,
    nextDocPoint,
    spacePressed,
    constrainAspect,
    fromCenter,
    aspectRatio,
    documentBounds,
  } = options;

  if (spacePressed) {
    const dx = nextDocPoint.x - current.x;
    const dy = nextDocPoint.y - current.y;
    const nextStart = { x: start.x + dx, y: start.y + dy };
    const shiftedRect = { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h };
    const nextRect = dragKind === 'move' && documentBounds
      ? moveRectWithinBounds(rect, dx, dy, documentBounds)
      : shiftedRect;
    return {
      start: nextStart,
      current: nextDocPoint,
      rect: nextRect,
      dragStart: nextDocPoint,
      baseRect: nextRect,
    };
  }

  if (dragKind === 'move') {
    const dx = nextDocPoint.x - dragStart.x;
    const dy = nextDocPoint.y - dragStart.y;
    const nextRect = documentBounds
      ? moveRectWithinBounds(baseRect, dx, dy, documentBounds)
      : { x: baseRect.x + dx, y: baseRect.y + dy, w: baseRect.w, h: baseRect.h };
    return {
      start,
      current: nextDocPoint,
      rect: nextRect,
      dragStart,
      baseRect,
    };
  }

  const nextRect = normalizedRect(start, nextDocPoint, constrainAspect, fromCenter, aspectRatio);
  return {
    start,
    current: nextDocPoint,
    rect: nextRect,
    dragStart,
    baseRect,
  };
}

function cursorForCombineMode(mode: SelectionCombineMode): string {
  if (mode === 'add') return 'cursor-select-add';
  if (mode === 'subtract') return 'cursor-select-subtract';
  if (mode === 'intersect') return 'cursor-select-intersect';
  return 'cursor-crosshair';
}

export interface SelectionGestureView {
  readonly activeTool: string;
  readonly defaultMode: SelectionCombineMode;
  readonly hasActiveSelection: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly spacePressed: boolean;
  readonly interactionType: string | null;
  readonly lassoMode?: string | null;
  readonly ringArmed?: boolean;
  readonly marqueeGesture?: MarqueeGestureState | null;
  readonly lassoGesture?: LassoGestureState | null;
}

/** The Quick Selection brush adds or subtracts, never intersects; like the others it starts anew with nothing selected. */
export function quickSelectCombineMode(keys: SelectionModifierKeys, stored: 'add' | 'subtract', hasActiveSelection: boolean): SelectionCombineMode {
  return combineModeWithSelection(keys.altKey ? 'subtract' : keys.shiftKey ? 'add' : stored, hasActiveSelection);
}

/**
 * How the shape being drawn, or the next press, combines with the selection. The cursor and the options
 * bar's mode buttons both read this, so they cannot disagree.
 */
export function selectionGestureCombineMode(view: SelectionGestureView): SelectionCombineMode {
  const { defaultMode, hasActiveSelection, interactionType, lassoGesture, lassoMode, marqueeGesture } = view;
  const keys = { shiftKey: view.shiftKey, altKey: view.altKey };
  if (view.activeTool === 'quickSelect') return quickSelectCombineMode(keys, defaultMode === 'subtract' ? 'subtract' : 'add', hasActiveSelection);
  if (interactionType === 'marquee') {
    return marqueeGesture?.latchedMode ?? combineModeWithSelection(defaultMode, hasActiveSelection);
  }
  if (interactionType === 'magneticLasso' || (interactionType === 'lasso' && lassoMode === 'polygon')) {
    return lassoGesture?.latchedMode ?? combineModeWithSelection(defaultMode, hasActiveSelection);
  }
  const mode = interactionType === 'lasso'
    ? effectiveLassoCombineMode(lassoGesture, keys, defaultMode)
    : resolveModifierCombineMode(keys, defaultMode);
  return combineModeWithSelection(mode, hasActiveSelection);
}

export function selectionCursorClass(options: SelectionGestureView): string | null {
  const {
    activeTool,
    hasActiveSelection,
    shiftKey,
    altKey,
    spacePressed,
    interactionType,
    lassoMode,
    ringArmed,
    marqueeGesture,
    lassoGesture,
  } = options;

  if (!isSelectionTool(activeTool)) {
    return null;
  }

  // Space carries a Marquee or a held Lasso outline; between Polygon clicks it still pans.
  if (spacePressed && (interactionType === 'marquee' || (interactionType === 'lasso' && lassoMode !== 'polygon'))) {
    return 'cursor-crop-move';
  }

  if (activeTool === 'lasso' && (lassoMode === 'ring-assist' || (!interactionType && ringArmed))) {
    return spacePressed && !interactionType ? null : 'cursor-crosshair';
  }

  if (interactionType === 'marquee') {
    const constraints = peekMarqueeDragConstraints(marqueeGesture, { shiftKey, altKey });
    if (constraints.constrainAspect) {
      return 'cursor-select-constrain';
    }
    if (constraints.fromCenter) {
      return 'cursor-select-center';
    }
    return cursorForCombineMode(selectionGestureCombineMode(options));
  }

  if (!interactionType && spacePressed) {
    return null;
  }

  if (activeTool === 'marquee' && !hasActiveSelection) {
    if (shiftKey) {
      return 'cursor-select-constrain';
    }
    if (altKey) {
      return 'cursor-select-center';
    }
    return 'cursor-crosshair';
  }

  if (interactionType === 'lasso' && lassoMode === 'polygon' && shiftKey && lassoGesture?.angleUnlocked) {
    return 'cursor-select-constrain';
  }

  return cursorForCombineMode(selectionGestureCombineMode(options));
}

export function selectionBoundsFromPoints(
  points: readonly PointShape[],
  extra?: PointShape | null,
): RectShape | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  if (extra) {
    if (extra.x < minX) minX = extra.x;
    if (extra.y < minY) minY = extra.y;
    if (extra.x > maxX) maxX = extra.x;
    if (extra.y > maxY) maxY = extra.y;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
  };
}
