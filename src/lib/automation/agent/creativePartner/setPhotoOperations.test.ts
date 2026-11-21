import { expect, it } from 'vitest';
import { appendSetPhotoFollowUpWords, compileMeasuredDirectWordsForPhoto } from './setPhotoOperations';

const size = { width: 400, height: 300 };

it('scales a set tile from its last named change even after another relative correction', () => {
  const initial = compileMeasuredDirectWordsForPhoto('warmer', size, null);
  const less = appendSetPhotoFollowUpWords(initial, 'a bit less', size, null);
  expect(less).toEqual([{ kind: 'temperature', temperaturePermille: 400, tintPermille: 0 }]);
  const more = appendSetPhotoFollowUpWords(less, 'more', size, null, {
    words: ['a bit less'], undo: [initial],
  });
  expect(more).toEqual([{ kind: 'temperature', temperaturePermille: 640, tintPermille: 0 }]);
  const brighter = appendSetPhotoFollowUpWords(more, 'brighter', size, null);
  const lessBright = appendSetPhotoFollowUpWords(brighter, 'a bit less', size, null, {
    words: ['a bit less', 'more', 'brighter'], undo: [initial, less, more],
  });
  expect(lessBright).toEqual([
    { kind: 'exposure', exposureMilliEv: 292 },
    { kind: 'temperature', temperaturePermille: 640, tintPermille: 0 },
  ]);
});
