/** What cg.recolor, match, relight, shadow, clear, text and doc reach in the app: the functions that Ask's kit has for them. All of it is code on this Mac; no model runs and nothing is sent. */
import { clearCover } from '@/lib/automation/programBox/kit/clearMask';
import { mayBeEven } from '@/lib/automation/programBox/kit/clearBeside';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import { fixLight } from '@/lib/automation/programBox/kit/fixLight';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import { Layer, type Doc } from '@/lib/automation/programBox/kit/kit';
import { like } from '@/lib/automation/programBox/kit/like';
import { outlinesOf } from '@/lib/automation/programBox/kit/maskLines';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { ownShadow } from '@/lib/automation/programBox/kit/ownShadow';
import { photoTools } from '@/lib/automation/programBox/kit/photoTools';
import { blankPicture, fill, readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { recolor } from '@/lib/automation/programBox/kit/recolor';
import { shadow } from '@/lib/automation/programBox/kit/setting';
import { standingSignsOf } from '@/lib/automation/programBox/kit/standing';
import { nameInFile, rememberWords, textRecord } from '@/lib/automation/programBox/kit/textLayer';
import { LOOKS } from '@/lib/automation/programBox/pixelKit/pixelLooks';

import { ToldFailure, type DeskPicture, type NamedCall, type NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import type { DeskLetters } from './pyDeskLetters';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 1;
type Size = Parameters<NamedTool>[1][number];
type Values = Parameters<NamedTool>[0];

const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const isWhole = (value: unknown, least: number, most: number): value is number => Number.isSafeInteger(value) && isIn(value, least, most);
const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
/** A number in its range, or null for the tool's own. */
const orNone = (value: unknown, least: number, most: number): value is number | null => value === null || isIn(value, least, most);

const asPicture = ({ data, height, width }: DeskPicture): Picture => ({ width, height, left: 0, top: 0, data });
const bytesOf = ({ data }: Picture): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
const area = ({ height, width }: Size): number => width * height * 4;

/** A mask comes as a picture a quarter as wide: four of its pixels in each one of that. */
const isMaskOf = (mask: Size | undefined, { height, width }: Size): boolean => mask?.width === Math.ceil(width / 4) && mask.height === height;
function maskIn(photo: Picture, { data, width: quarter }: DeskPicture): Mask {
  const { height, width } = photo, cover = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) cover.set(data.subarray(y * quarter * 4, y * quarter * 4 + width), y * width);
  return new Mask(photo, cover);
}
/** A picture as large as the photo is the whole answer. */
const onePicture = (photo: Size, args: object, make: (pictures: readonly DeskPicture[]) => { readonly made: Picture; readonly value: Readonly<Record<string, unknown>> } | Promise<{ readonly made: Picture; readonly value: Readonly<Record<string, unknown>> }>): NamedCall => ({
  args: { made: MADE, ...args },
  make: async (pictures) => { const { made, value } = await make(pictures); return { value, blocks: [bytesOf(made)] }; },
  sizes: () => [area(photo)],
});

/** `around`: a red mug throws a reddish light on its table, and the kit lets that follow. Without it nothing outside of the mask changes. */
const recolorTool: NamedTool = ({ around, color }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || !isColor(color) || typeof around !== 'boolean' ? null
  : onePicture(photo, { around, color }, ([own, cover]) => {
    const of = asPicture(own!), what = maskIn(of, cover!), made = recolor(of, what.cut('it', true), color);
    if (!around) for (let p = 0; p < what.data.length; p += 1) if (!what.data[p]) made.data.set(of.data.subarray(p * 4, p * 4 + 4), p * 4);
    return { made, value: {} };
  }));

/** The kit speaks to its own programs there. */
const inPython = (misfit: string): string => misfit.replace(/only with the thing named.*$/u, 'with thing=mask it follows, too');
const matchTool: NamedTool = ({ color, light, thing }, [photo, other, mask, ...more]) => {
  if (!photo || !other || more.length || typeof thing !== 'boolean' || !isIn(light, 0, 4) || !isIn(color, 0, 4) || (thing ? !isMaskOf(mask, photo) : mask !== undefined)) return null;
  return onePicture(photo, { color, light, thing }, ([own, lead, cover]) => {
    const of = asPicture(own!), how = { light, color }, made = cover ? like(of, maskIn(of, cover).cut('it'), asPicture(lead!), how) : like(of, asPicture(lead!), how);
    return { made, value: { near: made.near, took: made.took, misfits: made.misfits.map(inPython) } };
  });
};

/** What the kit's refusals of a light come to, for cg.relight. */
const NO_LIGHT: readonly (readonly [string, string])[] = [
  ['pure white already', 'The white place is burnt out, so it does not tell the color of the lamp. Take a pale one that is a little darker.'],
  ['too dark', 'The white place is too dark to be white in truth. Take paper, a label or a wall.'],
  ['of a color of its own', 'The white place has a color of its own. Take paper, a label or a wall.'],
  ['nothing is painted', 'Nothing is painted in the white place.'],
];
const relightTool: NamedTool = ({ by, warmer, white }, [photo, ...more]) => {
  if (!photo || more.length || !orNone(by, -1, 1) || !orNone(warmer, -1, 1)) return null;
  if (white !== null && !(Array.isArray(white) && white.length === 4 && isWhole(white[2], 1, photo.width) && isWhole(white[3], 1, photo.height) && isWhole(white[0], 0, white[2] - 1) && isWhole(white[1], 0, white[3] - 1))) return null;
  const [left, top, right, bottom] = (white ?? []) as number[];
  return onePicture(photo, { by, warmer, white }, ([own]) => {
    try { return { made: fixLight(asPicture(own!), { ...(by === null ? {} : { by }), ...(warmer === null ? {} : { warmer }), ...(white ? { white: { left: left!, top: top!, right: right!, bottom: bottom! } } : {}) }), value: {} }; }
    catch (error) {
      // Nothing to do is no error: one good photo would end the work on a whole folder.
      if ((error as Error).message.includes('as light as photos')) return { made: asPicture(own!), value: { left: 'This photo is as light as photos usually are, so it was left as it is. by=0.3 makes it a little lighter.' } };
      const said = NO_LIGHT.find(([part]) => (error as Error).message.includes(part)); throw said ? new ToldFailure(said[1]) : error;
    }
  });
};

const KINDS = ['own', 'contact', 'floor', 'wall'] as const;
/** So flat a contact shadow lies: it is seen just where the thing touches the ground. */
const FLAT = 0.05;
const newFolder = (letters: KitFolder['letters'] = () => null): KitFolder => ({ names: [], open: null, results: [], print: () => undefined, letters, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('No picture is open.')) });
const newDoc = (folder: KitFolder, width: number, height: number): Doc => (makeCommands(folder).names.newFile as (size: { readonly width: number; readonly height: number }) => Doc)({ width, height });
const shadowTool: NamedTool = ({ at, ground, kind, softer, strength, toRight }, [photo, mask, under, ...more]) => {
  const isGround = ground === 'picture';
  if (!photo || !isMaskOf(mask, photo) || more.length || isGround !== (under !== undefined) || !KINDS.includes(kind as typeof KINDS[number]) || !orNone(toRight, -2, 2) || !orNone(strength, 0, 1) || !isIn(softer, 0.1, 10)) return null;
  if (!(ground === null || isGround || isColor(ground)) || !Array.isArray(at) || at.length !== 2 || !at.every((one) => isWhole(one, -100_000, 100_000))) return null;
  const [right, down] = at as [number, number], size = under ?? photo;
  return {
    args: { made: MADE, at, ground, kind, softer, strength, toRight },
    make: ([own, cover, laid]) => {
      const of = asPicture(own!), thing = maskIn(of, cover!).cut('it'), much = strength === null ? {} : { strength }, none = (why: string) => Promise.resolve({ value: { why }, blocks: [] });
      if (kind !== 'wall' && thing.cutOff.includes('bottom')) return none('The photo ends at the foot of the thing, so no shadow on a floor can be seen.');
      const its = kind === 'own' ? ownShadow(of, [thing]) : { shadow: kind === 'contact' ? LOOKS.contactShadow(thing, { squash: FLAT, ...much }) : shadow(thing, { on: kind as 'floor' | 'wall', softer, ...much, ...(toRight === null ? {} : { toRight }) }) };
      if ('why' in its) return none(`${its.why[0]!.toUpperCase()}${its.why.slice(1)}.`);
      const doc = newDoc(newFolder(), size.width, size.height), moved = <T extends Picture>(one: T): T => ({ ...one, left: one.left + right, top: one.top + down });
      if (ground !== null) doc.add(laid ? asPicture(laid) : fill(size.width, size.height, ground as string), { name: 'Ground' });
      doc.add(moved(its.shadow), { name: 'Shadow' });
      if (ground !== null) doc.add(moved(thing), { name: 'Thing' });
      return Promise.resolve({ value: { why: null }, blocks: [bytesOf(doc.draw())] });
    },
    sizes: ({ why }) => (why === null ? [area(size)] : []),
  };
};

