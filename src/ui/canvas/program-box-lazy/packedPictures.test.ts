import { expect, it, vi } from 'vitest';

import { PROGRAM_BOX_LIMITS, ProgramBoxResults, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

const encode = vi.hoisted(() => vi.fn(() => Promise.resolve(new Blob(['small']))));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: encode }));
import { picturePacker } from './packedPictures';

it('holds only so many pictures as pixels, packs the others as they are saved, and still knows an unchanged one', async () => {
  const picture = (name: string, value: number): ProgramBoxResult => ({ kind: 'picture', name, width: 1, height: 1, quality: 80, bytes: new Uint8Array(4).fill(value) });
  const { given, pack } = picturePacker(8);
  await given('c.jpg', { width: 1, height: 1, data: new Uint8Array(4).fill(3) });
  expect([await pack(picture('a.jpg', 1)), await pack(picture('b.jpg', 2))].map(({ bytes }) => bytes.length)).toEqual([4, 4]);
  expect(encode).not.toHaveBeenCalled();
  expect(await pack(picture('c-new.jpg', 3))).toMatchObject({ bytes: { length: 0 }, packed: { same: 'c.jpg', file: { size: 5 } } });
  expect(await pack(picture('d.tif', 4))).toMatchObject({ packed: { same: null } });
  expect((encode.mock.calls as unknown as [unknown, unknown][]).map(([, how]) => how)).toEqual([{ format: 'jpeg', quality: 0.8 }, { format: 'png' }]);
});

it('makes room for the next pictures with each one it packs, also when the packer took the pixels away with it', () => {
  const results = new ProgramBoxResults([]), length = PROGRAM_BOX_LIMITS.pieceBytes, pixels = new Uint8Array(length), count = Math.ceil(PROGRAM_BOX_LIMITS.resultBytes / length) + 2;
  for (let at = 0; at < count; at += 1) {
    const { bytes, ...head } = results.add({ at: 0, length, result: { kind: 'picture', name: `${String(at)}.jpg`, width: 1024, height: length / 4096 } }, pixels)!;
    structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
    results.pack({ ...head, bytes: new Uint8Array(), packed: { same: null, file: new Blob([]) } });
  }
  expect(results.finish()).toHaveLength(count);
});

it('keeps the pixels of a picture that cannot be packed', async () => {
  encode.mockRejectedValueOnce(new Error('too long an edge'));
  const result: ProgramBoxResult = { kind: 'picture', name: 'a.jpg', width: 1, height: 1, quality: null, bytes: new Uint8Array(4) };
  expect(await picturePacker(0).pack(result)).toBe(result);
  expect(result.bytes).toHaveLength(4);
});
