/**
 * A see-through mark was taken off a photo by an image model, which had to guess what lay under it. But the photo still
 * shows it, weakly, through the ink: photo = (1 - alpha) * ground + alpha * ink, in the stored sRGB values, as such marks
 * are laid on. The drawing tells ink and alpha, for most of it is right; then the photo's own pixels are reckoned
 * out, and laid wherever the drawing left something out or made something up.
 */
import { places } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { away, made, soft, under } from '@/lib/automation/imagine/plane';

type Rgb = readonly [number, number, number];
interface Ink { readonly alpha: number; readonly color: Rgb; /** Of 255: how far the middle pixel lies from what this ink gives. */ readonly off: number }
export type Through =
  | { readonly ok: true; /** The drawing, with the photo's own pixels where it was wrong; its alpha is untouched. */ readonly pixels: Pixels; readonly alpha: number; readonly color: Rgb; /** Where the drawing had left something out or made something up. */ readonly at: readonly Box[] }
  /** `none`: no ink was taken away. `solid`: nothing shows through it. `unsure`: no one ink explains the change. */
  | { readonly ok: false; readonly why: 'none' | 'solid' | 'unsure' };

/** So far from "the ground, only darker" a pixel is ink; nearer it may be the soft shadow of the mark, which has no one alpha. */
const INKY = 18;
/** The fewest pixels that say anything, and as many as are asked at most. */
const LEAST = 24, MOST = 40_000;
/** A step like this over two pixels is an edge, and an edge drawn a hair beside its place says nothing about the ink. */
const EDGE = 20;
/** Alpha is first taken for this, the middle of many shop marks. Only a start: begun with all pixels alike, a lost rivet pulls the line to itself. */
const START = 0.64;
/** Thicker ink than this leaves less than an eighth of the ground, and noise eight times as strong. */
const SOLID = 0.88;
/** Below this variance of the ground, for each color, alpha and ink cannot be told apart. */
const VARIED = 16, EXPLAINED = 0.85, OUT_OF_RANGE = 10;
/** The ink must hold for all of the mark, not only for the pixels it was read from: measured on real marks and on lines pulled away by a broken rail. */
const HOLDS = 3.5, SAME_ALPHA = 0.08, PLATEAU = 0.88;
/** Reckoned back, no true pixel lies this far outside of 0 to 255; noise, JPEG rings and glints stay within it. More than this share, and the mark has its own solid print. */
const IMPOSSIBLE = 40, MOST_IMPOSSIBLE = 0.05;
/** The soft edge of a mark, in pixels, with the smear of JPEG colors. */
const RIM = 3;
/** So much of the mark must be plain ink over a rightly drawn ground. */
const PLAIN = 0.5;

const held = (v: number, least: number, most: number): number => (v < least ? least : v > most ? most : v);

