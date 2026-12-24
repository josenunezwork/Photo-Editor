import type { ReactNode } from 'react';
import { useEffectColorReview, type EffectColorReviewContext } from './useEffectColorReview';
import { EFFECT_COLOR_REVIEW_COPY as COPY } from './effectColorReviewCopy';

export type OpenEffectColorReview = (parameter: string, opener: WeakRef<HTMLElement>) => void;

export function EffectColorReviewLauncher({ children, ...context }: EffectColorReviewContext & {
  readonly children: (open: OpenEffectColorReview) => ReactNode;
}) {
  const review = useEffectColorReview(context);
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <div className="space-y-2">
    {children((parameter, opener) => { void review.open(parameter, opener); })}
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-effect-color-loading-visit={review.visit.owner.token}
      className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original}
      owner={review.visit.owner} sources={review.visit.sources} /> : null}
  </div>;
}
