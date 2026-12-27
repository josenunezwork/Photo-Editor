import type { HandPatch } from './patch';
import { cornersOf, rectAround, type HandRect } from './shape';
import { evenPoints, normalsOf, type HandPhoto } from './snapPath';
import { outlinesOf } from './thing';

/**
 * Looks at a healed place the way a person does: does it show that something was done there? Nobody knows what the photo
 * looked like under the thing, so the place is compared with what lies around it, and with how much that differs from
 * place to place by itself. Reads only the place and its surroundings, on a large photo from a smaller copy of them.
 *
 * No stroke may be chosen, and nothing said, by this number yet: on scenes it had never seen it ordered six results like
 * their true error with a rank correlation of 0.82 and 0.77, where 0.8 is asked, and it calls a clean busy place marked too often.
 */
export type TraceKind = 'ring' | 'flat' | 'line' | 'twice' | 'rest';
/** Where a trace shows, in pixels of the photo. The strongest comes first. */
export interface Trace { readonly kind: TraceKind; readonly x: number; readonly y: number; readonly size: number; readonly strength: number }
export interface Traces { readonly score: number; readonly spots: readonly Trace[]; readonly parts: Readonly<Record<Look, number>> }

const LOOKS = ['ring', 'flat', 'line', 'torn', 'twice', 'rest'] as const;
type Look = (typeof LOOKS)[number];
/** How much each weighs for the eye: found on scenes whose truth is known, checked on others. */
const WEIGHT: Readonly<Record<Look, number>> = { ring: 1, flat: 1, line: 1.1, torn: 3, twice: 3, rest: 0.8 };
type Mark = readonly [x: number, y: number, strength: number];

/** So far around the place is read; everything in here is in pixels of the smaller copy. */
const AROUND = 44;
/** Samples across the outline, into the place and out of it. */
const INNER = 7, OUTER = 17, SPAN = INNER + OUTER + 1, MOST_STATIONS = 1600;
/** Color differences below this are not seen, in the units of the eye's colors. */
const UNSEEN = 0.004;
/** Fine detail around a place that hides half of a trace in it. */
const HIDES = 0.03;

const EYE = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return Math.cbrt(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); });

/** The place and its surroundings, before and after, `every` pixels of the photo to one: light and two opponent colors. */
interface Near { readonly w: number; readonly h: number; readonly was: Float32Array; readonly now: Float32Array; readonly mark: Float32Array; /** The light of the photo itself, after, in a square of `side` pixels from (x, y) on. */ readonly fullLight: (x: number, y: number, side: number, out: Float32Array) => void }

