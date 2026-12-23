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
    'make it look like this image', 'Make it look more like this image', 'Make the photo feel more like that picture.', 'I want it to look like this photo',
    'make it look like this', 'Can you please make this photo look like that picture?', 'make it look like this image and remove the logo',
    'same lighting as this image', 'give it the same look as this image', 'Make the light the same as this photo', 'Match the colours of this photo',
    'Match the look of this image but keep the mug sharp', 'apply the style of this image to my photo', 'use the palette from the attached image',
    'match this picture', 'match this photo’s lighting', 'Match it to the reference', 'make it match this image', 'use this photo as a backdrop',
    'Replace the background with this image', 'Remove the logo and replace the sky with this photo', 'change the sky to this picture',
    'add this image on the wall', 'Put this picture behind the bottle', 'please overlay this photo', 'Put this image in the photo, on the wall.',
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
    // What follows the photo says what to do with it.
    'Change the background for this photo to white', 'change the wall for this photo to red brick', 'Replace the sky for this photo with a sunset',
    'Swap the background for this photo', 'Fill the sky by this photo’s edge with blue', 'Overlay this photo with a dark gradient',
    'Add this photo to the project', 'Insert this image into the website header', 'Match this photo’s colours to our brand',
    'Use this photo as the background and add a big SALE title', 'Use this photo as a reference and draw a cartoon version',
    'Put this photo in the picture frame', 'Use the colors of this photo for the title', 'Fill the frame with this photo',
    'make it look like this photo but with a blue door', 'I want it to look like this photo, only warmer', 'Replace the original file with this photo',
    // The photo is what stays, or what a new thing has to fit.
    'Put it on a beach but keep the same angle as this photo', 'Keep everything the same as this photo but make the door blue',
    'Keep the same colours as this photo', 'Put it on a beach with the same light as this photo', 'It should still look like this photo',
    'Add a lamp and match the lighting of this photo', 'Put a cat on the sofa. Match the light of this photo.',
    'Make the new background look like this photo', 'Extend the wall so it has the same tone as this photo',
    'Remove the attached label from the box', 'Use this as the reference photo',
  ])('is about the open photo: %s', words => { expect(askWordsNeedPicture(words)).toBe(false); });

  it('reads "like this" as the marked area when there is one', () => {
    expect(askWordsNeedPicture('make it look like this', true)).toBe(false);
    expect(askWordsNeedPicture('make it look like this image', true)).toBe(true);
  });
});
