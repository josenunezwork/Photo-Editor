import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { outName } from '@/lib/automation/programBox/keptNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import { keptFolder, shelfIn } from './askShelf';

const made: string[] = [];
afterEach(() => { for (const here of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const small = { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 9, 8, 7, 0]) };
const hidden = (folder: string): string => join(folder, '.ask/kept');

it('what one line keeps lies in the output folder, and the next line of the same photo finds it', async () => {
  const one: StandIn = standIn({ joined: { linesKeep: true } }), { hands, here } = one, seen: (readonly string[])[] = [];
  made.push(one.here);
  const bytes = new Uint8Array(small.data), word = (said: object): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(said));
  /** A box whose program keeps a picture and a value, and hands back a lighter photo beside them. */
  const keeping: StandIn['hands'] = { ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: async (_program, job, tools, kept, front) => {
    seen.push(kept?.names ?? []);
    const outcome = await box.run('photo.light(0.3)', job, tools, undefined, front), own: ProgramBoxResult[] = [{ kind: 'file', name: outName('../cut', 1, 'json'), bytes: word({ is: 'picture', facts: { left: 3, top: 4 } }) }, { kind: 'picture', name: outName('../cut', 1, 'png'), ...small, bytes, quality: null }, { kind: 'file', name: outName('n', 2, 'json'), bytes: word({ is: 'value', value: 7 }) }];
    for (const each of own) kept?.onResult?.(each);
    return { ...outcome, results: [...outcome.results, ...own] };
  } }; } };
  const line = { is: 'line', line: "keep('cut', 1)", given: 'photos/mug.jpg', out: 'out/mug', sets: [], json: false } as const;
  expect(await askLine(line, keeping)).toEqual({ good: 1, check: 0, left: 0 });
  // What is kept is no result, and its name is no path.
  expect(readdirSync(join(here, 'out/mug')).sort()).toEqual(['.ask', 'mug-new.jpg', 'run.json']);
  const [folder] = readdirSync(hidden(join(here, 'out/mug')));
  expect(readdirSync(join(hidden(join(here, 'out/mug')), folder!)).sort()).toEqual(['1.png', 'shelf.json']);
  await askLine({ ...line, line: "kept('cut')" }, keeping);
  expect(seen.map((names) => names.some((name) => name.endsWith('/../cut.png')))).toEqual([false, true]);
  // Another photo under the same name has a shelf of its own; and no shelf goes along with a line that keeps nothing, or before lines can keep.
  writeFileSync(join(here, 'photos/mug.jpg'), readFileSync(join(here, 'photos/jar.jpg')));
  await askLine({ ...line, line: "kept('cut')" }, keeping);
  await askLine({ ...line, line: 'photo.light(0.2)' }, keeping);
  await askLine({ ...line, line: "keep('cut', 2)" }, { ...keeping, joined: { ...keeping.joined, linesKeep: false } });
  expect(seen.slice(2).map((names) => [names.includes('~kept/~list.json'), names.some((name) => name.endsWith('/../cut.png'))])).toEqual([[true, false], [false, false], [false, false]]);
});

it('a shelf comes back from its folder as it was, clear places too, and a folder that holds another list is refused untouched', () => {
  const out = mkdtempSync(join(tmpdir(), 'ask-shelf-')), prints = new Map([['mug.jpg', 'a']]);
  made.push(out);
  shelfIn(out, prints).lay('cut', small);
  expect([...shelfIn(out, prints).pictures.get('cut')!.pixels.data]).toEqual([...small.data]);
  const [folder] = readdirSync(hidden(out)), list = join(hidden(out), folder!, 'shelf.json');
  writeFileSync(list, '{"is":"another"}');
  expect(() => shelfIn(out, prints)).toThrow(/no shelf that can be read/u);
  expect(readFileSync(list, 'utf8')).toBe('{"is":"another"}');
  // No name leads out of the folder.
  mkdirSync(join(out, 'in')); writeFileSync(join(out, 'mine.png'), 'mine');
  const inside = keptFolder(join(out, 'in'));
  expect(() => { inside.write('../mine.png', new Uint8Array(1)); }).toThrow(/bare name/u);
  expect(() => { inside.remove('../mine.png'); }).toThrow(/bare name/u);
  expect([inside.read('../mine.png'), readFileSync(join(out, 'mine.png'), 'utf8')]).toEqual([null, 'mine']);
});
