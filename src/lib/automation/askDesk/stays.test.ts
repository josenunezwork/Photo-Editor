import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { Desk } from './desk';
import { after, apart, at, deskWith, going, photo } from './linesHere.harness';
import { deskFor, isAsLeft, stayOf, stoodWords, type Stay } from './stays';

const resultOf = (desk: Desk): Pixels => desk.pictures.get('result')!.pixels;
/** What one wish leaves, over the photo it began with. */
function leftBy(desk: Desk, before: Pixels = photo(), words = 'Make the blue one green'): Stay { const stands = resultOf(desk); return stayOf({ before, stands, left: desk.left(stands), done: [{ words, program: desk.programs.at(-1)! }] }); }
/** The desk of the next wish, over the photo as the first one left it. */
const next = async (stay: Stay, now: Pixels = stay.stands): Promise<Desk> => deskWith(now, deskFor(stay, now, 'a.jpg'));
const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 25 && g! > b! + 10, RED = [170, 50, 40];

it('the next wish goes on from the line, over the photo as it is now, and is the same as both in one', async () => {
  const two = await going(await next(leftBy(await after("return found[1].color('#2f8b46');"))), "return kept('result').light(-0.5);");
  expect(apart(two, await after("return found[1].color('#2f8b46').light(-0.5);"))).toEqual({ many: 0, most: 0 });
});
it('the numbers are the ones of before, on the photo of now, and the photo without that wish is still there', async () => {
  const desk = await going(await next(leftBy(await after("return found[1].color('#2f8b46');"))), "return found[2].color('#2f8b46');", "keep('other', kept('before').find(2).color('#2f8b46'));");
  expect([isGreen(at(desk, 100, 120)), isGreen(at(desk, 220, 120))]).toEqual([true, true]);
  expect([at(desk, 100, 120, 'other'), isGreen(at(desk, 220, 120, 'other'))]).toEqual([[40, 70, 170], true]);
});
it('the same step once more is one step more, and not the state it had made of the photo before', async () => {
  const once = await after('return photo.find(1).scale(1.1);'), stay = leftBy(once), twice = await going(await next(stay), 'return photo.find(1).scale(1.1);');
  expect(at(once, 143, 120)).toEqual([40, 70, 170]);
  expect(apart(twice, once).many).toBeGreaterThan(0);
});
it('once a thing has gone or moved the old numbers are not handed on: all is found anew', async () => {
  for (const program of ['return photo.find(1).move(30, 20);', 'return found[1].away();']) {
    const desk = await after(program), stay = leftBy(desk);
    expect([stay.left.found?.things.length, deskFor(stay, stay.stands, 'a.jpg').found, [...deskFor(stay, stay.stands, 'a.jpg').pictures.keys()]]).toEqual([2, null, ['before', 'result']]);
  }
});
it('masks stay while the photo has their edges, and what was only tried does not', async () => {
  const stay = leftBy(await after("keep('try', found[2].light(0.5)); keep('red', await found[2].mask); keep('blue', await found[1].mask);", "return found[1].color('#2f8b46');"));
  expect([...deskFor(stay, stay.stands, 'a.jpg').pictures.keys()].sort()).toEqual(['before', 'blue', 'found1', 'found2', 'red', 'result']);
  expect(stay.left.pictures.has('try')).toBe(false);
});
it('what is done at the desk later changes nothing of what was left', async () => {
  const desk = await after("return found[1].color('#2f8b46');"), stay = leftBy(desk), was = stay.stands.data.slice();
  await going(desk, 'return found[2].light(-0.9);');
  await going(await next(stay), "return kept('result').light(-0.9);");
  expect(at(await next(stay), 220, 120)).toEqual(RED);
  expect(stay.stands.data.every((one, n) => one === was[n])).toBe(true);
});
it('holds only for the picture that went out: another size or one changed place is another photo', () => {
  const stands = photo(), changed = photo(), clear = photo();
  changed.data[4 * 1000] = changed.data[4 * 1000]! - 12;
  expect([isAsLeft({ stands }, photo()), isAsLeft({ stands }, changed), isAsLeft({ stands }, { ...photo(), width: 240, height: 320 })]).toEqual([true, false, false]);
  // Under a clear place a photo has no color, and reading it may round once.
  for (const one of [stands, clear]) one.data[4 * 1000 + 3] = 0;
  clear.data[4 * 1000] = 7; clear.data[0] = clear.data[0]! + 1;
  expect(isAsLeft({ stands }, clear)).toBe(true);
});
it('says in one short block what was asked, how it was made and what stands, and of many wishes only their words', async () => {
  const stay = leftBy(await after("return found[1].color('#2f8b46');")), words = stoodWords(stay);
  expect(words).toContain("“Make the blue one green” That is done, and the photo you see has it. It was made with: `return found[1].color('#2f8b46');`");
  expect(words).toContain("write ONLY the new step, `return kept('result').light(-0.2);`");
  expect(words.length).toBeLessThan(900);
  const more = stoodWords({ ...stay, done: [{ words: 'First', program: 'secret()' }, ...stay.done] });
  expect([more.includes('one after the other: “First”, and then: “Make'), more.includes('secret')]).toEqual([true, false]);
  // A picture that no line made has nothing that goes on by itself.
  const own = leftBy(await after('const own = await photo; for (let p = 0; p < 400; p += 4) own.data[p] = 0; return own;'));
  expect(stoodWords(own, deskFor(own, own.stands, 'a.jpg'))).toContain("`kept('result')` is the photo as it stands");
});
