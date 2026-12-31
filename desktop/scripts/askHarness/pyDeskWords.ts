/** What cg.paragraph, plate, text_on_arc and write_on reach in the app: the functions that Ask's kit has for words, in the app's closed program box. The words of a cell go into it as a quoted value, never as code. */
import { breaksOf, typeset } from '@/lib/automation/programBox/kit/lettering/type';
import { piecesOf } from '@/lib/automation/programBox/kit/lineBreaks';
import { ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import type { NamedAnswer, NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import type { RunInBox } from './pyDeskLetters';
import { areaOf, asPicture, isColor, isIn, isMaskOf, isOneOf, isWhole, maskIn, MOST_SIDE, refused, toldBy, type Refusals } from './pyDeskPictures';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 1;
const MOST_LETTERS = 2000, MOST_LETTER = 4000, /** Lower letters nobody reads. */ LEAST_LETTER = 10;

const REFUSED: Refusals = [
  [/“(.+?)” alone is (\d+) pixels wide in letters of ([\d.]+), and width is (\d+)/su, (word, wide, size, width) => `“${word!}” alone is ${wide!} pixels wide in letters of ${size!}, and width is ${width!}. Take a smaller size or more width.`],
  [/these words do not fit even in letters of (\d+)/u, (least) => `These words do not fit there even in letters of ${least!} pixels. Give them more room, or fewer words.`],
  [/the font “(.+?)” is not on this Mac\.(.*)$/su, (font, others) => `The font “${font!}” is not on this Mac.${others!}`],
  [/the font “(.+?)” has no letters for “(.+?)”, and another font would draw them\.(.*)$/su, (font, letters, others) => `The font “${font!}” has no letters for “${letters!}”.${others!}`],
  [/“(.+?)” is a picture in colors of its own/u, (sign) => `“${sign!}” is a picture in colors of its own, which cannot be set as a letter. Leave it out, or lay a picture of it beside the words.`],
  [/these words are (\d+) pixels long in letters of ([\d.]+), and a circle of radius (\d+) is (\d+) round/u, (long, size, radius, round) => `These words are ${long!} pixels long in letters of ${size!}, and a circle of radius ${radius!} is ${round!} round. Take a larger radius, a smaller size or fewer words.`],
  [/those of “(.+?)” hang together or run from the right/u, (some) => `On an arc letters are set one by one, and those of “${some!}” hang together or run from the right. cg.text sets them whole.`],
  [/leave nothing to see/u, () => 'These words leave nothing to see.'],
  [/more than the box holds|too large for one picture/u, () => 'These words are too large for one picture. Take a smaller size.'],
];
const NO_ROOM: Refusals = [
  [/no free place for these words|There is no room \w+ it/u, () => 'There is no free place for these words beside what is to be kept. Keep only what must not be covered, shorten the words, or take kind="strip", which puts them on a strip below the picture.'],
  [/no free place here is large enough for big words/u, () => 'No free place here is large enough for big words. Leave out at and big, or take kind="strip", which sets them large on a strip below the picture.'],
];
/** What only the kit's own programs can be told goes no farther than the app. */
const orRefused = (error: unknown): NamedAnswer => {
  const [why, none] = [REFUSED, NO_ROOM].map((some) => (error instanceof ProgramBoxError && error.code === 'program' ? toldBy(some, error.detail) : null)) as [string | null, string | null];
  if (why === null && none === null) throw error;
  return refused(why ?? none!, why === null);
};

/** One of our own programs with its values. What it calls are the names that every program finds in the box. */
const program = (values: object, body: string): string => `const given = ${JSON.stringify(values)};\n${body}`;
const picturesOf = ({ results }: ProgramBoxOutcome): readonly { readonly width: number; readonly height: number; readonly bytes: Uint8Array }[] => results.filter((one) => one.kind === 'picture');

interface Look { readonly color: string; readonly font: string; readonly bold: boolean }
const lookIn = ({ bold, color, font }: Readonly<Record<string, unknown>>): Look | null => (isColor(color) && typeof font === 'string' && font.length > 0 && font.length <= 200 && typeof bold === 'boolean' ? { color, font, bold } : null);
const isText = (value: unknown, most = MOST_LETTERS): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= most;
/** As the box sets them: with the quotes and dashes of print. */
const setAs = (text: string, font: string): string => (/courier|mono/iu.test(font) ? text : typeset(text));

/**
 * Words in lines, each line a picture of its own. `width`: lines break there as `px.text` breaks them, which is asked for each line whether one more word still stands on it.
 * Without a `size` the letters get as large as they fit into `width` by `height`. `ways`: all ways to break words for a round badge, of which the one that needs the smallest circle counts.
 */
const LINES = `const {gap, height, look: {color, ...face}, pieces, size, text, ways, width} = given, how = (size) => ({height: size, ...face});
const brokenAt = (size) => pieces.flatMap((words) => {
  const lines = [];
  for (let from = 0, to; from < words.length; from = to) {
    for (to = from + 1; to < words.length && px.measureText(words.slice(from, to + 1).join('').trimEnd(), {...how(size), width}).lines === 1;) to += 1;
    lines.push(words.slice(from, to).join('').trimEnd());
  }
  return lines.length ? lines : [''];
});
const tall = (size) => px.measureText(text, {...how(size), width, lineGap: gap}).height;
let letters = size;
if (letters === null) {
  let least = given.least, most = Math.min(given.most, Math.ceil(height * 1.6));
  const fits = (size) => { try { return tall(size) <= height; } catch (error) { if (/ alone is |too large for one picture|more than the box holds|lineGap/u.test(error.message)) return false; throw error; } };
  if (!fits(least)) throw new Error('these words do not fit even in letters of ' + least);
  while (most - least > 1) { const middle = (least + most) >> 1; if (fits(middle)) least = middle; else most = middle; }
  letters = least;
} else if (width !== null) tall(letters);
const radius = ({height, width}) => Math.hypot(width * 0.92, height), lines = ways ? ways.map((lines) => [lines, radius(px.measureText(lines, {...how(letters), align: 'center'}))]).reduce((best, one) => (one[1] < best[1] ? one : best))[0] : width === null ? text.split('\\n') : brokenAt(letters);
if (width === null && !ways) px.measureText(text, how(letters));
const at = lines.map((line, n) => { if (!line.trim()) return null; const set = words(line, {size: letters, color, ...face}); savePicture(set, n + '.png'); return [set.left, set.top]; });
answer({say: 'Set.', value: {size: letters, lines, at}});`;
/** A number and what it counts in are one word to a reader. */
const UNIT = /^(?:[%‰€$£¥°]|(?:cm|mm|m|km|g|kg|l|ml|in|ft|oz|lb|EUR|USD|x)(?![\p{L}\d]))/u;
function waysFor(text: string): readonly (readonly string[])[] {
  const all = breaksOf(text), kept = all.filter((lines) => !lines.some((line, n) => n > 0 && UNIT.test(line) && /\d$/u.test(lines[n - 1]!)));
  return kept.length ? kept : all;
}
const linesTool = (run: RunInBox): NamedTool => (args, pictures) => {
  const { gap, height, isRound, size, text, width } = args, look = lookIn(args);
  if (pictures.length || !look || !isText(text) || typeof isRound !== 'boolean' || !isIn(gap, -MOST_LETTER, MOST_LETTER * 4) || !(width === null || isWhole(width, 1, MOST_SIDE))) return null;
  if (size === null ? width === null || !isWhole(height, 1, MOST_SIDE) || isRound : !isIn(size, 4, MOST_LETTER) || height !== null) return null;
  return {
    args: { made: MADE, gap, height, isRound, look, size, text, width },
    make: async (_, signal) => {
      try {
        const said = setAs(text, look.font).split('\n').map((line) => line.trimEnd()).join('\n').trim(), values = { gap, height, look, pieces: said.split('\n').map((line) => piecesOf(line)), size, text: said, ways: isRound ? waysFor(said) : null, width, least: LEAST_LETTER, most: MOST_LETTER };
        const made = await run(program(values, LINES), signal), all = picturesOf(made), set = made.answer?.value;
        if (!isRecord(set) || !Array.isArray(set.lines) || !Array.isArray(set.at)) throw new Error('The box gave no words.');
        let n = 0;
        const lines = set.lines.map((line: unknown, at) => { const place = (set.at as unknown[])[at] as readonly number[] | null, own = place && all[n++]; return { text: String(line), left: Number(place?.[0] ?? 0), top: Number(place?.[1] ?? 0), width: own ? own.width : 0, height: own ? own.height : 0 }; });
        return { value: { why: null, size: Number(set.size), lines }, blocks: [Buffer.concat(all.map(({ bytes }) => bytes))] };
      } catch (error) { return orRefused(error); }
    },
    sizes: ({ lines, why }) => (why === null ? [(lines as readonly { readonly width: number; readonly height: number }[]).reduce((sum, one) => sum + areaOf(one), 0)] : []),
  };
};

const ARC = `savePicture(px.textOnArc(given.text, {radius: given.radius, height: given.size, upward: given.upward, ...given.look}), 'arc.png'); answer({say: 'Set.'});`;
const arcTool = (run: RunInBox): NamedTool => (args, pictures) => {
  const { radius, size, text, upward } = args, look = lookIn(args);
  if (pictures.length || !look || !isText(text) || !isIn(size, 4, MOST_LETTER) || !isIn(radius, size, 5000) || typeof upward !== 'boolean') return null;
  return {
    args: { made: MADE, look, radius, size, text, upward },
    make: async (_, signal) => {
      try {
        const [made] = picturesOf(await run(program({ look, radius, size, text, upward }, ARC), signal));
        if (!made) throw new Error('The box gave no words.');
        return { value: { why: null, width: made.width, height: made.height }, blocks: [made.bytes] };
      } catch (error) { return orRefused(error); }
    },
    sizes: ({ height, why, width }) => (why === null ? [areaOf({ width: Number(width), height: Number(height) })] : []),
  };
};

const KINDS = ['title', 'caption', 'badge', 'price', 'tag', 'strip'] as const, LOOKS = ['modern', 'classic'] as const, SIDES = ['on', 'under', 'above', 'beside'] as const;
const isBox = (one: unknown): one is readonly [number, number, number, number] => Array.isArray(one) && one.length === 4 && one.every((side) => isWhole(side, 0, MOST_SIDE)) && one[0] < one[2] && one[1] < one[3];
const sidesOf = ([left, top, right, bottom]: readonly [number, number, number, number]): object => ({ left, top, right, bottom });
/** `apart` hands over what is painted a second time, by itself. Only what changed leaves the box. */
const WRITE = `const photo = await readPicture('photo.png'), keep = [...given.boxes, ...await Promise.all(given.masks.map(async ([name, left, top]) => ({...await readPicture(name), left, top})))];
let parts = null;
const made = write(photo, given.lines, {...given.how, keep, apart: (two) => { parts = two; }});
if (made.width === photo.width && made.height === photo.height) {
  const {height, width} = made, was = new Uint32Array(photo.data.buffer, photo.data.byteOffset, width * height), now = new Uint32Array(made.data.buffer, made.data.byteOffset, width * height);
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (was[p] !== now[p]) { if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; bottom = y + 1; }
  const over = cut(parts.over);
  savePicture(cut(made, {left, top, right, bottom}), 'made.png'); savePicture(over, 'over.png');
  answer({say: 'Set.', value: {misfits: made.misfits ?? [], made: [left, top], over: [over.left, over.top]}});
} else { savePicture(made, 'made.png'); answer({say: 'Set.', value: {misfits: made.misfits ?? [], made: null, over: null}}); }`;
const writeTool = (run: RunInBox): NamedTool => (args, [photo, ...masks]) => {
  const { at, big, boxes, color, kind, lines, look, shape, size, was } = args;
  if (!photo || masks.some((one) => !isMaskOf(one, photo)) || !isOneOf(kind, KINDS) || !isOneOf(look, LOOKS) || !isOneOf(shape, [null, 'round', 'label'] as const) || typeof big !== 'boolean' || !(color === null || isColor(color)) || !(was === null || isText(was, 200))) return null;
  if (!Array.isArray(lines) || !lines.length || lines.length > 40 || !lines.every((one) => isText(one) || Array.isArray(one) && one.length === 2 && one.every((part) => isText(part, 200)))) return null;
  if (!Array.isArray(boxes) || boxes.length > 200 || !boxes.every(isBox) || !(size === null || Array.isArray(size) && size.length === 2 && size.every((side) => isWhole(side, 200, 12_000)))) return null;
  const near = isRecord(at) && isOneOf(at.side, SIDES) && isBox(at.box) ? { side: at.side, box: sidesOf(at.box) } : null;
  if (!(at === null || near || typeof at === 'string' && /^[a-z ]{1,20}$/u.test(at))) return null;
  const how = { as: kind, look, ...(big ? { big } : {}), ...(color === null ? {} : { color }), ...(was === null ? {} : { was }), ...(shape === null ? {} : { shape }), ...(near ? { near } : at === null ? {} : { at }), ...(size === null ? {} : { width: size[0] as number, height: size[1] as number }) };
  return {
    args: { made: MADE, boxes, how, lines, masks: masks.length },
    make: async ([own, ...covers], signal) => {
      const of = asPicture(own!), given: Record<string, ProgramBoxGiven> = { 'photo.png': { width: of.width, height: of.height, data: new Uint8Array(of.data.buffer, of.data.byteOffset, of.data.byteLength) } };
      // Of a mask only its shape is told, as the alpha of a picture just as large as it is.
      const kept = covers.flatMap((one, n): readonly (readonly [string, number, number])[] => {
        const cover = maskIn(of, one), { bottom, left, right, top } = cover.box, width = right - left, height = bottom - top, data = new Uint8Array(width * height * 4), name = `keep${n.toString()}.png`;
        for (let y = 0, p = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) data[p] = cover.data[(y + top) * of.width + x + left]!;
        if (width) given[name] = { width, height, data };
        return width ? [[name, left, top]] : [];
      });
      try {
        const made = await run(program({ boxes, how, lines, masks: kept }, WRITE), signal, given), [whole, over] = picturesOf(made), said = made.answer?.value;
        if (!whole || !isRecord(said) || !Array.isArray(said.misfits)) throw new Error('The box gave no picture.');
        const placed = (at: unknown, one: typeof whole | undefined): readonly number[] | null => (Array.isArray(at) && one ? [Number(at[0]), Number(at[1]), one.width, one.height] : null);
        return { value: { why: null, misfits: said.misfits.map(String), width: whole.width, height: whole.height, made: placed(said.made, whole), over: placed(said.over, over) }, blocks: [whole.bytes, ...(over ? [over.bytes] : [])] };
      } catch (error) { return orRefused(error); }
    },
    sizes: ({ height, over, why, width }) => (why === null ? [areaOf({ width: Number(width), height: Number(height) }), ...(Array.isArray(over) ? [areaOf({ width: Number(over[2]), height: Number(over[3]) })] : [])] : []),
  };
};

export const wordTools = (run: RunInBox): Readonly<Record<string, NamedTool>> => ({ paragraph: linesTool(run), plate: linesTool(run), text_on_arc: arcTool(run), write_on: writeTool(run) });
