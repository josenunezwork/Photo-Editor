import { useCallback, useLayoutEffect, useRef } from 'react';

import { Columns2, Grid3X3, Maximize2, Ruler, ZoomIn, ZoomOut } from 'lucide-react';
import { clsx } from 'clsx';

import { effectComparisonControlMeta } from '@/lib/effect/effectComparison';
import {
  canvasHudToggleLabel,
  canvasHudToggleTooltip,
  canvasHudZoomActionLabel,
  canvasHudZoomActionTooltip,
  canvasHudZoomInputMeta,
} from '@/lib/shell/canvasHud';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { formatZoomPercent, viewportActualSizeButtonLabel, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';

import { VIEW_BAR_BOTTOM_INSET_STYLE, VIEW_BAR_WIDTH_VARIABLE } from './canvasCornerSeats';
import { CanvasGuideWorkflowLauncher } from './CanvasGuideWorkflowLauncher';

/**
 * The canvas's bottom-right view bar: zoom out, the zoom field, zoom in, Fit,
 * 100 %, Compare, Rulers, Guides and Pixel grid.
 *
 * View values arrive through store selectors. `useViewportZoomDraft` owns
 * edited input lifetimes without capturing pan or replaying an older zoom.
 * CanvasView supplies the transient zoom readout and a live, read-only check
 * of pointer and preview ownership for the optional guide workspace.
 *
 * `React.memo` is deliberately absent: the bar re-rendered with CanvasView
 * before the move and re-renders on its own selectors now, which is strictly
 * less work, and a memo here would add a comparison nobody measured a need for.
 */
export interface CanvasViewBarProps {
  /**
   * Shows the transient zoom percentage over the canvas. CanvasView owns that
   * state and its 700 ms timeout; every caller of it is one of this bar's
   * actions.
   */
  readonly onZoomReadout: (zoom: number) => void;
  readonly guideEditIsActive: () => boolean;
}

/**
 * A pressed view toggle (Compare, Rulers, Pixel grid) is the tinted accent
 * surface, not the icon button's shared active slab with its blue edge: on a
 * floating bar over a photo that slab reads as a second selection.
 */
const PRESSED_VIEW_TOGGLE_CLASS = '!border-transparent !bg-accent-surface !text-primary [&:not(:focus-visible)]:!shadow-none';

/**
 * Publishes the bar's own measured width on the root element, so the bell and
 * the bottom-centre action bar can stand clear of its left end (E2-1). A
 * hidden bar measures 0; unmounting removes the property.
 */
function usePublishedViewBarWidth() {
  const barRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const root = globalThis.document.documentElement;
    if (!bar) return;
    const publish = () => {
      const text = `${Math.ceil(bar.getBoundingClientRect().width).toString()}px`;
      if (root.style.getPropertyValue(VIEW_BAR_WIDTH_VARIABLE) !== text) root.style.setProperty(VIEW_BAR_WIDTH_VARIABLE, text);
    };
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(VIEW_BAR_WIDTH_VARIABLE);
    };
  }, []);

  return barRef;
}

