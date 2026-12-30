/**
 * An image model was asked to change a photo and gave back a whole new picture. This takes over only what was wanted:
 * it lays the drawing over the photo, finds what really changed, leaves out what nobody asked for, and gives a layer
 * that is clear wherever the photo stays. Free, and the same again from the same reply.
 */
import { blank, isEmpty, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { coverOf } from './blend';
import { changeOf } from './changed';
import { lieOf } from './lay';
import { drawnLetters } from './letters';
import { movedIn, type From } from './moved';
import { closed, placesIn } from './places';
import { away, between, made, planesOf, sharply, type Plane, type Planes } from './plane';
import { realIn, relit, type Real } from './real';
import { readSorted, SORT_PAGE, sortQuestion } from './sort';
import { evened, SAME_TONE, toneOf } from './tone';

export interface TakeAsk {
  /** Where it is clear there is no photo: a picture that was made wider. That is always drawn, and nobody is asked about it. */
  readonly photo: Pixels;
  /** The reply, of any size and the same shape. */
  readonly drawn: Pixels;
  /** The shape the photo was sent in, when it was squeezed into one that the model draws. */
  readonly sent?: Size;
  readonly words: string;
  /** Only here something was wanted. */
  readonly at?: Box;
  /** In the photo's size: 255 where nothing may change; less where the light of what changed may still run out over the photo's own pixels. */
  readonly keep?: Uint8Array;
  /** One small question to a small model, and its answer as it came; asked once more when it refuses something. Without it all that changed is taken but what was only drawn anew. */
  readonly sort?: SortPlaces;
  /** How a place is named in `say`; its own pixels when nothing else is said. */
  readonly tell?: (place: Box) => string;
}
export type SortPlaces = (ask: { readonly page: string; readonly words: string; readonly picture: Pixels }) => Promise<string>;
export interface TakenPlace { readonly n: number; readonly box: Box; readonly taken: boolean; readonly why: string }
export type Taken =
  | { readonly ok: true; readonly left: number; readonly top: number; readonly layer: Pixels; readonly places: readonly TakenPlace[]; /** Lettering of a thing that stayed which the image model drew: it may say something else. */ readonly letters: readonly Box[]; readonly covers: number; readonly enlarged: number; readonly say: readonly string[] }
  | { readonly ok: false; readonly why: 'same' | 'other' | 'shape' | 'blank'; readonly say: string };

/** Everything is compared at this long edge; the layer itself has the photo's own size. */
const EDGE = 1400, COARSE = 320;
const MOST_OFF_SHAPE = 0.05, MOST_PLACES = 12;
/** Held this much of 255, nothing drawn anew is laid there any more. */
const HELD = 32;

const OTHER = { ok: false, why: 'other', say: 'The image model drew another picture: hardly anything lies where it lay in the photo.' } as const;
/** So many pixels past its edge the edge of the drawing goes on. */
const OUTSIDE = 3;
/** Gaps this narrow do not lead out of a place. */
const SLIT = 8;
const inPixels = ({ bottom, left, right, top }: Box): string => `[${[left, top, right, bottom].join(', ')}]`;
const smaller = ({ height, width }: Size, edge: number): Size => { const by = Math.min(1, edge / Math.max(width, height)); return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }; };
const pixelsOf = (of: Planes): Pixels => { const out = blank(of[0].width, of[0].height); for (let p = 0; p < of[0].of.length; p += 1) { for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = of[c]!.of[p]!; out.data[p * 4 + 3] = 255; } return out; };

