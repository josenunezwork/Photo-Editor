import { X } from 'lucide-react';

import { Tooltip } from '@/ui/primitives/Tooltip';
import { SECONDARY } from './projectButtonStyles';
import type { SampleTourHintView } from './sampleTourSteps';

export const SAMPLE_TOUR_COPY = Object.freeze({
  making: 'Each photo changes below when its draft is done.',
  review: 'See all six together the way a shopper would, most different first.',
  reviewAction: 'See Them Together',
  own: 'That is the whole round. It works the same way on your own photos.',
  ownAction: 'Go to Start',
  dismiss: 'Dismiss Tip',
});

/** One quiet line in the band's panel, on the sample project only. */
export function SampleTourHint({ hint, onReview, onStart, onDismiss }: {
  hint: SampleTourHintView;
  /** Null while there is no finished run to open. */
  onReview: ((opener: HTMLButtonElement) => void) | null;
  onStart: () => void;
  onDismiss: () => void;
}) {
  const own = hint.step === 'own-photos';
  return (
    <div className="flex min-h-7 items-center gap-2 text-[12px] text-secondary" data-sample-tour-hint={hint.making ? 'making' : hint.step}>
      <p className="min-w-0">{hint.making ? SAMPLE_TOUR_COPY.making : own ? SAMPLE_TOUR_COPY.own : SAMPLE_TOUR_COPY.review}</p>
      {hint.making ? null : own
        ? <button className={SECONDARY} onClick={onStart} type="button">{SAMPLE_TOUR_COPY.ownAction}</button>
        : onReview ? <button className={SECONDARY} onClick={event => onReview(event.currentTarget)} type="button">{SAMPLE_TOUR_COPY.reviewAction}</button> : null}
      <Tooltip content={SAMPLE_TOUR_COPY.dismiss} side="top">
        <button aria-label={SAMPLE_TOUR_COPY.dismiss} className="focus-ring ml-auto grid h-7 w-7 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          data-sample-tour-dismiss="true" onClick={onDismiss} type="button"><X aria-hidden="true" className="size-3.5" /></button>
      </Tooltip>
    </div>
  );
}
