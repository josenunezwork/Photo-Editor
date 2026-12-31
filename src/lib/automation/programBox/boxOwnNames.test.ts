/** What a program can send behind the kit under the names that the box reports with; the same in the real box: desktop/scripts/codeBoxAttacks/attacksFront4.mjs. */
import { expect, it } from 'vitest';

import { heldName, lineFile, outName, savedName } from './keptNames';
import { keepFor } from './kit/keep';
import { planResult } from './kit/setPlan';
import type { KitFolder } from './kit/folder';
import { LEARNED_KEPT, RECIPE_KEPT } from './lineRecipeRules';
import { packBoxFrame, ProgramBoxResults } from './programBox';

const text = (words: string): Uint8Array => new TextEncoder().encode(words);
const taken = (result: Record<string, unknown>, bytes: Uint8Array) => () => new ProgramBoxResults(['photo.jpg']).add({ at: 0, length: bytes.byteLength, result }, bytes);
const file = (name: string, words = '{"is":"value","value":1}') => taken({ kind: 'file', name }, text(words));

it('takes all that the kit itself lays there', () => {
  const folder = { names: ['photo.jpg'], open: null, results: [], print: () => undefined } as unknown as KitFolder, { keep } = keepFor(folder);
  keep('jar 2.b_c-d', { a: 1 });
  keep('Größe', { width: 1, height: 1, left: 0, top: 0, data: new Uint8ClampedArray(4) });
  keep('', { width: 1, height: 1, left: 0, top: 0, data: new Uint8ClampedArray(4) }, undefined, 'shop/found1.jpg');
  expect(folder.results).toHaveLength(5);
  for (const { bytes, ...head } of [...folder.results, planResult({ is: 'creative-gates-set-plan', version: 1, stages: [] })]) expect(taken(head, bytes), 'name' in head ? head.name : '').not.toThrow();
  for (const name of [`${RECIPE_KEPT}white-4x5`, `${LEARNED_KEPT}badge`, savedName(`${'x'.repeat(200)}.jpg`)]) expect(file(outName(name, 1000, 'json')), name).not.toThrow();
  const state = packBoxFrame({ on: null }, new Uint8Array(8));
  for (const key of ['0123456789abcdef', '0123456789abcdef+']) expect(taken({ kind: 'file', name: outName(lineFile(key), 3, 'json') }, state)).not.toThrow();
});

it('refuses every other name there, however it is written, and whatever kind it is', () => {
  for (const name of ['~brand', '~project', '~own', '~list', '~recipe ../x', '~learned ', '.x']) expect(file(outName(name, 1, 'json')), name).toThrow('program-box:result');
  for (const name of ['~kept/x.json', '~kept/a/b~1.json', '~KEPT/x~1.json', '~kept/x~1.txt', '~plan/table.json', '~plan/part.json', '~Plan/set.json', '~plan/a/set.json', heldName(new Map([['x', 1]]))]) expect(file(name), name).toThrow('program-box:result');
  expect(taken({ kind: 'move', from: 'photo.jpg', name: '~kept/gone~1.jpg' }, text(''))).toThrow('program-box:result');
  expect(taken({ kind: 'picture', name: '~plan/set.png', width: 1, height: 1 }, new Uint8Array(4))).toThrow('program-box:result');
  // A name that only looks like one is a person's.
  for (const name of ['kept/x.json', 'a/~kept/x.json', '~keptsakes.json']) expect(file(name), name).not.toThrow();
});

it('is not made to read what is far longer than the kit writes, nor a state of a line that is none', () => {
  const long = (name: string, length: number) => () => new ProgramBoxResults([]).add({ at: 0, length, result: { kind: 'file', name } }, new Uint8Array(0));
  // Refused by its length alone, before a byte of it is asked for.
  expect(long('~kept/x~1.json', 300e6)).toThrow(expect.objectContaining({ detail: 'too long to be kept' }));
  expect(long('~plan/set.json', 300e6)).toThrow(expect.objectContaining({ detail: 'too long to be kept' }));
  for (const words of ['', 'x', '\0\0\0\u007f{}', '\0\0\0\u0002[]..', '\0\0\0\u0002{,..']) expect(taken({ kind: 'file', name: '~kept/~line ab~1.json' }, text(words)), words).toThrow('program-box:result');
});
