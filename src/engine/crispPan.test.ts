import { expect, it } from 'vitest';

import { crispPan } from './crispPan';

it.each([
  ['100% on a plain screen', 1, 1, [-10, 21]],
  ['100% on a retina screen', 1, 2, [-10.5, 20.5]],
  ['50% on a retina screen, one photo pixel per screen pixel', 0.5, 2, [-10.5, 20.5]],
] as const)('starts the photo on a whole screen pixel at %s', (_name, zoom, dpr, pan) => {
  expect(crispPan({ zoom, panX: -10.4, panY: 20.6 }, dpr)).toEqual(pan);
});

it.each([[0.5, 1], [0.67, 2], [0.02, 2]])('leaves the pan exact where pixels are resampled anyway (%s at dpr %s)', (zoom, dpr) => {
  expect(crispPan({ zoom, panX: -10.4, panY: 20.6 }, dpr)).toEqual([-10.4, 20.6]);
});