function nearOf({ width, data: pixels }: HandPhoto, { rect, data }: HandPatch, area: HandRect, every: number): Near {
  const w = Math.floor(area.w / every), h = Math.floor(area.h / every), was = new Float32Array(w * h * 3), now = new Float32Array(w * h * 3), mark = new Float32Array(w * h), left = area.x - rect.x, top = area.y - rect.y;
  const patchAt = (x: number, y: number): number => { const u = x + left, v = y + top; return u >= 0 && v >= 0 && u < rect.w && v < rect.h ? (v * rect.w + u) * 4 : -1; };
  const middle = every >> 1, near = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const at = patchAt(x * every + middle, y * every + middle); if (at >= 0 && data[at + 3]! > 8) mark[y * w + x] = 1; }
  // Pixels that happened to be right already leave pinholes.
  for (let round = 0; round < 2; round += 1) for (let p = w + 1; p < w * (h - 1) - 1; p += 1) if (!mark[p] && mark[p - 1]! + mark[p + 1]! + mark[p - w]! + mark[p + w]! >= 3) mark[p] = 1;
  // Of a long slanted line's rectangle most is far from it, and is not read.
  for (let y = 0; y < h; y += 1) { let last = -Infinity; for (let x = 0; x < w; x += 1) { if (mark[y * w + x]) last = x; if (x - last <= AROUND) near[y * w + x] = 1; } last = Infinity; for (let x = w - 1; x >= 0; x -= 1) { if (mark[y * w + x]) last = x; if (last - x <= AROUND) near[y * w + x] = 1; } }
  for (let x = 0; x < w; x += 1) { let last = -Infinity; for (let y = 0; y < h; y += 1) { if (near[y * w + x] === 1) last = y; else if (y - last <= AROUND) near[y * w + x] = 2; } last = Infinity; for (let y = h - 1; y >= 0; y -= 1) { if (near[y * w + x] === 1) last = y; else if (last - y <= AROUND) near[y * w + x] = 2; } }
  const jump = every > 2 ? 2 : 1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 3;
    if (!near[y * w + x]) { now[i] = was[i] = NaN; continue; }
    let r = 0, g = 0, b = 0, r2 = 0, g2 = 0, b2 = 0, n = 0;
    // Only what the patch lies on differs between before and after.
    const changed = patchAt(x * every, y * every) >= 0 || patchAt((x + 1) * every - 1, (y + 1) * every - 1) >= 0;
    for (let v = y * every; v < (y + 1) * every; v += jump) for (let u = x * every; u < (x + 1) * every; u += jump) {
      const p = ((v + area.y) * width + u + area.x) * 4, or = EYE[pixels[p]!]!, og = EYE[pixels[p + 1]!]!, ob = EYE[pixels[p + 2]!]!;
      r += or; g += og; b += ob; n += 1;
      if (!changed) continue;
      const at = patchAt(u, v), a = at < 0 ? 0 : data[at + 3]! / 255;
      if (a > 0) { r2 += (EYE[data[at]!]! - or) * a; g2 += (EYE[data[at + 1]!]! - og) * a; b2 += (EYE[data[at + 2]!]! - ob) * a; }
    }
    was[i] = (0.25 * r + 0.65 * g + 0.1 * b) / n; was[i + 1] = 0.6 * (r - g) / n; was[i + 2] = 0.35 * (g - b) / n;
    now[i] = was[i]! + (0.25 * r2 + 0.65 * g2 + 0.1 * b2) / n; now[i + 1] = was[i + 1]! + 0.6 * (r2 - g2) / n; now[i + 2] = was[i + 2]! + 0.35 * (g2 - b2) / n;
  }
  const light = (of: ArrayLike<number>, p: number): number => 0.25 * EYE[of[p]!]! + 0.65 * EYE[of[p + 1]!]! + 0.1 * EYE[of[p + 2]!]!;
  return { w, h, was, now, mark, fullLight: (x, y, side, out) => {
    for (let j = 0; j < side; j += 1) for (let i = 0; i < side; i += 1) {
      const u = Math.min(area.w - 1, Math.max(0, x + i)), v = Math.min(area.h - 1, Math.max(0, y + j)), own = light(pixels, ((v + area.y) * width + u + area.x) * 4), at = patchAt(u, v), a = at < 0 ? 0 : data[at + 3]! / 255;
      out[j * side + i] = a > 0 ? own + (light(data, at) - own) * a : own;
    }
  } };
}

/** The mean and the strongest part of what shows at many places: one bad place is seen as well as many faint ones. */
function pooled(marks: readonly Mark[]): number {
  if (!marks.length) return 0;
  const s = Float32Array.from(marks, (m) => m[2]).sort();
  return 0.4 * s.reduce((sum, v) => sum + v, 0) / s.length + 0.6 * s[Math.min(s.length - 1, Math.floor(s.length * 0.93))]!;
}

