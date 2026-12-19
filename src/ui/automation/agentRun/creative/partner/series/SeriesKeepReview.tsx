import { useId } from 'react';
import { exactSeriesSelection, type SeriesTargetView } from './seriesView';
import { SERIES_COPY as COPY, seriesKeepCopy } from './seriesCopy';

export interface SeriesKeepReviewProps {
  readonly targets: readonly SeriesTargetView[];
  readonly selectedIds: readonly string[];
  readonly reviewedIds: readonly string[];
  readonly canKeep: boolean;
  readonly blockedReason: string | null;
  /** Bound by the host to the exact private CP14 review; UI selection never creates a grant. */
  readonly onKeep: () => void;
  readonly canReview?: boolean;
  readonly onReview?: () => void;
}
export function SeriesKeepReview({ targets, selectedIds, reviewedIds, canKeep, blockedReason, onKeep, canReview = false, onReview }: SeriesKeepReviewProps) {
  const id = useId();
  const exact = exactSeriesSelection(targets, selectedIds, reviewedIds);
  return <section aria-labelledby={id} className="grid gap-3 rounded bg-panel-raised p-3 text-[12px] text-primary">
    <h3 id={id} className="numeric font-medium">{seriesKeepCopy(selectedIds.length)}</h3>
    <p className="text-secondary">{COPY.keepConsequence}</p>
    <ol className="list-inside list-decimal break-words">{selectedIds.map((targetId, index) => <li key={`${index}:${targetId}`}>
      {targets.find(target => target.documentRefId === targetId)?.name ?? targetId}
    </li>)}</ol>
    {blockedReason || !exact ? <p id={`${id}-reason`} className="text-secondary">{blockedReason ?? (selectedIds.length ? reviewedIds.length ? COPY.reviewStale : COPY.reviewSelectionFirst : COPY.noKeep)}</p> : null}
    {onReview ? <button type="button" disabled={!canReview || exact} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 font-medium leading-4 text-primary hover:bg-button-fill-hover"
      onClick={() => { if (canReview && !exact) onReview(); }}>{COPY.reviewSelected}</button> : null}
    <button type="button" disabled={!canKeep || !exact} aria-describedby={blockedReason || !exact ? `${id}-reason` : undefined}
      className="btn btn-solid focus-ring mo-press numeric min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-action-border bg-action px-3 font-medium leading-4 text-on-action hover:bg-action-hover"
      onClick={() => { if (canKeep && exact) onKeep(); }}>{seriesKeepCopy(selectedIds.length)}</button>
  </section>;
}
