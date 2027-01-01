// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceDoubt, AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';

/** Many photos, a program that makes one new picture of each, and somebody who looks close. */
const fake = vi.hoisted(() => ({ ran: [] as (readonly string[])[], looked: [] as (readonly string[])[], doubts: [] as AskFaceDoubt[] }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: async (_port: unknown, { folder, pack, readFile }: ProgramBoxJob): Promise<ProgramBoxOutcome> => {
    fake.ran.push(folder.files);
    const results: ProgramBoxResult[] = [];
    for (const name of folder.files) { await readFile(name); results.push(await pack!({ kind: 'file', name: name.replace('.jpg', '-new.png'), bytes: new Uint8Array([1]) } as ProgramBoxResult)); }
    return { results, answer: { did: 'done', say: 'All have one ground.', value: null }, printed: '' };
  },
}));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve(null), photoDesk: () => ({ memory: null, photo: () => Promise.resolve(null) }),
  lookOverFiles: ({ files, first }: { files: readonly File[]; first: object }) => { fake.looked.push(files.map(({ name }) => name)); return Promise.resolve({ ...first, notes: [], seen: 'all', doubts: fake.doubts }); },
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({}), askConnected: () => () => Promise.resolve('```js\nground();\n```'),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'Photos.', pictures: [], open: null }), glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));

import { programRoad } from './programRoad';

const events: AskFaceEvent[] = [], of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const until = (kind: AskFaceEvent['kind'], count = 1): Promise<void> => vi.waitFor(() => { expect(of(kind).length).toBeGreaterThanOrEqual(count); }, { timeout: 1500 });
const filesOf = (count: number): File[] => Array.from({ length: count }, (_, at) => new File(['a'], `${String(at)}.jpg`));
let work: AskRoadRun;
async function begin(files: readonly File[]): Promise<void> {
  const road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
}

beforeEach(() => { Object.assign(fake, { ran: [], looked: [], doubts: [] }); events.length = 0; });
afterEach(() => { work.drop(); });

it('still doubts a photo of the first three when all the others are done with it', async () => {
  fake.doubts = [{ name: '1.jpg', why: 'Its outline is rough.' }];
  await begin(filesOf(403));
  await until('plans');
  work.agree(0);
  await until('done');
  expect([of('did')[0]!.doubts, of('did')[0]!.keeps?.length]).toEqual([fake.doubts, 403]);
});