export async function takeOver({ at, drawn, keep, photo, sent = photo, sort, tell = inPixels, words }: TakeAsk): Promise<Taken> {
  if (Math.abs(drawn.width / drawn.height / (sent.width / sent.height) - 1) > MOST_OFF_SHAPE) return { ok: false, why: 'shape', say: `The drawing has another shape: ${drawn.width.toString()} × ${drawn.height.toString()} for a photo of ${sent.width.toString()} × ${sent.height.toString()}.` };
  const size = smaller(photo, EDGE), small = smaller(photo, COARSE), { height, width } = size, clear = clearIn(photo, size), was = planesOf(photo, size), loose = planesOf(drawn, size);
  const lie = lieOf([planesOf(photo, small), planesOf(drawn, small)], [was, loose]), laid = loose.map((of) => made(of, (p) => { const x = p % width, [u, v] = lie.at(x, (p - x) / width); return sharply(of.of, width, height, 1, 0, u, v); })) as unknown as Planes, isOut = Uint8Array.from(laid[0].of, (_, p) => { const x = p % width, [u, v] = lie.at(x, (p - x) / width); return u < -OUTSIDE || v < -OUTSIDE || u > width - 1 + OUTSIDE || v > height - 1 + OUTSIDE ? 1 : 0; });
  // Where the drawing does not reach, the photo stays; where there is no photo either, it is of no use.
  let bare = 0;
  for (let p = 0; p < isOut.length; p += 1) { if (clear?.[p] && isOut[p]) bare += 1; for (let c = 0; c < 3; c += 1) if (clear?.[p]) was[c]!.of[p] = laid[c]!.of[p]!; else if (isOut[p]) laid[c]!.of[p] = was[c]!.of[p]!; }
  if (bare > width * height * 0.002) return { ok: false, why: 'other', say: 'The drawing does not reach over the whole picture: some of the clear parts would stay empty.' };
  // The tone is told by what did not change, and what changed is found once the tone is right: so twice.
  const first = changeOf(was, evened(laid, toneOf(laid, was).slow)), share = first.much.of.reduce((sum, one) => sum + (one > 1 ? 1 : 0), 0) / first.much.of.length;
  const { flat: tone, slow } = share > 0.9 ? { flat: SAME_TONE, slow: SAME_TONE } : toneOf(laid, was, (p) => first.much.of[p]! > 1), now = evened(laid, tone), change = changeOf(was, evened(laid, slow)), a = pixelsOf(was), b = pixelsOf(now);
  const places = placesIn(change, a, b, MOST_PLACES);
  if (!places.all.length && !clear) return { ok: false, why: 'same', say: 'Nothing was done: the drawing is the same as the photo.' };

  const kx = photo.width / width, ky = photo.height / height, inAt = at && within({ left: at.left / kx, top: at.top / ky, right: at.right / kx, bottom: at.bottom / ky }, size);
  const isKept = (p: number): boolean => { if (isOut[p] && !clear?.[p]) return true; const x = p % width, y = (p - x) / width; return keep !== undefined && keep[Math.min(photo.height - 1, Math.floor((y + 0.5) * ky)) * photo.width + Math.min(photo.width - 1, Math.floor((x + 0.5) * kx))]! === 255; };
  let verdict = places.all.map((one): TakenPlace => {
    const box = within({ left: one.box.left * kx, top: one.box.top * ky, right: one.box.right * kx, bottom: one.box.bottom * ky }, photo), isBeside = inAt !== undefined && isEmpty({ left: Math.max(inAt.left, one.box.left), top: Math.max(inAt.top, one.box.top), right: Math.min(inAt.right, one.box.right), bottom: Math.min(inAt.bottom, one.box.bottom) });
    return { n: one.n, box, taken: !one.isRedrawn && !isBeside, why: one.isRedrawn ? 'the same thing, only drawn anew' : isBeside ? 'outside of the named place' : 'changed' };
  });
  // A place where only light and shadow are others now goes with the one it lies against: the shadow of what was taken away.
  const real = realIn(was, now, (p) => !clear?.[p]), goesWith = besides(places.at, places.all.map(({ isRedrawn, n, size: of }) => (isRedrawn ? 'none' : n > 1 && of < width * height * 0.05 ? 'goes' : 'leads')), real, width);
  if (share > 0.9 && real.weight.of.reduce((sum, one) => sum + one, 0) < width * height * 0.01 && !fitTogether(real) && !movedIn(was, now, (p) => real.fits.of[p]! < 0.5)) return OTHER;
  // A person sees too much sooner than something missing: a no counts when it is said twice, the second time with the places the other way round; and when nobody can say, all of it counts.
  const open = verdict.filter(({ n, taken }) => taken && !goesWith[n]).map(({ n }) => n);
  if (sort && open.length > 1) {
    const said: Exclude<ReturnType<typeof readSorted>, null>[] = [];
    for (const order of [open, [...open].reverse()]) {
      const answer = readSorted(await sort({ page: SORT_PAGE, ...sortQuestion(words, a, b, order.map((n) => places.all[n - 1]!), places.at) }), open);
      if (answer) said.push(answer);
      if (answer && [...answer.values()].every(({ wanted }) => wanted)) break;
    }
    const heard = (n: number): { wanted: boolean; see: string } | undefined => said.map((one) => one.get(n)!).sort((one, other) => Number(other.wanted) - Number(one.wanted))[0];
    verdict = verdict.map((one) => { const here = open.includes(one.n) ? heard(one.n) : undefined; return here ? { ...one, taken: here.wanted, why: here.see } : one; });
    if (said.length) verdict = verdict.map((one) => { const by = verdict[(goesWith[one.n] ?? 0) - 1]; return one.taken && by ? { ...one, taken: by.taken, why: by.taken ? 'the light and shadow of the place beside it' : by.why } : one; });
  }
  if (!clear && !verdict.some(({ taken }) => taken)) return { ok: false, why: 'same', say: `Nothing that was wanted was done: ${verdict.map(({ box, why }) => `${tell(box)} ${why}`).join('; ')}.` };
  const isTaken = [false, ...verdict.map(({ taken }) => taken)];
  const area = width * height, fitting = (place: readonly number[]): boolean => { let fits = 0; for (const p of place) if (real.weight.of[p]! > 0.5) fits += 1; return fits > place.length * 0.3; };
  let wanted = closed(places.at.map((n, p) => (isTaken[n] || clear?.[p] ? 1 : 0)), width, area * 0.05, (place) => place.length > area * 0.0015 && (fitting(place) || place.length > area * 0.004 && place.every((p) => change.much.of[p]! < 0.7)));
  const from = movedIn(was, now, (p) => wanted[p] === 1 && real.fits.of[p]! < 0.5), reals: Laid[] = [{ real }];
  // Where a thing moved, white on white is a chance and not the same: nothing of the old place stays inside.
  if (from) { const near = away((p) => wanted[p] === 1, width, height, SLIT + 1), round = closed(wanted.map((_, p) => (near[p]! <= SLIT ? 1 : 0)), width, area * 0.3, (place) => place.length > area * 0.0015 && fitting(place)), inside = away((p) => round[p] === 0, width, height, SLIT + 2); wanted = wanted.map((is, p) => (is || inside[p]! > SLIT + 1 ? 1 : 0)); wanted = closed(wanted, width, area * 0.2, (place) => place.length > area * 0.0015 && fitting(place)); const seen = was.map((of) => made(of, (p) => { const x = p % width, to = from(x, (p - x) / width); return to ? sharply(of.of, width, height, 1, 0, to[0], to[1]) : 0; })) as unknown as Planes; reals.push({ from, real: realIn(seen, now, (p) => { const x = p % width; return wanted[p] === 1 && from(x, (p - x) / width) !== null; }) }); }
  const cover = coverOf(wanted, was, now, change, isKept);
  const { box, layer } = laidOn({ keep, photo, drawn, size, cover, reals, tone: (c, v, x, y) => tone(c, v, x, y), at: lie.at });
  let covered = 0;
  for (let p = 3; p < layer.data.length; p += 4) if (layer.data[p]) covered += 1;
  const large = (one: Box): Box => within({ left: one.left * kx, top: one.top * ky, right: one.right * kx, bottom: one.bottom * ky }, photo), letters = drawnLetters(now, wanted, reals.map((one) => one.real.weight)).map(large), enlarged = Math.max(1, photo.width / drawn.width);
  const say = [
    ...(verdict.some(({ taken }) => !taken) ? [`Left as it was, though the image model had drawn it anew: ${verdict.filter(({ taken }) => !taken).map(({ box: one, why }) => `${tell(one)} (${why})`).join(', ')}.`] : []),
    ...(from ? ['A thing stands elsewhere now; where its lines were found again, its pixels are the photo\'s own.'] : []),
    ...(letters.length ? [`Lettering at ${letters.map((one) => tell(one)).join(', ')} was drawn by the image model, not taken from the photo: compare it.`] : []),
    ...(enlarged > 1.3 ? [`The photo is larger than what the model draws: what is new is ${Math.round(100 / enlarged).toString()} % as sharp. Naming a place ("at") sends only that part, as sharp as the photo.`] : []),
  ];
  return { ok: true, left: box.left, top: box.top, layer, places: verdict, letters, covers: covered / (photo.width * photo.height), enlarged, say };
}

