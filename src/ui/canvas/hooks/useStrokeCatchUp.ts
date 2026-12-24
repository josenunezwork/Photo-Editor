import { useCallback, useEffect, useRef, type MutableRefObject, type PointerEvent } from 'react';

import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { BrushRingState } from '@/ui/canvas/overlay/brushRingShapes';

/** The part of a pointer event a stroke reads for one sample. */
type StrokeSampleEvent = Pick<PointerEvent<HTMLElement>, 'pointerId' | 'pointerType' | 'pressure' | 'shiftKey'>;

export interface SmoothedStroke {
  readonly pointerId: number;
  /** Where the paint has reached and where the pointer is, in document pixels. */
  readonly at: LocalPoint;
  readonly pointer: LocalPoint;
}

export interface StrokeCatchUpPorts {
  /** The live freehand stroke that Smoothing applies to, if any. */
  readonly stroke: () => SmoothedStroke | null;
  /** Feeds the stroke its last pointer sample again. */
  readonly advance: (event: StrokeSampleEvent, docPoint: LocalPoint) => void;
  readonly smoothing: number;
  readonly zoom: number;
}

const SETTLED_PX = 0.5;

/**
 * Smoothing moves the paint a share of the way to the pointer per pointer event,
 * so with the pointer held still it used to stop short and then jump there in a
 * straight line on release. This keeps the paint coming, a frame at a time, and
 * publishes where it has reached so the overlay can draw the leash. With Smoothing
 * at 0 nothing runs and strokes are unchanged.
 */
export function useStrokeCatchUp(ports: StrokeCatchUpPorts, brushRingStateRef: MutableRefObject<BrushRingState | null>): (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => void {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const runRef = useRef<{ frame: number; moved: boolean; event: StrokeSampleEvent; docPoint: LocalPoint } | null>(null);

  const tick = useCallback(() => {
    const run = runRef.current;
    if (!run) return;
    const { advance, stroke: read, zoom } = portsRef.current;
    let stroke = read();
    if (stroke?.pointerId !== run.event.pointerId) {
      runRef.current = null;
      brushRingStateRef.current = null;
      return;
    }
    if (!run.moved && Math.hypot(stroke.pointer.x - stroke.at.x, stroke.pointer.y - stroke.at.y) * zoom > SETTLED_PX) {
      advance(run.event, run.docPoint);
      stroke = read();
    }
    run.moved = false;
    const shown = brushRingStateRef.current?.trail;
    if (stroke && (shown?.x !== stroke.at.x || shown.y !== stroke.at.y)) brushRingStateRef.current = { adjusting: null, trail: stroke.at };
    run.frame = window.requestAnimationFrame(tick);
  }, [brushRingStateRef]);

  useEffect(() => () => {
    if (runRef.current) window.cancelAnimationFrame(runRef.current.frame);
    runRef.current = null;
  }, []);

  return useCallback((event, docPoint) => {
    if (portsRef.current.smoothing <= 0 || !portsRef.current.stroke()) return;
    // Copied: the browser's in-between points hang off the event itself and must not be painted twice. Shift comes along: without it a repeat would drop the stroke's axis lock.
    const sample = { pointerId: event.pointerId, pointerType: event.pointerType, pressure: event.pressure, shiftKey: event.shiftKey };
    if (runRef.current) Object.assign(runRef.current, { moved: true, event: sample, docPoint });
    else runRef.current = { frame: window.requestAnimationFrame(tick), moved: true, event: sample, docPoint };
  }, [tick]);
}
