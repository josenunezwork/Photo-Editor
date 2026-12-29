/**
 * What no given pixel shows, an image model draws. It gets the photo (or one place of it) with words, and it always changes more
 * than it is asked to: code finds every place that changed, fresh eyes say which were wanted, and only those are laid over the
 * photo. All else stays the photo's own pixels.
 */
import { placesOf } from '@/lib/automation/askChain/changes';
import { liesThere } from '@/lib/automation/askChain/givenBack';
import { edgeOfKept, grown, stepsTo } from '@/lib/automation/askChain/maskReport';
import { wholePart } from '@/lib/automation/askChain/part';
import { cut, cutCover, scaled, sized, whole } from '@/lib/automation/askChain/picture';
import { readChanges, type ChangeLook } from '@/lib/automation/askChain/reply';
import { boxAt, MOST_EDGE, outlined, roomy, told, view, type View } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { CHANGES_PAGE, drawWords } from '@/lib/automation/askChain/words';
import { quoted } from '@/lib/automation/programBox/seenWords';

import { askTwice, type Imagine, type ImagineAsk, type Tooled, type ToolPorts } from './contract';
import { opaque } from './opaque';

/** Places one look can tell apart, the size of a pair, and the gap between its halves. */
const MOST_PLACES = 10, PAIR = 420, GAP = 12;
/** A drawn edge is off by some pixels: so far around a kept thing a change may only go together with one beside it. */
const OWN = 3;
/** Out of this much of a box the finder must take something, or the thing in it does not stand out. */
const LEAST_FOUND = 0.2;
/** On average ground that changed more than this, a box given back would show as a patch. */
const MOST_GROUND = 14;

/** Two pictures of one size beside each other, on white. */
function beside(one: Pixels, other: Pixels): Pixels {
  const width = one.width + GAP + other.width, out: Pixels = { width, height: Math.max(one.height, other.height), data: new Uint8ClampedArray(width * Math.max(one.height, other.height) * 4).fill(255) };
  for (const [from, left] of [[one, 0], [other, one.width + GAP]] as const) for (let y = 0; y < from.height; y += 1) out.data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), (y * width + left) * 4);
  return out;
}

/** How much most of the ground along the sides of a box changed. */
function groundApart(was: Pixels, now: Pixels, { bottom, left, right, top }: Box): number {
  const all: number[] = [];
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += y < top + 4 || y >= bottom - 4 || x < left + 3 || x >= right - 4 ? 1 : Math.max(1, right - 4 - x)) { const at = (y * was.width + x) * 4; all.push(Math.max(...[0, 1, 2].map((c) => Math.abs(was.data[at + c]! - now.data[at + c]!)))); }
  return all.sort((one, other) => one - other)[all.length >> 1] ?? 0;
}

/** `share` 0 to 1 of the patch for each pixel, over the photo. */
function laid(photo: Pixels, patch: Pixels, share: Float32Array): Pixels {
  const data = photo.data.slice();
  share.forEach((by, p) => { if (by > 0) { const at = p * 4; for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! * (1 - by) + patch.data[at + c]! * by; } });
  return { width: photo.width, height: photo.height, data };
}

interface Pair { readonly area: Box; readonly first: View; readonly pixels: Pixels }

/** What it gave back, laid over `here`: only the wanted places, and of those not what should have stayed. */
async function wantedOf(here: Pixels, drawn: Pixels, share: Float32Array, { words, wish }: Pick<ImagineAsk, 'words' | 'wish'>, always: Uint8Array, ports: ToolPorts, signal: AbortSignal): Promise<Tooled<Pixels>> {
  const no = (say: string, usd: number): Tooled<Pixels> => ({ ok: false, usd, say }), size = { width: here.width, height: here.height };
  const { at, boxes } = placesOf(Uint8Array.from(share, (by) => (by >= 0.5 ? 1 : 0)), size.width, MOST_PLACES);
  if (!boxes.length) return no(`imagine “${words}”: it changed nothing. Say more plainly what goes, what comes, and what is to be seen there.`, 0);
  const now = laid(here, drawn, share), pairs: Pair[] = boxes.map((one, n) => {
    const area = roomy(one, size, 0.25), marked = cutCover(at.map((is) => (is === n + 1 ? 255 : 0)), size.width, area), first = view(outlined(cut(here, area), marked), '', undefined, PAIR, true);
    return { area, first, pixels: beside(first.pixels, view(outlined(cut(now, area), marked), '', undefined, PAIR, true).pixels) };
  });
  const look = await askTwice(ports, { for: 'changes', model: 'small', page: CHANGES_PAGE, words: `The person said: ${quoted(wish)}\nThe image model was told: “${words}”\n${pairs.length.toString()} ${pairs.length === 1 ? 'pair' : 'pairs'}.`, pictures: pairs.map(({ pixels }) => pixels) }, (answer) => readChanges(answer, pairs.length), signal);
  if (!look.read) return no('Nobody could say which of the changes were wanted. Nothing was changed.', look.usd);
  if (!look.read.some(({ isWanted }) => isWanted)) return no(`imagine “${words}”: nothing of what it changed was wanted: ${look.read.map(({ see }) => see).join('; ')}.`, look.usd);
  at.forEach((n, p) => { if (n && !look.read![n - 1]!.isWanted && !always[p]) share[p] = 0; });
  const back: string[] = [];
  for (const [n, { but, isWanted }] of look.read.entries()) for (const { box: part, what } of isWanted ? but : []) {
    const own = placeOf(pairs[n]!, part);
    // A thing that lies elsewhere by now is not given back where it lay: its old place would show through.
    if (!own || !liesThere(here, now, own)) continue;
    const room = roomy(own, size, 0.12), found = await ports.cutout(cut(here, room), signal), wide = room.right - room.left;
    let hit = 0;
    for (let y = own.top; y < own.bottom; y += 1) for (let x = own.left; x < own.right; x += 1) if (found[(y - room.top) * wide + x - room.left]! >= 128) hit += 1;
    const isFound = found.length === wide * (room.bottom - room.top) && hit > (own.right - own.left) * (own.bottom - own.top) * LEAST_FOUND, over = isFound ? room : own;
    if (!isFound && groundApart(here, now, own) > MOST_GROUND) continue;
    for (let y = over.top; y < over.bottom; y += 1) for (let x = over.left; x < over.right; x += 1) {
      const p = y * size.width + x, stay = isFound ? found[(y - room.top) * wide + x - room.left]! / 255 : Math.min(1, (Math.min(x - own.left, y - own.top, own.right - 1 - x, own.bottom - 1 - y) + 1) / 10);
      if (!always[p]) share[p] = share[p]! * (1 - stay);
    }
    back.push(what || 'a part of it');
  }
  const line = ({ see }: ChangeLook, n: number): string => `${told(boxes[n]!, size)} ${see}`, not = look.read.flatMap((one, n) => (one.isWanted ? [] : [line(one, n)]));
  return { ok: true, usd: look.usd, made: laid(here, drawn, share), said: `imagine “${words}”: changed ${look.read.flatMap((one, n) => (one.isWanted ? [line(one, n)] : [])).join('; ')}. Every other pixel is as it was.${back.length ? ` Given back as they were: ${back.join(', ')}.` : ''}${not.length ? ` It also changed this, which was not wanted and is as it was: ${not.join('; ')}.` : ''}` };
}