/** `photo = stays * drawn + shift`, one `stays` for all colors, by weights that let go of what does not fit (Tukey). */
function inkOf(was: Uint8ClampedArray, now: Uint8ClampedArray, picks: readonly number[]): Ink | 'solid' | null {
  const n = picks.length;
  if (n < LEAST) return null;
  const middle = (of: Uint8ClampedArray, c: number): number => under(Float32Array.from(picks, (p) => of[p * 4 + c]!), 0.5), off = new Float32Array(n), weight = new Float32Array(n).fill(1), shift = [0, 0, 0];
  let least = 0.15;
  const mids = [0, 1, 2].map((c) => [middle(was, c), middle(now, c)] as const);
  // With less alpha than this the ink would have to be brighter than white or darker than black.
  for (const [i, b] of mids) least = Math.max(least, i > b + 1 ? (i - b) / Math.max(255 - b, 1) : i < b - 1 ? (b - i) / Math.max(b, 1) : 0);
  least = Math.min(least, SOLID);
  let stays = 1 - Math.max(least, START);
  mids.forEach(([i, b], c) => { shift[c] = i - stays * b; });
  const weigh = (atLeast: number, times: number): void => {
    for (let k = 0; k < n; k += 1) { const p = picks[k]! * 4; off[k] = Math.hypot(was[p]! - stays * now[p]! - shift[0]!, was[p + 1]! - stays * now[p + 1]! - shift[1]!, was[p + 2]! - stays * now[p + 2]! - shift[2]!); }
    const limit = Math.max(atLeast, times * under(off, 0.5, (k) => weight[k]! > 0.1));
    for (let k = 0; k < n; k += 1) { const by = off[k]! / limit; weight[k] = by < 1 ? (1 - by * by) ** 2 : 0; }
  };
  weigh(12, 3);
  const means = (): { readonly all: number; readonly i: number[]; readonly b: number[] } => {
    const i = [0, 0, 0], b = [0, 0, 0];
    let all = 0;
    for (let k = 0; k < n; k += 1) { const w = weight[k]!, p = picks[k]! * 4; all += w; for (let c = 0; c < 3; c += 1) { i[c]! += w * was[p + c]!; b[c]! += w * now[p + c]!; } }
    return { all, i: i.map((sum) => sum / Math.max(all, 1e-6)), b: b.map((sum) => sum / Math.max(all, 1e-6)) };
  };
  for (let round = 0; round < 12; round += 1) {
    const { all, b, i } = means();
    if (all < 16) return null;
    let spread = 0, both = 0;
    for (let k = 0; k < n; k += 1) { const w = weight[k]!, p = picks[k]! * 4; for (let c = 0; c < 3; c += 1) { const by = now[p + c]! - b[c]!; spread += w * by * by; both += w * by * (was[p + c]! - i[c]!); } }
    if (spread < all * 3 * VARIED) return null;
    stays = held(both / spread, 0, 1 - least);
    for (let c = 0; c < 3; c += 1) shift[c] = i[c]! - stays * b[c]!;
    weigh(5, 3.5);
  }
  const alpha = 1 - stays;
  if (alpha > SOLID) return 'solid';
  const color = shift.map((one) => one / alpha);
  if (color.some((one) => one < -OUT_OF_RANGE || one > 255 + OUT_OF_RANGE)) return null;
  const { i } = means();
  let rest = 0, whole = 0;
  for (let k = 0; k < n; k += 1) if (weight[k]! > 0.1) { const p = picks[k]! * 4; rest += off[k]! ** 2; for (let c = 0; c < 3; c += 1) whole += (was[p + c]! - i[c]!) ** 2; }
  if (1 - rest / Math.max(whole, 1e-3) < EXPLAINED) return null;
  return { alpha, color: [held(color[0]!, 0, 255), held(color[1]!, 0, 255), held(color[2]!, 0, 255)], off: under(off, 0.5, (k) => weight[k]! > 0.1) };
}

