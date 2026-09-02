import { describe, expect, it } from 'vitest';

import { DEFAULT_BLEND_IF, OPEN_BLEND_IF_RANGE, type BlendIf } from '@/model/Layer';

import {
  blendIfCoalesceKey,
  blendIfPairIsSplit,
  blendIfRangeToStops,
  blendIfStopAriaLabel,
  blendIfSummary,
  blendIfTrackGradient,
  stopsToBlendIfRange,
} from './blendIfMeta';

const SPLIT: BlendIf = {
  channel: 'blue',
  thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
  underlying: OPEN_BLEND_IF_RANGE,
};

describe('stop conversion', () => {
  it('round-trips a range through the control\'s array form', () => {
    expect(stopsToBlendIfRange(blendIfRangeToStops(SPLIT.thisLayer))).toEqual(SPLIT.thisLayer);
  });

  it('canonicalizes an array the control could never produce', () => {
    // Radix keeps its thumbs sorted, but a typed numeric entry can arrive in any order.
    expect(stopsToBlendIfRange([200, 10, 250, 60]))
      .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
  });

  it('reads a short array as an un-split stop rather than collapsing the range', () => {
    // One typed value means "hard cut at 50", not "everything above 50 is excluded". The absent
    // fade half defaults to its partner, which is exactly Photoshop's un-split stop.
    expect(stopsToBlendIfRange([50])).toEqual({ blackFull: 50, blackFade: 50, whiteFade: 255, whiteFull: 255 });
  });
});

describe('blendIfSummary', () => {
  it('reads Off for absent and for fully open', () => {
    expect(blendIfSummary(undefined)).toBe('Off');
    expect(blendIfSummary(DEFAULT_BLEND_IF)).toBe('Off');
    // A channel choice alone changes nothing about the render, so it must not read as active.
    expect(blendIfSummary({ ...DEFAULT_BLEND_IF, channel: 'red' })).toBe('Off');
  });

  it('names the channel and which band is doing work', () => {
    expect(blendIfSummary(SPLIT)).toBe('Blue · This Layer');
    expect(blendIfSummary({
      ...DEFAULT_BLEND_IF,
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 200 },
    })).toBe('Gray · Underlying Layer');
    expect(blendIfSummary({ ...SPLIT, underlying: SPLIT.thisLayer })).toBe('Blue · both bands');
  });
});

describe('blendIfPairIsSplit', () => {
  it('is false for an un-split Photoshop stop', () => {
    expect(blendIfPairIsSplit(OPEN_BLEND_IF_RANGE, 'black')).toBe(false);
    expect(blendIfPairIsSplit(OPEN_BLEND_IF_RANGE, 'white')).toBe(false);
  });

  it('is true once the halves are dragged apart', () => {
    expect(blendIfPairIsSplit(SPLIT.thisLayer, 'black')).toBe(true);
    expect(blendIfPairIsSplit(SPLIT.thisLayer, 'white')).toBe(false);
  });
});

describe('labels and gradient', () => {
  it('names each stop by band and position for screen readers', () => {
    expect(blendIfStopAriaLabel('thisLayer', 0)).toBe('This Layer black start');
    expect(blendIfStopAriaLabel('underlying', 3)).toBe('Underlying Layer white end');
  });

  it('ramps the track toward the tested channel', () => {
    expect(blendIfTrackGradient('gray')).toContain('rgb(255 255 255)');
    expect(blendIfTrackGradient('red')).toContain('rgb(255 0 0)');
    expect(blendIfTrackGradient('blue')).toContain('rgb(0 0 255)');
  });
});

describe('blendIfCoalesceKey', () => {
  it('is stable within a gesture and distinct across gestures, bands, and layers', () => {
    expect(blendIfCoalesceKey('a', 'thisLayer', 1)).toBe(blendIfCoalesceKey('a', 'thisLayer', 1));
    // A new gesture must not merge into the previous drag's history entry.
    expect(blendIfCoalesceKey('a', 'thisLayer', 1)).not.toBe(blendIfCoalesceKey('a', 'thisLayer', 2));
    expect(blendIfCoalesceKey('a', 'thisLayer', 1)).not.toBe(blendIfCoalesceKey('a', 'underlying', 1));
    expect(blendIfCoalesceKey('a', 'thisLayer', 1)).not.toBe(blendIfCoalesceKey('b', 'thisLayer', 1));
  });
});
