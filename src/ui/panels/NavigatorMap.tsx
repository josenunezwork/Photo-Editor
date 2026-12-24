import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { heldRenderRevision, isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createOncePerFrame, type OncePerFrame } from '@/lib/platform/oncePerFrame';
import { navigatorViewSummary, type NavigatorPanDirection } from '@/lib/shell/navigator';
import {
  navigatorCenterPan,
  navigatorLookCloser,
  navigatorMapBox,
  navigatorNudgePan,
  navigatorRecenterPan,
  navigatorThumb,
  navigatorViewBox,
  wholePhotoInView,
} from '@/lib/shell/navigatorPanelView';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { inkCasing, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';

import { afterPhotoDrawn } from './afterPhotoDrawn';

/** Twice the drawn size, so the small map is sharp on a retina screen. */
const SAMPLE_MAX_EDGE = 480;
// Keyboard pan step as a fraction of the visible document span along the moved
// axis. Shift takes a larger stride for coarse navigation.
const NUDGE_STEP = 0.1;
const NUDGE_STEP_LARGE = 0.5;
/** Zoom per pixel of wheel travel: one notch of a mouse wheel is about a fifth. */
const WHEEL_ZOOM_RATE = 0.002;

const ARROW_DIRECTIONS: Record<string, NavigatorPanDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

function wholePhotoShown(): boolean {
  const { canvasSize, document, viewport } = useEditorStore.getState();
  return document !== null && wholePhotoInView(document.width, document.height, canvasSize.width, canvasSize.height, viewport);
}

/** With the whole photo in view there is nothing to drag: a press goes to that spot, close up. */
function lookCloserAt(point: { x: number; y: number }, box: { w: number; h: number }): boolean {
  const { canvasSize, document, setViewport, viewport } = useEditorStore.getState();
  if (!document || !wholePhotoShown()) return false;
  const thumb = navigatorThumb(document.width, document.height, box.w, box.h);
  setViewport(navigatorLookCloser(thumb, point.x, point.y, canvasSize.width, canvasSize.height, viewport));
  return true;
}

interface NavigatorMapProps {
  readonly className?: string;
  readonly maxHeight: number;
  readonly maxWidth: number;
  /** A wheel over the map zooms. Off where the map stands in a panel that scrolls. */
  readonly wheelZooms?: boolean;
}

/** The small picture of the whole photo with the part in view framed: drag the frame, press elsewhere to go there. */
export function NavigatorMap({ className = 'rounded', maxHeight, maxWidth, wheelZooms = false }: NavigatorMapProps) {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const revision = useEditorStore((state) => (state.document ? heldRenderRevision(state.document.revision) : null));
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const admittedPointerIdRef = useRef<number | null>(null);
  // Where inside the view rectangle the drag took hold, in minimap pixels from its centre, so the
  // rectangle follows the pointer instead of jumping its centre under it. Zero after a click outside.
  const grabOffsetRef = useRef({ x: 0, y: 0 });
  // A cached sample belongs to the document incarnation and the bridge that rendered it.
  const thumbnailRef = useRef<{ canvas: HTMLCanvasElement; documentId: string; epoch: number; bridge: LayerResourceBridge } | null>(null);
  const box = useMemo(() => navigatorMapBox(documentWidth, documentHeight, maxWidth, maxHeight), [documentWidth, documentHeight, maxWidth, maxHeight]);
  const boxRef = useRef(box);
  boxRef.current = box;
  const summary = navigatorViewSummary(documentWidth, documentHeight, canvasSize.width, canvasSize.height, viewport);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    const box = boxRef.current;
    const targetWidth = Math.round(box.w * dpr);
    const targetHeight = Math.round(box.h * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, box.w, box.h);

    const { document, documentReplacementEpoch, resourceBridge, viewport: currentViewport, canvasSize: currentCanvasSize } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const thumb = navigatorThumb(document.width, document.height, boxRef.current.w, boxRef.current.h);

    if (thumb.scale <= 0) {
      return;
    }

    context.fillStyle = 'rgba(0, 0, 0, 0.4)';
    context.fillRect(thumb.x, thumb.y, thumb.w, thumb.h);

    const thumbnail = thumbnailRef.current;

    if (thumbnail?.documentId === document.id && thumbnail.bridge === resourceBridge && thumbnail.epoch === documentReplacementEpoch) {
      context.imageSmoothingEnabled = true;
      context.drawImage(thumbnail.canvas, thumb.x, thumb.y, thumb.w, thumb.h);
    }

    if (wholePhotoInView(document.width, document.height, currentCanvasSize.width, currentCanvasSize.height, currentViewport)) return;

    // What is out of view goes dim, so the part in view is the picture's one bright place.
    const rect = navigatorViewBox(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
    context.fillStyle = 'rgba(0, 0, 0, 0.55)';
    context.beginPath();
    context.rect(thumb.x, thumb.y, thumb.w, thumb.h);
    context.rect(rect.x, rect.y, rect.w, rect.h);
    context.fill('evenodd');
    const canvasInk = readCanvasInk();
    context.strokeStyle = inkCasing(canvasInk, 0.7);
    context.lineWidth = 3.5;
    const frame = [rect.x + 1, rect.y + 1, Math.max(1, rect.w - 2), Math.max(1, rect.h - 2)] as const;
    context.strokeRect(...frame);
    context.strokeStyle = canvasInk.ink;
    context.lineWidth = 1.5;
    context.strokeRect(...frame);
  }, []);

  useLayoutEffect(() => {
    const thumbnail = thumbnailRef.current;
    if (thumbnail && thumbnail.documentId === documentId && thumbnail.bridge === bridge && thumbnail.epoch === documentEpoch) return;
    thumbnailRef.current = null;
    draw();
  }, [bridge, documentId, documentEpoch, draw]);

  // Re-sample the composite thumbnail when a committed document revision settles.
  useEffect(() => {
    if (!bridge || !documentId) {
      thumbnailRef.current = null;
      draw();
      return undefined;
    }

    // Transient preview ticks stamp negative revisions on every pointer move; hold
    // an existing thumbnail for the same document incarnation so dragging an effect
    // slider does not stall the GL context on a per-frame composite readback.
    const existing = thumbnailRef.current;
    if (
      revision !== null
      && isTransientRenderRevision(revision)
      && existing?.documentId === documentId
      && existing.epoch === documentEpoch
      && existing.bridge === bridge
    ) {
      return undefined;
    }

    let cancelled = false;
    const cancelRead = afterPhotoDrawn(bridge, () => {
      const current = useEditorStore.getState();
      if (cancelled || current.document?.id !== documentId || heldRenderRevision(current.document.revision) !== revision
        || current.documentReplacementEpoch !== documentEpoch || current.resourceBridge !== bridge) {
        return;
      }

      const sample = bridge.captureCompositeSample(SAMPLE_MAX_EDGE);
      const latest = useEditorStore.getState();
      if (cancelled || latest.document !== current.document
        || latest.documentReplacementEpoch !== documentEpoch || latest.resourceBridge !== bridge) return;

      if (sample && sample.width > 0 && sample.height > 0) {
        const source = thumbnailRef.current?.canvas ?? window.document.createElement('canvas');
        source.width = sample.width;
        source.height = sample.height;
        const sourceContext = source.getContext('2d');

        if (sourceContext) {
          const imageData = sourceContext.createImageData(sample.width, sample.height);
          imageData.data.set(sample.data);
          sourceContext.putImageData(imageData, 0, 0);
          thumbnailRef.current = { canvas: source, documentId, epoch: documentEpoch, bridge };
        }
      }

      draw();
    });

    return () => {
      cancelled = true;
      cancelRead();
    };
  }, [bridge, documentId, documentEpoch, revision, draw]);

  // Redraw the viewport rectangle when the view (but not the pixels) changes.
  useEffect(() => {
    draw();
  }, [draw, viewport, canvasSize, documentId, box]);

  /** The pointer in the minimap's logical pixels, normalised through the rendered box at any dock width. */
  const minimapPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * boxRef.current.w,
      y: ((event.clientY - bounds.top) / bounds.height) * boxRef.current.h,
    };
  }, []);

  /** Pans so the view's centre sits under the pointer, less the grab offset. */
  const panToPoint = useCallback((point: { x: number; y: number }, offset: { x: number; y: number }) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const thumb = navigatorThumb(document.width, document.height, boxRef.current.w, boxRef.current.h);
    setViewport(navigatorRecenterPan(thumb, point.x - offset.x, point.y - offset.y, currentCanvasSize.width, currentCanvasSize.height, currentViewport));
  }, []);
  const dragFrameRef = useRef<OncePerFrame | null>(null);
  useEffect(() => () => dragFrameRef.current?.drop(), []);
  /** Each view change re-renders the canvas, so a drag applies one per frame; the release applies the last. */
  const panToPointer = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = minimapPoint(event);
    const offset = grabOffsetRef.current;
    (dragFrameRef.current ??= createOncePerFrame()).run(() => panToPoint(point, offset));
  }, [minimapPoint, panToPoint]);

  /** The view rectangle's centre in minimap pixels, when the pointer is strictly inside the drawn rectangle. */
  const grabOffsetInsideView = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize } = useEditorStore.getState();

    if (!document || currentViewport.zoom <= 0
      || wholePhotoInView(document.width, document.height, currentCanvasSize.width, currentCanvasSize.height, currentViewport)) {
      return null;
    }

    const thumb = navigatorThumb(document.width, document.height, boxRef.current.w, boxRef.current.h);
    const rect = navigatorViewBox(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
    const point = minimapPoint(event);

    if (thumb.scale <= 0 || point.x <= rect.x || point.x >= rect.x + rect.w || point.y <= rect.y || point.y >= rect.y + rect.h) {
      return null;
    }

    // The true view centre, not the drawn rectangle's: a view hanging past the document edge is clipped.
    return {
      x: point.x - (thumb.x + ((currentCanvasSize.width / 2 - currentViewport.panX) / currentViewport.zoom) * thumb.scale),
      y: point.y - (thumb.y + ((currentCanvasSize.height / 2 - currentViewport.panY) / currentViewport.zoom) * thumb.scale),
    };
  }, [minimapPoint]);

  // The view a drag started from, for Escape to put back.
  const dragStartViewRef = useRef<Viewport | null>(null);

  const setCursor = useCallback((cursor: 'grab' | 'grabbing' | 'zoom-in' | '') => {
    if (canvasRef.current) canvasRef.current.style.cursor = cursor;
  }, []);

  const endDrag = useCallback((pointerId: number) => {
    if (admittedPointerIdRef.current === pointerId) {
      dragFrameRef.current?.flush();
      admittedPointerIdRef.current = null;
      dragStartViewRef.current = null;
      grabOffsetRef.current = { x: 0, y: 0 };
      setCursor('');
    }
  }, [setCursor]);

  const fitView = useCallback(() => glideViewportChange(useEditorStore.getState, useEditorStore.getState().fitToWindow), []);
  const lookCloser = useCallback((point: { x: number; y: number }) => lookCloserAt(point, boxRef.current), []);

  // React listens for wheels passively, and an unhandled one would scroll or zoom the page.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !wheelZooms) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const travel = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      zoomViewportAtCenter(useEditorStore.getState, useEditorStore.getState().viewport.zoom * Math.exp(-travel * WHEEL_ZOOM_RATE));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [wheelZooms]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!document) {
      return;
    }

    if (event.key === 'Escape' && dragStartViewRef.current && admittedPointerIdRef.current !== null) {
      event.preventDefault();
      event.stopPropagation();
      // The last move may still wait for its frame; ending the drag would draw it over the restored view.
      dragFrameRef.current?.drop();
      setViewport(dragStartViewRef.current);
      endDrag(admittedPointerIdRef.current);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      setViewport(navigatorCenterPan(document.width, document.height, currentCanvasSize.width, currentCanvasSize.height, currentViewport));
      return;
    }

    const direction = ARROW_DIRECTIONS[event.key];

    if (!direction) {
      return;
    }

    event.preventDefault();
    const fraction = event.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
    setViewport(navigatorNudgePan(document.width, document.height, currentCanvasSize.width, currentCanvasSize.height, currentViewport, direction, fraction));
  }, [endDrag]);

  return (
    <canvas
      aria-label={
        summary.ariaLabel +
        '. Click or drag to move the view; arrow keys pan, Shift+arrow pans faster, Home recenters.'
      }
      // `h-auto` keeps the photo's shape at any rendered width (a dock can be narrower than the map);
      // `minimapPoint` reads the rendered box, so a press lands right at every size.
      className={'focus-ring block h-auto w-full cursor-pointer bg-canvas ' + className}
      style={{ aspectRatio: `${box.w.toString()} / ${box.h.toString()}`, maxWidth: box.w }}
      onKeyDown={handleKeyDown}
      onDoubleClick={fitView}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const admittedPointerId = admittedPointerIdRef.current;
        if (admittedPointerId !== null && event.currentTarget.hasPointerCapture(admittedPointerId)) return;
        admittedPointerIdRef.current = event.pointerId;
        dragStartViewRef.current = useEditorStore.getState().viewport;
        // Inside the rectangle the drag keeps its grip point and a plain click changes nothing;
        // anywhere else the view centres on the click first, so a click still works even if
        // pointer capture is unavailable, and the drag then carries it along.
        const grabbed = grabOffsetInsideView(event);
        grabOffsetRef.current = grabbed ?? { x: 0, y: 0 };
        dragFrameRef.current?.drop();
        if (!grabbed && !lookCloser(minimapPoint(event))) panToPoint(minimapPoint(event), grabOffsetRef.current);
        setCursor('grabbing');

        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Pointer capture is best-effort; click-to-centre already ran.
        }
      }}
      onPointerMove={(event) => {
        if (admittedPointerIdRef.current === event.pointerId) {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) panToPointer(event);
          return;
        }
        // Hovering: an open hand over the rectangle says it can be dragged.
        if (admittedPointerIdRef.current === null && event.pointerType !== 'touch') setCursor(grabOffsetInsideView(event) ? 'grab' : wholePhotoShown() ? 'zoom-in' : '');
      }}
      onPointerLeave={() => { if (admittedPointerIdRef.current === null) setCursor(''); }}
      onPointerUp={(event) => endDrag(event.pointerId)}
      onPointerCancel={(event) => endDrag(event.pointerId)}
      onLostPointerCapture={(event) => endDrag(event.pointerId)}
      ref={canvasRef}
      role="application"
      tabIndex={0}
    />
  );
}
