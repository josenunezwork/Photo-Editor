import { describe, expect, it } from 'vitest';
import { ASK_REFERENCE_USES, askReferenceUseText } from './askReferenceAttachmentState';
import { askWordsNeedPicture } from './askReferenceWords';

describe('askWordsNeedPicture', () => {
  it('knows every sentence the box writes for an added image', () => {
    for (const use of ASK_REFERENCE_USES) {
      expect(askWordsNeedPicture(askReferenceUseText(use, ''))).toBe(true);
      expect(askWordsNeedPicture(askReferenceUseText(use, 'Keep the mug sharp'))).toBe(true);
    }
  });

  it.each([
    'make it look like this image', 'Make the photo feel more like that picture.', 'I want it to look like this photo', 'make it look like this',
    'same lighting as this image', 'Match the colours of this photo', 'use the palette from the attached image', 'match this picture',
    'Match it to the reference', 'make it match this image', 'use this photo as a backdrop', 'Replace the background with this image',
    'change the sky to this picture', 'add this image on the wall', 'Put this picture behind the bottle', 'please overlay this photo',
    'Make the door the same red as the car in the reference photo', 'put my attached logo on the mug',
  ])('takes something from another picture: %s', words => { expect(askWordsNeedPicture(words)).toBe(true); });

  // Each is an ordinary request about the open photo; a yes would refuse it.
  it.each([
    'sharpen this image', 'Make this photo look warmer.', 'remove the background from this image', 'fix the colors in this picture',
    'put this photo on a beach', 'place this image on a white background', 'Add this photo to a phone mockup', 'add a hat to this image',
    'I like this photo but make it warmer', "I'd like this image a bit brighter", 'I would like this picture to be square',
    'make it look like this photo was taken at night', 'make it look like a painting', 'Take the yellow color from this photo',
    'Copy the background of this photo to a new layer', 'match the wall in this photo to the door', 'Match the colors of this photo to our brand',
    'brighten the attached photo', 'change the crop for this photo', 'make it look like this was shot on film', 'why does it look like this?',
    'use the image model to warm this photo', 'match this photo to the others', 'make the others look like this photo', 'Match these to this image',
    'put it on a beach', '',
  ])('is about the open photo: %s', words => { expect(askWordsNeedPicture(words)).toBe(false); });

  it('reads "like this" as the marked area when there is one', () => {
    expect(askWordsNeedPicture('make it look like this', true)).toBe(false);
    expect(askWordsNeedPicture('make it look like this image', true)).toBe(true);
  });
});
