/** What of a goal a program can say, so that nobody has to guess it from a small picture. */
import type { GoalLine, Size } from './types';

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
