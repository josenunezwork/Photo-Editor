import { expect, it } from 'vitest';
import { analyzeSetTileInWorker } from '@/ui/canvas/agent/partner/askSetWorkerOps';
import { appendSetPhotoFollowUpWords, compileMeasuredDirectWordsForPhoto } from './setPhotoOperations';
import { measureWholePhoto } from './photoStatisticsExposure';
import { enhancePhoto } from './unnamedFaults';

const SIZE = { width: 96, height: 72 };
/** A warm, light table with a dark jar on it, times so much light, of which so much is blue. */
function photo(light: number, blue = 1): Uint8Array {
  const rgba = new Uint8Array(SIZE.width * SIZE.height * 4);
  for (let y = 0; y < SIZE.height; y++) for (let x = 0; x < SIZE.width; x++) {
    const inJar = x > 36 && x < 60 && y > 20 && y < 60, shade = 0.72 + 0.28 * x / SIZE.width;
    const color = inJar ? [60, 34, 20] : [242, 222, 196];
    rgba.set([...color.map((channel, at) => Math.round(255 * Math.min(1, channel / 255 * shade * light * (at === 2 ? blue : 1)))), 255], (y * SIZE.width + x) * 4);
  }
  return rgba;
}
const measured = async (rgba: Uint8Array) => (await analyzeSetTileInWorker({ tileId: 'a', ...SIZE, rgba, needsCutout: false } as Parameters<typeof analyzeSetTileInWorker>[0])).statistics;

it('cleans up a photo of a set as it would the open one: a good photo stays as it is', async () => {
  const good = await measured(photo(1));
  expect(compileMeasuredDirectWordsForPhoto('enhance', SIZE, good)).toEqual([]);
  const dark = await measured(photo(0.5, 0.75)), first = compileMeasuredDirectWordsForPhoto('enhance', SIZE, dark);
  expect(first).not.toEqual([]);
  expect(first).toEqual(enhancePhoto(measureWholePhoto({ ...SIZE, data: photo(0.5, 0.75) })!, 'all'));
  // The same wish given to the draft again is already fulfilled by it.
  expect(appendSetPhotoFollowUpWords(first, 'enhance', SIZE, dark, { words: ['enhance'], undo: [[]] })).toEqual(first);
});
