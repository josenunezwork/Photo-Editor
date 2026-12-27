import { describe, expect, it } from 'vitest';
import { asksBesidesHand, readHandWork } from './handWords';

describe('readHandWork reads the wish apart from limits, reasons, places and second wishes', () => {
  it('accepts hand wishes across kinds with limits, reasons, places, polite frames, quotes and second hand wishes', () => {
    for (const [words, first] of [
      ['Make the shoe deep blue. Only the shoe, not the sole.', false],
      ['Make the sofa dark blue, please leave the cushions alone.', true],
      ['Make the lampshade a warm white.', true],
      ['Make the shoe deep blue—not the sole.', false],
      ['Make the shoe deep blue (only the shoe). Leave the sole white.', false],
      ['Make the cup dark green next to the white bowl.', true],
      ["I'd like the scarf to be dusty rose, nothing else.", false],
      ['Make only the ceramic saucer pale pink, please.', true],
      ['Color the small, old wooden stool deep walnut brown.', false],
      ['Make the shoe deep blue because the red clashes with the background.', false],
      ['Remove the lamp cable. It ruins the photo.', false],
      ['Remove the cable so the photo looks clean.', false],
      ['Get rid of the crumbs on the table, leave the plate alone.', false],
      ['Soften the shadow under the chair, leave the floor color alone.', true],
      ['Brighten the right side next to the cup, not the whole table.', true],
      ['On the left, brighten the patch under the shelf a little.', true],
      ['Make the shoe deep blue. Next to the lamp, soften the shadow.', true],
      // Two wishes, one of them drawn: the device would color the shoe and forget the words.
      ['Make the shoe deep blue, and then write hello under it.', true],
      ['Make the shoe blue and circle it.', true],
      ['A check mark on the box in black marker.', true],
      ['Draw a circle around the kettle. Make it thin and white.', false],
      ['Write "hello, save the date" on the card.', false],
      ['Brighten the spoon by hand, leave the mug untouched.', true],
      ['Make the shoe deep blue, not the sole, by hand.', true],
    ] as const) {
      expect([words, readHandWork(words)]).toEqual([words, { first }]);
    }
  });

  it('keeps whole-photo edits, spot-heal lists, statements, questions and mixed compounds off the hand', () => {
    for (const words of [
      'Make the lampshade warmer.',
      'Brighten the whole photo, it looks underexposed.',
      'Make the deep red in the photo warmer.',
      'Make the bright blue in the sky darker.',
      'Change the dark blue in the background to white.',
      'Make the shoe and the bag deep blue.',
      'Make the girl in red on the left smile.',
      'The sofa used to be dark blue.',
      'Remove the spots and blemishes on her face.',
      'Get rid of the white spots on the jacket, they distract.',
      'Retouch the skin blemishes and remove the lamp cable.',
      'Spot heal the face and remove the lamp cable.',
      'Make the shoe deep blue. Warm it up.',
      'Remove the lamp cable and adjust the white balance.',
      'Make the shoe deep blue. It needs a white background.',
      'Make the shoe deep blue, for a white background.',
      'Remove the cable while blurring the background.',
      'Draw a circle around the mug. Make it sharper.',
      'Write a short caption for Instagram.',
      'Why is the photo so dark on the left?',
    ]) {
      expect([words, readHandWork(words)]).toEqual([words, null]);
    }
    expect(asksBesidesHand('Make the deep red in the photo warmer.')).toBe(true);
  });
});