export function findTraces(photo: HandPhoto, patch: HandPatch, scale: number): Traces {
  const every = Math.max(1, Math.round(scale / 1.5)), area = rectAround(cornersOf(patch.rect), AROUND * every, photo), found: Record<Look, Mark[]> = { ring: [], flat: [], line: [], torn: [], twice: [], rest: [] };
  if (area && area.w >= 24 * every && area.h >= 24 * every) {
    const near = nearOf(photo, patch, area, every), squares = squaresOf(near, every), hidden = hiddenAt(squares.out);
    alongOutline(near, hidden, found);
    // The same outline laid on the photo beside the place, where nothing was done: what shows there anyway is no trace.
    const anyway = BESIDE.map((shift) => { const marks: Pick<Record<Look, Mark[]>, 'ring' | 'line' | 'rest'> = { ring: [], line: [], rest: [] }; alongOutline(near, hidden, marks, shift); return marks; });
    for (const look of ['ring', 'line'] as const) {
      const usual = anyway.filter((marks) => marks[look].length >= 0.4 * found[look].length).map((marks) => pooled(marks[look])).sort((a, b) => a - b), level = usual.length ? ANYWAY * usual[usual.length >> 1]! : 0;
      found[look] = found[look].map(([x, y, strength]) => [x, y, Math.max(0, strength - level)] as const);
    }
    found.flat = strangeSquares(squares);
    for (const step of [2, 5]) strangePieces(near, step, hidden, found);
  }
  const parts = Object.fromEntries(LOOKS.map((look) => [look, pooled(found[look])])) as Record<Look, number>;
  return { score: LOOKS.reduce((sum, look) => sum + WEIGHT[look] * parts[look], 0), spots: area ? spotsOf(found, area, every) : [], parts };
}

/** Lines beside the outline: a mean color for each station, and whether enough of the samples lie on the wanted side. */
interface Strip { readonly color: Float32Array; readonly ok: Uint8Array }
const lengthOf = ({ color }: Strip, i: number): number => Math.hypot(color[i * 3]!, color[i * 3 + 1]!, color[i * 3 + 2]!);
const along = (a: Strip, i: number, b: Strip, j: number): number => a.color[i * 3]! * b.color[j * 3]! + a.color[i * 3 + 1]! * b.color[j * 3 + 1]! + a.color[i * 3 + 2]! * b.color[j * 3 + 2]!;

/** How far the outline is moved to see what the photo shows there by itself, and how much of that is taken off. */
const BESIDE: readonly (readonly [number, number])[] = [[24, 0], [-24, 0], [0, 24], [0, -24]], ANYWAY = 0.8;

