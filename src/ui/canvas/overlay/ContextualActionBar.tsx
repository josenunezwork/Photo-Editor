import { useLayoutEffect, useRef } from 'react';

import { ChevronDown, MoreHorizontal, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';

import {
  contextualActionBarDisclosureMeta,
  contextualActionBarItemMetas,
  contextualActionBarMoreActionsMeta,
} from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { Tooltip } from '@/ui/primitives';

export const CONTEXTUAL_ACTION_BAR_PORTAL_ID = 'contextual-action-bar-portal';

interface ContextualActionBarProps {
  collapsed: boolean;
  commandCount: number;
  onCollapsedChange: (collapsed: boolean) => void;
  onMoreActions: () => void;
  onRun: (suggestion: ContextualCommandSuggestion) => void;
  /**
   * @deprecated Unused since UX7: the inset is AppShell's `--editor-right-gutter`.
   * R7-F removes the call site.
   */
  panelOffset?: number;
  suggestions: readonly ContextualCommandSuggestion[];
}

/**
 * Where the strip sits, in both disclosure states.
 *
 * It used to take its right inset from a private `panelWidth + 16` computed in
 * MenuBar, which knew about the panel dock and nothing else — so with Ask in
 * column presentation the strip ran underneath the Ask column. AppShell already
 * publishes `--editor-right-gutter`, which mirrors the stage's grid template
 * branch for branch, and `gutter + 0.75rem` reproduces the old arithmetic
 * exactly (the gutter is `panelWidth + 4`). The extra 2.5rem on top of that
 * reserves the notification bell's own column, which is the 1024 collision:
 * the bell was painted on the bar's "Hide".
 *
 * The phone tier is the fourth seat of the canvas's bottom-right stack: the
 * view bar at 0.75rem, the bell at 4.5rem, the Jobs launcher at 8.25rem, this
 * at 11.5rem — each the one below it plus a 44 px control and its air.
 *
 * Both states MUST carry the identical string; a test pins that, because the
 * strip visibly jumps when they drift.
 */
const CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem)] left-3 right-3 z-30 flex justify-center sm:absolute sm:bottom-12 sm:left-[calc(var(--toolbar-w)+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+3.25rem)] sm:[@media(pointer:coarse)]:right-[calc(var(--editor-right-gutter,0px)+4rem)]';

export function ContextualActionBar({
  collapsed,
  commandCount,
  onCollapsedChange,
  onMoreActions,
  onRun,
  suggestions,
}: ContextualActionBarProps) {
  const collapsedDisclosureRef = useRef<HTMLButtonElement>(null);
  const expandedDisclosureRef = useRef<HTMLButtonElement>(null);
  const previousCollapsedRef = useRef(collapsed);
  const actionMetas = contextualActionBarItemMetas(suggestions);
  const disclosureMeta = contextualActionBarDisclosureMeta(collapsed, actionMetas.length);
  const moreActionsMeta = contextualActionBarMoreActionsMeta(commandCount, SHORTCUTS.commandPalette);

  useLayoutEffect(() => {
    if (previousCollapsedRef.current === collapsed) {
      return;
    }

    previousCollapsedRef.current = collapsed;
    (collapsed ? collapsedDisclosureRef.current : expandedDisclosureRef.current)?.focus();
  }, [collapsed]);

  if (collapsed) {
    return (
      <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS}>
        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={disclosureMeta.ariaExpanded}
            aria-label={disclosureMeta.ariaLabel}
            className="focus-ring pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-accent-muted bg-panel px-3 text-[11px] font-medium text-accent-hover shadow-xl shadow-black/25 backdrop-blur-md transition-[background,border-color,transform] duration-150 ease-pro hover:-translate-y-0.5 hover:bg-hover"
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
    <div className={CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS}>
      <section
        aria-label="Suggested canvas actions"
        className="pointer-events-auto flex min-w-0 max-w-[760px] flex-1 items-stretch gap-1 rounded-lg border border-border bg-panel p-1.5 shadow-xl shadow-black/25 backdrop-blur-md"
        data-contextual-action-bar="true"
      >
        <div className="hidden w-[54px] shrink-0 flex-col items-center justify-center rounded border border-accent-muted bg-accent-surface text-accent-hover lg:flex">
          <Sparkles aria-hidden="true" className="h-4 w-4" />
          <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide">Next</span>
        </div>

        {actionMetas.map((action, index) => (
          <Tooltip content={action.tooltip} key={'contextual-action-slot-' + index.toString()} side="top">
            <button
              aria-label={action.ariaLabel}
              className={clsx(
                // Truncation floor: min-w keeps a chip from collapsing below a legible
                // width, so two suggestions degrade evenly (both truncate) instead of
                // one shrinking mid-word.
                'focus-ring group min-w-[96px] rounded border px-2.5 py-1.5 text-left transition-[background,border-color,transform] duration-150 ease-pro hover:-translate-y-0.5',
                action.emphasis === 'primary'
                  ? 'flex flex-[1.35] border-accent-muted bg-accent-surface text-primary hover:bg-accent-muted'
                  : 'hidden flex-1 border-border bg-input text-secondary hover:border-accent-muted hover:bg-hover hover:text-primary md:flex',
              )}
              data-contextual-action={action.id}
              onClick={() => onRun(action.suggestion)}
              type="button"
            >
              <span className="flex min-w-0 flex-1 flex-col justify-center">
                <span className="truncate text-[11px] font-medium">{action.label}</span>
                {action.emphasis === 'primary' ? (
                  <span
                    className="mt-0.5 block max-w-full truncate text-[9px] leading-3 text-muted"
                    data-contextual-action-rationale="true"
                  >
                    {action.rationale}
                  </span>
                ) : null}
              </span>
              {action.shortcut ? (
                <kbd className="numeric ml-2 hidden shrink-0 self-center rounded border border-border bg-panel px-1 py-0.5 text-[9px] leading-none text-muted xl:inline">
                  {action.shortcut}
                </kbd>
              ) : null}
            </button>
          </Tooltip>
        ))}

        <Tooltip content={moreActionsMeta.tooltip} side="top">
          <button
            aria-label={moreActionsMeta.ariaLabel}
            className="focus-ring flex h-auto shrink-0 items-center gap-1 rounded border border-border bg-input px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onMoreActions}
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            <span>More</span>
          </button>
        </Tooltip>

        <Tooltip content={disclosureMeta.tooltip} side="top">
          <button
            aria-expanded={disclosureMeta.ariaExpanded}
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
