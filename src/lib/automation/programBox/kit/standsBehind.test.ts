import { describe, expect, it } from 'vitest';
import type { Box, Picture } from './pictures';
import { awayChecked } from './lineChecks';
import { Mask } from './maskOf';
import { afterAway, afterColor, afterPrint, betterCover, oneTone, type LineFault } from './standsBehind';

const W = 320, H = 240, BLUE = [70, 110, 190], CORAL = [226, 116, 96], GRAY = [205, 200, 192], NEW = '#e27460';
type Rule = (x: number, y: number) => boolean;
const drawn = (at: (x: number, y: number) => readonly number[]): Picture => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p += 1) data.set([...at(p % W, Math.floor(p / W)), 255], p * 4);
  return { width: W, height: H, left: 0, top: 0, data };
};
const coverOf = (is: Rule): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0));
/** Light from the left, a soft fold down the middle, and a little grain: none of them is a fault. */
const lit = (x: number, y: number): number => 1.08 - 0.25 * x / W - 0.12 * Math.exp(-(((x - 170) / 9) ** 2)) + 0.012 * (((x * 7 + y * 13) % 5) - 2);
const isThing: Rule = (x, y) => x >= 60 && x < 260 && y >= 50 && y < 190;
const scene = (thing: (x: number, y: number) => readonly number[]): Picture => drawn((x, y) => (isThing(x, y) ? thing(x, y) : GRAY).map((one) => one * lit(x, y)));
const photo = scene(() => BLUE), dyedWhere = (is: Rule): Picture => scene((x, y) => (is(x, y) ? CORAL : BLUE));
const sure = (faults: readonly LineFault[]): LineFault[] => faults.filter((one) => one.sure >= 0.5);
const kinds = (faults: readonly LineFault[]): string[] => [...new Set(sure(faults).map(({ kind }) => kind))];
const isIn = ({ bottom, left, right, top }: Box, x: number, y: number): boolean => x >= left - 6 && x < right + 6 && y >= top - 6 && y < bottom + 6;

describe('after color', () => {
  it('says nothing where the whole thing has its new color, folds, light and grain or not', () => {
    expect(sure(afterColor(photo, dyedWhere(isThing), { cover: coverOf(isThing), kept: null, color: NEW }))).toEqual([]);
  });

  it('says nothing of a part that has another color and kept it', () => {
    const isStrap: Rule = (x, y) => isThing(x, y) && y >= 110 && y < 128, two = (color: readonly number[]): Picture => scene((x, y) => (isStrap(x, y) ? [120, 74, 40] : color));
    expect(sure(afterColor(two(BLUE), two(CORAL), { cover: coverOf(isThing), kept: null, color: NEW }))).toEqual([]);
  });

  it.each<[string, Rule]>([['in its middle', (x, y) => x >= 120 && x < 160 && y >= 90 && y < 130], ['at its end', (x) => x >= 215]])('finds a piece that was missed %s, and mends the cover from the photo', (_, isMissed) => {
    const is: Rule = (x, y) => isThing(x, y) && !isMissed(x, y), cover = coverOf(is), faults = sure(afterColor(photo, dyedWhere(is), { cover, kept: null, color: NEW }));
    expect(kinds(faults)).toEqual(['old color']);
    const better = betterCover(photo, cover, faults)!, off = coverOf(isThing).reduce((sum, one, p) => sum + Number((one > 127) !== (better[p]! > 127)), 0);
    expect(off).toBeLessThan(200 * 140 * 0.02);
  });

  it.each<[string, readonly number[], Rule]>([['half of a pale thing on a like ground', [212, 207, 198], (x) => x >= 160], ['all of it', BLUE, () => false]])('finds that %s kept its old color, though little of that lies beside the new one', (_, old, isNew) => {
    const [first] = sure(afterColor(scene(() => old), scene((x, y) => (isNew(x, y) ? CORAL : old)), { cover: coverOf(isThing), kept: null, color: NEW }));
    expect([first?.kind, first && isIn(first.box, 100, 120)]).toEqual(['old color', true]);
    expect(first!.sure).toBeGreaterThanOrEqual(0.9);
  });

  it('knows a box of what was to stay that holds some of the thing itself', () => {
    const isKept: Rule = (x, y) => x >= 130 && x < 200 && y >= 90 && y < 140, is: Rule = (x, y) => isThing(x, y) && !isKept(x, y), [first] = sure(afterColor(photo, dyedWhere(is), { cover: coverOf(isThing), kept: coverOf(isKept), color: NEW }));
    expect(first?.kind).toBe('old color');
    expect(first?.say).toContain('What was to stay');
  });

  it('finds ground that was taken in, and takes it out of the cover', () => {
    const isTaken: Rule = (x, y) => x >= 260 && x < 290 && y >= 80 && y < 150, is: Rule = (x, y) => isThing(x, y) || isTaken(x, y), after = drawn((x, y) => (is(x, y) ? CORAL : GRAY).map((one) => one * lit(x, y))), cover = coverOf(is), faults = sure(afterColor(photo, after, { cover, kept: null, color: NEW }));
    expect(kinds(faults)).toEqual(['spilled']);
    expect(isIn(faults[0]!.box, 275, 115)).toBe(true);
    expect(betterCover(photo, cover, faults)![115 * W + 275]).toBeLessThan(128);
  });

  it('says nothing of a shadow beside a black thing, for in the dark nobody can tell the one from the other', () => {
    // The side of the thing in the shadow is as dark as that; where light falls it is a clear black on teal.
    const TEAL = [38, 78, 92], isShadow: Rule = (x, y) => x >= 25 && x < 60 && y >= 70 && y < 180, black = (x: number): number[] => { const by = 5 + 25 * Math.min(1, Math.max(0, (x - 70) / 60)); return [by, by, by * 1.1]; };
    const at = (dye: boolean): Picture => drawn((x, y) => (isThing(x, y) ? (dye ? [237, 230, 216] : black(x)) : isShadow(x, y) ? [4, 5, 6] : TEAL).map((one) => one * lit(x, y)));
    expect(sure(afterColor(at(false), at(true), { cover: coverOf(isThing), kept: null, color: '#EDE6D8' }))).toEqual([]);
  });
  it('names another color than the one asked for', () => {
    expect(kinds(afterColor(photo, dyedWhere(isThing), { cover: coverOf(isThing), kept: null, color: '#1e6b3a' }))).toContain('wrong color');
  });

  it('sees a thing of many shades that took the color in islands only, and one tone of it takes it whole', () => {
    const isTeal: Rule = (x, y) => x % 24 < 9 || y % 24 < 9, stone = scene((x, y) => (isTeal(x, y) ? [60, 160, 170] : BLUE)), is: Rule = (x, y) => isThing(x, y) && !isTeal(x, y);
    const after = scene((x, y) => (isTeal(x, y) ? [60, 160, 170] : CORAL)), cover = coverOf(is), faults = sure(afterColor(stone, after, { cover, kept: null, color: NEW }));
    expect(kinds(faults)).toEqual(['patchy']);
    const better = betterCover(stone, cover, faults)!, p = (100 * W + 100) * 4, plain = oneTone(stone, better).data;
    expect(better.reduce((sum, one) => sum + Number(one > 127), 0)).toBeGreaterThan(200 * 140 * 0.9);
    expect(Math.max(...plain.slice(p, p + 3)) - Math.min(...plain.slice(p, p + 3))).toBeLessThan(2);
  });
});

