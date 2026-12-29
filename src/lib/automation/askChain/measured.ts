/** What of a goal a program can say, so that nobody has to guess it from a small picture. */
import type { GoalLine, Pixels, Size } from './types';

const SIZE = /(?<wide>\d{2,5})\s*(?:px|pixels?)?\s*(?:x|×|by|\*)\s*(?<high>\d{2,5})/iu;
/** Lines that only name a size are measured and not asked; `wrong` says which do not hold. At least one line is left to look at. */
export function sizeSaid(lines: readonly GoalLine[], { height, width }: Size): { readonly lines: readonly GoalLine[]; readonly wrong: readonly string[] } {
  const wrong: string[] = [], left = lines.flatMap((line, n): GoalLine[] => {
    const { high, wide } = SIZE.exec(line.words)?.groups ?? {};
    if (!wide || !high) return line.kind === 'size' ? [{ ...line, words: `${line.words} (Measured: it is ${width.toString()}x${height.toString()} pixels.)` }] : [line];
    if (Number(wide) !== width || Number(high) !== height) wrong.push(`Line ${(n + 1).toString()} is not true yet: the picture is ${width.toString()}x${height.toString()} pixels`);
    return line.kind === 'size' ? [] : [{ ...line, words: `${line.words} (Its size is measured: ${width.toString()}x${height.toString()}.)` }];
  });
  return { lines: left.length ? left : [{ kind: 'look', words: 'It looks right and can be used today.' }], wrong };
}

/** A ground the person gave a color: "a plain light gray ground (#E9E9E7)". */
const GROUND = /\b(?:ground|background|backdrop|wall)\b[^.#]{0,40}#(?<hex>[\da-f]{6})\b/giu;
/** So far off a color may be; so much of the picture's edge must have it, for things may stand there, too. */
const NEAR = 12, LEAST_EDGE = 0.25;
/** What the person named as the color of a ground and is not, seen along the picture's edge. */
export function groundSaid(wish: string, { data, height, width }: Pixels): readonly string[] {
  const deep = Math.max(1, Math.round(Math.min(width, height) * 0.015)), edge: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += y < deep || y >= height - deep || x < deep || x === width - 1 ? 1 : Math.max(1, width - deep - x)) edge.push((y * width + x) * 4);
  return [...wish.matchAll(GROUND)].flatMap(({ groups }) => {
    const asked = [0, 2, 4].map((at) => Number.parseInt(groups!.hex!.slice(at, at + 2), 16)), near = edge.filter((at) => asked.every((value, c) => Math.abs(data[at + c]! - value) <= NEAR)).length;
    if (near >= edge.length * LEAST_EDGE) return [];
    const middle = [0, 1, 2].map((c) => edge.map((at) => data[at + c]!).sort((one, other) => one - other)[edge.length >> 1]!.toString(16).padStart(2, '0')).join('');
    return [`The ground is to be #${groups!.hex!.toUpperCase()} and is about #${middle.toUpperCase()} at the edges of the picture. "fill" in a program meets a color exactly: lay the things, cut out, with their shadows over it`];
  });
}
