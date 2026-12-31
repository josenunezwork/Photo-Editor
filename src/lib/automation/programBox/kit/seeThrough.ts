/**
 * Glass, clear plastic and mesh in a cut-out: the old ground is taken out of them, and the new one shows through. Only where the program says that it is
 * clear. No measure of the pixels tells it: a white shirt or mug on white has the ground's own color as glass has, and a finder calls both solid.
 */
import { maskOf } from './maskOf';
import type { Picture } from './pictures';
import type { Named } from './setting';
import { solve, termsAt } from './things';

/** The ground is read so far round the place, in shares of the photo's long side, at about so many spots. */
const AROUND = 0.12, SPOTS = 3000;
/** Farther off the even ground than this, in levels, on average, and it cannot be told what lies behind the glass. */
const ROUGH = 10;
/** What takes this much of the ground's light away begins to be a thing itself, and from there on it is solid; and so is what has another tint, in levels. */
const SOLID = [0.52, 0.74] as const, TINT = [40, 110] as const;
/** So much lighter than the ground is grain and the file's own ringing, and no gleam, and so is what is lighter in one color only; and on a ground that is nearly white a gleam has no fewer levels than this to be told in. */
const GRAIN = 6, LEVELS = 24;
/** The rim of a print is so many pixels wide, for each 1000 of the long side: there it is a mixture with the ground, and not solid. */
const RIM = 2;
/** A marked place ends a little short of its glass, or past it: so far beyond it, in shares of the long side, the glass goes on. */
const BEYOND = 0.012;
const step = (value: number, [from, to]: readonly [number, number]): number => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/** What the even ground is at a spot, told by what lies round the place outside of the thing; null where it is not even. */
function groundRound({ data, height, width }: Picture, isThing: (x: number, y: number) => boolean, box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }): ((x: number, y: number, c: number) => number) | null {
  const long = Math.max(width, height), more = Math.round(long * AROUND), left = Math.max(0, box.left - more), top = Math.max(0, box.top - more), right = Math.min(width, box.right + more), bottom = Math.min(height, box.bottom + more), every = Math.max(1, Math.round(Math.sqrt((right - left) * (bottom - top) / SPOTS))), clear = Math.max(3, Math.round(long / 200));
  let spots: (readonly [number, number])[] = [];
  for (let y = top; y < bottom; y += every) for (let x = left; x < right; x += every) if (data[(y * width + x) * 4 + 3] === 255 && ![[0, 0], [clear, 0], [-clear, 0], [0, clear], [0, -clear]].some(([u, v]) => isThing(x + u!, y + v!))) spots.push([x, y]);
  let fit: Float64Array[] = [], rough = Infinity;
  const at = (x: number, y: number, c: number): number => { const terms = termsAt(x / long, y / long); let sum = 0; for (let n = 0; n < terms.length; n += 1) sum += terms[n]! * fit[c]![n]!; return Math.min(255, Math.max(0, sum)); };
  // A shadow at the foot or a leaf in the corner is no ground: what lies farthest off is left out.
  for (let turn = 0; turn < 3; turn += 1) {
    if (spots.length < 40) return null;
    const rows = spots.map(([x, y]) => termsAt(x / long, y / long));
    fit = [0, 1, 2].map((c) => solve(rows, spots.map(([x, y]) => data[(y * width + x) * 4 + c]!)));
    const offs = spots.map(([x, y]) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[(y * width + x) * 4 + c]! - at(x, y, c))))), most = [...offs].sort((a, b) => a - b)[Math.floor(offs.length * 0.75)]!;
    rough = offs.reduce((sum, one) => sum + Math.min(one, 40), 0) / offs.length;
    if (turn < 2) spots = spots.filter((_, n) => offs[n]! <= Math.max(2, most));
  }
  return rough > ROUGH ? null : at;
}

/** The most within `by` of each spot, along the rows and then down the columns. */
function most(of: Float32Array, width: number, height: number, by: number): Float32Array {
  const across = new Float32Array(of.length), out = new Float32Array(of.length);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) { let much = 0; for (let q = p - Math.min(by, x), end = p + Math.min(by, width - 1 - x); q <= end; q += 1) if (of[q]! > much) much = of[q]!; across[p] = much; }
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) { let much = 0; for (let q = p - Math.min(by, y) * width, end = p + Math.min(by, height - 1 - y) * width; q <= end; q += width) if (across[q]! > much) much = across[q]!; out[p] = much; }
  return out;
}

