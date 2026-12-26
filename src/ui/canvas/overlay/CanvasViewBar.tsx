import { lazy, memo, Suspense, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { ChevronDown, Columns2, Map as MapIcon, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { clsx } from 'clsx';

import { effectComparisonControlMeta } from '@/lib/effect/effectComparison';
import { openedPhotoOf } from '@/lib/effect/openedPhoto';
import { ariaKeyShortcut, SHORTCUTS } from '@/lib/shell/keymap';
import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { formatZoomPercent, VIEWPORT_ZOOM_MAX, VIEWPORT_ZOOM_MIN, viewportActualSizeButtonLabel, viewportZoomActionLabel, viewportZoomActionTooltip, viewportZoomInputMeta, ZOOM_PERCENT_MAX, ZOOM_PERCENT_MIN, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { useEditorStore } from '@/state/editorStore';
import { useArrivingPhotoView } from '@/ui/canvas/arrivingPhotoView';
import { useShallow } from 'zustand/react/shallow';
import { fillViewport, hasMeasuredCanvas } from '@/state/slices/viewportSlice';
import { useStableHandlers } from '@/ui/hooks/useStableHandlers';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { useViewportZoomDraft } from '@/ui/hooks/useViewportZoomDraft';

import { VIEW_BAR_BOTTOM_INSET_STYLE, VIEW_BAR_NOTE_CLASS, VIEW_BAR_NOTE_STYLE, VIEW_BAR_WIDTH_VARIABLE } from './canvasCornerSeats';
import { CanvasGuideWorkflowLauncher } from './CanvasGuideWorkflowLauncher';
import { useCanvasNavigator } from './useCanvasNavigator';
import { useZoomScrub } from './useZoomScrub';

/**
 * The canvas's bottom-right view bar: the navigator, zoom out, the zoom figure and its presets, zoom in, Fit,
 * 100 %, Compare and Guides. Rulers and the pixel grid live in the View menu.
 *
 * View values arrive through store selectors, and while another photo is on its way they are that photo's. `useViewportZoomDraft` owns
 * edited input lifetimes without capturing pan or replaying an older zoom.
 * CanvasView supplies a live, read-only check of pointer and preview ownership
 * for the optional guide workspace. The bar's own zoom shows in its field, so it
 * calls no transient readout; that chip is for zoom made away from the bar.
 *
 * Memoised, with plain-value selectors and memoised buttons: CanvasView
 * re-renders on every layer, tool and document change, and each re-render of
 * the bar re-rendered nine tooltip trees (~150 components). Now a zoom step
 * re-renders the bar and its zoom field, and nothing else here.
 */
export interface CanvasViewBarProps {
  readonly guideEditIsActive: () => boolean;
}

/**
 * A pressed view toggle (Compare) is the tinted accent
 * surface, not the icon button's shared active slab with its blue edge: on a
 * floating bar over a photo that slab reads as a second selection.
 */
const PRESSED_VIEW_TOGGLE_CLASS = '!border-transparent !bg-accent-surface !text-primary !shadow-none';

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
    let frame = 0;
    // On the next frame: what makes room for the bar is observed too, and a width set in here would resize it within
    // the same round, which the browser reports as a layout loop.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(publish);
    });
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      root.style.removeProperty(VIEW_BAR_WIDTH_VARIABLE);
    };
  }, []);

  return barRef;
}

/** One view-bar icon button, memoised on plain props and a stable `onClick`. */
const ViewBarButton = memo(function ViewBarButton({
  active, className, disabled, icon: Icon, keyShortcut, label, onClick, tooltip,
}: {
  active?: boolean;
  className: string;
  disabled: boolean;
  icon: LucideIcon;
  keyShortcut?: string;
  label: string;
  onClick: () => void;
  tooltip: ReactNode;
}) {
  return (
    <TooltipIconButton active={active} aria-keyshortcuts={keyShortcut} className={className} disabled={disabled} label={label} letterKeys onClick={onClick} side="top" size="sm" tooltip={tooltip}>
      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
    </TooltipIconButton>
  );
});

