/** `keep` and `kept`: pictures, things that were cut out, and values that stay for the next program. A mistake after a `keep` does not take it back. */
import { CAREFUL } from '@/lib/automation/programBox/seenWords';
import { KEPT, outName, type KeptFacts, type KeptSaid } from '@/lib/automation/programBox/keptNames';

import { quoted, type KitFolder } from './folder';
import { Mask } from './maskOf';
import { fileOf, known, stepOf } from './photoTools';
import { checkedPicture, type Picture } from './pictures';
import { standingSignsOf } from './standing';
import { laidOn } from './whole';

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u, MOST_VALUE = 400_000;
const plainName = (name: unknown): string => {
  const plain = typeof name === 'string' ? name.trim().replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '') : '';
  if (!NAME.test(plain)) throw new Error('keep(name, what) and kept(name) take a short name of letters and numbers first, like "jar".');
  return plain;
};
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'height' in value;
/** A mask has one number for each pixel. It goes out as a gray picture, so that it can be looked at. */
const isMask = (value: unknown): value is Mask => value instanceof Mask || (isPicture(value) && value.data.length === value.width * value.height);
const grayOf = (data: ArrayLike<number>): Uint8Array => { const out = new Uint8Array(data.length * 4); for (let at = 0; at < data.length; at += 1) { out.fill(data[at]!, at * 4, at * 4 + 3); out[at * 4 + 3] = 255; } return out; };
const oneOf = ({ data }: Picture): Uint8Array => { const out = new Uint8Array(data.length / 4); for (let at = 0; at < out.length; at += 1) out[at] = data[at * 4]!; return out; };

/** A mask as it is kept: 0 to 255. One that was reckoned from 0 to 1 would be black, so it is refused. */
function bytesOf(name: string, data: Iterable<number> & ArrayLike<number>): Uint8Array {
  let most = 0;
  for (const one of data) { if (!Number.isFinite(one) || one < 0 || one > 255) throw new Error(`“${name}” is no mask: it holds ${String(one)}, and a mask goes from 0 to 255.`); most = Math.max(most, one); }
  if (most > 0 && most <= 1) throw new Error(`“${name}”: a mask goes from 0 to 255, this one from 0 to 1. Multiply it by 255.`);
  return data instanceof Uint8Array ? data : Uint8Array.from(data, Math.round);
}
/** A value as it can be kept: a Map and a Set as lists, and no number that is none. */
function plainValue(name: string, value: unknown): unknown {
  if (value instanceof Map || value instanceof Set) return [...value].map((one) => plainValue(name, one));
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`“${name}” holds ${String(value)}, which cannot be kept: see where it comes from.`);
  if (isPicture(value)) throw new Error(`Keep each picture under a name of its own: “${name}” holds several things.`);
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.from(value as unknown as ArrayLike<number>, (one) => plainValue(name, one));
  if (Array.isArray(value)) return value.map((one) => plainValue(name, one));
  if (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plainValue(name, one)]));
  return value;
}
/** Every so many numbers of it: enough to tell that a picture is another one by now. */
const PRINT_STEP = 389;
const printOf = ({ data }: Picture): number => { let print = 2166136261; for (let at = 0; at < data.length; at += PRINT_STEP) print = Math.imul(print ^ data[at]!, 16777619) >>> 0; return print; };
/** Numbers without the picture they were of. Its tools say how they come back. */
function bare(name: string, { height, width }: Picture, data: Uint8Array): object {
  const tools = Object.getOwnPropertyNames(Mask.prototype).filter((one) => typeof Object.getOwnPropertyDescriptor(Mask.prototype, one)?.value === 'function' && one !== 'constructor');
  return Object.defineProperties({ width, height, data }, Object.fromEntries(tools.map((tool) => [tool, { value: () => { throw new Error(`This mask has no picture any more. Lay it on one first: maskOf(photo, await kept('${name}')).${tool}(…)`); } }])));
}

const photoOf = (mask: Mask): Picture | null => (mask as unknown as { photo?: Picture }).photo ?? null;

