import { expect, it } from 'vitest';

import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';

import { KEPT_LIST, lineFile, outName } from './keptNames';
import { isStandInAnswer, KeptShelf, withoutKeptNames } from './keptShelf';
import type { KitFolder } from './kit/folder';
import { keepFor } from './kit/keep';
import type { ProgramBoxResult } from './programBox';

const dot = (level: number, many = 4) => ({ width: many, height: 1, left: 0, top: 0, data: new Uint8ClampedArray(many * 4).fill(level) });
/** What a program keeps, as its kit writes it on the way out; from `standIn()` on it has a stand-in in hand. */
function keptBy(program: (keep: ReturnType<typeof keepFor>['keep'], standIn: () => void) => void): ProgramBoxResult[] {
  const results: ProgramBoxResult[] = [];
  let isStandingIn = false;
  program(keepFor({ names: [KEPT_LIST], results, print: () => undefined } as unknown as KitFolder, () => isStandingIn).keep, () => { isStandingIn = true; });
  return results;
}

it('takes in what was kept before a stand-in was handed out, and nothing after it, when the run does not come to its end', () => {
  const results = keptBy((keep, standIn) => { keep('sure', 1); keep('jar', dot(9)); standIn(); keep('sure', 5); keep('later', 2); keep('lid', dot(7)); });
  const spoilt = new KeptShelf(new LinesLeft()), whole = new KeptShelf(new LinesLeft());
  expect(spoilt.takeIn(results, true).names).toEqual(['sure', 'jar']);
  expect([[...spoilt.values], [...spoilt.pictures.keys()]]).toEqual([[['sure', 1]], ['jar']]);
  expect(whole.takeIn(results).names).toEqual(['sure', 'jar', 'later', 'lid']);
  expect(whole.values.get('sure')).toBe(5);
  expect([{ header: {} }, { header: { left: 0, top: 0 } }, { header: { step: 'k' } }, { header: { refused: 'no' } }].map(isStandInAnswer)).toEqual([true, true, false, false]);
});

it('lets nothing that a program kept, and nothing else that is called like it, be a result a person gets', () => {
  const shelf = new KeptShelf(new LinesLeft()), heard: ProgramBoxResult[] = [], files = shelf.files((one) => { heard.push(one); });
  const saved: ProgramBoxResult = { kind: 'picture', name: 'final-result.png', width: 2, height: 1, quality: null, bytes: new Uint8Array(8) };
  const results: ProgramBoxResult[] = [...keptBy((keep) => { keep('result', dot(9)); }), { kind: 'file', name: outName(lineFile('ab'), 3, 'json'), bytes: new Uint8Array(9) }, saved, { kind: 'move', from: 'a.jpg', name: '~kept/a.jpg', bytes: new Uint8Array(0) }];
  expect(results.map(files.onResult)).toEqual([true, true, true, false, true]);
  expect(withoutKeptNames(results)).toEqual([saved]);
  expect([shelf.takeIn(heard).names, shelf.others.size, shelf.lines.names]).toEqual([['result'], 0, ['~kept/~line ab.json']]);
  const next = shelf.files(() => undefined);
  expect(next.read('~kept/result.png')).toMatchObject({ width: 4, height: 1 });
  // A given file whose name ends like a kept one is still that file.
  expect(next.read('final-result.png')).toBeNull();
});

it('lets the oldest go when the pictures weigh too much, and never a result or what was just made', () => {
  const shelf = new KeptShelf(new LinesLeft(), undefined, 100);
  for (const name of ['a', 'result', 'b', 'c', 'a']) shelf.lay(name, dot(1, 10));
  shelf.lay('result', dot(1, 100));
  shelf.layMask('found1', new Uint8Array(1000), { width: 100, height: 10 }, 'a.jpg');
  expect(shelf.takeIn(keptBy((keep) => { keep('d', dot(2, 10)); }))).toEqual({ names: ['d'], gone: ['b'] });
  expect([...shelf.pictures.keys()]).toEqual(['c', 'a', 'result', 'found1', 'd']);
});
