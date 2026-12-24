import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { Lightbulb, MoreHorizontal, X } from 'lucide-react';
import { clsx } from 'clsx';

import { AskMark } from '@/ui/primitives/AskMark';

import {
  CONTEXTUAL_ACTION_BAR_MAX_ITEMS,
  CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS,
  contextualActionBarDisclosureMeta,
  contextualActionBarItemMetas,
  contextualActionBarMoreActionsMeta,
  type ContextualActionBarAskMeta,
} from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { leaveGhost, MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS } from './canvasCornerSeats';

export const CONTEXTUAL_ACTION_BAR_PORTAL_ID = 'contextual-action-bar-portal';

interface ContextualActionBarProps {
  /** The Ask slot's copy, or `null` where this build or state offers no Ask entry. */
  ask?: ContextualActionBarAskMeta | null;
  collapsed: boolean;
  commandCount: number;
  onAsk?: () => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onMoreActions: () => void;
  /**
   * Audition a previewable suggestion on the canvas (render-only, no History),
   * or end the audition with `null`. Called only for suggestions that carry a
   * `preview`, after the pointer or focus has rested for the Looks list's delay.
   */
  onPreview?: (suggestion: ContextualCommandSuggestion | null) => void;
  onRun: (suggestion: ContextualCommandSuggestion) => void;
  suggestions: readonly ContextualCommandSuggestion[];
}

/*
  Where the strip sits, in both disclosure states, is the canvas's
  bottom-centre action seat — so the string lives with the other seats in
  `canvasCornerSeats.ts`, which is also where the reasoning for each term of it
  is written down. Fit measures this row in both disclosure states so hiding
  or showing the suggestions leaves the photo in place.

  E2-1: one 36 px floating bar of 28 px ghost buttons, each as wide as its
  label. The first suggestion carries primary text; "Ask…" is the one coral
  item; "More" and a ghost close end the row. Shortcuts live in the tooltips.
*/
const GHOST_BUTTON_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11';

/** The strip rises into its seat. In CSS, so it plays again when the instant-effect pill hands the seat back. */
const ARRIVE_CLASS = '[animation:mo-reveal_var(--mo-enter)_var(--ease-out)_backwards]';
/** Shorter than one frame: development StrictMode runs every cleanup once at mount, before the strip was drawn. */
const DRAWN_MS = 16;
/** After one suggestion has shown itself, its neighbours answer at once for this long. */
const PREVIEW_WARM_MS = 600;
/** Two presses this close in time and place are one double-click. */
const DOUBLE_PRESS_MS = 500;
const DOUBLE_PRESS_PX = 5;

