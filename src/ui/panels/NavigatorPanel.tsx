import { useCallback, useId, type ReactNode } from 'react';

import { Map, ZoomIn, ZoomOut } from 'lucide-react';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import {
  navigatorFitRectViewport,
  navigatorViewSummary,
  type NavigatorRect,
} from '@/lib/shell/navigator';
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
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';
import { Slider, Tooltip } from '@/ui/primitives';

import { DockPanelEmpty } from './DockPanelEmpty';
import { NavigatorMap } from './NavigatorMap';
import { NavigatorViewMemory } from './NavigatorViewMemory';

const MINIMAP_WIDTH = 240;
const MINIMAP_HEIGHT = 150;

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
  const hasDocument = useEditorStore((state) => state.document !== null);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const selectionBounds = useEditorStore((state) => state.document?.selection?.bounds ?? null);
  // The reason, not the layer: a slider drag makes a new layer object on every tick.
  const fitLayerState = useEditorStore((state) => layerFitState(activeLayerOf(state.document)));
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

  const fitView = useCallback(() => glideViewportChange(useEditorStore.getState, useEditorStore.getState().fitToWindow), []);
  const showActualSize = useCallback(() => glideViewportChange(useEditorStore.getState, useEditorStore.getState().actualSize), []);

  const stepZoom = useCallback((direction: ZoomStepDirection) => {
    glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, direction));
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
          <NavigatorMap maxHeight={MINIMAP_HEIGHT} maxWidth={MINIMAP_WIDTH} />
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
