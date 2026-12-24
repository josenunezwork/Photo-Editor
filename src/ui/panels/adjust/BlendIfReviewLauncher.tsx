import type { ReactNode } from 'react';

import type { BlendIfReviewContext } from './useBlendIfReview';
import { useBlendIfReview } from './useBlendIfReview';
import { BLEND_IF_REVIEW_COPY as COPY } from './blendIfReviewCopy';

/** `resetButton` shares the launch button's row, so the widget's two buttons read as one pair. */
export function BlendIfReviewLauncher({ resetButton, ...context }: BlendIfReviewContext & { resetButton?: ReactNode }) {
  const review = useBlendIfReview(context);
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <div className="space-y-2">
    <div className="grid grid-cols-2 gap-1">
    <button aria-disabled={review.visit !== null || undefined}
      className="btn btn-quiet focus-ring mo-press h-7 min-h-7 w-full rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      disabled={!context.active} onClick={(event) => {
        if (review.visit) return;
        event.currentTarget.focus({ preventScroll: true });
        void review.open(new WeakRef(event.currentTarget));
      }} type="button">{COPY.launch}</button>
    {resetButton}
    </div>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-blend-if-loading-visit={review.visit.owner.token}
      className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original} owner={review.visit.owner} /> : null}
  </div>;
}
