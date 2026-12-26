import type { RampContext } from '@/ui/panels/gradient-ramp-lazy/useGradientRampReview';
import { ReviewOnDemand } from '@/ui/panels/ReviewOnDemand';
import { GRADIENT_RAMP_REVIEW_COPY as COPY } from './gradientRampReviewCopy';

const loadReview = async () => (await import('@/ui/panels/gradient-ramp-lazy/GradientRampReviewSession')).GradientRampReviewSession;

export function GradientRampReviewLauncher(context: RampContext) {
  return <ReviewOnDemand context={context} copy={COPY} load={loadReview}>{(open, busy) => <button aria-disabled={busy || undefined}
    className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
    disabled={!context.active} onClick={(event) => open(event.currentTarget)} type="button">{COPY.launch}</button>}</ReviewOnDemand>;
}
