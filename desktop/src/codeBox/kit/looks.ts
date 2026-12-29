/**
 * What a writer sees: the files it is handed, before it writes, and what its program made of them. Both run in the closed box
 * like any program, called by the app and by the runner that measures models (src/lib/automation/program/programLook.ts), so
 * that a measured writer sees what a person's own writer sees. `PAGE.md` does not name them.
 */
import type { Doc } from './kit';
import { blankPicture, cut, fill, resize, type Box, type Picture } from './pictures';

/** What came out of a program, by the names it is handed over with: the result, and what it was made of. */
export interface CameOutRow { readonly name: string; readonly now: string; readonly before: string | null; readonly from: string | null; /** New layers of the open picture, whose size `of` is: all of them lie on `before`. */ readonly layers?: readonly { readonly now: string; readonly left: number; readonly top: number; readonly width: number }[]; readonly of?: number }

export interface LookTools {
  readonly names: readonly string[];
  readonly openFile: (name: string) => Promise<Doc>;
  readonly readPicture: (name: string) => Promise<Picture>;
  readonly readText: (name: string) => Promise<string>;
  readonly print: (line: string) => void;
  readonly savePicture: (picture: Picture, name: string, how: { quality: number }) => void;
}

/** The one picture a look gives back. */
export const SEEN = 'what the writer sees.jpg';
const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu, PHOTOSHOP = /\.ps[db]$/iu;
const ONE_PHOTO = 640, OF_MANY = 320, ACROSS = 4, MOST_PHOTOS = 12, MOST_WORDS = 7_000, MOST_SHOWN = 6, MOST_LINES = 24, UNSEEN = 2;
const SHOW = { show: ['place', 'text', 'fonts', 'color', 'look', 'effects'] } as const;

const sizeOf = ({ height, width }: Picture): string => `${width.toString()}x${height.toString()}`;
const smaller = (picture: Picture, edge: number): Picture => resize(picture, { width: Math.min(edge, picture.width), height: Math.min(edge, picture.height) });
/** The finished picture, or null when the kit cannot draw it. */
function drawn(doc: Doc): Picture | null { try { return doc.draw(); } catch { return null; } }

/** `ground` where a picture is clear. */
function over(picture: Picture, ground: (x: number, y: number) => number): Picture {
  const out = blankPicture(picture.width, picture.height);
  for (let at = 0; at < out.data.length; at += 4) {
    const light = ground(at / 4 % picture.width, Math.floor(at / 4 / picture.width)), a = picture.data[at + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) out.data[at + channel] = picture.data[at + channel]! * a + light * (1 - a);
    out.data[at + 3] = 255;
  }
  return out;
}
/** Light squares where a picture is clear, as everywhere in the app. */
const onSquares = (picture: Picture): Picture => over(picture, (x, y) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 214 : 240));

/** On white, `most` side by side. */
function sheetOf(pictures: readonly Picture[], edge = OF_MANY, most = ACROSS): Picture {
  const across = Math.min(most, pictures.length), cell = edge + 8, sheet = fill(across * cell, Math.ceil(pictures.length / across) * cell, '#ffffff');
  pictures.forEach((picture, index) => {
    const { data, height, width } = over(picture, () => 255), x = index % across * cell + 4, y = Math.floor(index / across) * cell + 4;
    for (let row = 0; row < height; row += 1) sheet.data.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.width + x) * 4);
  });
  return sheet;
}
const why = (error: unknown): string => (error instanceof Error ? error.message : 'cannot be read');

/** One picture at 640 pixels, or up to twelve on one sheet, Photoshop files as they show; of these the short list of layers, too; of other files their first lines. */
export async function showGiven({ names, openFile, print, readPicture, readText, savePicture }: LookTools): Promise<void> {
  const isAlone = names.filter((name) => PHOTO.test(name) || PHOTOSHOP.test(name)).length === 1, small: Picture[] = [];
  /** Puts a picture on the sheet, while there is room, and says where it is. */
  const see = (picture: Picture): string => {
    if (small.length >= MOST_PHOTOS) return '';
    small.push(smaller(picture, isAlone ? ONE_PHOTO : OF_MANY));
    return isAlone ? '' : `, number ${small.length.toString()} on the sheet`;
  };
  for (const name of names.filter((one) => PHOTO.test(one))) {
    try { const photo = await readPicture(name); print(`${name}: photo, ${sizeOf(photo)}${see(photo)}`); } catch { print(`${name}: cannot be read`); }
  }
  let left = MOST_WORDS;
  const say = (name: string, words: string): void => { if (words.length > left) print(`${name}: not shown here`); else { print(`${name}:\n${words}`); left -= words.length; } };
  for (const name of names.filter((one) => !PHOTO.test(one))) {
    try {
      if (!PHOTOSHOP.test(name)) { say(name, (await readText(name)).split('\n').slice(0, 5).join('\n').slice(0, 1_000)); continue; }
      const doc = await openFile(name), shown = drawn(doc);
      say(`${name}${shown ? see(shown) : ''}`, doc.list({ show: ['place', 'text', 'color', 'look', 'effects'] }));
    } catch (error) { print(`${name}: ${why(error)}`); }
  }
  if (small.length) savePicture(small.length > 1 ? sheetOf(small) : over(small[0]!, () => 255), SEEN, { quality: 88 });
}

