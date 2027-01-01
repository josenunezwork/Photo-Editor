// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceDoubt, AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';

/** Many photos, a program that makes one new picture of each, and somebody who looks close. */
const fake = vi.hoisted(() => ({ ran: [] as (readonly string[])[], looked: [] as (readonly string[])[], doubts: [] as AskFaceDoubt[], seen: 'all', notes: [] as string[], glanced: [] as (readonly string[])[], prompts: [] as string[], consents: 0, made: (name: string): string[] => [name.replace('.jpg', '-new.png')], answer: (): Promise<string> => Promise.resolve('```js\nground();\n```') }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: async (_port: unknown, { folder, pack, readFile }: ProgramBoxJob): Promise<ProgramBoxOutcome> => {
    fake.ran.push(folder.files);
    const results: ProgramBoxResult[] = [];
    for (const name of folder.files) { await readFile(name); for (const made of fake.made(name)) results.push(await pack!({ kind: 'file', name: made, bytes: new Uint8Array([fake.ran.length]) } as ProgramBoxResult)); }
    return { results, answer: { did: 'done', say: 'All have one ground.', value: null }, printed: '' };
  },
}));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve(null), photoDesk: () => ({ memory: null, photo: () => Promise.resolve(null) }),
  lookOverFiles: ({ files, first }: { files: readonly File[]; first: object }) => { fake.looked.push(files.map(({ name }) => name)); return Promise.resolve({ ...first, notes: fake.notes, seen: fake.seen, doubts: fake.doubts }); },
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => { fake.consents += 1; return { allowance: { spentUsd: 0 } }; }, askConnected: () => (prompt: string) => { fake.prompts.push(prompt); return fake.answer(); },
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: (files: readonly File[]) => { const names = files.map(({ name }) => name); fake.glanced.push(names); return Promise.resolve({ words: `Photos: ${names.join()}.`, pictures: [], open: null }); }, glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));

const saved = vi.hoisted((): string[] => []);
vi.mock('@/lib/export/saveToDownloads', () => ({ saveToDownloads: (blob: Blob, name: string) => new Promise<void>((done) => { const reader = new FileReader(); reader.onload = () => { saved.push(`${name}:${String(new Uint8Array(reader.result as ArrayBuffer)[0])}`); done(); }; reader.readAsArrayBuffer(blob); }) }));

import { programRoad } from './programRoad';
import { saysOriginalsStand } from './quietLines';
import { stillKept, surelyKept } from './surelyKept';

const events: AskFaceEvent[] = [], of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const until = (kind: AskFaceEvent['kind'], count = 1): Promise<void> => vi.waitFor(() => { expect(of(kind).length).toBeGreaterThanOrEqual(count); }, { timeout: 1500 });
const filesOf = (count: number): File[] => Array.from({ length: count }, (_, at) => new File(['a'], `${String(at)}.jpg`));
let work: AskRoadRun;
async function begin(files: readonly File[]): Promise<void> {
  const road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
}

const usual = { made: fake.made, answer: fake.answer };
beforeEach(() => { saved.length = 0; Object.assign(fake, { ran: [], looked: [], doubts: [], seen: 'all', notes: [], glanced: [], prompts: [], consents: 0, ...usual }); events.length = 0; });
afterEach(() => { work.drop(); });

it('still doubts a photo of the first three when all the others are done with it', async () => {
  fake.doubts = [{ name: '1.jpg', why: 'Its outline is rough.' }];
  await begin(filesOf(403));
  await until('plans');
  work.agree(0);
  await until('done');
  expect([of('did')[0]!.doubts, of('did')[0]!.keeps?.length]).toEqual([fake.doubts, 403]);
});

const rough: AskFaceDoubt = { name: '1.jpg', why: 'Its outline is rough.' }, other: AskFaceDoubt = { name: '2.jpg', why: 'Its shadow is faint.' };
/** Four are done, and two of them are in doubt. */
async function inDoubt(): Promise<void> { fake.doubts = [rough, other]; await begin(filesOf(4)); await until('done'); Object.assign(fake, { glanced: [], prompts: [], looked: [], ran: fake.ran, consents: 0, doubts: [] }); }
const all = ['0-new.png:1', '1-new.png:1', '2-new.png:1', '3-new.png:1'];

it('Fix It sends one photo alone, under a consent of its own, and puts it in its place; the others are not touched', async () => {
  await inDoubt();
  expect(work.mendGoes!(rough)).toContain('small pictures and close views, some at full size, of “1.jpg” alone and of its result');
  expect([fake.consents, fake.prompts]).toEqual([0, []]);
  work.mend!(rough);
  await until('done', 2);
  expect([fake.consents, fake.glanced, fake.ran.at(-1), fake.looked]).toEqual([1, [['1.jpg']], ['1.jpg'], [['1.jpg']]]);
  for (const prompt of fake.prompts) { expect(prompt).toContain('Its outline is rough.'); expect(prompt).not.toMatch(/\b[023]\.jpg/u); }
  // The very same doubt, so that what was answered to it still counts.
  expect(of('did')[1]!.doubts).toEqual([other]);
  expect(of('did')[1]!.doubts![0]).toBe(other);
  expect(await work.keep([], () => undefined)).toBeNull();
  expect(saved).toEqual(all.map((one, at) => (at === 1 ? '1-new.png:2' : one)));
});

