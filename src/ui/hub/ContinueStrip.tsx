import type { DocumentTabSummary } from '@/lib/document/documentTabs';

import { continueStripCards } from './hubModel';

export interface ContinueStripProps {
  /** The open document tabs; only `kind:'document'` entries render as cards. */
  tabs: readonly DocumentTabSummary[];
  /** Activate a tab and leave the hub for the editor (owned by the caller). */
  onContinue: (tabId: string) => void;
}

/**
 * The "Continue editing" strip that renders above the active pane in every hub
 * section whenever ≥1 live document tab is open. One card per document tab —
 * title + a dirty dot, deliberately no thumbnail (the strip is a lightweight
 * "jump back in" affordance, not a gallery). Clicking a card returns to that tab
 * in the editor via `onContinue`. Renders nothing when no document tab exists.
 */
export function ContinueStrip({ tabs, onContinue }: ContinueStripProps) {
  const cards = continueStripCards(tabs);

  if (cards.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Continue editing"
      className="animate-slide-up-fade border-b border-border bg-panel px-4 py-3"
      data-hub-continue="true"
    >
      <div className="mb-2 text-[11px] font-medium uppercase tracking-normal text-muted">Continue editing</div>
      <div className="flex flex-wrap gap-2">
        {cards.map((card) => (
          <button
            aria-label={card.dirty ? `Continue editing ${card.title} (unsaved changes)` : `Continue editing ${card.title}`}
            className="group focus-ring flex min-w-0 max-w-[220px] items-center gap-2 rounded border border-border bg-input px-3 py-2 text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover active:bg-active"
            data-hub-tab-card={card.tabId}
            key={card.tabId}
            onClick={() => onContinue(card.tabId)}
            type="button"
          >
            {/* Dirty dot matches DocumentTabStrip: h-1.5 w-1.5, accent when unsaved. */}
            {card.dirty ? (
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" data-hub-tab-dirty="true" />
            ) : null}
            <span className="truncate text-[12px] font-medium text-primary">{card.title}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
