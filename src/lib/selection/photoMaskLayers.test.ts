import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { photoOnAnother } from './photoLayers';
import { newGround } from './photoMaskLayers';

it('fills the frame of a photo that lies on another picture, and the whole picture under any other', () => {
  const picture = createRasterLayer({ name: 'Picture', width: 100, height: 60 });
  const photo = createRasterLayer({ name: 'Photo', width: 30, height: 20, offset: { x: 50, y: 10 }, rotation: 0.3, sourceSize: { w: 900, h: 600 } });
  const base = createDocument({ name: 'Open', width: 100, height: 60 });
  const alone = { ...base, layers: [photo] }, placed = { ...base, layers: [picture, photo] };
  const { offset, rotation, size } = photo;

  expect(photoOnAnother(placed, photo, [])).toBe(photo);
  expect(photoOnAnother(alone, photo, [])).toBeNull();
  expect(photoOnAnother(placed, picture, [])).toBeNull();
  // A copy of the photo goes with it, and a plain layer under all of the picture gets its new color where it lies.
  expect(photoOnAnother(placed, photo, [picture.id])).toBeNull();
  expect(photoOnAnother(placed, photo, [], picture)).toBeNull();

  const target = { layer: photo, document: placed, copiesBelow: [] };
  expect(newGround(placed, photo, 'Ground', { ...target, frame: photo })).toMatchObject({ offset, rotation, size, sourceSize: { w: 30, h: 20 } });
  expect(newGround(placed, photo, 'Ground', target)).toMatchObject({ offset: { x: 0, y: 0 }, rotation: 0, size: picture.size });
});
