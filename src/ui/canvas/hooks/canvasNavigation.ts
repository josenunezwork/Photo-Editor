/**
 * Moving around the canvas with a wheel, a trackpad or a drag, as pure functions:
 * what device a wheel event came from, what it asks for, how far a pan may go, and
 * the queue that keeps a burst of wheel events to one view change per frame.
 */
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { pinchWheelFactor } from '@/ui/hooks/useNativeWheelRef';

import { normalizeWheelDeltaPx, wheelLooksLikeMouseNotch, wheelSidewaysPan } from './gestureGeometry';

/** One unbroken run of plain wheel events, from the first until the wheel rests. */
export interface WheelRun {
  readonly device: 'trackpad' | 'wheel';
  readonly at: number;
}

/** `glide`: one notch of a mouse wheel, a jump the eye needs to follow. Fingers already move in small steps. */
export type WheelStep = { readonly glide?: boolean } & (
  | { readonly kind: 'pan'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'zoom'; readonly factor: number; readonly x: number; readonly y: number });

type WheelInput = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'timeStamp' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

/** A run ends once the wheel has been still this long; a trackpad's glide sends events far closer together. */
const WHEEL_RUN_GAP_MS = 250;
/** Smallest first delta read as a mouse notch. A two-finger swipe starts slowly and grows. */
const NOTCH_MIN_PX = 50;
/** How much of the photo a pan always leaves inside the canvas. */
const PAN_KEEP_PX = 64;

/**
 * The run this event belongs to. The browser does not name the device, so the first event decides and the rest of
 * the run keeps it: a fast swipe reaches notch-sized deltas midway, and re-deciding there would turn a pan into a
 * zoom under the fingers. A trackpad starts with small whole pixels, or moves on both axes. A mouse sends lines, a
 * big step, or the fractional step macOS makes of a slow notch (4.0002).
 */
export function nextWheelRun(event: Pick<WheelInput, 'deltaX' | 'deltaY' | 'deltaMode' | 'timeStamp'>, previous: WheelRun | null): WheelRun | null {
  // Read before the deltas: Firefox reports a notch in lines only to a page that asks for the unit first.
  const inPixels = event.deltaMode === 0;
  const { deltaX, deltaY } = event;
  if (deltaX === 0 && deltaY === 0) return previous;
  if (previous && event.timeStamp - previous.at < WHEEL_RUN_GAP_MS) return { device: previous.device, at: event.timeStamp };
  const small = Math.max(Math.abs(deltaX), Math.abs(deltaY)) < NOTCH_MIN_PX;
  const fingers = (deltaX !== 0 && deltaY !== 0) || (Number.isInteger(deltaX) && Number.isInteger(deltaY));
  return { device: inPixels && small && fingers ? 'trackpad' : 'wheel', at: event.timeStamp };
}

/**
 * What a wheel event asks of the view, or null for nothing. Two fingers on a trackpad slide the photo, as they do
 * everywhere else on a desktop; a mouse wheel zooms at the pointer; a pinch, or any wheel held with Ctrl, Cmd or
 * Alt, always zooms; Shift always slides sideways.
 */
export function wheelStep(event: WheelInput, run: WheelRun | null, point: { x: number; y: number }, page: { width: number; height: number }): WheelStep | null {
  // Lines and pages become pixels here, and this reads the unit before the deltas (see nextWheelRun).
  const { deltaX, deltaY } = normalizeWheelDeltaPx(event, page);
  const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
  if (!modified && run?.device === 'trackpad') return deltaX || deltaY ? { kind: 'pan', dx: -deltaX, dy: -deltaY } : null;
  const glide = (!modified && run?.device === 'wheel') || wheelLooksLikeMouseNotch(event)
    || wheelLooksLikeMouseNotch({ deltaY: event.deltaX });
  const sideways = wheelSidewaysPan({ deltaX, deltaY, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
  if (sideways !== null) return sideways ? { kind: 'pan', dx: -sideways, dy: 0, glide } : null;
  if (deltaY === 0) return null;
  const factor = event.ctrlKey && !wheelLooksLikeMouseNotch(event) ? pinchWheelFactor(deltaY) : Math.exp(-deltaY * 0.0015);
  return { kind: 'zoom', factor, x: point.x, y: point.y, glide };
}

/** Adds a step to the ones waiting for the next frame; steps of one kind at one point become a single step. */
export function queueWheelStep(queue: readonly WheelStep[], step: WheelStep): WheelStep[] {
  const last = queue.at(-1);
  if (last?.kind === 'pan' && step.kind === 'pan') {
    return [...queue.slice(0, -1), { ...step, dx: last.dx + step.dx, dy: last.dy + step.dy }];
  }
  if (last?.kind === 'zoom' && step.kind === 'zoom' && last.x === step.x && last.y === step.y) {
    return [...queue.slice(0, -1), { ...step, factor: last.factor * step.factor }];
  }
  return [...queue, step];
}

function axisPan(current: number, next: number, box: number, size: number): number {
  const keep = Math.min(PAN_KEEP_PX, size);
  // A zoom at the pointer may already have put the photo further out. A pan must not yank it back, only go no further.
  return Math.max(Math.min(current, keep - size), Math.min(Math.max(current, box - keep), next));
}

/** Where a pan to `next` may land: a flick or a long drag cannot lose the photo past the canvas edge. */
export function panWithinReach(
  current: Viewport,
  next: { panX: number; panY: number },
  document: { width: number; height: number },
  canvas: CanvasSize,
): { panX: number; panY: number } {
  if (!(canvas.width > PAN_KEEP_PX) || !(canvas.height > PAN_KEEP_PX)) return { panX: next.panX, panY: next.panY };
  return {
    panX: axisPan(current.panX, next.panX, canvas.width, document.width * current.zoom),
    panY: axisPan(current.panY, next.panY, canvas.height, document.height * current.zoom),
  };
}
