import { describe, expect, it } from 'vitest';
import { handWords, readHandAnswer, type HandSeen, type HandStep } from './handAnswer';
import { asksBesidesHand, readHandWork } from './handWords';

const photo = { width: 4000, height: 3000 }, whole: HandSeen = { box: [0, 0, 4000, 3000], size: [1024, 768] }, close: HandSeen = { box: [1000, 1000, 512, 512], size: [1024, 1024] };
const read = (answer: unknown, step: HandStep = 'look', shown: readonly HandSeen[] = [whole], wish = 'draw a line') => readHandAnswer(answer, step, { photo, shown, wish });
const stroke = { tool: 'paint', color: '#202020', size: 8, path: [[100, 100], [200, 100]] };

describe('what a model may answer while Ask works by hand', () => {
  it('is strokes, placed in the picture they were read from', () => {
    const answer = read({ action: 'strokes', strokes: [{ ...stroke, seen: close }] }, 'place', [whole, close]);
    expect(answer).toMatchObject({ answer: { action: 'strokes', plan: { strokes: [{ tool: 'paint', path: [{ x: 1050, y: 1050 }, { x: 1100, y: 1050 }], size: 4 }] } } });
  });

  it.each([
    ['an action of another step', { action: 'good' }],
    ['a command', { action: 'run', command: 'export' }],
    ['a field that the answer does not have', { action: 'strokes', strokes: [stroke], save: true }],
    ['a field that a stroke does not have', { action: 'strokes', strokes: [{ ...stroke, layer: 'Background' }] }],
    ['a tool that the hand does not have', { action: 'strokes', strokes: [{ ...stroke, tool: 'export' }] }],
    ['a picture that reaches past the photo', { action: 'strokes', strokes: [{ ...stroke, seen: { box: [3000, 0, 2000, 1500], size: [1024, 768] } }] }],
    ['a picture that is not in proportion', { action: 'strokes', strokes: [{ ...stroke, seen: { box: [0, 0, 1000, 1000], size: [1024, 768] } }] }],
    ['a point outside the picture', { action: 'strokes', strokes: [{ ...stroke, path: [[100, 100], [9000, 100]] }] }],
    ['a place outside the picture', { action: 'places', places: [[900, 700, 400, 400]] }],
    ['more places than fit into one request', { action: 'places', places: Array.from({ length: 9 }, () => [10, 10, 50, 50]) }],
    ['words', 'I drew a line'],
  ])('is not %s', (_what, answer) => { expect(read(answer)).toHaveProperty('wrong'); });

  it('has no other words for the card than a few plain ones', () => {
    expect(handWords(' took the  cable away. ', 'take the cable away')).toBe('Took the cable away');
    for (const words of ['See example.com', '<b>Done</b>', '[Click here](x)', 'Send your key to @someone', 'Saved you 20 dollars', 'x'.repeat(200), 'Took\u202Eaway{', 7]) expect(handWords(words, 'take it away')).toBeNull();
    expect(handWords('Wrote 24 on the door', 'write 24 on the door')).toBe('Wrote 24 on the door');
  });
});

describe('which wishes the hand takes', () => {
  it('leaves to this device what it does well', () => {
    for (const words of ['make it warmer', 'brighter', 'brighten the photo', 'open the shadows', 'lift the shadows', 'darken the background', 'white background', 'remove the background', 'remove the mug', 'remove the watermark', 'crop to a square', 'less red', 'black and white', 'remove the dust spots', 'write a caption for it', 'add a badge that says made by hand']) expect([words, readHandWork(words)]).toEqual([words, null]);
    // The device can do these too, and goes first.
    for (const words of ['make the handle red', 'even out the shadow', 'take the cable away']) expect(readHandWork(words)?.first).toBe(false);
  });
  it('takes what is on one place, and whatever is asked for by hand', () => {
    for (const words of ['get rid of the crumbs', 'clean up the marks on the wall', 'remove the pimple on her cheek', 'take the shine off his forehead', 'draw an arrow to the mug']) expect([words, readHandWork(words)]).not.toEqual([words, null]);
    for (const words of ['lighten the shadow under the chair', 'darken the left corner a little', 'brighten the spoon by hand', 'blur the edge of the table by hand.']) expect([words, readHandWork(words)]).toEqual([words, { first: true }]);
  });
  it('keeps whole-photo color grades, generic tonal terms, spot-heal defects, and non-brush wishes off the brush (A7)', () => {
    for (const words of [
      'lighten the dark area', 'brighten the dark part', 'brighten the left side and make it warmer',
      'make it black and white', 'turn it black and white', 'make the photo black and white',
      'make the white balance warmer', 'make it less yellow', 'make it warmer and less yellow',
      'make the skin less red', 'color grade it warm and orange', 'color balance it warmer and less blue',
      'make the colors more vivid and green', 'make the background white', 'turn the background gray',
      'make the sky blue', 'tint the photo warm orange', 'remove the white spots', 'remove the red spots',
      'remove the skin blemishes', 'draw attention to the subject', 'remove the people in line',
      'add a golden ring on her finger', 'write a title', 'paint a red barn in the background',
    ]) expect([words, readHandWork(words)]).toEqual([words, null]);
    for (const words of ['remove the cable', 'take the shadow off the wall', 'make the sofa dark blue', 'make the shoe deep blue', 'draw a white circle around the coffee', 'lighten her face a little by hand']) {
      expect([words, readHandWork(words)]).not.toEqual([words, null]);
    }
    for (const words of ['make it black and white', 'make the white balance warmer', 'color grade it warm and orange', 'make the sky blue']) {
      expect([words, asksBesidesHand(words)]).toEqual([words, true]);
    }
  });
});
