import { useId } from 'react';
import { ActivityCard } from './ActivityCard';
import { ACTIVITY_COPY as COPY, activityEmptyCopy, type ActivitySavedReadState } from './activityCopy';
import { groupActivityCards, type ActivityCardView, type ActivityReviewTarget, type ActivitySection } from './activityProjection';

export interface ActivityPanelProps {
  readonly cards: readonly ActivityCardView[];
  readonly reviewUnavailableReasonsByKey?: Readonly<Record<string, string>>;
  readonly savedReadState?: ActivitySavedReadState;
  readonly onOpenReview: (target: ActivityReviewTarget) => void;
  readonly onStop?: (target: ActivityReviewTarget) => void;
}
const ORDER: readonly ActivitySection[] = ['attention', 'current', 'parked', 'completed'];
export function ActivityPanel({ cards, onOpenReview, onStop, reviewUnavailableReasonsByKey, savedReadState = 'ready' }: ActivityPanelProps) {
  const id = useId();
  const groups = groupActivityCards(cards);
  return <section aria-labelledby={id} className="grid min-w-0 gap-4 p-3 text-primary">
    <h2 id={id} className="text-[13px] font-medium">{COPY.title}</h2>
    <p className="text-[12px] leading-5 text-secondary">{COPY.history}</p>
    {!cards.length ? <p className="text-[12px] text-secondary">{activityEmptyCopy(savedReadState)}</p> : null}
    {ORDER.map(section => groups[section].length ? <section key={section} aria-labelledby={`${id}-${section}`} className="grid min-w-0 gap-2">
      <h3 id={`${id}-${section}`} className="text-[12px] font-medium">{COPY[section]} ({groups[section].length})</h3>
      {groups[section].map(card => <ActivityCard key={card.key} card={card} onOpenReview={onOpenReview} onStop={onStop}
        reviewUnavailableReason={reviewUnavailableReasonsByKey?.[card.key]} />)}
    </section> : null)}
  </section>;
}
