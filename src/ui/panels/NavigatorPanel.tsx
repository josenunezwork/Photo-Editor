import { useCallback, useId, useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

import { Layers3, Maximize2, Scan, ZoomIn, ZoomOut } from 'lucide-react';

import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import {
  navigatorCenterPan,
  navigatorFitRectViewport,
  navigatorNudgePan,
  navigatorRecenterPan,
  navigatorThumb,
  navigatorViewRect,
  navigatorViewSummary,
  type NavigatorPanDirection,
  type NavigatorRect,
} from '@/lib/shell/navigator';
import { canvasHudZoomActionLabel, canvasHudZoomActionTooltip } from '@/lib/shell/canvasHud';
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
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { sliderPositionToZoom, zoomToSliderPosition } from '@/lib/shell/zoomSlider';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';
import { Slider, Tooltip } from '@/ui/primitives';

import { NavigatorViewMemory } from './NavigatorViewMemory';

const MINIMAP_WIDTH = 240;
const MINIMAP_HEIGHT = 150;
const SAMPLE_MAX_EDGE = 240;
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
const ICON_BUTTON_CLASS = 'focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-control-fill text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-control-fill aria-disabled:hover:text-secondary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
const TEXT_BUTTON_CLASS = 'focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1 rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-control-fill aria-disabled:hover:text-secondary [@media(pointer:coarse)]:min-h-11';
// The view rectangle's fallback when the theme token cannot be read (dark --canvas-ink).
const FALLBACK_ACCENT = '#54a7ff';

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
  const className = TEXT_BUTTON_CLASS;

  // One <button> in both states: swapping elements when availability flips (Cmd+D clears the
  // selection, the active layer becomes a group) would drop keyboard focus to the page body.
  return (
    <Tooltip content={disabled ? reason : tooltip} side="top">
      <button
        aria-describedby={disabled ? reasonId : undefined}
        aria-disabled={disabled ? 'true' : undefined}
        aria-label={label}
        className={className}
        onClick={() => { if (!disabled) onClick(); }}
        type="button"
      >
        {children}
        {disabled ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
      </button>
    </Tooltip>
  );
}

export function NavigatorPanel() {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const selectionBounds = useEditorStore((state) => state.document?.selection?.bounds ?? null);
  const activeLayer = useEditorStore((state) => activeLayerOf(state.document));
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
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
    tooltip: viewportZoomActionTooltip('fit', hasDocument),
  };
  const actualSizeMeta = {
    // Speech input needs the "100%" the button prints (UX7 floating-chrome-3).
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: viewportZoomActionTooltip('actual-size', hasDocument),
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
  const canFitLayer = hasDocument && activeLayer !== null && activeLayer.type !== 'group' && activeLayer.size.w > 0 && activeLayer.size.h > 0;
  const fitSelectionMeta = {
    label: 'Fit view to selection',
    reason: hasDocument ? 'Make a selection first.' : 'Open or create a document first.',
    tooltip: 'Zoom to fit the selection',
  };
  const fitLayerReason = !hasDocument
    ? 'Open or create a document first.'
    : activeLayer === null
      ? 'There is no layer to fit.'
      : activeLayer.type === 'group'
        ? 'Groups have no bounds of their own; pick a layer inside it.'
        : 'This layer is empty.';
  const fitLayerMeta = {
    label: 'Fit view to layer',
    reason: fitLayerReason,
    tooltip: 'Zoom to fit the active layer',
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

    const rect = navigatorViewRect(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
    const accent = window.getComputedStyle(canvas).getPropertyValue('--canvas-ink').trim() || FALLBACK_ACCENT;
    const x = rect.x + 0.75;
    const y = rect.y + 0.75;
    const w = Math.max(1, rect.w - 1.5);
    const h = Math.max(1, rect.h - 1.5);
    // A faint accent wash marks the rectangle as the thing to grab; the soft dark halo behind
    // the accent line keeps it readable on both light and dark images.
    context.globalAlpha = 0.12;
    context.fillStyle = accent;
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.globalAlpha = 1;
    context.shadowColor = 'rgba(0, 0, 0, 0.55)';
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
    const frame = window.requestAnimationFrame(() => {
      const current = useEditorStore.getState();
      if (cancelled || current.document?.id !== documentId || current.document.revision !== revision
        || current.documentReplacementEpoch !== documentEpoch || current.resourceBridge !== bridge) {
        return;
      }

      const sample = bridge.captureCompositeSample(SAMPLE_MAX_EDGE);
      const latest = useEditorStore.getState();
      if (cancelled || latest.document !== current.document || latest.document?.revision !== revision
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
      window.cancelAnimationFrame(frame);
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
  const panToPointer = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const point = minimapPoint(event);
    const offset = grabOffsetRef.current;
    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    setViewport(navigatorRecenterPan(thumb, point.x - offset.x, point.y - offset.y, currentCanvasSize.width, currentCanvasSize.height, currentViewport));
  }, [minimapPoint]);

  /** The view rectangle's centre in minimap pixels, when the pointer is strictly inside the drawn rectangle. */
  const grabOffsetInsideView = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize } = useEditorStore.getState();

    if (!document || currentViewport.zoom <= 0) {
      return null;
    }

    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    const rect = navigatorViewRect(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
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

  const setCursor = useCallback((cursor: 'grab' | 'grabbing' | '') => {
    if (canvasRef.current) canvasRef.current.style.cursor = cursor;
  }, []);

  const endDrag = useCallback((pointerId: number) => {
    if (admittedPointerIdRef.current === pointerId) {
      admittedPointerIdRef.current = null;
      grabOffsetRef.current = { x: 0, y: 0 };
      setCursor('');
    }
  }, [setCursor]);

  const stepZoom = useCallback((direction: ZoomStepDirection) => {
    stepViewportZoomAtCenter(useEditorStore.getState, direction);
  }, []);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!document) {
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
  }, []);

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
      setViewport(nextViewport);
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

    fitTarget(layerDocumentBounds(layer));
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
            className="focus-ring h-auto w-full max-w-[240px] cursor-pointer rounded-floating bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)]"
            onKeyDown={handleKeyDown}
            onDoubleClick={fitToWindow}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              const admittedPointerId = admittedPointerIdRef.current;
              if (admittedPointerId !== null && event.currentTarget.hasPointerCapture(admittedPointerId)) return;
              admittedPointerIdRef.current = event.pointerId;
              // Inside the rectangle the drag keeps its grip point and a plain click changes nothing;
              // anywhere else the view centres on the click first, so a click still works even if
              // pointer capture is unavailable, and the drag then carries it along.
              const grabbed = grabOffsetInsideView(event);
              grabOffsetRef.current = grabbed ?? { x: 0, y: 0 };
              if (!grabbed) panToPointer(event);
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
                onChange={(position) => { zoomViewportAtCenter(useEditorStore.getState, sliderPositionToZoom(position)); }}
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
            <NavigatorIconButton label={fitMeta.label} onClick={fitToWindow} tooltip={fitMeta.tooltip}>
              <Maximize2 aria-hidden="true" className="h-4 w-4" />
            </NavigatorIconButton>
            <Tooltip content={actualSizeMeta.tooltip} side="top">
              <button
                aria-label={actualSizeMeta.label}
                className={TEXT_BUTTON_CLASS + ' h-8 [@media(pointer:coarse)]:h-11'}
                onClick={actualSize}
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
              <Scan aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Selection</span>
            </NavigatorActionButton>
            <NavigatorActionButton
              disabled={!canFitLayer}
              label={fitLayerMeta.label}
              onClick={fitActiveLayer}
              reason={fitLayerMeta.reason}
              tooltip={fitLayerMeta.tooltip}
            >
              <Layers3 aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Layer</span>
            </NavigatorActionButton>
          </div>
          <NavigatorViewMemory />
          {summary ? (
            // Deliberately NOT role="status". Every label here is derived from `viewport`, which a
            // minimap drag, the 0.001-step zoom slider and a held arrow key all rewrite per frame,
            // so a polite live region announced a stream instead of one settled result. The block
            // stays plain readable text, and the same sentence is available on demand as the
            // minimap's accessible name and the zoom slider's value text.
            <div className="grid w-full max-w-[240px] gap-1 rounded-floating bg-control-fill px-2.5 py-2 text-[11px] text-muted">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span>Document</span>
                <span className="numeric truncate text-secondary">{summary.documentLabel}</span>
              </div>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span>Visible</span>
                <span className="numeric truncate text-secondary">{summary.visibleLabel}</span>
              </div>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span>Coverage</span>
                <span className="numeric truncate text-secondary">{summary.coveragePercentLabel}</span>
              </div>
              <div className="numeric truncate text-secondary">{summary.positionLabel}</div>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex h-28 w-full items-center justify-center px-3 text-center text-[11px] text-muted">
          Open a document to navigate it from a minimap.
        </div>
      )}
    </div>
  );
}
