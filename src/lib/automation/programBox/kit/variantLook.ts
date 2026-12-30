/**
 * What a writer sees of many files made from one layered file. Letters, edges, places, photos and their number were checked by code
 * when they were made; what is left for its eye is whether each looks right. So the pattern is shown once, and of each file only
 * where it differs, close. Whoever doubts one asks for it large (`LARGE 3 7`, programTask.ts).
 */
import type { ProgramBoxPlace } from '@/lib/automation/programBox/programBox';
import { oneLine } from '@/lib/automation/programBox/fileNames';

import type { KitFolder } from './folder';
import type { LookTools } from './looks';
import { resize, type Picture } from './pictures';
import { largeForEyes, sheetForEyes, type ForEyes } from './sheetForEyes';

/** `now`: as handed over. A Photoshop file shows the finished picture that lies in it. */
export interface VariantRow { readonly name: string; readonly now: string; readonly places: readonly ProgramBoxPlace[] }
const MOST_LARGE = 3, KEPT = 900;

export async function showVariants({ letters, openFile, print, readPicture, savePicture }: Pick<LookTools, 'openFile' | 'print' | 'readPicture' | 'savePicture'> & Pick<KitFolder, 'letters'>, pattern: { readonly name: string; readonly now: string }, rows: readonly VariantRow[], { count = rows.length, large = [] }: { /** All that were made, when these are only some of them. */ readonly count?: number; readonly large?: readonly number[] } = {}): Promise<void> {
  const pictureOf = async (name: string): Promise<Picture> => {
    if (!/\.ps[db]$/iu.test(name)) return readPicture(name);
    const doc = await openFile(name), stored = doc.stored();
    return stored ? doc.outside(stored) : doc.draw();
  };
  const small = async ({ name, now, places }: VariantRow): Promise<ForEyes> => {
    const whole = await pictureOf(now), by = Math.min(1, KEPT / Math.max(whole.width, whole.height));
    return { name: oneLine(name), picture: by < 1 ? resize(whole, { width: Math.max(1, Math.round(whole.width * by)) }) : whole, places: places.map((one) => ({ left: one.left * by, top: one.top * by, right: one.right * by, bottom: one.bottom * by })) };
  };
  if (large.length) {
    const asked = [...new Set(large)].filter((n) => rows[n - 1]).slice(0, MOST_LARGE), some: ForEyes[] = [];
    for (const n of asked) some.push(await small(rows[n - 1]!));
    for (const one of largeForEyes(letters, some.map(({ name }) => name), some, some.map((_, n) => n + 1))) savePicture(one.picture, `${one.number.toString()} number ${asked[one.number - 1]!.toString()} large.jpg`, { quality: 90 });
    return;
  }
  const all: ForEyes[] = [];
  for (const one of rows) all.push(await small(one));
  const { names, sheets } = sheetForEyes(letters, resize(await pictureOf(pattern.now), { width: KEPT, height: KEPT, fit: 'inside' }), all), hidden = count - rows.length;
  sheets.forEach((sheet, n) => { savePicture(sheet, `${(n + 1).toString()} ${count.toString()} made from one, sheet ${(n + 1).toString()}.jpg`, { quality: 90 }); });
  print(`${count.toString()} files were made from ${oneLine(pattern.name)}, each as the names below say. Code has checked every one of them: its words letter by letter against the list, that nothing runs over an edge or lies on something else, and that it holds the photo of its row. Do not check or mend that again.
On the sheets the pattern stands first, whole. After it stands of each file only what differs from the pattern, cut out and enlarged, so words and things end at the edge of a cell because the cell ends there and not the file. The number belongs to the sheet. Look for what code cannot see: a thing cut off by its frame, a wrong photo, words that are hard to read or stand badly.
If you doubt some, answer with nothing but LARGE and up to ${MOST_LARGE.toString()} numbers, like LARGE 3 17, and you see each whole and large.
${names.map((name, n) => `${(n + 1).toString()} ${name}`).join('; ')}${hidden ? `. ${hidden.toString()} more are not on the sheets` : ''}`);
}
