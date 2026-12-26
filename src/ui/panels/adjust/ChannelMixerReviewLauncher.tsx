import type { ChannelMixerReviewContext } from '@/ui/panels/channel-mixer-review-lazy/useChannelMixerReview';
import { ReviewOnDemand } from '@/ui/panels/ReviewOnDemand';
import { CHANNEL_MIXER_REVIEW_COPY as COPY } from './channelMixerReviewCopy';

const loadReview = async () => (await import('@/ui/panels/channel-mixer-review-lazy/ChannelMixerReviewSession')).ChannelMixerReviewSession;

export function ChannelMixerReviewLauncher(context: ChannelMixerReviewContext) {
  return <ReviewOnDemand context={context} copy={COPY} load={loadReview}>{(open, busy) => <button aria-disabled={busy || undefined}
    className="btn btn-quiet focus-ring mo-press min-h-9 w-full rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
    disabled={!context.active} onClick={(event) => open(event.currentTarget)} type="button">{COPY.launch}</button>}</ReviewOnDemand>;
}
