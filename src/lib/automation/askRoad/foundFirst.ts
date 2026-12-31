/**
 * What stands in the one photo of a wish, found on this Mac before anybody is asked, for a program of one line: its writer sees each thing with a
 * number and takes `found[2]`, instead of typing a box and waiting for a cut. The box reads the masks as files that only it knows, so nothing of
 * them is sent; the picture with the numbers goes to the same writer as the small photo does.
 */
import { findThings, sheetOf, toldThings, type FoundThing } from '@/lib/automation/askDesk/found';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { declaredIn } from '@/lib/automation/lineRecipe/recipeFiles';
import { KEPT } from '@/lib/automation/programBox/keptNames';
import type { KeptPicture, KeptShelf } from '@/lib/automation/programBox/keptShelf';
import type { Front, ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { unitOf } from '@/lib/automation/programBox/seenUnit';

/** Files that only the box reads, besides the given ones. */
export interface KeptFiles { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; /** A road's shelf and no desk: the door says so to the box (`desk: false`), or a line there would only be kept and never saved. */ readonly isShelf?: true }
/** What a run is lent of recipes, the note and the brand (lineRecipe/recipeFiles.ts), handed in ready made: whoever has none of it loads none of its rules. `told`: what the project learned before, for the writer. */
export interface Lent { readonly files: KeptFiles; readonly told?: string; readonly declaredIn: typeof declaredIn }
export interface FoundFirst { readonly sheet: Pixels; readonly words: string; readonly kept: KeptFiles; /** The same masks on a shelf, as `found1` and on: where a road has one, the box reads them from there. */ readonly lay: (shelf: KeptShelf) => void }
export interface Looking { readonly files: readonly string[]; readonly photo: (name: string) => Promise<Pixels | null>; readonly things?: ((photo: Pixels, signal: AbortSignal) => Promise<readonly FoundThing[]>) | undefined; readonly standsOut?: ((photo: Pixels, signal: AbortSignal) => Promise<Uint8Array | null>) | undefined; readonly signal: AbortSignal; /** Whose words and whose unit the things are told in; without a word 3. */ readonly front?: Front }

const PICTURE = /\.(?:png|jpe?g|webp|tiff?|heic|avif|bmp|gif)$/iu, /** From this share of clear pixels on a picture is a logo or a cut thing, and no photo. */ CLEAR = 0.05;
function isPhoto({ data }: Pixels): boolean { let clear = 0, all = 0; for (let at = 3; at < data.length; at += 4 * 97) { all += 1; clear += Number(data[at]! < 20); } return clear < all * CLEAR; }
function filesOf(name: string, { height, width }: Pixels, things: readonly FoundThing[]): KeptFiles {
  const nameOf = (n: number): string => `${KEPT}found${(n + 1).toString()}`, said = new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true, of: name } }));
  return {
    names: things.flatMap((_, n) => [`${nameOf(n)}.json`, `${nameOf(n)}.png`]),
    read: (one) => {
      const n = things.findIndex((_, at) => one.startsWith(`${nameOf(at)}.`));
      if (n < 0) return null;
      if (one.endsWith('.json')) return { bytes: said };
      const { cover } = things[n]!, data = new Uint8Array(cover.length * 4), all = new Uint32Array(data.buffer);
      for (let p = 0; p < cover.length; p += 1) all[p] = (cover[p]! * 0x10101 + 0xff000000) >>> 0;
      return { width, height, data };
    },
  };
}
/** Which cover lies under a found number, so that the same thing is not laid anew: what lines know of a number would be forgotten with it. */
const laid = new WeakMap<KeptPicture, Uint8Array>();
function layFound(shelf: KeptShelf, name: string, photo: Pixels, things: readonly FoundThing[]): void {
  let isNew = false;
  for (const [n, { cover }] of things.entries()) {
    const called = `found${(n + 1).toString()}`, was = shelf.pictures.get(called);
    if (was && laid.get(was) === cover) continue;
    laid.set(shelf.layMask(called, cover, photo, name), cover); isNew = true;
  }
  for (const called of [...shelf.pictures.keys()]) if (/^found\d+$/u.test(called) && Number(called.slice(5)) > things.length) { shelf.pictures.delete(called); isNew = true; }
  if (isNew) shelf.lines.clear();
}
/** Pictures beside one photo that leave it the one photo: a logo, a cut-out. */
export const MOST_NUMBERED = 3;
/** Null where there is no single photo, or nothing stands out in it: then things are found by their words, as before. */
export async function foundFirst({ files, front = 3, photo, signal, standsOut, things }: Looking): Promise<FoundFirst | null> {
  const pictures = files.filter((name) => PICTURE.test(name));
  if (!pictures.length || pictures.length > MOST_NUMBERED || pictures.length < files.length) return null;
  const read = await Promise.all(pictures.map(async (name) => ({ name, pixels: await photo(name) }))), photos = read.flatMap(({ name, pixels }) => (pixels && isPhoto(pixels) ? [{ name, pixels }] : [])), [one] = photos;
  if (!one || photos.length > 1) return null;
  const found = await (things ? things(one.pixels, signal) : findThings(one.pixels, standsOut, signal)).catch((error: unknown) => { if (signal.aborted) throw error; return []; });
  return found.length ? { sheet: sheetOf(one.pixels, found), words: toldThings(found, unitOf(one.pixels, front), front), kept: filesOf(one.name, one.pixels, found), lay: (shelf) => { layFound(shelf, one.name, one.pixels, found); } } : null;
}
