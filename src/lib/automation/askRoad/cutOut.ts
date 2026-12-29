/**
 * A thing out of a photo with its own pixels. The model on this Mac finds it for nothing; fresh eyes look at the outline; what
 * they call wrong goes to the image model, which clears the ground, and the outline is taken from there. Never its pixels.
 */
import { boxIn, asCover } from '@/lib/automation/askChain/joints';
import { coverFrom, keyFor } from '@/lib/automation/askChain/keyed';
import { outlineOn, stepsTo } from '@/lib/automation/askChain/maskReport';
import { wholePart } from '@/lib/automation/askChain/part';
import { boxOf, cut, cutCover, sized, whole, within } from '@/lib/automation/askChain/picture';
import { EDGE, outlined, roomy, view } from '@/lib/automation/askChain/shown';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { cutOff } from '@/lib/automation/askChain/wholeness';
import { keyWords } from '@/lib/automation/askChain/words';
import { isRecord } from '@/lib/guards';

import { askTwice, type CutOut, type Thing, type ToolPorts } from './contract';
import { opaque } from './opaque';

/** A solid thing that is half there deeper than its edge is a ghost. */
const GHOST = 0.06, SOLID = 128;

const PAGE = `You look at one thing in a photo, for somebody who wants to cut it out. The first picture is the photo there, the second the same with a thin pink outline around what a program found.
Answer with one JSON object and nothing else, in this order:
{"inside": "what lies inside the pink outline, in a few words", "is": true or false: that is the thing that was asked for, "see": "in a few words: is anything of the thing outside of the outline, is anything else inside it, and where", "whole": true or false: all of the thing is inside the outline, "only": true or false: nothing else is inside it, "solid": true, or false when one can see through the thing}
A pixel or two at the edge does not matter; a missing handle, a piece of the ground or a second thing does. When the thing that was asked for is not in the picture at all, "is" is false.`;

interface OutlineLook { readonly isRight: boolean; readonly isSolid: boolean; readonly see: string }
/** Null when nobody can read the answer. */
function readLook(answer: string): OutlineLook | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || [raw.is, raw.whole, raw.only].some((one) => typeof one !== 'boolean')) return null;
  const isIt = raw.is === true, see = isIt ? raw.see : `inside it lies ${String(raw.inside)}`;
  return { isRight: isIt && raw.whole === true && raw.only === true, isSolid: raw.solid === true, see: String(see).slice(0, 300) };
}

/** It runs into a side of the box: the box was too small there. */
function roomier(area: Box, found: Box, size: Size): Box | null {
  const wide = area.right - area.left, high = area.bottom - area.top, dx = Math.ceil(wide * 0.3), dy = Math.ceil(high * 0.3);
  const box = within({ left: area.left - (found.left <= 1 ? dx : 0), top: area.top - (found.top <= 1 ? dy : 0), right: area.right + (found.right >= wide - 1 ? dx : 0), bottom: area.bottom + (found.bottom >= high - 1 ? dy : 0) }, size);
  return box.left === area.left && box.top === area.top && box.right === area.right && box.bottom === area.bottom ? null : box;
}

const placed = (part: Uint8Array, area: Box, { height, width }: Size): Uint8Array => {
  const full = new Uint8Array(width * height), wide = area.right - area.left;
  for (let y = area.top; y < area.bottom; y += 1) full.set(part.subarray((y - area.top) * wide, (y - area.top + 1) * wide), y * width + area.left);
  return full;
};

async function freeCover(photo: Pixels, asked: Box, ports: ToolPorts, signal: AbortSignal): Promise<{ readonly area: Box; readonly cover: Uint8Array | null; readonly say: string }> {
  for (let area = asked, again = 0; ; again += 1) {
    signal.throwIfAborted();
    const seen = cut(photo, area), found = asCover(await ports.cutout(seen, signal), seen);
    if (!found.ok) return { area, cover: null, say: 'nothing stands out there from its ground' };
    const larger = again < 2 ? roomier(area, boxOf(found.value, seen.width)!, photo) : null;
    if (!larger) return { area, cover: placed(found.value, area, photo), say: '' };
    area = larger;
  }
}

