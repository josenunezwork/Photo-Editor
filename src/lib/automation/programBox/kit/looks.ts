/**
 * What a writer sees: the files it is handed, before it writes, and what its program made of them. Both run in the closed box
 * like any program, called by the app and by the runner that measures models (src/lib/automation/program/programLook.ts), so
 * that a measured writer sees what a person's own writer sees. `PAGE.md` does not name them.
 */
import { dimensionText } from '@/lib/shell/copyFormat';
import { PROGRAM_BOX_LIMITS, type Front } from '@/lib/automation/programBox/programBox';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { seenEdge, toSeen } from '@/lib/automation/programBox/seenUnit';
import { asData, beginningOf } from '@/lib/automation/programBox/seenWords';
import { groupsOf, isList, isPicture, MANY, MOST_SEEN, namesOf, numbersFor, ON_A_SHEET, photoAlone } from '@/lib/automation/programBox/manyNames';
import { OLD_WORDS, type Doc } from './kit';
import { numberedSheets, oddInTable, smallOf, spread, type Numbered } from './many';
import { signsInFile, signsInWords, type Signs } from './signs';
import { isScene, numbered, things, thingsInWords } from './things';
import { blankPicture, cut, resize, type Box, type Picture } from './pictures';
import { onGround, over, sheetOf, smaller } from './sheet';

/** What came out of a program, by the names it is handed over with: the result, and what it was made of. */
export interface CameOutRow { readonly name: string; readonly now: string; readonly before: string | null; readonly from: string | null; /** The given Photoshop file it is, byte for byte. */ readonly same?: string | null; /** New layers of the open picture, whose size `of` is: all of them lie on `before`. */ readonly layers?: readonly { readonly now: string; readonly left: number; readonly top: number; readonly width: number; readonly opacity: number; readonly blendMode: string }[]; readonly of?: number; /** What the kit says of this copy, for the person. */ readonly notes?: readonly string[]; /** A program saved it only to look at it. */ readonly isLook?: boolean }
/** Pictures that went into a folder, with the numbers they had on the first sheets. */
export interface FolderRow { readonly folder: string; readonly photos: readonly { readonly number: string; readonly now: string }[] }

export interface LookTools {
  readonly names: readonly string[];
  readonly openFile: (name: string) => Promise<Doc>;
  readonly readPicture: (name: string) => Promise<Picture>;
  readonly readText: (name: string) => Promise<string>;
  readonly print: (line: string) => void;
  readonly savePicture: (picture: Picture, name: string, how: { quality: number }) => void;
  /** For the names of many files: more than the box prints. */
  readonly saveFile: (text: string, name: string) => void;
}

/** A sheet of a look, by its place and what it shows; `programLook.ts` reads both out of the name. */
const sheetName = (at: number, shows = ''): string => `${at.toString()} ${shows.replace(/[\\/:<>|?*".]+/gu, ' ').slice(0, 80)}.jpg`;
const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu, PHOTOSHOP = /\.ps[db]$/iu;
const ONE_PHOTO = seenEdge(3), MOST_ALONE = 8, OF_MANY = 448, ONE_RESULT = 400, OF_SOME = 256, MOST_SHOWN = 6, MOST_LINES = 24, UNSEEN = 2;
/** Of many results so many are told and shown one by one; a sheet that a program made to look at is shown as large as `LOOK`. */
const ONE_BY_ONE = 3, LOOK = 1000;
/** Letters of a look at many files, their names and all the rest: a whole question has 24,000. */
const MOST_OF_MANY = 10_000;
/** Letters of a whole look: the box prints no more, and its own sentence about that needs some. */
const MOST_WORDS = PROGRAM_BOX_LIMITS.printedLength - 300;
const SHOW = { show: ['place', 'text', 'fonts', 'color', 'look', 'effects'] } as const;

const sizeOf = ({ height, width }: Picture): string => dimensionText(width, height, '');
/** The finished picture, or null when the kit cannot draw it. */
export function drawn(doc: Doc): Picture | null { try { return doc.draw(); } catch { return null; } }

