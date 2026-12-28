import { expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { layMarkRemovalUnderLooks, markRemovalLayer } from './creativePartnerMarkRemoval';

it('lays a removal over the photo and under the looks of the same draft, and leaves the photo itself alone', () => {
  const layer = createRasterLayer({ name: 'Photo', width: 4, height: 4 });
  const photo = { ...createDocument({ name: 'cup', width: 4, height: 4 }), layers: [layer] };
  const look = { id: 'blur', type: 'gaussian-blur' as const, enabled: true, opacity: 1, params: { stdDevX: 4, stdDevY: 4 } };
  const drafted = { ...photo, layers: [{ ...layer, effects: [look] }] };
  const patch = markRemovalLayer({ x: 1, y: 1, width: 2, height: 2, rgba: new Uint8ClampedArray(16) } as never);
  const { layers } = layMarkRemovalUnderLooks(drafted, photo, patch)!;
  expect(layers.map(each => each.id).slice(0, 2)).toEqual([layer.id, patch.id]);
  expect([layers[0]!.effects, layers[2]!.effects]).toEqual([[], [look]]);
  // The patch was made under a look the photo has already: a draft that changes that look cannot take it.
  expect(layMarkRemovalUnderLooks(photo, drafted, patch)).toBeNull();
});
