import { describe, expect, it } from 'vitest';
import { isRemovalRequest } from './removalRequest';

describe('removal request', () => {
  it.each(['Remove the sticker.', 'Removing a mark', 'Clean the blemish', 'Can you clean up the blemish?', 'Erase a watermark', 'Get rid of the red sticker.', 'Take out the watermark.', 'Take the decal off the window.', 'Take the misplaced sticker out of the photo.'])('recognizes %s', text => {
    expect(isRemovalRequest(text)).toBe(true);
  });

  it.each(['Recolor the label.', 'Normalize the backdrop to pure clean catalogue background.', 'Do not remove the mark.', "Don't erase the logo.", "Don't get rid of the red sticker.", "Don't take the decal off the window."])('does not infer removal for %s', text => {
    expect(isRemovalRequest(text)).toBe(false);
  });
});
