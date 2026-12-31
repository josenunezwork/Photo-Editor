// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { filesLeftBehind, leaveBehind } from '@/ui/canvas/program-box-lazy/finishedFiles';

/** Many files and no photo tools: a program that makes one new list for each. `endsAt`: what happens at the file with this name. */
const fake = vi.hoisted(() => ({ endsAt: {} as Record<string, 'hangs' | 'crashed' | undefined>, ran: [] as (readonly string[])[], saved: [] as string[], noRoomAfter: Infinity, /** It names results by their place, and ends with a list of them. */ counts: false, hangsWhole: false }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: async (_port: unknown, { folder, pack, readFile }: ProgramBoxJob, signal: AbortSignal): Promise<ProgramBoxOutcome> => {
    fake.ran.push(folder.files);
    const results: ProgramBoxResult[] = [];
    for (const name of folder.files) {
      await readFile(name);
      if (fake.endsAt[name] === 'hangs') await new Promise((_, fail) => { signal.addEventListener('abort', () => { fail(new ProgramBoxError('cancelled')); }); });
      if (fake.endsAt[name] === 'crashed') throw new ProgramBoxError('crashed');
      if (fake.hangsWhole && folder.files.length > 303 && name === '5.jpg') throw new ProgramBoxError('unavailable');
      results.push(await pack!({ kind: 'file', name: fake.counts ? `product-${String(results.length + 1).padStart(3, '0')}.csv` : name.replace('.jpg', '-new.csv'), bytes: new Uint8Array([1]) } as ProgramBoxResult));
    }
    if (fake.counts) results.push(await pack!({ kind: 'file', name: 'list.csv', bytes: new TextEncoder().encode(folder.files.join()) } as ProgramBoxResult));
    return { results, answer: { did: 'done', say: 'All are sorted.', value: null }, printed: '' };
  },
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({}), askConnected: () => () => Promise.resolve('```js\nsort();\n```'),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'Lists.', pictures: [], open: null }), glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));
vi.mock('@/lib/export/saveToDownloads', () => ({ saveToDownloads: (_: Blob, name: string) => { if (fake.saved.length >= fake.noRoomAfter) return Promise.reject(new Error('There is no room left on this Mac.')); fake.saved.push(name); return Promise.resolve(); } }));

import { programRoad } from './programRoad';

const names = Array.from({ length: 403 }, (_, at) => `${at.toString()}.jpg`), files = names.map(name => new File(['a,b'], name));
const events: AskFaceEvent[] = [], of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const until = (kind: AskFaceEvent['kind'], count = 1): Promise<void> => vi.waitFor(() => { expect(of(kind).length).toBeGreaterThanOrEqual(count); }, { timeout: 1500 });
let work: AskRoadRun;
/** Up to the press on Do All. */
async function doAll(): Promise<void> {
  const road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'Sort them', files, pictures: false }, (event) => { events.push(event); });
  await until('plans');
  work.agree(0);
}

beforeEach(() => { Object.assign(fake, { endsAt: {}, ran: [], saved: [], noRoomAfter: Infinity, counts: false, hangsWhole: false }); events.length = 0; leaveBehind([]); });
afterEach(() => { work.drop(); });

it('Stop in the middle of Do All keeps the finished files, names the others, and goes on with them alone', async () => {
  fake.endsAt = { '100.jpg': 'hangs' };
  await doAll();
  await vi.waitFor(() => { expect(work.holds()).toBe(true); });
  await vi.waitFor(() => { expect(of('touching').at(-1)?.places).toEqual([{ file: '100.jpg' }]); });
  work.stop();
  await until('done');
  expect([of('did')[0]!.keeps, of('did')[0]!.others, of('did')[0]!.lines.join(' ')]).toEqual([names.slice(0, 100), 303, expect.stringContaining('Not done yet: 100.jpg, 101.jpg')]);
  fake.endsAt = {};
  work.agree(0);
  await until('done', 2);
  expect([fake.ran.at(-1), of('did')[1]!.keeps]).toEqual([names.slice(100), names]);
});

it.each([false, true])('a program that counts its results goes on by doing them all once more; when that breaks off, both halves stay under names of their own: %s', async (breaks) => {
  Object.assign(fake, { counts: true, endsAt: { '100.jpg': 'hangs' } });
  await doAll();
  await vi.waitFor(() => { expect(of('touching').at(-1)?.places).toEqual([{ file: '100.jpg' }]); });
  work.stop();
  await until('done');
  Object.assign(fake, { endsAt: {}, hangsWhole: breaks });
  work.agree(0);
  await until('done', 2);
  if (!breaks) expect(fake.ran.slice(-2).map(({ length }) => length)).toEqual([303, 403]);
  await work.keep([], () => undefined);
  expect(new Set(fake.saved).size).toBe(fake.saved.length);
  expect(fake.saved.length).toBe(404);
  expect(fake.saved.filter(name => name.includes('(2)'))).toHaveLength(breaks ? 100 : 0);
});

it('a file at which the box dies costs that file alone', async () => {
  fake.endsAt = { '100.jpg': 'crashed' };
  await doAll();
  await until('done');
  expect([of('did')[0]!.keeps, of('did')[0]!.lines.join(' ')]).toEqual([names.filter(name => name !== '100.jpg'), expect.stringContaining('100.jpg')]);
});

it('a save that breaks off is finished by the next press, and no file is saved twice', async () => {
  await doAll();
  await until('done');
  fake.noRoomAfter = 3;
  expect(await work.keep(['402.jpg'], () => undefined)).toBe('There is no room left on this Mac. 3 of 402 are in Downloads.');
  fake.noRoomAfter = Infinity;
  expect(await work.keep(['402.jpg'], () => undefined)).toBeNull();
  expect(fake.saved).toEqual(names.slice(0, 402).map(name => name.replace('.jpg', '-new.csv')));
  work.leave();
  expect(filesLeftBehind()).toEqual([]);
});

it('a bar that goes away without a question leaves its files to the next one; thrown away is thrown away', async () => {
  fake.endsAt = { '100.jpg': 'hangs' };
  await doAll();
  await vi.waitFor(() => { expect(of('touching').at(-1)?.places).toEqual([{ file: '100.jpg' }]); });
  work.leave();
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual(names.slice(0, 100).map(name => name.replace('.jpg', '-new.csv')));
  leaveBehind([]); events.length = 0; fake.endsAt = {};
  await doAll();
  await until('done');
  work.drop();
  expect(filesLeftBehind()).toEqual([]);
});
