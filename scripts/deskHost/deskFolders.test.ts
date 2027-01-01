/** What lies on the disk for a job: before it, after it, once nobody needs it, and after a host that went down in between. No Python runs. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as Files from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { deskRoom } from '@/lib/deskWire';

import type { DeskTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import { openDeskJobs, type DeskJobs } from './deskJobs';
import type { DeskCall } from './hostWire';

/** Of a disk that is full no row comes. */
const disk = vi.hoisted(() => ({ isFull: false }));
vi.mock('node:fs', async (real) => { const all = await real<typeof Files>(); return { ...all, writeSync: (...given: Parameters<typeof all.writeSync>) => { if (disk.isFull && typeof given[1] === 'string' && given[1].includes('"is":"')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return all.writeSync(...given); } }; });

const id = (letter: string): string => letter.repeat(32), PHOTO = { name: 'cup.png', width: 2, height: 1, pixels: new Uint8Array(8) }, RESULT = 'tries/try-2/cup.png';
let root: string, room: number, waits: Promise<void>, since: number, fills: 'never' | 'before the try' | 'before the end';
const lay = (path: string): void => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, 'x'); };
const open = (): DeskJobs => openDeskJobs({
  root, lacks: () => null, askFor: () => () => Promise.reject(new Error('Nobody.')), openTools: () => ({ close: () => undefined }) as DeskTools, onRow: () => undefined, free: () => room, since,
  runWish: async (_, { folder, tell }) => {
    for (const name of ['given/cup.png', 'work/cup.png', 'result/cup.png', 'eye/given/cup.png', 'store/a.answer', 'cells/001.json', 'views/1.jpg', 'tries/try-1/cup.png', RESULT, 'go.json']) lay(join(folder, name));
    const files = [{ file: RESULT, name: 'cup.png', width: 2, height: 1 }];
    disk.isFull = fills === 'before the try';
    tell({ is: 'try', try: 1, went: 'made', files: [{ ...files[0]!, file: 'tries/try-1/cup.png' }], note: '', why: null });
    await waits;
    disk.isFull = fills !== 'never';
    return { is: 'ended', end: 'done', engine: 'python', model: null, tools: [], files, note: '', stages: 1, redos: 0, answers: 1, usd: 0, seconds: 1 };
  },
});
const ask = async (jobs: DeskJobs, call: DeskCall, given: object): Promise<string> => { const reply = await jobs.call(call, given); return reply.ok ? 'ok' : reply.code; };
const start = async (jobs: DeskJobs, one: string): Promise<void> => {
  expect([await ask(jobs, 'give', { id: one, ...PHOTO }), await ask(jobs, 'start', { job: { is: 'wish', id: one, wish: 'x', photos: ['cup.png'], way: 'plan', pays: 'plan', mostUsd: 0 } })]).toEqual(['ok', 'ok']);
};
const lies = (one: string): readonly string[] => readdirSync(join(root, one), { recursive: true, withFileTypes: true }).filter((each) => !each.isDirectory()).map((each) => join(each.parentPath, each.name).slice(root.length + 34)).sort();
const over = async (jobs: DeskJobs): Promise<readonly string[]> => { const reply = await jobs.call('status', {}); return reply.ok && reply.value && 'over' in reply.value ? reply.value.over!.map((one) => one.id) : []; };
const AFTER = ['cells/001.json', 'go.json', 'job.json', 'rows.jsonl', RESULT, 'views/1.jpg'];
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'desk-folders-')); room = 1e12; waits = Promise.resolve(); since = Infinity; fills = 'never'; disk.isFull = false; });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it('a photo goes in only where the disk has room for the work on it, and a hand-in that fails leaves nothing', async () => {
  const jobs = open();
  room = deskRoom(2) - 1;
  expect([await ask(jobs, 'give', { id: id('a'), ...PHOTO }), readdirSync(root)]).toEqual(['no-room', []]);
  room += 1;
  // Something else stands in its place, so that its last step fails.
  mkdirSync(join(root, id('b'), 'handed', 'cup.png'), { recursive: true });
  expect([await ask(jobs, 'give', { id: id('b'), ...PHOTO }), readdirSync(join(root, id('b')))]).toEqual(['failed', ['handed']]);
  writeFileSync(join(root, id('c')), 'x');
  expect([await ask(jobs, 'give', { id: id('c'), ...PHOTO }), readdirSync(root)]).toEqual(['failed', [id('b'), id('c')]]);
});

