/**
 * An image model was asked to change a photo and gave back a whole new picture. This takes over only what was wanted:
 * it lays the drawing over the photo, finds what really changed, leaves out what nobody asked for, and gives a layer
 * that is clear wherever the photo stays. Free, and the same again from the same reply.
 */
import { blank, cut, isEmpty, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { coverOf } from './blend';
import { changeOf } from './changed';
import { lieOf } from './lay';
import { closed, placesIn } from './places';
import { between, made, planesOf, sharply, under, type Plane, type Planes } from './plane';
import { realIn, relit, type Real } from './real';
import { evened, SAME_TONE, toneOf } from './tone';

export interface TakeAsk {
  readonly photo: Pixels;
  /** The reply, of any size and the same shape. */
  readonly drawn: Pixels;
  readonly words: string;
  /** Only here something was wanted. */
  readonly at?: Box;
  /** 1 where nothing may change, in the photo's size. */
  readonly keep?: Uint8Array;
}
export interface TakenPlace { readonly n: number; readonly box: Box; readonly taken: boolean; readonly why: string }
export type Taken =
  | { readonly ok: true; readonly left: number; readonly top: number; readonly layer: Pixels; readonly places: readonly TakenPlace[]; readonly covers: number; readonly enlarged: number; readonly say: readonly string[] }
  | { readonly ok: false; readonly why: 'same' | 'other' | 'shape' | 'blank'; readonly say: string };

/** Everything is compared at this long edge; the layer itself has the photo's own size. */
const EDGE = 1400, COARSE = 320;
const MOST_OFF_SHAPE = 0.05, MOST_CHANGED = 0.985, MOST_PLACES = 12;

const smaller = ({ height, width }: Size, edge: number): Size => { const by = Math.min(1, edge / Math.max(width, height)); return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }; };
const pixelsOf = (of: Planes): Pixels => { const out = blank(of[0].width, of[0].height); for (let p = 0; p < of[0].of.length; p += 1) { for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = of[c]!.of[p]!; out.data[p * 4 + 3] = 255; } return out; };

export function takeOver({ drawn, keep, photo, at }: TakeAsk): Taken {
  if (Math.abs(drawn.width / drawn.height / (photo.width / photo.height) - 1) > MOST_OFF_SHAPE) return { ok: false, why: 'shape', say: `The drawing has another shape: ${drawn.width.toString()} × ${drawn.height.toString()} for a photo of ${photo.width.toString()} × ${photo.height.toString()}.` };
  const size = smaller(photo, EDGE), small = smaller(photo, COARSE), { height, width } = size, was = planesOf(photo, size), loose = planesOf(drawn, size);
  const lie = lieOf([planesOf(photo, small), planesOf(drawn, small)], [was, loose]), laid = loose.map((of) => made(of, (p) => { const x = p % width, [u, v] = lie.at(x, (p - x) / width); return sharply(of.of, width, height, 1, 0, u, v); })) as unknown as Planes;
  // The tone is told by what did not change, and what changed is found once the tone is right: so twice.
  const first = changeOf(was, evened(laid, toneOf(laid, was))), share = first.much.of.reduce((sum, one) => sum + (one > 1 ? 1 : 0), 0) / first.much.of.length, isOther = share > MOST_CHANGED;
  if (isOther) return { ok: false, why: 'other', say: 'The image model drew another picture: hardly anything lies where it lay in the photo.' };
  const tone = share > 0.9 ? SAME_TONE : toneOf(laid, was, (p) => first.much.of[p]! > 1), now = evened(laid, tone), change = changeOf(was, now), a = pixelsOf(was), b = pixelsOf(now);
  const places = placesIn(change, a, b, MOST_PLACES);
  if (!places.all.length) return { ok: false, why: 'same', say: 'Nothing was done: the drawing is the same as the photo.' };

  const kx = photo.width / width, ky = photo.height / height, inAt = at && within({ left: at.left / kx, top: at.top / ky, right: at.right / kx, bottom: at.bottom / ky }, size);
  const isKept = (p: number): boolean => { const x = p % width, y = (p - x) / width; return keep !== undefined && keep[Math.min(photo.height - 1, Math.floor((y + 0.5) * ky)) * photo.width + Math.min(photo.width - 1, Math.floor((x + 0.5) * kx))]! > 0; };
  const verdict = places.all.map((one): TakenPlace => {
    const box = within({ left: one.box.left * kx, top: one.box.top * ky, right: one.box.right * kx, bottom: one.box.bottom * ky }, photo), isOut = inAt !== undefined && isEmpty({ left: Math.max(inAt.left, one.box.left), top: Math.max(inAt.top, one.box.top), right: Math.min(inAt.right, one.box.right), bottom: Math.min(inAt.bottom, one.box.bottom) });
    return { n: one.n, box, taken: !one.isRedrawn && !isOut, why: one.isRedrawn ? 'the same thing, only drawn anew' : isOut ? 'outside of the named place' : 'changed' };
  });
  const isTaken = [false, ...verdict.map(({ taken }) => taken)], real = realIn(was, now, () => true);
  const wanted = closed(places.at.map((n) => (isTaken[n] ? 1 : 0)), width, width * height * 0.05, (place) => { if (place.length < width * height * 0.0015) return false; let fits = 0; for (const p of place) if (real.weight.of[p]! > 0.5) fits += 1; return fits > place.length * 0.3 || place.length > width * height * 0.004 && place.every((p) => change.much.of[p]! < 0.7); });
  (globalThis as { peek?: (of: object) => void }).peek?.({ size, was, now, change, places, wanted, real });
  const cover = coverOf(wanted, change, isKept);
  const { box, layer } = laidOn({ photo, drawn, size, cover, real, tone: (c, v, x, y) => tone(c, v, x, y), at: lie.at });
  let covered = 0;
  for (let p = 3; p < layer.data.length; p += 4) if (layer.data[p]) covered += 1;
  return { ok: true, left: box.left, top: box.top, layer, places: verdict, covers: covered / (photo.width * photo.height), enlarged: Math.max(1, photo.width / drawn.width), say: [] };
}