/** The thing with its clear `place` open: on the old ground it looks as in the photo, on a new one that shines through. `share`: so much of the thing is seen through; 0 and the same thing where nothing is, or the ground behind it is not even. */
export function seeThrough<Thing extends Named>(photo: Picture, thing: Thing, place?: unknown): { readonly thing: Thing; readonly share: number } {
  const same = { thing, share: 0 };
  if (place === undefined || place === null) return same;
  const long = Math.max(photo.width, photo.height), { box, data: open } = maskOf(photo, place).grow(Math.max(2, long * BEYOND)), { data, height, width } = thing, left = Math.round(thing.left - (photo.left || 0)), top = Math.round(thing.top - (photo.top || 0));
  if (!box.right) return same;
  const ground = groundRound(photo, (x, y) => { const u = x - left, v = y - top; return u >= 0 && v >= 0 && u < width && v < height && data[(v * width + u) * 4 + 3]! > 0; }, box);
  if (!ground) return same;
  const rim = Math.max(1, Math.round(RIM * long / 1000)), /** A lid that the place only grazes is looked at farther in. */ more = rim * 7, from = { left: Math.max(box.left - more, left), top: Math.max(box.top - more, top) }, wide = Math.min(box.right + more, left + width) - from.left, high = Math.min(box.bottom + more, top + height) - from.top;
  if (wide <= 0 || high <= 0) return same;
  const out = data.slice(), least = new Float32Array(wide * high), solid = new Float32Array(wide * high), dark = new Float32Array(wide * high), atOf = (p: number): number => ((Math.floor(p / wide) + from.top - top) * width + p % wide + from.left - left) * 4;
  // The least of a color over the ground that gives this one: dark lines and gleams keep what they need, the rest is clear.
  for (let p = 0; p < least.length; p += 1) {
    const at = atOf(p), x = p % wide + from.left, y = Math.floor(p / wide) + from.top;
    const offs = [0, 1, 2].map((c) => data[at + c]! - ground(x, y, c)) as [number, number, number], isGleam = offs[0] * 0.3 + offs[1] * 0.59 + offs[2] * 0.11 > GRAIN / 2;
    offs.forEach((off, c) => { const b = data[at + c]! - off; least[p] = Math.max(least[p]!, off < 0 ? -off / Math.max(1, b) : isGleam ? Math.max(0, off - GRAIN) / Math.max(LEVELS, 255 - b) : 0); });
    dark[p] = step(least[p]!, SOLID); solid[p] = step(Math.max(...offs) - Math.min(...offs), TINT);
  }
  // A dark line is how a photo shows the wall of a glass; only a dark place wider than that is a lid or a lever.
  const other = (of: Float32Array): Float32Array => of.map((one) => 1 - one), broad = most(other(most(other(dark), wide, high, rim * 3)), wide, high, rim * 3);
  for (let p = 0; p < solid.length; p += 1) solid[p] = Math.max(solid[p]!, Math.min(dark[p]!, broad[p]!));
  const strongest = most(least, wide, high, rim), print = most(solid, wide, high, rim), inside = most(other(solid), wide, high, rim);
  let all = 0, seen = 0;
  for (let at = 3; at < data.length; at += 4) all += data[at]!;
  for (let p = 0; p < least.length; p += 1) {
    const at = atOf(p), x = p % wide + from.left, y = Math.floor(p / wide) + from.top, is = open[y * photo.width + x]! / 255;
    if (!is || !data[at + 3]) continue;
    // Deep in a print all is solid; at its rim it is there as far as its color is.
    const share = Math.max(least[p]!, 1 - inside[p]!, print[p]! * Math.min(1, least[p]! / Math.max(0.01, strongest[p]! * 0.85))), cover = Math.ceil((1 - is * (1 - share)) * 255) / 255;
    if (cover >= 1) continue;
    for (let c = 0; c < 3; c += 1) out[at + c] = cover ? (data[at + c]! - (1 - cover) * ground(x, y, c)) / cover : data[at + c]!;
    out[at + 3] = data[at + 3]! * cover;
    seen += data[at + 3]! * (1 - cover);
  }
  return seen ? { thing: { ...thing, data: out }, share: seen / all } : same;
}
