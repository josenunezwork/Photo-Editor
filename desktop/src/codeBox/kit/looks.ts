/**
 * What a writer sees: the files it is handed, before it writes, and what its program made of them. Both run in the closed box
 * like any program, called by the app and by the runner that measures models (src/lib/automation/program/programLook.ts), so
 * that a measured writer sees what a person's own writer sees. `PAGE.md` does not name them.
 */
import { PROGRAM_BOX_LIMITS } from '../../../../src/lib/automation/generalImage/capability/programBox';
import { beginningOf } from '../../../../src/lib/automation/program/seenWords';
import type { Doc } from './kit';
import { signsInFile, signsInWords, type Signs } from './signs';
import { isScene, numbered, things, thingsInWords } from './things';
import { blankPicture, cut, fill, resize, type Box, type Picture } from './pictures';

/** What came out of a program, by the names it is handed over with: the result, and what it was made of. */
export interface CameOutRow { readonly name: string; readonly now: string; readonly before: string | null; readonly from: string | null; /** The given Photoshop file it is, byte for byte. */ readonly same?: string | null; /** New layers of the open picture, whose size `of` is: all of them lie on `before`. */ readonly layers?: readonly { readonly now: string; readonly left: number; readonly top: number; readonly width: number }[]; readonly of?: number }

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
const ONE_PHOTO = 640, OF_MANY = 320, ACROSS = 4, MOST_PHOTOS = 40, MOST_SHOWN = 6, MOST_LINES = 24, UNSEEN = 2;
/** More photos than a sheet of large ones holds are shown smaller, so that none goes unseen. */
const ON_A_LARGE_SHEET = 12, OF_VERY_MANY = 192, ACROSS_MANY = 5;
/** Letters of a whole look: the box prints no more, and its own sentence about that needs some. */
const MOST_WORDS = PROGRAM_BOX_LIMITS.printedLength - 300;
const SHOW = { show: ['place', 'text', 'fonts', 'color', 'look', 'effects'] } as const;

const sizeOf = ({ height, width }: Picture): string => `${width.toString()}x${height.toString()}`;
export const smaller = (picture: Picture, edge: number): Picture => resize(picture, { width: Math.min(edge, picture.width), height: Math.min(edge, picture.height) });
/** The finished picture, or null when the kit cannot draw it. */
export function drawn(doc: Doc): Picture | null { try { return doc.draw(); } catch { return null; } }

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
export function sheetOf(pictures: readonly Picture[], edge = OF_MANY, most = ACROSS): Picture {
  const across = Math.min(most, pictures.length), cell = edge + 8, sheet = fill(across * cell, Math.ceil(pictures.length / across) * cell, '#ffffff');
  pictures.forEach((picture, index) => {
    const { data, height, width } = over(picture, () => 255), x = index % across * cell + 4, y = Math.floor(index / across) * cell + 4;
    for (let row = 0; row < height; row += 1) sheet.data.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.width + x) * 4);
  });
  return sheet;
}
const endingOf = (name: string): string => /\.[^./]+$/u.exec(name)?.[0].toLowerCase() ?? '';
const why = (error: unknown): string => (error instanceof Error ? error.message : 'cannot be read');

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

/** One picture at 640 pixels, or up to forty on one sheet, Photoshop files as they show; of these the short list of layers, too; of other files their first lines. */
export async function showGiven({ names, openFile, print, readPicture, readText, savePicture }: LookTools): Promise<void> {
  const pictures = names.filter((name) => PHOTO.test(name) || PHOTOSHOP.test(name)).length, isAlone = pictures === 1, isMany = pictures > ON_A_LARGE_SHEET, small: Picture[] = [];
  let left = MOST_WORDS;
  const tell = (line: string): void => { print(line); left -= line.length + 1; };
  /** Puts a picture on the sheet, while there is room, and says where it is. */
  const see = (picture: Picture): string => {
    if (small.length >= MOST_PHOTOS) return ', not on the sheet: look at it with a program that saves a small copy and gives no answer';
    small.push(smaller(picture, isAlone ? ONE_PHOTO : isMany ? OF_VERY_MANY : OF_MANY));
    return isAlone ? '' : `, number ${small.length.toString()} on the sheet`;
  };
  for (const name of names.filter((one) => PHOTO.test(one))) {
    try {
      const photo = await readPicture(name), size = `${name}: photo, ${sizeOf(photo)}`;
      if (isAlone) { const seen = withThings(photo); small.push(seen.picture); tell(`${size}${seen.words}`); } else tell(`${size}${see(photo)}`);
    } catch { tell(`${name}: cannot be read`); }
  }
  /** While there is room its words, then a beginning of them, then only that it is there and how to read it. */
  const say = (name: string, words: string, whole: string): void => {
    const room = left - name.length - 100, shown = words.length <= room ? words : room > 200 ? `${words.slice(0, room)}\n(cut off here for want of room; ${whole} gives all)` : '';
    tell(shown ? `${name}:\n${shown}` : `${name}: not shown here for want of room; ${whole} gives all`);
  };
  for (const name of names.filter((one) => !PHOTO.test(one))) {
    try {
      if (!PHOTOSHOP.test(name)) { say(name, beginningOf(await readText(name)), 'readText'); continue; }
      const doc = await openFile(name), shown = drawn(doc);
      say(`${name}${shown ? see(shown) : ''}`, doc.list({ show: ['place', 'text', 'color', 'look', 'effects'] }), 'openFile and doc.list');
    } catch (error) { tell(`${name}: ${why(error)}`); }
  }
  if (small.length) savePicture(small.length > 1 ? isMany ? sheetOf(small, OF_VERY_MANY, ACROSS_MANY) : sheetOf(small) : over(small[0]!, () => 255), SEEN, { quality: 88 });
}