/** What shows at the border of the place: a step in light or color, a rest of what was there, an edge that does not go on. */
function alongOutline({ w, h, was, now, mark }: Near, hidden: (x: number, y: number) => number, found: Pick<Record<Look, Mark[]>, 'ring' | 'line' | 'rest'>, shift?: readonly [number, number]): void {
  const outlines = outlinesOf({ rect: { x: 0, y: 0, w, h }, data: mark }, { width: w, height: h, data: new Uint8Array(0) }).filter((line) => line.length >= 14), every = Math.max(2, outlines.reduce((sum, line) => sum + line.length, 0) / MOST_STATIONS);
  for (const line of outlines) {
    const at = evenPoints(line, every, true), normals = normalsOf(at, true, 4), n = at.length;
    if (n < 8) continue;
    const place = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? -1 : Math.floor(y) * w + Math.floor(x));
    // Outwards is where the place is not.
    const outwards = at.reduce((sum, p, i) => { const q = place(p.x + normals[i]!.x * 2, p.y + normals[i]!.y * 2); return sum + (q >= 0 && mark[q] ? -1 : 1); }, 0) < 0 ? -1 : 1;
    const samples = new Int32Array(n * SPAN);
    for (let i = 0; i < n; i += 1) for (let o = 0; o < SPAN; o += 1) { const off = (o - INNER) * outwards; samples[i * SPAN + o] = place(at[i]!.x + normals[i]!.x * off, at[i]!.y + normals[i]!.y * off); }
    const moved = (p: number): number => { if (!shift) return p; const x = p % w + shift[0], y = Math.floor(p / w) + shift[1], q = y * w + x; return x < 0 || y < 0 || x >= w || y >= h || mark[q] ? -1 : q; };
    const strip = (from: number, to: number, inside: boolean, source = now): Strip => {
      const color = new Float32Array(n * 3), ok = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) {
        let count = 0;
        for (let o = from; o <= to; o += 1) { const p = samples[i * SPAN + o + INNER]!; if (p < 0 || (mark[p]! > 0) !== inside) continue; const q = moved(p); if (q < 0 || Number.isNaN(source[q * 3]!)) continue; count += 1; for (let c = 0; c < 3; c += 1) color[i * 3 + c]! += source[q * 3 + c]!; }
        if (count * 2 > to - from) { ok[i] = 1; for (let c = 0; c < 3; c += 1) color[i * 3 + c]! /= count; }
      }
      return { color, ok };
    };
    /** Difference of two strips, evened out over `reach` stations to both sides: a seam goes on, grain does not. */
    const step = (a: Strip, b: Strip, reach: number): Strip => {
      const color = new Float32Array(n * 3), ok = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) {
        let count = 0;
        for (let s = -reach; s <= reach; s += 1) { const j = (i + s + n) % n; if (!a.ok[j] || !b.ok[j]) continue; count += 1; for (let c = 0; c < 3; c += 1) color[i * 3 + c]! += a.color[j * 3 + c]! - b.color[j * 3 + c]!; }
        if (count > reach) { ok[i] = 1; for (let c = 0; c < 3; c += 1) color[i * 3 + c]! /= count; }
      }
      return { color, ok };
    };
    const usual = (one: Strip): Float32Array => Float32Array.from({ length: n }, (_, i) => { let sum = 0, count = 0; for (let s = -16; s <= 16; s += 2) { const j = (i + s + n * 4) % n; if (one.ok[j]) { sum += lengthOf(one, j); count += 1; } } return count ? sum / count : 0; });
    const inside = strip(-6, -2, true), beside = strip(1, 4, false), further = strip(6, 10, false), far = strip(12, 17, false), reach = Math.min(5, n >> 3);
    const seam = step(inside, beside, reach), left = step(beside, further, reach), thing = step(strip(-7, -2, true, was), further, reach), rim = step(strip(-3, -1, true, was), strip(-3, -1, true), reach), usualBeside = usual(left), usualFurther = usual(step(further, far, reach)), calm = Float32Array.from({ length: Math.ceil(n / 4) }, (_, i) => hidden(at[i * 4]!.x, at[i * 4]!.y));
    // Where an edge crosses each strip; then those that have none to go on to in the next.
    const crossing = (one: Strip): Strip => { const color = new Float32Array(n * 3), ok = new Uint8Array(n); for (let i = 0; i < n; i += 1) { const a = (i + n - 2) % n, b = (i + 2) % n; if (one.ok[a] && one.ok[b]) { ok[i] = 1; for (let c = 0; c < 3; c += 1) color[i * 3 + c] = one.color[b * 3 + c]! - one.color[a * 3 + c]!; } } return { color, ok }; };
    const ending = (from: Strip, to: Strip): Float32Array => Float32Array.from({ length: n }, (_, i) => {
      const own = from.ok[i] ? lengthOf(from, i) : 0;
      if (own < 0.03) return 0;
      let best = 0, any = false;
      for (let s = -4; s <= 4; s += 1) { const j = (i + s + n) % n; if (to.ok[j]) { any = true; best = Math.max(best, along(to, j, from, i) / own); } }
      return any ? Math.max(0, own - 1.25 * best) : 0;
    });
    const edgeIn = crossing(inside), edgeBy = crossing(beside), edgeOn = crossing(further), ends = [ending(edgeBy, edgeIn), ending(edgeIn, edgeBy)] as const, endsAnyway = [ending(edgeBy, edgeOn), ending(edgeOn, edgeBy)] as const;
    for (let i = 0; i < n; i += 1) {
      const { x, y } = at[i]!, seen = 100 / calm[i >> 2]!;
      if (seam.ok[i]) found.ring.push([x, y, Math.max(0, lengthOf(seam, i) - Math.max(usualBeside[i]!, usualFurther[i]!) - UNSEEN) * seen]);
      if (thing.ok[i] && left.ok[i]) {
        const all = lengthOf(thing, i);
        // Only where the thing ran up to the border of the place, so that the repair changed the photo there, can a rest of it be left beyond.
        const upTo = all > 0.03 && rim.ok[i] ? Math.min(1, Math.max(0, (along(rim, i, thing, i) / all / all - 0.3) / 0.4)) : 0;
        found.rest.push([x, y, upTo * Math.max(0, along(left, i, thing, i) / Math.max(all, 0.03) - usualFurther[i]! - UNSEEN) * seen]);
      }
      let habit = 0;
      for (let s = -12; s <= 12; s += 1) { const j = (i + s + n * 2) % n; habit += (endsAnyway[0][j]! + endsAnyway[1][j]!) / 25; }
      found.line.push([x, y, Math.max(0, ends[0][i]! + ends[1][i]! - 1.5 * habit) * seen]);
    }
  }
}

