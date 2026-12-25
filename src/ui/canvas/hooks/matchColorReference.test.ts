import { describe, expect, it } from 'vitest';

import { labStats, type ColorImage } from '@/lib/matchColor';
import type { Layer } from '@/model/Layer';
import { sampleSeenThroughMask } from './matchColorReference';

const image: ColorImage = { width: 2, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255, 20, 40, 200, 255]) };
const layer = (patch: Partial<Layer>) => ({ id: 'cut', type: 'raster', hasMask: true, maskEnabled: true, ...patch }) as Layer;
// Twice the sample's size, as a mask is: the white half hidden, the blue half shown.
const mask = { width: 4, height: 2, data: new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255].flatMap(value => [value, value, value, 255])) };
const bridge = { readEffectiveMaskPixelsAsync: () => Promise.resolve(mask) };

describe('sampleSeenThroughMask', () => {
  it('measures only the colors a cut-out shows', async () => {
    const { signal } = new AbortController();
    const seen = await sampleSeenThroughMask(image, layer({}), bridge, signal);
    const blue = labStats(image.data.slice(4), 1, 1);
    labStats(seen!.data, 2, 1).mean.forEach((value, index) => expect(value).toBeCloseTo(blue.mean[index]!, 6));
    expect(await sampleSeenThroughMask(image, layer({ maskEnabled: false }), bridge, signal)).toBe(image);
    expect(await sampleSeenThroughMask(image, layer({}), null, signal)).toBeNull();
  });
});
