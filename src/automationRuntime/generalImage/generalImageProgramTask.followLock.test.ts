import { expect, it } from 'vitest';
import { PASTE_ZONE_MAX_RUNS, PASTE_ZONE_TOO_COMPLEX, pasteZoneLabels, type GeneralImagePasteZone } from '@/lib/automation/generalImage/pasteZone';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { encodeCropPasteZone, followedWriteArea } from './generalImageProgramTask';

// A 6 x 1 crop at (1, 1) of an 8 x 2 photo: written | may follow, changed | may follow, unchanged | protected | neither, changed | idle
const crop = { width: 6, height: 1, roi: { x: 1, y: 1, width: 6, height: 1 } }, stage = { width: 8, height: 2 };
const write = Uint8Array.from([255, 0, 0, 0, 0, 0]), follow = Uint8Array.from([0, 255, 255, 0, 0, 0]);
const photo = (tones: readonly number[]) => { const data = new Uint8Array(64).fill(90); tones.forEach((tone, i) => data.fill(tone, (9 + i) * 4, (9 + i) * 4 + 3)); return data; };
const before = photo([90, 90, 90, 90, 90, 90]), pixels = (tones: readonly number[]) => encodeGeneralImagePixels(8, 2, photo(tones))!;

it('the lock opens only for an allowed pixel the composition really changed', () => {
  expect([...followedWriteArea(write, follow, crop, before, pixels([140, 140, 90, 140, 140, 90]))!]).toEqual([255, 255, 0, 0, 0, 0]);
  expect([...write], 'the write area itself is not edited').toEqual([255, 0, 0, 0, 0, 0]);
});

it('the write area stays as it was when nothing may be or was followed, or the grids differ', () => {
  expect(followedWriteArea(write, undefined, crop, before, pixels([140, 140, 90, 140, 140, 90]))).toBeUndefined();
  expect(followedWriteArea(write, follow, crop, before, pixels([140, 90, 90, 90, 90, 90]))).toBeUndefined();
  expect(followedWriteArea(write, follow, crop, before, encodeGeneralImagePixels(3, 2, new Uint8Array(24))!)).toBeUndefined();
});

it('labels the crop on the photo, with protection over everything and the paste area over the sent mask', () => {
  const zone = { core: write, protect: Uint8Array.from([0, 0, 0, 255, 0, 0]), follow: Uint8Array.from([0, 255, 255, 255, 0, 0]) };
  const of = (value: ReturnType<typeof encodeCropPasteZone>) => [...pasteZoneLabels(value as GeneralImagePasteZone)].slice(8);
  expect(of(encodeCropPasteZone(zone, write, crop, stage, { pasteZone: true }))).toEqual([0, 5, 8, 8, 2, 0, 0, 0]);
  expect(of(encodeCropPasteZone({ ...zone, paste: Uint8Array.from([255, 255, 0, 255, 0, 0]) }, write, crop, stage, { pasteZone: true }))).toEqual([0, 5, 4, 8, 2, 0, 0, 0]);
});

it('says so when the zone is over the cap, instead of sending half of it', () => {
  const width = 2 * PASTE_ZONE_MAX_RUNS + 2, every = Uint8Array.from({ length: width }, (_, i) => i % 2 ? 255 : 0), none = new Uint8Array(width);
  expect(encodeCropPasteZone({ core: none, protect: none }, every, { width, height: 1, roi: { x: 0, y: 0, width, height: 1 } }, { width, height: 1 }, { pasteZone: true })).toBe(PASTE_ZONE_TOO_COMPLEX);
});

it('is not sent to a worker that does not announce it, which would refuse the whole request', () => {
  const zone = { core: write, protect: new Uint8Array(6) };
  for (const worker of [{}, null]) expect(encodeCropPasteZone(zone, write, crop, stage, worker)).toBeNull();
  expect(encodeCropPasteZone(undefined, write, crop, stage, { pasteZone: true })).toBeNull();
});
