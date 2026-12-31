/** Places on a line under front 4: a number counts the photo as it was seen, and is never guessed to be anything else; what code has measured is handed over as it is. */
import { fromSeen, toSeen, type CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { Outline } from './linePieces';
import { Mask } from './maskOf';
import type { Box, Picture } from './pictures';
import { isOutline } from './places';

/** So far past an edge a place may go on, as a share of that side: there the photo cuts a thing off. */
const PAST = 0.12;
/** `seen` for lines: a place, a spot or an outline in the photo's own pixels. */
export const strictly = (counted: CountedAs) => (photo: { readonly width: number; readonly height: number }, place: readonly number[] | Outline): number[] | number[][] => {
  const isLine = isOutline(place), all = isLine ? (place as Outline).flat() : place as readonly number[], [wide, high] = toSeen([photo.width, photo.height], photo, counted) as [number, number];
  if (!isLine && all.length === 4 && (all[0]! >= all[2]! || all[1]! >= all[3]!)) throw new Error(`[${all.join(', ')}] holds nothing: a box is [left, top, right, bottom], so the third number is larger than the first and the fourth larger than the second.`);
  const off = all.findIndex((one, n) => { const side = n % 2 ? high : wide; return one > side * (1 + PAST) || one < -side * PAST; });
  if (off >= 0) {
    const from = off - off % 2, told = isLine || all.length !== 4 ? all.slice(from, from + 2) : all;
    throw new Error(`[${told.map((one) => Number(one.toFixed(1))).join(', ')}] lies outside of the photo, which is ${Math.round(wide).toString()} by ${Math.round(high).toString()} as you see it: a place on a line counts those pixels. What code has measured is handed over as it is, and no number is typed again: photo.only(await found[1].mask), or the \`box\` of that mask.`);
  }
  const own = fromSeen(all, photo, counted);
  return isLine ? place.map((_, n) => own.slice(n * 2, n * 2 + 2)) : own;
};

/** Boxes that code was given, each with the picture or the mask in whose pixels it lies. */
const LIES = new WeakMap<object, Picture | Mask>();
// Not in maskOf.ts: workers of the app load that one, and have no room for it.
const boxOf = Object.getOwnPropertyDescriptor(Mask.prototype, 'box')!.get as (this: Mask) => Box;
Object.defineProperty(Mask.prototype, 'box', { configurable: true, get(this: Mask): Box { const box = boxOf.call(this); LIES.set(box, this); return box; } });

/** The boxes of `facts`, which count as a line does, each as the place it is in the photo's own pixels. */
const FACTS = new WeakMap<object, { readonly box: Box; readonly size: { readonly width: number; readonly height: number } }>();
export const noteFacts = (box: object, own: Box, size: { readonly width: number; readonly height: number }): void => { FACTS.set(box, { box: own, size }); };
/** What a command that counts a picture's own pixels is given: the box of `facts` as that place in this picture. */
function inItsPixels(value: unknown, of: Picture | Mask | undefined, deep = 1): unknown {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || 'data' in value) return value;
  const facts = FACTS.get(value);
  if (facts) {
    const { box, size } = facts;
    if (!of || of.width !== size.width || of.height !== size.height) throw new Error(`This box was measured in the photo of ${size.width.toString()} by ${size.height.toString()} pixels, and the picture here ${of ? `is ${of.width.toString()} by ${of.height.toString()}` : 'is none'}: hand over \`await photo\`, or measure in this very picture, px.bounds(mask).`);
    return box;
  }
  if (!deep || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const all = Object.entries(value).map(([name, one]) => [name, inItsPixels(one, of, deep - 1)] as const);
  return all.some(([name, one]) => one !== (value as Record<string, unknown>)[name]) ? Object.fromEntries(all) : value;
}

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
/** Four numbers in a list are typed ones, also where they have names. */
const isBox = (value: object): value is Box => !Array.isArray(value) && SIDES.every((side) => typeof (value as Partial<Box>)[side] === 'number');
function note(made: unknown, of: Picture | Mask, deep = 2): void {
  if (typeof made !== 'object' || made === null || ArrayBuffer.isView(made) || made instanceof Mask || 'data' in made) return;
  if (isBox(made)) { if (!LIES.has(made)) LIES.set(made, of); } else if (deep) for (const one of Object.values(made).slice(0, 1000)) note(one, of, deep - 1);
}
const isMeasured = (value: unknown): value is Picture | Mask => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'height' in value;
/** A command of code's own that measures a picture: what boxes it gives are known on a line as places in that picture. */
export const measuring = <A extends readonly unknown[], R>(command: (...given: A) => R) => (...given: A): R => {
  const of = given.find(isMeasured), made = command(...given.map((one) => inItsPixels(one, of)) as unknown as A);
  if (of) { if (made instanceof Promise) made.then((one: unknown) => { note(one, of); }, () => undefined); else note(made, of); }
  return made;
};
/** The same for all that the deep floor holds; what it has not it refuses itself. */
export function measuringAll<T extends object>(kit: T): T {
  const all = Object.create(null) as Record<string, unknown>;
  for (const [name, { enumerable, value }] of Object.entries(Object.getOwnPropertyDescriptors(kit))) Object.defineProperty(all, name, { enumerable, value: typeof value === 'function' ? measuring(value as (...given: unknown[]) => unknown) : value });
  return new Proxy(Object.freeze(all), { get: (own, name) => (Object.hasOwn(own, name) ? own[name as string] : Reflect.get(kit, name, kit) as unknown) }) as T;
}

/** What a step was given, with each such box as the place that it is. A box written by hand is none: nobody can say which pixels it counts. */
export function handedOver(value: unknown, asPlace: (box: Box, of: Picture | Mask) => Mask): unknown {
  // Lines and masks are places already, and one that has to be waited for may not even be asked for a side.
  if (typeof value !== 'object' || value === null || 'data' in value || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) return value;
  if (isBox(value)) {
    const of = LIES.get(value);
    if (of) return asPlace(value, of);
    if (Object.keys(value).length === SIDES.length) throw new Error(`{left, top, right, bottom} from your own code does not say which pixels it counts. A place on a line is [left, top, right, bottom], as you see the photo; what was measured is handed over as it is, (await found[1].mask).box, or as a mask, px.mask(await photo, [left, top, right, bottom]).`);
  }
  if (Array.isArray(value)) return value.some((one) => typeof one === 'object' && handedOver(one, asPlace) !== one) ? value.map((one) => handedOver(one, asPlace)) : value;
  const all = Object.entries(value).map(([name, one]) => [name, handedOver(one, asPlace)] as const);
  return all.some(([name, one]) => one !== (value as Record<string, unknown>)[name]) ? Object.fromEntries(all) : value;
}