/**
 * The two zooms worth a press of their own, as words: an icon for Fit read as full screen, and `100%` needs no guess.
 * The one the photo is at now carries the strong ink.
 */
const ViewBarZoomButton = memo(function ViewBarZoomButton({ children, current, disabled, keyShortcut, label, onClick, tooltip }: {
  children: string;
  current: boolean;
  disabled: boolean;
  keyShortcut?: string;
  label: string;
  onClick: () => void;
  tooltip: ReactNode;
}) {
  // A disabled native button opens no tooltip (no pointer events, no focus), so the unavailable
  // state is aria-disabled on the same focusable button, as Guides does beside it.
  return (
    <Tooltip content={tooltip} side="top">
      <button
        aria-disabled={disabled || undefined}
        aria-keyshortcuts={keyShortcut}
        aria-label={label}
        className={clsx(
          'btn btn-ghost focus-ring mo-press numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium [@media(pointer:coarse)]:h-11 transition-colors duration-150 ease-pro',
          disabled ? 'cursor-default text-[var(--button-disabled-text)] hover:bg-transparent hover:text-[var(--button-disabled-text)]'
            : 'hover:bg-button-fill hover:text-primary',
          !disabled && (current ? 'text-primary' : 'text-secondary'),
        )}
        onClick={disabled ? undefined : onClick}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
});

const ZOOM_PRESETS_LABEL = 'Zoom presets';

function fillCanvas() {
  const { canvasSize, document, setViewport } = useEditorStore.getState();
  if (document && hasMeasuredCanvas(canvasSize)) setViewport(fillViewport(document, canvasSize));
}

function glideTo(change: () => unknown) {
  return () => glideViewportChange(useEditorStore.getState, change);
}

function zoomToSelection() {
  const { canvasSize, document, setViewport } = useEditorStore.getState();
  const bounds = document?.selection?.bounds;
  const next = document && bounds
    ? navigatorFitRectViewport(bounds, document.width, document.height, canvasSize.width, canvasSize.height) : null;
  if (next) setViewport(next);
}

/** Which named zoom the photo is at: Fit while the view follows the window, Fill, or a whole percent. */
function zoomMark({ canvasSize, document, viewport, viewportFollowsCanvas }: Pick<ReturnType<typeof useEditorStore.getState>, 'canvasSize' | 'document' | 'viewport' | 'viewportFollowsCanvas'>): string {
  if (!document) return '';
  if (viewportFollowsCanvas) return 'Fit';
  if (hasMeasuredCanvas(canvasSize) && Math.abs(fillViewport(document, canvasSize).zoom / viewport.zoom - 1) < 0.001) return 'Fill';
  return `${formatZoomPercent(viewport.zoom)}%`;
}

/** The names and chords are the ones the bar and the View menu already use for the same views. */
function zoomPresetItems(mark: string, hasSelection: boolean): DropdownItem[] {
  return [
    { label: 'Fit', checked: mark === 'Fit', shortcut: SHORTCUTS.fit, onSelect: glideTo(() => useEditorStore.getState().fitToWindow()) },
    { label: 'Fill', checked: mark === 'Fill', onSelect: glideTo(fillCanvas) },
    { label: 'Selection', disabled: !hasSelection, disabledReason: 'Make a selection first', onSelect: glideTo(zoomToSelection) },
    { label: '-' },
    ...[25, 50, 100, 200, 400].map((percent): DropdownItem => {
      const label = `${percent.toString()}%`;
      return {
        label,
        checked: mark === label,
        ...(percent === 100
          ? { shortcut: SHORTCUTS.actualSize, onSelect: glideTo(() => useEditorStore.getState().actualSize()) }
          : { onSelect: glideTo(() => zoomViewportAtCenter(useEditorStore.getState, percent / 100)) }),
      };
    }),
  ];
}

const ZOOM_PRESETS_TRIGGER = (
  <button
    aria-label={ZOOM_PRESETS_LABEL}
    className="btn btn-ghost focus-ring mo-press -ml-0.5 grid h-7 w-5 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary data-[state=open]:bg-button-fill data-[state=open]:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
    type="button"
  >
    <ChevronDown aria-hidden="true" className="h-3 w-3" />
  </button>
);

/** The map appears only when asked for, so its code waits for the first press too. */
const CanvasNavigatorCard = lazy(() => import('./CanvasNavigatorCard'));

const COARSE_BUTTON_CLASS = '[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

/** The bar's own copy: the zoom limits, and the hold-to-peek state built from the published shortcut constant. */
const CANVAS_VIEW_BAR_COPY = {
  /** The camera's limits: the step button that can go no further says so instead of doing nothing. */
  smallestZoom: `Smallest zoom (${ZOOM_PERCENT_MIN.toString()}%)`,
  largestZoom: `Largest zoom (${ZOOM_PERCENT_MAX.toString()}%)`,
  zoomFigure: 'Drag to zoom, click to type, double-click to fit',
  showNavigator: 'Show the navigator',
  hideNavigator: 'Hide the navigator',
  compare: 'Compare',
  peekOpenedLabel: `Compare: show the edited photo again (release ${SHORTCUTS.peekBeforeEffects})`,
  peekOpenedTooltip: `Showing the photo as it was opened. Release ${SHORTCUTS.peekBeforeEffects} to see your edits again.`,
  peekBeforeEffectsLabel: `Compare: show effects again (release ${SHORTCUTS.peekBeforeEffects})`,
  peekBeforeEffectsTooltip: `Showing the photo without effects. Release ${SHORTCUTS.peekBeforeEffects} to see them again.`,
} as const;

export const CanvasViewBar = memo(function CanvasViewBar({ guideEditIsActive }: CanvasViewBarProps) {
  const barRef = usePublishedViewBarWidth();
  const hasDocument = useEditorStore((state) => state.document !== null);
  // Only the strings and flag the Compare button shows, so a layer edit that
  // leaves them alone does not re-render the bar.
  const [comparisonDisabled, comparisonHudLabel, comparisonHudTooltip] = useEditorStore(useShallow((state) => {
    const meta = effectComparisonControlMeta(state.document, state.compareEffectsEnabled, SHORTCUTS.compareEffects);
    return [meta.disabled, meta.hudLabel, meta.hudTooltip] as const;
  }));
  const arriving = useArrivingPhotoView();
  const openZoom = useEditorStore((state) => state.viewport.zoom);
  const zoom = arriving?.viewport.zoom ?? openZoom;
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  const setCompareEffectsPeek = useEditorStore((state) => state.setCompareEffectsPeek);
  const stepViewportZoom = useCallback((direction: ZoomStepDirection) => {
    glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, direction));
  }, []);
  const mark = useEditorStore((state) => zoomMark(arriving ? { ...arriving, canvasSize: state.canvasSize } : state));
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const presets = useMemo(() => zoomPresetItems(mark, hasSelection), [mark, hasSelection]);
  const navigator = useCanvasNavigator();
  const zoomDraft = useViewportZoomDraft({
    disabled: !hasDocument,
    currentValue: formatZoomPercent(zoom),
    parser: 'whole-percent',
    applyPercent: (percent) => zoomViewportAtCenter(useEditorStore.getState, percent / 100),
    onStep: stepViewportZoom,
  });

  const scrub = useZoomScrub(zoomDraft.inputRef);
  const buttons = useStableHandlers({
    navigator: navigator.toggle,
    actualSize: () => glideViewportChange(useEditorStore.getState, actualSize),
    fit: () => glideViewportChange(useEditorStore.getState, fitToWindow),
    compare: () => {
      if (compareEffectsPeek) {
        setCompareEffectsPeek(false);
      } else {
        toggleCompareEffects();
      }
    },
    zoomIn: () => stepViewportZoom('in'),
    zoomOut: () => stepViewportZoom('out'),
  });
  const comparisonActive = compareEffectsEnabled || compareEffectsPeek;
  const peekAsOpened = useEditorStore((state) => openedPhotoOf(state.document?.id) !== null);
  const atSmallestZoom = hasDocument && zoom <= VIEWPORT_ZOOM_MIN;
  const atLargestZoom = hasDocument && zoom >= VIEWPORT_ZOOM_MAX;
  const zoomOutMeta = {
    label: viewportZoomActionLabel('zoom-out', hasDocument),
    tooltip: atSmallestZoom ? CANVAS_VIEW_BAR_COPY.smallestZoom : viewportZoomActionTooltip('zoom-out', hasDocument, SHORTCUTS.zoomOut),
  };
  const zoomInMeta = {
    label: viewportZoomActionLabel('zoom-in', hasDocument),
    tooltip: atLargestZoom ? CANVAS_VIEW_BAR_COPY.largestZoom : viewportZoomActionTooltip('zoom-in', hasDocument, SHORTCUTS.zoomIn),
  };
  const fitMeta = {
    label: viewportZoomActionLabel('fit', hasDocument),
    tooltip: viewportZoomActionTooltip('fit', hasDocument, SHORTCUTS.fit),
  };
  const actualSizeMeta = {
    // WCAG 2.5.3: this control's only visible text is `100%`, so the shared
    // zoom label alone left "click one hundred percent" operating nothing. The
    // name stays on the meta because rule 12's exemption compares the signals
    // the name reads against the signals the tooltip reads.
    label: viewportActualSizeButtonLabel(hasDocument),
    tooltip: viewportZoomActionTooltip('actual-size', hasDocument, SHORTCUTS.actualSize),
  };
  const zoomInputMeta = viewportZoomInputMeta(hasDocument);

  return (
    <>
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
      <ViewBarButton
        active={navigator.shown}
        className={clsx('ml-auto', COARSE_BUTTON_CLASS, navigator.shown && PRESSED_VIEW_TOGGLE_CLASS)}
        disabled={!hasDocument}
        icon={MapIcon}
        label={navigator.shown ? CANVAS_VIEW_BAR_COPY.hideNavigator : CANVAS_VIEW_BAR_COPY.showNavigator}
        onClick={buttons.navigator}
        tooltip={navigator.shown ? CANVAS_VIEW_BAR_COPY.hideNavigator : CANVAS_VIEW_BAR_COPY.showNavigator}
      />
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <ViewBarButton className={COARSE_BUTTON_CLASS} disabled={!hasDocument || atSmallestZoom} icon={ZoomOut} keyShortcut={hasDocument ? ariaKeyShortcut(SHORTCUTS.zoomOut) : undefined} label={zoomOutMeta.label} onClick={buttons.zoomOut} tooltip={zoomOutMeta.tooltip} />
      <Tooltip content={hasDocument ? CANVAS_VIEW_BAR_COPY.zoomFigure : zoomInputMeta.tooltip} side="top">
        <div
          aria-disabled={!hasDocument || undefined}
          aria-label={!hasDocument ? zoomInputMeta.ariaLabel : undefined}
          aria-valuetext={!hasDocument ? '--' : undefined}
          className="focus-ring group/zoom relative h-7 w-[54px] shrink-0 rounded [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:border-0 [@media(pointer:coarse)]:ring-1 [@media(pointer:coarse)]:ring-inset [@media(pointer:coarse)]:ring-border"
          data-scrubbing={scrub.scrubbing || undefined}
          role={!hasDocument ? 'spinbutton' : undefined}
          tabIndex={!hasDocument ? 0 : undefined}
          {...(hasDocument ? scrub.handlers : {})}
        >
          <input
            aria-label={zoomInputMeta.ariaLabel}
            aria-keyshortcuts={hasDocument ? 'ArrowUp ArrowDown' : undefined}
            aria-describedby={zoomDraft.notice ? zoomDraft.noticeId : undefined}
            className="focus-ring numeric h-full w-full rounded bg-transparent pl-1 pr-[18px] text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill group-data-[scrubbing]/zoom:bg-button-fill-hover cursor-ew-resize focus:cursor-text disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent"
            disabled={!hasDocument}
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
            value={hasDocument ? zoomDraft.value : ''}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">
            %
          </span>
        </div>
      </Tooltip>
      {hasDocument ? <Dropdown align="end" items={presets} side="top" trigger={ZOOM_PRESETS_TRIGGER} triggerTooltip={ZOOM_PRESETS_LABEL} triggerTooltipSide="top" /> : null}
      <ViewBarButton className={COARSE_BUTTON_CLASS} disabled={!hasDocument || atLargestZoom} icon={ZoomIn} keyShortcut={hasDocument ? ariaKeyShortcut(SHORTCUTS.zoomIn) : undefined} label={zoomInMeta.label} onClick={buttons.zoomIn} tooltip={zoomInMeta.tooltip} />
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <ViewBarZoomButton current={mark === 'Fit'} disabled={!hasDocument} keyShortcut={hasDocument ? ariaKeyShortcut(SHORTCUTS.fit) : undefined} label={fitMeta.label} onClick={buttons.fit} tooltip={fitMeta.tooltip}>Fit</ViewBarZoomButton>
      <ViewBarZoomButton current={mark === '100%'} disabled={!hasDocument} keyShortcut={hasDocument ? ariaKeyShortcut(SHORTCUTS.actualSize) : undefined} label={actualSizeMeta.label} onClick={buttons.actualSize} tooltip={actualSizeMeta.tooltip}>100%</ViewBarZoomButton>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      {/* A photo with no effect has nothing to compare: the dead button waits until one exists. */}
      {hasDocument && comparisonDisabled ? null : (
        <Tooltip content={compareEffectsPeek ? CANVAS_VIEW_BAR_COPY[peekAsOpened ? 'peekOpenedTooltip' : 'peekBeforeEffectsTooltip'] : comparisonHudTooltip} side="top">
          <button
            aria-disabled={comparisonDisabled || undefined}
            aria-keyshortcuts={hasDocument && !compareEffectsPeek ? ariaKeyShortcut(SHORTCUTS.compareEffects) : undefined}
            aria-label={compareEffectsPeek ? CANVAS_VIEW_BAR_COPY[peekAsOpened ? 'peekOpenedLabel' : 'peekBeforeEffectsLabel'] : `${CANVAS_VIEW_BAR_COPY.compare}: ${comparisonHudLabel}`}
            aria-pressed={comparisonActive}
            className={clsx(
              'btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-[12px] font-medium [@media(pointer:coarse)]:h-11 transition-colors duration-150 ease-pro',
              comparisonDisabled
                ? 'cursor-default text-[var(--button-disabled-text)] hover:bg-transparent'
                : comparisonActive
                  ? PRESSED_VIEW_TOGGLE_CLASS
                  : 'text-secondary hover:bg-button-fill hover:text-primary',
            )}
            onClick={comparisonDisabled ? undefined : buttons.compare}
            type="button"
          >
            <Columns2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>{CANVAS_VIEW_BAR_COPY.compare}</span>
          </button>
        </Tooltip>
      )}
      <CanvasGuideWorkflowLauncher hasDocument={hasDocument} editIsActive={guideEditIsActive} />
    </div>
    {navigator.shown ? <Suspense fallback={null}><CanvasNavigatorCard /></Suspense> : null}
    {zoomDraft.notice ? <p className={VIEW_BAR_NOTE_CLASS} id={zoomDraft.noticeId} role="status" style={VIEW_BAR_NOTE_STYLE}>{zoomDraft.notice}</p> : null}
    </>
  );
});
