import { describe, expect, it } from 'vitest';

import { gridOf } from './ownPlaces';
import { change, cut, fill, type Picture } from './pictures';

const COLUMNS = 5, ROWS = 3, WIDE = 640, HIGH = 420;
/** A wall of doors seen from the side: columns get narrower and lower to the right. */
const onWall = (u: number, v: number): readonly [number, number] => { const w = 1 + 0.09 * u; return [(60 + 130 * u) / w, (70 + 14 * u + 100 * v) / w]; };
const fromWall = (x: number, y: number): readonly [number, number] => { const u = (60 - x) / (0.09 * x - 130); return [u, (y * (1 + 0.09 * u) - 70 - 14 * u) / 100]; };
const WINDOW = [0.3, 0.25, 0.8, 0.75] as const, OPEN = 7;
/** Each window has a dark rim and shows something else, and one door stands open. */
function wall(): Picture {
  return change(fill(WIDE, HIGH, '#b9c2cc'), (_r, _g, _b, a, px, py) => {
    const [u, v] = fromWall(px + 0.5, py + 0.5), column = Math.floor(u), row = Math.floor(v), x = u - column, y = v - row;
    if (u < 0 || v < 0 || u >= COLUMNS || v >= ROWS) return [185, 194, 204, a];
    const door = row * COLUMNS + column + 1, isInside = x > WINDOW[0] && x < WINDOW[2] && y > WINDOW[1] && y < WINDOW[3];
    if (door === OPEN) return y > 0.6 ? [190, 150, 60, a] : [20, 20, 20, a];
    if (x < 0.03 || y < 0.03) return [25, 25, 25, a];
    if (isInside && (x - WINDOW[0] < 0.03 || WINDOW[2] - x < 0.03 || y - WINDOW[1] < 0.03 || WINDOW[3] - y < 0.03)) return [20, 20, 20, a];
    if (isInside) return (x * (3 + door % 4) + y * (2 + door % 3)) % 1 > 0.5 ? [60 + door * 12, 200 - door * 11, 40 + door * 9, a] : [30, 30, 30, a];
    return [92, 96, 101, a];
  });
}
const photo = wall(), rough = ([x, y]: readonly [number, number], dx: number, dy: number): readonly [number, number] => [x + dx, y + dy];
const corners = [rough(onWall(0, 0), -7, 5), rough(onWall(COLUMNS, 0), 6, 6), rough(onWall(COLUMNS, ROWS), -5, 6), rough(onWall(0, ROWS), 5, -7)];
const farthest = (place: readonly (readonly [number, number])[], [l, t, r, b]: readonly [number, number, number, number], number: number): number => {
  const column = (number - 1) % COLUMNS, row = Math.floor((number - 1) / COLUMNS), truth = [[l, t], [r, t], [r, b], [l, b]].map(([u, v]) => onWall(column + u!, row + v!));
  return Math.max(...place.map(([x, y], n) => Math.hypot(x - truth[n]![0], y - truth[n]![1])));
};

describe('gridOf', () => {
  const grid = gridOf(photo, corners, { columns: COLUMNS, rows: ROWS });

  it('finds every door from roughly read corners, though one stands open', () => {
    expect(grid.cells.map(({ column, number, row }) => [number, column, row])).toEqual(Array.from({ length: 15 }, (_, n) => [n + 1, n % COLUMNS + 1, Math.floor(n / COLUMNS) + 1]));
    // A seam has two sides.
    expect(Math.max(...grid.cells.map(({ number, place }) => farthest(place, [0, 0, 1, 1], number)))).toBeLessThan(6);
  });

  it('finds the window of every door by that of one, and cuts the doors without it', () => {
    const [left, top] = onWall(2.3, 0.25), [right, bottom] = onWall(2.8, 0.75), spots = grid.same([left - 5, top + 5, right + 4, bottom - 9]);
    expect(Math.max(...spots.map(({ number, place }) => farthest(place, WINDOW, number)))).toBeLessThan(5);
    const row = grid.cut(grid.cells.filter((cell) => cell.row === 2), { without: spots }), alphaAt = (u: number, v: number): number => { const [x, y] = onWall(u, v); return row.data[((Math.floor(y) - row.top) * row.width + Math.floor(x) - row.left) * 4 + 3]!; };
    expect([alphaAt(0.15, 1.5), alphaAt(0.55, 1.5), alphaAt(3.9, 1.5), alphaAt(3.55, 1.5)]).toEqual([255, 0, 255, 0]);
  });

  it('takes corners that lie well outside, and things that the photo cuts off', () => {
    const far = gridOf(photo, corners.map(([x, y], n) => [x + (n === 0 || n === 3 ? -20 : 9), y] as const), { columns: COLUMNS, rows: ROWS });
    expect(Math.max(...far.cells.map(({ number, place }) => farthest(place, [0, 0, 1, 1], number)))).toBeLessThan(8);
    const off = 90, rest = cut(photo, { left: off, top: 0, right: WIDE, bottom: HIGH }), ends = corners.map(([x, y], n) => [n === 0 || n === 3 ? 0 : x - off, y] as const);
    for (const columns of [COLUMNS, COLUMNS - 1]) {
      const cells = gridOf(rest, ends, { columns, rows: ROWS }).cells.filter(({ column }) => column > 1).map(({ column, place, row }) => farthest(place.map(([x, y]) => [x + off, y] as const), [0, 0, 1, 1], (row - 1) * COLUMNS + column + COLUMNS - columns));
      expect(Math.max(...cells)).toBeLessThan(8);
    }
  });

  it('names the right count, and says when nothing repeats', () => {
    expect(() => gridOf(photo, corners, { columns: COLUMNS - 1, rows: ROWS })).toThrow('5 across and 3 down, not 4 and 3');
    expect(() => gridOf(photo, corners, { columns: COLUMNS, rows: ROWS + 1 })).toThrow('5 across and 3 down, not 5 and 4');
    expect(() => gridOf(photo, corners, { columns: 9, rows: 7 })).toThrow('5 across and 3 down, not 9 and 7');
    let last = 7; const noise = change(fill(300, 300, '#808080'), (_r, _g, _b, a) => { last = last * 48271 % 2147483647; return [last % 256, last % 256, last % 256, a]; });
    expect(() => gridOf(noise, [10, 10, 290, 290], { columns: 4, rows: 4 })).toThrow('nothing repeats');
    expect(() => gridOf(photo, corners, {})).toThrow('count how many');
  });
});
