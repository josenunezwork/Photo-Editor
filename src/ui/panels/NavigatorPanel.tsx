import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

import { Copy, Layers3, Maximize2, Scan, ZoomIn, ZoomOut } from 'lucide-react';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import {
  navigatorCenterPan,
  navigatorFitRectViewport,
  navigatorNudgePan,
  navigatorRecenterPan,
  navigatorThumb,
  navigatorViewCopyMeta,
  navigatorViewCopyPayload,
  navigatorViewRect,
  navigatorViewSummary,
  type NavigatorPanDirection,
  type NavigatorRect,
} from '@/lib/shell/navigator';
import { viewportActualSizeButtonLabel, viewportZoomActionLabel, viewportZoomActionTooltip } from '@/lib/shell/viewportZoom';
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { sliderPositionToZoom, zoomToSliderPosition } from '@/lib/shell/zoomSlider';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Slider, Tooltip, TooltipIconButton } from '@/ui/primitives';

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

function NavigatorActionButton({
  children,
  disabled,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  const className = 'focus-ring inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary';

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="top">
        <span
          aria-disabled="true"
          aria-label={label}
          className={className + ' cursor-not-allowed opacity-40 hover:bg-input hover:text-secondary'}
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="top">
      <button aria-label={label} className={className} onClick={onClick} type="button">
        {children}
      </button>
    </Tooltip>
  );
}

