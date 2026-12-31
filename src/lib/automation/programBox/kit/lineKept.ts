/**
 * A line that stays for the next program (photoChain.ts): its picture lies under the name it was kept by, and beside it, in one small file, what
 * the line knows: the newest outline of its thing, where the photo's pixels lie now, and what was done. A step is known again by what it is made
 * of, the line before it and what it was given, so the same steps are not worked out twice; a changed number begins at its own step.
 */
import { KEPT, KEPT_LIST, lineFile, outName, type KeptLines } from '@/lib/automation/programBox/keptNames';

import { Found } from './found';
import type { KitFolder } from './folder';
import { Mask, type WrongPlace } from './maskOf';
import type { State } from './photoChain';
import { known, stepOf } from './photoTools';
import type { Box, Picture } from './pictures';
import type { Thing } from './linePieces';

const LANES = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35] as const;
/** Two numbers of 32 bits: enough that no two states of one wish are taken for each other. */
function printOf(bytes: ArrayBufferView, seed = ''): string {
  const all = new Uint32Array(bytes.byteOffset % 4 ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - bytes.byteLength % 4) : bytes.buffer, bytes.byteOffset % 4 ? 0 : bytes.byteOffset, bytes.byteLength >> 2), rest = new Uint8Array(bytes.buffer, bytes.byteOffset + (bytes.byteLength & ~3), bytes.byteLength & 3);
  let [one, two, three, four] = LANES as unknown as [number, number, number, number];
  const end = all.length & ~3;
  for (let at = 0; at < end; at += 4) {
    one = Math.imul(one ^ all[at]!, 0x01000193) ^ (one >>> 15); two = Math.imul(two ^ all[at + 1]!, 0x01000193) ^ (two >>> 15);
    three = Math.imul(three ^ all[at + 2]!, 0x01000193) ^ (three >>> 15); four = Math.imul(four ^ all[at + 3]!, 0x01000193) ^ (four >>> 15);
  }
  const ending = [...all.subarray(end), ...rest, bytes.byteLength, ...Array.from(seed, (letter) => letter.codePointAt(0)!)], mixed = (from: number, by: number): number => { let sum = from; for (const value of ending) sum = Math.imul(sum ^ value, by) ^ (sum >>> 13); return sum >>> 0; };
  return `${mixed(one ^ Math.imul(three, 0x5bd1e995), 0x01000193).toString(16).padStart(8, '0')}${mixed(two ^ Math.imul(four, 0x5bd1e995), 0x85ebca6b).toString(16).padStart(8, '0')}`;
}
const textPrint = (text: string): string => printOf(new TextEncoder().encode(text));
export const picturePrint = ({ data, height, width }: Picture): string => `${width.toString()}x${height.toString()}-${printOf(data)}`;

/** Something that knows by itself what it is made of; null: nobody can say. */
export interface Known { readonly madeOf: () => Promise<string | null> }
const isKnown = (value: object): value is Known => 'madeOf' in value && typeof value.madeOf === 'function';
/** What a step was given, in letters; null when a rule or a step of the program's own is among it: what that one sees besides its own words, nobody knows. */
async function inLetters(given: unknown): Promise<string | null> {
  if (given === undefined) return '-';
  if (typeof given === 'function') return null;
  if (typeof given !== 'object' || given === null) return JSON.stringify(given);
  if (isKnown(given)) return given.madeOf();
  if (given instanceof Found) return inLetters(given.made ?? await given.mask);
  if (given instanceof Mask) return `mask ${given.width.toString()}-${printOf(given.data)}`;
  if (ArrayBuffer.isView(given)) return printOf(given);
  if ('data' in given && 'width' in given) return `picture ${picturePrint(given as Picture)}`;
  const each = await Promise.all(Object.entries(given).map(async ([name, one]): Promise<string | null> => { const said = await inLetters(one); return said === null ? null : `${name}:${said}`; }));
  return each.includes(null) ? null : `{${each.join(',')}}`;
}
/** The key of a line that is one step longer. */
export async function keyAfter(before: string | null, step: readonly unknown[] | undefined): Promise<string | null> {
  if (before === null || !step) return null;
  const said = await inLetters(step);
  return said === null ? null : textPrint(`${before} ${said}`);
}
export const keyOf = textPrint;
/** Where no one can say how a state came about, it is known by what it holds. */
export const stateKey = (state: State): string => textPrint(`${picturePrint(state.photo)} ${printOf(packed(state, false) ?? new Uint8Array(0))}`);

