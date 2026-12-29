import { describe, expect, it } from 'vitest';
import { findNamedStep, readNamedTakeBack, type NameableStep } from './namedTakeBack';

const STEPS: readonly NameableStep[] = [
  { label: 'Content-aware fill', words: ['take the stranger in the background away'], thing: 'stranger in the background' },
  { label: 'Clear Sky', words: ['make a new sky'] },
  { label: 'Replace background', words: ['give me a white background'] },
  { label: 'Add Black & White', words: ['make it black and white'] },
  { label: 'Add Text', words: ['add the text Summer'] },
  { label: 'Flip horizontal', words: [] },
  { label: 'Ask: Blurred, 7 px', words: ['blur the wall'] },
];
const goesTo = (sentence: string, steps = STEPS): string | null => {
  const named = readNamedTakeBack(sentence), at = named ? findNamedStep(named, steps) : -1;
  return at < 0 ? null : steps[at]!.label;
};

describe('a step taken back by its name', () => {
  it.each([
    ['put the stranger back', 'Content-aware fill'], ['I want the man again', 'Content-aware fill'], ['can I have the stranger back?', 'Content-aware fill'],
    ['bring the old sky back', 'Clear Sky'], ['the clouds should come back', 'Clear Sky'],
    ['Bring the old background back, please', 'Replace background'], ['put back the blue background', 'Replace background'],
    ['bring the colors back', 'Add Black & White'], ['put the stranger back where he was', 'Content-aware fill'],
    ['undo the flip', 'Flip horizontal'], ['take back the text', 'Add Text'], ['undo the blur', 'Ask: Blurred, 7 px'], ['put the old wall back', 'Ask: Blurred, 7 px'],
  ])('%s', (sentence, label) => { expect(goesTo(sentence)).toBe(label); });

  // A wrong step taken back is worse than none: these are wishes, or name what is not there.
  it.each(['put the lamp on the table', 'add a hat', 'put the stranger back on the bench', 'put the stranger next to the tree', 'bring the text to the back', 'put it back', 'undo that',
    'undo the last change', 'bring the red cushion back', 'bring the text back', 'bring the blur back', 'put the white background back', 'make the back of the chair brighter', 'I want the sky bluer', 'bring the photo back', 'change the background again', 'flip the photo again'])('not %s', sentence => {
    expect(goesTo(sentence)).toBeNull();
  });

  it('reads "but keep the …" as what stays, never as the step that goes', () => {
    const steps: readonly NameableStep[] = [{ label: 'Ask: Warmer, +30%', words: ['warmer'] }, { label: 'Flip horizontal', words: [] }];
    for (const sentence of ['undo the warmth but keep the flip', 'Undo the warmth, but leave the flip alone.', 'undo the warmth, not the flip']) {
      expect(goesTo(sentence, steps)).toBe('Ask: Warmer, +30%');
      expect(readNamedTakeBack(sentence)?.keeps).toBe('the flip');
    }
    expect(goesTo('undo the flip but keep the warmth', steps)).toBe('Flip horizontal');
    expect(readNamedTakeBack('undo the flip')).toEqual({ said: 'the flip', brings: false });
  });
});
