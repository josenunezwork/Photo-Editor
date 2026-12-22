import { useId, useLayoutEffect, useRef } from 'react';
import { ActivityCard, type ActivityReviewFocusHandoffV1 } from './ActivityCard';
import { ACTIVITY_COPY as COPY, activityEmptyCopy, type ActivitySavedReadState } from './activityCopy';
import { groupActivityCards, type ActivityCardView, type ActivityReviewTarget, type ActivitySection } from './activityProjection';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

export interface ActivityPanelProps {
  readonly cards: readonly ActivityCardView[];
  readonly reviewUnavailableReasonsByKey?: Readonly<Record<string, string>>;
  readonly savedReadState?: ActivitySavedReadState;
  readonly onOpenReview: (target: ActivityReviewTarget) => void;
  readonly onStop?: (target: ActivityReviewTarget) => void;
  /** Inside Ask, whose body already shows the Activity heading and gutter: no second title, no extra inset. */
  readonly embedded?: boolean;
}
const ORDER: readonly ActivitySection[] = ['attention', 'current', 'parked', 'completed'];
export function ActivityPanel({ cards, embedded, onOpenReview, onStop, reviewUnavailableReasonsByKey, savedReadState = 'ready' }: ActivityPanelProps) {
  const id = useId();
  const groups = groupActivityCards(cards);
  const handoff = useRef<ActivityReviewFocusHandoffV1>({ live: true, request: null });
  useLayoutEffect(() => {
    const owner = handoff.current;
    owner.live = true;
    return () => { owner.live = false; owner.request = null; };
  }, []);
  useLayoutEffect(() => {
    const request = handoff.current.request;
    handoff.current.request = null;
    const replacement = request?.replacement;
    const ownerDocument = replacement?.ownerDocument;
    if (!request || request.button.isConnected || request.button.ownerDocument !== ownerDocument || !replacement || !replacement.isConnected || replacement.disabled || !ownerDocument || ownerDocument.hidden || !ownerDocument.hasFocus()) return;
    if (replacement.closest('[hidden], [inert], [aria-hidden="true"]')) return;
    const active = ownerDocument.activeElement;
    if (active && active !== ownerDocument.body && active.isConnected) return;
    replacement.focus({ preventScroll: true });
  });
  return <section aria-labelledby={id} className={`grid min-w-0 gap-4 text-primary ${embedded ? '' : 'p-3'}`}>
    <h2 id={id} className={embedded ? 'sr-only' : 'text-[13px] font-medium'}>{COPY.title}</h2>
    {!cards.length ? <>
      <p className="text-[12px] leading-5 text-secondary">{COPY.history}</p>
      {savedReadState === 'ready' ? <DialogEmptyState message={activityEmptyCopy(savedReadState)} spot="requests" />
        : <p className="p-6 text-center text-[12px] text-secondary">{activityEmptyCopy(savedReadState)}</p>}
    </> : null}
    {ORDER.map(section => groups[section].length ? <section key={section} aria-labelledby={`${id}-${section}`} className="grid min-w-0 gap-2">
      <h3 id={`${id}-${section}`} className="text-[12px] font-medium tabular-nums">{COPY[section]} ({groups[section].length})</h3>
      {groups[section].map(card => <ActivityCard key={card.key} card={card} section={section} handoff={handoff.current} onOpenReview={onOpenReview} onStop={onStop}
        reviewUnavailableReason={reviewUnavailableReasonsByKey?.[card.key]} />)}
    </section> : null)}
  </section>;
}
