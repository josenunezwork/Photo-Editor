import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

export interface RegionNavigationGestureV1 {
  readonly phase: 'start' | 'move' | 'end';
  readonly pointers: readonly Readonly<{ pointerId: number; clientX: number; clientY: number }>[];
}
const noSubscribe = () => () => {};
const noView = () => null;
/** One tint formula for both the whole-plane repaint and the stroke's dirty rect. */
function paintMaskTint(data: Uint8ClampedArray, mask: Uint8Array, width: number, rect: Readonly<{ x: number; y: number; w: number; h: number }>) {
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const index = y * width + x; const offset = index * 4;
      data[offset] = 255; data[offset + 1] = 255; data[offset + 2] = 255;
      data[offset + 3] = Math.round(mask[index]! * 0.35);
    }
  }
}

/** Incidental mask UI only. CP19 places this plane in the document viewport transform. */
export function RegionMaskOverlay({ alpha8, width, height, controller, viewport, onNavigationGesture }: {
  readonly alpha8: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly controller?: RegionReviewControllerV1;
  /** CP19 supplies the same CSS-pixel viewport used by the native canvas. */
  readonly viewport?: Readonly<{ zoom: number; panX: number; panY: number }>;
  readonly onNavigationGesture?: (gesture: RegionNavigationGestureV1) => void;
}) {
  const view = useSyncExternalStore(controller?.subscribe ?? noSubscribe, controller?.getView ?? noView, controller?.getView ?? noView);
  const refining = view?.phase === 'refining';
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The frame already on the canvas, so a live stroke repaints only what it dirtied. */
  const painted = useRef<{
    canvas: HTMLCanvasElement; width: number; height: number;
    image: ImageData; plane: Uint8Array | null; strokeSerial: number | null;
  } | null>(null);
  const pointers = useRef(new Map<number, { pointerId: number; clientX: number; clientY: number }>());
  const navigating = useRef(false);
  const navigationCallback = useRef(onNavigationGesture);
  const keyboardDown = useRef(false);
  const [cursor, setCursor] = useState({ x: Math.floor(width / 2) + 0.5, y: Math.floor(height / 2) + 0.5 });
  const point = (event: ReactPointerEvent<HTMLDivElement>, clip = false) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const validViewport = !viewport || (Number.isFinite(viewport.zoom) && viewport.zoom > 0
      && Number.isFinite(viewport.panX) && Number.isFinite(viewport.panY));
    const x = !validViewport ? NaN : viewport ? (event.clientX - rect.left - viewport.panX) / viewport.zoom : (event.clientX - rect.left) * width / rect.width;
    const y = !validViewport ? NaN : viewport ? (event.clientY - rect.top - viewport.panY) / viewport.zoom : (event.clientY - rect.top) * height / rect.height;
    return { x: clip ? Math.max(0, Math.min(width, x)) : x, y: clip ? Math.max(0, Math.min(height, y)) : y,
      pressure: event.pointerType === 'pen' ? event.pressure : 1 };
  };
  useEffect(() => { navigationCallback.current = onNavigationGesture; }, [onNavigationGesture]);
  useEffect(() => {
    const activePointers = pointers.current;
    return () => {
      const wasNavigating = navigating.current;
      navigating.current = false; keyboardDown.current = false; activePointers.clear();
      painted.current = null;
      controller?.cancelStroke();
      if (wasNavigating) navigationCallback.current?.({ phase: 'end', pointers: [] });
    };
  }, [controller]);
  useEffect(() => {
    if (refining) return;
    keyboardDown.current = false; pointers.current.clear();
    const wasNavigating = navigating.current; navigating.current = false;
    if (wasNavigating) onNavigationGesture?.({ phase: 'end', pointers: [] });
  }, [refining, onNavigationGesture]);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d');
    if (!context) return;
    const refinement = view?.refinement ?? null;
    // Assigning width/height resets the bitmap even when the value is unchanged, so the retained
    // frame only survives while the canvas already carries this grid.
    const retained = painted.current && painted.current.canvas === element
      && painted.current.width === width && painted.current.height === height
      && element.width === width && element.height === height ? painted.current : null;
    const dirty = refinement?.activeStroke ? refinement.strokeBounds : null;
    // Cumulative stroke bounds, never the newest dab: a stroke cannot change the committed plane,
    // so every pixel the gesture has touched since it began — and nothing else — may differ from
    // the frame already painted for the same stroke.
    if (retained && controller && dirty && retained.strokeSerial !== null && retained.strokeSerial === refinement?.strokeSerial) {
      const plane = retained.plane ?? new Uint8Array(width * height);
      retained.plane = plane;
      if (controller.readPreviewRegion(plane, dirty)) {
        paintMaskTint(retained.image.data, plane, width, dirty);
        context.putImageData(retained.image, 0, 0, dirty.x, dirty.y, dirty.w, dirty.h);
        return;
      }
    }
    const mask = controller && view ? controller.getPreviewMask() : alpha8;
    if (!mask || !regionGridIsAdmittedV1(width, height) || mask.length !== width * height) {
      context.clearRect(0, 0, element.width, element.height);
      painted.current = null;
      return;
    }
    if (element.width !== width) element.width = width;
    if (element.height !== height) element.height = height;
    const image = retained?.image ?? context.createImageData(width, height);
    paintMaskTint(image.data, mask, width, { x: 0, y: 0, w: width, h: height });
    context.putImageData(image, 0, 0);
    painted.current = { canvas: element, width, height, image, plane: retained?.plane ?? null,
      strokeSerial: refinement?.activeStroke ? refinement.strokeSerial : null };
  }, [alpha8, controller, view, width, height]);
  return <div className={`absolute inset-0 ${refining ? 'pointer-events-auto touch-none focus-ring' : 'pointer-events-none'}`}
    data-automation-workspace-host="true"
    role={refining ? 'application' : undefined} tabIndex={refining ? 0 : undefined} aria-label={refining ? COPY.keyboardRefinement : undefined}
    onPointerDown={event => {
      if (!refining || !controller) return;
      event.stopPropagation(); event.preventDefault(); event.currentTarget.focus();
      pointers.current.set(event.pointerId, { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      if (pointers.current.size > 1) {
        controller.cancelStroke(); navigating.current = true;
        onNavigationGesture?.({ phase: 'start', pointers: [...pointers.current.values()] }); return;
      }
      if (!navigating.current) {
        const next = point(event);
        if (controller.beginStroke(event.pointerId, next, event.pointerType === 'touch' ? 'touch' : event.pointerType === 'pen' ? 'pen' : 'mouse')) setCursor(next);
      }
    }}
    onPointerMove={event => {
      if (!refining || !controller || !pointers.current.has(event.pointerId)) return;
      event.stopPropagation();
      pointers.current.set(event.pointerId, { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY });
      if (navigating.current) { onNavigationGesture?.({ phase: 'move', pointers: [...pointers.current.values()] }); return; }
      const next = point(event, true); setCursor(next); controller.extendStroke(event.pointerId, next);
    }}
    onPointerUp={event => {
      if (!refining || !controller || !pointers.current.has(event.pointerId)) return;
      event.stopPropagation(); pointers.current.delete(event.pointerId);
      if (!navigating.current) controller.endStroke(event.pointerId);
      else if (!pointers.current.size) { navigating.current = false; onNavigationGesture?.({ phase: 'end', pointers: [] }); }
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }}
    onPointerCancel={event => {
      if (!refining) return;
      event.stopPropagation(); controller?.cancelStroke(); pointers.current.clear();
      if (navigating.current) onNavigationGesture?.({ phase: 'end', pointers: [] }); navigating.current = false;
    }}
    onLostPointerCapture={event => {
      if (!pointers.current.has(event.pointerId)) return;
      controller?.cancelStroke(); pointers.current.clear();
      if (navigating.current) onNavigationGesture?.({ phase: 'end', pointers: [] }); navigating.current = false;
    }}
    onBlur={() => { keyboardDown.current = false; if (refining) controller?.cancelStroke(); }}
    onKeyDown={event => {
      if (!refining || !controller) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); keyboardDown.current = false;
        if (view?.refinement?.activeStroke) controller.cancelStroke(); else controller.cancelRefinement(); return;
      }
      if (event.key.startsWith('Arrow')) {
        event.preventDefault(); event.stopPropagation(); const step = event.shiftKey ? 10 : 1;
        const next = { x: Math.max(0.5, Math.min(width - 0.5, cursor.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0))),
          y: Math.max(0.5, Math.min(height - 0.5, cursor.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0))) };
        setCursor(next); if (keyboardDown.current) controller.extendStroke(-1, { ...next, pressure: 1 }); return;
      }
      if (event.key === ' ') {
        event.preventDefault(); event.stopPropagation();
        if (!keyboardDown.current) keyboardDown.current = controller.beginStroke(-1, { ...cursor, pressure: 1 }, 'keyboard');
      }
    }}
    onKeyUp={event => {
      if (event.key === ' ' && keyboardDown.current) { event.preventDefault(); event.stopPropagation(); keyboardDown.current = false; controller?.endStroke(-1); }
    }}>
    <div className={`pointer-events-none absolute left-0 top-0 ${viewport ? '' : 'h-full w-full'}`}
      style={viewport ? { width, height, transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`, transformOrigin: '0 0' } : undefined}>
      <canvas ref={canvas} role="img" aria-label={COPY.overlay} className="pointer-events-none absolute inset-0 h-full w-full" />
      {refining ? <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`}>
        <circle cx={cursor.x} cy={cursor.y} r={(view?.refinement?.settings.size ?? 1) / 2} fill="none" stroke="white" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={`M${cursor.x - 3} ${cursor.y}h6 M${cursor.x} ${cursor.y - 3}v6`} stroke="black" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg> : null}
    </div>
  </div>;
}