const SQUARE = 6, MOST_IN = 220, MOST_OUT = 420;
/** A small square of the place or of its surroundings: its color, and how much fine detail it has at three scales. */
interface Square { readonly x: number; readonly y: number; readonly color: readonly [number, number, number]; readonly fine: readonly [number, number, number]; readonly busy: number }
interface Squares { readonly inside: readonly Square[]; readonly out: readonly Square[] }

function squaresOf({ w, h, now, mark, fullLight }: Near, every: number): Squares {
  const wide = Math.floor(w / SQUARE), high = Math.floor(h / SQUARE), into: number[] = [], beside: number[] = [];
  for (let cy = 1; cy < high - 1; cy += 1) for (let cx = 1; cx < wide - 1; cx += 1) {
    const from = cy * SQUARE * w + cx * SQUARE;
    if (Number.isNaN(now[from * 3]!) || Number.isNaN(now[(from + (SQUARE - 1) * (w + 1)) * 3]!)) continue;
    let sum = 0;
    for (let v = 0; v < SQUARE; v += 1) for (let u = 0; u < SQUARE; u += 1) sum += mark[from + v * w + u]!;
    if (sum >= 0.6 * SQUARE * SQUARE) into.push(from); else if (!sum) beside.push(from);
  }
  // A square with four pixels more on every side: so far its neighbors at the coarsest scale reach.
  const side = SQUARE * every, all = side + 8, lights = new Float32Array(all * all);
  const square = (from: number): Square => {
    const x0 = from % w, y0 = Math.floor(from / w), color: [number, number, number] = [0, 0, 0], fine: [number, number, number] = [0, 0, 0];
    fullLight(x0 * every - 4, y0 * every - 4, all, lights);
    for (let v = 0; v < SQUARE; v += 1) for (let u = 0; u < SQUARE; u += 1) for (let c = 0; c < 3; c += 1) color[c]! += now[(from + v * w + u) * 3 + c]! / SQUARE / SQUARE;
    for (let level = 0; level < 3; level += 1) {
      const r = 1 << level, jump = Math.max(r, every), box = (x: number, y: number): number => { let sum = 0; for (let v = 0; v < r; v += 1) for (let u = 0; u < r; u += 1) sum += lights[(y + v) * all + x + u]!; return sum / r / r; };
      let sum = 0, n = 0;
      for (let y = 4; y + r <= side + 4; y += jump) for (let x = 4; x + r <= side + 4; x += jump) { sum += Math.abs(box(x, y) - (box(x - r, y) + box(x + r, y) + box(x, y - r) + box(x, y + r)) / 4); n += 1; }
      fine[level] = sum / n;
    }
    return { x: x0 + SQUARE / 2, y: y0 + SQUARE / 2, color, fine: fine.map((v) => Math.log(v + 0.0025)) as unknown as [number, number, number], busy: fine[0] + fine[1] + fine[2] };
  };
  return { inside: some(into, MOST_IN).map(square), out: some(beside, MOST_OUT).map(square) };
}

/** At most so many of a list, from all over it. */
const some = (list: readonly number[], most: number): number[] => { const step = list.length / most; return step <= 1 ? [...list] : Array.from({ length: most }, (_, i) => list[Math.floor((i + ((i * 7) % 10) / 10) * step)]!); };

/** How much the surroundings hide a trace: 1 on a plain wall, 2 and more in fur or leaves. The nearest count most. */
const hiddenAt = (out: readonly Square[]) => (x: number, y: number): number => {
  let all = 0, busy = 0;
  for (const one of out) { const share = 1 / ((one.x - x) ** 2 + (one.y - y) ** 2 + 30) ** 2; all += share; busy += one.busy * share; }
  return 1 + (all > 0 ? busy / all : 0) / HIDES;
};

