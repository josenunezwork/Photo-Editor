/** The photos a person names, and the folder their results go to: nothing that is there already is ever changed. */
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { freeName } from '@/lib/automation/programBox/fileNames';
import { namesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { inside } from '../../../scripts/catalogue/storage';
import { LAYERED_FILE } from '../pydesk/layeredFile';
import type { Told } from './askHands';
import { Sentence } from './askWords';

/** Photos that one program takes at once, and that a writer is shown beside one question. */
export const MOST_PHOTOS = 8;
const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu;

export interface Given { readonly folder: string; readonly names: readonly string[]; /** Lies in the folder and is no photo that can be read here. */ readonly left: readonly string[]; /** The folder itself was named, and not one photo in it. */ readonly isWhole?: true; /** Named like photos, and folders or links. */ readonly passed?: readonly string[] }
/** `beside`: of what it takes, what is no photo and counts by itself, such as a logo. */
interface Takes { readonly photo: RegExp; readonly said: string; readonly beside?: RegExp }
/** `tooMany`: what to do with a folder of more than `most` photos, for the word that asks. */
export function photosIn(full: string, most = MOST_PHOTOS, tooMany = 'Put fewer into a folder, then do the others after them.', { beside, photo, said }: Takes = { photo: PHOTO, said: 'JPEG, PNG, WebP or TIFF photo' }): Given {
  if (!existsSync(full)) throw new Sentence(`There is nothing at ${full}. Look at the path after --in.`);
  if (!statSync(full).isDirectory()) {
    if (!photo.test(full)) throw new Sentence(`This file cannot be read here. Give a ${said}.`);
    return { folder: dirname(full), names: [basename(full)], left: [] };
  }
  const lying = readdirSync(full, { withFileTypes: true }).filter(({ name }) => !name.startsWith('.')), passed = lying.filter((entry) => !entry.isFile() && photo.test(entry.name)).map(({ name }) => name), all = lying.filter((entry) => entry.isFile()).map(({ name }) => name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), names = all.filter((name) => photo.test(name));
  if (!names.length) throw new Sentence(`There is no photo in ${full}. It takes ${said.replace(/ \w+$/u, '').replace(' or ', ' and ')}.`);
  const logos = names.filter((name) => beside?.test(name)).length;
  for (const [many, what] of [[names.length - logos, names.some((name) => LAYERED_FILE.test(name)) ? 'photos and layered files' : 'photos'], [logos, 'drawings']] as const) if (many > most) throw new Sentence(`There are ${many.toString()} ${what} in ${full}, and this takes ${most.toString()} at most. ${tooMany}`);
  return { folder: full, names, left: all.filter((name) => !photo.test(name)), isWhole: true, ...(passed.length ? { passed } : {}) };
}
export function tellPassed({ passed = [] }: Given, { say }: Pick<Told, 'say'>): void { if (passed.length) say(`Left out, because ${passed.length === 1 ? 'it is a folder or a link and no photo' : 'they are folders or links and no photos'}: ${namesOf(passed, 5)}.`); }

/** Why the system did not hand a file out; null where the fault is another one. */
export function whyShut(error: unknown): string | null {
  const code = error instanceof Error && 'code' in error ? error.code : null;
  return code === 'EACCES' || code === 'EPERM' ? 'This Mac does not let the command open it. Get Info in the Finder shows who may read it.' : typeof code === 'string' && /^E[A-Z]+$/u.test(code) ? `The file could not be opened (${code}).` : null;
}

/** Where a path lies, whatever of it is there yet. */
const real = (path: string): string => { try { return realpathSync.native(path); } catch { return dirname(path) === path ? path : join(real(dirname(path)), basename(path)); } };
/** Made before anything is sent, so that no paid result is left without a place. Never the folder of the photos; and where that folder itself was named, none inside it. */
export function openOut(out: string, { folder, isWhole }: Pick<Given, 'folder' | 'isWhole'>): string {
  if (existsSync(out) && !statSync(out).isDirectory()) throw new Sentence(`${out} is a file. Name a folder after --out.`);
  if (isWhole ? inside(real(folder), real(out)) : real(folder) === real(out)) throw new Sentence('The results cannot go into the folder of your photos. Name another folder after --out.');
  try { mkdirSync(out, { recursive: true }); accessSync(out, constants.W_OK); } catch (error) { throw new Sentence(`Nothing can be written to ${out}. Name another folder after --out.`, { cause: error }); }
  return out;
}

/** What was written, in the order of the results, each by the name it has in `out`: none that was there is ever written over. `desk`: a folder of this run alone. */
export async function saveResults(results: readonly ProgramBoxResult[], given: string, out: string, desk: string): Promise<{ readonly of: ProgramBoxResult; readonly name: string }[]> {
  // Loaded here: a word that saves no picture by it does not wait for it.
  const { saveHandImage } = await import('../../../scripts/hand/io'), saved: { of: ProgramBoxResult; name: string }[] = [];
  for (const [n, one] of results.entries()) {
    if (one.kind === 'layer') continue;
    let from = join(desk, n.toString(), basename(one.name));
    if (one.kind === 'picture') await saveHandImage(from, one.width, one.height, one.bytes, one.quality === null ? {} : { quality: one.quality });
    else if (one.kind === 'move') from = join(given, one.from);
    else { mkdirSync(dirname(from), { recursive: true }); writeFileSync(from, one.bytes); }
    // The very picture that lies there, as after a run that was stopped while it was looked at, gets no second name.
    const isThis = (taken: string): boolean => { try { return readFileSync(join(out, taken)).equals(readFileSync(from)); } catch { return false; } };
    if (isThis(one.name)) { saved.push({ of: one, name: one.name }); continue; }
    for (;;) {
      const name = freeName(one.name, (taken) => existsSync(join(out, taken))), to = join(out, name);
      mkdirSync(dirname(to), { recursive: true });
      // Another run may have taken the name in between.
      try { copyFileSync(from, to, constants.COPYFILE_EXCL); saved.push({ of: one, name }); break; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
  }
  return saved;
}