/** Light squares where a picture is clear, as everywhere in the app. */
const onSquares = (picture: Picture): Picture => over(picture, (x, y) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 214 : 240));

const endingOf = (name: string): string => /\.[^./]+$/u.exec(name)?.[0].toLowerCase() ?? '';
const why = (error: unknown): string => (error instanceof Error ? error.message : 'cannot be read');

/** So much of it is clear that it is no photo. */
const CLEAR = 0.05, isClear = ({ data }: Picture): boolean => { let clear = 0; for (let at = 3; at < data.length; at += 4) clear += Number(data[at]! < 20); return clear * 4 >= data.length * CLEAR; };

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

/** A list as the writer sees it; of one that is cut off also its odd rows, which nobody would look for. */
const listOf = (text: string): string => { const words = beginningOf(text), odd = words === text.trimEnd() ? null : oddInTable(text); return odd ? `${words}\n${odd}` : words; };
const LAYERS = { show: ['place', 'text', 'color', 'look', 'effects'] } as const;
/** All that is told of a file whose kind the card over the button does not name (`sentWords`). */
const NO_LIST = 'no picture and no list, so nothing of it is shown here; if it holds words, readText gives them';

/** One picture at 640 pixels, or up to twelve on one sheet, Photoshop files as they show; of these the short list of layers, too; of other files their first lines. Of more than twelve: `showMany`. `each`: a picture of its own for each of a few, as large as a writer of `front` is shown a photo, so that places can be read off it. */
export async function showGiven(tools: LookTools, { each = false, front = 3 }: { readonly each?: boolean; readonly front?: Front } = {}): Promise<void> {
  const { names, openFile, print, readPicture, readText, savePicture } = tools, pictures = names.filter(isPicture).length, isAlone = pictures === 1, isEach = each && pictures <= MOST_ALONE, small: Picture[] = [];
  if (pictures > MANY) return showMany(tools);
  const { say, tell } = teller(print, MOST_WORDS);
  /** Puts a picture on the sheet and says where it is. */
  const see = (picture: Picture): string => {
    small.push(smaller(picture, isEach ? seenEdge(front) : isAlone ? ONE_PHOTO : OF_MANY));
    return isEach ? `, picture ${small.length.toString()} beside this text` : isAlone ? '' : `, number ${small.length.toString()} on the sheet`;
  };
  for (const name of names.filter((one) => PHOTO.test(one))) {
    try {
      const photo = await readPicture(name), kind = `${oneLine(name)}: ${isClear(photo) ? 'a logo or a cut out thing, clear around it' : 'photo'}`, size = `${kind}, ${sizeOf(photo)}`;
      if (isEach) { small.push(smaller(photo, seenEdge(front))); tell(`${kind}, picture ${small.length.toString()} beside this text, ${sizeOf(small.at(-1)!)} as you see it there; ${front === 4 ? 'a place on a line counts the' : 'places for `seen` are'} pixels of that. The file itself is ${sizeOf(photo)}`); continue; }
      if (name === photoAlone(names)) { const seen = withThings(photo); small.push(seen.picture); tell(`${size}${seen.words}`); } else tell(`${size}${see(photo)}`);
    } catch { tell(`${oneLine(name)}: cannot be read`); }
  }
  for (const name of names.filter((one) => !PHOTO.test(one))) {
    try {
      if (isList(name)) { say(oneLine(name), listOf(await readText(name)), 'readText'); continue; }
      if (!PHOTOSHOP.test(name)) { tell(`${oneLine(name)}: ${NO_LIST}`); continue; }
      const doc = await openFile(name), shown = drawn(doc);
      say(`${oneLine(name)}${shown ? see(shown) : ''}`, doc.list(LAYERS), 'openFile and doc.list');
    } catch (error) { tell(`${oneLine(name)}: ${why(error)}`); }
  }
  if (isEach) small.forEach((one, n) => { savePicture(onGround(one), sheetName(n + 1), { quality: 90 }); });
  else if (small.length) savePicture(small.length > 1 ? sheetOf(small, OF_MANY) : onGround(small[0]!), sheetName(1), { quality: 88 });
}

