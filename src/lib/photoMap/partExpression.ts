/**
 * A selection as a sum over the numbers of a photo's map: "12 + 13 - 4, grow 3, soft 2", "the darker half of 7",
 * "the left third of (9 + 10)", "the rim of 5, 8 wide". The words are these and no others; whatever else is written is
 * refused with a sentence that says what to write instead.
 *
 *   selection = sum { "," change }
 *   sum       = piece { ("+" | "-" | "&") piece }                            from left to right; & keeps what both have
 *   piece     = number [ "to" number ] | "all" | "(" selection ")"
 *             | [ "the" ] side share "of" piece                              side: left, right, upper, lower
 *             | [ "the" ] tone share "of" piece                              tone: darker, lighter
 *             | [ "the" ] "rim" "of" piece "," pixels "wide"
 *   share     = "half" | "third" | "quarter" | percent "%"
 *   change    = "grow" pixels | "shrink" pixels | "soft" pixels | "smooth" pixels | "fill"
 */
export type PartSide = 'left' | 'right' | 'upper' | 'lower';
export type PartTone = 'darker' | 'lighter';
export type PartChange = 'grow' | 'shrink' | 'soft' | 'smooth';
export type PartNode =
  | { readonly kind: 'numbers'; readonly numbers: readonly number[] }
  | { readonly kind: 'all' }
  | { readonly kind: 'join'; readonly how: '+' | '-' | '&'; readonly a: PartNode; readonly b: PartNode }
  | { readonly kind: 'side'; readonly side: PartSide; readonly share: number; readonly of: PartNode }
  | { readonly kind: 'tone'; readonly tone: PartTone; readonly share: number; readonly of: PartNode }
  | { readonly kind: 'rim'; readonly wide: number; readonly of: PartNode }
  | { readonly kind: 'change'; readonly change: PartChange; readonly by: number; readonly of: PartNode }
  | { readonly kind: 'fill'; readonly of: PartNode };

/** Pixels a selection may be changed by, as in the windows of the Select menu. */
const MOST_PIXELS = 1024;
const DEEPEST = 12;
const SIDES: Readonly<Record<string, PartSide>> = { left: 'left', right: 'right', upper: 'upper', top: 'upper', lower: 'lower', bottom: 'lower' };
const TONES: Readonly<Record<string, PartTone>> = { darker: 'darker', darkest: 'darker', lighter: 'lighter', lightest: 'lighter', brighter: 'lighter', brightest: 'lighter' };
const SHARES: Readonly<Record<string, number>> = { half: 1 / 2, third: 1 / 3, quarter: 1 / 4 };
const CHANGES: readonly string[] = ['grow', 'shrink', 'soft', 'smooth'] satisfies readonly PartChange[];

class Wrong extends Error {}

/** `last` is the highest number of the map. */
export function readPartExpression(text: string, last: number): { readonly node: PartNode } | { readonly wrong: string } {
  const words = text.toLowerCase().match(/\d+(?:\.\d+)?|[a-z]+|[^\sa-z\d]/gu) ?? [];
  let at = 0;
  const seen = () => (at < words.length ? `“${words[at]!}”` : 'the end');
  const take = (word: string): boolean => { if (words[at] !== word) return false; at += 1; return true; };
  const pixels = (what: string): number => {
    const value = Number(words[at] ?? Number.NaN);
    if (!Number.isInteger(value) || value < 1 || value > MOST_PIXELS) throw new Wrong(`After ${what} comes a whole number of pixels from 1 to ${String(MOST_PIXELS)}, not ${seen()}.`);
    at += 1; take('px');
    return value;
  };
  const part = (): number => {
    const value = Number(words[at] ?? Number.NaN);
    if (!Number.isInteger(value)) throw new Wrong(`A part's number was expected, not ${seen()}.`);
    if (value < 1 || value > last) throw new Wrong(`Part ${String(value)} does not exist, the map has 1 to ${String(last)}.`);
    at += 1;
    return value;
  };
  const share = (): number => {
    const named = SHARES[words[at] ?? ''], value = Number(words[at] ?? Number.NaN);
    if (named !== undefined) { at += 1; return named; }
    if (Number.isFinite(value) && value > 0 && value < 100 && words[at + 1] === '%') { at += 2; return value / 100; }
    throw new Wrong(`Say how much: half, third, quarter or a percentage such as 20%, not ${seen()}.`);
  };
  const of = (depth: number): PartNode => { if (!take('of')) throw new Wrong(`“of” and a number were expected, not ${seen()}.`); return piece(depth + 1); };
  function piece(depth: number): PartNode {
    if (depth > DEEPEST) throw new Wrong('This is nested too deeply. Select in two steps, the second with the mode add, subtract or intersect.');
    if (take('(')) {
      const inner = selection(depth + 1);
      if (!take(')')) throw new Wrong(`A bracket is not closed before ${seen()}.`);
      return inner;
    }
    take('the');
    const word = words[at] ?? '';
    if (take('all')) return { kind: 'all' };
    if (take('rim')) {
      const inner = of(depth);
      if (words[at] !== ',' || words[at + 2] !== 'wide' && words[at + 3] !== 'wide') throw new Wrong('Say how wide the rim is, for example “the rim of 5, 8 wide”.');
      at += 1;
      const wide = pixels('the rim');
      take('wide');
      return { kind: 'rim', wide, of: inner };
    }
    if (Object.hasOwn(SIDES, word)) { at += 1; return { kind: 'side', side: SIDES[word]!, share: share(), of: of(depth) }; }
    if (Object.hasOwn(TONES, word)) { at += 1; return { kind: 'tone', tone: TONES[word]!, share: share(), of: of(depth) }; }
    if (!/^\d/u.test(word)) throw new Wrong(`A part's number was expected, not ${seen()}. Write for example “12 + 13 - 4, grow 3”, “the darker half of 7”, “the left third of 9” or “the rim of 5, 8 wide”.`);
    const from = part(), to = take('to') ? part() : from;
    if (to < from) throw new Wrong(`“${String(from)} to ${String(to)}” runs backward.`);
    return { kind: 'numbers', numbers: Array.from({ length: to - from + 1 }, (_, i) => from + i) };
  }
  function selection(depth: number): PartNode {
    let node = piece(depth);
    for (;;) {
      const how = words[at];
      if (how === '+' || how === '-' || how === '&') { at += 1; node = { kind: 'join', how, a: node, b: piece(depth) }; continue; }
      if (how !== ',') return node;
      at += 1;
      const change = words[at] ?? '';
      if (take('fill')) node = { kind: 'fill', of: node };
      else if (CHANGES.includes(change)) { at += 1; node = { kind: 'change', change: change as PartChange, by: pixels(`“${change}”`), of: node }; }
      else throw new Wrong(`After a comma comes grow, shrink, soft, smooth or fill, not ${seen()}. Join parts with +.`);
    }
  }
  try {
    const node = selection(0);
    if (at < words.length) throw new Wrong(`${seen()} was not expected there. Join parts with +, take away with -.`);
    return { node };
  } catch (error) {
    if (error instanceof Wrong) return { wrong: error.message };
    throw error;
  }
}
