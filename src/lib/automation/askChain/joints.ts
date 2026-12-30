/** What the receiver checks before work goes from one part to another. A refusal names the step that would mend it, and makes no state. */
import { dimensionText } from '@/lib/shell/copyFormat';

import { grown, holds, stepsTo } from './maskReport';
import { apart, isEmpty, whole, within } from './picture';
import { crossed, refused, type Box, type Crossed, type Mask, type Pixels, type Size, type State } from './types';

const all = (names: Iterable<string>): string => [...names].join(', ') || 'none';

/** Bytes and size belong together, whoever hands them over. */
export function asPixels(joint: string, given: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> } | null, size?: Size): Crossed<Pixels> {
  if (!given || !Number.isInteger(given.width) || !Number.isInteger(given.height) || given.width < 1 || given.height < 1) return refused(joint, 'Nothing came out.');
  if (given.data.length !== given.width * given.height * 4) return refused(joint, 'What came out has fewer or more pixels than it says.');
  if (size && (given.width !== size.width || given.height !== size.height)) return refused(joint, `What came out is ${dimensionText(given.width, given.height, '')}, not ${dimensionText(size.width, size.height, '')}.`);
  return crossed({ width: given.width, height: given.height, data: given.data instanceof Uint8ClampedArray ? given.data as Uint8ClampedArray<ArrayBuffer> : Uint8ClampedArray.from(given.data) });
}

export function boxIn(box: Box | null, size: Size): Crossed<Box> {
  if (!box) return crossed(whole(size));
  const cut = within(box, size);
  return isEmpty(cut) || cut.right - cut.left < 16 || cut.bottom - cut.top < 16 ? refused('step', 'The box holds nothing of the picture. A box is [left, top, right, bottom].') : crossed(cut);
}

/** A mask from a finder: one byte for each pixel of what the finder was given, light somewhere, not everywhere. */
export function asCover(given: Uint8Array | null, size: Size): Crossed<Uint8Array> {
  if (!given || given.length !== size.width * size.height) return refused('cut-out to mask', 'The finder gave back something of another size. Nothing was kept.');
  let on = 0;
  for (const value of given) if (value >= 128) on += 1;
  if (on < 60) return refused('cut-out to mask', 'Nothing stands out there. Give a box around the thing with a little room on every side, or draw its outline yourself with "mask".');
  return on > given.length * 0.97 ? refused('cut-out to mask', 'Everything there was taken for the thing. Give a box with some of the ground around it, or draw the outline with "mask".') : crossed(given);
}

/** What was looked at and still holds, by its name. `isKept`: nothing goes there, so it may look otherwise by now; where it lies is what counts. */
export function maskFor(joint: string, state: State, name: string, photo: Pixels, mayBeWrong = false, isKept = false): Crossed<Mask> {
  const mask = state.masks.get(name);
  if (!mask) return refused(joint, `There is no mask “${name}” in s${state.number.toString()}. It has: ${all(state.masks.keys())}.`);
  if (mask.width !== photo.width || mask.height !== photo.height) return refused(joint, `The mask “${name}” is for a picture of ${dimensionText(mask.width, mask.height, '')}, this one has ${dimensionText(photo.width, photo.height, '')}. Make it anew on this picture.`);
  if (mask.seen !== 'right' && !mayBeWrong) return refused(joint, `The mask “${name}” is not right, as a look at it said. Make a better one first: "mask" can add to it or take from it.`);
  return isKept || holds(mask, photo) ? crossed(mask) : refused(joint, `The picture has changed where “${name}” lies since its mask was made. Make the mask anew on this picture.`);
}

/** So far beyond what goes a hole reaches, at least: the edge of a thing is mixed with the ground. */
export const RIM = 6;
/** What it is of says it. */
export const isShadow = ({ of }: Pick<Mask, 'of'>): boolean => /shadow/iu.test(of);
/** Things, their shadows and what was outlined, larger by a rim, without what is to stay. */
export function holeFor(masks: readonly Mask[], outlined: Uint8Array | null, keep: readonly Mask[], photo: Pixels, most: number): Crossed<Uint8Array> {
  const unknown = masks.some(isShadow) ? undefined : masks.find(({ report }) => report.shadow === 'unknown' || report.shadow === 'longer');
  if (unknown) return refused('mask to fill', `Whether “${unknown.name}” has a shadow is not known, and a shadow left behind shows. Draw it with "mask", "thing": "the shadow of ${unknown.of}", and give both masks. If there is none, draw the darker ground right at its foot.`);
  const hole = new Uint8Array(photo.width * photo.height);
  let kept = 0, size = 0;
  for (const part of [...masks.flatMap(({ cover, shadow }) => [cover, shadow]), outlined]) if (part) grown(part, photo.width, RIM).forEach((value, p) => { if (value) hole[p] = 1; });
  for (const { cover } of keep) { const near = stepsTo((p) => cover[p]! >= 128, photo.width, photo.height, 2); hole.forEach((is, p) => { if (is && near[p]! < 2) { hole[p] = 0; kept += 1; } }); }
  for (const is of hole) size += is;
  if (!size) return refused('mask to fill', 'Nothing is left to fill once what stays is taken out. Are the masks the wrong way round?');
  if (size > hole.length * most) return refused('mask to fill', `The hole takes ${Math.round(size / hole.length * 100).toString()} % of the picture; at most ${Math.round(most * 100).toString()} % can be filled from what lies around. Is the mask the wrong way round?`);
  return crossed(hole, kept ? `${kept.toString()} pixels of what stays were taken out of the hole.` : '');
}

/** What a part laid into a hole: its size is right, it changed something, and outside the hole nothing. */
export function filledInto(before: Pixels, given: Pixels | null, hole: Uint8Array): Crossed<Pixels> {
  if (!given) return refused('fill to picture', 'There is too little around the hole to fill it from. Try a smaller mask.');
  const now = asPixels('fill to picture', given, before);
  if (!now.ok) return now;
  let outside = 0, inside = 0, clear = 0;
  apart(before, now.value).forEach((by, p) => { if (by && hole[p]) inside += 1; else if (by) outside += 1; if (hole[p] && now.value.data[p * 4 + 3]! < before.data[p * 4 + 3]!) clear += 1; });
  if (outside) return refused('fill to picture', `${outside.toString()} pixels outside the hole were changed. That is a fault of the tool; nothing was kept.`);
  if (clear) return refused('fill to picture', 'The hole was not filled everywhere. Nothing was kept.');
  return inside ? now : refused('fill to picture', 'It looks as before: nothing was filled.');
}
