/** The photos a person names, and the folder their results go to: nothing that is there already is ever changed. */
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { freeName } from '@/lib/automation/programBox/fileNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { saveHandImage } from '../../../scripts/hand/io';
import { isFolder } from '../askHarness/wishFolder';
import { Sentence } from './askWords';

export const MOST_PHOTOS = 8;
const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu;

export interface Given { readonly folder: string; readonly names: readonly string[]; /** Lies in the folder and is no photo that can be read here. */ readonly left: readonly string[] }
export function photosIn(full: string): Given {
  if (!existsSync(full)) throw new Sentence(`There is nothing at ${full}. Look at the path after --in.`);
  if (!isFolder(full)) {
    if (!PHOTO.test(full)) throw new Sentence('This file cannot be read here. Give a JPEG, PNG, WebP or TIFF photo.');
    return { folder: dirname(full), names: [basename(full)], left: [] };
  }
  const all = readdirSync(full, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), names = all.filter((name) => PHOTO.test(name));
  if (!names.length) throw new Sentence(`There is no photo in ${full}. It takes JPEG, PNG, WebP and TIFF.`);
  if (names.length > MOST_PHOTOS) throw new Sentence(`There are ${names.length.toString()} photos in ${full}, and one run takes ${MOST_PHOTOS.toString()} at most. Put fewer into a folder, then do the others after them.`);
  return { folder: full, names, left: all.filter((name) => !PHOTO.test(name)) };
}

/** Made before anything is sent, so that no paid result is left without a place. */
export function openOut(out: string, given: string): string {
  if (existsSync(out) && !statSync(out).isDirectory()) throw new Sentence(`${out} is a file. Name a folder after --out.`);
  if (existsSync(out) && realpathSync.native(out) === realpathSync.native(given)) throw new Sentence('The results cannot go into the folder of your photos. Name another folder after --out.');
  try { mkdirSync(out, { recursive: true }); accessSync(out, constants.W_OK); } catch { throw new Sentence(`Nothing can be written to ${out}. Name another folder after --out.`); }
  return out;
}

/** The paths of what was written. `desk`: a folder of this run alone. */
export async function saveResults(results: readonly ProgramBoxResult[], given: string, out: string, desk: string): Promise<string[]> {
  const saved: string[] = [];
  for (const [n, one] of results.entries()) {
    if (one.kind === 'layer') continue;
    let from = join(desk, n.toString(), basename(one.name));
    if (one.kind === 'picture') await saveHandImage(from, one.width, one.height, one.bytes, one.quality === null ? {} : { quality: one.quality });
    else if (one.kind === 'move') from = join(given, one.from);
    else { mkdirSync(dirname(from), { recursive: true }); writeFileSync(from, one.bytes); }
    for (;;) {
      const to = join(out, freeName(one.name, (name) => existsSync(join(out, name))));
      mkdirSync(dirname(to), { recursive: true });
      // Another run may have taken the name in between.
      try { copyFileSync(from, to, constants.COPYFILE_EXCL); saved.push(to); break; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
  }
  return saved;
}