/** `say`: while there is room its words, then a beginning of them, then only that it is there and how to read it. */
function teller(print: (line: string) => void, most: number): { readonly tell: (line: string) => void; readonly say: (name: string, words: string, whole: string) => void } {
  let left = most;
  // Names and lists of the person stand at the beginning of a line: none is a heading or a sign of ours.
  const tell = (line: string): void => { print(asData(line)); left -= line.length + 1; };
  return { tell, say: (name, words, whole) => {
    const room = left - name.length - 100, shown = words.length <= room ? words : room > 200 ? `${words.slice(0, room)}\n(cut off here for want of room; ${whole} gives all)` : '';
    tell(shown ? `${name}:\n${shown}` : `${name}: not shown here for want of room; ${whole} gives all`);
  } };
}

/** Every picture small, on sheets of forty, with its number; Photoshop files with the same layers as a group, the odd ones by name. */
async function showMany({ names, openFile, print, readPicture, readText, saveFile, savePicture }: LookTools): Promise<void> {
  const small: Numbered[] = [], unseen: string[] = [], listed: string[] = [], troubles: string[] = [], lists: [string, string][] = [], docs: { readonly name: string; readonly layers: string; readonly words: string }[] = [], { areOwn, of } = numbersFor(names);
  const see = (picture: Picture | null, name: string, size: string): void => {
    const number = of.get(name)!;
    if (picture && small.length < MOST_SEEN) small.push({ number, picture: smallOf(picture) }); else unseen.push(name);
    listed.push(`${number} ${oneLine(name)} ${size}`);
  };
  for (const name of names) {
    try {
      if (PHOTO.test(name)) { const photo = await readPicture(name); see(photo, name, sizeOf(photo)); }
      else if (PHOTOSHOP.test(name)) {
        const doc = await openFile(name);
        docs.push({ name, layers: doc.all().map(({ kind, name: called, path }) => `${path} ${called} ${kind}`).join('\n'), words: doc.list(LAYERS) });
        see(drawn(doc), name, dimensionText(doc.width, doc.height, ''));
      } else if (isList(name)) lists.push([oneLine(name), listOf(await readText(name))]); else troubles.push(`${oneLine(name)}: ${NO_LIST}`);
    } catch (error) { troubles.push(`${oneLine(name)}: ${PHOTO.test(name) ? 'cannot be read' : why(error)}`); }
  }
  let told = 0, letters = 0;
  while (told < listed.length && letters + listed[told]!.length < MOST_OF_MANY * 0.7) { letters += listed[told]!.length + 1; told += 1; }
  const head = `Each picture has its number in its upper left corner. ${areOwn ? 'It is the number in the name of its file' : 'It is its place in `files`: picture 12 is files[11]. The person does not know these numbers: `say` and `value` give the names of the files'}. Where a picture leaves you in doubt, decide, and name it in \`say\`: nobody looks through all of them again. Number, name, size:\n${listed.slice(0, told).join('\n')}${told < listed.length ? `\n(${(listed.length - told).toString()} more; \`files\` and fileFacts give all)` : ''}`;
  saveFile(head, 'names.txt');
  const { say, tell } = teller(print, Math.min(MOST_WORDS, MOST_OF_MANY - head.length));
  if (unseen.length) tell(`On no sheet, so you have not seen them (${unseen.length.toString()}): ${namesOf(unseen, 20)}. Look at them with a program that saves a sheet of them and gives no answer.`);
  if (troubles.length) tell(troubles.length > 20 ? `${troubles.slice(0, 20).join('\n')}\n(${(troubles.length - 20).toString()} more cannot be read)` : troubles.join('\n'));
  for (const [name, words] of lists) say(name, words, 'readText');
  // While there is room each is shown: words that differ from file to file are what a wish is about.
  const fits = docs.reduce((sum, { words }) => sum + words.length, 0) <= MOST_WORDS / 2;
  for (const [, some] of groupsOf(docs, ({ layers, name }) => (fits ? name : layers))) say(oneLine(some[0]!.name), `${some[0]!.words}${some.length > 1 ? `\nLayers of the same names and kinds, with words, places and looks of their own, in ${(some.length - 1).toString()} more: ${namesOf(some.slice(1).map(({ name }) => name))}` : ''}`, 'openFile and doc.list');
  numberedSheets(small, sheetOf).forEach((sheet, index) => { savePicture(sheet, sheetName(index + 1), { quality: 88 }); });
}

/** Said when little of a picture is painted: small in the sheet, an empty one looks like a finished one. */
function clearPart({ data }: Picture): number {
  let clear = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 8) clear += 1;
  return clear / (data.length / 4);
}
function clearShare(picture: Picture): string {
  const share = clearPart(picture);
  return share > 0.6 ? `, ${Math.floor(share * 100).toString()} % of it is clear and empty` : '';
}
interface Difference { readonly isSame: boolean; readonly words: string; /** Where, when it is a small part of the picture. */ readonly part: Box | null }
export function difference(before: Picture, after: Picture): Difference {
  const { height, width } = after, size = sizeOf(after);
  if (before.width !== width || before.height !== height) return { isSame: false, words: `${size}, before ${sizeOf(before)}`, part: null };
  let left = width, top = height, right = 0, bottom = 0, count = 0, most = 0;
  const { data: old } = before, { data: now } = after;
  for (let at = 0; at < now.length; at += 4) {
    const by = Math.max(Math.abs(old[at]! - now[at]!), Math.abs(old[at + 1]! - now[at + 1]!), Math.abs(old[at + 2]! - now[at + 2]!), Math.abs(old[at + 3]! - now[at + 3]!));
    if (by > most) most = by;
    if (by <= UNSEEN) continue;
    const x = at / 4 % width, y = Math.floor(at / 4 / width);
    count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!count) return { isSame: true, words: `${size}, the picture ${most ? `looks the same (no value differs by more than ${most.toString()} of 255)` : 'is the same, pixel for pixel'}`, part: null };
  const share = count / width / height * 100, room = Math.max(16, Math.round(Math.max(right - left, bottom - top) * 0.6));
  const part = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) }, [l, t, r, b] = toSeen([left, top, right, bottom], after, 'own') as [number, number, number, number];
  return {
    isSame: false,
    words: `${size}, ${share < 0.1 ? 'less than 0.1' : share.toFixed(1)} % of the pixels changed, by up to ${most.toString()} of 255, all inside left ${l.toString()}, top ${t.toString()}, right ${r.toString()}, bottom ${b.toString()}`,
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
    for (const { blendMode, left, now: name, opacity, top, width } of layers) {
      const picture = await readPicture(name), layer = doc.add(resize(picture, { width: Math.max(1, Math.round(width * by)) }), { name: 'New', left: Math.round(left * by), top: Math.round(top * by) });
      Object.assign(layer, { opacity, blendMode });
    }
    return { words: '', before: under, after: drawn(doc) };
  }
  if (!PHOTOSHOP.test(now)) return { words: '', before: before === null ? null : await readPicture(before), after: await readPicture(now) };
  const doc = await openFile(now), old = before === null ? null : await openFile(before), after = drawn(doc);
  return { words: `${old ? ` layers before (-) and now (+):${layersThatDiffer(old.list(SHOW), doc.list(SHOW))}` : ` layers:\n${doc.list(SHOW)}`}${after ? '' : '\nIt cannot be drawn here.'}`, before: old && drawn(old), after, signs: signsInFile(made, old, doc) };
}

/** Its writer must not take the old picture of a text for a mistake, and put a picture in the place of the words. */
function onlyInPhotoshop(notes: readonly string[]): string {
  const layers = notes.flatMap((note) => (note.endsWith(OLD_WORDS) ? [note.slice(0, -OLD_WORDS.length)] : []));
  return layers.length ? `\nThe new words of ${namesOf(layers)} are in the file, but only Photoshop can draw them: until it opens the file, the picture shows the old ones. That is as it should be, and the person is told. Leave them as text; a picture of words in their place would be a mistake.` : '';
}

/** Layers of the open picture stay where they are, and each is as large as the canvas: moved as a whole, one lies beside it, and the old one still shows. */
const UNSEEN_LAYERS = `the open photo looks as it did before: nothing of the new layers can be seen. Its own layers stay as they are, each as large as the canvas: \`cut\` what is needed out of one, and give \`doc.add\` a place inside the canvas. If the wish needs a layer moved or taken away, answer with did: 'refuse' and say that this cannot be done on the open photo.`;

/** Alike but for their words and numbers: what each says now stands behind its name, or the first would speak for all. */
function ownWords(some: readonly { readonly name: string; readonly words: string }[]): string {
  const said = some.map(({ words }) => [...words.matchAll(/^\+ text "[^"\n]*"[^"\n]*("[^"\n]*")/gmu)].map((one) => one[1]!).join(', '));
  return new Set(said).size === 1 ? namesOf(some.map(({ name }) => name), 400) : some.slice(0, 400).map(({ name }, n) => `${oneLine(name)}${said[n] ? ` ${said[n]!}` : ''}`).join('; ');
}

/** What a program made, compared with what was given by program and not by the writer's word: sentences, and one sheet of small pictures. Signs come last and are never cut off. */
export async function showCameOut(tools: LookTools, rows: readonly CameOutRow[], folders: readonly FolderRow[] = []): Promise<void> {
  const others: { readonly name: string; readonly key: string; readonly words: string; readonly picture: Picture }[] = [], looks: [Picture, string][] = [], isMany = rows.length > MANY;
  const shown: Picture[][] = [], alone = rows.length === 1, edge = alone ? ONE_RESULT : OF_SOME, lines: string[] = [], same: Signs['same'][number][] = [], inFiles: string[] = [];
  let singly = 0;
  for (const row of rows) {
    try {
      const { after, before, signs = [], words } = await bothOf(row, tools), change = before && after ? difference(before, after) : null;
      const from = row.same ?? (!row.layers && row.from !== null && !PHOTOSHOP.test(row.name) && change?.isSame && endingOf(row.from) === endingOf(row.name) ? row.from : null);
      if (from) same.push({ name: row.name, from });
      inFiles.push(...signs);
      if (row.layers && change?.isSame) inFiles.push(UNSEEN_LAYERS);
      if (after && !row.isLook && !row.layers && !PHOTOSHOP.test(row.name) && clearPart(after) > 0.93) inFiles.push(`${row.name} is almost all empty: ${sizeOf(after)}, and what is in it is small and far apart. Lay it close together and cut the rest away.`);
      if (row.isLook && after) {
        looks.push([onSquares(smaller(after, LOOK)), row.name]);
        lines.push(`${row.name}: ${sizeOf(after)}, shown${Math.max(after.width, after.height) > LOOK ? ` at ${LOOK.toString()} pixels` : ' as large as it is'}.`);
        continue;
      }
      const redraws = onlyInPhotoshop(row.notes ?? []);
      if (isMany && singly >= ONE_BY_ONE) {
        const said = `${after ? `${sizeOf(after)}${clearShare(after) ? ', mostly clear and empty' : ''}` : 'cannot be drawn here'}, ${endingOf(row.name).slice(1)}${words}${redraws}`;
        others.push({ name: row.name, key: said.replace(/\d+/gu, '#'), words: said, picture: after ? smallOf(onSquares(smallOf(after))) : blankPicture(1, 1) });
        continue;
      }
      singly += 1;
      let seen = '';
      if (after && shown.length < MOST_SHOWN) {
        const close = (picture: Picture): Picture => { const part = cut(picture, change!.part!), by = Math.min(4, edge / Math.max(part.width, part.height)); return onSquares(resize(part, { width: Math.max(1, Math.round(part.width * by)) })); };
        shown.push([...(before ? [onSquares(smaller(before, edge))] : []), onSquares(smaller(after, edge)), ...(change?.part ? [close(before!), close(after)] : [])]);
        seen = ` On the sheet: ${before ? 'before, now' : 'now'}${change?.part ? ', then the changed part of both, close' : ''}.`;
      }
      lines.push(`${row.name}, new${row.from === null ? '' : `, from ${row.from}`}: ${change ? change.words : after ? sizeOf(after) : ''}${after && !row.layers ? clearShare(after) : ''}.${seen}${words}${redraws}`);
    } catch (error) { lines.push(`${row.name}, new: ${why(error)}`); }
  }
  if (!isMany && shown.length && shown.length < rows.length - looks.length) lines.unshift(`On the sheet are the first ${shown.length.toString()} pictures; for others, look with a program that saves a small sheet of them and gives no answer.`);
  const small = spread(others, ON_A_SHEET), number = new Map(small.map((one, index) => [one, index + 1]));
  if (others.length) {
    // Every group is named; of very many odd ones only the first are told whole.
    const groups = groupsOf(others, ({ key }) => key).map(([, some]) => (some.length === 1 ? `${some[0]!.name}: ${some[0]!.words}` : `${some.length.toString()} more alike, each ${some[0]!.words}\n  They are: ${ownWords(some)}`));
    lines.push(...groups.slice(0, MANY), ...(groups.length > MANY ? [`${(groups.length - MANY).toString()} more results, each with a change of its own; look at them with a program that prints what you doubt.`] : []), `On the sheet “the others”, ${small.length < others.length ? `${small.length.toString()} of these ${others.length.toString()}, from the darkest to the lightest` : 'these'}: ${small.map((one) => `${number.get(one)!.toString()} ${one.name}`).join(', ')}.`);
  }
  const signs = same.length || inFiles.length ? signsInWords({ same, made: rows.filter(({ layers }) => !layers).length, inFiles }).slice(0, MOST_WORDS / 2) : '';
  let left = MOST_WORDS - signs.length, told = 0;
  for (const line of lines) { if (line.length >= left) break; tools.print(asData(line)); left -= line.length + 1; told += 1; }
  if (told < lines.length) tools.print(`(${(lines.length - told).toString()} more are not told of here for want of room)`);
  if (signs) tools.print(signs);
  const across = Math.max(...shown.map(({ length }) => length), 0), wide = alone ? 2 : across > 2 ? 4 : Math.max(1, across), blank = blankPicture(1, 1);
  // Several results: each begins a row of its own, unless all of them are single pictures.
  const cells = alone || across === 1 ? shown.flat() : shown.flatMap((row) => [...row, ...Array.from({ length: wide - row.length }, () => blank)]);
  const sheets: [Picture, string][] = [...looks, ...(cells.length ? [[sheetOf(cells, edge, across === 1 && !alone ? 4 : wide), looks.length || others.length || folders.length ? 'the first ones' : ''] as [Picture, string]] : []), ...numberedSheets(small.map((one) => ({ number: number.get(one)!, picture: one.picture })), sheetOf).map((sheet): [Picture, string] => [sheet, 'the others'])];
  for (const { folder, photos } of folders) {
    const inside: Numbered[] = [];
    for (const { now, number: called } of photos) try { inside.push({ number: called, picture: smallOf(await tools.readPicture(now)) }); } catch { /* It is named among those that cannot be read. */ }
    sheets.push(...numberedSheets(inside, sheetOf).map((sheet): [Picture, string] => [sheet, `folder ${folder}`]));
  }
  sheets.forEach(([sheet, shows], index) => { tools.savePicture(sheet, sheetName(index + 1, shows), { quality: 88 }); });
}
