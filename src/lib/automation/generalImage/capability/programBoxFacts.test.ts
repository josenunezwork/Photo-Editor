import { expect, it, vi } from 'vitest';

import { packBoxFrame, readBoxFrame, type ProgramBoxFacts } from '@/lib/automation/programBox/programBox';
import { readProgramBoxFacts } from './programBoxFacts';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

type Entry = readonly [tag: number, value: string | number];

/** A JPEG that shows 40 by 30 pixels stored on their side, with these entries of its camera data. */
function jpeg(main: readonly Entry[], details: readonly Entry[]): Blob {
  const tiff = new Uint8Array(400), view = new DataView(tiff.buffer), all: readonly Entry[] = [...main, [0x8769, 100]];
  let free = 200;
  tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  for (const [at, entries] of [[8, all], [100, details]] as const) {
    view.setUint16(at, entries.length);
    entries.forEach(([tag, value], index) => {
      const entry = at + 2 + index * 12, isText = typeof value === 'string', isLong = tag === 0x8769;
      view.setUint16(entry, tag); view.setUint16(entry + 2, isText ? 2 : isLong ? 4 : 3); view.setUint32(entry + 4, isText ? value.length + 1 : 1);
      if (isText) { view.setUint32(entry + 8, free); tiff.set(new TextEncoder().encode(value), free); free += value.length + 1; } else if (isLong) view.setUint32(entry + 8, value); else view.setUint16(entry + 8, value);
    });
  }
  const length = tiff.length + 8;
  return new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 255, 0x45, 0x78, 0x69, 0x66, 0, 0), tiff, Uint8Array.of(0xff, 0xc0, 0, 11, 8, 0, 40, 0, 30, 1, 1, 0x11, 0, 0xff, 0xd9)]);
}
const facts = (file: Blob, name = 'a.jpg') => readProgramBoxFacts(file, name, () => Promise.resolve(null));

it('gives the size as shown, and the date of the shutter alone', async () => {
  const turned = jpeg([[0x0112, 6], [0x0132, '2026:12:20 18:00:00']], [[0x9003, '2026:03:29 02:30:00']]);
  expect(await facts(turned)).toEqual({ bytes: turned.size, taken: '2026-03-29 02:30:00', width: 40, height: 30, kind: 'jpg' });
  for (const other of [jpeg([[0x0132, '2026:12:20 18:00:00']], [[0x9004, '2026:12:20 18:00:00']]), jpeg([], [[0x9003, '0000:00:00 00:00:00']]), jpeg([], [[0x9003, '2026:02:31 10:00:00']])]) expect((await facts(other))?.taken).toBeNull();
  expect(await facts(new Blob(['a,b']), 'list.CSV')).toEqual({ bytes: 3, taken: null, width: null, height: null, kind: 'csv' });
});

it('hands a program nothing else of the photo, whatever the app may know', async () => {
  const given: Record<string, unknown>[] = [], known = { bytes: 1, taken: null, width: 1, height: 1, kind: 'jpg', place: '52.5, 13.4', owner: 'A. Person', serial: '123' } satisfies ProgramBoxFacts & Record<string, unknown>;
  const replies = [packBoxFrame({ say: 'want', facts: 'a.jpg' }), packBoxFrame({ say: 'done' })], next = () => Promise.resolve({ frame: replies.shift()!, failed: null });
  await runProgramInBox({ start: next, step: (frame) => { given.push(readBoxFrame(frame).header); return next(); }, end: () => undefined }, { folder: { files: ['a.jpg'], open: null }, program: '', readFile: () => Promise.resolve(null), readFacts: () => Promise.resolve(known) });
  expect(given).toEqual([{ op: 'give', facts: { bytes: 1, taken: null, width: 1, height: 1, kind: 'jpg' } }]);
});

it('reads nothing of a file that is too large for the box', async () => {
  const huge = new Blob([new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8X')]), read = vi.spyOn(Blob.prototype, 'arrayBuffer');
  Object.defineProperty(huge, 'size', { value: 600 * 1024 ** 2 });
  expect(await readProgramBoxFacts(huge, 'huge.txt', () => Promise.resolve(null))).toBeNull();
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();
});
