/** Words both halves of a look use: the closed box (desktop/src/codeBox/kit) and the app around it. */

/** How a sign begins that a program did something else than it says (kit/signs.ts). Its writer looks once more when a line begins so. */
export const CAREFUL = 'Careful: ';
export const signsOf = (words: string): string[] => words.split('\n').filter(line => line.startsWith(CAREFUL));

const MOST_LINES = 60, MOST_LETTERS = 4000;
/** A list as a writer sees it: whole while it is short, else its beginning, and that there is more. */
export function beginningOf(text: string): string {
  const lines = text.trimEnd().split(/\r?\n/u), words = lines.slice(0, MOST_LINES).join('\n');
  if (words.length > MOST_LETTERS) return `${words.slice(0, MOST_LETTERS)}\n(only the first ${MOST_LETTERS.toString()} of ${text.length.toString()} letters; readText gives all)`;
  return lines.length <= MOST_LINES ? words : `${words}\n(only the first ${MOST_LINES.toString()} of ${lines.length.toString()} lines; readText gives all)`;
}
