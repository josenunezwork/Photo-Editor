import { useCallback, useRef, useState } from 'react';

import { Columns2, Grid3X3, Maximize2, Ruler, ZoomIn, ZoomOut } from 'lucide-react';

import { effectComparisonControlMeta } from '@/lib/effect/effectComparison';
import {
  canvasHudToggleLabel,
  canvasHudToggleTooltip,
  canvasHudZoomActionLabel,
  canvasHudZoomActionTooltip,
  canvasHudZoomInputMeta,
} from '@/lib/shell/canvasHud';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { formatZoomPercent, nextZoomPercent, parseZoomPercentInput, viewportActualSizeButtonLabel, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';

import { VIEW_BAR_BOTTOM_INSET_STYLE } from './canvasCornerSeats';

/**
 * The canvas's bottom-right view bar: zoom out, the zoom field, zoom in, Fit,
 * 100 %, Compare, Rulers and Pixel grid.
 *
 * It lived inside `CanvasView.tsx` until 2026-09-15, where four lanes of one
 * round had to edit the same 11,000-line file to touch nine controls. Every
 * value it reads is a store selector (ADR 0068 §4.4: only the bar's own draft
 * state, its ref and its two callbacks moved with it), so it subscribes for
 * itself rather than taking props; the single exception is the zoom readout,
 * which is CanvasView-local state rendered a few lines above the bar and is
 * shown by nothing else.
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
}

export function CanvasViewBar({ onZoomReadout }: CanvasViewBarProps) {
  const document = useEditorStore((state) => state.document);
  const zoom = useEditorStore((state) => state.viewport.zoom);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const zoomTo = useEditorStore((state) => state.zoomTo);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  const setCompareEffectsPeek = useEditorStore((state) => state.setCompareEffectsPeek);
  const skipZoomCommitRef = useRef(false);
  const [zoomDraft, setZoomDraft] = useState<string | null>(null);
  const hasDocument = Boolean(document);
  const currentZoomPercent = formatZoomPercent(zoom);
  const zoomInputValue = zoomDraft ?? currentZoomPercent;

  const stepViewportZoom = useCallback((direction: ZoomStepDirection) => {
    const nextZoom = nextZoomPercent(zoom, direction) / 100;
    zoomTo(nextZoom);
    onZoomReadout(nextZoom);
  }, [onZoomReadout, zoom, zoomTo]);

  const commitZoomDraft = useCallback(() => {
    if (skipZoomCommitRef.current) {
      skipZoomCommitRef.current = false;
      setZoomDraft(null);
      return;
    }

    if (!document) {
      setZoomDraft(null);
      return;
    }

    const nextPercent = parseZoomPercentInput(zoomDraft ?? currentZoomPercent);

    setZoomDraft(null);

    if (nextPercent === null) {
      return;
    }

    const nextZoom = nextPercent / 100;
    zoomTo(nextZoom);
    onZoomReadout(nextZoom);
  }, [currentZoomPercent, document, onZoomReadout, zoomDraft, zoomTo]);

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
      className="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-1 overflow-x-auto rounded border border-border bg-panel p-1 shadow-xl shadow-black/20"
      // Every interactive control in here carries the product's 44 px coarse
      // floor, byte for byte the strings the crop pair already uses: on a
      // tablet this bar is the only zoom, fit, compare and rulers route
      // there is, and every one of them was 28 px. The two text controls
      // take the height only — their widths are their own readouts.
      //
      // The lowest, widest piece of the canvas's own bottom chrome, and the
      // first seat of the bottom-right stack. It stays ONE row at every width
      // and scrolls instead — the crop strip's own shipped answer, which is
      // still in `CanvasView`. Wrapping grew the bar upward past the bell's
      // fixed offset and swallowed Compare at phone width, and it is what
      // makes the seats above it a fixed arithmetic rather than a guess.
      //
      // Right-aligned by the first control's `ml-auto`, NOT by `justify-end`:
      // a flex container that overflows with `justify-content: flex-end`
      // spills the overflow off its START edge, where no scroll can reach it
      // — at 375 px that hid Zoom out and the zoom field to the left of the
      // viewport. An auto margin gives the same right alignment when there is
      // slack and collapses to zero when there is not, so the row scrolls
      // from its first control.
      data-canvas-bottom-controls="true"
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      style={VIEW_BAR_BOTTOM_INSET_STYLE}
    >
      <TooltipIconButton className="ml-auto [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={zoomOutMeta.label} onClick={() => stepViewportZoom('out')} side="top" size="sm" tooltip={zoomOutMeta.tooltip}>
        <ZoomOut aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <Tooltip content={zoomInputMeta.tooltip} side="top">
        <div
          aria-disabled={!document || undefined}
          aria-label={!document ? zoomInputMeta.ariaLabel : undefined}
          aria-valuetext={!document ? '--' : undefined}
          className="focus-ring relative h-7 w-[58px] shrink-0 rounded border border-border bg-input [@media(pointer:coarse)]:h-11"
          role={!document ? 'spinbutton' : undefined}
          tabIndex={!document ? 0 : undefined}
        >
          <input
            aria-label={zoomInputMeta.ariaLabel}
            className="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
            disabled={!document}
            inputMode="decimal"
            onBlur={commitZoomDraft}
            onChange={(event) => setZoomDraft(event.currentTarget.value)}
            onFocus={(event) => {
              setZoomDraft(currentZoomPercent);
              event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }

              if (event.key === 'Escape') {
                event.preventDefault();
                skipZoomCommitRef.current = true;
                setZoomDraft(null);
                event.currentTarget.blur();
              }
            }}
            placeholder="--"
            type="text"
            value={document ? zoomInputValue : ''}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted">
            %
          </span>
        </div>
      </Tooltip>
      <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={zoomInMeta.label} onClick={() => stepViewportZoom('in')} side="top" size="sm" tooltip={zoomInMeta.tooltip}>
        <ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={fitMeta.label} onClick={fitToWindow} side="top" size="sm" tooltip={fitMeta.tooltip}>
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
      <Tooltip content={actualSizeMeta.tooltip} side="top">
        <button
          aria-label={actualSizeMeta.label}
          className="focus-ring numeric h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-input disabled:hover:text-secondary [@media(pointer:coarse)]:h-11"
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
        className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        disabled={comparisonMeta.disabled}
        label={compareEffectsPeek ? 'Release Before-effects peek' : comparisonMeta.hudLabel}
        onClick={() => {
          if (compareEffectsPeek) {
            setCompareEffectsPeek(false);
          } else {
            toggleCompareEffects();
          }
        }}
        side="top"
        size="sm"
        tooltip={compareEffectsPeek
          ? 'Showing Before effects. Release \\ to return to After.'
          : comparisonMeta.hudTooltip}
      >
        <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <TooltipIconButton active={showRulers} className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={rulersMeta.label} onClick={toggleRulers} side="top" size="sm" tooltip={rulersMeta.tooltip}>
        <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      <TooltipIconButton active={showPixelGrid} className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!document} label={pixelGridMeta.label} onClick={togglePixelGrid} side="top" size="sm" tooltip={pixelGridMeta.tooltip}>
        <Grid3X3 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
    </div>
  );
}
