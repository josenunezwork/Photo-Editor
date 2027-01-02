/** What cg.recolor, match, relight, shadow, text and doc reach in the app: the functions that Ask's kit has for them. All of it is code on this Mac; no model runs and nothing is sent. cg.clear: pyDeskFill.ts. */
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import { splitPsd } from '@/lib/automation/programBox/kit/container';
import { inFull, mendedLight, tintOf, type LightOptions, type LightWord } from '@/lib/automation/programBox/kit/fixLight';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import { Layer, type Doc } from '@/lib/automation/programBox/kit/kit';
import { like } from '@/lib/automation/programBox/kit/like';
import { blankPicture, readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { recolor, recolorInside } from '@/lib/automation/programBox/kit/recolor';
import { takeInto } from '@/lib/automation/programBox/kit/takeOut';
import { nameInFile, rememberWords, textRecord } from '@/lib/automation/programBox/kit/textLayer';

import { ToldFailure, type DeskPicture, type NamedCall, type NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import { largeFillHere, type DeskLargeFill } from './deskLargeFill';
import { drawTool } from './pyDeskDraw';
import { clearTool, judgeTool } from './pyDeskFill';
import { isMarkedOld, withoutOldPicture } from './pyDeskLayered';
import type { DeskLetters } from './pyDeskLetters';
import { areaOf, asPicture, bytesOf, isMaskOf, maskIn, type Size } from './pyDeskPictures';
import { shadowTool } from './pyDeskShadow';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 8;
type Values = Parameters<NamedTool>[0];

const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const isWhole = (value: unknown, least: number, most: number): value is number => Number.isSafeInteger(value) && isIn(value, least, most);
const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
/** A number in its range, or null for the tool's own. */
const orNone = (value: unknown, least: number, most: number): value is number | null => value === null || isIn(value, least, most);

/** A picture as large as the photo is the whole answer. */
const onePicture = (photo: Size, args: object, make: (pictures: readonly DeskPicture[]) => { readonly made: Picture; readonly value: Readonly<Record<string, unknown>> } | Promise<{ readonly made: Picture; readonly value: Readonly<Record<string, unknown>> }>): NamedCall => ({
  args: { made: MADE, ...args },
  make: async (pictures) => { const { made, value } = await make(pictures); return { value, blocks: [bytesOf(made)] }; },
  sizes: () => [areaOf(photo)],
});

/** `around`: a red mug throws a reddish light on its table, and the kit lets that follow. Without it nothing outside of the mask changes. */
const recolorTool: NamedTool = ({ around, color }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || !isColor(color) || typeof around !== 'boolean' ? null
  : onePicture(photo, { around, color }, ([own, cover]) => {
    const of = asPicture(own!), what = maskIn(of, cover!), thing = what.cut('it', true), made = around ? recolor(of, thing, color) : recolorInside(of, thing, color);
    if (!around) for (let p = 0; p < what.data.length; p += 1) if (!what.data[p]) made.data.set(of.data.subarray(p * 4, p * 4 + 4), p * 4);
    return { made, value: {} };
  }));

/** The kit speaks to its own programs there. */
const inPython = (misfit: string): string => misfit.replace(/only with the thing named.*$/u, 'with thing=mask it follows, too');
const matchTool: NamedTool = ({ color, light, thing }, [photo, other, mask, ...more]) => {
  if (!photo || !other || more.length || typeof thing !== 'boolean' || !isIn(light, 0, 4) || !isIn(color, 0, 4) || (thing ? !isMaskOf(mask, photo) : mask !== undefined)) return null;
  return onePicture(photo, { color, light, thing }, ([own, lead, cover]) => {
    const of = asPicture(own!), how = { light, color }, made = cover ? like(of, maskIn(of, cover).cut('it'), asPicture(lead!), how) : like(of, asPicture(lead!), how);
    return { made, value: { near: made.near, took: made.took, isSame: made.isSamePhoto, misfits: made.misfits.map(inPython) } };
  });
};

/** What the kit says of a light it mended, for cg.relight. Only a photo that is still dark is not as it was to be. */
const LIGHT_SAYS: Readonly<Record<LightWord, string>> = {
  enough: 'This photo is as light as photos usually are, so it stays as it is. by=0.3 makes it a little lighter all the same.',
  meant: 'This photo is dark and looks as if it was meant so, as a black thing on black or a night, so it stays as it is. by=0.5 makes it lighter all the same.',
  'still dark': 'It is lighter now, but still dark: more light would only bring out the grain. A new photo in better light is the way; say so in the note.',
  'held back': 'It is a little lighter now, but still dark, for it may have been meant so. by=#BY makes it lighter.',
  'gray ground': 'It cannot be seen whether the ground of this photo is gray or white, so it got little more light or none. If that ground is gray in truth, the photo may have been right as it was. If it is pale, by=#BY makes all of it lighter. If it is white, name a place of it, white=(x0, y0, x1, y1), and the photo gets the light that it lacks.',
  'pale ground': 'The ground was gray and is pale now, for the photo lacked light. If that ground is gray in truth, take the photo as it was.',
  'other white': 'Something that was nearly gray has a color now. Look at it: if that thing has this color in truth, all is well. If not, what was named as white may have a color of its own, like cream, wood or a painted wall: then name something that is white in truth, like paper or a label.',
  'made white': 'What was named as white was the lightest in a dark photo, so the whole photo got lighter until it was white. by=0 with the same white takes only the tint out.',
  gray: 'The tint is gone, but what was named as white is still gray: more light would burn out the rest. by=0.6 makes all of it lighter all the same.',
};
/** Said where nothing was named as white: an evening or a candle has its color rightly. */
const stayed = (tint: 'warm' | 'cold'): string => `Its lightest parts look ${tint}, and that was left on purpose, for it can be the hour, the lamp or their own color. If something in it is white in truth, name it with white=, and all of the tint goes.`;
/** What the kit's refusals of a light come to. */
const NO_LIGHT: readonly (readonly [string, string])[] = [
  ['pure white already', 'What was named as white is burnt out, so it does not tell the color of the lamp, and that stays. Name something pale that is a little darker.'],
  ['too dark', 'What was named as white is too dark to be white in truth, so the color of the lamp stays. Name paper, a label or a wall.'],
  ['of a color of its own', 'What was named as white has a color of its own, so the color of the lamp stays. Name paper, a label or a wall.'],
  ['nothing is painted', 'Nothing is painted where white was named, so the color of the lamp stays.'],
];
/** A program that cannot have the one still gets the rest, and hears of it: a light is seldom worth its end. */
function lightOr(of: Picture, how: LightOptions): { readonly made: Picture; readonly value: { readonly ok: boolean; readonly why: string } } {
  const done = (one: LightOptions): { readonly made: Picture; readonly why: string; readonly ok: boolean } => { const { made, word, also, isDark, ...more } = mendedLight(of, one), tint = one.by === undefined && one.warmer === undefined && !one.white ? tintOf(of) : null; return { made, ok: !isDark, why: [...[word, also].map((one) => one ? inFull(LIGHT_SAYS[one], more) : ''), tint ? stayed(tint) : ''].filter(Boolean).join(' ') }; };
  try { const { made, ok, why } = done(how); return { made, value: { ok, why } }; }
  catch (error) {
    const { white, ...rest } = how, no = NO_LIGHT.find(([one]) => (error as Error).message.includes(one));
    if (!white || !no) throw error;
    return { made: rest.by === undefined && rest.warmer === undefined ? of : done(rest).made, value: { ok: false, why: no[1] } };
  }
}
const relightTool: NamedTool = ({ by, warmer, white }, [photo, thing, ...more]) => {
  if (!photo || more.length || !orNone(by, -1, 1) || !orNone(warmer, -1, 1) || (thing && (white !== null || !isMaskOf(thing, photo)))) return null;
  if (white !== null && !(Array.isArray(white) && white.length === 4 && isWhole(white[2], 1, photo.width) && isWhole(white[3], 1, photo.height) && isWhole(white[0], 0, white[2] - 1) && isWhole(white[1], 0, white[3] - 1))) return null;
  const [left, top, right, bottom] = (white ?? []) as number[];
  return onePicture(photo, { by, warmer, white }, ([own, cover]) => {
    const of = asPicture(own!), named = cover ? maskIn(of, cover).cut('it') : white ? { left: left!, top: top!, right: right!, bottom: bottom! } : null;
    return lightOr(of, { ...(by === null ? {} : { by }), ...(warmer === null ? {} : { warmer }), ...(named ? { white: named } : {}) });
  });
};

const newFolder = (letters: KitFolder['letters'] = () => null): KitFolder => ({ names: [], open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('No picture is open.')) });
const newDoc = (folder: KitFolder, width: number, height: number): Doc => (makeCommands(folder).names.newFile as (size: { readonly width: number; readonly height: number }) => Doc)({ width, height });

const MOST_LETTERS = 2000;
interface Said { readonly text: string; readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }
function saidIn({ bold, color, font, size, text }: Values): Said | null {
  return typeof text === 'string' && text.trim() && text.length <= MOST_LETTERS && isIn(size, 4, 4000) && isColor(color) && isName(font) && typeof bold === 'boolean' ? { text, size, color, font, bold } : null;
}
const textTool = (letters: DeskLetters): NamedTool => (args, pictures) => {
  const said = saidIn(args);
  return !said || pictures.length ? null : {
    args: { made: MADE, ...said },
    make: async (_, signal) => { const { picture, text } = await letters.set(said, signal), { height, left, top, width } = picture; return { value: { ...said, text, width, height, left, top }, blocks: [bytesOf(picture)] }; },
    sizes: ({ height, width }) => [Number(width) * Number(height) * 4],
  };
};

const MOST_LAYERS = 200, MOST_SIDE = 30_000, MOST_FILE = 900_000_000, MOST_PART = 480 * 1024 * 1024;
const ALIGNS = ['left', 'center', 'right'] as const;
/** `align` and `gap`, pixels more between two lines, of words in several lines; null for one line. */
interface LaidWords extends Said { readonly left: number; readonly top: number; readonly align: (typeof ALIGNS)[number] | null; readonly gap: number }
function laidWordsIn(words: Values): LaidWords | null {
  const said = saidIn(words), { align = said?.text.includes('\n') ? 'left' : null, gap = 0, left, top } = words;
  return said && isWhole(left, -MOST_SIDE, MOST_SIDE) && isWhole(top, -MOST_SIDE, MOST_SIDE) && (align === null || ALIGNS.includes(align as typeof ALIGNS[number])) && isIn(gap, -MOST_SIDE, MOST_SIDE) ? { ...said, left, top, align: align as LaidWords['align'], gap } : null;
}
interface LaidPart { readonly bytes: number; readonly width: number | null; readonly height: number | null; readonly rename: boolean; readonly undrawn: string | null }
function laidPartIn(part: unknown): LaidPart | null {
  if (!isRecord(part)) return null;
  const { bytes, height = null, rename = false, undrawn = null, width = null } = part;
  if (!isWhole(bytes, 1, MOST_PART) || typeof rename !== 'boolean') return null;
  if (width !== null && !isWhole(width, 1, MOST_SIDE)) return null;
  if (height !== null && !isWhole(height, 1, MOST_SIDE)) return null;
  if (width !== null && height !== null) return null;
  if (undrawn !== null && (typeof undrawn !== 'string' || undrawn.length > 2000)) return null;
  return { bytes, width, height, rename, undrawn };
}
interface Laid { readonly name: string; readonly at: readonly [number, number]; readonly size: readonly [number, number] | null; readonly opacity: number; readonly blend: string; readonly words: LaidWords | null; readonly part: LaidPart | null }
function laidOf(one: unknown): Laid | null {
  if (!isRecord(one) || !isName(one.name) || !isIn(one.opacity, 0, 1) || typeof one.blend !== 'string' || !/^[a-z ]{1,30}$/u.test(one.blend)) return null;
  const { at, blend, name, opacity, part = null, size = null, words = null } = one;
  if (!Array.isArray(at) || at.length !== 2 || !at.every((side) => isWhole(side, -300_000, 300_000))) return null;
  if (part !== null) {
    const ownPart = laidPartIn(part);
    return ownPart && size === null && words === null ? { name, at: at as unknown as Laid['at'], size: null, opacity, blend, words: null, part: ownPart } : null;
  }
  if (!Array.isArray(size) || size.length !== 2 || !size.every((side) => isWhole(side, 1, MOST_SIDE))) return null;
  const own = isRecord(words) ? laidWordsIn(words) : null;
  return words !== null && !own ? null : { name, at: at as unknown as Laid['at'], size: size as unknown as Laid['size'], opacity, blend, words: own, part: null };
}
/** Words as a text layer. Of one line the kit tells by its place how it is set, but lines stay aligned as they were drawn, or they would jump as soon as somebody edits them. */
function addWords(doc: Doc, picture: Picture, name: string, words: LaidWords): Layer {
  const { align, bold, color, font, gap, size, text } = words, { left, top, width } = picture, inFile = nameInFile(font, bold);
  if (!align || inFile === null) {
    // Words are known by where their ink lay when they were set; the place in the file is another one.
    rememberWords({ ...picture, left: words.left, top: words.top }, words);
    return doc.add(picture, { name });
  }
  const [r, g, b] = readColor(color), x = align === 'left' ? left - words.left + size : align === 'right' ? left + width : left + width / 2, line = size * 1.25;
  const record = textRecord(doc.file, { name, id: doc.freshId() }, { text, align, at: [x, top - words.top + line], style: { font: { name: inFile }, fontSize: size, tracking: 0, autoLeading: false, leading: line + gap, fillColor: { r, g, b } } }, picture);
  const layer = new Layer(doc, record, null);
  doc.inside.push(layer);
  return layer;
}
async function openPartDoc(bytes: Uint8Array<ArrayBuffer>): Promise<Doc> {
  const name = bytes[5] === 2 ? 'part.psb' : 'part.psd';
  const folder: KitFolder = { names: [name], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(bytes), readLayer: () => Promise.reject(new Error('No picture is open.')) };
  return (makeCommands(folder).names.openFile as (name: string) => Promise<Doc>)(name);
}
const RESIZE_PART = `const { width, height } = JSON.parse(await readText('ask.json')), doc = await openFile('part.psd');
const top = doc.layers.length === 1 ? doc.layers[0] : doc.group(doc.layers, 'Part');
top.resize(width !== null ? { width } : { height });
if (width !== null && top.width !== width) top.resize({ width });
else if (height !== null && top.height !== height) top.resize({ height });
for (const one of doc.all()) if (one.kind === 'text') one.sharpWords();
doc.saveCopy('resized.psd');
answer({ say: 'Resized.', value: doc.noted });`;

/** `groups`: each of numbers; a group is numbered on after the layers and the groups before it. */
const docTool = (letters: DeskLetters): NamedTool => ({ groups, height, layers, width }, [packed, partsPacked, ...more]) => {
  if (!packed || more.length || !isWhole(width, 1, MOST_SIDE) || !isWhole(height, 1, MOST_SIDE) || !Array.isArray(layers) || !layers.length || layers.length > MOST_LAYERS || !Array.isArray(groups) || groups.length > MOST_LAYERS) return null;
  const laid = layers.map(laidOf), all = laid.filter((one) => one !== null), tied = groups.map((one: unknown, n) => (isRecord(one) && isName(one.name) && Array.isArray(one.of) && one.of.length && one.of.every((id) => isWhole(id, 0, layers.length + n - 1)) ? { name: one.name, of: one.of as number[] } : null)), sets = tied.filter((one) => one !== null);
  const pixelArea = all.reduce((sum, { size }) => sum + (size ? size[0] * size[1] : 0), 0);
  const partBytesTotal = all.reduce((sum, { part }) => sum + (part ? part.bytes : 0), 0);
  if (all.length < laid.length || sets.length < tied.length || pixelArea > packed.width * packed.height) return null;
  if (partBytesTotal > 0 ? (!partsPacked || partBytesTotal > Math.min(MOST_FILE, partsPacked.width * partsPacked.height * 4)) : partsPacked !== undefined) return null;
  return {
    args: { made: MADE, width, height, layers: all, groups: sets },
    make: async ([bytes, partStrip], signal) => {
      const folder = newFolder(), made: Layer[] = [], undrawnNotes: string[] = [];
      let from = 0, partFrom = 0, totalLeaves = 0, totalGroups = sets.length;
      try {
        const doc = newDoc(folder, width, height);
        for (const { at: [left, top], blend, name, opacity, part, size, words } of all) {
          if (part) {
            const raw = new Uint8Array(partStrip!.data.buffer, partStrip!.data.byteOffset + partFrom, part.bytes).slice();
            partFrom += part.bytes;
            let partDoc = await openPartDoc(raw);
            const partAll = partDoc.all(), leaves = partAll.filter(({ kind }) => kind !== 'group').length, subGroups = partAll.length - leaves + (partDoc.layers.length > 1 ? 1 : 0);
            if ((totalLeaves += leaves) > MOST_LAYERS) throw new ToldFailure(`a file has at most ${MOST_LAYERS} layers here.`);
            if ((totalGroups += subGroups) > MOST_LAYERS) throw new ToldFailure(`a file has at most ${MOST_LAYERS} groups here.`);
            if (part.undrawn) undrawnNotes.push(part.undrawn);
            else if (isMarkedOld(partDoc.file)) undrawnNotes.push(`“${name}” has changes that only Photoshop can draw`);
            if (part.width !== null || part.height !== null) {
              if (partAll.some(({ kind }) => kind === 'text') && letters.run) {
                const outcome = await letters.run(RESIZE_PART, signal, { 'part.psd': { bytes: raw }, 'ask.json': { bytes: new TextEncoder().encode(JSON.stringify({ width: part.width, height: part.height })) } });
                const resized = outcome.results.findLast((result) => result.kind === 'photoshop');
                if (!resized) throw new Error('The box gave no resized part.');
                partDoc = await openPartDoc(new Uint8Array(resized.bytes));
                for (const note of (outcome.answer?.value as readonly string[] | undefined) ?? []) doc.note(note);
              } else {
                const topLayer = partDoc.layers.length === 1 ? partDoc.layers[0]! : partDoc.group(partDoc.layers, name);
                topLayer.resize(part.width !== null ? { width: part.width } : { height: part.height! });
                if (part.width !== null && topLayer.width !== part.width) topLayer.resize({ width: part.width });
                else if (part.height !== null && topLayer.height !== part.height) topLayer.resize({ height: part.height });
                for (const note of partDoc.noted) doc.note(note);
              }
            }
            const copied: Layer[] = [];
            for (const srcLayer of partDoc.inside) {
              const { layer: one, notes: takeNotes } = takeInto(srcLayer, doc);
              for (const note of takeNotes) doc.note(note);
              copied.push(one);
            }
            const layer = copied.length === 1 ? copied[0]! : doc.group(copied, name);
            if (copied.length === 1 && part.rename) layer.name = name;
            layer.move({ left, top });
            if (opacity < 1) layer.opacity = Math.round(layer.opacity * opacity * 100) / 100;
            if (blend !== 'normal') layer.blendMode = blend as typeof layer.blendMode;
            made.push(layer);
            continue;
          }
          if ((totalLeaves += 1) > MOST_LAYERS) throw new ToldFailure(`a file has at most ${MOST_LAYERS} layers here.`);
          const [w, h] = size!, picture: Picture = { ...blankPicture(w, h, left, top), data: bytes!.data.slice(from, from += w * h * 4) };
          const layer = words ? addWords(doc, picture, name, words) : doc.add(picture, { name });
          if (opacity < 1) layer.opacity = opacity;
          if (blend !== 'normal') layer.blendMode = blend as typeof layer.blendMode;
          made.push(layer);
        }
        for (const { name, of } of sets) made.push(doc.group([...new Set(of)].map((id) => made[id]!), name));
        if (undrawnNotes.length) {
          for (const reason of undrawnNotes) doc.note(`The finished picture inside the file is not drawn, because ${reason}.`);
        }
        const { notes } = doc.saveCopy('made.psd');
        let file = folder.results[0]!.bytes;
        const parsed = splitPsd(file);
        if (undrawnNotes.length || isMarkedOld(parsed)) {
          const has1057 = parsed.resources.some(({ id, data }) => id === 1057 && data.length > 4);
          const resources = has1057
            ? parsed.resources.map((res) => (res.id === 1057 && res.data.length > 4 ? { ...res, data: Uint8Array.from(res.data, (v, i) => (i === 4 ? 0 : v)) } : res))
            : parsed.resources;
          file = withoutOldPicture({ ...parsed, resources });
        }
        return { value: { bytes: file.byteLength, notes: [...new Set(notes)] }, blocks: [file] };
      } catch (error) { throw error instanceof ToldFailure ? error : new ToldFailure((error as Error).message); }
    },
    sizes: ({ bytes: size }) => (isWhole(size, 1, MOST_FILE) ? [size] : []),
  };
};

export const moreTools = (letters: DeskLetters, large: DeskLargeFill = largeFillHere): Readonly<Record<string, NamedTool>> => ({ recolor: recolorTool, match: matchTool, relight: relightTool, shadow: shadowTool, clear: clearTool(large), draw: drawTool(large), judge: judgeTool, text: textTool(letters), doc: docTool(letters) });
