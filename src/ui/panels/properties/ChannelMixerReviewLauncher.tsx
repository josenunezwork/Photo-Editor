import type { ChannelMixerReviewContext } from './useChannelMixerReview';
import { useChannelMixerReview } from './useChannelMixerReview';
import { CHANNEL_MIXER_REVIEW_COPY as COPY } from './channelMixerReviewCopy';

export function ChannelMixerReviewLauncher(context: ChannelMixerReviewContext) {
  const review = useChannelMixerReview(context);
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <div className="space-y-2">
    <button aria-disabled={review.visit !== null || undefined}
      className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
      disabled={!context.active} onClick={(event) => {
        if (review.visit) return;
        event.currentTarget.focus({ preventScroll: true });
        void review.open(new WeakRef(event.currentTarget));
      }} type="button">{COPY.launch}</button>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button ref={review.closeLoadingRef} data-channel-mixer-loading-visit={review.visit.owner.token}
      className="focus-ring rounded border border-border px-2 py-1 text-[12px] text-primary hover:bg-hover"
      onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original} owner={review.visit.owner} /> : null}
  </div>;
}
