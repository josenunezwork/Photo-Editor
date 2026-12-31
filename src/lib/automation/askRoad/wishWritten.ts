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

export interface WishWritten { /** For the person. */ readonly why: string; /** For its writer. */ readonly hint: string }
/** Null where the wish sets its words in quotation marks, and where they can be meant as they stand. */
export function wishWritten(wish: string, program: string): WishWritten | null {
  const lines = linesWritten(program), text = even(wish.replace(QUOTED, ' “” '));
  for (const line of lines) {
    const place = PLACE.exec(line)?.[1], at = place ? text.indexOf(even(line)) : -1;
    // Another place behind it would be the real one, and this one a part of the title.
    if (place && at >= 0 && /^\s*(?:[.,;!?]|$)/u.test(text.slice(at + even(line).length))) return { why: `“${place}” is written on it, and in the wish it may only say where the words belong.`, hint: 'Write the words without it, at that place. Where it surely belongs to them, leave it.' };
    const how = HOW.exec(line)?.[1], alone = how !== undefined && how.length === line.length, from = how && !alone ? text.indexOf(even(line)) : -1;
    if (how && (alone ? lines.some((other) => other !== line && (text.includes(`${even(other)} ${even(line)}`) || text.includes(`${even(line)} ${even(other)}`))) : from >= 0 && THERE.test(`${text.slice(from + even(line).length)} `))) return { why: `“${how}” is written on it, and in the wish it may only say how the words should look.`, hint: 'Leave that word out, and make the others look so. Where it surely belongs to them, leave it.' };
  }
  return null;
}
