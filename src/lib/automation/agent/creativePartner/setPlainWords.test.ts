import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from './setRequestCompiler';

const read = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 6 })!;

describe('set requests as a shop owner words them', () => {
  it.each([
    ['white background on the selected ones', 'White background'],
    ['make the selected ones warmer', 'warmer'],
    ['warm up the picked photos', 'warm up'],
  ])('reads %s as the selection, on this device', (words, label) => {
    const intent = read(words);
    expect(intent.scope).toBe('selection');
    expect(intent.summaryLabel).toBe(label);
    expect(intent.engineStepWords).toBeNull();
    expect(intent.originalText).toBe(words);
  });

  it.each([
    'match the tone of the first one', 'match the colors of the first photo', 'match the first one', 'make them all look like the first one',
  ])('reads %s as a match to that photo', words => {
    const intent = read(words);
    expect(intent.referenceLook).toEqual({ target: 'first', extraWords: null });
    expect(intent.engineStepWords).toBeNull();
  });

  it.each([
    ['brighten them all for the marketplace', 'brighten'],
    ['make all these brighter', 'brighter'], ['they look too yellow', 'too yellow'], ['these are too dark', 'too dark'],
  ])('serves %s on this device', (words, label) => {
    const intent = read(words);
    expect(intent.engineStepWords).toBeNull();
    expect(intent.directAdjustmentWords).not.toBeNull();
    expect(intent.summaryLabel).toContain(label);
    expect(intent.summaryLabel).not.toContain('marketplace');
    expect(intent.summaryLabel).not.toMatch(/\bit\b/u);
  });

  it('serves crop them all square for the marketplace on this device', () => {
    expect(read('crop them all square for the marketplace')).toMatchObject({ directAdjustmentWords: 'crop square', engineStepWords: null });
  });

  it.each(['remove the shadows', 'make them ready for Amazon', 'translate the labels to French', 'make them look like the first one but at night'])('leaves %s to the engine, words whole', words => {
    expect(read(words).engineStepWords).not.toBeNull();
  });
});
