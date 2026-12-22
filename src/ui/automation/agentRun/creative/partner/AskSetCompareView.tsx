import { useEffect, useMemo, useRef, useState } from 'react';
import { shortenName } from '@/lib/shell/copyFormat';
import { compareDraftSet, measureDraftUrl, type DraftBadge, type DraftMeasure } from './askSetCompare';
import { ASK_SET_COMPARE_COPY as COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as REVIEW_COPY } from './askSetReviewCopy';
import type { AskSetTileView } from './useAskSetController';

export interface AskSetCompareViewProps {
  readonly tiles: readonly AskSetTileView[];
  readonly disabled: boolean;
  readonly onInspect: (tileId: string) => void;
  /** Reads one draft thumbnail; replaceable so tests need no image decoder. */
  readonly measure?: (url: string) => Promise<DraftMeasure | null>;
}

function compared(tile: AskSetTileView): tile is AskSetTileView & { readonly afterUrl: string } {
  return (tile.status === 'ready' || tile.status === 'kept') && !tile.skipped && Boolean(tile.afterUrl);
}

function badgeDetail(badge: DraftBadge): string {
  return COPY.badgeDetail[badge.kind](badge.value, badge.setValue);
}

export default function AskSetCompareView({ tiles, disabled, onInspect, measure = measureDraftUrl }: AskSetCompareViewProps) {
  // Keyed by thumbnail URL: a redrawn draft gets a new URL and is measured again.
  const [measures, setMeasures] = useState<ReadonlyMap<string, DraftMeasure | null>>(() => new Map());
  const requested = useRef(new Set<string>());
  const urls = tiles.filter(compared).map(tile => tile.afterUrl);
  const urlKey = urls.join('\n');

  useEffect(() => {
    let cancelled = false;
    const pending = urlKey.split('\n').filter(url => url && !requested.current.has(url));
    void (async () => {
      // One at a time: thumbnails are small, and the review stays responsive while they are read.
      for (const url of pending) {
        if (cancelled) return;
        requested.current.add(url);
        const result = await measure(url);
        // A measurement already started is always recorded: a re-run of this effect skips URLs in flight.
        setMeasures(prev => new Map(prev).set(url, result));
      }
    })();
    return () => { cancelled = true; };
  }, [measure, urlKey]);

  const entries = useMemo(
    () => tiles.filter(compared).flatMap(tile => {
      const result = measures.get(tile.afterUrl);
      return result ? [{ tileId: tile.id, measure: result }] : [];
    }),
    [measures, tiles],
  );
  const comparison = useMemo(() => compareDraftSet(entries), [entries]);
  const measuredCount = urls.filter(url => measures.has(url)).length;
  const unreadableCount = urls.filter(url => measures.has(url) && measures.get(url) === null).length;
  const flagged = [...comparison.badges.keys()].length;
  const comparedCount = Math.max(comparison.sizeCompared, comparison.lightnessCompared);

  const summary = measuredCount < urls.length
    ? COPY.measuring(measuredCount, urls.length)
    : entries.length === 0 && unreadableCount > 0
      ? COPY.noneReadable
      : `${comparedCount === 0
        ? COPY.tooFew
        : `${flagged > 0 ? COPY.differs(flagged, entries.length) : COPY.consistent(entries.length)}${comparison.sizeSkipped > 0 ? COPY.sizeSkipped(comparison.sizeSkipped) : ''}`}${unreadableCount > 0 ? COPY.unreadable(unreadableCount) : ''}`;

  return (
    <div data-ask-set-compare="true" className="flex flex-col gap-3">
      <div className="grid gap-0.5 text-[11px] leading-4 text-secondary">
        <p role="status" data-ask-set-compare-summary="true" className="text-[12px] text-primary">{summary}</p>
        <p>{COPY.informationOnly}</p>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}>
        {tiles.map(tile => {
          const badges = comparison.badges.get(tile.id) ?? [];
          const unread = compared(tile) && measures.has(tile.afterUrl) && measures.get(tile.afterUrl) === null;
          const inCompare = compared(tile) && !unread;
          return (
            <article
              key={tile.id}
              data-ask-set-compare-cell={tile.ordinal}
              data-ask-set-compare-flagged={badges.length > 0 ? 'true' : undefined}
              className={`flex min-w-0 flex-col gap-2 rounded border bg-panel p-3 text-[12px] ${badges.length > 0 ? 'border-warn-border' : 'border-transparent'} ${inCompare ? '' : 'opacity-60'}`}
            >
              <div className="relative aspect-square overflow-hidden rounded bg-panel-raised">
                {tile.afterUrl ? <img src={tile.afterUrl} alt="" decoding="async" className="h-full w-full object-contain" /> : null}
                <span className="pointer-events-none absolute left-1 top-1 rounded bg-panel px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary shadow-sm">
                  #{tile.ordinal}
                </span>
                {inCompare ? (
                  <button
                    type="button"
                    data-ask-set-compare-inspect={tile.ordinal}
                    disabled={disabled}
                    aria-label={REVIEW_COPY.inspectPhoto(tile.ordinal, tile.name)}
                    onClick={() => onInspect(tile.id)}
                    className="focus-ring absolute inset-0 cursor-zoom-in rounded disabled:cursor-default"
                  />
                ) : null}
                {badges.length > 0 ? (
                  <div className="absolute inset-x-1 bottom-1 flex flex-wrap gap-1">
                    {badges.map(badge => (
                      <button
                        key={badge.kind}
                        type="button"
                        data-ask-set-compare-badge={badge.kind}
                        disabled={disabled}
                        title={badgeDetail(badge)}
                        aria-label={COPY.badgeLabel(COPY.badge[badge.kind], tile.ordinal, tile.name, badgeDetail(badge))}
                        onClick={() => onInspect(tile.id)}
                        className="btn focus-ring mo-press min-h-6 rounded border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm transition-colors duration-150 ease-pro hover:bg-hover"
                      >
                        {COPY.badge[badge.kind]}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <span className="truncate font-medium text-primary" title={tile.name}>{shortenName(tile.name, 24)}</span>
              {!inCompare ? <span className="text-[11px] text-secondary">{unread ? COPY.couldntRead : COPY.notCompared}</span> : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