type Head = Pick<State, 'called' | 'doubt' | 'isColored' | 'isOld' | 'isOnly' | 'isShare' | 'said' | 'soft' | 'way' | 'wrong'> & {
  readonly given: { readonly width: number; readonly height: number };
  readonly on: { readonly is: 'place'; readonly value: unknown } | { readonly is: 'mask'; readonly box: Box; readonly size: { readonly width: number; readonly height: number }; readonly wrong: readonly WrongPlace[] } | { readonly is: 'thing'; readonly facts: object; readonly step: string | null } | null;
  readonly off: Box | null; readonly worn?: Box; readonly hasLaid?: true;
  /** The picture itself is in this file, too: nobody kept it under a name. */
  readonly photo: { readonly width: number; readonly height: number; readonly step: string | null } | null;
};
const MOST_HEAD = 200_000;
const isThing = (on: State['on']): on is Thing => on !== null && 'data' in on && !(on instanceof Mask);
/** Only the place of a mask that holds anything: one number for a pixel. */
function cropped({ box, data, width }: Mask): Uint8Array { const wide = box.right - box.left, out = new Uint8Array(wide * (box.bottom - box.top)); for (let y = box.top; y < box.bottom; y += 1) out.set(data.subarray(y * width + box.left, y * width + box.right), (y - box.top) * wide); return out; }
function uncropped(photo: Picture, { bottom, left, right, top }: Box, part: Uint8Array, wrong: readonly WrongPlace[] = []): Mask { const wide = right - left, data = new Uint8Array(photo.width * photo.height); for (let y = top; y < bottom; y += 1) data.set(part.subarray((y - top) * wide, (y - top + 1) * wide), y * photo.width + left); return new Mask(photo, data, wrong); }

/** `isWhole`: with its picture. Null when it holds what cannot be written down. */
export function packed({ called, doubt = null, formats, given, hasLaid = false, isColored = false, isOld = false, isOnly = false, isShare = false, off, on, photo, said, soft, way, worn, wrong }: State, isWhole: boolean): Uint8Array | null {
  // A list of sizes ends a line: nothing goes on from it.
  if (formats) return null;
  const parts: Uint8Array[] = [];
  let place: Head['on'] = null;
  // A mask of another size than the picture lies on something else than what is kept here.
  if (on instanceof Mask) { if (on.width !== photo.width || on.height !== photo.height) return null; place = { is: 'mask', box: on.box, size: { width: on.width, height: on.height }, wrong: on.wrong }; parts.push(cropped(on)); }
  else if (isThing(on)) { const { cutOff, foot, height, left, name, sure, top, width, wrong: places } = on; place = { is: 'thing', facts: { left, top, width, height, ...(foot === undefined ? {} : { foot }), ...(cutOff ? { cutOff } : {}), ...(name === undefined ? {} : { name }), ...(sure === undefined ? {} : { sure }), ...(places ? { wrong: places } : {}) }, step: stepOf(on) }; parts.push(new Uint8Array(on.data.buffer, on.data.byteOffset, on.data.byteLength)); }
  else if (on) place = { is: 'place', value: [...on] };
  const isOff = off && off.width === photo.width && off.height === photo.height;
  if (isOff) parts.push(cropped(off));
  const around = worn?.cover.width === photo.width && worn.cover.height === photo.height ? worn.cover : null;
  if (around) parts.push(cropped(around));
  if (isWhole) parts.push(new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength));
  const head: Head = { called, said, soft, way, wrong, doubt, isOld, isOnly, isShare, isColored, given: { width: given.width, height: given.height }, on: place, off: isOff ? off.box : null, ...(around ? { worn: around.box } : {}), ...(hasLaid ? { hasLaid } : {}), photo: isWhole ? { width: photo.width, height: photo.height, step: stepOf(photo) } : null }, text = new TextEncoder().encode(JSON.stringify(head));
  if (text.length > MOST_HEAD) return null;
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 4 + text.length));
  new DataView(out.buffer).setUint32(0, text.length); out.set(text, 4);
  let at = 4 + text.length;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
