import { expect, it } from 'vitest';
import { asksForNewPicture } from './newPictureRequest';

// A wish opens the card for a paid picture. What a command does on this device must not, and one word more makes it a wish again.
it('asks for no paid picture where the app has the tool', () => {
  const tools = ['give me a brush', 'could you give me the lasso please', 'put a qr code on it', 'show the grid between pixels', 'get rid of the fog', 'repair this old scratched photo', 'clean up this scanned page',
    'put some light on the photo', 'add empty space around the photo'];
  const wishes = ['give the man a brush', 'put a brush in the jar', 'show me the brush in the jar', 'put a qr code on his shirt', 'remove the qr code', 'get rid of the fog and remove the man', 'remove the fog machine', 'add some fog',
    'restore the missing corner of this old photo', 'put a light on the wall', 'add space around the lamp'];
  expect([...tools, ...wishes].filter(asksForNewPicture)).toEqual(wishes);
});
