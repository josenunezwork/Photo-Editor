import { useCallback, useId, useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

import { Map, ZoomIn, ZoomOut } from 'lucide-react';

import { heldRenderRevision, isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import {
  navigatorFitRectViewport,
  navigatorViewSummary,
  type NavigatorPanDirection,
  type NavigatorRect,
} from '@/lib/shell/navigator';
import { navigatorThumb, navigatorRecenterPan, navigatorViewBox, navigatorCenterPan, navigatorNudgePan } from '@/lib/shell/navigatorPanelView';
import { canvasHudZoomActionLabel, canvasHudZoomActionTooltip } from '@/lib/shell/canvasHud';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { SHORTCUTS } from '@/lib/shell/keymap';
import {
  formatZoomPercent,
  VIEWPORT_ZOOM_MAX,
  VIEWPORT_ZOOM_MIN,
  viewportActualSizeButtonLabel,
  viewportZoomActionLabel,
  viewportZoomActionTooltip,
  type ZoomStepDirection,
} from '@/lib/shell/viewportZoom';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { settleSliderZoom, sliderPositionToZoom, zoomToSliderPosition } from '@/lib/shell/zoomSlider';
import { createOncePerFrame, type OncePerFrame } from '@/lib/platform/oncePerFrame';
import type { Viewport } from '@/model/EditorValueTypes';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { inkCasing, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';
import { Slider, Tooltip } from '@/ui/primitives';

import { afterPhotoDrawn } from './afterPhotoDrawn';
import { DockPanelEmpty } from './DockPanelEmpty';
import { NavigatorViewMemory } from './NavigatorViewMemory';

const MINIMAP_WIDTH = 240;
const MINIMAP_HEIGHT = 150;
/** Twice the drawn size, so the small map is sharp on a retina screen. */
const SAMPLE_MAX_EDGE = 480;
// Keyboard pan step as a fraction of the visible document span along the moved
// axis. Shift takes a larger stride for coarse navigation.
const NUDGE_STEP = 0.1;
const NUDGE_STEP_LARGE = 0.5;

const ARROW_DIRECTIONS: Record<string, NavigatorPanDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

// Quiet kit controls: borderless fill, hover fill, 32 px tall (44 px on a coarse pointer).
const ICON_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-button-fill text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
const TEXT_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** One icon button; `disabled` keeps it focusable but inert, like the other Navigator controls. */
function NavigatorIconButton({
  children,
  disabled = false,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} side="top">
      <button
        aria-disabled={disabled ? 'true' : undefined}
        aria-label={label}
        className={ICON_BUTTON_CLASS}
        onClick={() => { if (!disabled) onClick(); }}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Click-to-type zoom percentage: one commit on Enter or blur, ArrowUp/ArrowDown step the zoom. */
function NavigatorZoomRow({ children, onStep, zoom }: { children: ReactNode; onStep: (direction: ZoomStepDirection) => void; zoom: number }) {
  const draft = useViewportZoomDraft({
    disabled: false,
    currentValue: formatZoomPercent(zoom),
    parser: 'whole-percent',
    applyPercent: (percent) => zoomViewportAtCenter(useEditorStore.getState, percent / 100),
    onStep,
  });

  return (
    <div className="flex w-full max-w-[240px] flex-wrap items-center gap-1">
      <Tooltip content="Type a zoom percentage, then press Enter" side="top">
        <div className="relative h-8 w-[68px] shrink-0 [@media(pointer:coarse)]:h-11">
          <input
            aria-describedby={draft.notice ? draft.noticeId : undefined}
            aria-keyshortcuts="ArrowUp ArrowDown"
            aria-label="Zoom percentage"
            className="focus-ring numeric h-full w-full rounded bg-control-fill pl-2 pr-5 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
            inputMode="decimal"
            onBlur={draft.onBlur}
            onChange={draft.onChange}
            onCompositionEnd={draft.onCompositionEnd}
            onCompositionStart={draft.onCompositionStart}
            onFocus={draft.onFocus}
            onKeyDown={draft.onKeyDown}
            ref={draft.inputRef}
            type="text"
            value={draft.value}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span>
        </div>
      </Tooltip>
      <div className="ml-auto flex items-center gap-1">{children}</div>
      {draft.notice ? <p className="basis-full text-[11px] text-secondary" id={draft.noticeId} role="status">{draft.notice}</p> : null}
    </div>
  );
}

function NavigatorActionButton({
  children,
  disabled,
  label,
  onClick,
  reason,
  tooltip,
}: {
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
  reason: string;
  tooltip: string;
}) {
  const reasonId = useId();

  // One <button> in both states: swapping elements when availability flips (Cmd+D clears the
  // selection, the active layer becomes a group) would drop keyboard focus to the page body.
  return (
    <Tooltip content={disabled ? reason : tooltip} side="top">
      <button
        aria-describedby={disabled ? reasonId : undefined}
        aria-disabled={disabled ? 'true' : undefined}
        aria-label={label}
        className={TEXT_BUTTON_CLASS}
        onClick={() => { if (!disabled) onClick(); }}
        type="button"
      >
        {children}
        {disabled ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
      </button>
    </Tooltip>
  );
}

function layerFitState(layer: Layer | null): 'none' | 'group' | 'empty' | 'fits' {
  if (layer === null) return 'none';
  if (layer.type === 'group') return 'group';
  return layer.size.w > 0 && layer.size.h > 0 ? 'fits' : 'empty';
}

export function NavigatorPanel() {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const revision = useEditorStore((state) => (state.document ? heldRenderRevision(state.document.revision) : null));
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const selectionBounds = useEditorStore((state) => state.document?.selection?.bounds ?? null);
  // The reason, not the layer: a slider drag makes a new layer object on every tick.
  const fitLayerState = useEditorStore((state) => layerFitState(activeLayerOf(state.document)));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const admittedPointerIdRef = useRef<number | null>(null);
  // Where inside the view rectangle the drag took hold, in minimap pixels from its centre, so the
  // rectangle follows the pointer instead of jumping its centre under it. Zero after a click outside.
  const grabOffsetRef = useRef({ x: 0, y: 0 });
  // A cached sample belongs to the document incarnation and the bridge that rendered it.
  const thumbnailRef = useRef<{ canvas: HTMLCanvasElement; documentId: string; epoch: number; bridge: LayerResourceBridge } | null>(null);
  const summary = hasDocument
    ? navigatorViewSummary(documentWidth, documentHeight, canvasSize.width, canvasSize.height, viewport)
    : null;
  const fitMeta = {
    label: viewportZoomActionLabel('fit', hasDocument),
    tooltip: viewportZoomActionTooltip('fit', hasDocument, SHORTCUTS.fit),
  };
  const actualSizeMeta = {
    // Speech input needs the "100%" the button prints (UX7 floating-chrome-3).
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: viewportZoomActionTooltip('actual-size', hasDocument, SHORTCUTS.actualSize),
  };
  const zoomOutMeta = {
    label: canvasHudZoomActionLabel('zoom-out', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-out', hasDocument, SHORTCUTS.zoomOut),
  };
  const zoomInMeta = {
    label: canvasHudZoomActionLabel('zoom-in', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-in', hasDocument, SHORTCUTS.zoomIn),
  };
  const canFitSelection = hasDocument && selectionBounds !== null;
  const canFitLayer = hasDocument && fitLayerState === 'fits';
  const fitSelectionMeta = {
    label: 'Fit Selection',
    reason: 'Make a selection first.',
    tooltip: 'Zoom to the selection',
  };
  // Read only while a document is open: without one the whole panel is its empty state.
  const fitLayerReason = fitLayerState === 'none'
    ? 'Select a layer first.'
    : fitLayerState === 'group'
      ? 'Select a layer inside this group.'
      : 'This layer is empty.';
  const fitLayerMeta = {
    label: 'Fit Layer',
    reason: fitLayerReason,
    tooltip: 'Zoom to the active layer',
  };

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
    const targetWidth = Math.round(MINIMAP_WIDTH * dpr);
    const targetHeight = Math.round(MINIMAP_HEIGHT * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);

    const { document, documentReplacementEpoch, resourceBridge, viewport: currentViewport, canvasSize: currentCanvasSize } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);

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

    const rect = navigatorViewBox(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
    const canvasInk = readCanvasInk();
    const accent = canvasInk.ink;
    const x = rect.x + 0.75;
    const y = rect.y + 0.75;
    const w = Math.max(1, rect.w - 1.5);
    const h = Math.max(1, rect.h - 1.5);
    // A faint accent wash marks the rectangle as the thing to grab; the soft halo behind the
    // accent line, white under the light theme's dark ink, keeps it readable on both light and dark images.
    context.globalAlpha = 0.12;
    context.fillStyle = accent;
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.globalAlpha = 1;
    context.shadowColor = canvasInk.light ? inkCasing(canvasInk, 0.9) : 'rgba(0, 0, 0, 0.55)';
    context.shadowBlur = 5 * dpr;
    context.strokeStyle = accent;
    context.lineWidth = 1.5;
    context.strokeRect(x, y, w, h);
    context.shadowColor = 'rgba(0, 0, 0, 0)';
    context.shadowBlur = 0;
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
  }, [draw, viewport, canvasSize, documentId, documentWidth, documentHeight]);

  /** The pointer in the minimap's logical pixels, normalised through the rendered box at any dock width. */
  const minimapPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * MINIMAP_WIDTH,
      y: ((event.clientY - bounds.top) / bounds.height) * MINIMAP_HEIGHT,
    };
  }, []);

  /** Pans so the view's centre sits under the pointer, less the grab offset. */
  const panToPoint = useCallback((point: { x: number; y: number }, offset: { x: number; y: number }) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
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

    if (!document || currentViewport.zoom <= 0) {
      return null;
    }

    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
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

  const setCursor = useCallback((cursor: 'grab' | 'grabbing' | '') => {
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
  const showActualSize = useCallback(() => glideViewportChange(useEditorStore.getState, useEditorStore.getState().actualSize), []);

  const stepZoom = useCallback((direction: ZoomStepDirection) => {
    glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, direction));
  }, []);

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

  const fitTarget = useCallback((target: NavigatorRect | null) => {
    const { canvasSize: currentCanvasSize, document, setViewport } = useEditorStore.getState();

    if (!document || !target) {
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      target,
      document.width,
      document.height,
      currentCanvasSize.width,
      currentCanvasSize.height,
    );

    if (nextViewport) {
      glideViewportChange(useEditorStore.getState, () => setViewport(nextViewport));
    }
  }, []);

  const fitSelection = useCallback(() => {
    fitTarget(useEditorStore.getState().document?.selection?.bounds ?? null);
  }, [fitTarget]);

  const fitActiveLayer = useCallback(() => {
    const layer = activeLayerOf(useEditorStore.getState().document);

    if (!layer || layer.type === 'group') {
      return;
    }

    fitTarget(layerContentBounds(layer));
  }, [fitTarget]);

  return (
    <div className="flex flex-col items-center gap-2 p-2">
      {hasDocument ? (
        <>
          <canvas
            aria-label={
              (summary?.ariaLabel ?? 'Navigator minimap') +
              '. Click or drag to recenter the view; arrow keys pan, Shift+arrow pans faster, Home recenters.'
            }
            // MINIMAP_WIDTH/MINIMAP_HEIGHT stay the logical drawing units; the element itself is
            // fluid so it fits a dock dragged to its 240 px minimum (where 8 px of padding a side
            // used to clip a fixed 240 px canvas) and grows to the 420 px maximum. `h-auto` keeps
            // the 1.6 aspect the dpr-scaled width/height attributes give it, and minimapPoint()
            // normalises pointer coordinates through getBoundingClientRect(), so the click mapping
            // is exact at any rendered size.
            className="focus-ring h-auto w-full max-w-[240px] cursor-pointer rounded-floating bg-canvas"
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
              if (!grabbed) panToPoint(minimapPoint(event), grabOffsetRef.current);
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
              if (admittedPointerIdRef.current === null && event.pointerType !== 'touch') setCursor(grabOffsetInsideView(event) ? 'grab' : '');
            }}
            onPointerLeave={() => { if (admittedPointerIdRef.current === null) setCursor(''); }}
            onPointerUp={(event) => endDrag(event.pointerId)}
            onPointerCancel={(event) => endDrag(event.pointerId)}
            onLostPointerCapture={(event) => endDrag(event.pointerId)}
            ref={canvasRef}
            role="application"
            tabIndex={0}
          />
          {summary ? (
            // Deliberately NOT role="status". Every label here is derived from `viewport`, which a
            // minimap drag, the 0.001-step zoom slider and a held arrow key all rewrite per frame,
            // so a polite live region announced a stream instead of one settled result. The line
            // stays plain text, and the full sentence, position included, is available on demand as
            // the minimap's accessible name and the zoom slider's value text.
            <p className="numeric w-full max-w-[240px] truncate text-center text-[11px] text-muted" data-navigator-showing="true">
              {summary.visibleLabel === summary.documentLabel
                ? 'Whole photo · ' + summary.documentLabel
                : summary.visibleLabel + ' of ' + summary.documentLabel}
            </p>
          ) : null}
          <div className="flex w-full max-w-[240px] items-center gap-1">
            <NavigatorIconButton
              disabled={viewport.zoom <= VIEWPORT_ZOOM_MIN}
              label={zoomOutMeta.label}
              onClick={() => stepZoom('out')}
              tooltip={zoomOutMeta.tooltip}
            >
              <ZoomOut aria-hidden="true" className="h-4 w-4" />
            </NavigatorIconButton>
            <div className="min-w-0 flex-1">
              <Slider
                ariaLabel="Canvas zoom"
                label="Canvas zoom"
                max={1}
                min={0}
                onChange={(position) => { zoomViewportAtCenter(useEditorStore.getState, settleSliderZoom(useEditorStore.getState().viewport.zoom, sliderPositionToZoom(position))); }}
                step={0.001}
                tooltip="Drag to zoom in or out"
                value={zoomToSliderPosition(viewport.zoom)}
                // The typed percent below is the visible readout; the full view sentence the old
                // readout box carried for screen readers rides on the slider.
                valueText={summary?.ariaLabel ?? '—'}
              />
            </div>
            <NavigatorIconButton
              disabled={viewport.zoom >= VIEWPORT_ZOOM_MAX}
              label={zoomInMeta.label}
              onClick={() => stepZoom('in')}
              tooltip={zoomInMeta.tooltip}
            >
              <ZoomIn aria-hidden="true" className="h-4 w-4" />
            </NavigatorIconButton>
          </div>
          <NavigatorZoomRow onStep={stepZoom} zoom={viewport.zoom}>
            <Tooltip content={fitMeta.tooltip} side="top">
              <button
                aria-label={fitMeta.label}
                className={TEXT_BUTTON_CLASS + ' h-8 [@media(pointer:coarse)]:h-11'}
                onClick={fitView}
                type="button"
              >
                Fit
              </button>
            </Tooltip>
            <Tooltip content={actualSizeMeta.tooltip} side="top">
              <button
                aria-label={actualSizeMeta.label}
                className={TEXT_BUTTON_CLASS + ' h-8 [@media(pointer:coarse)]:h-11'}
                onClick={showActualSize}
                type="button"
              >
                100%
              </button>
            </Tooltip>
          </NavigatorZoomRow>
          <div className="grid w-full max-w-[240px] grid-cols-2 gap-1">
            <NavigatorActionButton
              disabled={!canFitSelection}
              label={fitSelectionMeta.label}
              onClick={fitSelection}
              reason={fitSelectionMeta.reason}
              tooltip={fitSelectionMeta.tooltip}
            >
              <span className="truncate">{fitSelectionMeta.label}</span>
            </NavigatorActionButton>
            <NavigatorActionButton
              disabled={!canFitLayer}
              label={fitLayerMeta.label}
              onClick={fitActiveLayer}
              reason={fitLayerMeta.reason}
              tooltip={fitLayerMeta.tooltip}
            >
              <span className="truncate">{fitLayerMeta.label}</span>
            </NavigatorActionButton>
          </div>
          <NavigatorViewMemory />
        </>
      ) : (
        <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.navigatorPhotoBody} icon={Map} title={FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle} />
      )}
    </div>
  );
}
