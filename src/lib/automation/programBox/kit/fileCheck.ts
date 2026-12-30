/** What to look at in a layered file before a person gets it: words nobody can read, fonts and colors that are not the given ones, and whatever is gone or changed without having been named. */
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';

import { splitPsd, type LayerRecord, type PsdParts } from './container';
import { HARD_TO_TELL, standsOut } from './filledPattern';
import type { Doc, Layer } from './kit';
import { familyOf } from './redraw';
import { readColor, type Picture } from './pictures';
import { entriesOf, LINKED } from './smartObject';

export interface CheckHow {
  /** The colors words, shapes and fills may have. */ readonly colors?: readonly string[];
  /** The fonts words may have, by a part of their name. */ readonly fonts?: readonly string[];
  /** The lowest letters, in pixels of the canvas. */ readonly smallest?: number;
  /** Of words to what lies under them, 1 to 21. */ readonly contrast?: number;
}
export interface Fault { readonly layer: string; readonly what: 'cut off' | 'too small' | 'contrast' | 'font' | 'color'; readonly say: string }

const SMALLEST = 10, SAME_COLOR = 3, OPTIONS = ['colors', 'fonts', 'smallest', 'contrast'];
const isOnMac = (doc: Doc, font: string): boolean => { const own = familyOf(font); return own !== null && own !== undefined && doc.lettering.letters('a', { size: 12, color: '#000000', font: own.family, bold: false }) !== null; };
const seen = (doc: Doc): Layer[] => doc.all().filter(({ inside, kind, shown, width }) => !inside && shown && width > 0 && kind !== 'adjustment');

/** `only`: just these layers; what else is wrong with a file was so before. `picture`: the finished one; without it contrast is not measured. */
export function faultsIn(doc: Doc, picture: Picture | null, how: CheckHow = {}, only?: (layer: Layer) => boolean): Fault[] {
  const wrong = Object.keys(how).find((key) => !OPTIONS.includes(key)), { colors, contrast = HARD_TO_TELL, fonts, smallest = SMALLEST } = how;
  if (wrong) throw new Error(`check has no option “${wrong}”. It has: ${OPTIONS.join(', ')}.`);
  const given = colors?.map((color) => { const [r, g, b] = readColor(color); return { color, lab: srgb8ToLab(r, g, b) }; }), plain = (font: string): string => font.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ''), faults: Fault[] = [];
  for (const layer of seen(doc)) {
    if (only && !only(layer)) continue;
    const { name, right, left, top, bottom } = layer, say = (what: Fault['what'], words: string): void => { faults.push({ layer: layer.path, what, say: `“${name}” ${words}` }); };
    if (layer.kind === 'text') {
      const over = Math.max(-left, -top, right - doc.width, bottom - doc.height), size = layer.fontSize ?? smallest, lacks = layer.fonts.filter((font) => !isOnMac(doc, font)), others = fonts ? layer.fonts.filter((font) => !fonts.some((one) => plain(font).includes(plain(one)))) : [];
      if (over > 1) say('cut off', `runs ${Math.round(over).toString()} pixels over the edge.`);
      if (size < smallest) say('too small', `has letters of ${size.toFixed(0)} pixels, and ${smallest.toString()} are the least.`);
      if (lacks.length) say('font', `needs the font ${lacks.join(', ')}, which is not on this Mac${layer.whyOld ? ': the new words are in the file, but it still looks as before until they are clicked into in Photoshop, where that font is' : ''}.`);
      if (others.length) say('font', `is set in ${others.join(', ')}, which is none of the given fonts.`);
      const now = picture && !layer.whyOld ? standsOut(picture, layer) : 21;
      if (now < contrast) say('contrast', `can hardly be told from what lies under it: a contrast of ${now.toFixed(1)}, and ${contrast.toString()} is the least.`);
    }
    if (given) for (const color of layer.colors) {
      const [r, g, b] = readColor(color), lab = srgb8ToLab(r, g, b), [near] = given.map((one) => ({ ...one, far: deltaE2000Lab(one.lab, lab) })).sort((one, other) => one.far - other.far);
      if (near && near.far > SAME_COLOR) say('color', `has the color ${color}, which is none of the given ones; the nearest is ${near.color}.`);
    }
  }
  return faults;
}

// ── What must survive ──