/** Whether most of the lines that both have lie on each other: a thin chain on a new ground is hardly anything of the picture and yet lies where it lay. */
function fitTogether({ fits, lined }: Real): boolean {
  let all = 0, good = 0;
  for (let p = 0; p < lined.length; p += 1) if (lined[p]) { all += 1; if (fits.of[p]! > 0.6) good += 1; }
  return good > lined.length * 0.004 && good > all * 0.5;
}

/** For each place its number in `at`, which others it lies against when hardly more than the light on it is another; 0 for all others. A place `goes` or `leads`; what was only drawn anew does neither. */
function besides(at: Uint8Array, may: readonly ('goes' | 'leads' | 'none')[], real: Real, width: number): number[] {
  const reach = Math.max(4, Math.round(width / 175)), fits = may.map(() => 0), lined = may.map(() => 0), next = may.map(() => new Map<number, number>());
  for (let p = 0; p < at.length; p += 1) {
    const k = at[p]! - 1;
    if (k < 0 || may[k] !== 'goes') continue;
    if (real.lined[p]) { lined[k]! += 1; fits[k]! += real.fits.of[p]!; }
    for (const q of [p - reach, p + reach, p - reach * width, p + reach * width]) { const other = at[q] ?? 0; if (other && may[other - 1] === 'leads') next[k]!.set(other, (next[k]!.get(other) ?? 0) + 1); }
  }
  return [0, ...may.map((is, k) => { const [best] = [...next[k]!].sort((one, other) => other[1] - one[1]); return is === 'goes' && best && best[1] > 12 && fits[k]! > lined[k]! * 0.5 ? best[0] : 0; })];
}