/** Squares of the place, too smooth or too crisp or of another color, for which there is none like them around it. */
function strangeSquares({ inside, out }: Squares): Mark[] {
  if (out.length < 6) return [];
  const third = (a: Square): number => {
    let one = Infinity, two = Infinity, three = Infinity;
    for (const b of out) {
      if (b === a) continue;
      const d = Math.hypot(a.color[0] - b.color[0], a.color[1] - b.color[1], a.color[2] - b.color[2]) / 0.03 + (Math.abs(a.fine[0] - b.fine[0]) + Math.abs(a.fine[1] - b.fine[1]) + Math.abs(a.fine[2] - b.fine[2])) / 1.2 + Math.hypot(a.x - b.x, a.y - b.y) / 400;
      if (d < one) { three = two; two = one; one = d; } else if (d < two) { three = two; two = d; } else if (d < three) three = d;
    }
    return three;
  };
  const step = Math.ceil(out.length / 90), habit = out.filter((_, i) => i % step === 0).map(third).sort((a, b) => a - b), usual = habit[Math.floor(habit.length * 0.75)]!;
  return inside.map((a) => [a.x, a.y, Math.max(0, third(a) - usual)] as const);
}

const PIECE = 6, PIECES_IN = 160, PIECES_OUT = 1000;

/**
 * Pieces of the place, a few samples wide, that look like nothing around it: a torn edge, a line that ends in the
 * middle. And those that lie beside it once more, where the piece itself is nothing common there.
 */
