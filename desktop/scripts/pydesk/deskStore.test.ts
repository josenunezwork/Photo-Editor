/** The store of the desk, with processes of their own beside this one: each is held or ended before one of its steps on the disk, at every step in turn. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { deskStore, STORE_SIZE, type DeskStore } from './deskStore';
import type { DeskAnswer } from './deskToolsPort';

/** Each answer below takes two blocks of the disk. */
const ONE = 8192, SMALL = { most: 5 * ONE, least: 3 * ONE, each: 0 };
const printOf = (n: number): string => createHash('sha256').update(`${n}`).digest('hex');
const answerOf = (n: number): DeskAnswer => { const noise = createHash('shake256', { outputLength: 5000 }).update(`${n}`).digest(); return { value: { n }, masks: [noise.subarray(0, 3000), noise.subarray(3000)] }; };
const isWhole = (n: number, answer: DeskAnswer | null): boolean => answer !== null && JSON.stringify(answer.value) === JSON.stringify({ n }) && answer.masks.length === 2 && answerOf(n).masks.every((mask, at) => Buffer.compare(mask, answer.masks[at]!) === 0);

/** What the other processes run: the store, with a hold before the step that is asked for. A write that is held has laid half of its file. */
const OTHER = `
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { deskStore } from './deskStore';
const { folder, job, holdAt = 0, size, n = 0 } = JSON.parse(process.argv[2]!), lines = createInterface({ input: process.stdin }), go = new Promise((done) => lines.once('line', done));
const printOf = (one) => createHash('sha256').update(String(one)).digest('hex');
const answerOf = (one) => { const noise = createHash('shake256', { outputLength: 5000 }).update(String(one)).digest(); return { value: { n: one }, masks: [noise.subarray(0, 3000), noise.subarray(3000)] }; };
let step = 0;
for (const name of ['appendFile', 'link', 'readdir', 'readFile', 'rename', 'unlink', 'utimes', 'writeFile']) {
  const real = fs[name];
  fs[name] = async (...given) => {
    if (++step === holdAt) { if (name === 'writeFile') writeFileSync(given[0], given[1][0].subarray(0, 20)); console.log('held'); await go; }
    return real(...given);
  };
}
syncBuiltinESMExports();
if (job === 'keep') { const store = deskStore(folder, size); await store.keep(printOf(n), answerOf(n)); await store.close(); }
if (job === 'use') { const store = deskStore(folder, size); console.log(await store.read(printOf(n)) ? 'read' : 'missing'); await go; }
if (job === 'mill') {
  const wrong = []; let made = 0;
  for (let round = 0; round < 40; round += 1) {
    const store = deskStore(folder, size), mine = [0, 1, 2].map((more) => (n + round * 5 + more * 3) % 11);
    for (const one of mine) { if (!await store.read(printOf(one))) { made += 1; await store.keep(printOf(one), answerOf(one)); } }
    for (const one of mine) { const again = await store.read(printOf(one)), want = answerOf(one); if (!again || again.value.n !== one || want.masks.some((mask, at) => Buffer.compare(mask, again.masks[at]) !== 0)) wrong.push(one); }
    await store.close();
  }
  console.log(JSON.stringify({ wrong, made }));
}
lines.close();
`;

