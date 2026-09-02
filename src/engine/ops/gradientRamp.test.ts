import { describe, expect, it } from 'vitest';

import { createAdjustmentNode, defaultGradientRamp, getOpDefinition, isGradientRamp } from './registry';
import { sampleGradientStops } from '@/tools/paint/gradient';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

describe('Gradient Map ramp parameters', () => {
  it('creates a serializable multi-stop ramp by default', () => {
    const node = createAdjustmentNode('gradient-map');
    expect(node.params.gradient).toEqual(defaultGradientRamp());
    expect(isGradientRamp(node.params.gradient)).toBe(true);
    expect(getOpDefinition('gradient-map').params.map((spec) => spec.kind)).toEqual(['gradient']);
  });

  it('preserves an intermediate stop in the shared perceptual interpolation', () => {
    const color = sampleGradientStops([
      { id: 'black', offset: 0, color: '#000000', opacity: 1 },
      { id: 'green', offset: 0.5, color: '#00ff00', opacity: 1 },
      { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
    ], 0.5, 'perceptual');
    expect(color).toEqual({ r: 0, g: 1, b: 0, a: 1 });
  });

  it('round-trips ramp samples through the encoded 1D texture boundary exactly once', () => {
    const samples = [0, 0.5, 1].map((ratio) => sampleGradientStops([
      { id: 'black', offset: 0, color: '#000000', opacity: 1 },
      { id: 'gray', offset: 0.5, color: '#808080', opacity: 1 },
      { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
    ], ratio, 'perceptual').r);
    expect(samples[0]).toBe(0);
    expect(samples[2]).toBe(1);
    for (const sample of samples) expect(srgbToLinearChannel(linearToSrgbChannel(sample))).toBeCloseTo(sample, 6);
  });

  it('uses the same linear-light contract at endpoints and interior stops', () => {
    const stops = [
      { id: 'black', offset: 0, color: '#000000', opacity: 1 },
      { id: 'gray', offset: 0.5, color: '#808080', opacity: 1 },
      { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
    ];
    const expectedGray = srgbToLinearChannel(128 / 255);
    expect(sampleGradientStops(stops, 0, 'perceptual').r).toBe(0);
    expect(sampleGradientStops(stops, 0.5, 'perceptual').r).toBeCloseTo(expectedGray, 6);
    expect(sampleGradientStops(stops, 1, 'perceptual').r).toBe(1);
  });

  it('rejects malformed and unbounded ramps', () => {
    expect(isGradientRamp({ stops: [{ id: 'one', color: '#000000', offset: 0, opacity: 1 }] } as never)).toBe(false);
    expect(isGradientRamp({ stops: Array.from({ length: 33 }, (_, index) => ({ id: String(index), color: '#000000', offset: 0, opacity: 1 })) } as never)).toBe(false);
    expect(isGradientRamp({ stops: [{ id: 'same', color: '#000000', offset: 0, opacity: 1 }, { id: 'same', color: '#ffffff', offset: 1, opacity: 1 }] } as never)).toBe(false);
    expect(isGradientRamp({ stops: [{ id: '', color: 'red', offset: -1, opacity: 2 }, { id: 'second', color: '#ffffff', offset: 1, opacity: 1 }] } as never)).toBe(false);
    expect(isGradientRamp({ stops: [{ id: 'later', color: '#ffffff', offset: 1, opacity: 1 }, { id: 'earlier', color: '#000000', offset: 0, opacity: 1 }] } as never)).toBe(false);
  });
});
