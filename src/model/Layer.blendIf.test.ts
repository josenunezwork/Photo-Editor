import { describe, expect, it } from 'vitest';

import {
  blendIfChannelIndex,
  blendIfRangeStops,
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  DEFAULT_BLEND_IF,
  isDefaultBlendIf,
  isOpenBlendIfRange,
  normalizeBlendIf,
  normalizeBlendIfRange,
  normalizeLayerBlendIf,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type Layer,
} from './Layer';

const NARROW: BlendIf = {
  channel: 'blue',
  thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
  underlying: OPEN_BLEND_IF_RANGE,
};

describe('normalizeBlendIfRange', () => {
  it('clamps to 0..255 integers', () => {
    expect(normalizeBlendIfRange({ blackFull: -40, blackFade: 12.6, whiteFade: 300, whiteFull: 999 }))
      .toEqual({ blackFull: 0, blackFade: 13, whiteFade: 255, whiteFull: 255 });
  });

  it('sorts a hostile out-of-order archive ascending rather than trusting it', () => {
    // The shader treats ascending stops as a precondition — a reversed pair would flip a ramp's
    // sign. Canonicalizing beats dropping here because a foreign PSD is the expected source.
    expect(normalizeBlendIfRange({ blackFull: 200, blackFade: 10, whiteFade: 250, whiteFull: 60 }))
      .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
  });

  it('treats a missing fade half as un-split rather than as zero', () => {
    expect(normalizeBlendIfRange({ blackFull: 80, whiteFade: 180 }))
      .toEqual({ blackFull: 80, blackFade: 80, whiteFade: 180, whiteFull: 180 });
  });

  it('falls back to the fully open range for junk', () => {
    expect(normalizeBlendIfRange(undefined)).toEqual(OPEN_BLEND_IF_RANGE);
    expect(isOpenBlendIfRange(normalizeBlendIfRange({}))).toBe(true);
  });

  it('never produces NaN from a non-finite stop', () => {
    const range = normalizeBlendIfRange({
      blackFull: Number.NaN,
      blackFade: Number.POSITIVE_INFINITY,
      whiteFade: 128,
      whiteFull: 200,
    });
    expect(Object.values(range).every((value) => Number.isFinite(value))).toBe(true);
  });
});

describe('normalizeBlendIf', () => {
  it('rejects an unknown channel back to gray', () => {
    expect(normalizeBlendIf({ channel: 'magenta' as never }).channel).toBe('gray');
  });

  it('keeps a known channel', () => {
    expect(normalizeBlendIf({ channel: 'green' }).channel).toBe('green');
  });
});

describe('isDefaultBlendIf', () => {
  it('treats absent and fully open as the same thing', () => {
    expect(isDefaultBlendIf(undefined)).toBe(true);
    expect(isDefaultBlendIf(DEFAULT_BLEND_IF)).toBe(true);
  });

  it('does not let the channel alone make it non-default', () => {
    // Choosing a channel with both bands open changes nothing about the render, so it must not
    // materialize the property, bump the project schema version, or write a PSD blending range.
    expect(isDefaultBlendIf({ ...DEFAULT_BLEND_IF, channel: 'red' })).toBe(true);
  });

  it('is false once either band narrows', () => {
    expect(isDefaultBlendIf(NARROW)).toBe(false);
    expect(isDefaultBlendIf({
      ...DEFAULT_BLEND_IF,
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 200 },
    })).toBe(false);
  });
});

describe('blendIfChannelIndex / blendIfRangeStops', () => {
  it('encodes the channel exactly as the shader decodes it', () => {
    expect(blendIfChannelIndex('gray')).toBe(0);
    expect(blendIfChannelIndex('red')).toBe(1);
    expect(blendIfChannelIndex('green')).toBe(2);
    expect(blendIfChannelIndex('blue')).toBe(3);
  });

  it('divides stops by 255 in track order', () => {
    expect(blendIfRangeStops(OPEN_BLEND_IF_RANGE)).toEqual([0, 0, 1, 1]);
    expect(blendIfRangeStops({ blackFull: 0, blackFade: 51, whiteFade: 204, whiteFull: 255 }))
      .toEqual([0, 51 / 255, 204 / 255, 1]);
  });
});

describe('normalizeLayerBlendIf', () => {
  const layer = (blendIf?: BlendIf): Layer => ({
    ...createRasterLayer({ name: 'L', width: 4, height: 4 }),
    ...(blendIf ? { blendIf } : {}),
  });

  it('returns layers without the property untouched, by identity', () => {
    const input = [layer()];
    expect(normalizeLayerBlendIf(input)[0]).toBe(input[0]);
  });

  it('returns an already-canonical layer untouched, by identity', () => {
    const input = [layer(NARROW)];
    expect(normalizeLayerBlendIf(input)[0]).toBe(input[0]);
  });

  it('drops a fully open Blend If so it is indistinguishable from never having one', () => {
    const normalized = normalizeLayerBlendIf([layer(DEFAULT_BLEND_IF)]);
    expect(normalized[0]).not.toHaveProperty('blendIf');
  });

  it('canonicalizes stops that arrived out of order', () => {
    const normalized = normalizeLayerBlendIf([layer({
      channel: 'red',
      thisLayer: { blackFull: 200, blackFade: 10, whiteFade: 250, whiteFull: 60 },
      underlying: OPEN_BLEND_IF_RANGE,
    })]);
    expect(normalized[0]?.blendIf?.thisLayer)
      .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
  });
});

describe('layer factories', () => {
  it('omit the key entirely when no Blend If is requested', () => {
    expect(createRasterLayer({ name: 'R', width: 8, height: 8 })).not.toHaveProperty('blendIf');
    expect(createGroupLayer({ name: 'G', width: 8, height: 8 })).not.toHaveProperty('blendIf');
    expect(createAdjustmentLayer({ name: 'A', width: 8, height: 8, effects: [] })).not.toHaveProperty('blendIf');
  });

  it('omit the key when the requested Blend If is fully open', () => {
    expect(createRasterLayer({ name: 'R', width: 8, height: 8, blendIf: DEFAULT_BLEND_IF }))
      .not.toHaveProperty('blendIf');
  });

  it('seed a non-default Blend If — the path PSD import uses', () => {
    expect(createRasterLayer({ name: 'R', width: 8, height: 8, blendIf: NARROW }).blendIf).toEqual(NARROW);
    expect(createGroupLayer({ name: 'G', width: 8, height: 8, blendIf: NARROW }).blendIf).toEqual(NARROW);
  });
});
