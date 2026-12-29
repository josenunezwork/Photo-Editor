import { expect, it, vi } from 'vitest';

import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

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