let at = '', other = '', folders = 0, children: ChildProcess[] = [];
beforeAll(async () => {
  at = mkdtempSync(join(tmpdir(), 'desk-store-'));
  other = join(at, 'other.mjs');
  await build({ stdin: { contents: OTHER, resolveDir: import.meta.dirname, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: other, logLevel: 'error' });
});
afterAll(() => { for (const one of children) one.kill('SIGKILL'); children = []; rmSync(at, { recursive: true, force: true }); });

const newFolder = (): string => { const folder = join(at, `store-${folders += 1}`); mkdirSync(folder); return folder; };
const old = (path: string, minutes: number): void => { const then = new Date(Date.now() - minutes * 60_000); utimesSync(path, then, then); };
/** As the store wrote until now: the facts, and each mask beside them. */
function layAsBefore(folder: string, n: number): void {
  const { masks, value } = answerOf(n);
  for (const [at, mask] of masks.entries()) writeFileSync(join(folder, `${printOf(n)}.${at}.mask`), deflateSync(mask, { level: 1 }));
  writeFileSync(join(folder, `${printOf(n)}.json`), JSON.stringify({ value, masks: masks.map(({ length }) => length) }));
}
/** Answers 0 to `count - 1`, 0 used longest ago; each third one as it was written before. */
async function filled(count: number): Promise<string> {
  const folder = newFolder(), store = deskStore(folder);
  for (let n = 0; n < count; n += 1) {
    if (n % 3 === 1) layAsBefore(folder, n); else await store.keep(printOf(n), answerOf(n));
    old(join(folder, `${printOf(n)}.${n % 3 === 1 ? 'json' : 'answer'}`), 100 - n);
  }
  await store.close();
  return folder;
}
const there = (folder: string, count: number): number[] => { const names = readdirSync(folder); return Array.from({ length: count }, (_, n) => n).filter((n) => names.some((name) => name === `${printOf(n)}.answer` || name === `${printOf(n)}.json`)); };
/** Names that only a work in progress or a dead process has. */
const passing = (folder: string): string[] => readdirSync(folder).filter((name) => /\.(?:gone|part|using)$/u.test(name));

interface Other { readonly next: () => Promise<string | null>; readonly go: () => void; readonly end: () => Promise<void>; readonly over: Promise<void> }
function startOther(asked: object): Other {
  const child = spawn(process.execPath, [other, JSON.stringify(asked)], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator](), over = new Promise<void>((done) => { child.once('exit', () => { done(); }); });
  child.stdin.on('error', () => undefined);
  children.push(child);
  return { over, next: async () => { const { done, value } = await lines.next(); return done ? null : value; }, go: () => { child.stdin.write('go\n'); }, end: async () => { child.kill('SIGKILL'); await over; } };
}
/** One case for each step until the other process comes to its end without a hold; how many there were. */
async function atEachStep(run: (holdAt: number) => Promise<boolean>): Promise<number> {
  for (let from = 1; ; from += 4) {
    const held = await Promise.all([0, 1, 2, 3].map((more) => run(from + more)));
    if (held.includes(false)) return from + held.indexOf(false) - 1;
  }
}

it('lets those go whose last use is longest ago, down to its level, and takes nothing else in the folder', async () => {
  const folder = await filled(8), store = deskStore(folder, { most: 8 * ONE, least: 5 * ONE, each: 10 * ONE });
  mkdirSync(join(folder, 'cuts'));
  for (const name of ['cuts/mask', 'notes.json', `${printOf(0)}.txt`]) writeFileSync(join(folder, name), 'x'.repeat(5 * ONE));
  const first = deskStore(folder);
  expect(isWhole(0, await first.read(printOf(0)))).toBe(true);
  await first.close();
  await store.keep(printOf(8), answerOf(8));
  await store.close();
  // In blocks, 1, 4 and 7 take three and the others two: 21 in all, and ten may stay.
  expect(there(folder, 9)).toEqual([0, 6, 7, 8]);
  expect(readdirSync(folder).filter((name) => !/^[0-9a-f]{64}\.(?:answer|json|\d\.mask)$/u.test(name)).sort()).toEqual([`${printOf(0)}.txt`, 'cuts', 'notes.json'].sort());
  expect(readFileSync(join(folder, 'cuts/mask'), 'utf8')).toHaveLength(5 * ONE);
});

it('does not clear at every save, and under its size never', async () => {
  const folder = newFolder(), counts: number[] = [];
  for (let n = 0; n < 24; n += 1) {
    const one = deskStore(folder, { most: 10 * ONE, least: 5 * ONE, each: 0 });
    await one.keep(printOf(n), answerOf(n));
    await one.close();
    counts.push(there(folder, 24).length);
  }
  expect(counts).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 5, 6, 7, 8, 9, 10, 5, 6, 7, 8, 9, 10, 5, 6]);
  expect(STORE_SIZE.least).toBeLessThan(STORE_SIZE.most);
});

