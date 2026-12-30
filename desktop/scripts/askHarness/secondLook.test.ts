import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

const fake = vi.hoisted(() => ({ says: [] as string[] }));
const pixels = { width: 8, height: 8, left: 0, top: 0, data: new Uint8ClampedArray(256).fill(200) };
vi.mock('./chainPorts', () => ({ askClaude: () => () => Promise.resolve({ text: fake.says.shift() ?? 'not json' }) }));
vi.mock('./wishFolder', () => ({ filesIn: () => ['a.jpg'], readGiven: () => null }));
vi.mock('./finished', () => ({ finishedOf: function* (_given: string, results: readonly { readonly name: string }[]) { for (const { name } of results) yield { name, from: 'a.jpg', change: '', now: pixels, before: pixels, given: null, known: '' }; } }));
import { Purse } from './purse';
import { secondLook } from './secondLook';

const answer = (ok: boolean, see: string): string => JSON.stringify({ asked: [{ what: 'the logo is gone', see, ok }], stands: [], whole: [], first: { see: 'Nothing looks wrong.', ok: true } });
const bad = answer(false, 'A rest of the logo is left.'), good = answer(true, 'It is gone.');
const holds = (does: boolean): string => JSON.stringify({ remarks: [{ see: 'A rest of the logo is left.', holds: does }] });
const made = (...names: string[]): ProgramBoxOutcome => ({ printed: '', answer: { did: 'done', say: 'Done.', value: null }, results: names.map(name => ({ kind: 'picture', name, width: 8, height: 8, quality: null, bytes: new Uint8Array(256).fill(name.charCodeAt(0)) })) });
const look = (first: ProgramBoxOutcome, second: ProgramBoxOutcome, { kept = [], left = [] }: { kept?: string[]; left?: string[] } = {}) => secondLook({ wish: 'Take the logo off', given: '', first: { program: 'one()', outcome: first }, opened: new Set(), asker: '', env: {}, purse: new Purse(join(tmpdir(), 'look-test.jsonl'), { claude: 0, pictures: 0 }), cameOut: () => Promise.resolve(left.join('\n')), about: () => Promise.resolve(''), kept, desk: mkdtempSync(join(tmpdir(), 'look-')), anew: () => Promise.resolve({ program: 'two()', outcome: second }) });
beforeEach(() => { fake.says = []; });

it('takes the second result only when it was looked at and nothing is missing', async () => {
  const first = made('a-new.jpg'), empty = made(), unread = made('b.jpg'), better = made('c.jpg');
  fake.says = [bad];
  expect(await look(first, empty)).toMatchObject({ look: 'doubt', outcome: first });
  fake.says = [bad];
  expect(await look(first, unread)).toMatchObject({ look: 'doubt', outcome: first });
  fake.says = [bad, holds(true), good];
  expect(await look(first, better)).toMatchObject({ look: 'mended', outcome: better });
});

it('is fine when a doubt does not hold, and sends back what our own code found until it is gone or told', async () => {
  const first = made('a-new.jpg'), better = made('c.jpg'), sign = 'In a.psd two things lie on each other.';
  fake.says = [bad, holds(false)];
  expect(await look(first, better)).toMatchObject({ look: 'fine', outcome: first });
  fake.says = [good, good];
  expect(await look(first, better, { kept: [sign] })).toMatchObject({ look: 'mended', outcome: better });
  fake.says = [good, good];
  const same = await look(first, better, { kept: [sign], left: ['Careful: in a.psd two things lie on each other.'] });
  expect(same).toMatchObject({ look: 'doubt', outcome: first });
  expect(same.rests.words).toContain(sign);
});
