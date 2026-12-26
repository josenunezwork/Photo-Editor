import { describe, expect, it } from 'vitest';
import { readHandWork } from './handWords';

describe('readHandWork reads the wish apart from limits, reasons, places and second wishes', () => {
  it('accepts hand wishes across kinds with limits, reasons, places, polite frames and second hand wishes', () => {
    for (const [words, first] of [
      ['Make the shoe deep blue. Only the shoe, not the sole.', false],
      ['Make the sofa dark blue, leave the cushions alone.', false],
      ['Paint the front door forest green, but keep the brass handle as it is.', false],
      ['Change the jacket to burgundy. It clashes with the wall.', false],
      ['Repaint the wooden bench muted olive because the red distracts.', false],
      ['Make the headphones ivory cream on the right.', false],
      ["I'd like the scarf to be dusty rose, nothing else.", false],
      ['Make only the ceramic saucer pale pink, please.', false],
      ['Color the small, old wooden stool deep walnut brown.', false],
      ['Take out the phone wire behind the lamp, leave the wall texture alone.', false],
      ['Erase the antenna on the roof. It ruins the clean skyline.', false],
      ['Get rid of the crumbs on the table, leave the plate alone.', false],
      ['Take the price tag off the vase. Only the tag, not the rim.', false],
      ['Soften the shadow under the chair, leave the floor color alone.', true],
      ["Take the glare off her glasses. Don't change her eyes.", false],
      ['Ease the glare on the laptop screen so you can read it better.', true],
      ['Brighten the right side next to the cup, not the whole table.', true],
      ['Dim the top right corner. Only the corner, leave the lamp alone.', true],
      ['On the left, brighten the patch under the shelf a little.', true],
      ['Draw a circle around the kettle. Make it thin and white.', false],
      ['Draw a loose white circle around the coffee and write good morning on the table at the left.', false],
      ['Make the mug emerald green and write hello under it.', false],
      ['Brighten the spoon by hand, leave the mug untouched.', true],
      ['By hand, blur the sharp edge of the table on the left.', true],
      ['Fade the pattern on the rug by hand because it distracts.', true],
    ] as const) {
      expect([words, readHandWork(words)]).toEqual([words, { first }]);
    }
  });

  it('keeps whole-photo edits, spot healing with tails, non-pen text, questions and mixed compounds off the hand', () => {
    for (const words of [
      'Brighten the whole photo, it looks underexposed.',
      'Make the whole picture black and white, it fits the mood.',
      'Make the sky deeper blue, leave the hills as they are.',
      'Make the background pure white, leave the shoe alone.',
      'Put a hat on the dog, nothing else.',
      'Get rid of the white spots on the jacket, they distract.',
      'Erase the dark specks on the table, leave the mug alone.',
      'Remove the red spots on the wall. It looks messy.',
      'Write a short caption for Instagram.',
      'Why is the photo so dark on the left?',
      'Make the shoe deep blue and make the whole photo warmer.',
      'Remove the lamp cable and replace the background with white.',
      'Brighten the left side and turn it black and white.',
    ]) {
      expect([words, readHandWork(words)]).toEqual([words, null]);
    }
  });
});
