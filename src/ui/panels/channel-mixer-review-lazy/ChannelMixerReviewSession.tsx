import { useReviewPress, type ReviewSessionProps } from '@/ui/panels/ReviewOnDemand';
import { CHANNEL_MIXER_REVIEW_COPY as COPY } from '@/ui/panels/adjust/channelMixerReviewCopy';
import { useChannelMixerReview, type ChannelMixerReviewContext } from './useChannelMixerReview';

/** The Channel Mixer review from the press on its button until it closes. */
export function ChannelMixerReviewSession({ onBusyChange, press, ...context }: ChannelMixerReviewContext & ReviewSessionProps) {
  const review = useChannelMixerReview(context);
  useReviewPress({ onBusyChange, press }, review.visit !== null, ({ opener }) => { void review.open(opener); });
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-channel-mixer-loading-visit={review.visit.owner.token}
      className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original} owner={review.visit.owner} /> : null}
  </>;
}
