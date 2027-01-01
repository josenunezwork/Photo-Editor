/**
 * What a line made is measured before it counts (standsBehind.ts). With a fault that is plain the second way is tried by itself, and the better
 * one of the two goes on. What is wrong still is told to whoever wrote the line, and is not saved by itself.
 */
import { hasClear } from './linePieces';
import { Mask, maskOf } from './maskOf';
import type { CutThing } from './photoTools';
import type { Picture } from './pictures';
import { afterAway, afterColor, afterPrint, betterCover, oneTone, type LineFault } from './standsBehind';

/** From here on a fault is no guess any more. */
const PLAIN = 0.5;
export interface Checked { readonly photo: Picture; /** In words for the writer: what, where, and what to do. */ readonly wrong: readonly string[] }
const plain = (faults: readonly LineFault[]): LineFault[] => faults.filter(({ sure }) => sure >= PLAIN), weight = (faults: readonly LineFault[]): number => faults.reduce((sum, { strong, sure }) => sum + strong * sure, 0);

/** A layer that was cut out keeps colors under its clear pixels, and nobody sees them: it is looked at as if it lay on gray. */
function asSeen(picture: Picture): Picture {
  if (!hasClear(picture)) return picture;
  const data = new Uint8ClampedArray(picture.data);
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) data[at + c] = 128 + (data[at + c]! - 128) * a; data[at + 3] = 255; }
  return { ...picture, data };
}
/** Whether most of a place is what was named to stay. */
const isOf = ({ data, width }: Mask, { bottom, left, right, top }: LineFault['box']): boolean => { let all = 0, many = 0; for (let y = top; y < bottom; y += 2) for (let x = left; x < right; x += 2) { all += 1; many += Number(data[y * width + x]! > 127); } return many > all / 2; };
/** `make`: the photo with the thing in the new color, as the line asked for it. `hasColors`: a color was named to stay, so the thing may not become one tone first. `isNamed`: what stays was cut out or found, and not only drawn by eye, so it is no fault that it stayed. */
export function colorChecked(photo: Picture, thing: Mask, { color, hasColors, isNamed, kept }: { readonly color: string; readonly isNamed: boolean; readonly kept: Mask | null; readonly hasColors: boolean }, first: Picture, make: (photo: Picture, thing: CutThing) => Picture): Checked {
  const was = asSeen(photo), faultsOf = (made: Picture, cover: Uint8Array): LineFault[] => afterColor(was, asSeen(made), { color, cover, kept: kept?.data ?? null }).filter(({ box, sure }) => sure >= PLAIN && !(isNamed && kept && isOf(kept, box)));
  let cover = thing.data, best = { made: first, faults: faultsOf(first, cover) };
  const attempt = (from: Picture, now: Uint8Array): void => {
    try { const made = make(from, new Mask(photo, now).cut('the thing')), faults = faultsOf(made, now); if (weight(faults) < weight(best.faults)) { best = { made, faults }; cover = now; } } catch { /* The first way stands. */ }
  };
  if (best.faults.length) { const better = betterCover(was, cover, best.faults); if (better) attempt(photo, better); }
  if (!hasColors && best.faults.some(({ kind }) => kind === 'patchy' || kind === 'old color')) attempt(oneTone(photo, kept ? maskOf(photo, new Mask(photo, cover)).without(kept).data : cover), cover);
  return { photo: best.made, wrong: best.faults.map(({ say }) => say) };
}

/** `make`: the photo without what lies under the mask. Where a rest of it stands, a wider cover is tried once. */
export async function awayChecked(photo: Picture, goes: Mask, { kept, wider }: { readonly kept: Mask | null; /** Pixels. */ readonly wider: number }, make: (goes: Mask) => Promise<Picture> | Picture): Promise<Checked> {
  const was = asSeen(photo), faultsOf = (made: Picture, mask: Mask): LineFault[] => plain(afterAway(was, asSeen(made), { cover: mask.data, box: mask.box, kept: kept?.data ?? null })).filter(({ box }) => !(kept && isOf(kept, box)));
  const first = await make(goes), faults = faultsOf(first, goes);
  if (!faults.length) return { photo: first, wrong: [] };
  const wide = goes.grow(wider), second = await make(wide), rest = faultsOf(second, wide), isBetter = weight(rest) < weight(faults);
  return { photo: isBetter ? second : first, wrong: (isBetter ? rest : faults).map(({ say }) => say) };
}

/** `at`: the middle that was asked for, in shares of the face; null where the kit looks for the spot itself. */
export const printChecked = (photo: Picture, made: Picture, corners: readonly (readonly number[])[], at: readonly [number, number] | null): Checked => ({ photo: made, wrong: plain(afterPrint(photo, made, { corners, at })).map(({ say }) => say) });