describe('after away', () => {
  const ground = drawn((x, y) => GRAY.map((one) => one * lit(x, y))), box = { left: 60, top: 50, right: 260, bottom: 190 };
  it('says nothing where the ground goes on', () => { expect(sure(afterAway(photo, ground, { cover: coverOf(isThing), box }))).toEqual([]); });

  it('finds a piece of what went', () => {
    const isLeft: Rule = (x, y) => isThing(x, y) && x >= 240, faults = sure(afterAway(photo, drawn((x, y) => (isLeft(x, y) ? BLUE : GRAY).map((one) => one * lit(x, y))), { cover: coverOf((x, y) => isThing(x, y) && !isLeft(x, y)), box }));
    expect(kinds(faults)).toEqual(['left over']);
    expect(isIn(faults[0]!.box, 250, 120)).toBe(true);
  });

  it('finds that the thing still stands there: all of it, its upper half, or paler than before', () => {
    const upper = drawn((x, y) => (isThing(x, y) && y < 120 ? BLUE : GRAY).map((one) => one * lit(x, y))), paler = { ...photo, data: photo.data.map((one, n) => (one * 3 + ground.data[n]!) / 4) };
    expect([photo, upper, paler].map((made) => sure(afterAway(photo, made, { cover: coverOf(isThing), box }))[0]?.say.includes('still stands'))).toEqual([true, true, true]);
  });

  it('looks only at what is to be seen of a layer with clear ground, whatever color the file keeps there', async () => {
    const cover = coverOf(isThing), layer = { ...photo, data: photo.data.map((one, n) => (cover[n >> 2] ? one : n % 4 === 3 ? 0 : 255)) }, away = (made: Picture): Promise<readonly string[]> => awayChecked(layer, new Mask(layer, cover), { kept: null, wider: 2 }, () => made).then(({ wrong }) => wrong);
    expect(await away({ ...layer, data: layer.data.map((one, n) => (cover[n >> 2] ? 0 : one)) })).toEqual([]);
    expect(await away(layer)).toEqual([expect.stringContaining('still stands')]);
  });

  it('finds a filling that is darker than its ground', () => {
    expect(kinds(afterAway(photo, drawn((x, y) => GRAY.map((one) => one * lit(x, y) * (isThing(x, y) ? 0.88 : 1))), { cover: coverOf(isThing), box }))).toEqual(['left over']);
  });
});

describe('after a print', () => {
  const corners = [[60, 50], [260, 50], [260, 190], [60, 190]], printed = (x0: number, y0: number, ink: readonly number[] = [20, 60, 40]): Picture => scene((x, y) => (Math.abs(x - x0) < 40 && Math.abs(y - y0) < 16 ? ink : BLUE));
  it('says nothing where it stands in its place', () => { expect(afterPrint(photo, printed(160, 120), { corners, at: [0.5, 0.5] })).toEqual([]); });
  it('tells how far off it stands', () => {
    const [first] = afterPrint(photo, printed(110, 160), { corners, at: [0.5, 0.5] });
    expect(first?.kind).toBe('off its place');
    expect(first?.say).toMatch(/5\d pixels too far left and (39|4\d) pixels too low/);
    expect(afterPrint(photo, printed(110, 160), { corners, at: null })).toEqual([]);
  });
  it('knows that nothing is to be seen', () => { expect(kinds(afterPrint(photo, printed(160, 120, BLUE.map((one) => one + 5)), { corners, at: [0.5, 0.5] }))).toEqual(['not there']); });
});
