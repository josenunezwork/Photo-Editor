import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import { photoOnAnother } from './photoLayers';
import { newGround } from './photoMaskLayers';

it('fills the frame of a photo that lies on another picture, and the whole picture under any other', () => {
  const picture = createRasterLayer({ name: 'Picture', width: 100, height: 60 });
  const photo = createRasterLayer({ name: 'Photo', width: 30, height: 20, offset: { x: 50, y: 10 }, rotation: 0.3, sourceSize: { w: 900, h: 600 } });
  const base = createDocument({ name: 'Open', width: 100, height: 60 });
  const other = createRasterLayer({ name: 'Other', width: 30, height: 20, offset: { x: 5, y: 5 } });
  const alone = { ...base, layers: [photo] }, placed = { ...base, layers: [picture, photo] }, two = { ...base, layers: [picture, other, photo] };
  const { offset, rotation, size } = photo;
  const none = () => false, canvas = (layer: Layer) => layer === picture;

  expect(photoOnAnother(placed, photo, [], none)).toBe(photo);
  expect(photoOnAnother(alone, photo, [], none)).toBeNull();
  expect(photoOnAnother(placed, picture, [], none)).toBeNull();
  // A plain canvas takes a new color as a whole, also under a copy of the photo, but not under another photo.
  expect(photoOnAnother(placed, photo, [], canvas)).toBeNull();
  expect(photoOnAnother(two, photo, [other.id], canvas)).toBeNull();
  expect(photoOnAnother(two, photo, [], canvas)).toBe(photo);

  const target = { layer: photo, document: placed, copiesBelow: [] };
  expect(newGround(placed, photo, 'Ground', { ...target, frame: photo })).toMatchObject({ offset, rotation, size, sourceSize: { w: 30, h: 20 } });
  expect(newGround(placed, photo, 'Ground', target)).toMatchObject({ offset: { x: 0, y: 0 }, rotation: 0, size: picture.size });
});