export function NavigatorPanel() {
  const actions = useCanvasActions();
  const bridge = useEditorStore((state) => state.resourceBridge);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const documentName = useEditorStore((state) => state.document?.name ?? null);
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
  // A cached sample belongs to the document incarnation and the bridge that rendered it.
  const thumbnailRef = useRef<{ canvas: HTMLCanvasElement; documentId: string; epoch: number; bridge: LayerResourceBridge } | null>(null);
  const summary = hasDocument
    ? navigatorViewSummary(documentWidth, documentHeight, canvasSize.width, canvasSize.height, viewport)
    : null;
  const zoomOutMeta = {
    label: viewportZoomActionLabel('zoom-out', hasDocument),
    tooltip: viewportZoomActionTooltip('zoom-out', hasDocument),
  };
  const zoomInMeta = {
    label: viewportZoomActionLabel('zoom-in', hasDocument),
    tooltip: viewportZoomActionTooltip('zoom-in', hasDocument),
  };
  const fitMeta = {
    label: viewportZoomActionLabel('fit', hasDocument),
    tooltip: viewportZoomActionTooltip('fit', hasDocument),
  };
  const actualSizeMeta = {
    // Speech input needs the "100%" the button prints (UX7 floating-chrome-3).
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: viewportZoomActionTooltip('actual-size', hasDocument),
  };
  const copyMeta = navigatorViewCopyMeta(hasDocument);
  const canFitSelection = hasDocument && selectionBounds !== null;
  const canFitLayer = hasDocument && activeLayer !== null && activeLayer.type !== 'group' && activeLayer.size.w > 0 && activeLayer.size.h > 0;
  const fitSelectionMeta = canFitSelection
    ? {
      label: 'Fit Navigator view to selection',
      tooltip: 'Fit the canvas view to the active selection',
    }
    : {
      label: 'Make a selection to fit Navigator view to selection',
      tooltip: hasDocument ? 'Make a selection before fitting the Navigator view to it.' : 'Open or create a document before fitting the Navigator view to a selection.',
    };
  const fitLayerMeta = canFitLayer
    ? {
      label: 'Fit Navigator view to active layer',
      tooltip: 'Fit the canvas view to the active layer bounds',
    }
    : {
      label: 'Select a non-group layer to fit Navigator view to layer',
      tooltip: hasDocument ? 'Select a raster, text, or adjustment layer before fitting the Navigator view to it.' : 'Open or create a document before fitting the Navigator view to a layer.',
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
    context.strokeStyle = 'rgba(59, 130, 246, 0.95)';
    context.lineWidth = 1.5;
    context.strokeRect(rect.x + 0.75, rect.y + 0.75, Math.max(1, rect.w - 1.5), Math.max(1, rect.h - 1.5));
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

  const recenter = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!canvas || !document) {
      return;
    }

    const bounds = canvas.getBoundingClientRect();
    const minimapX = ((event.clientX - bounds.left) / bounds.width) * MINIMAP_WIDTH;
    const minimapY = ((event.clientY - bounds.top) / bounds.height) * MINIMAP_HEIGHT;
    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    setViewport(navigatorRecenterPan(thumb, minimapX, minimapY, currentCanvasSize.width, currentCanvasSize.height, currentViewport));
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

  const stepZoom = useCallback((direction: 'in' | 'out') => {
    stepViewportZoomAtCenter(useEditorStore.getState, direction);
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

  const copyNavigatorViewSummary = useCallback(() => {
    if (!hasDocument || !documentName) {
      actions?.showToast('Open or create a document before copying Navigator view summary', 'error');
      return;
    }

    const payload = navigatorViewCopyPayload(documentWidth, documentHeight, canvasSize.width, canvasSize.height, viewport, {
      documentName,
    });

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy Navigator view summary.'), 'error');
      });
  }, [actions, canvasSize.height, canvasSize.width, documentHeight, documentName, documentWidth, hasDocument, viewport]);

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
            // the 1.6 aspect the dpr-scaled width/height attributes give it, and recenter()
            // normalises pointer coordinates through getBoundingClientRect(), so the click mapping
            // is exact at any rendered size.
            className="focus-ring h-auto w-full max-w-[240px] cursor-pointer rounded border border-border bg-canvas"
            onKeyDown={handleKeyDown}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              const admittedPointerId = admittedPointerIdRef.current;
              if (admittedPointerId !== null && event.currentTarget.hasPointerCapture(admittedPointerId)) return;
              admittedPointerIdRef.current = event.pointerId;
              // Recenter first so a click still works even if pointer capture is
              // unavailable; capture only enables the optional drag-to-pan.
              recenter(event);

              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // Pointer capture is best-effort; click-to-recenter already ran.
              }
            }}
            onPointerMove={(event) => {
              if (admittedPointerIdRef.current === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
                recenter(event);
              }
            }}
            onPointerUp={(event) => {
              if (admittedPointerIdRef.current === event.pointerId) admittedPointerIdRef.current = null;
            }}
            onPointerCancel={(event) => {
              if (admittedPointerIdRef.current === event.pointerId) admittedPointerIdRef.current = null;
            }}
            onLostPointerCapture={(event) => {
              if (admittedPointerIdRef.current === event.pointerId) admittedPointerIdRef.current = null;
            }}
            ref={canvasRef}
            role="application"
            tabIndex={0}
          />
          <div className="flex w-full max-w-[240px] items-center gap-2">
            <Slider
              ariaLabel="Canvas zoom"
              disabled={!hasDocument}
              disabledTooltip="Open a document to adjust zoom"
              label="Canvas zoom"
              max={1}
              min={0}
              onChange={(position) => { zoomViewportAtCenter(useEditorStore.getState, sliderPositionToZoom(position)); }}
              step={0.001}
              tooltip="Drag to zoom (log scale)"
              value={hasDocument ? zoomToSliderPosition(viewport.zoom) : zoomToSliderPosition(1)}
              valueText={summary?.zoomLabel ?? '—'}
            />
          </div>
          <div className="flex w-full max-w-[240px] items-center justify-between gap-1">
            <TooltipIconButton
              className="border-border bg-input hover:bg-hover"
              label={zoomOutMeta.label}
              onClick={() => stepZoom('out')}
              side="top"
              size="sm"
              tooltip={zoomOutMeta.tooltip}
            >
              <ZoomOut aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
            {/*
              A roleless span is role=generic, where ARIA 1.2 PROHIBITS aria-label — Chromium
              discards the name, so the sentence this readout carried never reached a screen
              reader. StatusBar's shipped answer: hide the abbreviation and put the sentence
              beside it as content, which no role prohibits. The visible text is unchanged.
            */}
            <span className="numeric min-w-[58px] rounded border border-border bg-input px-2 py-1 text-center text-[11px] text-primary">
              <span aria-hidden="true">{summary?.zoomLabel}</span>
              <span className="sr-only">{summary?.ariaLabel}</span>
            </span>
            <TooltipIconButton
              className="border-border bg-input hover:bg-hover"
              label={zoomInMeta.label}
              onClick={() => stepZoom('in')}
              side="top"
              size="sm"
              tooltip={zoomInMeta.tooltip}
            >
              <ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              className="border-border bg-input hover:bg-hover"
              label={fitMeta.label}
              onClick={fitToWindow}
              side="top"
              size="sm"
              tooltip={fitMeta.tooltip}
            >
              <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <Tooltip content={actualSizeMeta.tooltip} side="top">
              <button
                aria-label={actualSizeMeta.label}
                className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={actualSize}
                type="button"
              >
                100%
              </button>
            </Tooltip>
            <TooltipIconButton
              className="border-border bg-input hover:bg-hover"
              label={copyMeta.ariaLabel}
              onClick={copyNavigatorViewSummary}
              side="top"
              size="sm"
              tooltip={copyMeta.tooltip}
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
          </div>
          <div className="grid w-full max-w-[240px] grid-cols-2 gap-1">
            <NavigatorActionButton
              disabled={!canFitSelection}
              label={fitSelectionMeta.label}
              onClick={fitSelection}
              tooltip={fitSelectionMeta.tooltip}
            >
              <Scan aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Selection</span>
            </NavigatorActionButton>
            <NavigatorActionButton
              disabled={!canFitLayer}
              label={fitLayerMeta.label}
              onClick={fitActiveLayer}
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
            // minimap's accessible name and beside the zoom readout.
            <div className="grid w-full max-w-[240px] gap-1 rounded border border-border bg-input px-2 py-1.5 text-[10px] text-muted">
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
                <span className="numeric truncate text-secondary">{summary.coverageLabel}</span>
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
