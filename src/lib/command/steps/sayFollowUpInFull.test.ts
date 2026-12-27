import { describe, expect, it } from 'vitest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { leavesItBe, sayFollowUpInFull } from './sayFollowUpInFull';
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
    ['make it warmer', 'too warm', 'a bit less'],
    ['save it as jpg', 'and as png too', 'save it as png'],
    ['hide the rulers', 'show them again', 'show the rulers'],
    ['make the sky bluer', 'and the grass greener too', 'make the grass greener'],
    ['make it warmer and brighter', 'undo the second one', 'undo that and make it warmer'],
    ['flip it', 'flip it back', 'undo that'],
    ['add a #336699 border 50 px wide', 'a bit less', 'add a #336699 border 40 px wide'],
    ['posterize to 4 levels', 'a bit less', 'posterize to 3 levels'],
  ])('%s / %s', (wish, said, full) => expect(sayFollowUpInFull(said, wish)).toBe(full));

  it.each([
    ['make it warmer', 'crop it square'], ['flip it', 'twice that'], ['make it black and white', 'the other side'],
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

  it('writes the file first only where that was said', () => {
    expect([isSavedFirst('export it, then crop it'), isSavedFirst('save it as a jpg and crop it')]).toEqual([true, false]);
  });

  it('cuts before it resizes, resizes before it sharpens, and saves last', () => {
    const job = (id: string) => ({ command: { id, group: 'Image' } as PaletteCommand });
    const said = ['editor.file.export-as', 'editor.filter.sharpen', 'editor.image.flip-horizontal', 'editor.image.image-size', 'tool-options:crop:square'].map(job);
    expect(inWorkingOrder(said).map(({ command }) => command.id)).toEqual(['tool-options:crop:square', 'editor.image.flip-horizontal', 'editor.image.image-size', 'editor.filter.sharpen', 'editor.file.export-as']);
  });
});
