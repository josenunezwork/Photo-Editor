/** Which of the given pictures have to have a finished one, and which have none, for the person. A program's text only decides whether a missing one is sent back; that it has none is said in every case, by the files and results alone. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Looked } from '@/lib/automation/askLook/look';
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { ALL } from './fewerThanAsked';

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
function whatFor(name: string, text: string): 'laid' | 'worked' | null {
  // What is commented out was never done.
  const program = text.replaceAll(/\/\*[^]*?\*\//gu, ' ').replaceAll(/(^|[\s;{}()])\/\/.*$/gmu, '$1');
  const file = escaped(name.split('/').at(-1)!);
  if (new RegExp(`\\b${LAYS}\\(\\s*(?:\\w+\\s*,\\s*)?['"\`](?:[^'"\`]*/)?${file}['"\`]`, 'u').test(program)) return 'laid';
  const held = new RegExp(`\\b(?:const|let|var)\\s+(\\w+)\\s*=\\s*(?:await\\s+)?[^;\\n[]*['"\`](?:[^'"\`]*/)?${file}['"\`]`, 'u').exec(program)?.[1];
  if (held === undefined) return null;
  // Saved or set on a ground it is a thing with a picture of its own, and then it is missed.
  return (program.match(new RegExp(`\\b${held}\\b`, 'gu'))?.length ?? 0) > 1 && !new RegExp(`\\b${held}\\s*\\.\\s*(?:save|ground|background|light|recolor|color)\\(|\\b(?:savePicture|newGround|ground|recolor)\\(\\s*(?:\\w+\\(\\s*)?${held}\\b`, 'u').test(program) ? 'worked' : null;
}

/** All but a logo that went onto the others. */
export function photosOf(files: readonly string[], read: (name: string) => Pixels | null, program: string): string[] {
  const pictures = files.filter(isPicture), photos = pictures.filter((name) => { const one = read(name), use = one === null || isPhoto(one) ? null : whatFor(name, program); return use === null || (use === 'worked' && !isDrawn(one!)); });
  // Where all are clear, they are the things for sale.
  return photos.some((name) => { const one = read(name); return one !== null && isPhoto(one); }) ? photos : pictures;
}

const remark = (name: string, why: string): Looked => ({ name, doubts: [{ place: null, why, isSlight: true, isFaint: true }], close: { places: [], isPair: false, ground: null } });
/**
 * The given pictures that have no finished one, each as a faint remark beside the result, whatever the answer says of them: where several came, or where
 * the wish is about all. Which ones is told by the names; where the results have names of their own, only that there are fewer. `told`: what is said already.
 * Only for the end, behind all choosing and joining (ask-face-lazy/photoRoad.ts): every doubt weighs in a choice between results, and a photo may still come from the other way.
 */
export function loneIn(wish: string, files: readonly string[], { answer, results }: Pick<ProgramBoxOutcome, 'answer' | 'results'>, looks: readonly Looked[], told: readonly string[] = []): Looked[] {
  const pictures = files.filter(isPicture), made = results.filter(({ kind }) => kind === 'picture');
  if (pictures.length < 2 || !made.length || answer?.did !== 'done') return [];
  const from = sourcesOf(made, pictures), done = new Set(made.map(({ name }) => from(name)));
  if (done.has(null)) return made.length > 1 && made.length < pictures.length && !told.some((one) => one.includes('are finished')) ? [remark('', `${pictures.length.toString()} pictures were given and ${made.length.toString()} came back, under names of their own: see whether one is missing.`)] : [];
  // “Not done: jar.jpg. …”, “Left out: jar-new.jpg. …”: the way itself has named it. That a writer speaks of one proves nothing.
  const named = /\b(?:Not done|Left out): ([^]*)$/u.exec(answer.say)?.[1] ?? '', isNamed = (name: string): boolean => named.includes(name) || named.includes(`${name.split('/').at(-1)!.replace(/\.[^.]*$/u, '')}-new`);
  // One picture of several may be all they wanted, and two of one photo may be two sizes of it.
  if (done.size < 2 && !ALL.test(wish)) return [];
  return pictures.filter((name) => !done.has(name) && !isNamed(name) && !looks.some((one) => one.name === name) && !told.some((one) => one.includes(name))).map((name) => remark(name, `There is no picture of ${name} by itself.`));
}
