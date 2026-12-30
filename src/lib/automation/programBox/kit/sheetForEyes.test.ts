import { describe, expect, it } from 'vitest';

import { cut, fill, type Box, type Picture } from './pictures';
import { largeForEyes, sheetForEyes } from './sheetForEyes';

const noFont = (): null => null;
const paint = (into: Picture, { bottom, left, right, top }: Box, rgb: readonly number[]): void => { for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) into.data.set([...rgb, 255], (y * into.width + x) * 4); };
const isNear = ({ data }: Picture, at: number, rgb: readonly number[]): boolean => rgb.every((value, n) => Math.abs(data[at + n]! - value) < 5);
const count = (picture: Picture, rgb: readonly number[]): number => { let sum = 0; for (let at = 0; at < picture.data.length; at += 4) if (isNear(picture, at, rgb)) sum += 1; return sum; };
/** A color of its own for each. */
const own = (n: number): readonly number[] => [20 + (n % 6) * 40, 20 + (Math.floor(n / 6) % 6) * 40, 255];
const variant = (n: number, width: number, height: number, place: Box) => { const picture = fill(width, height, '#f4efe6'); paint(picture, place, own(n)); return { name: `card ${n.toString()}`, picture, places: [place] }; };

describe('sheetForEyes', () => {
  it('shows every variant once, in the order of its names, on sheets that are never longer than asked for', () => {
    const place = { left: 30, top: 30, right: 270, bottom: 300 };
    for (const cell of [224, 320, 448]) {
      const all = Array.from({ length: 30 }, (_, n) => (n % 3 ? variant(n, 300, 375, place) : variant(n, 400, 125, { left: 20, top: 20, right: 120, bottom: 100 }))), { names, sheets, tokens } = sheetForEyes(noFont, fill(300, 375, '#f4efe6'), all, { cell });
      expect(sheets.every(({ height, width }) => Math.max(width, height) <= 1000)).toBe(true);
      expect(tokens).toBe(sheets.reduce((sum, { height, width }) => sum + Math.ceil(width / 28) * Math.ceil(height / 28), 0));
      expect([...names].sort()).toEqual(all.map(({ name }) => name).sort());
      // Cells are read as lines are: which color comes when tells which variant has which number.
      const seen: string[] = [];
      for (const sheet of sheets) for (let y = 0; y < sheet.height - 8; y += 4) for (let x = 0; x < sheet.width - 8; x += 4) { const at = (y * sheet.width + x) * 4, found = all.findIndex((_, n) => [0, 32, sheet.width * 32].every((more) => isNear(sheet, at + more, own(n)))); if (found >= 0 && !seen.includes(all[found]!.name)) seen.push(all[found]!.name); }
      const byRow = (list: readonly string[]): string[] => [...list].sort((a, b) => names.indexOf(a) - names.indexOf(b));
      expect(seen).toEqual(byRow(seen));
      expect(seen).toHaveLength(30);
    }
  });

  it('shows all of a small changed place, larger than the whole picture would show it, and cuts nothing beside it in two', () => {
    const place = { left: 80, top: 700, right: 300, bottom: 730 }, badge = { left: 290, top: 660, right: 380, bottom: 750 }, one = variant(3, 720, 900, place), corners = [[250, 0, 0], [0, 250, 0], [0, 0, 250], [250, 0, 250]];
    paint(one.picture, badge, [250, 120, 20]);
    for (const [n, color] of corners.entries()) { const left = n % 2 ? 290 : 80, top = n > 1 ? 720 : 700; paint(one.picture, { left, top, right: left + 10, bottom: top + 10 }, color); }
    const { sheets: [sheet] } = sheetForEyes(noFont, fill(720, 900, '#f4efe6'), [one]), asWhole = 300 / 900;
    for (const color of corners) expect(count(sheet!, color)).toBeGreaterThan(100 * asWhole ** 2 * 3);
    const seen = count(sheet!, [250, 120, 20]), scale = Math.sqrt(count(sheet!, own(3)) / count(one.picture, own(3)));
    expect(seen / scale ** 2).toBeGreaterThan(count(one.picture, [250, 120, 20]) * 0.93);
  });

  it('shows a design whole that was laid out anew, and far places as pieces', () => {
    const words = { left: 40, top: 30, right: 400, bottom: 70 }, foot = { left: 40, top: 800, right: 400, bottom: 840 }, anew = variant(1, 900, 300, words), same = { ...variant(2, 720, 900, words), places: [words, foot] };
    paint(anew.picture, { left: 860, top: 260, right: 900, bottom: 300 }, [250, 0, 0]);
    paint(same.picture, foot, [0, 160, 0]);
    paint(same.picture, { left: 300, top: 400, right: 420, bottom: 500 }, [250, 0, 250]);
    const { sheets: [sheet] } = sheetForEyes(noFont, fill(720, 900, '#f4efe6'), [anew, same]);
    expect(count(sheet!, [250, 0, 0])).toBeGreaterThan(200);
    expect(count(sheet!, [0, 160, 0])).toBeGreaterThan(360 * 40 * 0.3);
    expect(count(sheet!, [250, 0, 250])).toBe(0);
  });

  it('numbers its cells without a font, and gives the named ones back large', () => {
    const all = [0, 1, 2].map((n) => variant(n, 600, 900, { left: 0, top: 0, right: 600, bottom: 900 })), { names, sheets } = sheetForEyes(noFont, fill(600, 900, '#ffffff'), all);
    expect(count(cut(sheets[0]!, { left: 0, top: 0, right: sheets[0]!.width, bottom: 30 }), [255, 255, 255])).toBeGreaterThan(60);
    const large = largeForEyes(noFont, names, all, [3, 3, 1, 99]);
    expect(large.map(({ name, number }) => [number, name])).toEqual([[3, names[2]], [1, names[0]]]);
    for (const { picture } of large) expect(Math.max(picture.width, picture.height)).toBeLessThanOrEqual(900);
  });
});