/** The outline of the thing where an image model has made all else one flat color. */
async function exactCover(photo: Pixels, words: string, looked: Box, ports: ToolPorts, signal: AbortSignal): Promise<{ readonly cover: Uint8Array | null; readonly say: string; readonly usd: number }> {
  if (!ports.paint) return { cover: null, usd: 0, say: 'its edge is too hard for this Mac, and there is no image model to clear the ground' };
  const box = roomy(looked, photo, 0.25), here = opaque(cut(photo, box)), fits = wholePart(here);
  if (!fits) return { cover: null, usd: 0, say: 'the place is too long and narrow' };
  const part = sized(here, fits.size), key = keyFor(part), made = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, words: keyWords(words, key), attempt: 1, shape: fits.shape }, signal);
  const cover = made.patch.width === part.width && made.patch.height === part.height ? coverFrom(part, made.patch, key) : null;
  if (!cover) return { cover: null, usd: made.usd, say: 'the image model did not show it where it lies' };
  const gray = { width: part.width, height: part.height, data: new Uint8ClampedArray(cover.length * 4).fill(255) };
  cover.forEach((value, p) => { gray.data[p * 4] = value; });
  const own = sized(gray, here);
  return { usd: made.usd, say: '', cover: placed(new Uint8Array(here.width * here.height).map((_, p) => own.data[p * 4]!), box, photo) };
}

/** Whoever looks must see the place that was asked for, not only what was found there. */
const around = (one: Box, other: Box): Box => ({ left: Math.min(one.left, other.left), top: Math.min(one.top, other.top), right: Math.max(one.right, other.right), bottom: Math.max(one.bottom, other.bottom) });

/** The lowest line on which more than a few of its pixels lie. */
export function footOf(cover: Uint8Array, width: number, { bottom, left, right, top }: Box): number {
  const least = Math.max(2, Math.round((right - left) * 0.01));
  for (let y = bottom - 1; y > top; y -= 1) { let on = 0; for (let x = left; x < right; x += 1) if (cover[y * width + x]! >= SOLID && (on += 1) >= least) return y + 1; }
  return bottom;
}

const saidOf = (words: string, { box, cutOff: ends, exact, foot }: Thing): string => `cutOut “${words}”: ${(box.right - box.left).toString()} × ${(box.bottom - box.top).toString()} at [${[box.left, box.top].join(', ')}], stands on y ${foot.toString()}${ends.length ? `, cut off by the photo itself at the ${ends.join(' and the ')}` : ''}${exact ? '; its edge came from the image model' : ''}`;

export const cutOut: CutOut = async ({ box, photo, words }, ports, signal) => {
  const asked = boxIn(box, photo);
  if (!asked.ok) return { ok: false, usd: 0, say: `cutOut “${words}”: ${asked.say}` };
  const free = await freeCover(photo, asked.value, ports, signal);
  let usd = 0, why = free.say;
  for (const exact of [false, true]) {
    const found = exact ? await exactCover(photo, words, free.area, ports, signal) : { cover: free.cover, say: free.say, usd: 0 };
    usd += found.usd;
    const report = found.cover && outlineOn(photo, found.cover, free.area);
    if (!found.cover || !report) { why = [why, found.say].filter(Boolean).join('; then '); continue; }
    const area = roomy(around(asked.value, report.box), photo, 0.2), here = cut(photo, area), seen = view(photo, '', area, EDGE, true), marked = outlined(here, cutCover(found.cover, photo.width, area));
    const look = await askTwice(ports, { for: 'mask', model: 'small', page: PAGE, words: `The thing: ${words}.`, pictures: [seen.pixels, view(marked, '', whole(marked), EDGE, true).pixels] }, readLook, signal);
    usd += look.usd;
    if (!look.read?.isRight) { why = look.read ? `a look at its outline says: ${look.read.see}` : 'nobody could say whether its outline is right'; continue; }
    let { cover } = found;
    if (look.read.isSolid && report.unsureInside > GHOST) {
      const deep = Math.max(3, Math.round(Math.max(report.box.right - report.box.left, report.box.bottom - report.box.top) / 90)), soft = cover, far = stepsTo((p) => soft[p]! < 25, photo.width, photo.height, deep + 1);
      cover = soft.map((value, p) => (far[p]! > deep ? 255 : value));
    }
    const edge = within({ left: report.box.left - 2, top: report.box.top - 2, right: report.box.right + 2, bottom: report.box.bottom + 2 }, photo);
    const made: Thing = { box: edge, cover, foot: footOf(cover, photo.width, report.box), cutOff: cutOff(cover, photo), exact };
    return { ok: true, usd, made, said: saidOf(words, made) };
  }
  return { ok: false, usd, say: `cutOut could not get “${words}” whole and alone: ${why}. Give a box with all of it and a little ground on every side, name what belongs to it, or let \`imagine\` change the photo where it stands.` };
};
