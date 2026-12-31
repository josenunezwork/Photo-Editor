/** Whether a finished picture has the shape or the size that the wish names in numbers. What else a wish says of a format is not guessed. */
import { notAsNamed } from '@/lib/automation/askDesk/asNamed';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

type Pair = readonly [number, number];
/** The formats that pictures come in: “9:30” is a time, and “2:1” on a poster a result. */
const FORMATS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '5:7', '7:5', '9:16', '16:9', '21:9', '3:1', '1:3']);
const SHAPE = /(?<![\d:.,])(\d{1,2})\s?:\s?(\d{1,2})(?![\d:]|[.,]\d)/gu;
/** Pixels, and not the measure of a thing. */
const SIZE = /(?<![\d:.,])(\d{3,5})\s?(?:x|×|by|auf|por)\s?(\d{3,5})(?!\d|[.,]\d|\s?(?:mm|cm|m|in|inch(?:es)?|ft|feet)\b|\s?["″'′])/giu;
/** What stands before a format that it has now, or is not to have. */
const NOT_THAT = /\b(?:from|not|no|instead of|rather than|von|nicht|kein|statt|de|en vez de)\s*(?:a |an |the |einem )?$/iu;
const EITHER = /\b(?:or|oder|o)\b/iu;
const QUOTED = /["“”„«»][^"“”„«»]*["“”„«»]/gu;
const pairsIn = (wish: string, of: RegExp): Pair[] => [...wish.matchAll(of)].flatMap((one) => (NOT_THAT.test(wish.slice(0, one.index)) ? [] : [[Number(one[1]), Number(one[2])] as const]));

/** What is wrong, in a sentence for the person; null where nothing is, or where the wish names no format. */
export function notInShape(wish: string, results: ProgramBoxOutcome['results']): string | null {
  const text = wish.replace(QUOTED, ' '), pictures = results.filter(({ kind }) => kind === 'picture'), sizes = pairsIn(text, SIZE), shapes = sizes.length ? [] : pairsIn(text, SHAPE).filter((one) => FORMATS.has(one.join(':')));
  const all = [...sizes.map((size) => notAsNamed({ size }, pictures)), ...shapes.map((shape) => notAsNamed({ shape }, pictures))], wrong = all.find((one) => one !== null);
  // “4:5 or 1:1”: one of them is enough.
  return !wrong || (EITHER.test(text) && all.includes(null)) ? null : `${wrong[0]!.toUpperCase()}${wrong.slice(1)}.`;
}
