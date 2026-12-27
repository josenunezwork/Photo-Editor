import { describe, expect, it } from 'vitest';
import { isOldPhotoRequest } from './oldPhotoRequest';
import { isSpotHealRequest } from './spotHealRequest';

describe('what age did to a print', () => {
  it.each([
    'it is faded', "it's faded", 'the photo looks faded', 'this picture has yellowed', 'it has gone all yellowed', 'the print is a bit faded', 'the old print looks washed out',
    'remove the scratches', 'fix the creases', 'get rid of the folds', 'remove scratches and dust', 'repair the cracks in the photo', 'remove the scratch across this print',
    'crop the photo out of the album page', 'cut the picture out of the page',
  ])('%s', words => {
    expect(isOldPhotoRequest(words)).toBe(true);
    expect(isSpotHealRequest(words)).toBe(false);
  });

  it.each([
    'make it faded', 'fade it a little', 'matte look', 'a faded look', 'it is washed out', 'it looks yellow',
    'remove the scratch on the table', 'remove the dust spots', 'remove the scratches on the car', 'add scratches', 'crop the photo', 'cut out the person',
  ])('%s stays as it was', words => expect(isOldPhotoRequest(words)).toBe(false));
});
