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
    ['clean up all photos', 'enhance'], ['fix these photos', 'enhance'], ['make all photos better', 'enhance'], ['clean them up', 'enhance'],
    ['fix the lighting of all photos', 'fix the lighting'], ['remove the color cast from all photos', 'fix the colors'],
  ])('measures each photo for %s and leaves the image engine nothing', (words, each) => {
    expect(read(words)).toMatchObject({ directAdjustmentWords: each, engineStepWords: null, backgroundFill: null, toneMatch: 'none' });
  });

  it.each(['fix the zipper on all photos', 'clean up all photos and add a hat', 'clean up the background of all photos'])('never takes %s for a wish about light and color', words => {
    expect(read(words)).toMatchObject({ directAdjustmentWords: null, engineStepWords: expect.any(String) });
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

  it('keeps single-photo wishes on the open photo and routes explicit set wording to the set', () => {
    const readOpen = (text: string) => readAskSetRequest(text, { hasOpenDocument: true, availableSetCount: 6 });
    const readHub = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 6 });
    for (const single of ['make it brighter', 'make this warmer', 'brighten the photo', 'brighter', 'more contrast']) {
      expect(readOpen(single), single).toBeNull();
    }
    for (const bareScope of ['all of them', 'the whole set', 'the whole project', 'the others', 'the rest']) {
      expect(readOpen(bareScope), `open:${bareScope}`).toBeNull();
      expect(readHub(bareScope), `hub:${bareScope}`).toBeNull();
    }
    expect(readOpen('make all of them brighter')).toMatchObject({ scope: 'project', directAdjustmentWords: 'make it brighter', engineStepWords: null });
    expect(readOpen('make the whole set warmer')).toMatchObject({ scope: 'project', directAdjustmentWords: 'make it warmer', engineStepWords: null });
    expect(readOpen('now the others too')).toMatchObject({ reuseCurrentLook: true, excludeCurrentPhoto: true, engineStepWords: null });
    expect(readOpen('the rest too')).toMatchObject({ reuseCurrentLook: true, excludeCurrentPhoto: true, engineStepWords: null });
    expect(readHub('now the others too')).toBeNull();
    expect(readOpen('make the others brighter')).toMatchObject({ directAdjustmentWords: 'make it brighter', excludeCurrentPhoto: true, engineStepWords: null });
  });
});
