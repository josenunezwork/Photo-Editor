/** Words of the wish that say where or how the lettering goes, written on the picture as if they belonged to it. */
const LETTERS = /\b(?:write|words|text)\s*\(\s*(\[[^\]]*\]|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)/gu, ONE = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`]*)`/gu;
const QUOTED = /["“”„«»][^"“”„«»]*["“”„«»]|(?<![\p{L}\p{N}])['‘][^'‘’]*['’](?![\p{L}\p{N}])/gu;
/** Places of a picture, and the sky: any other place may well stand in a title. */
const PLACE = /\s((?:(?:in|at|on|across) the (?:(?:top|bottom|upper|lower|left|right)[ -]?)*(?:sky|top|bottom|middle|cent(?:er|re)|corner|background|foreground|left|right)|(?:im|am|in der|in die) (?:(?:oberen?|unteren?|linken?|rechten?) )*(?:himmel|mitte|ecke|rand|hintergrund|vordergrund)|en (?:el|la) (?:cielo|centro|medio|fondo|esquina(?: (?:superior|inferior|izquierda|derecha))*|parte (?:superior|inferior))))$/iu;
const HOW = /(?:^|\s)(big|large|huge|small|tiny|bold|gro(?:ß|ss)|klein|fett|grande|pequeñ[oa]|negrita)$/iu;
/** After such a word the wish goes on with the place: “20% OFF big behind the bowl”. */
const THERE = /^ (?:at|on|in the|under|above|over|behind|below|beside|across|next to|oben|unten|auf|unter|über|hinter|neben|im|in der|arriba|abajo|sobre|debajo|detrás|en el|en la) /iu;
const even = (text: string): string => text.replace(/\s+/gu, ' ').trim().toLowerCase();

/** What a program writes on pictures, line by line. */
export const linesWritten = (program: string): string[] => [...program.matchAll(LETTERS)].flatMap(([, given]) => [...given!.matchAll(ONE)].map((one) => (one[1] ?? one[2] ?? one[3] ?? '').replace(/\\(.)/gu, '$1').trim()).filter(Boolean));

export interface WishWritten { /** The words that only say where or how. */ readonly what: string; /** For the person. */ readonly why: string; /** For its writer. */ readonly hint: string }
/** Null where the wish sets its words in quotation marks, and where they can be meant as they stand. */
export const wishWritten = (wish: string, program: string): WishWritten | null => heldIn(wish, linesWritten(program));
function heldIn(wish: string, lines: readonly string[]): WishWritten | null {
  const text = even(wish.replace(QUOTED, ' “” '));
  for (const line of lines) {
    const place = PLACE.exec(line)?.[1], at = place ? text.indexOf(even(line)) : -1;
    // Another place behind it would be the real one, and this one a part of the title.
    if (place && at >= 0 && /^\s*(?:[.,;!?]|$)/u.test(text.slice(at + even(line).length))) return { what: place, why: `“${place}” is written on it, and in the wish it may only say where the words belong.`, hint: 'Write the words without it, at that place. Where it surely belongs to them, leave it.' };
    const how = HOW.exec(line)?.[1], alone = how !== undefined && how.length === line.length, from = how && !alone ? text.indexOf(even(line)) : -1;
    if (how && (alone ? lines.some((other) => other !== line && (text.includes(`${even(other)} ${even(line)}`) || text.includes(`${even(line)} ${even(other)}`))) : from >= 0 && THERE.test(`${text.slice(from + even(line).length)} `))) return { what: how, why: `“${how}” is written on it, and in the wish it may only say how the words should look.`, hint: 'Leave that word out, and make the others look so. Where it surely belongs to them, leave it.' };
  }
  return null;
}
const MOST_BEHIND = 7;
/** For whoever looks at a picture whose words were written without such a place: one that missed it asked for the very words that are held back here. Empty where nothing was left out. */
export function leftOutSaid(wish: string, program: string): string {
  const lines = linesWritten(program), text = wish.replace(QUOTED, ' “” ').replace(/\s+/gu, ' ').trim(), left = new Set<string>();
  for (const line of lines) {
    const at = text.toLowerCase().indexOf(even(line)), behind = at < 0 ? [] : text.slice(at + even(line).length).split(' ').filter(Boolean).slice(0, MOST_BEHIND);
    for (let many = 1; many <= behind.length; many += 1) {
      const longer = `${line} ${behind.slice(0, many).join(' ').replace(/[.,;!?]+$/u, '')}`, held = heldIn(wish, [longer]);
      if (held && !lines.some((one) => even(one).endsWith(even(held.what)))) { left.add(held.what); break; }
    }
  }
  return [...left].map((what) => `“${what}” in what they asked only says where or how the words go. It was left out of them on purpose, so it is not missing.`).join('\n');
}
