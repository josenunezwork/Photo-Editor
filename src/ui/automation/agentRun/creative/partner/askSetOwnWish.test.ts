import { describe, expect, it } from 'vitest';
import { intentForPhoto, withPhotoWish } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { AIMED_COPY, readAimedWords } from './askSetOwnWish';

describe('a sentence about some photos of a set', () => {
  it.each(['just crop them square', 'just make them square', 'keep the background and make them square', 'only make them square, leave the background', 'square, but keep the background'])(
    'crops on the photo’s own background, with nothing to cut out: %s', text => {
      expect(readAimedWords(text, 19)).toMatchObject({ kind: 'wish', wish: { backgroundFill: null, directAdjustmentWords: 'crop square', engineStepWords: null } });
    });
  it('takes another background', () => {
    expect(readAimedWords('put them on light gray', 19)).toMatchObject({ kind: 'wish', wish: { backgroundFill: { label: 'Light gray' } } });
  });
  it.each(['make them brighter', 'only brighten them', 'a bit warmer'])('changes the drafts there are: %s', text => { expect(readAimedWords(text, 19)?.kind).toBe('adjust'); });
  it.each(['leave them as they are', 'skip these', 'leave these out', 'use the originals', 'don’t change them'])('leaves them: %s', text => { expect(readAimedWords(text, 19)?.kind).toBe('skip'); });
  it.each(['remove the label', 'make them look like summer'])('says so when this device cannot: %s', text => { expect(readAimedWords(text, 19)?.kind).toBe('cannot'); });
  it.each(['keep all', 'undo that', 'make #3 brighter', 'make all photos brighter', 'go on'])('lets words for the whole set go their way: %s', text => { expect(readAimedWords(text, 19)).toBeNull(); });

  it('counts a photo that needed nothing apart from one still in doubt', () => {
    expect(AIMED_COPY.done(19, 0, 5)).toBe('Made these 19 again: 14 ready, 5 already like that.');
    expect(AIMED_COPY.done(19, 2, 0)).toBe('Made these 19 again: 17 ready, 2 still to check.');
    expect(AIMED_COPY.done(1, 0, 0)).toBe('Made this photo again. It is ready to keep.');
  });

  it('gives only the chosen photos the new wish', () => {
    const read = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 3 })!;
    const set = read('put all photos square on white'), crop = read('crop them square'), both = withPhotoWish(withPhotoWish(set, ['b', 'c'], crop), ['c'], read('make them brighter'));
    expect(intentForPhoto(both, 'a').backgroundFill?.label).toBe('White');
    expect(intentForPhoto(both, 'b')).toBe(crop);
    expect(intentForPhoto(both, 'c').directAdjustmentWords).toBe('make it brighter');
  });
});
