/** Which of the given pictures need a finished one, and which only went onto the others: a logo needs none of its own. What is not surely a logo is never passed over in silence. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Looked } from '@/lib/automation/askLook/look';
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

/** From this share of clear pixels on a picture is a logo or a cut thing, and no photo. */
const CLEAR = 0.05;
export function isPhoto({ data }: Pixels): boolean { let clear = 0, all = 0; for (let at = 3; at < data.length; at += 4 * 97) { all += 1; clear += Number(data[at]! < 20); } return clear < all * CLEAR; }

/** So few colors, each to the last digit, make up so much of what is solid in a drawn logo. In a photographed thing hardly two pixels are alike. */
const INKS = 8, MOST = 0.7, EACH = 7;
function isDrawn({ data }: Pixels): boolean {
  const count = new Map<number, number>();
  let all = 0;
  for (let at = 0; at < data.length; at += 4 * EACH) { if (data[at + 3]! < 250) continue; const color = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!; count.set(color, (count.get(color) ?? 0) + 1); all += 1; }
  return all > 0 && [...count.values()].sort((one, other) => other - one).slice(0, INKS).reduce((sum, one) => sum + one, 0) >= all * MOST;
}

const escaped = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** Steps and commands that lay one picture onto another. */
const LAYS = '(?:place|print|printOn|stamp|overlay|composite)';
/** What a program does with a file: gives it by its name to a step that lays it onto something, works with it in code of its own, or neither. */
function whatFor(name: string, program: string): 'laid' | 'worked' | null {
  const file = escaped(name.split('/').at(-1)!);
  if (new RegExp(`\\b${LAYS}\\(\\s*(?:\\w+\\s*,\\s*)?['"\`](?:[^'"\`]*/)?${file}['"\`]`, 'u').test(program)) return 'laid';
  const held = new RegExp(`\\b(?:const|let|var)\\s+(\\w+)\\s*=\\s*(?:await\\s+)?[^;\\n[]*['"\`](?:[^'"\`]*/)?${file}['"\`]`, 'u').exec(program)?.[1];
  if (held === undefined) return null;
  // Saved or set on a ground it is a thing with a picture of its own, and then it is missed.
  return (program.match(new RegExp(`\\b${held}\\b`, 'gu'))?.length ?? 0) > 1 && !new RegExp(`\\b${held}\\s*\\.\\s*(?:save|ground|background|light|recolor|color)\\(|\\bsavePicture\\(\\s*${held}\\b`, 'u').test(program) ? 'worked' : null;
}

export interface Needed { /** Each needs a finished picture. */ readonly photos: readonly string[]; /** Most likely only used for the others, which nobody can prove: that they have no picture of their own is told, and holds nothing back. */ readonly told: readonly string[] }
export function neededOf(files: readonly string[], read: (name: string) => Pixels | null, program: string): Needed {
  const pictures = files.filter(isPicture), photos: string[] = [], told: string[] = [];
  for (const name of pictures) {
    const one = read(name), use = one === null || isPhoto(one) ? null : whatFor(name, program), isLogo = use !== null && isDrawn(one!);
    if (use === null || (use === 'worked' && !isLogo)) photos.push(name); else if (use === 'worked' || !isLogo) told.push(name);
  }
  // Where all are clear, they are the things for sale.
  return photos.some((name) => { const one = read(name); return one !== null && isPhoto(one); }) ? { photos, told } : { photos: pictures, told: [] };
}
/** A wish about all of them. */
const ALL = /\b(?:all|each|every\w*|both|these|those|them|whole|alle|jede[mnrs]?|beide[nr]?|tod[oa]s|cada|amb[oa]s)\b/iu;
/** For the person beside the result: which of these have no picture of their own, though the wish is about all. */
export function loneIn(wish: string, files: readonly string[], told: readonly string[], results: ProgramBoxOutcome['results']): Looked[] {
  const made = results.filter(({ kind }) => kind === 'picture');
  if (!told.length || !made.length || !ALL.test(wish)) return [];
  const from = sourcesOf(made, files.filter(isPicture)), done = new Set(made.map(({ name }) => from(name)));
  return told.filter((name) => !done.has(name)).map((name) => ({ name, doubts: [{ place: null, why: `There is no picture of ${name} alone: it was only used for the others.`, isSlight: true, isFaint: true }], close: { places: [], isPair: false, ground: null } }));
}
