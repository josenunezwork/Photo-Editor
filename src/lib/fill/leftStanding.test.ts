import { describe, expect, it } from 'vitest';
import { FOUND_CELLS, hideStanding, leftStanding } from './leftStanding';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from './textureFill';

const cellsWhere = (is: (x: number, y: number) => boolean): Uint8Array => Uint8Array.from({ length: FOUND_CELLS ** 2 }, (_, q) => Number(is(q % FOUND_CELLS, Math.floor(q / FOUND_CELLS))));
const cup = (x: number, y: number): boolean => x >= 44 && x < 80 && y >= 40 && y < 90;
const handle = (x: number, y: number): boolean => x >= 80 && x < 92 && y >= 55 && y < 60;
const mark = cellsWhere((x, y) => x >= 40 && x < 80 && y >= 36 && y < 94);

describe('what a mark left out of the thing in it', () => {
  it('names the handle beside the mark, and hides it from the fill without touching the mark', () => {
    const answer = cellsWhere((x, y) => cup(x, y) || handle(x, y)), rest = leftStanding(mark, [answer, answer])!;
    expect(rest[57 * FOUND_CELLS + 86]).toBe(1);
    expect(rest.some((v, q) => v === 1 && mark[q] === 1)).toBe(false);
    const state = mark.slice(), size = { width: FOUND_CELLS, height: FOUND_CELLS };
    hideStanding(size, state, { x: 0, y: 0, w: FOUND_CELLS, h: FOUND_CELLS }, rest);
    expect([state[57 * FOUND_CELLS + 86], state[57 * FOUND_CELLS + 60], state[10 * FOUND_CELLS + 10]]).toEqual([FILL_IGNORED, FILL_HOLE, FILL_KNOWN]);
  });

  it('names nothing for a whole mark, a stain on a larger thing, or answers that do not agree', () => {
    const whole = cellsWhere(cup), table = cellsWhere((x, y) => x >= 34 && x < 86 && y >= 30 && y < 100), withHandle = cellsWhere((x, y) => cup(x, y) || handle(x, y));
    for (const answers of [[whole, whole], [table, table], [withHandle], [withHandle, cellsWhere((x, y) => cup(x, y) && y < 70)], []]) expect(leftStanding(mark, answers)).toBeNull();
  });
});
