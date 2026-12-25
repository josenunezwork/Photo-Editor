import { describe, expect, it } from 'vitest';

import type { ColorImage } from '@/lib/matchColor';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { readLookOfPhotoBelow, readMatchColorLook } from './matchColorLook';
import { matchColorReferences, photosBelow, type MatchColorReference, type MatchColorReview } from './matchColorReference';

const layer = (id: string, side: number) => ({ id, name: id, type: 'raster', visible: true, parentId: null, size: { w: side, h: side } }) as Layer;
/** A sample of one color; a cut-out shows only its left half. */
function sampleOf(color: readonly [number, number, number], cutOut: boolean): ColorImage {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let at = 0; at < data.length; at += 4) data.set([...color, cutOut && (at / 4) % 16 > 7 ? 0 : 255], at);
  return { width: 16, height: 16, data };
}
const samples: Record<string, ColorImage> = {
  room: sampleOf([150, 120, 80], false), bag: sampleOf([20, 30, 80], true), mug: sampleOf([200, 90, 60], true), poster: sampleOf([200, 90, 60], false),
};
const sample = (review: MatchColorReview, reference: MatchColorReference) =>
  Promise.resolve({ target: samples[review.target.id]!, reference: samples[reference.name]! });

function review(targetId: string, side: number): MatchColorReview {
  const target = layer(targetId, side);
  const source = { id: 'doc', width: 100, height: 100, layers: [layer('room', 100), layer('bag', 40), target], activeLayerId: targetId } as unknown as Document;
  return { source, target, references: matchColorReferences(source, [], null) };
}

describe('the look of the photo below', () => {
  it('takes a thing\'s light from the scene, and not from another thing standing in it', async () => {
    const placed = review('mug', 40);
    const below = photosBelow(placed);
    expect(below.map(({ name }) => name)).toEqual(['bag', 'room']);
    const look = await readLookOfPhotoBelow(placed, below, sample);
    expect(look?.reference.name).toBe('room');
    // The Reference command, given the room, makes the same look.
    const chosen = await readMatchColorLook(placed, below[1]!, sample, new AbortController().signal);
    expect(look?.asset.digest).toBe(chosen?.asset.digest);
    // Two steps a side only change the light; a photo that fills the canvas takes on all colors of the other.
    expect(look?.asset.size).toBe(2);
    const whole = review('poster', 100);
    expect((await readLookOfPhotoBelow(whole, photosBelow(whole), sample))?.asset.size).toBe(32);
  });
});