/** Said when little of a picture is painted: small in the sheet, an empty one looks like a finished one. */
function clearShare({ data }: Picture): string {
  let clear = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 8) clear += 1;
  const share = clear / (data.length / 4);
  return share > 0.6 ? `, ${Math.floor(share * 100).toString()} % of it is clear and empty` : '';
}
interface Difference { readonly isSame: boolean; readonly words: string; /** Where, when it is a small part of the picture. */ readonly part: Box | null }
export function difference(before: Picture, after: Picture): Difference {
  const { height, width } = after, size = sizeOf(after);
  if (before.width !== width || before.height !== height) return { isSame: false, words: `${size}, before ${sizeOf(before)}`, part: null };
  let left = width, top = height, right = 0, bottom = 0, count = 0, most = 0;
  for (let at = 0; at < after.data.length; at += 4) {
    let by = 0;
    for (let channel = 0; channel < 4; channel += 1) by = Math.max(by, Math.abs(before.data[at + channel]! - after.data[at + channel]!));
    most = Math.max(most, by);
    if (by <= UNSEEN) continue;
    const x = at / 4 % width, y = Math.floor(at / 4 / width);
    count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!count) return { isSame: true, words: `${size}, the picture ${most ? `looks the same (no value differs by more than ${most.toString()} of 255)` : 'is the same, pixel for pixel'}`, part: null };
  const share = count / width / height * 100, room = Math.max(16, Math.round(Math.max(right - left, bottom - top) * 0.6));
  const part = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
  return {
    isSame: false,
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

export async function bothOf({ before, layers, name: made, now, of }: CameOutRow, { openFile, readPicture }: Pick<LookTools, 'openFile' | 'readPicture'>): Promise<{ words: string; before: Picture | null; after: Picture | null; signs?: string[] }> {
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
  return { words: `${old ? ` layers before (-) and now (+):${layersThatDiffer(old.list(SHOW), doc.list(SHOW))}` : ` layers:\n${doc.list(SHOW)}`}${after ? '' : '\nIt cannot be drawn here.'}`, before: old && drawn(old), after, signs: signsInFile(made, old, doc) };
}

/** What a program made, compared with what was given by program and not by the writer's word: sentences, and one sheet of small pictures. Signs come last and are never cut off. */
export async function showCameOut(tools: LookTools, rows: readonly CameOutRow[]): Promise<void> {
  const shown: Picture[][] = [], alone = rows.length === 1, edge = alone ? 560 : 300, lines: string[] = [], same: Signs['same'][number][] = [], inFiles: string[] = [];
  for (const row of rows) {
    try {
      const { after, before, signs = [], words } = await bothOf(row, tools), change = before && after ? difference(before, after) : null;
      const from = row.same ?? (!row.layers && row.from !== null && !PHOTOSHOP.test(row.name) && change?.isSame && endingOf(row.from) === endingOf(row.name) ? row.from : null);
      if (from) same.push({ name: row.name, from });
      inFiles.push(...signs);
      let seen = '';
      if (after && shown.length < MOST_SHOWN) {
        const close = (picture: Picture): Picture => { const part = cut(picture, change!.part!), by = Math.min(4, edge / Math.max(part.width, part.height)); return onSquares(resize(part, { width: Math.max(1, Math.round(part.width * by)) })); };
        shown.push([...(before ? [onSquares(smaller(before, edge))] : []), onSquares(smaller(after, edge)), ...(change?.part ? [close(before!), close(after)] : [])]);
        seen = ` On the sheet: ${before ? 'before, now' : 'now'}${change?.part ? ', then the changed part of both, close' : ''}.`;
      }
      lines.push(`${row.name}, new${row.from === null ? '' : `, from ${row.from}`}: ${change ? change.words : after ? sizeOf(after) : ''}${after && !row.layers ? clearShare(after) : ''}.${seen}${words}`);
    } catch (error) { lines.push(`${row.name}, new: ${why(error)}`); }
  }
  if (shown.length && shown.length < rows.length) lines.unshift(`On the sheet are the first ${shown.length.toString()} pictures; for others, look with a program that saves a small sheet of them and gives no answer.`);
  const signs = same.length || inFiles.length ? signsInWords({ same, made: rows.filter(({ layers }) => !layers).length, inFiles }).slice(0, MOST_WORDS / 2) : '';
  let left = MOST_WORDS - signs.length, told = 0;
  for (const line of lines) { if (line.length >= left) break; tools.print(line); left -= line.length + 1; told += 1; }
  if (told < lines.length) tools.print(`(${(lines.length - told).toString()} more are not told of here for want of room)`);
  if (signs) tools.print(signs);
  const across = Math.max(...shown.map(({ length }) => length), 0), wide = alone ? 2 : across > 2 ? 4 : Math.max(1, across), blank = blankPicture(1, 1);
  // Several results: each begins a row of its own, unless all of them are single pictures.
  const cells = alone || across === 1 ? shown.flat() : shown.flatMap((row) => [...row, ...Array.from({ length: wide - row.length }, () => blank)]);
  if (cells.length) tools.savePicture(sheetOf(cells, edge, across === 1 && !alone ? 4 : wide), SEEN, { quality: 88 });
}