/** 1 where the photo is clear, two pixels further than that; null when it is nowhere. */
function clearIn({ data, height, width }: Pixels, size: Size): Uint8Array | null {
  let any = false;
  for (let p = 3; p < data.length && !any; p += 4) any = data[p]! < 255;
  if (!any) return null;
  const kx = width / size.width, ky = height / size.height, far = away((p) => { const x = p % size.width, y = (p - x) / size.width; for (const v of [0.1, 0.9]) for (const u of [0.1, 0.9]) if (data[(Math.floor((y + v) * ky) * width + Math.floor((x + u) * kx)) * 4 + 3]! < 255) return true; return false; }, size.width, size.height, 4);
  return Uint8Array.from(far, (by) => (by <= 2 ? 1 : 0));
}

/** Real pixels at their place, or, with `from`, of a thing that stands elsewhere now. */
interface Laid { readonly real: Real; readonly from?: From }
/** The layer in the photo's own size: the drawing where it was wanted, with the photo's pixels in it where a thing stayed. */
function laidOn({ at, cover, drawn, keep, photo, reals, size, tone }: { keep: Uint8Array | undefined; photo: Pixels; drawn: Pixels; size: Size; cover: Plane; reals: readonly Laid[]; tone: (c: number, v: number, x: number, y: number) => number; at: (x: number, y: number) => readonly [number, number] }): { box: Box; layer: Pixels } {
  const { height, width } = size, kx = photo.width / width, ky = photo.height / height;
  let left = width, right = 0, top = height, bottom = 0;
  cover.of.forEach((much, p) => { if (much > 0) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  const box = within({ left: (left - 1) * kx, top: (top - 1) * ky, right: (right + 1) * kx, bottom: (bottom + 1) * ky }, photo), layer = blank(Math.max(1, box.right - box.left), Math.max(1, box.bottom - box.top));
  // A drawing larger than the photo is made smaller first, or its finest lines would flicker.
  const from = drawn.width > photo.width * 1.05 ? planesOf(drawn, photo) : planesOf(drawn, drawn), here = [0, 0, 0], drew = [0, 0, 0], own = [0, 0, 0], sum = [0, 0, 0], fw = from[0].width, fh = from[0].height, gx = fw / width, gy = fh / height;
  for (let y = 0; y < layer.height; y += 1) for (let x = 0; x < layer.width; x += 1) {
    const u = (x + box.left + 0.5) / kx - 0.5, v = (y + box.top + 0.5) / ky - 0.5, much = Math.round(between(cover.of, width, height, 1, 0, u, v) * 255), held = keep?.[(y + box.top) * photo.width + x + box.left] ?? 0;
    if (!much || held === 255) continue;
    const [s, t] = at(u, v), p = (y * layer.width + x) * 4, xs = u / width, ys = v / height;
    for (let c = 0; c < 3; c += 1) drew[c] = tone(c, sharply(from[c]!.of, fw, fh, 1, 0, (s + 0.5) * gx - 0.5, (t + 0.5) * gy - 0.5), xs, ys);
    let left = 1;
    for (const one of reals) {
      const keeps = Math.min(left, between(one.real.weight.of, width, height, 1, 0, u, v)), to = keeps > 0.004 && one.from ? one.from(u, v) : null;
      if (keeps <= 0.004 || one.from && !to) continue;
      for (let c = 0; c < 3; c += 1) own[c] = to ? sharply(photo.data, photo.width, photo.height, 4, c, (to[0] + 0.5) * kx - 0.5, (to[1] + 0.5) * ky - 0.5) : photo.data[((y + box.top) * photo.width + x + box.left) * 4 + c]!;
      const [wr, wg, wb] = light(one.real.was, u, v), [nr, ng, nb] = light(one.real.now, u, v);
      relit(here, own[0]!, own[1]!, own[2]!, wr, wg, wb, nr, ng, nb);
      const rest = light(one.real.rest, u, v);
      for (let c = 0; c < 3; c += 1) sum[c]! += Math.min(255, Math.max(0, here[c]! + rest[c]!)) * keeps;
      left -= keeps;
    }
    for (let c = 0; c < 3; c += 1) { layer.data[p + c] = Math.round(drew[c]! * left + sum[c]!); sum[c] = 0; }
    // Of what is held only the light may change: what was drawn anew there is left out.
    layer.data[p + 3] = Math.round(much * (1 - held / 255) * (1 - left * Math.min(1, held / HELD)));
  }
  return { box, layer };
}
const light = (of: Planes, x: number, y: number): [number, number, number] => of.map((one) => between(one.of, one.width, one.height, 1, 0, x, y)) as [number, number, number];
