import type { ReactNode } from 'react';
import type { EffectColorReviewContext } from '@/ui/panels/effect-color-review-lazy/useEffectColorReview';
import { ReviewOnDemand } from '@/ui/panels/ReviewOnDemand';
import { EFFECT_COLOR_REVIEW_COPY as COPY } from './effectColorReviewCopy';

export type OpenEffectColorReview = (opener: HTMLElement, parameter?: string) => void;

const loadReview = async () => (await import('@/ui/panels/effect-color-review-lazy/EffectColorReviewSession')).EffectColorReviewSession;

export function EffectColorReviewLauncher({ children, ...context }: EffectColorReviewContext & {
  readonly children: (open: OpenEffectColorReview) => ReactNode;
}) {
  return <ReviewOnDemand context={context} copy={COPY} load={loadReview}>{children}</ReviewOnDemand>;
}
