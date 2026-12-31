/**
 * Where the pixels of the photo lie after a step of a program's own, `photo.own((p) => cut(p, box))`: the kit's own commands know it, however they are
 * put together, so finds, boxes and masks go along. Only while such a step runs is anything written down, by the pixels themselves: a copy with
 * another `left` is the same picture. Of another picture of another size nobody knows it, and a place in it is refused.
 */
import { levelAngle } from './levelTurn';
import { asPicture, isCoverGrid, isPictureGrid } from './grids';
import { HERE, shiftedBy, thenBy, turnedBy, type Way } from './lineWays';
import { Mask, maskOf } from './maskOf';
import type { Picture } from './pictures';

type Pixels = Picture['data'];
let running = 0, taken = new Map<Pixels, { readonly from: Pixels; readonly way: Way }>();
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'left' in value;

function wayOf(name: string, was: Picture, made: Picture, [, second, third]: readonly unknown[]): Way | null {
  if (name === 'cut') return shiftedBy(was.left - made.left, was.top - made.top);
  if (name === 'turn') return turnedBy((third as { readonly level?: boolean } | undefined)?.level ? levelAngle(was, second as number) : second as number, was, made);
  if (name === 'fit' && 'came' in made) { const { by, left, top } = made.came as { readonly by: number; readonly left: number; readonly top: number }; return shiftedBy(-left * by, -top * by, by); }
  if (name === 'resize') {
    const { fit, height = 0, width = 0 } = second as { readonly width?: number; readonly height?: number; readonly fit?: string }, isCover = fit === 'cover' && width > 0 && height > 0, by = Math.max(width / was.width, height / was.height);
    // What `cover` cuts off is as much on both sides.
    const [wide, high] = isCover ? [Math.round(was.width * by), Math.round(was.height * by)] : [made.width, made.height];
    return [wide / was.width, 0, -Math.floor((wide - made.width) / 2), 0, high / was.height, -Math.floor((high - made.height) / 2)];
  }
  return made.width === was.width && made.height === was.height ? HERE : null;
}
/** Numbers in rows that the program's own code made go in as a picture, or as a mask of the photo that stands first. */
function inForm(given: readonly unknown[]): readonly unknown[] {
  const formed = (one: unknown, photo: unknown): unknown => {
    if (one instanceof Mask || typeof one !== 'object' || one === null) return one;
    // What a line gave is a picture already, and to look into it would count as if the program had read its pixels (photoChain.ts, `isRead`).
    if (Object.getOwnPropertyDescriptor(one, 'data')?.get) return one;
    if (isPictureGrid(one)) return asPicture(one);
    if (isCoverGrid(one)) return isPicture(photo) ? maskOf(photo, one) : one;
    if (Array.isArray(one)) return one.some((each) => isPictureGrid(each) || isCoverGrid(each)) ? one.map((each) => formed(each, photo)) : one;
    return Object.getPrototypeOf(one) === Object.prototype && 'keep' in one ? { ...one, keep: formed(one.keep, photo) } : one;
  };
  const [first, ...rest] = given, photo = formed(first, null);
  return given.length ? [photo, ...rest.map((one) => formed(one, photo))] : given;
}
/** The commands as they are, taking plain numbers, too, and each telling what it took its pixels from. */
export const followed = (all: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(all).map(([name, command]) => [name, typeof command !== 'function' ? command : (...all: unknown[]): unknown => {
  const given = inForm(all), made = (command as (...now: unknown[]) => unknown)(...given), [was] = given;
  if (running && isPicture(was) && isPicture(made) && made.data !== was.data) { const way = wayOf(name, was, made, given); if (way) taken.set(made.data, { from: was.data, way }); }
  return made;
}]));
/** `way`: from the picture that the step got to the one it gave back; null when nobody knows it. */
export async function follow<T extends { readonly made: Picture }>(given: Picture, work: () => Promise<T>): Promise<T & { readonly way: Way | null }> {
  running += 1;
  try {
    const came = await work();
    let way: Way | null = HERE;
    for (let { data } = came.made; way && data !== given.data;) { const one = taken.get(data); way = one ? thenBy(one.way, way) : null; if (one) data = one.from; }
    return { ...came, way };
  } finally { running -= 1; if (!running) taken = new Map(); }
}
