import { expect, it } from 'vitest';
import { readThingsToTakeOut } from './thingsToTakeOut';

it('names each thing a click has to point at, and leaves other jobs alone', () => {
  expect(readThingsToTakeOut('take the lamp out')).toEqual(['lamp']);
  expect(readThingsToTakeOut('remove the man on the left')).toEqual(['man on the left']);
  expect(readThingsToTakeOut('get rid of that sign')).toEqual(['sign']);
  expect(readThingsToTakeOut('take the lamp and the man on the left out')).toEqual(['lamp', 'man on the left']);
  expect(readThingsToTakeOut('take the glasses off the table')).toEqual(['glasses']);
  for (const other of ['take the shirt off the man', 'take a bit of light off the wall', 'remove the background', 'take the red out of the faces', 'remove the noise', 'take the lamp out and make it brighter', 'make it warmer']) expect(readThingsToTakeOut(other), other).toBeNull();
});
