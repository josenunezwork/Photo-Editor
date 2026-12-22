import { describe, expect, it } from 'vitest';
import { isRepeatLastSetRequest, readSetSubsetRequest } from './setPlainWords';
import { setWordsReshapePhotos } from './setPhotoOperations';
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

it('reads which photos a change is for when it names them by how they look', () => {
  expect(readSetSubsetRequest('brighten the dark ones')).toEqual({ subset: 'dark', words: 'brighten all of these' });
  expect(readSetSubsetRequest('brighten the dark ones a bit')).toEqual({ subset: 'dark', words: 'brighten all of these a bit' });
  expect(readSetSubsetRequest('make the dark photos brighter')).toEqual({ subset: 'dark', words: 'make all of these brighter' });
  expect(readSetSubsetRequest('fix the overexposed ones')).toEqual({ subset: 'bright', words: 'darken all of these' });
  for (const text of ['brighten the dark areas', 'brighten the photos', 'make all of these darker']) expect(readSetSubsetRequest(text)).toBeNull();
});

it('knows a request to repeat the last one, and never an answer that only sounds like it', () => {
  for (const text of ['do the same as last time', 'same as last time', 'do the same thing again', 'apply the same edits as before', 'like last time', 'do the same to the new ones']) expect(isRepeatLastSetRequest(text)).toBe(true);
  for (const text of ['do it', 'do that', 'make them the same size', 'same size and centered', 'brighter again']) expect(isRepeatLastSetRequest(text)).toBe(false);
});

it('knows the words a set draft cannot show: a crop or a turn of the photo itself', () => {
  for (const words of ['crop to 4:5', 'crop them to 4:5', 'crop all photos to 4:5', 'straighten all of these', 'crop it square', 'make it 16:9', 'warmer and crop to 4:5']) expect(setWordsReshapePhotos(words)).toBe(true);
  for (const words of ['make it warmer', 'sharpen it', 'black and white']) expect(setWordsReshapePhotos(words)).toBe(false);
});