it('of a job that is over its result alone stays, through every read and the next start, until the window lets go of it', async () => {
  const jobs = open();
  await start(jobs, id('a'));
  await vi.waitFor(() => { expect(lies(id('a'))).toEqual(AFTER); });
  for (let n = 0; n < 2; n += 1) expect(await ask(jobs, 'take', { id: id('a'), file: RESULT })).toBe('ok');
  const next = open();
  await next.endLeft();
  expect([await over(next), await ask(next, 'take', { id: id('a'), file: RESULT }), lies(id('a'))]).toEqual([[id('a')], 'ok', AFTER]);
  expect([await ask(next, 'letGo', { id: id('a') }), await over(next), await ask(next, 'take', { id: id('a'), file: RESULT }), await ask(next, 'letGo', { id: id('a') }), readdirSync(root)]).toEqual(['ok', [], 'not-found', 'ok', []]);
});

it('a job that works is not let go of', async () => {
  let end = (): void => undefined;
  waits = new Promise((done) => { end = done; });
  const jobs = open();
  await start(jobs, id('a'));
  await vi.waitFor(() => { expect(existsSync(join(root, id('a'), RESULT))).toBe(true); });
  expect([await ask(jobs, 'letGo', { id: id('a') }), lies(id('a')).length > AFTER.length]).toEqual(['exists', true]);
  end();
  await vi.waitFor(() => { expect(lies(id('a'))).toEqual(AFTER); });
});

it('the next start clears what a host before it left, and nothing that the desk did not make', async () => {
  const jobs = open();
  await start(jobs, id('a'));
  await vi.waitFor(() => { expect(lies(id('a'))).toEqual(AFTER); });
  for (const left of [`${id('a')}/work/cup.png`, `${id('b')}/handed/cup.png`, `${id('b')}/handing-1.part`, `${id('c')}.gone/tries/cup.png`]) lay(join(root, left));
  const OTHERS = [`${id('d')}/notes.txt`, 'mine/handed/cup.png', 'mine.gone/cup.png'];
  for (const other of OTHERS) lay(join(root, other));
  const next = open();
  await next.endLeft();
  await vi.waitFor(() => { expect([readdirSync(root), lies(id('a'))]).toEqual([[id('a'), id('d'), 'mine', 'mine.gone'], AFTER]); });
  expect([await ask(next, 'letGo', { id: id('d') }), OTHERS.filter((other) => !existsSync(join(root, other)))]).toEqual(['ok', []]);
});

it.each(['before the try', 'before the end'] as const)('a finished file stays where the disk was full %s was written', async (when) => {
  fills = when;
  const jobs = open();
  await start(jobs, id('a'));
  // What is in nobody's way goes all the same.
  await vi.waitFor(async () => { expect([await over(jobs), existsSync(join(root, id('a'), 'work'))]).toEqual([[id('a')], false]); });
  disk.isFull = false;
  if (when === 'before the end') expect(await ask(jobs, 'take', { id: id('a'), file: RESULT })).toBe('ok');
  const next = open();
  await next.endLeft();
  expect([await over(next), lies(id('a')).includes(RESULT), await ask(next, 'letGo', { id: id('a') }), readdirSync(root)]).toEqual([[id('a')], true, 'ok', []]);
});

it('a photo that was handed in is there for the host after one that died, and without its photo no job starts', async () => {
  const job = (one: string): object => ({ job: { is: 'wish', id: one, wish: 'x', photos: ['cup.png'], way: 'plan', pays: 'plan', mostUsd: 0 } });
  since = Date.now();
  await ask(open(), 'give', { id: id('a'), ...PHOTO });
  const next = open();
  await next.endLeft();
  expect([await ask(next, 'start', job(id('a'))), await ask(next, 'start', job(id('b'))), readdirSync(root)]).toEqual(['ok', 'not-found', [id('a')]]);
  await vi.waitFor(() => { expect(lies(id('a'))).toEqual(AFTER); });
  // Of an earlier run of the app it is cleared, and whoever comes in the middle of that gets no half of it.
  for (const call of ['start', 'give'] as const) {
    const one = id(call === 'start' ? 'c' : 'd');
    since = Infinity;
    await ask(open(), 'give', { id: one, ...PHOTO });
    const later = open();
    await later.endLeft();
    expect([await ask(later, call, call === 'start' ? job(one) : { id: one, ...PHOTO }), existsSync(join(root, one, 'handed', 'cup.png'))]).toEqual(call === 'start' ? ['not-found', false] : ['ok', true]);
  }
});
