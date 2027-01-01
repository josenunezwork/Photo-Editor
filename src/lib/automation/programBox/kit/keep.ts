/** `keep` and `kept`: pictures, things that were cut out, and values that stay for the next program. A mistake after a `keep` does not take it back. */
import { CAREFUL } from '@/lib/automation/programBox/seenWords';
import { heldIn, KEPT, MOST_KEPT, outName, savedName, weighs, type KeptFacts, type KeptSaid } from '@/lib/automation/programBox/keptNames';

import { nameKey } from '@/lib/automation/programBox/fileNames';

import { qualityOf, rememberQuality } from './fileWeight';
import { quoted, type KitFolder } from './folder';
import { Mask } from './maskOf';
import { fileOf, known, stepOf } from './photoTools';
import { checkedPicture, type Picture } from './pictures';
import { standingSignsOf } from './standing';
import { laidOn } from './whole';

/** Pictures that a line made, by its key. */
export const lineOf = new WeakMap<object, string>();
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u, MOST_VALUE = 400_000;
export const plainName = (name: unknown): string => {
  const plain = typeof name === 'string' ? name.trim().replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '') : '';
  if (!NAME.test(plain)) throw new Error('keep(name, what) and kept(name) take a short name of letters and numbers first, like "jar".');
  return plain;
};
/** A line that names no file is saved as its `result`, or as `result-mug` for its photo: that is a name at the desk, and none for the owner. */
const isFile = (file: string | undefined): file is string => file !== undefined && !/^result(?:[-_ ]?\d*|-.*(?<!\.(?:png|jpe?g|webp|tiff?)))$/iu.test(file.trim());
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'height' in value;
/** A mask has one number for each pixel. It goes out as a gray picture, so that it can be looked at. */
const isMask = (value: unknown): value is Mask => value instanceof Mask || (isPicture(value) && value.data.length === value.width * value.height);
const grayOf = (data: ArrayLike<number>): Uint8Array => { const out = new Uint8Array(data.length * 4), pixels = new Uint32Array(out.buffer); for (let at = 0; at < data.length; at += 1) pixels[at] = (0xff000000 | data[at]! * 0x010101) >>> 0; return out; };
const oneOf = ({ data }: Picture): Uint8Array => { const out = new Uint8Array(data.length / 4); for (let at = 0; at < out.length; at += 1) out[at] = data[at * 4]!; return out; };

