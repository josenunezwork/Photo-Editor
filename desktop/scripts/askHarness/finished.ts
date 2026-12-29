/** The finished pictures of a program, each with what it is compared with: what the one who looks at them is handed. */
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

import type { Finished } from '@/lib/automation/askLook/look';
import type { ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import type { Picture } from '../../src/codeBox/kit/pictures';
import { difference, pictureOf, sourceOf } from './whatCameOut';
import { asPicture, drawn, filesIn, openHere, PHOTO, readGiven, sheetOf, smaller } from './wishFolder';

/** More than these are not looked at one by one; that is said, never passed over. */
export const MOST_LOOKED_AT = 6;
const ON_SHEET = 12, EDGE = 320;

async function givenPicture(folder: string, name: string): Promise<Picture | null> {
  if (PHOTO.test(name)) { const given = readGiven(folder, name); return given && 'data' in given ? asPicture(given.width, given.height, given.data) : null; }
  if (!/\.ps[db]$/iu.test(name)) return null;
  try { return drawn(await openHere(name, () => readFileSync(join(folder, name)))); } catch { return null; }
}

/** `from`, `change`: the given file it comes from, and what our program measured between the two. */
export async function* finishedOf(folder: string, results: readonly ProgramBoxResult[]): AsyncGenerator<Finished & { readonly from: string | null; readonly change: string }> {
  const names = filesIn(folder), sheet: Picture[] = [];
  let made = 0;
  for (const result of results) {
    if (result.kind !== 'picture' && result.kind !== 'photoshop') continue;
    if ((made += 1) > MOST_LOOKED_AT) return;
    const source = sourceOf(result.name, names), { after, before, words } = await pictureOf(result, folder, source);
    if (!after) continue;
    if (!sheet.length) for (const name of names) { const one = sheet.length < ON_SHEET ? await givenPicture(folder, name) : null; if (one) sheet.push(smaller(one, EDGE)); }
    const known = [result.kind === 'photoshop' ? `What a program read in the file:${words}` : '', ...(result.kind === 'photoshop' ? result.notes : [])].filter(Boolean).join('\n');
    yield { from: source, change: before ? difference(before, after).words : `${after.width.toString()}x${after.height.toString()}`, name: result.name, now: after, before, given: sheet.length > 1 || !before ? (sheet.length ? sheetOf(sheet, EDGE) : null) : null, known };
  }
}
