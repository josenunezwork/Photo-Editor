import { describe, expect, it } from 'vitest';

import { ALL_CHANNELS_TARGETED, ALL_CHANNELS_VISIBLE } from '@/model/EditorValueTypes';

import { createChannelsSlice, type ChannelsSliceState } from './channelsSlice';

function harness() {
  let state: ChannelsSliceState = {
    channelTarget: ALL_CHANNELS_TARGETED,
    channelView: ALL_CHANNELS_VISIBLE,
  };
  const slice = createChannelsSlice<ChannelsSliceState>({
    get: () => state,
    set: (partial) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
    },
  });
  return { slice, state: () => state };
}

describe('channels slice', () => {
  it('starts on the ordinary composite', () => {
    const { state } = harness();
    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
    expect(state().channelTarget).toEqual(ALL_CHANNELS_TARGETED);
  });

  it('targets and shows a channel when its row is selected', () => {
    const { slice, state } = harness();
    slice.selectChannelRow('green');

    expect(state().channelView).toEqual({ alpha: false, blue: false, green: true, red: false });
    expect(state().channelTarget).toEqual({ alpha: false, blue: false, green: true, red: false });
  });

  it('keeps visibility independent of the paint target', () => {
    // The whole point of two fields: turn the composite view back on and keep painting into green.
    const { slice, state } = harness();
    slice.selectChannelRow('green');
    slice.setChannelVisible('red', true);
    slice.setChannelVisible('blue', true);

    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
    expect(state().channelTarget).toEqual({ alpha: false, blue: false, green: true, red: false });
  });

  it('does not re-aim the brush when alpha is inspected', () => {
    const { slice, state } = harness();
    slice.selectChannelRow('red');
    slice.selectChannelRow('alpha');

    expect(state().channelView).toEqual({ alpha: true, blue: false, green: false, red: true });
    // Looking at coverage must not silently change what a stroke writes.
    expect(state().channelTarget).toEqual({ alpha: false, blue: false, green: false, red: true });
  });

  it('restores the previous RGB subset after alpha inspection', () => {
    const { slice, state } = harness();
    slice.selectChannelRow('blue');
    slice.setChannelVisible('red', true);
    const previousView = state().channelView;
    const previousTarget = state().channelTarget;

    slice.selectChannelRow('alpha');
    expect(state().channelView).toEqual({ ...previousView, alpha: true });
    expect(state().channelTarget).toEqual(previousTarget);

    slice.setChannelVisible('alpha', false);
    expect(state().channelView).toEqual(previousView);
    expect(state().channelTarget).toEqual(previousTarget);
  });

  it('lets alpha and the colour channels exclude each other', () => {
    const { slice, state } = harness();
    slice.setChannelVisible('alpha', true);
    expect(state().channelView.alpha).toBe(true);

    slice.setChannelVisible('red', true);
    expect(state().channelView.alpha).toBe(false);
  });

  it('restores both fields from the composite row', () => {
    const { slice, state } = harness();
    slice.selectChannelRow('blue');
    slice.selectChannelRow('composite');

    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
    expect(state().channelTarget).toEqual(ALL_CHANNELS_TARGETED);
  });

  it('ignores a visibility toggle that changes nothing', () => {
    const { slice, state } = harness();
    const before = state().channelView;
    slice.setChannelVisible('red', true);
    expect(state().channelView).toBe(before);
  });

  it('resets both fields', () => {
    const { slice, state } = harness();
    slice.selectChannelRow('red');
    slice.resetChannels();

    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
    expect(state().channelTarget).toEqual(ALL_CHANNELS_TARGETED);
  });

  it('restores the composite VIEW from the eyeball without releasing the paint target', () => {
    // The composite eyeball is the control that makes "watch the full-colour result while painting
    // into one channel" possible, so it must not do the row click's job.
    const { slice, state } = harness();
    slice.selectChannelRow('red');
    slice.showAllChannelsVisible();

    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
    expect(state().channelTarget).toEqual({ alpha: false, blue: false, green: false, red: true });
  });

  it('clears an alpha inspection from the composite eyeball too', () => {
    const { slice, state } = harness();
    slice.setChannelVisible('alpha', true);
    slice.showAllChannelsVisible();

    expect(state().channelView).toEqual(ALL_CHANNELS_VISIBLE);
  });
});
