import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { ChevronRight } from 'lucide-react';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { useDocumentTabUnsaved } from '@/ui/projects/projectCollectionSaveState';

import { CONTINUE_STRIP_COPY } from './continueStripCopy';
import { continueStripCards } from './hubModel';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

function scrollBehavior(): ScrollBehavior {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/** Longer than the Hub takes to leave once a photo opened from it has its tab. */
export const CONTINUE_STRIP_ARRIVAL_MS = 400;

export interface ContinueStripProps {
  /** The open document tabs; only `kind:'document'` entries render as cards. */
  tabs: readonly DocumentTabSummary[];
  /** Exact active tab identity; titles are not unique. */
  activeTabId?: string | null;
  /** Activate a tab and leave the hub for the editor (owned by the caller). */
  onContinue: (tabId: string) => void;
}

/**
 * The "Continue editing" strip that renders above the active pane in every hub
 * section whenever ≥1 live document tab is open. One card per document tab —
 * a small picture of the photo as it stands, its title and a dirty dot. Clicking a card returns to that tab
 * in the editor via `onContinue`. Renders nothing when no document tab exists.
 */
export function ContinueStrip({ activeTabId = null, tabs, onContinue }: ContinueStripProps) {
  const tabUnsaved = useDocumentTabUnsaved();
  const cards = continueStripCards(tabs, activeTabId);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [hasRightOverflow, setHasRightOverflow] = useState(false);

  // A photo opened from the Hub gets its tab a moment before the editor replaces the Hub. A strip that appeared at
  // once would push the page down for those few frames, so one that arrives while the Hub is on screen waits.
  const hasCards = cards.length > 0;
  const [arrived, setArrived] = useState(hasCards);
  useEffect(() => {
    if (!hasCards) {
      setArrived(false);
      return;
    }
    const timer = setTimeout(() => setArrived(true), CONTINUE_STRIP_ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [hasCards]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }

    const updateOverflowCue = () => {
      const remainingScroll = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft;
      setHasRightOverflow(remainingScroll > 1);
    };

    updateOverflowCue();
    scroller.addEventListener('scroll', updateOverflowCue, { passive: true });
    const resizeObserver = new ResizeObserver(updateOverflowCue);
    resizeObserver.observe(scroller);

    return () => {
      scroller.removeEventListener('scroll', updateOverflowCue);
      resizeObserver.disconnect();
    };
  }, [arrived, tabs]);

  if (!hasCards || !arrived) {
    return null;
  }

  const handleShowMore = () => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    scroller.scrollBy({
      left: Math.round(scroller.clientWidth * 0.8),
      behavior: scrollBehavior(),
    });
  };

  return (
    <section
      aria-label="Continue editing"
      className="flex shrink-0 animate-slide-up-fade items-center gap-3 px-4 pb-2 pt-1"
      data-hub-continue="true"
    >
      <h2 className={`shrink-0 ${DIALOG_SECTION_LABEL_CLASS}`}>Continue editing</h2>
      {hasRightOverflow ? <p className="sr-only" id="hub-continue-scroll-hint">{CONTINUE_STRIP_COPY.scrollHint}</p> : null}
      <div className="relative min-w-0 flex-1">
        <div
          aria-describedby={hasRightOverflow ? 'hub-continue-scroll-hint' : undefined}
          className="overflow-x-auto overscroll-x-contain py-1 pl-1 pr-12"
          data-hub-continue-scroll
          ref={scrollerRef}
        >
          <div className="flex w-max min-w-full gap-2">
            {cards.map((card) => {
              const cardDirty = tabUnsaved({ id: card.tabId, dirty: card.dirty });
              return (
              <Tooltip content={card.title} key={card.tabId} side="bottom">
                <button
                  aria-current={card.isCurrent ? 'page' : undefined}
                  aria-label={CONTINUE_STRIP_COPY.cardName(card.title, card.tabNumber, cardDirty)}
                  className={clsx('btn btn-quiet group focus-ring mo-press flex max-w-[260px] shrink-0 snap-start items-center gap-2 rounded border border-transparent bg-button-fill py-1 pr-2.5 text-left font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover', card.preview ? 'pl-1' : 'pl-2.5')}
                  data-hub-tab-card={card.tabId}
                  data-hub-tab-current={card.isCurrent ? 'true' : undefined}
                  onClick={() => onContinue(card.tabId)}
                  onFocus={warmEditorEntry}
                  onPointerDown={warmEditorEntry}
                  onPointerEnter={warmEditorEntry}
                  type="button"
                >
                  {card.preview ? <img alt="" className="h-7 w-9 shrink-0 rounded-inner object-cover" decoding="async" draggable={false} src={card.preview} /> : null}
                  {/* Dirty dot matches DocumentTabStrip: h-1.5 w-1.5, accent when unsaved. */}
                  {cardDirty ? (
                    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" data-hub-tab-dirty="true" />
                  ) : null}
                  <span className="truncate text-[12px] font-medium text-primary">{card.title}</span>
                  {card.tabNumber === undefined ? null : <span className="numeric shrink-0 text-[11px] text-secondary">{CONTINUE_STRIP_COPY.tabNumber(card.tabNumber)}</span>}
                  {card.isCurrent && cards.length > 1 ? <span className="rounded bg-accent-muted px-1.5 py-0.5 text-[11px] font-medium text-primary">{CONTINUE_STRIP_COPY.current}</span> : null}
                </button>
              </Tooltip>
              );
            })}
          </div>
        </div>
        {hasRightOverflow ? (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-app via-app to-transparent"
            />
            <Tooltip content={CONTINUE_STRIP_COPY.showMore} side="bottom">
              <button
                aria-label={CONTINUE_STRIP_COPY.showMore}
                className="focus-ring absolute inset-y-0 right-0 z-10 grid w-7 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active"
                data-hub-continue-overflow-cue
                onClick={handleShowMore}
                tabIndex={-1}
                type="button"
              >
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
          </>
        ) : null}
      </div>
    </section>
  );
}
