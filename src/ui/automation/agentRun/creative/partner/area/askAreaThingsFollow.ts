import type { PixelBuffer } from '@/tools/select/fuzzy';
import type { AskAreaPhotoThings, AskAreaThing } from './askAreaThings';

// How the row of the photo's things goes along with an edit: whether anything under a thing changed at all, which
// earlier row the photo is back at (Undo), and what a new look puts in the place of what.

/** The photo as a row was found on it, small: four channels a cell. */
export interface AskAreaPlane { readonly width: number; readonly height: number; readonly cells: Uint8Array }
export interface AskAreaSeen { readonly things: AskAreaPhotoThings; readonly plane: AskAreaPlane }

const PLANE_EDGE = 512;
/** A cell is another one from this many levels of 255 in any channel. */
const LEVELS = 8;
/** This much of a thing has other pixels when the thing counts as changed. */
const TOUCHED = 0.02;
/** Changed cells away from every thing are a new thing from this share of the photo, about the smallest one the finder names. */
const NEW_THING = 0.003;
/** So little may differ where a photo is one that was seen before. */
const JUST_THIS = 0.0002;
/** This much two outlines share when they are one thing, and this much of a found one lies on things that stayed when it is one of those. */
const SAME = 0.55;

export function askAreaPlane({ data, width, height }: PixelBuffer): AskAreaPlane {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / PLANE_EDGE)), across = Math.ceil(width / step), down = Math.ceil(height / step);
  const cells = new Uint8Array(across * down * 4);
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    const x1 = Math.min(width, (x + 1) * step), y1 = Math.min(height, (y + 1) * step);
    const sums = [0, 0, 0, 0];
    let count = 0;
    for (let v = y * step; v < y1; v += 1) for (let u = x * step; u < x1; u += 1) {
      const at = (v * width + u) * 4, alpha = data[at + 3]!;
      // What nothing shows of has no colour that could change.
      for (let c = 0; c < 3; c += 1) sums[c]! += (data[at + c]! * alpha) / 255;
      sums[3]! += alpha;
      count += 1;
    }
    for (let c = 0; c < 4; c += 1) cells[(y * across + x) * 4 + c] = sums[c]! / count;
  }
  return { width: across, height: down, cells };
}

/** 1 where the photo is another one. Null: it has another shape. */
function changedCells(before: AskAreaPlane, now: AskAreaPlane): Uint8Array | null {
  if (before.width !== now.width || before.height !== now.height) return null;
  const out = new Uint8Array(before.width * before.height);
  for (let i = 0; i < before.cells.length; i += 1) if (Math.abs(before.cells[i]! - now.cells[i]!) >= LEVELS) out[i >> 2] = 1;
  return out;
}

export interface AskAreaChange { readonly things: ReadonlySet<AskAreaThing>; /** The share of the photo that changed away from all of them. */ readonly elsewhere: number }

/** Which things of a row have other pixels now. Null: the photo has another shape. */
export function askAreaChange({ things, plane }: AskAreaSeen, now: AskAreaPlane): AskAreaChange | null {
  const changed = changedCells(plane, now);
  if (!changed) return null;
  const { width, height } = plane, touched = new Set<AskAreaThing>(), held = new Uint8Array(changed.length);
  const rows = Array.from({ length: height }, (_, y) => Math.min(things.height - 1, Math.floor(((y + 0.5) * things.height) / height)) * things.width);
  const columns = Array.from({ length: width }, (_, x) => Math.min(things.width - 1, Math.floor(((x + 0.5) * things.width) / width)));
  for (const thing of things.list) {
    let cells = 0, other = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (!thing.alpha[rows[y]! + columns[x]!]) continue;
      const at = y * width + x;
      cells += 1;
      held[at] = 1;
      other += changed[at]!;
    }
    if (other > cells * TOUCHED) touched.add(thing);
  }
  let elsewhere = 0;
  for (let i = 0; i < changed.length; i += 1) if (changed[i] && !held[i]) elsewhere += 1;
  return { things: touched, elsewhere: elsewhere / changed.length };
}

/** Nothing the row shows is another thing now, and nothing as large as a thing came. */
export const isSameToTheRow = (change: AskAreaChange | null): boolean => change !== null && change.things.size === 0 && change.elsewhere < NEW_THING;

/** The rows found on one photo, the newest last. After Undo and Redo the photo is one of these again, and needs no look. */
const REMEMBERED = 6;
let seen: AskAreaSeen[] = [];
export function rememberAskAreaRow(row: AskAreaSeen): void {
  seen = [...seen.filter(({ things }) => things.documentId === row.things.documentId && things.list !== row.things.list), row].slice(-REMEMBERED);
}
/** The row found on just this photo, or null. Nearly this photo is not enough: the smallest thing may be the difference. */
export function recallAskAreaRow(documentId: string, width: number, height: number, now: AskAreaPlane): AskAreaSeen | null {
  return seen.find(row => {
    if (row.things.documentId !== documentId || row.things.docWidth !== width || row.things.docHeight !== height) return false;
    const change = askAreaChange(row, now);
    return change !== null && change.things.size === 0 && change.elsewhere < JUST_THIS;
  }) ?? null;
}
/** The row that shows, with the picture it was found on. */
export const shownAskAreaRow = (things: AskAreaPhotoThings | null): AskAreaSeen | null => seen.find(row => row.things.list === things?.list) ?? null;

/** Of all that either outline covers, the share both do; and of `b`, the share `a` covers. */
function overlap(a: Uint8Array, b: Uint8Array): { readonly both: number; readonly ofB: number } {
  let shared = 0, either = 0, inB = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] || b[i]) either += 1;
    if (b[i]) { inB += 1; if (a[i]) shared += 1; }
  }
  return { both: either ? shared / either : 0, ofB: inB ? shared / inB : 0 };
}

/**
 * The new row in the old one's order: a thing nobody touched stays the very same, one that looks different now keeps its
 * place, one that is gone leaves, and what came stands at the end. `most` is how many places the row has.
 */
export function followAskAreaThings(before: readonly AskAreaThing[], changed: ReadonlySet<AskAreaThing>, found: readonly AskAreaThing[], most: number): AskAreaThing[] {
  const left = new Set(found), next: AskAreaThing[] = [];
  const stayed = before.filter(thing => !changed.has(thing));
  // The finder does not cut a photo into the same things every time, so what lies on one that stayed is no new thing.
  for (const thing of found) if (stayed.some(old => { const { both, ofB } = overlap(old.alpha, thing.alpha); return both >= SAME || ofB >= SAME; })) left.delete(thing);
  for (const old of before) {
    if (!changed.has(old)) { next.push(old); continue; }
    let best: AskAreaThing | null = null, most = SAME;
    for (const thing of left) { const { both } = overlap(old.alpha, thing.alpha); if (both >= most) { best = thing; most = both; } }
    if (best) { left.delete(best); next.push({ ...best, id: old.id, name: old.name }); }
  }
  const ids = new Set(before.map(({ id }) => id)), names = new Set(next.map(({ name }) => name));
  let number = 0;
  for (const thing of left) {
    if (next.length >= most) break;
    while (ids.has(String(number))) number += 1;
    ids.add(String(number));
    let name = thing.name;
    for (let count = 2; names.has(name); count += 1) name = `${thing.name.replace(/, \d+$/u, '')}, ${String(count)}`;
    names.add(name);
    next.push({ ...thing, id: String(number), name });
  }
  return next;
}