const UNEVEN = 'The ground there is not even, and the kit has no way of its own for that: the place is filled softly, which shows. cv2.inpaint, or a patch of the ground beside it, may do better.';
const SHADOW_STAYS = 'The shadow of the thing lies outside of the mask and stays, so its place is filled out of that shadow and shows. shadow=True takes both away.';
const clearTool: NamedTool = ({ shadow: isShadowToo }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || typeof isShadowToo !== 'boolean' ? null
  : onePicture(photo, { shadow: isShadowToo }, async ([own, cover]) => {
    const of = asPicture(own!), what = maskIn(of, cover!);
    // The kit asks the app only where the ground's own light does not go on.
    let isRefused = false;
    const kit = photoTools(() => { isRefused = true; return Promise.reject(new Error(UNEVEN)); }, (work) => work) as { readonly clear: (photo: Picture, what: Mask) => Picture | Promise<Picture> };
    const made = isShadowToo ? await kit.clear(of, what) : clearCover(of, what.data, what.box, null, false);
    const isThing = outlinesOf(what) !== null;
    if (!isShadowToo && isThing && 'shadow' in ownShadow(of, [what.cut('it', true)])) return { made, value: { ok: false, why: SHADOW_STAYS } };
    if (!isShadowToo) isRefused = isThing && !mayBeEven(of, what.data, null);
    const isSoft = standingSignsOf(made).length > 0;
    return { made, value: { ok: !isRefused && !isSoft, why: isRefused || isSoft ? UNEVEN : '' } };
  }));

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