/** `mayStandIn`: whether this program was handed a stand-in for something that is not made yet. */
export function keepFor(folder: KitFolder, mayStandIn: () => boolean = () => false): { readonly keep: (name: string, value: unknown) => void; readonly kept: (name: string) => Promise<unknown> } {
  const now = new Map<string, unknown>();
  let count = 0;
  /** By their pixels: pictures that were kept in this program. */
  const keptAs = new WeakMap<object, string>();
  const mark = (): { readonly mayStandIn?: true } => (mayStandIn() ? { mayStandIn: true } : {});
  const say = (name: string, said: KeptSaid): void => { const text = JSON.stringify(said); if (text.length > MOST_VALUE) throw new Error(`“${name}” is too long to be kept as a value. Pictures and masks are kept as pictures.`); folder.results.push({ kind: 'file', name: outName(name, count, 'json'), bytes: new TextEncoder().encode(text) }); };
  return {
    keep: (named, value) => {
      const name = plainName(named);
      count += 1;
      if (value === null || value === undefined) { now.set(name, null); say(name, { is: 'gone' }); return; }
      if (!isPicture(value) && !isMask(value)) {
        const text = JSON.stringify(plainValue(name, value)) as string | undefined;
        if (text === undefined) throw new Error(`“${name}” is nothing that can be kept: a picture, a number, a text, a list or an object of these.`);
        now.set(name, JSON.parse(text)); say(name, { is: 'value', value: JSON.parse(text) as unknown, ...mark() });
        return;
      }
      if (isMask(value)) {
        const { height, width } = value, data = bytesOf(name, value.data), photo = value instanceof Mask ? photoOf(value) : null, of = photo && (fileOf(photo) ?? keptAs.get(photo.data)), wrong = value instanceof Mask ? value.wrong : [];
        now.set(name, value instanceof Mask ? value : { width, height, data }); say(name, { is: 'picture', facts: { left: 0, top: 0, isMask: true, ...(of && photo ? { of, was: { width, height, print: printOf(photo) } } : {}), ...(wrong.length ? { wrong } : {}), ...mark() } });
        folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, bytes: grayOf(data) });
        return;
      }
      const { data, height, width } = checkedPicture(value), { cutOff, foot, name: called } = value as Partial<KeptFacts>, step = stepOf(value), own = { ...value, data: data.slice() };
      now.set(name, step === null ? own : known(own, { step }));
      // A mask of it that is kept later finds it under this name.
      keptAs.set(value.data, `${KEPT}${name}.png`);
      say(name, { is: 'picture', facts: { left: Math.round(value.left || 0), top: Math.round(value.top || 0), ...(typeof foot === 'number' ? { foot } : {}), ...(Array.isArray(cutOff) ? { cutOff } : {}), ...(typeof called === 'string' ? { name: called } : {}), ...(step === null ? {} : { step }), ...mark() } });
      folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, ...laidOn(value), bytes: new Uint8Array(data) });
      for (const sign of standingSignsOf(value)) folder.print(`${CAREFUL}in ${name} ${sign}`);
    },
    kept: async (named) => {
      const name = plainName(named);
      if (now.has(name)) { const own = now.get(name); if (isMask(own)) return own; if (isPicture(own)) { const copy = { ...own, data: own.data.slice() }, step = stepOf(own); return step === null ? copy : known(copy, { step }); } if (own !== null) return own; }
      const all = folder.names.filter((one) => one.startsWith(KEPT) && one.endsWith('.json') && !one.startsWith(`${KEPT}~`)).map((one) => one.slice(KEPT.length, -5)), found = now.has(name) ? undefined : all.find((one) => one === name) ?? all.find((one) => one.toLowerCase() === name.toLowerCase());
      if (found === undefined) throw new Error(`Nothing is kept as “${name}”. Kept are: ${quoted(all)}.`);
      const facts = await folder.read(`${KEPT}${found}.json`);
      if (!(facts instanceof Uint8Array)) throw new Error(`“${name}” cannot be read.`);
      const said = JSON.parse(new TextDecoder().decode(facts)) as KeptSaid;
      if (said.is === 'value') return said.value;
      const file = `${KEPT}${found}.png`, picture = await folder.read(file);
      if (!picture || picture instanceof Uint8Array || said.is !== 'picture') throw new Error(`“${name}” cannot be read.`);
      const { isMask: isOne, mayStandIn: _, of, step, was, wrong, ...where } = said.facts;
      if (isOne) {
        const numbers = oneOf(picture), isThere = of !== undefined && folder.names.includes(of), photo = isThere ? await folder.read(of) : null;
        // Of a picture that nobody kept only its numbers are left: `maskOf(photo, kept)` lays them on one again.
        if (!photo || photo instanceof Uint8Array || of === undefined) { if (of !== undefined) folder.print(`${CAREFUL}the picture that the mask “${name}” was made of is no longer kept. Lay it on another one: maskOf(photo, await kept('${name}')).`); return bare(name, picture, numbers); }
        const called = of.startsWith(KEPT) ? of.slice(KEPT.length, -4) : of;
        if (photo.width !== picture.width || photo.height !== picture.height) { folder.print(`${CAREFUL}“${called}” has another size than when the mask “${name}” was made of it, so the mask comes without it.`); return bare(name, picture, numbers); }
        if (was && was.print !== printOf(photo)) folder.print(`“${called}” has changed since the mask “${name}” was made; the mask lies on what it is now. maskOf(photo, await kept('${name}')) lays it on another picture.`);
        return new Mask(known(photo, { file: of }), numbers, (wrong ?? []) as Mask['wrong']);
      }
      return known({ ...picture, ...where }, step === undefined ? { file } : { step });
    },
  };
}
