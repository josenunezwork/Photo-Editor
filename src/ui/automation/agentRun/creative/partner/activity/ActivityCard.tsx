import { useId, useLayoutEffect, useRef } from 'react';
import { ACTIVITY_COPY as COPY } from './activityCopy';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ActivityCardView, ActivityReviewTarget, ActivitySection } from './activityProjection';

export interface ActivityReviewFocusHandoffV1 {
  live: boolean;
  request: (Readonly<{ key: string; kind: ActivityReviewTarget['kind']; id: string; origin: ActivityCardView['origin']; section: ActivitySection; button: HTMLButtonElement }> & { replacement?: HTMLButtonElement }) | null;
}
export function ActivityCard({ card, onOpenReview, onStop, reviewUnavailableReason, section, handoff }: {
  readonly card: ActivityCardView;
  readonly onOpenReview: (target: ActivityReviewTarget) => void;
  readonly onStop?: (target: ActivityReviewTarget) => void;
  readonly reviewUnavailableReason?: string;
  readonly section?: ActivitySection;
  readonly handoff?: ActivityReviewFocusHandoffV1;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const reviewActionId = `${id}-review-action`;
  const reviewReasonId = `${id}-review-reason`;
  const stopActionId = `${id}-stop-action`;
  const reviewButtonRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => () => {
    const button = reviewButtonRef.current;
    if (!handoff?.live || !section || !button || button.disabled || button.ownerDocument.activeElement !== button) return;
    handoff.request = { key: card.key, kind: card.review.kind, id: card.review.id, origin: card.origin, section, button };
  }, [card.key, card.origin, card.review.id, card.review.kind, handoff, section]);
  useLayoutEffect(() => {
    const request = handoff?.request;
    const button = reviewButtonRef.current;
    if (request?.button.isConnected) {
      if (handoff?.request === request) handoff.request = null;
      return;
    }
    if (!request || !button || !section || request.key !== card.key || request.kind !== card.review.kind || request.id !== card.review.id || request.origin !== card.origin || request.section === section) return;
    request.replacement = button;
  });
  const stopLabel = card.review.kind === 'assignment' ? COPY.stopAssignment : COPY.stop;
  return <article className="min-w-0 rounded bg-panel-raised p-3 text-[12px] text-primary">
    {/* A long request clamps to two lines; the whole text stays in the tooltip and the accessible name. */}
    <h4 id={titleId} className="line-clamp-2 break-words font-medium" title={card.title}>{card.title}</h4>
    {card.project ? <p className="break-words text-secondary">{card.project}</p> : null}
    {card.direction ? <p className="break-words text-secondary">{card.direction}</p> : null}
    <p className="mt-2 tabular-nums">{card.progress ? `${card.status} · ${card.progress}` : card.status}</p>
    {card.detail ? <p className="break-words text-secondary">{card.detail}</p> : null}
    {card.spend ? <p data-activity-spend="true" className="break-words tabular-nums text-secondary">{card.spend}</p> : null}
    {card.partial ? <p className="mt-2 border-l-2 border-warn pl-2">{COPY.partial}</p> : null}
    {card.origin !== 'live' ? <p className="mt-2 text-secondary">{COPY[card.origin]}</p> : null}
    {!card.snapshotsAvailable ? <p className="text-secondary">{COPY.snapshotsUnavailable}</p> : null}
    {reviewUnavailableReason ? <p id={reviewReasonId} className="mt-2 text-secondary">{reviewUnavailableReason}</p> : null}
    <div className="mt-3 flex flex-wrap gap-3">
      <button ref={reviewButtonRef} type="button" className={ASK_CONTROL_CLASS}
        aria-labelledby={`${reviewActionId} ${titleId}`}
        aria-describedby={reviewUnavailableReason ? reviewReasonId : undefined}
        disabled={Boolean(reviewUnavailableReason)}
        onClick={() => onOpenReview(card.review)}><span id={reviewActionId}>{card.review.kind === 'engine' ? COPY.openRequest : COPY.openReview}</span></button>
      {card.canStop && onStop ? <button type="button" className={ASK_CONTROL_CLASS}
        aria-labelledby={`${stopActionId} ${titleId}`}
        onClick={() => onStop(card.review)}><span id={stopActionId}>{stopLabel}</span></button> : null}
    </div>
  </article>;
}
