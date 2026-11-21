import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Bot, ChevronDown, MoreHorizontal, Sparkles } from 'lucide-react';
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
  Where the strip sits, in both disclosure states, is the FOURTH seat of the
  canvas's bottom-right stack — so the string lives with the other three in
  `canvasCornerSeats.ts`, which is also where the reasoning for each term of it
  is written down. Fit measures this row in both disclosure states so hiding
  or showing the suggestions leaves the photo in place.
*/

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

    const observer = new ResizeObserver(() => setFit({ count: CONTEXTUAL_ACTION_BAR_MAX_ITEMS }));
    observer.observe(section);
    return () => observer.disconnect();
  }, [collapsed, metasKey]);

  if (collapsed) {
    return (
      <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS} data-contextual-action-seat="true">
        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={false}
            aria-label={disclosureMeta.ariaLabel}
            className="focus-ring pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-accent-muted bg-panel px-3 text-[11px] font-medium text-accent-hover shadow-xl shadow-black/25 backdrop-blur-md transition-[background,border-color,transform] duration-150 ease-pro hover:-translate-y-0.5 hover:bg-hover [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11"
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
        className="pointer-events-auto flex min-w-0 max-w-[760px] flex-1 gap-1 rounded-lg border border-border bg-panel p-1.5 shadow-xl shadow-black/25 backdrop-blur-md"
        data-contextual-action-bar="true"
        ref={sectionRef}
      >
        {shownMetas.map((action, index) => (
          <Tooltip content={action.tooltip} key={'contextual-action-slot-' + index.toString()} side="top">
            <button
              aria-label={action.ariaLabel}
              className={clsx(
                'focus-ring group flex min-w-max items-center whitespace-nowrap rounded border px-2.5 py-1.5 text-left transition-[background,border-color,transform] duration-150 ease-pro hover:-translate-y-0.5',
                action.emphasis === 'primary'
                  ? 'flex-[1.35] border-accent-muted bg-accent-surface text-primary hover:bg-accent-muted'
                  : 'flex-1 border-border bg-input text-secondary hover:border-accent-muted hover:bg-hover hover:text-primary',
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
              <span className="flex-1 text-[11px] font-medium">{action.label}</span>
              {action.shortcut ? (
                <kbd className="numeric ml-2 hidden shrink-0 rounded border border-border bg-panel px-1 py-0.5 text-[9px] leading-none text-muted xl:inline">
                  {action.shortcut}
                </kbd>
              ) : null}
            </button>
          </Tooltip>
        ))}

        {askShown ? (
          <Tooltip content={ask.tooltip} side="top">
            <button
              aria-label={ask.ariaLabel}
              className={clsx(
                'focus-ring ask-focus-ring flex items-center gap-1.5 whitespace-nowrap rounded border border-ask-muted bg-ask-muted px-2.5 py-1.5 text-left text-primary transition-[background,border-color,transform] duration-150 ease-pro hover:-translate-y-0.5 hover:border-ask hover:bg-ask-muted hover:text-primary',
                shownMetas.length === 0 ? 'min-w-max flex-1' : 'shrink-0',
              )}
              data-contextual-action-ask="true"
              onClick={onAsk}
              type="button"
            >
              <Bot aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[11px] font-medium">{ask.label}</span>
            </button>
          </Tooltip>
        ) : null}

        <Tooltip content={moreActionsMeta.tooltip} side="top">
          <button
            aria-label={moreActionsMeta.ariaLabel}
            className="focus-ring flex shrink-0 items-center gap-1 rounded border border-border bg-input px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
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
            className="focus-ring inline-flex shrink-0 items-center justify-center gap-1 rounded border border-transparent px-2 text-[10px] text-muted transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary"
            onClick={() => onCollapsedChange(disclosureMeta.nextCollapsed)}
            ref={expandedDisclosureRef}
            type="button"
          >
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{disclosureMeta.label}</span>
          </button>
        </Tooltip>
      </section>
    </div>
  );
}