interface Difference { readonly words: string; /** Where, when it is a small part of the picture. */ readonly part: Box | null }
function difference(before: Picture, after: Picture): Difference {
  const { height, width } = after, size = sizeOf(after);
  if (before.width !== width || before.height !== height) return { words: `${size}, before ${sizeOf(before)}`, part: null };
  let left = width, top = height, right = 0, bottom = 0, count = 0, most = 0;
  for (let at = 0; at < after.data.length; at += 4) {
    let by = 0;
    for (let channel = 0; channel < 4; channel += 1) by = Math.max(by, Math.abs(before.data[at + channel]! - after.data[at + channel]!));
    most = Math.max(most, by);
    if (by <= UNSEEN) continue;
    const x = at / 4 % width, y = Math.floor(at / 4 / width);
    count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!count) return { words: `${size}, the picture ${most ? `looks the same (no value differs by more than ${most.toString()} of 255)` : 'is the same, pixel for pixel'}`, part: null };
  const share = count / width / height * 100, room = Math.max(16, Math.round(Math.max(right - left, bottom - top) * 0.6));
  const part = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
  return {
    words: `${size}, ${share < 0.1 ? 'less than 0.1' : share.toFixed(1)} % of the pixels changed, by up to ${most.toString()} of 255, all inside left ${left.toString()}, top ${top.toString()}, right ${right.toString()}, bottom ${bottom.toString()}`,
    part: (part.right - part.left) * (part.bottom - part.top) < width * height * 0.3 ? part : null,
  };
}

/** Lines of two layer lists that are only in one of them. */
function layersThatDiffer(before: string, after: string): string {
  const left = before.split('\n'), fresh: string[] = [];
  for (const line of after.split('\n')) { const at = left.indexOf(line); if (at < 0) fresh.push(`+ ${line}`); else left.splice(at, 1); }
  const lines = [...left.map((line) => `- ${line}`), ...fresh];
  return lines.length ? `\n${lines.slice(0, MOST_LINES).join('\n')}${lines.length > MOST_LINES ? `\n(${(lines.length - MOST_LINES).toString()} more lines)` : ''}` : ' no layer changed';
}

async function bothOf({ before, layers, now, of }: CameOutRow, { openFile, readPicture }: LookTools): Promise<{ words: string; before: Picture | null; after: Picture | null }> {
  if (layers) {
    const under = before === null ? null : await readPicture(before);
    if (!under || !of) return { words: '', before: null, after: null };
    const by = under.width / of, doc = await openFile(before!);
    for (const { left, now: name, top, width } of layers) {
      const picture = await readPicture(name);
      doc.add(resize(picture, { width: Math.max(1, Math.round(width * by)) }), { name: 'New', left: Math.round(left * by), top: Math.round(top * by) });
    }
    return { words: '', before: under, after: drawn(doc) };
  }
  if (!PHOTOSHOP.test(now)) return { words: '', before: before === null ? null : await readPicture(before), after: await readPicture(now) };
  const doc = await openFile(now), old = before === null ? null : await openFile(before), after = drawn(doc);
  return { words: `${old ? ` layers before (-) and now (+):${layersThatDiffer(old.list(SHOW), doc.list(SHOW))}` : ` layers:\n${doc.list(SHOW)}`}${after ? '' : '\nIt cannot be drawn here.'}`, before: old && drawn(old), after };
}

/** What a program made, compared with what was given by program and not by the writer's word: sentences, and one sheet of small pictures. */
export async function showCameOut(tools: LookTools, rows: readonly CameOutRow[]): Promise<void> {
  const shown: Picture[][] = [], alone = rows.length === 1, edge = alone ? 560 : 300;
  for (const row of rows) {
    try {
      const { after, before, words } = await bothOf(row, tools), change = before && after ? difference(before, after) : null;
      let seen = '';
      if (after && shown.length < MOST_SHOWN) {
        const close = (picture: Picture): Picture => { const part = cut(picture, change!.part!), by = Math.min(4, edge / Math.max(part.width, part.height)); return onSquares(resize(part, { width: Math.max(1, Math.round(part.width * by)) })); };
        shown.push([...(before ? [onSquares(smaller(before, edge))] : []), onSquares(smaller(after, edge)), ...(change?.part ? [close(before!), close(after)] : [])]);
        seen = ` On the sheet: ${before ? 'before, now' : 'now'}${change?.part ? ', then the changed part of both, close' : ''}.`;
      }
      tools.print(`${row.name}, new${row.from === null ? '' : `, from ${row.from}`}: ${change ? change.words : after ? sizeOf(after) : ''}.${seen}${words}`);
    } catch (error) { tools.print(`${row.name}, new: ${why(error)}`); }
  }
  const across = Math.max(...shown.map(({ length }) => length), 0), wide = alone ? 2 : across > 2 ? 4 : Math.max(1, across), blank = blankPicture(1, 1);
  // Several results: each begins a row of its own, unless all of them are single pictures.
  const cells = alone || across === 1 ? shown.flat() : shown.flatMap((row) => [...row, ...Array.from({ length: wide - row.length }, () => blank)]);
  if (cells.length) tools.savePicture(sheetOf(cells, edge, across === 1 && !alone ? 4 : wide), SEEN, { quality: 88 });
}
