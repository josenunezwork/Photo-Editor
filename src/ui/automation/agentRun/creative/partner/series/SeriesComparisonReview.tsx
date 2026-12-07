import { useId, useLayoutEffect, useRef } from 'react';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import type { SeriesReviewController, SeriesReviewControllerView } from './seriesReviewController';
import { SERIES_COPY as COPY, seriesComparisonPositionCopy, seriesComparisonSelectedCopy, seriesTargetLabel } from './seriesCopy';
import { seriesStatusCopy } from './seriesView';

const CONTROL = 'focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-control px-3 text-[12px] text-primary hover:bg-hover aria-disabled:opacity-50';

/** Navigation reuses native inspection; the separate exact-set review owns Keep. */
export function SeriesComparisonReview({ controller, view, onClose, onReturnSelection }: {
  readonly controller: SeriesReviewController;
  readonly view: SeriesReviewControllerView;
  readonly onClose: (identity: object, targetId: string) => void;
  readonly onReturnSelection: (identity: object, targetId: string) => void;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const sequence = view.comparison;
  const identity = sequence?.identity;
  useLayoutEffect(() => { if (identity) heading.current?.focus(); }, [identity]);
  const target = view.targets.find(item => item.documentRefId === view.inspectedId);
  const targetThumbnail = useLibraryThumbnailSource(target?.thumbnailUrl);
  if (!sequence || !target || sequence.targetRefIds[sequence.index] !== target.documentRefId) return null;
  const busy = view.snapshot.busy || view.comparisonInspecting;
  const previousUnavailable = busy || sequence.index === 0;
  const nextUnavailable = busy || sequence.index === sequence.targetRefIds.length - 1;
  const sourceUrl = view.fullSourcePreviewUrl ?? targetThumbnail;
  const sourceLabel = view.fullSourcePreviewUrl ? COPY.fullSourcePreview : COPY.sourceThumbnail;
  const draftUrl = view.snapshot.previewUrls[target.documentRefId];
  return <section data-series-comparison aria-labelledby={id} className="grid min-w-0 gap-3 rounded border border-border p-3 text-[12px] text-primary">
    <h3 ref={heading} id={id} tabIndex={-1} className="focus-ring break-words font-medium">{target.name}</h3>
    <div role="status" aria-live="polite" aria-atomic="true" className="grid min-w-0 gap-1">
      <p className="min-w-0 break-words">{seriesComparisonPositionCopy(sequence.index, sequence.targetRefIds.length)} · {target.name}</p>
      <p>{seriesStatusCopy(target.status)} · {seriesComparisonSelectedCopy(view.selectedIds.length)}</p>
      {target.reason ? <p className="break-words text-secondary">{target.reason}</p> : null}
      <p className="text-secondary">{view.comparisonInspecting ? COPY.inspectingComparison : view.fullSourcePreviewUrl ? COPY.fullSourceComparison
        : view.snapshot.sourceInspection ? COPY.comparisonSourceChanged : COPY.comparisonSourceUnavailable}</p>
      {view.message ? <p className="break-words text-secondary">{view.message}</p> : null}
    </div>
    <div className="flex flex-wrap gap-3">
      <button type="button" className={CONTROL} aria-disabled={previousUnavailable} onClick={() => {
        if (!previousUnavailable) void controller.traverseComparison(sequence, target.documentRefId, -1);
      }}>{COPY.previousComparison}</button>
      <button type="button" className={CONTROL} aria-disabled={nextUnavailable} onClick={() => {
        if (!nextUnavailable) void controller.traverseComparison(sequence, target.documentRefId, 1);
      }}>{COPY.nextComparison}</button>
    </div>
    <p className="text-secondary">{COPY.previewScope}</p>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <figure className="min-w-0"><figcaption>{sourceLabel}</figcaption>{sourceUrl
        ? <img src={sourceUrl} alt={seriesTargetLabel(sourceLabel, target.name)} className="max-h-80 w-full object-contain" /> : <p>{COPY.noPreview}</p>}</figure>
      <figure className="min-w-0"><figcaption>{COPY.draftPreview}</figcaption>{draftUrl
        ? <img src={draftUrl} alt={seriesTargetLabel(COPY.draftPreview, target.name)} className="max-h-80 w-full object-contain" /> : <p>{COPY.noPreview}</p>}</figure>
    </div>
    <label className="flex min-h-7 [@media(pointer:coarse)]:min-h-11 items-center gap-2">
      <input type="checkbox" className="focus-ring h-4 w-4 shrink-0" checked={target.selected} disabled={busy || !target.canSelect}
        aria-label={seriesTargetLabel(COPY.comparisonSelect, target.name)} aria-describedby={`${id}-selection`}
        onChange={event => controller.selectComparison(sequence, target.documentRefId, event.target.checked)} />{COPY.comparisonSelect}
    </label>
    <p id={`${id}-selection`} className="text-secondary">{COPY.comparisonSelectionScope}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className={CONTROL} onClick={() => onReturnSelection(sequence, target.documentRefId)}>{COPY.returnSelection}</button>
      <button type="button" className={CONTROL} onClick={() => onClose(sequence, target.documentRefId)}>{COPY.closeComparison}</button>
    </div>
  </section>;
}
