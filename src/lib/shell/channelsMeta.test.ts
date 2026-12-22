import { describe, expect, it } from 'vitest';

import {
  ALL_CHANNELS_TARGETED,
  ALL_CHANNELS_VISIBLE,
  channelViewUniforms,
  channelWriteMask,
  isCompositeChannelView,
  type ChannelTarget,
  type ChannelView,
} from '@/model/EditorValueTypes';

import { channelBadgeDetail, channelBadgeLabel, channelRows, channelTargetSummary } from './channelsMeta';

const view = (partial: Partial<ChannelView>): ChannelView => ({ ...ALL_CHANNELS_VISIBLE, ...partial });
const target = (partial: Partial<ChannelTarget>): ChannelTarget => ({ ...ALL_CHANNELS_TARGETED, ...partial });

describe('channelViewUniforms', () => {
  it('reports the ordinary composite when every colour channel is on', () => {
    expect(channelViewUniforms(ALL_CHANNELS_VISIBLE)).toEqual({ mode: 0, mask: [1, 1, 1] });
    expect(isCompositeChannelView(ALL_CHANNELS_VISIBLE)).toBe(true);
  });

  it('shows a single channel as grey, which is the raw component and not a luma', () => {
    // Mode 1 dots the encoded colour with the mask, so a one-hot mask yields exactly that
    // component. Weighting it as luminance would make the canvas disagree with the Levels and
    // Curves per-channel histograms.
    expect(channelViewUniforms(view({ green: false, blue: false }))).toEqual({ mode: 1, mask: [1, 0, 0] });
  });

  it('zeroes the hidden components when two channels are shown', () => {
    expect(channelViewUniforms(view({ blue: false }))).toEqual({ mode: 2, mask: [1, 1, 0] });
  });

  it('lets alpha supersede the colour channels entirely', () => {
    expect(channelViewUniforms(view({ alpha: true }))).toEqual({ mode: 3, mask: [0, 0, 0] });
  });

  it('presents an empty selection as black rather than silently falling back to the composite', () => {
    // Falling back would contradict the panel's own checkboxes.
    expect(channelViewUniforms(view({ red: false, green: false, blue: false })))
      .toEqual({ mode: 2, mask: [0, 0, 0] });
  });
});

describe('channelWriteMask', () => {
  it('is unrestricted when every colour channel is targeted', () => {
    expect(channelWriteMask(ALL_CHANNELS_TARGETED)).toEqual([1, 1, 1, 1]);
  });

  it('leaves coverage alone when a colour channel is targeted', () => {
    // Alpha must stay 0 in the mask: painting into red should not carve or add transparency.
    expect(channelWriteMask(target({ green: false, blue: false }))).toEqual([1, 0, 0, 0]);
  });

  it('is binary, which is what keeps the paint path agreeing with the view', () => {
    // The paint shader mixes toward `dst` in LINEAR space while the view picks channels in DISPLAY
    // space; the two only agree while every component is strictly 0 or 1.
    for (const mask of [
      channelWriteMask(ALL_CHANNELS_TARGETED),
      channelWriteMask(target({ red: false })),
      channelWriteMask(target({ red: false, green: false, blue: false })),
    ]) {
      for (const component of mask) {
        expect(component === 0 || component === 1).toBe(true);
      }
    }
  });
});

describe('channelRows', () => {
  it('marks the composite row as the target when nothing is restricted', () => {
    const rows = channelRows(ALL_CHANNELS_VISIBLE, ALL_CHANNELS_TARGETED);
    expect(rows.map((row) => row.id)).toEqual(['composite', 'red', 'green', 'blue', 'alpha']);
    expect(rows[0]).toMatchObject({ targeted: true, visible: true });
    expect(rows.slice(1).every((row) => !row.targeted)).toBe(true);
  });

  it('moves the target onto a colour row once one is selected', () => {
    const rows = channelRows(view({ green: false, blue: false }), target({ green: false, blue: false }));
    expect(rows.find((row) => row.id === 'composite')?.targeted).toBe(false);
    expect(rows.find((row) => row.id === 'red')?.targeted).toBe(true);
  });

  it('never marks alpha as a paint target, because it is inspection only', () => {
    const rows = channelRows(view({ alpha: true, red: false, green: false, blue: false }), ALL_CHANNELS_TARGETED);
    const alpha = rows.find((row) => row.id === 'alpha');
    expect(alpha?.visible).toBe(true);
    expect(alpha?.targeted).toBe(false);
    expect(alpha?.selectLabel).toBe('View transparency in gray');
  });

  it('gives every row a distinct accessible name for both controls', () => {
    const rows = channelRows(ALL_CHANNELS_VISIBLE, ALL_CHANNELS_TARGETED);
    const names = rows.flatMap((row) => [row.selectLabel, row.visibilityLabel]);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('channelTargetSummary', () => {
  it('says plainly what a stroke will write', () => {
    expect(channelTargetSummary(ALL_CHANNELS_TARGETED)).toBe('Painting changes every color channel.');
    expect(channelTargetSummary(target({ green: false, blue: false }))).toBe('Painting changes Red only.');
    expect(channelTargetSummary(target({ blue: false }))).toBe('Painting changes Red and Green only.');
  });

  it('does not pretend an empty selection paints', () => {
    expect(channelTargetSummary(target({ red: false, green: false, blue: false })))
      .toBe('No color channel is chosen, so painting changes nothing.');
  });
});

describe('channelBadgeLabel', () => {
  it('reads RGB only when nothing is hidden and nothing is restricted', () => {
    expect(channelBadgeLabel(ALL_CHANNELS_VISIBLE, ALL_CHANNELS_TARGETED)).toBe('RGB');
  });

  it('names the paint target when one is set', () => {
    expect(channelBadgeLabel(view({ green: false, blue: false }), target({ green: false, blue: false }))).toBe('Red');
  });

  it('names the visible set when only visibility differs', () => {
    // Hiding blue while still painting everything is a legal state, and the badge should say so.
    expect(channelBadgeLabel(view({ blue: false }), ALL_CHANNELS_TARGETED)).toBe('Red, Green');
  });

  it('reads Alpha while inspecting transparency', () => {
    expect(channelBadgeLabel(view({ alpha: true }), ALL_CHANNELS_TARGETED)).toBe('Alpha');
  });
});

describe('channelBadgeDetail', () => {
  it('says nothing while every channel is shown and painted', () => {
    expect(channelBadgeDetail(ALL_CHANNELS_VISIBLE, ALL_CHANNELS_TARGETED)).toBeNull();
  });

  it('names painting and viewing apart', () => {
    expect(channelBadgeDetail(ALL_CHANNELS_VISIBLE, target({ green: false, blue: false }))).toBe('Painting into Red only');
    expect(channelBadgeDetail(view({ blue: false }), ALL_CHANNELS_TARGETED)).toBe('Showing Red and Green');
    expect(channelBadgeDetail(view({ alpha: true }), target({ red: false }))).toBe('Painting into Green and Blue only. Showing transparency');
  });
});
