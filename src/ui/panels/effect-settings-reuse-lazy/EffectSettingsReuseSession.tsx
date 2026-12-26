import { useReviewPress, type ReviewSessionProps } from '@/ui/panels/ReviewOnDemand';
import { EFFECT_SETTINGS_REUSE_COPY as COPY } from '@/ui/panels/adjust/effectSettingsReuseCopy';
import { useEffectSettingsReuse, type EffectSettingsReuseContext } from './useEffectSettingsReuse';

/** Use Settings From, from the press on its button until it closes. */
export function EffectSettingsReuseSession({ onBusyChange, press, ...context }: EffectSettingsReuseContext & ReviewSessionProps) {
  const review = useEffectSettingsReuse(context);
  useReviewPress({ onBusyChange, press }, review.visit !== null, ({ opener }) => { void review.open(opener); });
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-effect-settings-reuse-loading-visit={review.visit.owner.token}
      className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} owner={review.visit.owner} /> : null}
  </>;
}
