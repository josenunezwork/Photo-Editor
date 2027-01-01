import { expect, it } from 'vitest';

import type { Finding } from './resultEye';
import { isWorse, type FoundAgainst } from './worseResult';

const code = (id: string, share?: number, picture = 0): Finding => ({ id, by: 'code', why: 'x', weight: 2, picture, at: null, stage: null, ...(share === undefined ? {} : { share }) }), heavy: Finding = { id: 'light', by: 'eye', why: 'pale', weight: 2, picture: 0, at: null, stage: null };
const small: Finding = { ...heavy, id: 'first', weight: 1 }, unasked: Finding = { ...heavy, id: 'same', isUnasked: true }, five = Array.from({ length: 5 }, () => heavy);
const of = (findings: readonly Finding[], more: Partial<FoundAgainst> = {}): FoundAgainst => ({ findings, files: 1, isSeen: true, ...more });
const EMPTY = code('not_empty'), SAME = code('changed'), HOLE = code('thing', 0.02), PIECE = code('thing', 0.2), GONE = code('thing', 0.5), SOFT = code('thing', 1), SIZE = code('thing');

/** The first of each pair is what a person would rather have. */
const PAIRS: readonly (readonly [string, FoundAgainst, FoundAgainst])[] = [
  ['a small hole and a doubt, before an empty picture', of([HOLE, heavy]), of([EMPTY])],
  ['a thing that is soft all over, before an empty picture', of([SOFT]), of([EMPTY])],
  ['half of the thing gone and five doubts, before an empty picture', of([GONE, ...five]), of([EMPTY])],
  ['five doubts, before the photo as it was', of(five), of([SAME])],
  ['a small hole, before five doubts', of([HOLE]), of(five)],
  ['one doubt, before five', of([heavy]), of(five)],
  ['two doubts, before half of the thing gone', of([heavy, heavy]), of([GONE])],
  ['a piece gone, before half of the thing gone', of([PIECE, heavy]), of([GONE])],
  ['one small hole, before three', of([HOLE]), of([HOLE, HOLE, HOLE])],
  ['a light doubt, before a heavy one', of([small, unasked]), of([heavy])],
  ['a light doubt, before one that nobody saw', of([small]), of([], { isSeen: false })],
  ['one that nobody saw, before five doubts', of([], { isSeen: false }), of(five)],
  ['another size than the photo, before a piece gone', of([SIZE]), of([PIECE])],
  ['another size than the photo, before five doubts', of([SIZE]), of(five)],
  ['one empty picture of four, before two', of([EMPTY], { files: 4 }), of([EMPTY, code('not_empty', undefined, 1)], { files: 4 })],
];
it.each(PAIRS)('takes %s, whichever was made first', (_, better, worse) => {
  expect([isWorse(worse, better), isWorse(better, worse)]).toEqual([true, false]);
});

it('has the later one stand where both are equally bad', () => {
  const equal: readonly (readonly [FoundAgainst, FoundAgainst])[] = [[of([]), of([small])], [of([small]), of([unasked, small])], [of([heavy]), of([HOLE])], [of([heavy]), of([], { isSeen: false })], [of([GONE]), of([code('thing', 0.52)])]];
  for (const [one, other] of equal) expect([isWorse(one, other), isWorse(other, one)]).toEqual([false, false]);
});