/** `photo`: the picture, where it was kept under a name. */
export function unpacked(bytes: Uint8Array, photo: Picture | null): State | null {
  const long = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0), { given, off, on, photo: own, worn, ...head } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + long))) as Head;
  let at = 4 + long;
  const next = (many: number): Uint8Array => { at += many; return bytes.slice(at - many, at); }, room = ({ bottom, left, right, top }: Box): number => (right - left) * (bottom - top);
  const seen = on?.is === 'mask' ? next(room(on.box)) : null, { height = 0, width = 0 } = on?.is === 'thing' ? on.facts as Partial<Picture> : {}, thing = on?.is === 'thing' ? next(width * height * 4) : null, without = off ? next(room(off)) : null, around = worn ? next(room(worn)) : null;
  const picture = photo ?? (own ? ((): Picture => { const data = next(own.width * own.height * 4), made: Picture = { width: own.width, height: own.height, left: 0, top: 0, data: new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) }; return own.step === null ? made : known(made, { step: own.step }); })() : null);
  if (!picture) return null;
  const cut = thing && on?.is === 'thing' ? { ...on.facts, data: new Uint8ClampedArray(thing.buffer, thing.byteOffset, thing.byteLength) } as unknown as Thing : null;
  return {
    ...head, photo: picture, parts: {}, isBack: true,
    // Places are reckoned with the size of the photo alone.
    given: isSame(given, picture) ? picture : { ...given, left: 0, top: 0, data: new Uint8ClampedArray(0) },
    on: on?.is === 'mask' ? uncropped(picture, on.box, seen!, on.wrong) : cut ? on?.is === 'thing' && on.step !== null ? known(cut, { step: on.step }) : cut : on?.is === 'place' ? on.value as readonly number[] : null, off: off ? uncropped(picture, off, without!) : null, ...(worn ? { worn: { cover: uncropped(picture, worn, around!), over: null, photo: null } } : {}),
  };
}
const isSame = (one: { readonly width: number; readonly height: number }, other: { readonly width: number; readonly height: number }): boolean => one.width === other.width && one.height === other.height;

/** Of all states that one program leaves for the next, so many bytes at most: the rest of a large photo's steps is worked out again. */
const MOST_LEFT = 256 * 1024 * 1024;
export interface LineMemory {
  /** The state that was worked out for this key already, by this program or by one before it. */
  readonly get: (key: string, /** The picture that was kept with it, where it is in hand. */ photo?: Picture) => Promise<State | null>;
  /** Leaves a state for the next program, its picture with it. */
  readonly leave: (key: string, state: State) => void;
  /** Beside a picture that is kept under a name. */
  readonly beside: (key: string, state: State) => void;
}
/** `mayStandIn`: whether the program was handed a stand-in for something that is not made yet: then nothing of it is left. */
export function lineMemory(folder: KitFolder, mayStandIn: () => boolean): LineMemory {
  const names = new Set(folder.names), left = new Set<string>();
  const beside = new Map<string, State>();
  let count = 0, held = 0, list: Promise<KeptLines> | null = null;
  const lines = (): Promise<KeptLines> => { list ??= names.has(KEPT_LIST) ? folder.read(KEPT_LIST).then((bytes) => (bytes instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(bytes)) as KeptLines : {})) : Promise.resolve({}); return list; };
  const put = (key: string, state: State, isWhole: boolean): void => {
    if (mayStandIn() || left.has(key) || (isWhole && (names.has(`${KEPT}${lineFile(key)}.json`) || held + state.photo.data.byteLength > MOST_LEFT))) return;
    const bytes = packed(state, isWhole);
    if (!bytes) return;
    left.add(key); held += bytes.length; count += 1;
    folder.results.push({ kind: 'file', name: outName(lineFile(key), count, 'json'), bytes });
  };
  return {
    get: async (key, photo) => {
      const own = photo && beside.get(key);
      if (own) return { ...own, photo, isBack: true };
      const file = `${KEPT}${lineFile(key)}.json`;
      if (!names.has(file)) return null;
      const bytes = await folder.read(file);
      if (!(bytes instanceof Uint8Array)) return null;
      if (photo) return unpacked(bytes, photo);
      const under = (await lines())[key], picture = under === undefined ? null : await folder.read(`${KEPT}${under}.png`);
      return unpacked(bytes, picture && !(picture instanceof Uint8Array) ? known(picture, { file: `${KEPT}${under!}.png` }) : null);
    },
    leave: (key, state) => { put(key, state, true); }, beside: (key, state) => { beside.set(key, state); put(key, state, false); },
  };
}
