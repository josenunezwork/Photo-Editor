import { describe, expect, it, vi } from 'vitest';

import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { listsAsPhotos } from '@/lib/automation/programBox/leftOver';

import { lookOver } from '@/lib/automation/askRoad/overLook';

import { lookAgain } from './again';
import { CHECK_PAGE, isByFacts, isForCode, SURE_PAGE } from './checked';
import { WALK_PAGE, type Finished } from './look';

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

it('asks the large model about the picture as a whole and the small one about all that is close, whether a photo tool made it or not', async () => {
  const size = { width: 80, height: 60 }, before = { ...size, data: new Uint8ClampedArray(80 * 60 * 4).fill(200) }, now = { ...size, data: before.data.map((one, n) => { const x = Math.floor(n / 4) % 80, y = Math.floor(n / 320); return n % 4 !== 3 && x >= 20 && x < 50 && y >= 15 && y < 45 ? 110 : one; }) }, one = { name: 'new.png', before, now } as Finished, fine = { see: 'x', ok: true };
  const seats = async (look: (small: (question: { readonly page: string; readonly words: string }) => Promise<string>, large: (question: { readonly page: string; readonly words: string }) => Promise<string>) => Promise<unknown>): Promise<readonly (readonly [string, boolean])[]> => {
    const asked: [string, boolean][] = [], by = (who: string) => ({ page, words }: { readonly page: string; readonly words: string }) => { asked.push([who, page === WALK_PAGE]); return Promise.resolve(JSON.stringify(page === WALK_PAGE ? { asked: [fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: Number(/(\d+) close-up/u.exec(words)?.[1] ?? 0) }, () => fine) })); };
    await look(by('small'), by('large'));
    return asked;
  };
  const tooled = await seats((small, large) => lookOver({ wish: 'Take the hand away', one, known: '', pictures: 1, given: [before], canMend: false }, small, large)), first = { program: '', outcome: { printed: '', answer: { did: 'done', say: '', value: null }, results: [{ kind: 'picture', name: 'new.png', ...size, bytes: new Uint8Array(now.data) } as unknown as ProgramBoxResult] } satisfies ProgramBoxOutcome };
  const plain = await seats((ask, decide) => lookAgain({ wish: 'Take the hand away', files: ['a.jpg'], lists: '', first, kept: [], finished: () => Promise.resolve([one]), photo: () => Promise.resolve(before), ask, decide, anew: () => Promise.resolve(null), about: () => Promise.resolve(''), cameOut: () => Promise.resolve('') }));
  for (const all of [tooled, plain]) { expect(all.filter(([, isWhole]) => isWhole)).toEqual([['large', true]]); expect(all.length).toBeGreaterThan(1); expect(all.filter(([, isWhole]) => !isWhole).every(([who]) => who === 'small')).toBe(true); }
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
