import { describe, expect, it } from 'vitest';
import { isRemovalRequest } from './removalRequest';

describe('removal request', () => {
  it.each(['Remove the sticker.', 'Removing a mark', 'Clean the blemish', 'Can you clean up the blemish?', 'Erase a watermark', 'Get rid of the red sticker.', 'Take out the watermark.', 'Take the decal off the window.', 'Take the misplaced sticker out of the photo.'])('recognizes %s', text => {
    expect(isRemovalRequest(text)).toBe(true);
  });

  it.each(['Recolor the label.', 'Normalize the backdrop to pure clean catalogue background.', 'Do not remove the mark.', "Don't erase the logo.", "Don't get rid of the red sticker.", "Don't take the decal off the window."])('does not infer removal for %s', text => {
    expect(isRemovalRequest(text)).toBe(false);
  });

  it.each([
    'Fix the scratch on the door.', 'Repair the dent in the panel.', 'Heal the scuff.', 'Retouch the stain.',
    'Restore the chipped corner and the chip below it.', 'Buff out the scratches.', 'Patch the crack.',
    'Smooth out the creases.', 'Fill in the gouge.', 'Clean up the dust specks.', 'Touch up the smudge.',
    'Please fix that blemish on the lid.', 'Polish out the scuffs.', 'Spot-heal the dings.',
  ])('recognizes the repair request %s', text => {
    expect(isRemovalRequest(text)).toBe(true);
  });

  it.each([
    'Fix the lighting.', 'Repair the white balance.', 'Add a scratch to the door.', 'Recolor the dent.', 'Crop the photo.',
    'Resize the image.', 'Stage the locker in a lobby.', "Don't fix the scratch.", 'Do not repair the dent.', 'Make the sky bluer.',
  ])('does not route %s to repair', text => {
    expect(isRemovalRequest(text)).toBe(false);
  });
});
