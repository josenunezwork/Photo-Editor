import { describe, expect, it } from 'vitest';
import { asksBesidesHand, readHandRepair, readHandWork } from './handWords';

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

describe('readHandRepair catches paid local-repair orders and complaints without over-matching', () => {
  it('accepts 25 local repair orders and complaints plus natural phrasings', () => {
    const repairs = [
      'the shadow beside the vase is too hard',
      'her forehead is too shiny',
      'there is a reflection in his glasses',
      'even out her skin tone',
      'reduce the redness on her cheek',
      'even out the wall',
      'the wall is blotchy',
      'remove the crease in the shirt',
      'iron the shirt',
      'the shirt is wrinkled',
      'smooth the wrinkles in the tablecloth',
      'there is a cable on the floor',
      'there is a hair on the lens',
      'get rid of the scratch on the table',
      'fix the scratch on the table',
      'remove the stain on the carpet',
      'clean the shoe',
      'the shoe is dirty',
      'make the sole white again',
      'fix the chipped corner of the mug',
      'fix the chip on the plate',
      'the lid sits crooked',
      'Please smooth out the dress.',
      'Can you straighten the crooked frame?',
      "there's a scuff on the leather",
    ];
    expect(repairs).toHaveLength(25);
    const natural = [
      'straighten the picture frame',
      'the picture frame is crooked',
      'straighten the photo frame',
      'the photo frame is crooked',
      'his nose is too shiny',
      'her face is too shiny',
      'her chin is too shiny',
      'her face is blotchy',
      'her forehead is shiny',
      'the mug has a chip',
      'the plate has a chip on the rim',
      'the table has a scratch',
      'the shirt has a crease',
      'his glasses have a reflection',
      'fix the chipped mug',
      'repair the chipped plate',
      'fix the crooked lid',
      'the lid is on crooked',
      'the sole of the shoe is dirty',
      'even out the wall behind her',
      'Please, can you iron the shirt?',
      'Hey, can you iron the shirt?',
      'Is there any way to fix the scratch on the table?',
      'Would you mind ironing the shirt?',
      'remove the stain on the back of the shirt',
      'even out the floor',
    ];
    for (const words of [...repairs, ...natural]) {
      expect([words, readHandRepair(words)]).toEqual([words, true]);
    }
  });

  it('rejects 25 non-repair, whole-photo, declutter, architectural, food, body-shape, praise and question sentences', () => {
    const rejected = [
      'brighten her eyes',
      'whiten her teeth',
      'there is a dark patch on the wall',
      'make the sole coral',
      'remove the logo on the shirt',
      'remove the candle',
      'take the papers off the table',
      'add a dog',
      'make her smile',
      'replace the sky',
      'make him look younger',
      'turn it into a painting',
      'her skin looks great',
      'the shirt is nice',
      'is the wall blotchy?',
      'the wall is blotchy?',
      'fix his nose',
      'smooth her jawline',
      'make her face thinner',
      'straighten her hair',
      'clean up the background',
      'clean the photo',
      'reduce the shadows',
      'the shadows are too dark',
      'iron the shirt and add a dog',
    ];
    expect(rejected).toHaveLength(25);
    const guardCases = [
      'clean up the desk',
      'clean up the kitchen',
      'clean up the counter',
      'clean up the shelf',
      'clean the bedroom',
      'clean up the yard',
      'clean up the street',
      'clean up the desk in the background',
      'clean up the person in the background',
      'clean up the writing on the wall',
      'clean the table',
      'clean up the scanned page',
      'reduce the redness in the photo',
      'remove the dust in the whole photo',
      'smooth the wrinkles around her eyes',
      'even out the skin on her face',
      'fix the dent in his nose',
      'straighten his back',
      'straighten her bangs',
      'straighten her curls',
      'straighten the person',
      'remove the chips on the plate',
      'there are chips on the table',
      'the wall is crooked',
      'the walls are crooked',
      'the window is crooked',
      'the doorway is crooked',
      'the tower is crooked',
      'the pillar is crooked',
      'the vertical lines are crooked',
      'the light is uneven',
      'the tone is uneven',
      'fix his chipped tooth',
      'his tooth is crooked',
      'his back is crooked',
      'the floor is crooked',
      'the ceiling is crooked',
    ];
    for (const words of [...rejected, ...guardCases]) {
      expect([words, readHandRepair(words)]).toEqual([words, false]);
    }
  });
});
