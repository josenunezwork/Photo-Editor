import type { ReactNode } from 'react';

import type { BlendIfReviewContext } from '@/ui/panels/blend-if-review-lazy/useBlendIfReview';
import { ReviewOnDemand } from '@/ui/panels/ReviewOnDemand';
import { BLEND_IF_REVIEW_COPY as COPY } from './blendIfReviewCopy';

const loadReview = async () => (await import('@/ui/panels/blend-if-review-lazy/BlendIfReviewSession')).BlendIfReviewSession;

/** `resetButton` shares the launch button's row, so the widget's two buttons read as one pair. */
export function BlendIfReviewLauncher({ resetButton, ...context }: BlendIfReviewContext & { resetButton?: ReactNode }) {
  return <ReviewOnDemand context={context} copy={COPY} load={loadReview}>{(open, busy) => <div className="grid grid-cols-2 gap-1">
    <button aria-disabled={busy || undefined}
      className="btn btn-quiet focus-ring mo-press h-7 min-h-7 w-full rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      disabled={!context.active} onClick={(event) => open(event.currentTarget)} type="button">{COPY.launch}</button>
    {resetButton}
  </div>}</ReviewOnDemand>;
}
