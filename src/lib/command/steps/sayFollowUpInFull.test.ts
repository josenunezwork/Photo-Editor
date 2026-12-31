import { describe, expect, it } from 'vitest';
import { resolveAskBackReferenceV1 } from '@/lib/automation/agent/creativePartner/backReference';
import { asksForNewPicture } from '@/lib/automation/generalImage/newPictureRequest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { leavesItBe, sayFollowUpInFull } from './sayFollowUpInFull';
import { isOnDeviceFollowUpSentence, readTakeBackFollowUp } from './takeBackFollowUp';
import { sayEachWishInFull, splitWishes } from './splitWishes';
import { inWorkingOrder, isSavedFirst } from './wishOrder';

describe('a follow-up, said in full', () => {
  it.each([
    ['make it 600 pixels wide', 'twice that', 'make it 1200 pixels wide'],
    ['make it 1200 pixels wide', 'no, 900', 'make it 900 pixels wide'],
    ['rotate it 2 degrees to the right', 'no, to the left', 'rotate it 2 degrees to the left'],
    ['rotate it 2 degrees to the right', '1 degree more', 'rotate it 3 degrees to the right'],
    ['brightness +20', 'make that 10', 'brightness +10'],
    ['crop to 4:5', 'the other way around', 'crop to 5:4'],
    ['crop it square', 'hmm, rather 16:9', 'crop it to 16:9'],
    ['crop it to 16:9', 'make it 1200 x 800', 'crop it to 1200:800'],
    ['make it warmer', 'too warm', 'a bit less'],
    ['save it as jpg', 'and as png too', 'save it as png'],
    ['hide the rulers', 'show them again', 'show the rulers'],
    ['make the sky bluer', 'and the grass greener too', 'make the grass greener'],
    ['make it warmer and brighter', 'undo the second one', 'undo that and make it warmer'],
    ['flip it', 'flip it back', 'undo that'],
    ['add a #336699 border 50 px wide', 'a bit less', 'add a #336699 border 40 px wide'],
    ['posterize to 4 levels', 'a bit less', 'posterize to 3 levels'],
    ['make it warmer', 'no wait, the blue was right', 'undo that'],
    ['make it brighter', 'the first one was nicer', 'undo that'],
    ['make it brighter', 'too much, she looks like a ghost now', 'half as much'],
    ['gaussian blur 40 px', 'too much', 'gaussian blur 20 px'],
    ['make it black and white', 'change it back', 'undo that'],
    ['make it warmer', 'I liked it before', 'undo that'],
    ['make the water brighter', 'now the sky too', 'make the sky brighter'],
    ['make it brighter', 'now the sky too', 'make the sky brighter'],
    ['blur the background', 'just the legs', 'blur the legs'],
    ['make the person brighter', 'just the legs', 'make the legs brighter'],
    ['add a vignette', 'take the vignette off again', 'undo that'],
    ['make it sepia', 'only a hint of it', 'half as much'],
    ['add some grain', 'to 10 percent', 'add some grain 10 percent'],
  ])('%s / %s', (wish, said, full) => expect(sayFollowUpInFull(said, wish)).toBe(full));

  it('reads two-wish take-back, ignores compliments and replacement edits, and never treats follow-ups as a new picture', () => {
    expect(readTakeBackFollowUp('Undo that, but keep the cake brighter')).toEqual({
      kind: 'take-back',
      keepOpen: 'keep the cake brighter',
    });
    expect(readTakeBackFollowUp('too much noise')).toBeNull();
    expect(readTakeBackFollowUp('the export was great yesterday')).toBeNull();
    for (const compliment of [
      'I liked it', 'I loved that', 'that was great', 'that was good', 'it looked great',
      'the sky looked great', 'the photo was fine', 'she looked good', 'I liked the sky', 'the framing was good',
    ]) expect(readTakeBackFollowUp(compliment)).toBeNull();
    for (const replacement of [
      'no wait, try sepia', 'undo that, fix the exposure', 'no wait, fix the shadows', 'undo that, apply noir', 'too much, try 50%',
      'undo that, I want sepia', 'no wait, I wanted noir',
    ]) expect(readTakeBackFollowUp(replacement)).toBeNull();
    for (const onDevice of [
      'now the sky too', 'just the legs', 'only a hint of it', 'not so blurry', 'softer', 'take the vignette off again', 'undo only the crop',
    ]) expect(isOnDeviceFollowUpSentence(onDevice)).toBe(true);
    expect(isOnDeviceFollowUpSentence('remove the car')).toBe(false);
    expect(isOnDeviceFollowUpSentence('I liked it')).toBe(false);
    // Chained place follow-up skips an earlier place-only turn to reuse the job before it.
    expect(resolveAskBackReferenceV1('just the legs', ['now the sky too', 'make it brighter'])).toBe('make the legs brighter');
    const followUps = [
      'no wait, the blue was right', 'the first one was nicer', 'too much, she looks like a ghost now',
      'change it back', 'I liked it before', 'Undo that, but keep the cake brighter',
      'now the sky too', 'just the legs', 'oops, wrong one', 'that ruined it',
    ];
    for (const phrase of followUps) expect(asksForNewPicture(phrase)).toBe(false);
  });

  it.each([
    ['crop it square', 'make it 2000 x 2000'], ['crop closer around the mug', 'make it 2000 x 2000'], ['make it warmer', 'crop it square'], ['flip it', 'twice that'], ['make it black and white', 'the other side'],
    ['make it warmer', 'make the shirt red'], ['turn it the right way up', 'the other way'], ['', 'a bit less'],
    ['gaussian blur 40 px', '1200 wide'], ['gaussian blur 40 px', 'make it half the size'], ['it is too yellow', 'it is too yellow'], ['why is it so dark', 'it is too dark'],
  ])('%s / %s stays as it was typed', (wish, said) => expect(sayFollowUpInFull(said, wish)).toBeNull());
});