/** The layer in the photo's own size: the drawing where it was wanted, with the photo's pixels in it where a thing stayed. */
function laidOn({ at, cover, drawn, photo, real, size, tone }: { photo: Pixels; drawn: Pixels; size: Size; cover: Plane; real: Real; tone: (c: number, v: number, x: number, y: number) => number; at: (x: number, y: number) => readonly [number, number] }): { box: Box; layer: Pixels } {
  const { height, width } = size, kx = photo.width / width, ky = photo.height / height;
  let left = width, right = 0, top = height, bottom = 0;
  cover.of.forEach((much, p) => { if (much > 0) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  const box = within({ left: (left - 1) * kx, top: (top - 1) * ky, right: (right + 1) * kx, bottom: (bottom + 1) * ky }, photo), layer = blank(Math.max(1, box.right - box.left), Math.max(1, box.bottom - box.top)), own = cut(photo, box);
  // A drawing larger than the photo is made smaller first, or its finest lines would flicker.
  const from = drawn.width > photo.width * 1.05 ? planesOf(drawn, photo) : planesOf(drawn, drawn), here = [0, 0, 0], fw = from[0].width, fh = from[0].height, gx = fw / width, gy = fh / height;
  for (let y = 0; y < layer.height; y += 1) for (let x = 0; x < layer.width; x += 1) {
    const u = (x + box.left + 0.5) / kx - 0.5, v = (y + box.top + 0.5) / ky - 0.5, much = Math.round(between(cover.of, width, height, 1, 0, u, v) * 255);
    if (!much) continue;
    const [s, t] = at(u, v), p = (y * layer.width + x) * 4, keeps = between(real.weight.of, width, height, 1, 0, u, v), xs = u / width, ys = v / height, drew = [0, 0, 0];
    for (let c = 0; c < 3; c += 1) drew[c] = tone(c, sharply(from[c]!.of, fw, fh, 1, 0, (s + 0.5) * gx - 0.5, (t + 0.5) * gy - 0.5), xs, ys);
    if (keeps > 0.004) { const [wr, wg, wb] = light(real.was, u, v), [nr, ng, nb] = light(real.now, u, v); relit(here, own.data[p]!, own.data[p + 1]!, own.data[p + 2]!, wr, wg, wb, nr, ng, nb); }
    for (let c = 0; c < 3; c += 1) layer.data[p + c] = Math.round(keeps > 0.004 ? drew[c]! * (1 - keeps) + here[c]! * keeps : drew[c]!);
    layer.data[p + 3] = much;
  }
  return { box, layer };
}
const light = (of: Planes, x: number, y: number): [number, number, number] => of.map((one) => between(one.of, one.width, one.height, 1, 0, x, y)) as [number, number, number];
export const noiseOf = (of: Plane): number => under(of.of.map(Math.abs), 0.3);
