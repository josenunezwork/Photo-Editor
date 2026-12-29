/** What a step made, by program: sentences, and a sheet of small pictures. */
import { onSquares, difference } from '../whatCameOut';
import { asPicture, PHOTO, readGiven, sheetOf, smaller } from '../wishFolder';
import { cut, resize, type Box, type Picture } from '../../../src/codeBox/kit/pictures';

const EDGE = 480, CLOSE = 640, MOST = 6;
export const readPicture = (folder: string, name: string): Picture => {
  const given = PHOTO.test(name) ? readGiven(folder, name) : null;
  if (!given || !('data' in given)) throw new Error(`There is no picture “${name}” in this state.`);
  return asPicture(given.width, given.height, given.data);
};

/** `made`: the new files, each with the file it was made of, when that is known. */
export function lookAt(folder: string, made: readonly { readonly name: string; readonly of: string | null }[], closer: readonly { readonly file: string; readonly box?: Box }[]): { readonly words: string; readonly pictures: Picture[] } {
  const rows: string[] = [], shown: Picture[] = [], close: Picture[] = [];
  for (const { name, of } of made) {
    if (!PHOTO.test(name)) { rows.push(`${name}: new.`); continue; }
    const now = readPicture(folder, name), before = of === null || /-mask\.png$/u.test(name) ? null : readPicture(folder, of), size = `${now.width.toString()}x${now.height.toString()}`;
    const isSeen = shown.length < MOST;
    if (isSeen) shown.push(onSquares(smaller(now, EDGE)));
    rows.push(`${name}: ${before && before.width === now.width && before.height === now.height ? `${difference(before, now).words}, compared with ${of!}` : size}${isSeen ? `; number ${shown.length.toString()} on the sheet` : ''}.`);
  }
  for (const { box, file } of closer.slice(0, 3)) {
    try {
      const whole = readPicture(folder, file), part = box ? cut(whole, box) : whole, by = Math.min(3, CLOSE / Math.max(part.width, part.height));
      close.push(onSquares(resize(part, { width: Math.max(1, Math.round(part.width * by)) })));
      rows.push(`Closer, as asked, picture ${(close.length + 1).toString()}: ${file}${box ? ` from left ${box.left.toString()}, top ${box.top.toString()} to right ${box.right.toString()}, bottom ${box.bottom.toString()}` : ''}, at ${by.toFixed(2)} times its size.`);
    } catch (error) { rows.push(`${file} cannot be shown: ${error instanceof Error ? error.message : ''}`); }
  }
  return { words: rows.join('\n'), pictures: [...(shown.length ? [shown.length === 1 ? shown[0]! : sheetOf(shown, EDGE, 3)] : []), ...close] };
}
