import { isCompositeChannelView, type ChannelTarget, type ChannelView } from '@/model/EditorValueTypes';
import type { ChannelRowId } from '@/state/slices/channelsSlice';

import { CHANNEL_LABEL, channelList } from './channelsMeta';

/** What the Channels panel shows of each channel. The panel's header has its own words in `channelsMeta.ts`: it stands there while the panel is closed. */
export interface ChannelRow {
  id: ChannelRowId;
  label: string;
  /** True when this row is the paint target (or, for composite, when nothing is restricted). */
  targeted: boolean;
  visible: boolean;
  selectLabel: string;
  visibilityLabel: string;
  visibilityTooltip: string;
  shortcut?: string;
}

export function channelRows(view: ChannelView, target: ChannelTarget): ChannelRow[] {
  const composite = isCompositeChannelView(view);
  const unrestricted = target.red && target.green && target.blue;
  // While alpha is being inspected it supersedes the colour view, so the colour rows must read as
  // hidden even though their own flags are still set — otherwise the eyeballs contradict the canvas.
  const colourVisible = (channel: 'red' | 'green' | 'blue'): boolean => !view.alpha && view[channel];

  const rows: ChannelRow[] = [{
    id: 'composite',
    label: 'RGB',
    selectLabel: 'Show every channel and paint without restriction',
    shortcut: undefined,
    targeted: unrestricted,
    visibilityTooltip: 'Show every channel',
    visibilityLabel: 'Show every channel',
    visible: composite,
  }];

  for (const channel of ['red', 'green', 'blue'] as const) {
    const label = CHANNEL_LABEL[channel];
    rows.push({
      id: channel,
      label,
      selectLabel: `View ${label} and restrict painting to it`,
      targeted: !unrestricted && target[channel],
      visibilityTooltip: colourVisible(channel) ? `Hide ${label}` : `Show ${label}`,
      visibilityLabel: colourVisible(channel) ? `Hide ${label}` : `Show ${label}`,
      visible: colourVisible(channel),
    });
  }

  rows.push({
    id: 'alpha',
    label: 'Alpha',
    // Alpha is inspection only, so its row says so rather than implying a brush target.
    selectLabel: 'View transparency in gray',
    targeted: false,
    visibilityTooltip: view.alpha ? 'Hide transparency' : 'Show transparency',
    visibilityLabel: view.alpha ? 'Hide transparency' : 'Show transparency',
    visible: view.alpha,
  });

  return rows;
}

/** One sentence naming what a stroke will currently write. */
export function channelTargetSummary(target: ChannelTarget): string {
  const names = (['red', 'green', 'blue'] as const).filter((channel) => target[channel]);

  if (names.length === 3) {
    return 'Painting changes every color channel.';
  }

  if (names.length === 0) {
    return 'No color channel is chosen, so painting changes nothing.';
  }

  return `Painting changes ${channelList(names)} only.`;
}