/** A box in one half of a pair, in the pixels of what was shown there. */
function placeOf({ area, first }: Pair, part: Box): Box | null {
  const half = first.pixels.width + GAP, off = part.left >= half - GAP ? half : 0, seen = boxAt(first, { ...part, left: part.left - off, right: part.right - off });
  return seen && seen.right - seen.left >= 8 && seen.bottom - seen.top >= 8 ? { left: seen.left + area.left, top: seen.top + area.top, right: seen.right + area.left, bottom: seen.bottom + area.top } : null;
}

export const imagine: Imagine = async (ask, ports, signal) => {
  const { at, attempt, keep, photo, see, words } = ask, no = (say: string, usd = 0): Tooled<Pixels> => ({ ok: false, usd, say });
  if (!ports.paint) return no('There is no image model here: do it with the kit, or let `answer` say that it cannot be done.');
  // One place goes with ground around it, and nothing outside of the place may change.
  const area = at ? roomy(at, photo, 0.5) : whole(photo), own = cut(photo, area), here = opaque(own), fits = wholePart(here);
  if (!fits) return no('The picture is too long and narrow for the image model. Name one place of it with `at`.');
  const many = here.width * here.height, stays = new Uint8Array(many), around = new Uint8Array(many), always = new Uint8Array(many).map((_, p) => (own.data[p * 4 + 3]! < 128 ? 1 : 0));
  for (const { cover } of keep) {
    const mine = cutCover(cover, photo.width, area), deep = edgeOfKept(photo), inside = stepsTo((p) => mine[p]! < 128, here.width, here.height, deep + 1);
    mine.forEach((value, p) => { if (value >= 128 && inside[p]! > deep) stays[p] = 1; });
    grown(mine, here.width, OWN).forEach((value, p) => { if (value >= 40) around[p] = 1; });
  }
  if (at) for (let p = 0; p < many; p += 1) { const x = p % here.width + area.left, y = Math.floor(p / here.width) + area.top; if (x < at.left || x >= at.right || y < at.top || y >= at.bottom) stays[p] = 1; }
  const part = sized(here, fits.size), made = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, others: see.map((one) => scaled(opaque(one), MOST_EDGE)), words: drawWords('', words, see.length > 0), attempt, shape: fits.shape }, signal);
  if (made.patch.width !== part.width || made.patch.height !== part.height) return no('What the image model gave back has another size. Nothing was changed.', made.usd);
  if (made.placed === 'other') return no(`imagine “${words}”: it drew another picture, and nothing lies where it lay in the photo. Say what stays exactly where it is and as it is, or name one place with \`at\`.`, made.usd);
  const drawn = sized(made.patch, here), share = Float32Array.from({ length: many }, (_, p) => (always[p] ? 1 : stays[p] ? 0 : drawn.data[p * 4 + 3]! >= 128 ? 1 : 0));
  // At a kept thing's own edge a change counts only with one that goes on beside it.
  if (keep.length) {
    const { at: n, boxes } = placesOf(Uint8Array.from(share), here.width, 255), isOut = new Uint8Array(boxes.length + 1);
    n.forEach((k, p) => { if (k && !around[p]) isOut[k] = 1; });
    n.forEach((k, p) => { if (k && !isOut[k]) share[p] = 0; });
  }
  const wanted = await wantedOf(here, drawn, share, ask, always, ports, signal);
  if (!wanted.ok) return { ...wanted, usd: wanted.usd + made.usd };
  const data = photo.data.slice(), wide = here.width;
  for (let y = area.top; y < area.bottom; y += 1) data.set(wanted.made.data.subarray((y - area.top) * wide * 4, (y - area.top + 1) * wide * 4), (y * photo.width + area.left) * 4);
  return { ok: true, usd: wanted.usd + made.usd, made: { width: photo.width, height: photo.height, data }, said: `${wanted.said}${fits.by < 1 ? ` The photo is larger than what the model draws: the changed places are ${Math.round(fits.by * 100).toString()} % as sharp.` : ''}` };
};
