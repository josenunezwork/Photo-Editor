/** Words both halves of a look use: the closed box (src/lib/automation/programBox/kit) and the app around it. */

/** The person's own words. A closing quote right behind a number reads as inches: “write: Snare 14 x 6.5”. */
export const quoted = (words: string): string => `“${words}${/\d$/u.test(words) ? '\n' : ''}”`;

/** By these words a line of the kit has the one thing of a photo cut out where its program names none. They are the app's own, whatever program they come from. */
export const THE_THING = 'the thing';

/** How a sign begins that a program did something else than it says (kit/signs.ts). Its writer looks once more when a line begins so. */
export const CAREFUL = 'Careful: ';
export const signsOf = (words: string): string[] => words.split('\n').filter(line => line.startsWith(CAREFUL));

/** A file's name at the beginning stays as it is written: capitalised, it would be the name of no file. */
const BEGINS_WITH_FILE = /^[^:“]*\.\p{L}[\p{L}\d]{1,4}:/u;
/** A sign as a person reads it: what is the matter, without what its writer could do about it. */
export function signForPerson(sign: string): string {
  const words = sign.slice(CAREFUL.length).split(/(?<=\.) (?=\p{Lu})/u, 1)[0]!;
  return BEGINS_WITH_FILE.test(words) ? words : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * Words out of a person's files where a writer reads them beside ours: no line of theirs begins like one of our own (a heading,
 * a block of code, a sign). A list for parcels may hold “Careful: contains glass.”, and that is no warning of the app.
 */
export const asData = (words: string): string => words.replace(/^(?=#|```|Careful: )/gmu, ' ');

const MOST_OF_A_LIST = 16_000;
/** A list for whoever checks what was made of it: whole, or as much as fits, and then it says so. */
export const wholeList = (text: string): string => (text.length <= MOST_OF_A_LIST ? text.trimEnd() : `${text.slice(0, MOST_OF_A_LIST)}\n(only the first ${MOST_OF_A_LIST.toString()} of ${text.length.toString()} letters: what stands further down is not known here, and no fault)`);

const MOST_LINES = 60, MOST_LETTERS = 4000;
/** A list as a writer sees it: whole while it is short, else its beginning, and that there is more. */
export function beginningOf(text: string): string {
  const lines = text.trimEnd().split(/\r?\n/u), words = lines.slice(0, MOST_LINES).join('\n');
  if (words.length > MOST_LETTERS) return `${words.slice(0, MOST_LETTERS)}\n(only the first ${MOST_LETTERS.toString()} of ${text.length.toString()} letters; readText gives all)`;
  return lines.length <= MOST_LINES ? words : `${words}\n(only the first ${MOST_LINES.toString()} of ${lines.length.toString()} lines; readText gives all)`;
}