/** A mask as it is kept: 0 to 255. One that was reckoned from 0 to 1 would be black, so it is refused. */
function bytesOf(name: string, data: Iterable<number> & ArrayLike<number>): Uint8Array {
  let most = 0;
  if (data instanceof Uint8Array) { for (let at = 0; at < data.length && most < 2; at += 1) if (data[at]! > most) most = data[at]!; } else
  // What stands a hair beside the range comes from rounding.
  for (const one of data) { if (!Number.isFinite(one) || one < -0.5 || one > 255.5) throw new Error(`“${name}” is no mask: it holds ${String(one)}, and a mask goes from 0 to 255.`); most = Math.max(most, one); }
  if (most > 0 && most <= 1) throw new Error(`“${name}”: a mask goes from 0 to 255, this one from 0 to 1. Multiply it by 255.`);
  return data instanceof Uint8Array ? data : Uint8Array.from(data, (one) => Math.min(255, Math.max(0, Math.round(one))));
}
/** A value as it can be kept: a Map and a Set as lists, and no number that is none. */
const DEEPEST = 40;
function plainValue(name: string, value: unknown, deep = 0): unknown {
  if (deep > DEEPEST) throw new Error(`“${name}” holds itself, or one in the other more than ${DEEPEST.toString()} times: keep the parts by themselves.`);
  if (value instanceof Map || value instanceof Set) return [...value].map((one) => plainValue(name, one, deep + 1));
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`“${name}” holds ${String(value)}, which cannot be kept: see where it comes from.`);
  if (['bigint', 'function', 'symbol'].includes(typeof value)) throw new Error(`“${name}” holds a ${typeof value}, and that cannot be kept: a number, a text, a list or an object of these can.`);
  if (isPicture(value)) throw new Error(`Keep each picture under a name of its own: “${name}” holds several things.`);
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.from(value as unknown as ArrayLike<number>, (one) => plainValue(name, one, deep + 1));
  if (Array.isArray(value)) return value.map((one) => plainValue(name, one, deep + 1));
  if (typeof value === 'object' && value !== null && !('toJSON' in value) && !(value instanceof DataView)) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plainValue(name, one, deep + 1)]));
  return value;
}
/** A box as `seen` gives it: a list of four, and `box.left` as well. */
const asBox = (value: unknown): unknown => (Array.isArray(value) && value.length === 4 && value.every((one) => typeof one === 'number') ? Object.defineProperties(value, { left: { value: value[0] as number }, top: { value: value[1] as number }, right: { value: value[2] as number }, bottom: { value: value[3] as number } }) : value);
/** The same once more, with all that is known of it: for whoever may write into it. */
export function copyOfKept(value: unknown): unknown {
  if (value instanceof Mask) { const photo = photoOf(value); return photo ? new Mask(photo, value.data.slice(), value.wrong) : value; }
  if (isPicture(value)) {
    if (value.data.length === value.width * value.height) return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(value), data: { value: Uint8Array.from(value.data), enumerable: true, writable: true, configurable: true } });
    const copy = { ...value, data: value.data.slice() }, file = fileOf(value), step = stepOf(value), line = lineOf.get(value);
    if (line !== undefined) lineOf.set(copy, line);
    return step !== null ? known(copy, { step }) : file !== null ? known(copy, { file }) : copy;
  }
  return typeof value === 'object' && value !== null ? asBox(JSON.parse(JSON.stringify(value))) : value;
}
/** Every so many numbers of it: enough to tell that a picture is another one by now. */
const PRINT_STEP = 97;
const printOf = ({ data }: Picture): number => { let print = 2166136261; for (let at = 0; at < data.length; at += PRINT_STEP) print = Math.imul(print ^ data[at]!, 16777619) >>> 0; return print; };
/** Numbers without the picture they were of. Its tools say how they come back. */
function bare(name: string, { height, width }: Picture, data: Uint8Array): object {
  const tools = Object.getOwnPropertyNames(Mask.prototype).filter((one) => typeof Object.getOwnPropertyDescriptor(Mask.prototype, one)?.value === 'function' && one !== 'constructor');
  return Object.defineProperties({ width, height, data }, Object.fromEntries(tools.map((tool) => [tool, { value: () => { throw new Error(`This mask has no picture any more. Lay it on one first: maskOf(photo, await kept('${name}')).${tool}(…)`); } }])));
}

const photoOf = (mask: Mask): Picture | null => (mask as unknown as { photo?: Picture }).photo ?? null;

