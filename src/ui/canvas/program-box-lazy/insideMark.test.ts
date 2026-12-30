import { expect, it } from 'vitest';

import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';

import { insideMark, markOn, markWords, type Mark } from './insideMark';

const width = 8, height = 2, flat = (value: number): Uint8Array => Uint8Array.from({ length: width * height * 4 }, (_, n) => (n % 4 === 3 ? 255 : value));
/** The left half is marked, with a soft edge. */
const mark: Mark = { width, height, share: Float32Array.from({ length: width * height }, (_, p) => (p % width < 3 ? 1 : p % width === 3 ? 0.5 : 0)), box: { left: 0, top: 0, right: 4, bottom: 2 } };
const own = { width, height, data: new Uint8ClampedArray(flat(100)) }, row = (bytes: Uint8Array, c: number): number[] => Array.from({ length: width }, (_, x) => bytes[x * 4 + c]!);
const picture = (value: number): ProgramBoxResult => ({ kind: 'picture', name: 'new.png', width, height, quality: null, bytes: flat(value) });
const layer = (left: number): ProgramBoxResult => ({ kind: 'layer', name: 'Blue', left, top: 0, width: 4, height: 2, opacity: 1, blendMode: 'normal', bytes: new Uint8Array(32).fill(200) } as ProgramBoxResult);

it('changes nothing outside the mark, and goes over softly at its edge', () => {
  expect(row(insideMark(picture(200), mark, own).bytes, 0)).toEqual([200, 200, 200, 150, 100, 100, 100, 100]);
  // A new layer two pixels in: its last two columns lie outside.
  expect(Array.from({ length: 4 }, (_, x) => insideMark(layer(2), mark, own).bytes[x * 4 + 3])).toEqual([200, 100, 0, 0]);
  // Over files, or in another size, it is a new picture and no change to a part of this one.
  expect(row(insideMark(picture(200), mark, null).bytes, 0)).toEqual(Array.from({ length: width }, () => 200));
});

it('sends a change back to its writer that lies wholly outside, and lets one through that changed nothing', () => {
  expect(() => insideMark(layer(5), mark, own)).toThrow(expect.objectContaining({ code: 'program', detail: expect.stringContaining('[0, 0, 4, 2]') as string }));
  expect(row(insideMark(picture(100), mark, own).bytes, 0)).toEqual(Array.from({ length: width }, () => 100));
});

it('is what the photo has selected, and its writer is told where, in both sizes', () => {
  const document = createBlankDocument(400, 200), selection = createSelectionFromMask(400, 200, Float32Array.from({ length: 400 * 200 }, (_, p) => Number(p % 400 >= 100 && p % 400 < 300 && p >= 40 * 400 && p < 120 * 400))), found = markOn({ ...document, selection })!;
  expect(markOn(document)).toBeNull();
  expect([found.box, found.share[80 * 400 + 200], found.share[0]]).toEqual([{ left: 100, top: 40, right: 300, bottom: 120 }, 1, 0]);
  // A mark made in Ask goes first, and one that Ask was told to leave out does not count.
  setAskMarkedArea({ documentId: document.id, revision: 0, width: 400, height: 200 }, Float32Array.from({ length: 400 * 200 }, (_, p) => Number(p % 400 < 50)));
  expect(markOn({ ...document, selection })!.box).toEqual({ left: 0, top: 0, right: 50, bottom: 200 });
  resetAskAreaState();
  expect(markWords(mark, 2)).toContain('= [0, 0, 4, 2] in its own pixels, [0, 0, 2, 1] in the small picture');
});
