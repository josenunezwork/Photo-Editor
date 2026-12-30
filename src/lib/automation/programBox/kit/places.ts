/** Where something lies, in every form in which a program has it: what the kit hands out itself, it also takes back. */
import type { Picture } from './pictures';

export const numbers = (values: unknown, count: number): values is number[] => Array.isArray(values) && values.length === count && values.every((one) => typeof one === 'number' && Number.isFinite(one));
export const isOutline = (value: unknown): value is number[][] => Array.isArray(value) && value.length >= 3 && value.every((one) => numbers(one, 2));

/** Left, top, right and bottom: as four numbers, or by name, as `areas` and `inkBox` give a place. Null for anything else. */
export function boxIn(value: unknown): number[] | null {
  if (numbers(value, 4)) return [...value];
  if (typeof value !== 'object' || value === null || Array.isArray(value) || 'data' in value) return null;
  const { bottom, left, right, top } = value as Record<string, unknown>, all = [left, top, right, bottom];
  return numbers(all, 4) ? all : null;
}

const drawn = new WeakMap<object, { readonly points: number[][]; readonly width: number; readonly height: number }>();
/** What `traced` gave keeps its line, so that the app, which never saw that cut, can be told where it lies. */
export function rememberLine<T extends Picture>(thing: T, points: readonly (readonly number[])[], { height, width }: Picture): T { drawn.set(thing, { points: points.map((one) => [...one]), width, height }); return thing; }
/** Its line in a photo of the same size; null when it was not drawn on one. */
export const lineOf = (thing: unknown, { height, width }: Picture): number[][] | null => { const one = typeof thing === 'object' && thing !== null ? drawn.get(thing) : undefined; return one && one.width === width && one.height === height ? one.points : null; };
