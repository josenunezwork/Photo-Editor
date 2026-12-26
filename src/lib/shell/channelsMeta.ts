import {
  isCompositeChannelView,
  type ChannelTarget,
  type ChannelView,
  type ColorChannelId,
} from '@/model/EditorValueTypes';

export const CHANNEL_LABEL: Record<ColorChannelId, string> = {
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  alpha: 'Alpha',
};

export function channelList(channels: readonly ColorChannelId[]): string {
  const labels = channels.map((channel) => CHANNEL_LABEL[channel]);

  return labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** The panel-header badge: 'RGB' when nothing is restricted or hidden, otherwise the channels in play. */
export function channelBadgeLabel(view: ChannelView, target: ChannelTarget): string {
  if (view.alpha) {
    return CHANNEL_LABEL.alpha;
  }

  const restricted = !(target.red && target.green && target.blue);

  if (!restricted && isCompositeChannelView(view)) {
    return 'RGB';
  }

  const source = restricted ? target : view;

  return (['red', 'green', 'blue'] as const)
    .filter((channel) => source[channel])
    .map((channel) => CHANNEL_LABEL[channel])
    .join(', ') || 'None';
}

/** The badge as a sentence, naming painting and viewing apart because either can be on without the other. */
export function channelBadgeDetail(view: ChannelView, target: ChannelTarget): string | null {
  const painted = (['red', 'green', 'blue'] as const).filter((channel) => target[channel]);
  const shown = (['red', 'green', 'blue'] as const).filter((channel) => view[channel]);
  const parts: string[] = [];

  if (painted.length < 3) {
    parts.push(painted.length === 0 ? 'Painting into no color channel' : `Painting into ${channelList(painted)} only`);
  }

  if (view.alpha) {
    parts.push('Showing transparency');
  } else if (!isCompositeChannelView(view)) {
    parts.push(shown.length === 0 ? 'Showing no channel' : `Showing ${channelList(shown)}`);
  }

  return parts.length > 0 ? parts.join('. ') : null;
}
