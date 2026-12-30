/** All variants on one sheet for the person: a line for each row of the list when there are several sizes, all of one height. */
import type { Lettering } from './folder';
import { row } from './layout';
import { sheet } from './lettering/sheet';
import { blankPicture, cut, fill, resize, type Picture } from './pictures';
import type { Variant } from './variants';

type Letters = (text: string, how: Lettering) => Picture | null;
const INK = '#1c1b1a', PAPER = '#ffffff', EDGE = 70;

export function overview(letters: Letters, all: readonly Pick<Variant, 'name' | 'picture' | 'size'>[]): Picture {
  const sizes = [...new Set(all.map(({ size }) => size))];
  if (sizes.length < 2) return sheet(letters, all.map(({ picture }) => picture), { labels: all.map(({ name }) => name) });
  const rows: Picture[] = [], groups = new Map<string, Pick<Variant, 'name' | 'picture' | 'size'>[]>();
  for (const one of all) { const own = one.name.replace(`-${one.size}`, ''); groups.set(own, [...groups.get(own) ?? [], one]); }
  const across = Math.max(...[...groups.values()].map((some) => some.reduce((sum, { picture }) => sum + picture.width / picture.height, 0))), high = Math.round(Math.min(420, 3400 / across));
  for (const [name, some] of groups) {
    const made = letters(name, { size: 34, color: INK, font: 'Avenir Next', bold: true }) ?? letters(name, { size: 34, color: INK, font: 'Helvetica', bold: true });
    rows.push(row([...(made ? [cut(made)] : []), row(some.map(({ picture }) => resize(picture, { height: high })), { gap: 24, align: 'start' })], { down: true, gap: 18, align: 'start' }));
  }
  const inner = row(rows, { down: true, gap: 54, align: 'start' }), paper = fill(inner.width + EDGE * 2, inner.height + EDGE * 2, PAPER), framed = blankPicture(paper.width, paper.height);
  framed.data.set(paper.data);
  for (let y = 0; y < inner.height; y += 1) for (let x = 0; x < inner.width; x += 1) {
    const from = (y * inner.width + x) * 4, to = ((y + EDGE) * framed.width + x + EDGE) * 4, a = inner.data[from + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) framed.data[to + channel] = inner.data[from + channel]! * a + 255 * (1 - a);
  }
  return framed;
}
