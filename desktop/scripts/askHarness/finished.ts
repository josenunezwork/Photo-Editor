/** The finished pictures of a program, each with what it is compared with: what the one who looks at them is handed. */
import type { Finished } from '@/lib/automation/askLook/look';
import { turnedFrom } from '@/lib/automation/askLook/turned';
import type { ProgramBoxGiven, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';

import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { Doc } from '@/lib/automation/programBox/kit/kit';
import { bothOf, difference, drawn } from '@/lib/automation/programBox/kit/looks';
import { sheetOf, smaller } from '@/lib/automation/programBox/kit/sheet';
import { filesIn, readGiven } from './wishFolder';

/** More than these are not looked at one by one; that is said, never passed over. */
export const MOST_LOOKED_AT = 6;
const ON_SHEET = 12, EDGE = 320;

/** The kit itself, outside the box, for the looks: the runner's own code calls it, never a program. */
function openHere(read: (name: string) => ProgramBoxGiven | null, names: readonly string[]) {
  const { names: commands } = makeCommands({ names, open: null, results: [], print: () => undefined, letters: () => null, readLayer: () => Promise.reject(new Error('No picture is open.')), read: (name) => {
    const given = read(name);
    return Promise.resolve(given && 'data' in given ? { width: given.width, height: given.height, left: 0, top: 0, data: new Uint8ClampedArray(given.data) } : given && given.bytes.slice());
  } });
  return { openFile: commands.openFile as (name: string) => Promise<Doc>, readPicture: commands.readPicture as (name: string) => Promise<Picture> };
}

async function givenPicture(folder: string, name: string): Promise<Picture | null> {
  const { openFile, readPicture } = openHere((one) => readGiven(folder, one), [name]);
  try { return /\.ps[db]$/iu.test(name) ? drawn(await openFile(name)) : /\.(?:png|jpe?g|webp|tiff?)$/iu.test(name) ? await readPicture(name) : null; } catch { return null; }
}

/** `from`, `change`: the given file it comes from, and what our program measured between the two. */
export async function* finishedOf(folder: string, results: readonly ProgramBoxResult[]): AsyncGenerator<Finished & { readonly from: string | null; readonly change: string }> {
  const names = filesIn(folder), comesFrom = sourcesOf(results.map(({ name }) => name), names), sheet: Picture[] = [];
  let made = 0;
  for (const result of results) {
    if (result.kind !== 'picture' && result.kind !== 'photoshop') continue;
    if ((made += 1) > MOST_LOOKED_AT) return;
    const source = comesFrom(result.name), now = `now/${result.name}`, was = source === null ? null : `before/${source}`;
    const here = openHere((name) => (name === now ? result.kind === 'picture' ? { width: result.width, height: result.height, data: result.bytes } : { bytes: result.bytes } : readGiven(folder, source!)), [now, ...(was ? [was] : [])]);
    const { after, before, words } = await bothOf({ name: result.name, now, before: was, from: source }, here);
    if (!after) continue;
    if (!sheet.length) for (const name of names) { const one = sheet.length < ON_SHEET ? await givenPicture(folder, name) : null; if (one) sheet.push(smaller(one, EDGE)); }
    const known = [result.kind === 'photoshop' ? `What a program read in the file:${words}` : '', ...(result.kind === 'photoshop' ? result.notes : [])].filter(Boolean).join('\n');
    const turned = before && turnedFrom(before, after)?.words;
    yield { from: source, change: before ? difference(before, after).words : `${after.width.toString()}x${after.height.toString()}`, name: result.name, now: after, before, given: sheet.length > 1 || !before ? (sheet.length ? sheetOf(sheet, EDGE) : null) : null, known, ...(turned ? { turned } : {}) };
  }
}
