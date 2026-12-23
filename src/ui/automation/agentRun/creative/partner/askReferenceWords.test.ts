import { describe, expect, it } from 'vitest';
import { ASK_REFERENCE_USES, askReferenceUseText } from './askReferenceAttachmentState';
import { askWordsNeedPicture, askWordsTakePicture } from './askReferenceWords';

/** Requests that only take something from another picture. */
const TAKES = [
  'make it look like this image', 'Make it look more like this image', 'Make the photo feel more like that picture.', 'I want it to look like this photo',
  'make it look like this', 'Can you please make this photo look like that picture?',
  'same lighting as this image', 'give it the same look as this image', 'Make the light the same as this photo', 'Match the colours of this photo',
  'apply the style of this image to my photo', 'copy the style of this image to the photo', 'use the palette from the attached image',
  'match this picture', 'match this photo’s lighting', 'Match it to the reference', 'make it match this image', 'use this photo as a backdrop',
  'Use the reference photo as the background, please', 'Match the look of the reference image exactly.',
  'Replace the background with this image', 'change the sky to this picture',
  'add this image on the wall', 'Put this picture behind the bottle', 'please overlay this photo', 'put my attached logo on the mug',
];

/** Requests that take something from a picture and ask for more, so the picture may as well be the open photo. */
const TAKES_AND_MORE = [
  'Use this photo as the background, and add a big SALE title', 'Use this photo as the background and add a big SALE title',
  'Use this photo as the background. Add a big SALE title.', 'Use this photo as the background; put our logo in the corner',
  'Use this photo as a reference. Draw a cartoon version of it.', 'Match the lighting of this photo, and add a lamp on the desk',
  'Use the colors of this photo, and write SALE at the top', 'Make it look like this photo, sharper', 'Make it look like this photo, in black and white',
  'make it look like this photo but with a blue door', 'I want it to look like this photo, only warmer',
  'Match the style of this photo but show the mug from above', 'Match the look of this image but keep the mug sharp',
  'make it look like this image and remove the logo', 'Put this image in the photo, on the wall.', 'Put this photo in the background, and write SALE in front',
  'Match the lighting of the reference image, and add a lamp',
  // The same, the other way round.
  'Write SALE in big letters and put this photo in the background', 'Add a big SALE title. Use this image as the background.',
  'Put a cat on the sofa. Match the light of this photo.', 'Add a lamp and match the lighting of this photo',
];

describe('askWordsNeedPicture', () => {
  it('knows the sentences the box writes for an added image', () => {
    for (const use of ASK_REFERENCE_USES) expect(askWordsNeedPicture(askReferenceUseText(use, ''))).toBe(true);
  });

  it.each(TAKES)('takes something from another picture: %s', words => { expect(askWordsNeedPicture(words)).toBe(true); });

  // Each is an ordinary request about the open photo, or may be one; a yes would refuse it.
  it.each([
    ...TAKES_AND_MORE,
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
    'Use this photo as a reference and draw a cartoon version', 'Fill the background with this photo, blurred',
    'Put this photo in the picture frame', 'Use the colors of this photo for the title', 'Fill the frame with this photo', 'Fill the screen with this photo',
    // It is to become something outside the picture, or to replace it.
    'Use this photo as my background', 'Use this photo as a logo', 'Use this photo as the background for my slide', 'Change my desktop background to this photo',
    'Replace the original file with this photo', 'Replace the old layer with this photo', 'Replace the placeholder with this photo', 'Copy the look of this photo',
    // The photo is what stays, or what a new thing has to fit.
    'Put it on a beach but keep the same angle as this photo', 'Keep everything the same as this photo but make the door blue',
    'Keep the same colours as this photo', 'Put it on a beach with the same light as this photo', 'It should still look like this photo',
    'Make the new background look like this photo', 'Extend the wall so it has the same tone as this photo', 'Make the text look like this photo',
    'Put this photo behind the quote', 'Put this photo behind the logo',
    // The open photo is "the reference image" too, and an uploaded logo may be in it already.
    'Brighten the reference image', 'Make the reference photo look like a painting', 'Remove the background of the reference image',
    'Put the bottle on a marble counter, identical to the reference image', 'Make the door the same red as the car in the reference photo',
    'Use this as the reference photo', 'Move the uploaded logo to the left', 'Put the uploaded logo on the left', 'Make the uploaded logo bigger',
    'Use the attached logo, make it gold', 'Put the uploaded logo on a business card', 'Remove the attached label from the box',
  ])('may be about the open photo: %s', words => { expect(askWordsNeedPicture(words)).toBe(false); });

  it('reads "like this" as the marked area when there is one', () => {
    expect(askWordsNeedPicture('make it look like this', true)).toBe(false);
    expect(askWordsNeedPicture('make it look like this image', true)).toBe(true);
  });
});

describe('askWordsTakePicture', () => {
  it('finds the words an added image goes with, whatever else the request says', () => {
    for (const words of [...TAKES.filter(each => each !== 'make it look like this'), ...TAKES_AND_MORE]) expect(askWordsTakePicture(words), words).toBe(true);
    for (const words of ['Put it on a beach', 'Sharpen this image', 'make it look like this photo was taken at night']) expect(askWordsTakePicture(words), words).toBe(false);
  });
});
