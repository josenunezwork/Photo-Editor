import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

import { Lightbulb, MoreHorizontal, Search, X } from 'lucide-react';
import { clsx } from 'clsx';

import { AskMark } from '@/ui/primitives/AskMark';

import {
  NEXT_STEPS_STRIP_MAX_ITEMS,
  nextStepsStripDisclosureMeta,
  nextStepsStripItemMetas,
  nextStepsStripMoreActionsMeta,
  type NextStepsStripAskMeta,
} from '@/lib/shell/nextStepsStrip';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { PhotoOnItsWay } from '@/ui/layout/PhotoOnItsWay';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { leaveGhost, MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { NEXT_STEPS_STRIP_PLACEMENT_CLASS, PHOTO_BAR_SURFACE_CLASS } from './canvasCornerSeats';
import { GLYPH_STEP_CLASS, STEP_GLYPH_SIZE, StepButton, StepDivider } from './StepButton';
import { stepGlyph } from './stepGlyphs';
import { useStepPreview } from './useStepPreview';

interface NextStepsStripProps {
  /** The Ask slot's copy, or `null` where this build or state offers no Ask entry. */
  ask?: NextStepsStripAskMeta | null;
  collapsed: boolean;
  commandCount: number;
  /** What is set right in the bar, before the steps. */
  lead?: ReactNode;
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
  /** Every step waits under More. */
  quiet?: boolean;
  suggestions: readonly ContextualCommandSuggestion[];
}

/*
  Where the strip sits, in both disclosure states, is the canvas's
  bottom-centre action seat — so the string lives with the other seats in
  `canvasCornerSeats.ts`, which is also where the reasoning for each term of it
  is written down. Fit measures this row in both disclosure states so hiding
  or showing the suggestions leaves the photo in place.

  One 36 px floating bar of 28 px buttons. The first step has its drawing and
  its name, the rest are drawings named by the shared tooltip; "Ask…" is the one
  coral item; More and a ghost close end the row.
*/
const GHOST_BUTTON_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11';

/** The strip rises into its seat. In CSS, so it plays again when the instant-effect pill hands the seat back. */
const ARRIVE_CLASS = '[animation:mo-reveal_var(--mo-enter)_var(--ease-out)_backwards]';
/** Shorter than one frame: development StrictMode runs every cleanup once at mount, before the strip was drawn. */
const DRAWN_MS = 16;
/** Two presses this close in time and place are one double-click. */
const DOUBLE_PRESS_MS = 500;
const DOUBLE_PRESS_PX = 5;

/** What a strip with room for everything shows. `tight` 1 leaves Ask its mark alone; 2 also moves the close into More, 3 Ask too; at 4 there is no seat, and the strip waits unseen. */
const ROOMY_FIT = { count: NEXT_STEPS_STRIP_MAX_ITEMS, shortAsk: false, tight: 0 };

export function NextStepsStrip({
  ask = null,
  collapsed,
  commandCount,
  lead,
  onAsk,
  onCollapsedChange,
  onMoreActions,
  onPreview,
  onRun,
  quiet = false,
  suggestions,
}: NextStepsStripProps) {
  const collapsedDisclosureRef = useRef<HTMLButtonElement>(null);
  const expandedDisclosureRef = useRef<HTMLButtonElement>(null);
  const previousCollapsedRef = useRef(collapsed);
  const seatRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const drawnTextRef = useRef(new WeakMap<Element, string>());
  const lastPressRef = useRef<{ button: Element | null; time: number; x: number; y: number } | null>(null);
  const [fit, setFit] = useState(ROOMY_FIT);
  const askShown = ask !== null && onAsk !== undefined;
  const askShortens = askShown && ask.label !== ask.shortLabel;
  const stepMetas = nextStepsStripItemMetas(suggestions);
  const actionMetas = stepMetas.filter(({ suggestion }) => !quiet && !suggestion.inMenu)
    .sort((a, b) => (a.suggestion.seat ?? 0) - (b.suggestion.seat ?? 0))
    .slice(0, NEXT_STEPS_STRIP_MAX_ITEMS);
  const shownMetas = actionMetas.slice(0, fit.count);
  // What did not get a seat, a suggestion the canvas is too narrow for included.
  const furtherMetas = stepMetas.filter((meta) => !shownMetas.includes(meta));
  // Drawings in a menu only when every row has one, so its labels line up.
  const furtherGlyphs = furtherMetas.map(({ suggestion }) => stepGlyph(suggestion));
  const drawnRows = furtherGlyphs.every(Boolean);
  // With Ask in the row, suggestions drop first and Ask is the last chip standing.
  const fitFloor = 0;
  const { endPreview, schedulePreview } = useStepPreview(onPreview);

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
  const disclosureMeta = nextStepsStripDisclosureMeta(collapsed, stepMetas.length);
  const moreActionsMeta = nextStepsStripMoreActionsMeta(commandCount, SHORTCUTS.commandPalette);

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
      const text = (button.dataset.contextualAction ?? '') + (button.textContent ?? '');
      if (!arriving && drawn.get(button) !== text && !motionStill()) {
        button.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
      }
      drawn.set(button, text);
    }
  }, [collapsed, fit.count, fit.shortAsk, fit.tight, metasKey]);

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
    // Beside a second photo the seat is narrower than Ask, More and the close with their words.
    else if (fit.tight < 4) setFit({ ...fit, tight: fit.tight + 1 });
  }, [askShortens, fit, fitFloor, metasKey]);

  useLayoutEffect(() => {
    const section = sectionRef.current;

    if (!section || typeof ResizeObserver === 'undefined') {
      return;
    }

    // The seat, not the section: the section is as wide as its chips, so
    // watching it would restart the fit every time it dropped one.
    const observer = new ResizeObserver(() => setFit({ ...ROOMY_FIT }));
    observer.observe(section.parentElement ?? section);
    return () => observer.disconnect();
  }, [collapsed, metasKey]);

  const hasFurtherSteps = furtherMetas.length > 0;
  const closeInMore = fit.tight >= 2 && hasFurtherSteps;
  const askInMore = askShown && fit.tight >= 3 && hasFurtherSteps;
  const moreButton = (
    <button
      aria-label={hasFurtherSteps ? 'More actions' : moreActionsMeta.ariaLabel}
      className={clsx(GLYPH_STEP_CLASS, 'data-[state=open]:bg-button-fill data-[state=open]:text-primary')}
      onClick={hasFurtherSteps ? undefined : onMoreActions}
      type="button"
    >
      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
    </button>
  );

  if (collapsed) {
    return (
      <div className={NEXT_STEPS_STRIP_PLACEMENT_CLASS} data-contextual-action-seat="true" ref={seatRef} {...seatPressGuard}>
        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={false}
            aria-label={disclosureMeta.ariaLabel}
            className={ARRIVE_CLASS + ' ' + PHOTO_BAR_SURFACE_CLASS + ' btn focus-ring mo-press pointer-events-auto inline-grid h-9 w-9 place-items-center text-secondary transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11'}
            data-contextual-action-bar-collapsed="true"
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={collapsedDisclosureRef}
            type="button"
          >
            <Lightbulb aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
      </div>
    );
  }

  const moreItems: DropdownItem[] = [
    ...furtherMetas.map(({ label, shortcut, suggestion }, index): DropdownItem => {
      const Glyph = drawnRows ? furtherGlyphs[index] : undefined;
      return {
        label,
        // Its panel or dialog takes the focus; handing it back to More would close or strand it.
        managesFocusOnClose: suggestion.command.managesFocusOnClose || suggestion.command.automation?.requiresInput,
        onSelect: () => onRun(suggestion),
        ...(Glyph ? { icon: <Glyph size={STEP_GLYPH_SIZE} /> } : {}),
        ...(suggestion.preview ? {
          preview: { hide: () => onPreview?.(null), show: () => { onPreview?.(suggestion); return true; } },
        } : {}),
        ...(shortcut ? { shortcut } : {}),
      };
    }),
    { label: '-' },
    ...(askInMore ? [{ ...(drawnRows ? { icon: <AskMark size={14} /> } : {}), label: ask.label, managesFocusOnClose: true, onSelect: onAsk }] : []),
    { ...(drawnRows ? { icon: <Search aria-hidden="true" className="h-4 w-4" /> } : {}), label: 'Search Commands…', managesFocusOnClose: true, onSelect: onMoreActions, shortcut: SHORTCUTS.commandPalette },
    ...(closeInMore ? [{ ...(drawnRows ? { icon: <X aria-hidden="true" className="h-4 w-4" /> } : {}), label: disclosureMeta.tooltip, managesFocusOnClose: true, onSelect: () => onCollapsedChange(disclosureMeta.nextCollapsed) }] : []),
  ];

  return (
    <div className={NEXT_STEPS_STRIP_PLACEMENT_CLASS} data-contextual-action-seat="true" ref={seatRef} {...seatPressGuard}>
      <section
        aria-label="Suggested canvas actions"
        className={clsx(ARRIVE_CLASS, PHOTO_BAR_SURFACE_CLASS, 'pointer-events-auto relative flex min-w-0 max-w-full items-center gap-0.5 p-1', fit.tight === 4 && 'invisible')}
        data-contextual-action-bar="true"
        ref={sectionRef}
      >
        {lead && !quiet ? <span className="mx-1 inline-flex shrink-0">{lead}</span> : null}
        {shownMetas.map((action, index) => (
          <Fragment key={'contextual-action-slot-' + index.toString()}>
            {index > 0 && action.suggestion.seat && !shownMetas[index - 1]!.suggestion.seat ? <StepDivider /> : null}
            <StepButton endPreview={endPreview} meta={action} onRun={onRun} schedulePreview={schedulePreview} worded={index === 0} />
          </Fragment>
        ))}

        {askShown && !askInMore ? (
          <Tooltip content={ask.tooltip} side="top">
            <button
              aria-label={ask.ariaLabel}
              className={clsx(fit.tight ? GLYPH_STEP_CLASS : GHOST_BUTTON_CLASS, 'ask-focus-ring hover:bg-ask-muted', fit.tight ? '!text-ask-hover' : 'text-ask-hover')}
              data-contextual-action-ask="true"
              onClick={onAsk}
              type="button"
            >
              <AskMark size={14} />
              {fit.tight ? null : fit.shortAsk ? ask.shortLabel : ask.label}
            </button>
          </Tooltip>
        ) : null}

        {hasFurtherSteps ? (
          <Dropdown align="end" items={moreItems} side="top" trigger={moreButton} triggerTooltip="More actions" triggerTooltipSide="top" />
        ) : (
          <Tooltip content={moreActionsMeta.tooltip} side="top">{moreButton}</Tooltip>
        )}

        {closeInMore ? null : <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded
            aria-label={disclosureMeta.ariaLabel}
            className={clsx(GLYPH_STEP_CLASS, '!text-muted hover:!text-primary')}
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={expandedDisclosureRef}
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>}
        <PhotoOnItsWay place="steps" />
      </section>
    </div>
  );
}