export function ContextualActionBar({
  ask = null,
  collapsed,
  commandCount,
  onAsk,
  onCollapsedChange,
  onMoreActions,
  onPreview,
  onRun,
  suggestions,
}: ContextualActionBarProps) {
  const collapsedDisclosureRef = useRef<HTMLButtonElement>(null);
  const expandedDisclosureRef = useRef<HTMLButtonElement>(null);
  const previousCollapsedRef = useRef(collapsed);
  const seatRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const drawnTextRef = useRef(new WeakMap<Element, string>());
  const lastPressRef = useRef<{ button: Element | null; time: number; x: number; y: number } | null>(null);
  const [fit, setFit] = useState({ count: CONTEXTUAL_ACTION_BAR_MAX_ITEMS, shortAsk: false });
  const askShown = ask !== null && onAsk !== undefined;
  const askShortens = askShown && ask.label !== ask.shortLabel;
  const stepMetas = contextualActionBarItemMetas(suggestions);
  const actionMetas = stepMetas.slice(0, CONTEXTUAL_ACTION_BAR_MAX_ITEMS);
  const shownMetas = actionMetas.slice(0, fit.count);
  // What did not get a seat, a suggestion the canvas is too narrow for included.
  const furtherMetas = stepMetas.slice(shownMetas.length);
  // With Ask in the row, suggestions drop first and Ask is the last chip standing.
  const fitFloor = 0;
  const previewTimerRef = useRef<number | null>(null);
  const previewingRef = useRef(false);
  const previewEndedAtRef = useRef(-Infinity);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  const endPreview = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }

    if (previewingRef.current) {
      previewingRef.current = false;
      previewEndedAtRef.current = performance.now();
      onPreviewRef.current?.(null);
    }
  }, []);

  const schedulePreview = useCallback((suggestion: ContextualCommandSuggestion) => {
    endPreview();

    if (!suggestion.preview || !onPreviewRef.current) {
      return;
    }

    const show = () => {
      previewTimerRef.current = null;
      previewingRef.current = true;
      onPreviewRef.current?.(suggestion);
    };
    if (performance.now() - previewEndedAtRef.current < PREVIEW_WARM_MS) show();
    else previewTimerRef.current = window.setTimeout(show, CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS);
  }, [endPreview]);

  /*
    The first press of a double-click can change the row, which slides another
    button under the pointer; the second press must do nothing there. Clicks
    carry their count. The More menu opens on the press, which carries none, so
    presses are compared by hand. The menu's own rows are React children of the
    seat but not DOM ones, and stay out of this.
  */
  const seatPressGuard = {
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      if (event.detail > 1 && event.currentTarget.contains(event.target as Node)) event.stopPropagation();
    },
    onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
      const target = event.target as Element;
      if (!event.currentTarget.contains(target)) return;
      const last = lastPressRef.current;
      const press = { button: target.closest('button'), time: event.timeStamp, x: event.clientX, y: event.clientY };
      lastPressRef.current = press;
      if (last && last.button !== press.button && press.time - last.time < DOUBLE_PRESS_MS
        && Math.hypot(press.x - last.x, press.y - last.y) < DOUBLE_PRESS_PX) event.stopPropagation();
    },
  };
  const metasKey = actionMetas.map((action) => action.id + action.label).concat(askShown ? ask.label : '').join();

  // A changed set of suggestions, a collapse or an unmount ends any audition:
  // the photo never keeps showing something the strip no longer offers.
  useEffect(() => endPreview, [collapsed, endPreview, metasKey, fit.count]);
  const disclosureMeta = contextualActionBarDisclosureMeta(collapsed, actionMetas.length);
  const moreActionsMeta = contextualActionBarMoreActionsMeta(commandCount, SHORTCUTS.commandPalette);

  // The seat, not the bar: the portal it stands in stays when the strip goes.
  useLayoutEffect(() => {
    const seat = seatRef.current;
    const since = performance.now();
    return () => {
      if (!seat?.isConnected || performance.now() - since < DRAWN_MS) return;
      // Motion must never break the removal: a failure only means no fade.
      try { leaveGhost(seat); } catch { /* no fade */ }
    };
  }, []);

  /*
    A new thing in hand changes the words in place: only the buttons that say
    something new fade in. On the strip's own arrival nothing here plays, since
    the whole bar is already fading in.
  */
  useLayoutEffect(() => {
    const drawn = drawnTextRef.current;
    const buttons = [...(sectionRef.current?.querySelectorAll('button') ?? [])];
    const arriving = !buttons.some((button) => drawn.has(button));

    for (const button of buttons) {
      const text = button.textContent ?? '';
      if (!arriving && drawn.get(button) !== text && !motionStill()) {
        button.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
      }
      drawn.set(button, text);
    }
  }, [collapsed, fit.count, fit.shortAsk, metasKey]);

  useLayoutEffect(() => {
    if (previousCollapsedRef.current === collapsed) {
      return;
    }

    previousCollapsedRef.current = collapsed;
    (collapsed ? collapsedDisclosureRef.current : expandedDisclosureRef.current)?.focus();
  }, [collapsed]);

  /*
    A narrow canvas drops whole suggestions from the END instead of
    cutting labels mid-word. Each chip's min-width is its label's own width, so
    a strip that cannot hold them all overflows; this removes the last chip
    until it does not, before paint. The section's width comes from the seat,
    never from its chips, so each resize (a fresh object, so an unchanged count
    still re-measures) starts again from the top without feeding back into itself; an
    observer reports once when it starts, so new suggestions start there too.
    Even the last suggestion yields when it cannot fit its complete label.
  */
  useLayoutEffect(() => {
    const section = sectionRef.current;

    if (!section || section.scrollWidth <= section.clientWidth) return;
    // Ask says it shorter before any step loses its seat.
    if (askShortens && !fit.shortAsk) setFit({ ...fit, shortAsk: true });
    else if (fit.count > fitFloor) setFit({ ...fit, count: fit.count - 1 });
  }, [askShortens, fit, fitFloor, metasKey]);

  useLayoutEffect(() => {
    const section = sectionRef.current;

    if (!section || typeof ResizeObserver === 'undefined') {
      return;
    }

    // The seat, not the section: the section is as wide as its chips, so
    // watching it would restart the fit every time it dropped one.
    const observer = new ResizeObserver(() => setFit({ count: CONTEXTUAL_ACTION_BAR_MAX_ITEMS, shortAsk: false }));
    observer.observe(section.parentElement ?? section);
    return () => observer.disconnect();
  }, [collapsed, metasKey]);

  const hasFurtherSteps = furtherMetas.length > 0;
  const moreButton = (
    <button
      aria-label={hasFurtherSteps ? 'More actions' : moreActionsMeta.ariaLabel}
      className={clsx(GHOST_BUTTON_CLASS, 'px-2 text-secondary hover:bg-button-fill hover:text-primary data-[state=open]:bg-button-fill data-[state=open]:text-primary')}
      onClick={hasFurtherSteps ? undefined : onMoreActions}
      type="button"
    >
      <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
      <span>More</span>
    </button>
  );

  if (collapsed) {
    return (
      <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS} data-contextual-action-seat="true" ref={seatRef} {...seatPressGuard}>
        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={false}
            aria-label={disclosureMeta.ariaLabel}
            className={ARRIVE_CLASS + ' btn focus-ring mo-press floating-material pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-floating px-3 text-[12px] font-medium text-secondary shadow-xl shadow-black/25 ring-1 ring-inset ring-border transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11'}
            data-contextual-action-bar-collapsed="true"
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={collapsedDisclosureRef}
            type="button"
          >
            <Lightbulb aria-hidden="true" className="h-3.5 w-3.5" />
            {disclosureMeta.label}
          </button>
        </Tooltip>
      </div>
    );
  }

  const moreItems: DropdownItem[] = [
    ...furtherMetas.map(({ label, shortcut, suggestion }): DropdownItem => ({
      label,
      // Its panel or dialog takes the focus; handing it back to More would close or strand it.
      managesFocusOnClose: suggestion.command.managesFocusOnClose || suggestion.command.automation?.requiresInput,
      onSelect: () => onRun(suggestion),
      ...(suggestion.preview ? {
        preview: { hide: () => onPreview?.(null), show: () => { onPreview?.(suggestion); return true; } },
      } : {}),
      ...(shortcut ? { shortcut } : {}),
    })),
    { label: '-' },
    { label: 'Search Commands…', managesFocusOnClose: true, onSelect: onMoreActions, shortcut: SHORTCUTS.commandPalette },
  ];

  return (
    <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS} data-contextual-action-seat="true" ref={seatRef} {...seatPressGuard}>
      <section
        aria-label="Suggested canvas actions"
        className={ARRIVE_CLASS + ' floating-material pointer-events-auto flex min-w-0 max-w-full items-center gap-0.5 rounded-floating p-1 shadow-xl shadow-black/25 ring-1 ring-inset ring-border'}
        data-contextual-action-bar="true"
        ref={sectionRef}
      >
        {shownMetas.map((action, index) => (
          <Tooltip content={action.tooltip} letterKeys key={'contextual-action-slot-' + index.toString()} side="top">
            <button
              aria-label={action.ariaLabel}
              className={clsx(
                GHOST_BUTTON_CLASS,
                'hover:bg-button-fill hover:text-primary',
                index === 0 ? 'text-primary' : 'text-secondary',
              )}
              data-contextual-action={action.id}
              data-contextual-action-previews={action.suggestion.preview ? 'true' : undefined}
              onBlur={endPreview}
              onClick={() => {
                endPreview();
                onRun(action.suggestion);
              }}
              onFocus={() => schedulePreview(action.suggestion)}
              onPointerEnter={(event) => {
                if (event.pointerType !== 'touch') schedulePreview(action.suggestion);
              }}
              onPointerLeave={endPreview}
              type="button"
            >
              {action.label}
            </button>
          </Tooltip>
        ))}

        {askShown ? (
          <Tooltip content={ask.tooltip} side="top">
            <button
              aria-label={ask.ariaLabel}
              className={clsx(GHOST_BUTTON_CLASS, 'ask-focus-ring text-ask-hover hover:bg-ask-muted')}
              data-contextual-action-ask="true"
              onClick={onAsk}
              type="button"
            >
              <AskMark size={14} />
              {fit.shortAsk ? ask.shortLabel : ask.label}
            </button>
          </Tooltip>
        ) : null}

        {hasFurtherSteps ? (
          <Dropdown align="end" items={moreItems} side="top" trigger={moreButton} />
        ) : (
          <Tooltip content={moreActionsMeta.tooltip} side="top">{moreButton}</Tooltip>
        )}

        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded
            aria-label={disclosureMeta.ariaLabel}
            className={clsx(GHOST_BUTTON_CLASS, 'w-7 justify-center px-0 text-muted hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:w-11')}
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={expandedDisclosureRef}
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </section>
    </div>
  );
}