const MOST_LAYERS = 200, MOST_SIDE = 30_000, MOST_FILE = 900_000_000;
const ALIGNS = ['left', 'center', 'right'] as const;
/** `align` and `gap`, pixels more between two lines, of words in several lines; null for one line. */
interface LaidWords extends Said { readonly left: number; readonly top: number; readonly align: (typeof ALIGNS)[number] | null; readonly gap: number }
function laidWordsIn(words: Values): LaidWords | null {
  const said = saidIn(words), { align = said?.text.includes('\n') ? 'left' : null, gap = 0, left, top } = words;
  return said && isWhole(left, -MOST_SIDE, MOST_SIDE) && isWhole(top, -MOST_SIDE, MOST_SIDE) && (align === null || ALIGNS.includes(align as typeof ALIGNS[number])) && isIn(gap, -MOST_SIDE, MOST_SIDE) ? { ...said, left, top, align: align as LaidWords['align'], gap } : null;
}
interface Laid { readonly name: string; readonly at: readonly [number, number]; readonly size: readonly [number, number]; readonly opacity: number; readonly blend: string; readonly words: LaidWords | null }
function laidOf(one: unknown): Laid | null {
  if (!isRecord(one) || !isName(one.name) || !isIn(one.opacity, 0, 1) || typeof one.blend !== 'string' || !/^[a-z ]{1,30}$/u.test(one.blend)) return null;
  const { at, blend, name, opacity, size, words } = one;
  if (!Array.isArray(at) || at.length !== 2 || !at.every((side) => isWhole(side, -300_000, 300_000)) || !Array.isArray(size) || size.length !== 2 || !size.every((side) => isWhole(side, 1, MOST_SIDE))) return null;
  const own = isRecord(words) ? laidWordsIn(words) : null;
  return words !== null && !own ? null : { name, at: at as unknown as Laid['at'], size: size as unknown as Laid['size'], opacity, blend, words: own };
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
/** `groups`: each of numbers; a group is numbered on after the layers and the groups before it. */
const docTool: NamedTool = ({ groups, height, layers, width }, [packed, ...more]) => {
  if (!packed || more.length || !isWhole(width, 1, MOST_SIDE) || !isWhole(height, 1, MOST_SIDE) || !Array.isArray(layers) || !layers.length || layers.length > MOST_LAYERS || !Array.isArray(groups) || groups.length > MOST_LAYERS) return null;
  const laid = layers.map(laidOf), all = laid.filter((one) => one !== null), tied = groups.map((one: unknown, n) => (isRecord(one) && isName(one.name) && Array.isArray(one.of) && one.of.length && one.of.every((id) => isWhole(id, 0, layers.length + n - 1)) ? { name: one.name, of: one.of as number[] } : null)), sets = tied.filter((one) => one !== null);
  if (all.length < laid.length || sets.length < tied.length || all.reduce((sum, { size: [w, h] }) => sum + w * h, 0) > packed.width * packed.height) return null;
  return {
    args: { made: MADE, width, height, layers: all, groups: sets },
    make: ([bytes]) => {
      const folder = newFolder(), made: Layer[] = [];
      let from = 0;
      try {
        const doc = newDoc(folder, width, height);
        for (const { at: [left, top], blend, name, opacity, size: [w, h], words } of all) {
          const picture: Picture = { ...blankPicture(w, h, left, top), data: bytes!.data.slice(from, from += w * h * 4) };
          const layer = words ? addWords(doc, picture, name, words) : doc.add(picture, { name });
          if (opacity < 1) layer.opacity = opacity;
          if (blend !== 'normal') layer.blendMode = blend as typeof layer.blendMode;
          made.push(layer);
        }
        for (const { name, of } of sets) made.push(doc.group([...new Set(of)].map((id) => made[id]!), name));
        const { notes } = doc.saveCopy('made.psd'), file = folder.results[0]!.bytes;
        return Promise.resolve({ value: { bytes: file.byteLength, notes: [...notes] }, blocks: [file] });
      } catch (error) { throw new ToldFailure((error as Error).message); }
    },
    sizes: ({ bytes: size }) => (isWhole(size, 1, MOST_FILE) ? [size] : []),
  };
};

export const moreTools = (letters: DeskLetters): Readonly<Record<string, NamedTool>> => ({ recolor: recolorTool, match: matchTool, relight: relightTool, shadow: shadowTool, clear: clearTool, text: textTool(letters), doc: docTool });