const idOf = ({ blocks }: LayerRecord): number => { const data = blocks.find(({ key }) => key === 'lyid')?.data; return data && data.length >= 4 ? new DataView(data.buffer, data.byteOffset).getUint32(0) : 0; };
const isSame = (one: Uint8Array, other: Uint8Array): boolean => { if (one.length !== other.length) return false; for (let at = 0; at < one.length; at += 1) if (one[at] !== other[at]) return false; return true; };
/** What a change of words, color, picture or place writes anew; every other block of a changed layer must be the bytes it was. */
const WRITTEN: ReadonlySet<string> = new Set(['TySh', 'SoLd', 'SoLE', 'PlLd', 'plLd', 'SoCo', 'vscg', 'lfx2', 'lrFX', 'lmfx', 'lfxs', 'fxrp', 'vmsk', 'vsms', 'vogk']);
/** The small preview, a mark that the finished picture is old, and which layer was selected. */
const RESOURCES: ReadonlySet<number> = new Set([1036, 1057, 1024, 1069]), LISTS: ReadonlySet<string> = new Set(['Txt2', ...LINKED]);

/** Reads the saved bytes back and compares them with the file as it was given. Empty when all that nobody named is the same to the byte. `named`: the places of the changed layers in the list of records. */
export function lostIn(before: PsdParts, saved: Uint8Array, named: ReadonlySet<number>): string[] {
  const now = splitPsd(saved), lost: string[] = [], name = ({ name: own }: LayerRecord): string => new TextDecoder('latin1').decode(own.subarray(1, 1 + own[0]!));
  for (const side of ['width', 'height', 'depth', 'mode', 'version'] as const) if (before[side] !== now[side]) lost.push(`its ${side} is another`);
  if (!isSame(before.modeData, now.modeData) || !isSame(before.globalMask, now.globalMask)) lost.push('a part of its head is another');
  if (before.records.length !== now.records.length) return [...lost, `it has ${now.records.length.toString()} layer records, not ${before.records.length.toString()}`];
  for (const [at, was] of before.records.entries()) {
    const is = now.records[at]!, called = `“${name(was)}”`, isNamed = named.has(at);
    if (idOf(was) !== idOf(is) || !isSame(was.name, is.name)) { lost.push(`${called} is not in its place`); continue; }
    if (was.blend !== is.blend || was.clipping !== is.clipping || was.opacity !== is.opacity || !isSame(was.ranges, is.ranges)) lost.push(`${called} mixes in another way`);
    const keys = is.blocks.map(({ key }) => key);
    for (const [n, { data, key }] of was.blocks.entries()) {
      if (keys[n] !== key) { lost.push(`${called} lost its part ${key}`); break; }
      if (!(isNamed && WRITTEN.has(key)) && !isSame(data, is.blocks[n]!.data)) lost.push(`${called} has another part ${key}`);
    }
    const masks = (record: LayerRecord): Uint8Array[] => record.channels.filter(({ id }) => id < -1).map(({ data }) => data), [old, own] = [masks(was), masks(is)];
    if (old.length !== own.length || old.some((data, n) => !isSame(data, own[n]!)) || was.mask.length !== is.mask.length) lost.push(`${called} has another mask`);
    if (!isNamed && (was.flags !== is.flags || !isSame(was.mask, is.mask) || was.channels.length !== is.channels.length || was.channels.some(({ data }, n) => !isSame(data, is.channels[n]!.data)) || (['left', 'top', 'right', 'bottom'] as const).some((side) => was.rect[side] !== is.rect[side]))) lost.push(`${called} is changed, and nobody named it`);
  }
  for (const { data, id } of before.resources) if (!RESOURCES.has(id)) { const own = now.resources.find((one) => one.id === id); if (!own || !isSame(data, own.data)) lost.push(`its part ${id.toString()} is ${own ? 'another' : 'gone'}`); }
  for (const { data, key } of before.blocks) if (!LISTS.has(key) && key !== before.layersIn) { const own = now.blocks.find((one) => one.key === key); if (!own || !isSame(data, own.data)) lost.push(`its part ${key} is ${own ? 'another' : 'gone'}`); }
  // A file inside a smart object may only go, or be another one, when no layer shows it any more.
  const files = ({ blocks }: PsdParts): ReturnType<typeof entriesOf> => blocks.filter(({ key }) => LINKED.includes(key)).flatMap(entriesOf), there = files(now), shown = now.records.flatMap(({ blocks }) => blocks.filter(({ key }) => key === 'SoLd' || key === 'SoLE' || key === 'PlLd').map(({ data }) => new TextDecoder('latin1').decode(data).replaceAll('\0', '')));
  for (const file of files(before)) if (shown.some((data) => data.includes(file.id)) && !there.some(({ bytes, id }) => id === file.id && isSame(bytes, file.bytes))) lost.push('the file inside a smart object that nobody named is another');
  return lost;
}