const LARGEST = 3;
const sizeText = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6)).toString()} MB`);
/** What is kept, on the shelf and by this program, and its sum. */
class Weights {
  constructor(private readonly by: Map<string, number>) {}
  free(name: string): void { this.by.delete(name); }
  /** `isSaved`: it goes to the owner all the same, so it counts and is not refused. What gets no heavier by it is never refused either. */
  put(name: string, bytes: number, isSaved: boolean): void {
    const before = this.by.get(name) ?? 0, sum = [...this.by.values()].reduce((all, one) => all + one, bytes - before);
    if (!isSaved && bytes > before && sum > MOST_KEPT) {
      const largest = [...this.by].filter(([one]) => one !== name).sort((one, other) => other[1] - one[1]).slice(0, LARGEST).map(([one, own]) => `“${one}” ${sizeText(own)}`);
      throw new Error(`keep('${name}', …) would make ${sizeText(sum)} of kept things, and it may be ${sizeText(MOST_KEPT)}: half of the ${sizeText(MOST_KEPT * 2)} that a box can hold. ${largest.length ? `The largest kept now: ${largest.join(', ')}; keep(name, null) lets one go. ` : ''}A smaller copy weighs less: resize(picture, {width: 2000}).`);
    }
    this.by.set(name, bytes);
  }
}

/** `mayStandIn`: whether this program was handed a stand-in for something that is not made yet. */
export function keepFor(folder: KitFolder, mayStandIn: () => boolean = () => false): { readonly keep: (name: string, value: unknown, /** Of a picture: the line that made it. */ line?: string, /** The file that it is saved as, for the owner. */ savedAs?: string) => void; readonly kept: (name: string) => Promise<unknown>; readonly keptHere: (name: string) => unknown } {
  const now = new Map<string, unknown>(), weights = new Weights(heldIn(folder.names));
  /** In this program: which file lies under which name. */
  const files = new Map<string, string>();
  let count = 0;
  /** By their pixels: pictures that were kept in this program. */
  const keptAs = new WeakMap<object, string>();
  /** Masks whose picture nobody has kept yet: when it is, they are kept again as masks of it. */
  const alone = new Map<string, Mask>();
  const mark = (): { readonly mayStandIn?: true } => (mayStandIn() ? { mayStandIn: true } : {});
  const say = (name: string, said: KeptSaid): void => { const text = JSON.stringify(said); if (text.length > MOST_VALUE) throw new Error(`“${name}” is too long to be kept as a value. Pictures and masks are kept as pictures.`); folder.results.push({ kind: 'file', name: outName(name, count, 'json'), bytes: new TextEncoder().encode(text) }); };
  /** What is written into it stays with whoever asked for it, as it does in the next program. */
  const copyOf = (mask: Mask): object => { const photo = photoOf(mask); return photo ? new Mask(photo, mask.data.slice(), mask.wrong) : mask; };
  /** mug.jpg and mug.png are two files: the second one lies beside the first. */
  const besideOthers = (name: string, file: string): string => { let own = name; for (let n = 2; files.has(own) && files.get(own) !== nameKey(file); n += 1) own = `${name} ${n.toString()}`; files.set(own, nameKey(file)); return own; };
  const keepOne: ReturnType<typeof keepFor>['keep'] = (named, value, line, file) => {
      const savedAs = isFile(file) ? file : undefined, name = savedAs === undefined ? plainName(named) : besideOthers(savedName(savedAs), savedAs);
      count += 1;
      if (value === null || value === undefined) { weights.free(name); now.set(name, null); say(name, { is: 'gone' }); return; }
      if (!isPicture(value) && !isMask(value)) {
        const text = JSON.stringify(plainValue(name, value)) as string | undefined;
        if (text === undefined) throw new Error(`“${name}” is nothing that can be kept: a picture, a number, a text, a list or an object of these.`);
        weights.put(name, weighs.value(text), false);
        now.set(name, JSON.parse(text)); say(name, { is: 'value', value: JSON.parse(text) as unknown, ...mark() });
        return;
      }
      if (isMask(value)) {
        const { height, width } = value, data = bytesOf(name, value.data), photo = value instanceof Mask ? photoOf(value) : null, of = photo && (fileOf(photo) ?? keptAs.get(photo.data)), wrong = value instanceof Mask ? value.wrong : [];
        weights.put(name, weighs.mask(value), savedAs !== undefined);
        const own = value instanceof Mask ? copyOf(value) as Mask : { width, height, data: data.slice() };
        now.set(name, own); say(name, { is: 'picture', facts: { left: 0, top: 0, isMask: true, ...(of && photo ? { of, was: { width, height, print: printOf(photo) } } : {}), ...(wrong.length ? { wrong } : {}), ...mark() } });
        if (own instanceof Mask && !of) alone.set(name, own); else alone.delete(name);
        folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, bytes: grayOf(data) });
        return;
      }
      weights.put(name, weighs.picture(checkedPicture(value)), savedAs !== undefined);
      const { data, height, width } = value, { cutOff, foot, name: called } = value as Partial<KeptFacts>, step = stepOf(value), own = { ...value, data: data.slice() }, quality = qualityOf(value);
      if (quality !== undefined) rememberQuality(own, quality);
      if (line !== undefined) lineOf.set(own, line);
      now.set(name, step === null ? own : known(own, { step }));
      // A mask of it that is kept later finds it under this name.
      keptAs.set(value.data, `${KEPT}${name}.png`);
      say(name, { is: 'picture', facts: { left: Math.round(value.left || 0), top: Math.round(value.top || 0), ...(typeof foot === 'number' ? { foot } : {}), ...(Array.isArray(cutOff) ? { cutOff } : {}), ...(typeof called === 'string' ? { name: called } : {}), ...(step === null ? {} : { step }), ...(line === undefined ? {} : { line }), ...(savedAs === undefined ? {} : { savedAs }), ...(quality === undefined ? {} : { quality }), ...mark() } });
      folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, ...laidOn(value), bytes: new Uint8Array(data) });
      for (const sign of standingSignsOf(value)) folder.print(`${CAREFUL}in ${name} ${sign}`);
      for (const [its, mask] of [...alone]) if (photoOf(mask)?.data === value.data && now.get(its) === mask) keepOne(its, mask);
  };
  /** What this program itself has kept, a copy of it, at once; undefined where it has not. */
  const keptHere = (name: string): unknown => {
    const own = now.get(name) ?? undefined;
    if (own === undefined) return undefined;
    if (own instanceof Mask) return copyOf(own);
    if (isMask(own)) return bare(name, own as unknown as Picture, Uint8Array.from((own as unknown as Picture).data));
    if (isPicture(own)) { const copy = { ...own, data: own.data.slice() }, step = stepOf(own), line = lineOf.get(own); if (line !== undefined) lineOf.set(copy, line); return step === null ? copy : known(copy, { step }); }
    return asBox(JSON.parse(JSON.stringify(own)));
  };
  return {
    keep: keepOne, keptHere,
    kept: async (named) => {
      const name = plainName(named);
      const own = keptHere(name);
      if (own !== undefined) return own;
      const all = folder.names.filter((one) => one.startsWith(KEPT) && one.endsWith('.json') && !one.startsWith(`${KEPT}~`)).map((one) => one.slice(KEPT.length, -5)), found = now.has(name) ? undefined : all.find((one) => one === name) ?? all.find((one) => one.toLowerCase() === name.toLowerCase());
      if (found === undefined) throw new Error(`Nothing is kept as “${name}”. Kept are: ${quoted(all)}.`);
      const facts = await folder.read(`${KEPT}${found}.json`);
      if (!(facts instanceof Uint8Array)) throw new Error(`“${name}” cannot be read.`);
      const said = JSON.parse(new TextDecoder().decode(facts)) as KeptSaid;
      if (said.is === 'value') return asBox(said.value);
      const file = `${KEPT}${found}.png`, picture = await folder.read(file);
      if (!picture || picture instanceof Uint8Array || said.is !== 'picture') throw new Error(`“${name}” cannot be read.`);
      const { isMask: isOne, line, mayStandIn: _, quality, savedAs: _file, of, step, was, wrong, ...where } = said.facts;
      if (isOne) {
        const numbers = oneOf(picture), isThere = of !== undefined && folder.names.includes(of), photo = isThere ? await folder.read(of) : null;
        // Of a picture that nobody kept only its numbers are left: `maskOf(photo, kept)` lays them on one again.
        if (!photo || photo instanceof Uint8Array || of === undefined) { if (of !== undefined) folder.print(`${CAREFUL}the picture that the mask “${name}” was made of is no longer kept. Lay it on another one: maskOf(photo, await kept('${name}')).`); return bare(name, picture, numbers); }
        const called = of.startsWith(KEPT) ? of.slice(KEPT.length, -4) : of;
        if (photo.width !== picture.width || photo.height !== picture.height) { folder.print(`${CAREFUL}“${called}” has another size than when the mask “${name}” was made of it, so the mask comes without it.`); return bare(name, picture, numbers); }
        if (was && was.print !== printOf(photo)) folder.print(`“${called}” has changed since the mask “${name}” was made; the mask lies on what it is now. maskOf(photo, await kept('${name}')) lays it on another picture.`);
        // A kept one has a place in its own photo, and that stands beside it.
        const its = of.startsWith(KEPT) ? await folder.read(`${of.slice(0, -4)}.json`) : null, own = its instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(its)) as KeptSaid : null, at = own?.is === 'picture' ? { left: own.facts.left, top: own.facts.top } : {};
        return new Mask(known({ ...photo, ...at }, { file: of }), numbers, (wrong ?? []) as Mask['wrong']);
      }
      const back = known({ ...picture, ...where }, step === undefined ? { file } : { step });
      if (line !== undefined) lineOf.set(back, line);
      if (quality !== undefined) rememberQuality(back, quality);
      return back;
    },
  };
}
