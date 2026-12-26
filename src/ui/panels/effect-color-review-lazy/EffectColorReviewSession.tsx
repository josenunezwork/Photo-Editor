import { useReviewPress, type ReviewSessionProps } from '@/ui/panels/ReviewOnDemand';
import { EFFECT_COLOR_REVIEW_COPY as COPY } from '@/ui/panels/adjust/effectColorReviewCopy';
import { useEffectColorReview, type EffectColorReviewContext } from './useEffectColorReview';

/** The review of one effect's color from the press on its button until it closes. */
export function EffectColorReviewSession({ onBusyChange, press, ...context }: EffectColorReviewContext & ReviewSessionProps) {
  const review = useEffectColorReview(context);
  useReviewPress({ onBusyChange, press }, review.visit !== null, ({ opener, parameter }) => { void review.open(parameter, opener); });
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-effect-color-loading-visit={review.visit.owner.token}
      className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original}
      owner={review.visit.owner} sources={review.visit.sources} /> : null}
  </>;
}