function strangePieces({ w, h, now, mark }: Near, every: number, hidden: (x: number, y: number) => number, found: Record<Look, Mark[]>): void {
  const sw = Math.floor(w / every), sh = Math.floor(h / every), small = new Float32Array(sw * sh * 3), within = new Uint8Array(sw * sh), row = PIECE * 3;
  for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
    // Far from the place nothing was read.
    if (Number.isNaN(now[(y * every * w + x * every) * 3]!) || Number.isNaN(now[(((y + 1) * every - 1) * w + (x + 1) * every - 1) * 3]!)) { within[y * sw + x] = 3; continue; }
    let a = 0, b = 0, c = 0, own = 0;
    for (let v = y * every; v < (y + 1) * every; v += 1) for (let u = x * every; u < (x + 1) * every; u += 1) { const p = v * w + u; a += now[p * 3]!; b += now[p * 3 + 1]!; c += now[p * 3 + 2]!; own += mark[p]!; }
    const i = y * sw + x, n = every * every;
    small[i * 3] = a / n; small[i * 3 + 1] = b / n; small[i * 3 + 2] = c / n;
    within[i] = own * 2 > n ? 2 : own > 0 ? 1 : 0;
  }
  const into: number[] = [], out: number[] = [], free = new Uint8Array(sw * sh);
  for (let y = 0; y + PIECE <= sh; y += 1) for (let x = 0; x + PIECE <= sw; x += 1) {
    const i = y * sw + x;
    if (within[i] === 3) continue;
    let own = 0, unread = false;
    for (let v = 0; v < PIECE && !unread; v += 1) for (let u = 0; u < PIECE; u += 1) { const one = within[i + v * sw + u]!; if (one === 3) { unread = true; break; } own += one; }
    if (unread) continue;
    if (within[i + (PIECE >> 1) * (sw + 1)] === 2) into.push(i); else if (!own) { out.push(i); free[i] = 1; }
  }
  if (out.length < 30 || !into.length) return;
  const mean = (i: number, c: number): number => { let sum = 0; for (let v = 0; v < PIECE; v += 1) for (let u = 0; u < PIECE; u += 1) sum += small[(i + v * sw + u) * 3 + c]!; return sum / PIECE; };
  const from = some(out, PIECES_OUT), means = new Float32Array(from.length * 3);
  from.forEach((i, k) => { for (let c = 0; c < 3; c += 1) means[k * 3 + c] = mean(i, c); });
  const apart = (i: number, j: number, most: number): number => { let sum = 0; for (let v = 0; v < PIECE && sum < most; v += 1) for (let p = (i + v * sw) * 3, q = (j + v * sw) * 3, end = p + row; p < end; p += 1, q += 1) sum += (small[p]! - small[q]!) ** 2; return sum; };
  const touch = (i: number, j: number): boolean => Math.abs(i % sw - j % sw) < PIECE - 1 && Math.abs(Math.floor(i / sw) - Math.floor(j / sw)) < PIECE - 1;
  /** The piece outside most like the one at `i`, which neither touches it nor the one at `but`. */
  const nearest = (i: number, but = i): readonly [far: number, at: number] => {
    const a = mean(i, 0), b = mean(i, 1), c = mean(i, 2);
    let best = Infinity, at = -1;
    for (let k = 0; k < from.length; k += 1) {
      // The means alone tell that most of them are further off than the best so far.
      if ((a - means[k * 3]!) ** 2 + (b - means[k * 3 + 1]!) ** 2 + (c - means[k * 3 + 2]!) ** 2 >= best) continue;
      const j = from[k]!;
      if (touch(i, j) || touch(but, j)) continue;
      const sum = apart(i, j, best);
      if (sum < best) { best = sum; at = j; }
    }
    // Only some pieces were asked: the best one's neighbors may fit better still.
    for (let better = at >= 0, rounds = 0; better && rounds < 8; rounds += 1) {
      better = false;
      for (const j of [at - 1, at + 1, at - sw, at + sw]) if (j >= 0 && free[j] && !touch(i, j) && !touch(but, j)) { const sum = apart(i, j, best); if (sum < best) { best = sum; at = j; better = true; } }
    }
    return [Math.sqrt(best) / PIECE, at];
  };
  const habit = some(out, 50).map((i) => nearest(i)[0]).sort((a, b) => a - b), usual = habit[Math.floor(habit.length * 0.8)]!;
  for (const i of some(into, PIECES_IN)) {
    const x = (i % sw + PIECE / 2) * every, y = (Math.floor(i / sw) + PIECE / 2) * every, [far, at] = nearest(i), seen = 100 / hidden(x, y);
    found.torn.push([x, y, Math.max(0, far - usual) * seen]);
    // Hardly any difference between the two, and a large one to everything else.
    const alone = at >= 0 && far < Math.max(0.006, usual * 0.5) ? nearest(at, i)[0] : 0;
    found.twice.push([x, y, alone > 4 * far ? Math.max(0, alone - 1.5 * usual - 0.012) * seen : 0]);
  }
}

const SPOT = 22, MOST_SPOTS = 5, FAINT = 1.2;

/** The places where the most shows, one beside the other and not one on the other. */
function spotsOf(found: Record<Look, Mark[]>, area: HandRect, every: number): Trace[] {
  const fields = new Map<string, { x: number; y: number; n: number; sum: number; look: Look }>();
  for (const look of LOOKS) for (const [x, y, strength] of found[look]) {
    if (!(strength > 0)) continue;
    const key = `${look} ${Math.floor(x / SPOT)} ${Math.floor(y / SPOT)}`, field = fields.get(key) ?? { x: 0, y: 0, n: 0, sum: 0, look };
    field.x += x * strength; field.y += y * strength; field.sum += strength; field.n += 1;
    fields.set(key, field);
  }
  const spots: Trace[] = [], size = SPOT * every;
  const strong = [...fields.values()].map(({ x, y, n, sum, look }) => ({ x: x / sum, y: y / sum, look, strength: WEIGHT[look] * sum / Math.max(3, n) })).filter((one) => one.strength >= FAINT).sort((a, b) => b.strength - a.strength);
  for (const { x, y, look, strength } of strong) {
    const at = { x: area.x + x * every, y: area.y + y * every };
    if (spots.length < MOST_SPOTS && spots.every((one) => Math.hypot(one.x - at.x, one.y - at.y) >= size)) spots.push({ kind: look === 'torn' ? 'line' : look, ...at, size, strength });
  }
  return spots;
}
