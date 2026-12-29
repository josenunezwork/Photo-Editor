/** The files a wish is about: what the box is handed of them, the little a writer sees of them, and the folder as a program leaves it. */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { ProgramBoxFacts, ProgramBoxGiven, ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { makeCommands } from '../../src/codeBox/kit/commands';
import type { KitFolder } from '../../src/codeBox/kit/folder';
import type { Doc } from '../../src/codeBox/kit/kit';
import { blankPicture, resize, type Picture } from '../../src/codeBox/kit/pictures';
import { isScene, numbered, things, thingsInWords } from '../../src/codeBox/kit/things';

const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu, PHOTOSHOP = /\.ps[db]$/iu;
const list = (folder: string, under = ''): string[] => readdirSync(join(folder, under), { withFileTypes: true }).filter(({ name }) => !name.startsWith('.'))
  .flatMap((entry) => (entry.isDirectory() ? list(folder, join(under, entry.name)) : [join(under, entry.name)])).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

export const filesIn = (folder: string): string[] => list(folder);

export function readGiven(folder: string, name: string): ProgramBoxGiven | null {
  try {
    if (!PHOTO.test(name)) return { bytes: new Uint8Array(readFileSync(join(folder, name))) };
    const { data, height, width } = loadHandImage(join(folder, name)).photo;
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch { return null; }
}

export const factsOf = (folder: string, name: string): Promise<ProgramBoxFacts> => readProgramBoxFacts(new Blob([readFileSync(join(folder, name))]), name, () => Promise.resolve(readGiven(folder, name)));

/** The kit itself, outside the box, for the short lists: the runner's own code calls it, never a program. */
export async function openHere(name: string, read: () => Uint8Array): Promise<Doc> {
  const here: KitFolder = { names: [name], open: null, results: [], print: () => undefined, letters: () => null, readLayer: () => Promise.reject(new Error('No picture is open.')), read: () => Promise.resolve(new Uint8Array(read())) };
  return (makeCommands(here).names.openFile as (path: string) => Promise<Doc>)(name);
}

const ONE_PHOTO = 640, OF_MANY = 320, ACROSS = 4, MOST_PHOTOS = 40;
/** More photos than a sheet of large ones holds are shown smaller, so that none goes unseen. */
const ON_A_LARGE_SHEET = 12, OF_VERY_MANY = 192, ACROSS_MANY = 5;
/** Letters of all layer lists and texts together. */
const MOST_WORDS = 8000;

export interface Glance { readonly words: string; readonly picture: Picture | null }
const MOST_LINES = 60;
/** A list as the writer sees it: whole while it is short, else its beginning, and that there is more. */
export function beginningOf(text: string): string {
  const lines = text.trimEnd().split(/\r?\n/u);
  return lines.length <= MOST_LINES ? lines.join('\n') : [...lines.slice(0, MOST_LINES), `(only the first ${MOST_LINES.toString()} of ${lines.length.toString()} lines; readText gives all)`].join('\n');
}

/** One picture at 640 pixels, or up to twelve on one sheet, Photoshop files as they show; of these the short list of layers, too; of other files their first lines. */
export async function glanceAt(folder: string): Promise<Glance> {
  const names = filesIn(folder), photos = names.filter((name) => PHOTO.test(name)), isMany = names.filter((name) => PHOTO.test(name) || PHOTOSHOP.test(name)).length > ON_A_LARGE_SHEET, isAlone = names.filter((name) => PHOTO.test(name) || PHOTOSHOP.test(name)).length === 1, rows: string[] = [], small: Picture[] = [];
  /** Puts a picture on the sheet, while there is room, and says where it is. */
  const see = (picture: Picture): string => {
    if (small.length >= MOST_PHOTOS) return ', not on the sheet: look at it with a program';
    small.push(smaller(picture, isAlone ? ONE_PHOTO : isMany ? OF_VERY_MANY : OF_MANY));
    return isAlone ? '' : `, number ${small.length.toString()} on the sheet`;
  };
  for (const name of photos) {
    const given = readGiven(folder, name);
    if (!given || !('data' in given)) { rows.push(`${name}: cannot be read`); continue; }
    const photo = asPicture(given.width, given.height, given.data);
    if (isAlone) { const seen = withThings(photo); small.push(seen.picture); rows.push(`${name}: photo, ${given.width.toString()}x${given.height.toString()}${seen.words}`); continue; }
    rows.push(`${name}: photo, ${given.width.toString()}x${given.height.toString()}${see(photo)}`);
  }
  let left = MOST_WORDS;
  const say = (name: string, words: string): void => { if (words.length > left) rows.push(`${name}: not shown here`); else { rows.push(`${name}:\n${words}`); left -= words.length; } };
  for (const name of names.filter((one) => !PHOTO.test(one))) {
    if (!PHOTOSHOP.test(name)) { say(name, beginningOf(readFileSync(join(folder, name), 'utf8'))); continue; }
    try {
      const doc = await openHere(name, () => readFileSync(join(folder, name))), shown = drawn(doc);
      say(`${name}${shown ? see(shown) : ''}`, doc.list({ show: ['place', 'text', 'color', 'look', 'effects'] }));
    } catch (error) { rows.push(`${name}: ${error instanceof Error ? error.message : 'cannot be read'}`); }
  }
  return { words: rows.join('\n'), picture: small.length > 1 ? isMany ? sheetOf(small, OF_VERY_MANY, ACROSS_MANY) : sheetOf(small) : small[0] ?? null };
}
/** One photo alone: the things that stand on its even ground, found by our code and numbered on the small picture. */
function withThings(photo: Picture): { readonly words: string; readonly picture: Picture } {
  const small = smaller(photo, ONE_PHOTO), all = things(photo);
  if (!all.length || all.length > 12 || isScene(photo, all)) return { words: '', picture: small };
  const areMany = all.length > 1;
  return {
    words: `. things(photo) finds, by outline and not by meaning${areMany ? ' (the black number squares are drawn on this small picture only, not on the photo)' : ''}: number, average color, left,top, size\n${thingsInWords(all)}`,
    picture: areMany ? numbered(small, all, small.width / photo.width) : small,
  };
}
export const asPicture = (width: number, height: number, bytes: Uint8Array): Picture => ({ width, height, left: 0, top: 0, data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> });
export const smaller = (picture: Picture, edge: number): Picture => resize(picture, { width: Math.min(edge, picture.width), height: Math.min(edge, picture.height) });
/** The finished picture, or null when the kit cannot draw it. */
export function drawn(doc: Doc): Picture | null { try { return doc.draw(); } catch { return null; } }
/** On white, `most` side by side. */
export function sheetOf(pictures: readonly Picture[], edge = OF_MANY, most = ACROSS): Picture {
  const across = Math.min(most, pictures.length), cell = edge + 8, sheet = blankPicture(across * cell, Math.ceil(pictures.length / across) * cell);
  sheet.data.fill(255);
  pictures.forEach(({ data, height, width }, index) => {
    const x = index % across * cell + 4, y = Math.floor(index / across) * cell + 4;
    for (let row = 0; row < height; row += 1) sheet.data.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.width + x) * 4);
  });
  return sheet;
}