export function CanvasViewBar({ onZoomReadout, guideEditIsActive }: CanvasViewBarProps) {
  const barRef = usePublishedViewBarWidth();
  const document = useEditorStore((state) => state.document);
  const zoom = useEditorStore((state) => state.viewport.zoom);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  const setCompareEffectsPeek = useEditorStore((state) => state.setCompareEffectsPeek);
  const hasDocument = Boolean(document);
  const zoomDraft = useViewportZoomDraft({
    disabled: !document,
    currentValue: formatZoomPercent(zoom),
    parser: 'whole-percent',
    applyPercent: (percent) => zoomViewportAtCenter(useEditorStore.getState, percent / 100),
    onConfirmed: onZoomReadout,
  });

  const stepViewportZoom = useCallback((direction: ZoomStepDirection) => {
    const result = stepViewportZoomAtCenter(useEditorStore.getState, direction);
    if (result.status === 'confirmed') onZoomReadout(result.zoom);
  }, [onZoomReadout]);

  const comparisonMeta = effectComparisonControlMeta(document, compareEffectsEnabled, SHORTCUTS.compareEffects);
  const comparisonActive = compareEffectsEnabled || compareEffectsPeek;
  const zoomOutMeta = {
    label: canvasHudZoomActionLabel('zoom-out', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-out', hasDocument, SHORTCUTS.zoomOut),
  };
  const zoomInMeta = {
    label: canvasHudZoomActionLabel('zoom-in', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-in', hasDocument, SHORTCUTS.zoomIn),
  };
  const fitMeta = {
    label: canvasHudZoomActionLabel('fit', hasDocument),
    tooltip: canvasHudZoomActionTooltip('fit', hasDocument, SHORTCUTS.fit),
  };
  const actualSizeMeta = {
    // WCAG 2.5.3: this control's only visible text is `100%`, so the shared
    // zoom label alone left "click one hundred percent" operating nothing. The
    // name stays on the meta because rule 12's exemption compares the signals
    // the name reads against the signals the tooltip reads.
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: canvasHudZoomActionTooltip('actual-size', hasDocument, SHORTCUTS.actualSize),
  };
  const zoomInputMeta = canvasHudZoomInputMeta(hasDocument);
  const rulersMeta = {
    label: canvasHudToggleLabel('rulers', showRulers, hasDocument),
    tooltip: canvasHudToggleTooltip('rulers', showRulers, SHORTCUTS.showRulers, hasDocument),
  };
  const pixelGridMeta = {
    label: canvasHudToggleLabel('pixel-grid', showPixelGrid, hasDocument),
    tooltip: canvasHudToggleTooltip('pixel-grid', showPixelGrid, SHORTCUTS.showPixelGrid, hasDocument),
  };

  return (
    <div
      className="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-floating p-1 shadow-xl shadow-black/20 ring-1 ring-inset ring-border sm:max-w-[calc(100%-5.25rem)] [@media(min-width:700px)_and_(pointer:coarse)]:gap-0.5"
      // Every interactive control in here carries the product's 44 px coarse
      // floor, byte for byte the strings the crop pair already uses: on a
      // tablet this bar is the only zoom, fit, compare and rulers route
      // there is, and every one of them was 28 px. The two text controls
      // take the height only — their widths are their own readouts.
      //
      // This bottom-right bar stays one row and scrolls horizontally so its
      // height remains a stable seat for the corner controls. Above AppShell's
      // narrow dock breakpoint, coarse pointers use 2 px gaps around the
      // 44 px targets so the complete row fits beside Ask. Narrow screens
      // retain the 4 px spacing of the horizontally scrolling row.
      //
      // Right-aligned by the first control's `ml-auto`, NOT by `justify-end`:
      // a flex container that overflows with `justify-content: flex-end`
      // spills the overflow off its START edge, where no scroll can reach it
      // — at 375 px that hid Zoom out and the zoom field to the left of the
      // viewport. An auto margin gives the same right alignment when there is
      // slack and collapses to zero when there is not, so the row scrolls
      // from its first control.
      data-canvas-bottom-controls="true"
      ref={barRef}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      style={VIEW_BAR_BOTTOM_INSET_STYLE}
    >
      <TooltipIconButton className="ml-auto [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={zoomOutMeta.label} onClick={() => stepViewportZoom('out')} side="bottom" size="sm" tooltip={zoomOutMeta.tooltip}>
        <ZoomOut aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <Tooltip content={zoomInputMeta.tooltip} side="bottom">
        <div
          aria-disabled={!document || undefined}
          aria-label={!document ? zoomInputMeta.ariaLabel : undefined}
          aria-valuetext={!document ? '--' : undefined}
          className="focus-ring relative h-7 w-[58px] shrink-0 rounded [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:border-0 [@media(pointer:coarse)]:ring-1 [@media(pointer:coarse)]:ring-inset [@media(pointer:coarse)]:ring-border"
          role={!document ? 'spinbutton' : undefined}
          tabIndex={!document ? 0 : undefined}
        >
          <input
            aria-label={zoomInputMeta.ariaLabel}
            aria-describedby={zoomDraft.notice ? zoomDraft.noticeId : undefined}
            className="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
            disabled={!document}
            inputMode="decimal"
            onBlur={zoomDraft.onBlur}
            onChange={zoomDraft.onChange}
            onCompositionEnd={zoomDraft.onCompositionEnd}
            onCompositionStart={zoomDraft.onCompositionStart}
            onFocus={zoomDraft.onFocus}
            onKeyDown={zoomDraft.onKeyDown}
            placeholder="--"
            type="text"
            ref={zoomDraft.inputRef}
            value={document ? zoomDraft.value : ''}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">
            %
          </span>
        </div>
      </Tooltip>
      <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={zoomInMeta.label} onClick={() => stepViewportZoom('in')} side="bottom" size="sm" tooltip={zoomInMeta.tooltip}>
        <ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={fitMeta.label} onClick={fitToWindow} side="bottom" size="sm" tooltip={fitMeta.tooltip}>
        <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      {/*
        Actual size wears the Navigator's treatment — the literal `100%` — and
        not an icon. `Scan` already means "fit the selection in view" both in
        the selection HUD a few pixels away and in the Navigator's own
        Selection button, so an icon here made one glyph carry two opposite
        meanings inside one viewport. The percentage is the only label in this
        bar a user does not have to guess.
      */}
      <Tooltip content={actualSizeMeta.tooltip} side="bottom">
        <button
          aria-label={actualSizeMeta.label}
          className="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-secondary [@media(pointer:coarse)]:h-11"
          disabled={!document}
          onClick={() => {
            actualSize();
            onZoomReadout(1);
          }}
          type="button"
        >
          100%
        </button>
      </Tooltip>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <TooltipIconButton
        active={comparisonActive}
        aria-keyshortcuts={compareEffectsPeek ? undefined : SHORTCUTS.compareEffects}
        className={clsx('[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11', comparisonActive && PRESSED_VIEW_TOGGLE_CLASS)}
        disabled={comparisonMeta.disabled}
        label={compareEffectsPeek ? 'Release Before-effects peek' : comparisonMeta.hudLabel}
        onClick={() => {
          if (compareEffectsPeek) {
            setCompareEffectsPeek(false);
          } else {
            toggleCompareEffects();
          }
        }}
        side="bottom"
        size="sm"
        tooltip={compareEffectsPeek
          ? 'Showing Before effects. Release \\ to return to After.'
          : comparisonMeta.hudTooltip}
      >
        <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <TooltipIconButton active={showRulers} className={clsx('[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11', showRulers && PRESSED_VIEW_TOGGLE_CLASS)} disabled={!document} label={rulersMeta.label} onClick={toggleRulers} side="bottom" size="sm" tooltip={rulersMeta.tooltip}>
        <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <CanvasGuideWorkflowLauncher hasDocument={hasDocument} editIsActive={guideEditIsActive} />
      <TooltipIconButton active={showPixelGrid} className={clsx('[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11', showPixelGrid && PRESSED_VIEW_TOGGLE_CLASS)} disabled={!document} label={pixelGridMeta.label} onClick={togglePixelGrid} side="bottom" size="sm" tooltip={pixelGridMeta.tooltip}>
        <Grid3X3 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      {zoomDraft.notice ? <p className="max-w-[220px] shrink-0 truncate text-[11px] text-secondary" id={zoomDraft.noticeId} role="status" title={zoomDraft.notice}>{zoomDraft.notice}</p> : null}
    </div>
  );
}
