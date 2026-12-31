import { describe, expect, it, vi } from 'vitest';

import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { listsAsPhotos } from '@/lib/automation/programBox/leftOver';

import { lookAgain } from './again';
import { CHECK_PAGE, isByFacts, isForCode, SURE_PAGE } from './checked';

const files = ['1.psd', 'prices.csv'];
/** A Photoshop file with these words in it. */
const made = (words: string, did: 'done' | 'ask' = 'done') => ({ program: words, outcome: { printed: '', answer: { did, say: words, value: null }, results: [{ kind: 'photoshop', name: '1-new.psd', notes: [], bytes: new TextEncoder().encode(words) } as ProgramBoxResult] } satisfies ProgramBoxOutcome });
type Made = ReturnType<typeof made>;
/** `wrong`: the words that the check calls a fault. */
const again = (first: Made, next: Partial<Record<'small' | 'large', Made | null>>, wrong: readonly string[], confirms = true) => {
  const asked: string[] = [], anew = vi.fn((_from: Made, _doubt: string, _close: unknown, who: 'small' | 'large') => { asked.push(who); return Promise.resolve(next[who] ?? null); });
  const ask = ({ page, words }: { readonly page: string; readonly words: string }): Promise<string | null> => Promise.resolve(page === CHECK_PAGE ? JSON.stringify({ faults: wrong.some((one) => words.includes(`now: ${one}.`)) ? [{ name: '1.psd', why: 'The price is not the one in the list.' }] : [] }) : null);
  const decide = ({ page }: { readonly page: string }): Promise<string | null> => Promise.resolve(page === SURE_PAGE ? JSON.stringify({ faults: [{ shows: 'Line 2.', real: confirms }] }) : null);
  return { asked, anew, end: lookAgain<Made>({ wish: 'New prices, please.', files, lists: 'prices.csv:\n1;5', first, kept: [], finished: () => Promise.resolve([]), photo: () => Promise.resolve(null), ask, decide, anew, about: () => Promise.resolve(''), cameOut: ({ answer }) => (answer!.say === 'broken' ? Promise.reject(new Error('The box is closed.')) : Promise.resolve(`now: ${answer!.say}.`)) }) };
};

describe('what code made, checked a second way', () => {
  it('costs no program when nothing is wrong, or the large model finds the fault to be none', async () => {
    for (const run of [again(made('five'), {}, []), again(made('four'), {}, ['four'], false)]) { expect((await run.end).checked).toEqual([]); expect(run.asked).toEqual([]); }
  });
  it('is mended by the first model, and by the next one only when that did not settle it', async () => {
    const mended = again(made('four'), { small: made('five') }, ['four']), stepped = again(made('four'), { small: made('three'), large: made('five') }, ['four', 'three']);
    expect((await mended.end).one.program).toBe('five');
    expect(mended.asked).toEqual(['small']);
    expect((await stepped.end).one.program).toBe('five');
    expect(stepped.asked).toEqual(['small', 'large']);
  });
  it('is settled when the next model comes to the same, and else the fault is told', async () => {
    expect((await again(made('four'), { small: made('four'), large: made('four') }, ['four']).end).checked).toEqual([]);
    const { checked, one } = await again(made('four'), { small: null, large: made('which?', 'ask') }, ['four']).end;
    expect(one.program).toBe('four');
    expect(checked).toEqual([{ name: '1.psd', why: 'The price is not the one in the list.' }]);
  });
  it('keeps telling the fault when the look at the mend breaks off', async () => {
    const run = again(made('four'), { small: made('broken') }, ['four']);
    const { checked, one } = await run.end;
    expect([one.program, checked.length, run.asked]).toEqual(['four', 1, ['small', 'large']]);
  });
  it('is asked about lists and exceptions, not about one short order', () => {
    const { outcome } = made('five');
    expect(isForCode('Make the price red.', ['1.psd'], outcome)).toBe(false);
    expect(isForCode('Make all words black except the price.', ['1.psd'], outcome)).toBe(true);
    expect(isForCode('New prices.', files, outcome)).toBe(true);
    expect(isForCode('New prices.', files, made('?', 'ask').outcome)).toBe(false);
  });
  it('leaves to eyes only what a program did not decide by dates, sizes or a list', () => {
    expect(isByFacts('for (const name of files) { const { taken } = await fileFacts(name); }', ['shoe.jpg'])).toBe(true);
    expect(isByFacts("const { taken } = await fileFacts(name); rename('shoe.jpg', 'red/shoe.jpg');", ['shoe.jpg'])).toBe(false);
  });
});

it('sees a list that was taken for a photo', () => {
  const move = (from: string): ProgramBoxResult => ({ kind: 'move', from, name: `out/${from}`, bytes: new Uint8Array() }), given = ['a.jpg', 'b.jpg', 'names.csv'], answer = { did: 'done', say: '', value: null } as const;
  expect(listsAsPhotos(given, answer, [move('a.jpg'), move('names.csv')])).toHaveLength(1);
  expect(listsAsPhotos(given, { ...answer, value: ['b.jpg', 'names.csv'] }, [])).toHaveLength(1);
  expect(listsAsPhotos(given, { ...answer, value: ['b.jpg'] }, [move('a.jpg')])).toEqual([]);
  expect(listsAsPhotos(given, { ...answer, value: 'b.jpg, names.csv' }, [])).toHaveLength(1);
  expect(listsAsPhotos(given, { ...answer, say: 'These kept their names: b.jpg, names.csv.' }, [])).toHaveLength(1);
  expect(listsAsPhotos(given, { ...answer, say: 'I named a.jpg by names.csv, and b.jpg is not in it.', value: 'b.jpg' }, [])).toEqual([]);
  expect(listsAsPhotos(given, answer, [move('names.csv')])).toEqual([]);
});