it('keeps what another process uses for as long as it does, and lets it go when that one is closed or dead', async () => {
  const folder = await filled(9), user = startOther({ folder, job: 'use', n: 0 }), here = deskStore(folder), clearOnce = async (n: number): Promise<void> => { const one = deskStore(folder, { most: 1, least: 0, each: 0 }); await one.keep(printOf(n), answerOf(n)); await one.close(); };
  expect([await user.next(), isWhole(1, await here.read(printOf(1)))]).toEqual(['read', true]);
  old(join(folder, `${printOf(0)}.answer`), 200);
  old(join(folder, `${printOf(1)}.json`), 200);
  // 23 blocks, and ten may stay: the two that are used longest ago are in use, so others go in their place.
  const some = deskStore(folder, { most: 8 * ONE, least: 5 * ONE, each: 0 });
  await some.keep(printOf(9), answerOf(9));
  await some.close();
  expect(there(folder, 10)).toEqual([0, 1, 8, 9]);
  await clearOnce(9);
  expect(there(folder, 10)).toEqual([0, 1]);
  await user.end();
  await clearOnce(9);
  expect(there(folder, 10)).toEqual([1]);
  await here.close();
  await clearOnce(9);
  expect([there(folder, 10), passing(folder)]).toEqual([[], []]);
});

it.each(['goes on', 'dies', 'goes on after another has cleared'] as const)('loses no answer in use when one is read at any step of a clearing that then %s', async (then) => {
  const steps = await atEachStep(async (holdAt) => {
    const folder = await filled(7), before = deskStore(folder), got = new Map<number, DeskStore>();
    expect(isWhole(0, await before.read(printOf(0)))).toBe(true);
    got.set(0, before);
    const one = startOther({ folder, job: 'keep', n: 7, size: SMALL, holdAt }), isHeld = await one.next() === 'held';
    if (!isHeld) { await one.over; await before.close(); return false; }
    const during = deskStore(folder);
    for (const n of [1, 2, 3, 4]) {
      // Also one that the other has just put aside is still to be had.
      const isThere = readdirSync(folder).some((name) => name.startsWith(printOf(n)) && /\.(?:answer|json|gone)$/u.test(name)), answer = await during.read(printOf(n));
      expect([holdAt, n, isWhole(n, answer)]).toEqual([holdAt, n, isThere]);
      if (answer) got.set(n, during);
    }
    if (then === 'goes on after another has cleared') { const more = deskStore(folder, SMALL); await more.keep(printOf(8), answerOf(8)); await more.close(); }
    if (then === 'dies') await one.end(); else { one.go(); await one.over; }
    for (const [n, store] of got) expect([holdAt, n, isWhole(n, await store.read(printOf(n)))]).toEqual([holdAt, n, true]);
    const after = deskStore(folder, SMALL);
    for (let n = 0; n < 8; n += 1) { const answer = await after.read(printOf(n)); if (answer) expect(isWhole(n, answer)).toBe(true); }
    await after.close();
    // The next clearing takes away what a dead one left, and still nothing in use.
    const next = deskStore(folder, SMALL);
    await next.keep(printOf(9), answerOf(9));
    await next.close();
    expect(there(folder, 10)).toEqual(expect.arrayContaining([...got.keys()]));
    await before.close(); await during.close();
    expect([holdAt, passing(folder)]).toEqual([holdAt, []]);
    return true;
  });
  expect(steps).toBeGreaterThan(12);
});

it.each([['as it is kept now', 0], ['as it was kept before', 1]] as const)('has an answer safe from the moment it was read, %s, at whatever step of the reading another clears', async (_, n) => {
  const steps = await atEachStep(async (holdAt) => {
    const folder = await filled(2), one = startOther({ folder, job: 'use', n, holdAt });
    if (await one.next() !== 'held') { await one.end(); return false; }
    const more = deskStore(folder, { most: 1, least: 0, each: 0 });
    await more.keep(printOf(2), answerOf(2));
    await more.close();
    one.go();
    expect([holdAt, there(folder, 2)]).toEqual([holdAt, await one.next() === 'read' ? [n] : []]);
    await one.over;
    return true;
  });
  expect(steps).toBeGreaterThan(1);
});

