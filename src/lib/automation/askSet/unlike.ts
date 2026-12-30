/** Many photos told apart by their small copies, without cutting anything out: which are alike, which two are least alike, and which result is not like the others. */
import { sized } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';

const EDGE = 16, RING = 48, /** Groups a writer is told of. */ MOST_GROUPS = 5, /** So far apart, 0 to 255, two photos are of different kinds. */ OTHER = 34;

interface Told { readonly name: string; readonly at: readonly number[] }
const tellOf = (name: string, small: Pixels): Told => {
  const { data } = sized(small, { width: EDGE, height: EDGE }), at: number[] = [];
  for (let p = 0; p < data.length; p += 4) { const [r, g, b] = [data[p]!, data[p + 1]!, data[p + 2]!], light = 0.2126 * r + 0.7152 * g + 0.0722 * b; at.push(light, (r - b) / 2, (g - (r + b) / 2) / 2); }
  return { name, at };
};
const apart = (one: Told, other: Told, shapes: ReadonlyMap<string, number>): number => one.at.reduce((sum, v, n) => sum + Math.abs(v - other.at[n]!), 0) / (EDGE * EDGE) + Math.abs(shapes.get(one.name)! - shapes.get(other.name)!) * 25;

export interface Unlike { /** The two least like each other. */ readonly two: readonly string[]; /** Of photos that are alike, the largest group first. */ readonly groups: readonly (readonly string[])[] }
export function unlikeOf(photos: readonly { readonly name: string; readonly small: Pixels }[]): Unlike {
  const all = photos.map(({ name, small }) => tellOf(name, small)), shapes = new Map(photos.map(({ name, small: { height, width } }) => [name, Math.log2(width / height)]));
  let two = all.slice(0, 2), far = -1;
  for (const [n, one] of all.entries()) for (const other of all.slice(n + 1)) { const by = apart(one, other, shapes); if (by > far) { far = by; two = [one, other]; } }
  const heads = two.slice(0, far > OTHER ? 2 : 1), headOf = (one: Told): { readonly head: Told; readonly by: number } => heads.map((head) => ({ head, by: apart(one, head, shapes) })).reduce((best, now) => (now.by < best.by ? now : best));
  while (heads.length > 0 && heads.length < MOST_GROUPS) { const next = all.map((one) => ({ one, by: headOf(one).by })).reduce((best, now) => (now.by > best.by ? now : best)); if (next.by <= OTHER) break; heads.push(next.one); }
  const groups = new Map<Told, string[]>(heads.map((head) => [head, []]));
  for (const one of all) groups.get(headOf(one).head)!.push(one.name);
  return { two: two.map(({ name }) => name), groups: [...groups.values()].sort((a, b) => b.length - a.length) };
}

const middle = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1]!;
const rimOf = (picture: Pixels): { readonly color: readonly number[]; readonly isEven: boolean } => {
  const { data, height, width } = sized(picture, { width: RING, height: RING }), ring: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) ring.push((y * width + x) * 4);
  const color = [0, 1, 2].map((c) => middle(ring.map((at) => data[at + c]!)));
  return { color, isEven: ring.filter((at) => color.every((v, c) => Math.abs(data[at + c]! - v) <= 12)).length >= ring.length * 0.85 };
};
export const rimMiddle = (picture: Pixels): readonly number[] => rimOf(picture).color;
/** The color all around the edge of a picture; null where it has none that is the same nearly everywhere. */
export const rimColor = (picture: Pixels): readonly number[] | null => { const { color, isEven } = rimOf(picture); return isEven ? color : null; };
const MOST = 2 / 3, /** So much another shape shows; less is a pixel more or less. */ OTHER_SHAPE = 0.02;
const isShape = (one: Size, other: Size): boolean => Math.abs(Math.log((one.width * other.height) / (one.height * other.width))) <= OTHER_SHAPE;
/** What nearly all results have in common, and which of them do not: the program meant it to be the same. Nothing is said where the results differ anyway. */
export function oddOnesIn(results: readonly { readonly name: string; /** Of the photo it was made from. */ readonly own: Size; readonly small: Pixels }[]): Map<string, string> {
  const odd = new Map<string, string>();
  if (results.length < 4) return odd;
  const say = (name: string, what: string): void => { odd.set(name, [odd.get(name), what].filter(Boolean).join(', ')); }, alike = results.map(({ small }) => results.filter((one) => isShape(one.small, small))), usual = alike.reduce((best, one) => (one.length > best.length ? one : best));
  // Where each has the shape of its own photo, another shape is no fault of the program.
  const isGiven = usual.some(({ own, small }) => !isShape(own, small));
  if (usual.length >= results.length * MOST) for (const one of results) if (!usual.includes(one) && (isGiven || !isShape(one.own, one.small))) say(one.name, 'its shape is not that of the others');
  const rims = results.map(({ name, small }) => ({ name, color: rimColor(small) })), plain = rims.flatMap(({ color }) => (color ? [color] : []));
  if (plain.length < results.length * MOST) return odd;
  const color = [0, 1, 2].map((c) => middle(plain.map((one) => one[c]!))), off = (one: readonly number[]): number => Math.max(...one.map((v, c) => Math.abs(v - color[c]!)));
  if (plain.filter((one) => off(one) <= 5).length < results.length * MOST) return odd;
  for (const { color: own, name } of rims) if (!own || off(own) > 8) say(name, 'its ground is not that of the others');
  return odd;
}