it.each(['it fails', 'it is stopped', 'two files come back'])('the set stands as it was when %s', async (how) => {
  await inDoubt();
  if (how === 'it fails') fake.answer = () => Promise.reject(new Error('No answer.'));
  if (how === 'it is stopped') fake.answer = () => new Promise(() => undefined);
  if (how === 'two files come back') fake.made = (name) => [`a-${name}.png`, `b-${name}.png`];
  work.mend!(rough);
  if (how === 'it is stopped') { await vi.waitFor(() => { expect(fake.prompts).toHaveLength(1); }); work.stop(); }
  await until('done', 2);
  expect(of('did')[1]!.doubts).toEqual([rough, other]);
  await work.keep([], () => undefined);
  expect(saved).toEqual(all);
});

it('a photo that was made again and that nobody could look at waits for the person, and Keep does not take it', async () => {
  await inDoubt();
  Object.assign(fake, { seen: 'none', notes: ['Not looked at a second time: 1-new.png.'] });
  work.mend!(rough);
  await until('done', 2);
  const { doubts = [], keeps = [] } = of('did')[1]!, unseen = doubts.find(({ name }) => name === '1.jpg');
  expect(unseen?.why).toMatch(/^Nobody has looked at this one/u);
  expect(surelyKept({ keeps, open: [unseen!], left: new Set() })).toEqual({ count: 3, undecided: ['1.jpg'], waits: 1, sure: ['0.jpg', '2.jpg', '3.jpg'] });
  await work.keep([], () => undefined, ['1.jpg']);
  expect(saved).toEqual(all.filter((_, at) => at !== 1));
});

it('Keep leaves what nobody has decided about where it is, and the next Keep takes that alone', async () => {
  await inDoubt();
  expect(await work.keep(['2.jpg'], () => undefined, ['1.jpg'])).toMatchObject({ waits: 1 });
  expect(saved).toEqual([all[0], all[3]]);
  expect(of('did anew').at(-1)!.keeps).toEqual(['1.jpg', '2.jpg']);
  expect(work.holds()).toBe(true);
  expect(await work.keep(['2.jpg'], () => undefined)).toBeNull();
  expect(saved).toEqual([all[0], all[3], all[1]]);
});

it('a photo left out at a first Keep can be taken back and kept with the next', async () => {
  await inDoubt();
  await work.keep(['2.jpg'], () => undefined, ['1.jpg']);
  expect(await work.keep([], () => undefined)).toBeNull();
  expect(saved).toEqual([all[0], all[3], all[1], all[2]]);
});

it('of five, three kept: one kept and one unkept made again count once each, among those to save', async () => {
  const last: AskFaceDoubt = { name: '4.jpg', why: 'Its edge is cut.' };
  fake.doubts = [rough, other, last];
  await begin(filesOf(5));
  await until('done');
  // They said Looks Fine to 1.jpg; 2.jpg and 4.jpg wait.
  const first = surelyKept({ keeps: of('did')[0]!.keeps!, open: [other, last], left: new Set() });
  expect(first.sure).toEqual(['0.jpg', '1.jpg', '3.jpg']);
  await work.keep([], () => undefined, first.undecided);
  const counts = (keeps: readonly (string | null)[]): unknown => [keeps, stillKept(first.sure, keeps)];
  expect(counts(of('did anew').at(-1)!.keeps)).toEqual([['2.jpg', '4.jpg'], 3]);
  fake.doubts = [];
  work.mend!(other);
  await until('done', 2);
  expect(counts(of('did')[1]!.keeps!)).toEqual([['2.jpg', '4.jpg'], 3]);
  work.mend!(rough);
  await until('done', 3);
  expect(counts(of('did')[2]!.keeps!)).toEqual([['1.jpg', '2.jpg', '4.jpg'], 2]);
  saved.length = 0;
  expect(await work.keep([], () => undefined)).toBeNull();
  expect(saved).toEqual(['1-new.png:3', '2-new.png:2', '4-new.png:1']);
});

it('makes one again by the words of a person where nobody doubted it, and says once that the originals stand', async () => {
  await begin(filesOf(4));
  await until('done');
  expect(of('did')[0]!.lines).toContain('Your originals have not changed.');
  work.mend!({ name: '3.jpg', why: 'The strap is cut off' });
  await until('done', 2);
  expect(fake.ran.at(-1)).toEqual(['3.jpg']);
  expect(fake.prompts.at(-1)).toContain('The strap is cut off. All the others');
  for (const said of ['Your original photos are unchanged.', 'The originals have not been changed.', 'All are cream; your originals were not touched.']) expect(saysOriginalsStand(said)).toBe(true);
  for (const said of ['All have one ground.', 'The original color is gone. The shadow is unchanged.']) expect(saysOriginalsStand(said)).toBe(false);
});

it('offers no Fix It for one of the first three while the others are still to come', async () => {
  fake.doubts = [rough];
  await begin(filesOf(403));
  await until('plans');
  expect(work.mendGoes!(rough)).toBeNull();
});