it.each([['for the first time', false], ['again', true]] as const)('never shows half of an answer that is being saved %s, and a save that dies costs no other', async (_, isThere) => {
  const steps = await atEachStep(async (holdAt) => {
    const folder = newFolder(), here = deskStore(folder, SMALL);
    if (isThere) await here.keep(printOf(1), answerOf(1));
    const one = startOther({ folder, job: 'keep', n: 1, size: STORE_SIZE, holdAt }), isHeld = await one.next() === 'held';
    if (!isHeld) { await one.over; await here.close(); return false; }
    const during = await here.read(printOf(1));
    expect(isWhole(1, during) || (!isThere && during === null)).toBe(true);
    await one.end();
    if (isThere) expect(isWhole(1, await here.read(printOf(1)))).toBe(true);
    if (!await here.read(printOf(1))) await here.keep(printOf(1), answerOf(1));
    expect(isWhole(1, await here.read(printOf(1)))).toBe(true);
    await here.keep(printOf(2), answerOf(2));
    await here.close();
    expect([there(folder, 3), passing(folder)]).toEqual([[1, 2], []]);
    return true;
  });
  expect(steps).toBeGreaterThan(4);
});

it('stays whole while three processes read, save and clear at once', async () => {
  const folder = newFolder(), size = { most: 5 * ONE, least: 2 * ONE, each: 0 }, all = [0, 4, 7].map((n) => startOther({ folder, job: 'mill', n, size }));
  const said = await Promise.all(all.map(async (one) => { const line = await one.next(); await one.over; return JSON.parse(line ?? 'null') as { readonly wrong: number[]; readonly made: number }; }));
  expect(said.map(({ wrong }) => wrong)).toEqual([[], [], []]);
  // More than the eleven there are: clearing did take some away.
  expect(said.reduce((sum, { made }) => sum + made, 0)).toBeGreaterThan(11);
  const last = deskStore(folder, size);
  await last.keep(printOf(0), answerOf(0));
  await last.close();
  expect([there(folder, 11).length <= 5, passing(folder)]).toEqual([true, []]);
});

it('reads what was kept before this, and drops what is damaged so that it is worked out again', async () => {
  const folder = newFolder(), store = deskStore(folder), name = (n: number): string => join(folder, `${printOf(n)}.answer`);
  for (let n = 0; n < 4; n += 1) layAsBefore(folder, n);
  expect(isWhole(0, await store.read(printOf(0)))).toBe(true);
  truncateSync(join(folder, `${printOf(1)}.1.mask`), 100);
  rmSync(join(folder, `${printOf(2)}.0.mask`));
  writeFileSync(join(folder, `${printOf(3)}.json`), '{"value":');
  for (let n = 4; n < 9; n += 1) await store.keep(printOf(n), answerOf(n));
  const bytes = readFileSync(name(4));
  bytes[bytes.length - 2500]! ^= 255;
  writeFileSync(name(4), bytes);
  truncateSync(name(5), 3000);
  truncateSync(name(6), 0);
  writeFileSync(name(7), '{"value":{},"masks":[1e18],"packed":[1]}\nx');
  for (let n = 1; n < 8; n += 1) expect([n, await store.read(printOf(n))]).toEqual([n, null]);
  expect([there(folder, 9), readdirSync(folder).filter((one) => one.endsWith('.mask')).length]).toEqual([[0, 8], 2]);
  await store.keep(printOf(5), answerOf(5));
  expect(isWhole(5, await store.read(printOf(5)))).toBe(true);
  // A process died while it dropped the damaged one: that does not come back over the good one.
  writeFileSync(join(folder, `${printOf(5)}.answer.${spawnSync(process.execPath, ['--version']).pid}-0a.gone`), 'damaged');
  const next = deskStore(folder);
  await next.keep(printOf(9), answerOf(9));
  await next.close();
  expect([isWhole(5, await store.read(printOf(5))), passing(folder).length]).toEqual([true, 1]);
  await store.close();
});
