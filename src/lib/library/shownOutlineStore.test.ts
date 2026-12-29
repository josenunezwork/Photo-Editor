import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { deleteShownOutlines, outlineBeside, readShownOutline, saveShownOutline } from './shownOutlineStore';

const key = (photoId: string, projectId = 'p') => ({ projectId, projectCreatedAt: 1, photoId });
const outline = { width: 5, height: 3, alpha: Uint8Array.from({ length: 15 }, (_, i) => i % 4 ? 255 : 0), places: [{ left: 0.1, top: 0.2, right: 0.3, bottom: 0.4 }] };

it('gives a photo its own outline back, and drops it when the original changed', async () => {
  await saveShownOutline(key('a'), 'one', outline);
  expect(await readShownOutline(key('a'), { pixelDigest: 'one' })).toEqual(outline);
  expect(await readShownOutline(key('a'), { pixelDigest: 'two' })).toBeNull();
  expect(await readShownOutline(key('a'), { pixelDigest: 'one' })).toBeNull();
});

it('deletes the outlines of one project and leaves the others', async () => {
  for (const k of [key('a'), key('b'), key('a', 'p2')]) await saveShownOutline(k, 'one', outline);
  await deleteShownOutlines(key(''), ['a']);
  expect(await readShownOutline(key('b'), { pixelDigest: 'one' })).toEqual(outline);
  await deleteShownOutlines(key(''));
  expect(await readShownOutline(key('b'), { pixelDigest: 'one' })).toBeNull();
  expect(await readShownOutline(key('a', 'p2'), { pixelDigest: 'one' })).toEqual(outline);
});

it('keeps a found outline only while the person has shown no other since', async () => {
  const witness = { pixelDigest: 'one' }, found = { ...outline, alpha: new Uint8Array(15).fill(255) }, k = key('h', 'hand');
  const beside = outlineBeside(k, 'one', null);
  expect(await beside.hasNewer()).toBe(false);
  await saveShownOutline(k, 'one', outline);
  expect(await beside.hasNewer()).toBe(true);
  expect(await beside.keep(found)).toBe(false);
  expect(await readShownOutline(k, witness)).toEqual(outline);
  // Found again from the person's own, it may be kept.
  expect(await outlineBeside(k, 'one', await readShownOutline(k, witness)).keep(found)).toBe(true);
  expect(await readShownOutline(k, witness)).toEqual(found);
});