/** `drawn`: the same place without the mark, in the photo's size, tone and position; where it is clear it says nothing. */
export function throughMark(photo: Pixels, drawn: Pixels): Through {
  const { height, width } = photo, count = width * height, was = photo.data, now = drawn.data, marked = new Uint8Array(count);
  if (drawn.width !== width || drawn.height !== height) throw new RangeError('The photo and the drawing must have the same size.');
  const isDrawn = (p: number): boolean => now[p * 4 + 3]! >= 128 && was[p * 4 + 3] === 255;
  let inked = 0;
  for (let p = 0; p < count; p += 1) {
    if (!isDrawn(p)) continue;
    const at = p * 4, r = was[at]!, g = was[at + 1]!, b = was[at + 2]!, x = now[at]!, y = now[at + 1]!, z = now[at + 2]!, by = Math.min(1, (r * x + g * y + b * z) / Math.max(1, x * x + y * y + z * z));
    if (Math.hypot(r - by * x, g - by * y, b - by * z) >= INKY) { marked[p] = 1; inked += 1; }
  }
  if (inked < LEAST) return { ok: false, why: 'none' };

  const some = (is: (p: number) => boolean): number[] => {
    let n = 0, seen = 0;
    for (let p = 0; p < count; p += 1) if (is(p)) n += 1;
    const step = Math.max(1, Math.ceil(n / MOST)), out: number[] = [];
    for (let p = 0; p < count; p += 1) if (is(p)) { if (seen % step === 0) out.push(p); seen += 1; }
    return out;
  };
  const isCalm = (p: number): boolean => {
    const x = p % width, l = (x ? p - 1 : p) * 4, r = (x < width - 1 ? p + 1 : p) * 4, u = (p >= width ? p - width : p) * 4, d = (p + width < count ? p + width : p) * 4;
    for (const of of [was, now]) { let sum = 0; for (let c = 0; c < 3; c += 1) sum += (of[r + c]! - of[l + c]!) ** 2 + (of[d + c]! - of[u + c]!) ** 2; if (sum >= EDGE * EDGE) return false; }
    return true;
  };
  const picked = (is: (p: number) => boolean): number[] => { const calm = some((p) => is(p) && isCalm(p)); return calm.length >= LEAST ? calm : some(is); };
  /** The alpha this one pixel asks for; -1 where ink and ground are too much alike to say. */
  const alphaAt = (p: number, color: Rgb): number => {
    let long = 0, along = 0;
    for (let c = 0; c < 3; c += 1) { const b = now[p * 4 + c]!, way = color[c]! - b; long += way * way; along += way * (was[p * 4 + c]! - b); }
    return long <= 3 * 256 ? -1 : along / long;
  };
  /** How far the photo lies from the drawn ground under so much ink. */
  const offAt = (p: number, alpha: number, color: Rgb): number => {
    let most = 0;
    for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(was[p * 4 + c]! - (1 - alpha) * now[p * 4 + c]! - alpha * color[c]!));
    return most;
  };

  const deep = away((p) => marked[p] === 0, width, height, RIM + 1), inside = some((p) => deep[p]! > 2), all = some((p) => marked[p] === 1);
  const first = inkOf(was, now, picked((p) => deep[p]! > 2));
  if (first === null || first === 'solid') return { ok: false, why: first ?? 'unsure' };
  // Once more, only where the ink lies as thick as it does anywhere.
  const thick = PLATEAU * under(inside.map((p) => alphaAt(p, first.color)).filter((one) => one >= 0.25), 0.95), second = inkOf(was, now, picked((p) => deep[p]! > 1 && alphaAt(p, first.color) >= thick));
  const holds = ({ alpha, color }: Ink): boolean => {
    const off = all.flatMap((p) => { const one = alphaAt(p, color); return one === -1 ? [] : [offAt(p, held(one, 0, 0.92), color)]; }), alphas = inside.map((p) => alphaAt(p, color)).filter((one) => one >= 0.25);
    return off.length >= 16 && under(off, 0.5) <= HOLDS && Math.abs(under(alphas, 0.5) - alpha) <= SAME_ALPHA;
  };
  const ink = [second, first].find((one): one is Ink => one !== null && one !== 'solid' && holds(one));
  if (!ink) return { ok: false, why: 'unsure' };

  // Plain ink (1), no ink (2), or neither (0): there the drawing is wrong, or the mark ends. Alpha is not read off such a pixel, for a lost gray rivet under white ink looks just like thinner ink.
  const { alpha, color } = ink, limit = Math.max(4, 2 * ink.off), loose = limit / (1 - alpha), sure = new Uint8Array(count);
  let plain = 0;
  for (let p = 0; p < count; p += 1) {
    if (!isDrawn(p)) { sure[p] = 2; continue; }
    const on = offAt(p, alpha, color) / limit, none = offAt(p, 0, color) / loose;
    sure[p] = Math.min(on, none) > 1 ? 0 : on <= none ? 1 : 2;
    if (marked[p] && sure[p] === 1) plain += 1;
  }
  if (plain < inked * PLAIN) return { ok: false, why: 'unsure' };
  const agrees = (p: number, what: number): boolean => {
    if (sure[p] !== what) return false;
    const x = p % width, y = (p - x) / width;
    let n = 0;
    for (let v = y - 1; v <= y + 1; v += 1) for (let u = x - 1; u <= x + 1; u += 1) if (sure[held(v, 0, height - 1) * width + held(u, 0, width - 1)] === what) n += 1;
    return n >= 7;
  };
  const toInk = away((p) => agrees(p, 1), width, height, 1e6), toNone = away((p) => agrees(p, 2), width, height, 1e6), out = new Uint8ClampedArray(now);
  let reckoned = 0, impossible = 0;
  const apart = made(photo, (p) => {
    const near = toInk[p]!, far = toNone[p]!, isRim = near <= RIM && far <= RIM;
    if (!isDrawn(p) || (!isRim && far <= near)) return 0;
    let own = alpha;
    if (isRim) { const one = alphaAt(p, color); own = held(one, 0, alpha); if (one === -1 || offAt(p, own, color) > limit) own = alpha * far / (near + far); }
    let most = 0, outside = 0;
    for (let c = 0; c < 3; c += 1) { const v = (was[p * 4 + c]! - own * color[c]!) / (1 - own); outside = Math.max(outside, -v, v - 255); out[p * 4 + c] = v; most = Math.max(most, Math.abs(out[p * 4 + c]! - now[p * 4 + c]!)); }
    reckoned += 1;
    if (outside <= IMPOSSIBLE) return most;
    impossible += 1;
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = now[p * 4 + c]!;
    return 0;
  });
  if (impossible > reckoned * MOST_IMPOSSIBLE) return { ok: false, why: 'solid' };
  // Where both agree the drawing stays: reckoning back makes the photo's noise 1 / (1 - alpha) times as strong.
  const differs = soft(apart, 1).of, wrong = new Uint8Array(count);
  for (let p = 0; p < count; p += 1) {
    const much = held((differs[p]! - loose / 2) / (loose / 2), 0, 1);
    if (much > 0.5) wrong[p] = 1;
    for (let c = 0; c < 3; c += 1) { const b = now[p * 4 + c]!; out[p * 4 + c] = b + (out[p * 4 + c]! - b) * much; }
  }
  return { ok: true, pixels: { width, height, data: out }, alpha, color, at: places(wrong, width, 6) };
}
