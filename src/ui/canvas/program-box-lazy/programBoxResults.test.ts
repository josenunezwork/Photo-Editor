import { describe, expect, it, vi } from 'vitest';

import { encodeTiff } from '@/lib/export/tiff';
import { helpersIn } from '@/lib/automation/programBox/manyNames';
import { packBoxFrame, ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { plainSay } from './programBoxCopy';
import { leavingOutUnread, PROGRAM_BOX_FILES, readForProgram, saveResults, smallPhoto } from './programBoxResults';

const downloads = vi.hoisted(() => ({ open: 0, most: 0, names: [] as string[] }));
vi.mock('@/lib/export/saveToDownloads', () => ({
  saveToDownloads: async (_blob: Blob, name: string) => {
    downloads.most = Math.max(downloads.most, downloads.open += 1);
    await Promise.resolve();
    if (name === 'lost.psd') throw new Error('not there');
    downloads.open -= 1;
    downloads.names.push(name);
  },
}));

it('saves many files one after the other, and says when one did not arrive', async () => {
  const file = (name: string) => ({ kind: 'photoshop', name, notes: [], bytes: new Uint8Array(4) }) as const, given = () => undefined;
  await saveResults(Array.from({ length: 30 }, (_, at) => file(`${String(at)}.psd`)), given, () => undefined);
  expect(downloads).toMatchObject({ most: 1, names: { length: 30 } });
  await expect(saveResults([file('lost.psd'), file('after.psd')], given, () => undefined)).rejects.toThrow('not there');
  // What a program sorted into folders stays sorted, and two files of one name stay two.
  await saveResults([file('upright/a.psd'), file('wide/a.psd')], given, () => undefined);
  expect(downloads.names.slice(-2)).toEqual(['upright - a.psd', 'wide - a.psd']);
});

it('runs again without the files nobody can read, and gives up when none is left', async () => {
  const unread = new Set<string>(), run = async (names: readonly string[]) => {
    const bad = names.find(name => name.startsWith('bad'));
    if (bad) { unread.add(bad); throw new ProgramBoxError('program', 'It cannot be read.'); }
    return Promise.resolve(names);
  };
  expect(await leavingOutUnread(['a', 'bad1', 'b', 'bad2'], unread, run)).toEqual(['a', 'b']);
  await expect(leavingOutUnread(['bad3'], unread, run)).rejects.toThrow();
});

it('leaves out only the bad photo when the program needs a list or a logo beside each', async () => {
  const given = ['prices.csv', 'logo.png', 'bad.jpg', '1.jpg', '2.jpg', '3.jpg'], program = "await readText('prices.csv'); await readPicture('logo.png');", stopped: string[] = [];
  const run = (names: readonly string[]): Promise<readonly string[]> => (!names.includes('prices.csv') || !names.includes('logo.png') || names.includes('bad.jpg') ? Promise.reject(new ProgramBoxError('program', 'It stops.')) : Promise.resolve(names));
  expect(await leavingOutUnread(given, new Set(), run, { helpers: helpersIn(program, given), suspect: () => 'bad.jpg', onStoppedAt: (name) => { stopped.push(name); } })).toEqual(given.filter(name => name !== 'bad.jpg'));
  expect(stopped).toEqual(['bad.jpg']);
});

describe('a program on the open photo', () => {
  const layer = { id: 7, name: 'Photo', groups: [], left: 0, top: 0, width: 2, height: 1, opacity: 1, visible: true };
  const runWith = (header: Record<string, unknown>) => {
    const answer = () => Promise.resolve({ frame: packBoxFrame(header), failed: null });
    let ends = 0;
    const port: ProgramBoxPort = { start: answer, step: answer, end: () => { ends += 1; } };
    return runProgramInBox(port, { folder: { files: [], open: { name: 'a.jpg', width: 2, height: 1, layers: [layer] } }, program: 'one\ntwo', readFile: () => Promise.resolve(null), readLayer: () => Promise.resolve(new Uint8Array(8)) })
      .catch((error: unknown) => ({ ...error as Error, ends }));
  };

  it('ends one that asks for layers without end: the clock stands still while the app reads', async () => {
    expect(await runWith({ say: 'want', layer: 7 })).toMatchObject({ code: 'program', ends: 1 });
  });

  it('shows no signs that write over the window, and no line the program does not have', async () => {
    expect(await runWith({ say: 'failed', line: 123_456, detail: '\u202ea\n\nb' })).toMatchObject({ line: null, detail: 'a\n\nb' });
    expect(await runWith({ say: 'failed', line: 2, detail: '' })).toMatchObject({ line: 2 });
  });
});

it('takes a “done” away from what a program says, and leaves the name of a file alone', () => {
  expect(['done', 'Done. In each file the wood is new.', 'done: sorted by price', 'done with 5 photos', 'mug.psd is first now.', 'All are sorted.'].map(plainSay)).toEqual(['', 'In each file the wood is new.', 'Sorted by price', 'Done with 5 photos', 'mug.psd is first now.', 'All are sorted.']);
});

it('looks how large a photo is before it decodes it, and reads no file that is too large for the box', async () => {
  const decode = vi.fn(() => Promise.reject(new Error('decoded'))), size = { naturalWidth: 30_000, naturalHeight: 20_000 };
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('Image', class { naturalWidth = size.naturalWidth; naturalHeight = size.naturalHeight; onload: () => void = () => undefined; set src(_url: string) { queueMicrotask(() => this.onload()); } });
  const photo = new File(['a'], 'a.png');
  expect(await readForProgram(photo)).toBeNull();
  await expect(smallPhoto(photo)).rejects.toThrow();
  expect(decode).not.toHaveBeenCalled();
  size.naturalWidth = 400; size.naturalHeight = 300;
  await readForProgram(photo);
  expect(decode).toHaveBeenCalledTimes(1);
  const huge = new File(['a'], 'a.csv'), read = vi.spyOn(huge, 'arrayBuffer');
  Object.defineProperty(huge, 'size', { value: 600 * 1024 ** 2 });
  expect(await readForProgram(huge)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('hands over a TIFF as a photo, which no page can decode by itself, and shows it small', async () => {
  const tif = (width: number, height: number): File => { const bytes = encodeTiff({ width, height, data: new Uint8Array(width * height * 4).fill(255) }), file = new File(['a'], 'scan.TIF'); return Object.assign(file, { arrayBuffer: () => Promise.resolve(bytes.buffer), slice: () => ({ arrayBuffer: () => Promise.resolve(bytes.slice(0, 4).buffer) }) }); };
  const show = vi.fn(() => Promise.resolve({}));
  vi.stubGlobal('createImageBitmap', show);
  vi.stubGlobal('ImageData', class { constructor(readonly data: unknown, readonly width: number, readonly height: number) {} });
  expect(await readForProgram(tif(3, 2))).toMatchObject({ width: 3, height: 2, data: { length: 24 } });
  await smallPhoto(tif(3, 2));
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ width: 3, height: 2 }));
  expect(PROGRAM_BOX_FILES.split(',')).toEqual(expect.arrayContaining(['.tif', '.tiff']));
  vi.unstubAllGlobals();
});

it('decodes the photos it shows small one after the other', async () => {
  let open = 0, most = 0;
  vi.stubGlobal('Image', class { naturalWidth = 4; naturalHeight = 4; onload: () => void = () => undefined; set src(_url: string) { queueMicrotask(() => this.onload()); } });
  vi.stubGlobal('createImageBitmap', async () => { most = Math.max(most, open += 1); await new Promise(resolve => { setTimeout(resolve, 1); }); open -= 1; return {}; });
  await Promise.all(Array.from({ length: 5 }, (_, at) => smallPhoto(new File(['a'], `${String(at)}.jpg`))));
  expect(most).toBe(1);
  vi.unstubAllGlobals();
});