it.each([['never mind', true], ['Oh, nevermind.', true], ['nvm, thanks', true], ['never mind, undo it', false], ['undo that', false], ['never mind the sky', false]])('%s leaves it be: %s', (said, leaves) => expect(leavesItBe(said)).toBe(leaves));

describe('several wishes', () => {
  it.each([
    ['crop it square and make it black and white and save it as a jpeg', ['crop it square', 'make it black and white', 'save it as a jpeg']],
    ['cut and paste it', ['cut and paste it']],
    ['save it as a jpg after cropping it to 16:9', ['crop it to 16:9', 'save it as a jpg']],
    ['make the sky and the sea bluer', ['make the sky bluer', 'make the sea bluer']],
    ['2000 px wide, jpg, under 1 mb', ['2000 px wide', 'save as jpg under 1 mb']],
    ['add a border of one and a half cm and save it', ['add a border of one and a half cm', 'save it']],
    ['make the title bigger and red', ['make the title bigger', 'make the title red']],
    ['make it square with a white background', ['make it square', 'make the background white']],
    ["I'd like it brighter, and I'd also like the background blurred", ['make it brighter', 'blur the background']],
    ['draw a rectangle and fill it with blue', ['draw a rectangle', 'fill the rectangle with blue']],
  ])('%s', (said, wishes) => expect(splitWishes(said)).toEqual(wishes));

  it('leaves a sentence with nothing shared as it was typed', () => expect(sayEachWishInFull('make it warmer and crop it')).toBeNull());
  it('splits wishes that name a part to leave alone, and loses neither the wish nor the part', () => {
    expect(sayEachWishInFull('sharpen it & brighten it, leaving the shirt alone')).toBe('sharpen it and brighten it and leaving the shirt alone');
    // Without the comma it belongs to the wish before it, which would be lost.
    expect(sayEachWishInFull('put it on a white background & add a shadow leaving the shirt alone')).toBeNull();
    expect(sayEachWishInFull('crop it to a square and make everything warmer except the background')).toBe('crop it to a square and make the subject warmer');
    // Split, "keeping" would take the warmth with it, and the wish for space would lose its button beside the draft.
    expect(sayEachWishInFull('sharpen it and also warm it up, keeping the colors natural')).toBeNull();
    expect(sayEachWishInFull('put it on a white background & add a shadow but leave some space at the top')).toBeNull();
  });

  it('writes the file first only where that was said', () => {
    expect([isSavedFirst('export it, then crop it'), isSavedFirst('save it as a jpg and crop it')]).toEqual([true, false]);
  });

  it('cuts before it resizes, resizes before it sharpens, and saves last', () => {
    const job = (id: string) => ({ command: { id, group: 'Image' } as PaletteCommand });
    const said = ['editor.file.export-as', 'editor.filter.sharpen', 'editor.image.flip-horizontal', 'editor.image.image-size', 'tool-options:crop:square'].map(job);
    expect(inWorkingOrder(said).map(({ command }) => command.id)).toEqual(['tool-options:crop:square', 'editor.image.flip-horizontal', 'editor.image.image-size', 'editor.filter.sharpen', 'editor.file.export-as']);
  });
});
