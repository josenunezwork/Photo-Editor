import { useState } from 'react';
import type { SavedSeriesReviewView } from '@/ui/automation/agentRun/creative/partner/activity/activityProjection';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SeriesContactSheet } from '@/ui/automation/agentRun/creative/partner/series/SeriesContactSheet';
import { SeriesResultReview } from '@/ui/automation/agentRun/creative/partner/series/SeriesResultReview';
import { SERIES_COPY } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import type { SeriesFilter } from '@/ui/automation/agentRun/creative/partner/series/seriesView';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';

/**
 * An inert recovery review of one saved series record. It owns no runtime, cannot
 * prepare, keep, put back or stop anything, and never rehydrates runnable work.
 */
export function SavedSeriesReviewBody({ entry, onReturn }: Readonly<{ entry: SavedSeriesReviewView | null; onReturn: () => void }>) {
  const [filter, setFilter] = useState<SeriesFilter>('all');
  if (!entry) return <div className="grid gap-3">
    <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.savedSeriesMissing}</p>
    <button type="button" className={ASK_CONTROL_CLASS} onClick={onReturn}>{COPY.backToActivity}</button>
  </div>;
  return <section data-ask-saved-series-review="true" className="grid min-w-0 gap-3 text-[12px] text-primary">
    <h4 className="text-[13px] font-medium">{SERIES_COPY.recovered}</h4>
    <p className="leading-5 text-secondary">{SERIES_COPY.recoveryScope}</p>
    {entry.card.detail ? <p role="status" className="text-secondary">{entry.card.detail}</p> : null}
    <SeriesContactSheet targets={entry.targets} filter={filter} onFilter={setFilter} onSelect={() => undefined} onInspect={() => undefined} />
    <SeriesResultReview targets={entry.targets} partial={entry.card.partial} />
    <button type="button" className={ASK_CONTROL_CLASS} onClick={onReturn}>{COPY.backToActivity}</button>
  </section>;
}