/** A fresh copy of the wish's files with everything the program made, renamed or answered: what the judge looks at. */
export async function leaveFolder(given: string, to: string, outcome: ProgramBoxOutcome | null): Promise<void> {
  if (existsSync(to)) throw new Error(`${to} is there already.`);
  // Real copies, also of links: a copied link would let the results be written into the wish itself.
  cpSync(realpathSync(given), to, { recursive: true, dereference: true });
  const results = outcome?.results ?? [], place = (name: string): string => { mkdirSync(dirname(join(to, name)), { recursive: true }); return join(to, name); };
  // Two files may change names with each other, so all of them step aside first.
  const moves = results.filter((one) => one.kind === 'move');
  moves.forEach(({ from }, index) => { renameSync(join(to, from), join(to, `.moving-${index.toString()}`)); });
  moves.forEach(({ name }, index) => { renameSync(join(to, `.moving-${index.toString()}`), place(name)); });
  for (const result of results) {
    if (result.kind === 'picture') await saveHandImage(place(result.name), result.width, result.height, result.bytes, result.quality === null ? {} : { quality: result.quality });
    else if (result.kind === 'photoshop' || result.kind === 'file') writeFileSync(place(result.name), result.bytes);
  }
  const { did = 'done', say = '', value = null } = outcome?.answer ?? {}, notes = results.flatMap((one) => (one.kind === 'photoshop' ? one.notes.map((note) => `${one.name}: ${note}`) : []));
  writeFileSync(join(to, 'reply.json'), JSON.stringify({ did, say: [say, ...notes].join('\n'), value, files: results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name])) }, null, 1));
}
export const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();
