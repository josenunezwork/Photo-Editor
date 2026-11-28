import { describe, expect, it } from 'vitest';
import { isRemovalRequest } from './removalRequest';

describe('removal request', () => {
  it.each(['Remove the sticker.', 'Removing a mark', 'Clean the blemish', 'Can you clean up the blemish?', 'Erase a watermark', 'Get rid of the red sticker.', 'Take out the watermark.'])('recognizes %s', text => {
    expect(isRemovalRequest(text)).toBe(true);
  });

  it.each(['Recolor the label.', 'Normalize the backdrop to pure clean catalogue background.', 'Do not remove the mark.', "Don't erase the logo.", "Don't get rid of the red sticker."])('does not infer removal for %s', text => {
    expect(isRemovalRequest(text)).toBe(false);
  });
});
