import {
  isCompositeChannelView,
  type ChannelTarget,
  type ChannelView,
  type ColorChannelId,
} from '@/model/EditorValueTypes';
import type { ChannelRowId } from '@/state/slices/channelsSlice';

/**
 * Pure presentation for the Channels panel — labels, swatches, and the derived selected/visible
 * state — kept out of the component so the wording and the row logic are testable without a DOM.
 */

export interface ChannelRow {
  id: ChannelRowId;
  label: string;
  /** True when this row is the paint target (or, for composite, when nothing is restricted). */
  targeted: boolean;
  visible: boolean;
  selectLabel: string;
  visibilityLabel: string;
  visibilityTooltip: string;
  /** A CSS gradient standing in for the channel, matching the Blend If track's convention. */
  swatch: string;
  shortcut?: string;
}

const CHANNEL_LABEL: Record<ColorChannelId, string> = {
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  alpha: 'Alpha',
};

const CHANNEL_SWATCH: Record<ColorChannelId, string> = {
  red: 'linear-gradient(to right, rgb(0 0 0), rgb(255 0 0))',
  green: 'linear-gradient(to right, rgb(0 0 0), rgb(0 255 0))',
  blue: 'linear-gradient(to right, rgb(0 0 0), rgb(0 0 255))',
  alpha: 'linear-gradient(to right, rgb(0 0 0), rgb(255 255 255))',
};

const COMPOSITE_SWATCH = 'linear-gradient(to right, rgb(255 0 0), rgb(0 255 0), rgb(0 0 255))';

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
    swatch: COMPOSITE_SWATCH,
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
      swatch: CHANNEL_SWATCH[channel],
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
    selectLabel: 'View the composite transparency as greyscale',
    swatch: CHANNEL_SWATCH.alpha,
    targeted: false,
    visibilityTooltip: view.alpha ? 'Hide transparency' : 'View the composite transparency',
    visibilityLabel: view.alpha ? 'Hide transparency' : 'View the composite transparency',
    visible: view.alpha,
  });

  return rows;
}

/** One sentence naming what a stroke will currently write. */
export function channelTargetSummary(target: ChannelTarget): string {
  const names = (['red', 'green', 'blue'] as const).filter((channel) => target[channel]);

  if (names.length === 3) {
    return 'Strokes write every colour channel.';
  }

  if (names.length === 0) {
    return 'No colour channel is selected, so strokes write nothing.';
  }

  const labels = names.map((channel) => CHANNEL_LABEL[channel]);
  const list = labels.length === 1
    ? labels[0]
    : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;

  return `Strokes write ${list} only.`;
}

/**
 * The panel-header badge: 'RGB' when nothing is restricted or hidden, otherwise the initials of
 * what is in play. Short by necessity — the badge sits in a narrow panel header.
 */
export function channelBadgeLabel(view: ChannelView, target: ChannelTarget): string {
  if (view.alpha) {
    return 'A';
  }

  const restricted = !(target.red && target.green && target.blue);
  const hidden = !isCompositeChannelView(view);

  if (!restricted && !hidden) {
    return 'RGB';
  }

  const source = restricted ? target : view;
  const initials = (['red', 'green', 'blue'] as const)
    .filter((channel) => source[channel])
    .map((channel) => channel[0].toUpperCase())
    .join('');

  return initials || '—';
}
