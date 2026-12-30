/**
 * The page of commands as one wish needs it. `PAGE.md` stays the whole truth; a wish on photos is not told of layers, and one on
 * Photoshop files is not told how to find things on a photo. Code chooses, by what the files are and what the person says.
 *
 * A line this table does not know always stays, so a new command is never lost by being forgotten here. What is left out is only
 * not told: the box runs it all the same. A program that stopped is told the rest beside its mistake, in case it missed something:
 * the page itself stays the same for all of a wish, so that it is paid once.
 *
 * What stays comes in the order of the page, so that there are three pages and no more: for photos, for Photoshop files, for both.
 * Each of them is a beginning that the model's provider keeps and gives again for a tenth of the price.
 */
import type { ProgramTask } from './programTask';

type Need = 'photoshop' | 'photos';
/** By the headings of the page. */
const SECTIONS: readonly (readonly [heading: string, need: Need])[] = [['**A layer**', 'photoshop']];
/**
 * By the command a line begins with. None of those for photos was used in 245 programs for Photoshop files (29 December 2026).
 * `doc.add` and `doc.draw` stay for photos, too: there is no other way to lay one picture on another, and without them Haiku
 * wrote a new price over the old one pixel by pixel, and wrong.
 */
export const LINES: readonly (readonly [begins: string, need: Need])[] = [
  ['`doc.width`', 'photoshop'], ['`doc.find(', 'photoshop'], ['`doc.list(', 'photoshop'],
  ['`widen(', 'photos'], ['`areas(', 'photos'], ['`things(', 'photos'], ['`inset(', 'photos'], ['`arrange(', 'photos'], ['`await doubles(', 'photos'],
];
const EXAMPLES: Readonly<Record<Need, RegExp>> = { photoshop: /^const doc = await openFile\([\s\S]*?(?=^\/\/ or$)/mu, photos: /^const small = \[\];[\s\S]*?(?=^```$)/mu };

const PHOTOSHOP_FILE = /\.ps[db]\b/iu, PHOTO = /\.(?:png|jpe?g|webp|tiff?|heic|avif|bmp|gif)\b/iu, IS_OPEN = /” is open, /u;
/** Words that mean layers though only photos were given. */
const OF_LAYERS = /\b(?:photoshop|ps[db]|layers?|layered)\b/iu;

/** What the files and the words call for. Everything, when neither is plain. */
export function needsOf({ about, answers = [], words }: Pick<ProgramTask, 'about' | 'answers' | 'words'>): ReadonlySet<Need> {
  const said = [words, ...answers.map((one) => one.said)].join('\n'), needs = new Set<Need>();
  if (PHOTOSHOP_FILE.test(about) || IS_OPEN.test(about) || OF_LAYERS.test(said)) needs.add('photoshop');
  if (PHOTO.test(about) || IS_OPEN.test(about)) needs.add('photos');
  return needs.size > 0 ? needs : new Set<Need>(['photoshop', 'photos']);
}

/** What `writerPage` leaves out, without the examples. Empty when it leaves out nothing. */
export function leftOut(page: string, needs: ReadonlySet<Need>): string {
  const out = (all: readonly (readonly [begins: string, need: Need])[], text: string): boolean => all.some(([begins, need]) => text.startsWith(begins) && !needs.has(need));
  return page.trim().split(/\n{2,}/u).filter((part) => !part.startsWith('```')).map((part) => (out(SECTIONS, part) ? part : part.split('\n').filter((line) => out(LINES, line)).join('\n'))).filter(Boolean).join('\n');
}

export function writerPage(page: string, needs: ReadonlySet<Need>): string {
  const left = (need: Need | undefined): boolean => need !== undefined && !needs.has(need);
  if (needs.size === 2) return page.trim();
  const parts = page.trim().split(/\n{2,}/u).filter((part) => !left(SECTIONS.find(([heading]) => part.startsWith(heading))?.[1]));
  return parts.map((part) => {
    if (!part.startsWith('```')) return part.split('\n').filter((line) => !left(LINES.find(([begins]) => line.startsWith(begins))?.[1])).join('\n');
    const out = (['photoshop', 'photos'] as const).filter(left);
    return out.reduce((text, need) => text.replace(EXAMPLES[need], ''), part).replace(/^\/\/ or\n/mu, '');
  }).join('\n\n');
}
