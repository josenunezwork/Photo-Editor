import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Bot, MoreHorizontal, Sparkles, X } from 'lucide-react';
import { clsx } from 'clsx';

import {
  CONTEXTUAL_ACTION_BAR_MAX_ITEMS,
  CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS,
  contextualActionBarDisclosureMeta,
  contextualActionBarItemMetas,
  contextualActionBarMoreActionsMeta,
  contextualActionBarSuggestionSlots,
  type ContextualActionBarAskMeta,
} from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { Tooltip } from '@/ui/primitives';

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
const GHOST_BUTTON_CLASS = 'focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11';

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
  const sectionRef = useRef<HTMLElement>(null);
  const [fit, setFit] = useState({ count: CONTEXTUAL_ACTION_BAR_MAX_ITEMS });
  const askShown = ask !== null && onAsk !== undefined;
  const actionMetas = contextualActionBarItemMetas(suggestions).slice(0, contextualActionBarSuggestionSlots(askShown));
  const shownMetas = actionMetas.slice(0, fit.count);
  // With Ask in the row, suggestions drop first and Ask is the last chip standing.
  const fitFloor = 0;
  const previewTimerRef = useRef<number | null>(null);
  const previewingRef = useRef(false);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  const endPreview = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }

    if (previewingRef.current) {
      previewingRef.current = false;
      onPreviewRef.current?.(null);
    }
  }, []);

  const schedulePreview = useCallback((suggestion: ContextualCommandSuggestion) => {
    endPreview();

    if (!suggestion.preview || !onPreviewRef.current) {
      return;
    }

    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      previewingRef.current = true;
      onPreviewRef.current?.(suggestion);
    }, CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS);
  }, [endPreview]);
  const metasKey = actionMetas.map((action) => action.id + action.label).concat(askShown ? ask.label : '').join();

  // A changed set of suggestions, a collapse or an unmount ends any audition:
  // the photo never keeps showing something the strip no longer offers.
  useEffect(() => endPreview, [collapsed, endPreview, metasKey, fit.count]);
  const disclosureMeta = contextualActionBarDisclosureMeta(collapsed, actionMetas.length);
  const moreActionsMeta = contextualActionBarMoreActionsMeta(commandCount, SHORTCUTS.commandPalette);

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

    if (section && fit.count > fitFloor && section.scrollWidth > section.clientWidth) {
      setFit({ count: fit.count - 1 });
    }
  }, [fit, fitFloor, metasKey]);

  useLayoutEffect(() => {
    const section = sectionRef.current;

    if (!section || typeof ResizeObserver === 'undefined') {
      return;
    }

    // The seat, not the section: the section is as wide as its chips, so
    // watching it would restart the fit every time it dropped one.
    const observer = new ResizeObserver(() => setFit({ count: CONTEXTUAL_ACTION_BAR_MAX_ITEMS }));
    observer.observe(section.parentElement ?? section);
    return () => observer.disconnect();
  }, [collapsed, metasKey]);

  if (collapsed) {
    return (
      <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS} data-contextual-action-seat="true">
        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={false}
            aria-label={disclosureMeta.ariaLabel}
            className="focus-ring floating-material pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-floating px-3 text-[12px] font-medium text-secondary shadow-xl shadow-black/25 focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover),0_0_0_3px_color-mix(in_srgb,var(--accent-hover)_45%,transparent)] ring-1 ring-inset ring-border transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11"
            data-contextual-action-bar-collapsed="true"
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={collapsedDisclosureRef}
            type="button"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            {disclosureMeta.label}
          </button>
        </Tooltip>
      </div>
    );
  }

  return (
    <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS} data-contextual-action-seat="true">
      <section
        aria-label="Suggested canvas actions"
        className="floating-material pointer-events-auto flex min-w-0 max-w-full items-center gap-0.5 rounded-floating p-1 shadow-xl shadow-black/25 ring-1 ring-inset ring-border"
        data-contextual-action-bar="true"
        ref={sectionRef}
      >
        {shownMetas.map((action, index) => (
          <Tooltip content={action.tooltip} key={'contextual-action-slot-' + index.toString()} side="top">
            <button
              aria-label={action.ariaLabel}
              className={clsx(
                GHOST_BUTTON_CLASS,
                'hover:bg-hover hover:text-primary',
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
              className={clsx(GHOST_BUTTON_CLASS, 'ask-focus-ring text-ask hover:bg-ask-muted hover:text-ask-hover')}
              data-contextual-action-ask="true"
              onClick={onAsk}
              type="button"
            >
              <Bot aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              {ask.label}
            </button>
          </Tooltip>
        ) : null}

        <Tooltip content={moreActionsMeta.tooltip} side="top">
          <button
            aria-label={moreActionsMeta.ariaLabel}
            className={clsx(GHOST_BUTTON_CLASS, 'px-2 text-secondary hover:bg-hover hover:text-primary')}
            onClick={onMoreActions}
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            <span>More</span>
          </button>
        </Tooltip>

        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded
            aria-label={disclosureMeta.ariaLabel}
            className={clsx(GHOST_BUTTON_CLASS, 'w-7 justify-center px-0 text-muted hover:bg-hover hover:text-primary [@media(pointer:coarse)]:w-11')}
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
