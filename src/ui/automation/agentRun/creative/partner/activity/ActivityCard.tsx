import { useId } from 'react';
import { ACTIVITY_COPY as COPY } from './activityCopy';
import type { ActivityCardView, ActivityReviewTarget } from './activityProjection';

export function ActivityCard({ card, onOpenReview, onStop, reviewUnavailableReason }: {
  readonly card: ActivityCardView;
  readonly onOpenReview: (target: ActivityReviewTarget) => void;
  readonly onStop?: (target: ActivityReviewTarget) => void;
  readonly reviewUnavailableReason?: string;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const reviewActionId = `${id}-review-action`;
  const reviewReasonId = `${id}-review-reason`;
  const stopActionId = `${id}-stop-action`;
  const stopLabel = card.review.kind === 'assignment' ? COPY.stopAssignment : COPY.stop;
  return <article className="min-w-0 rounded border border-border bg-panel p-3 text-[12px] text-primary">
    <h4 id={titleId} className="break-words font-medium">{card.title}</h4>
    {card.project ? <p className="break-words text-secondary">{card.project}</p> : null}
    {card.direction ? <p className="break-words text-secondary">{card.direction}</p> : null}
    <p className="mt-2">{card.status}</p>
    {card.progress ? <p className="text-secondary">{card.progress}</p> : null}
    {card.detail ? <p className="break-words text-secondary">{card.detail}</p> : null}
    {card.partial ? <p className="mt-2 border-l-2 border-warn pl-2">{COPY.partial}</p> : null}
    <p className="mt-2 text-secondary">{COPY[card.origin]}</p>
    {!card.snapshotsAvailable ? <p className="text-secondary">{COPY.snapshotsUnavailable}</p> : null}
    {reviewUnavailableReason ? <p id={reviewReasonId} className="mt-2 text-secondary">{reviewUnavailableReason}</p> : null}
    <div className="mt-3 flex flex-wrap gap-3">
      <button type="button" className="focus-ring min-h-11 rounded border border-control px-3 hover:bg-hover disabled:opacity-50"
        aria-labelledby={`${reviewActionId} ${titleId}`}
        aria-describedby={reviewUnavailableReason ? reviewReasonId : undefined}
        disabled={Boolean(reviewUnavailableReason)}
        onClick={() => onOpenReview(card.review)}><span id={reviewActionId}>{COPY.openReview}</span></button>
      {card.canStop && onStop ? <button type="button" className="focus-ring min-h-11 rounded border border-control px-3 hover:bg-hover"
        aria-labelledby={`${stopActionId} ${titleId}`}
        onClick={() => onStop(card.review)}><span id={stopActionId}>{stopLabel}</span></button> : null}
    </div>
  </article>;
}
