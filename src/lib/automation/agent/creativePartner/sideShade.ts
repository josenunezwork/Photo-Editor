import { LINEAR } from './photoStatistics';
import { placeEdge, stripsAlong, type Strip } from './shadeEdgeLine';

type Photo = Readonly<{ data: ArrayLike<number>; width: number; height: number }>;
/** Lets the window breathe between two parts of the search. */
type Pause = () => Promise<void>;
export interface SideShade {
  readonly side: 'left' | 'right';
  /** The light that is missing in full shade, in stops. */
  readonly stops: number;
  /** So clear that nobody has to name the shade: a photo that is good as it is never looks like this. */
  readonly sure: boolean;
  /** For a hard edge, which the small sample cannot place: the narrow strips of a photo of this size that show it, and the shade with its edge where they do, or null. */
  readonly closer: ((width: number, height: number) => Readonly<{ strips: readonly Strip[]; placed(pixels: readonly Photo[]): SideShade | null }>) | null;
  /** What an exposure of `full` stops has to count at each place of a photo of this size: 255 is in full. */
  mask(width: number, height: number, full: number): Uint8Array;
}

/** Where the shade's edge is looked for in the middle of the photo and where it may lie in the end, in widths; how far it may lean over the whole height, and bow. */
const MIDDLE = [0.28, 0.72] as const, EDGES = [0.22, 0.78] as const, LEAN = 0.5, BOW = 0.24;
/** Below this the step may as well be the things themselves; a wrong side made brighter is worse than shadows lifted a little. */
const LEAST_STOPS = 0.85, MOST_STOPS = 2.6;
/** The brightest things a side may lose, and what the measure may be off by, before its light no longer fits under white. */
const GLINTS = 0.02, SPARE_STOPS = 0.15;
/** From so many first guesses the closest one is looked for: a thing in the photo can look like an edge at first. */
const STARTS = 4;
/** The widest passage, in widths, and by which share it may be softer at one end and harder at the other, as a shadow is farther from what throws it: what runs into these limits is no shade's edge. */
const SOFTEST = 0.065, FANS = 0.9;
/** The longest side of the picture on which the edge is looked for. */
const SMALL = 256;
/** So much of the passage has to look as a shade's edge does. Where a face or a pattern crosses it, less does if the shade explains the photo this much better, for each row. */
const LEAST_AGREED = 0.38, CLEARLY_BETTER = 0.5;
/** What nobody has named has to be clearer. And an edge that is harder than this at one end, in columns of the sample, is placed on the photo itself. */
const SURE_AGREED = 0.5, SURE_BETTER = 1.3, HARD = 2;
/** The light ends this many columns early, for a trace of shade is natural and a streak of light is not, and earlier still in a part whose ground would show a crest. */
const EARLY = [0.5, 0.75, 1, 1.35, 1.9, 2.6] as const, CREST_STOPS = 0.025, PARTS = 8;

/** The middle line of a shade's edge in columns, how soft it is, and how deep the shade is in stops (below 0: the right side lies in shade). */
type Edge = Readonly<{ at: number; lean: number; bow: number; soft: number; fan: number; stops: number }>;
const lineAt = (edge: Pick<Edge, 'at' | 'lean' | 'bow'>, v: number): number => edge.at + edge.lean * (v - 0.5) + edge.bow * (4 * (v - 0.5) ** 2 - 1 / 3);
const softAt = (edge: Edge, v: number): number => Math.max(0.4, edge.soft * (1 + edge.fan * (2 * v - 1)));

const hardestOf = (edge: Edge): number => Math.min(softAt(edge, 0), softAt(edge, 1));

/** The share of a round, even light that is no longer hidden, from 4 widths before the edge to 4 behind it. */
const SPAN = 4, FINE = 32;
const UNCOVERED = (() => {
  const bell = Float64Array.from({ length: 2 * SPAN * FINE + 1 }, (_, i) => Math.exp(-((i / FINE - SPAN) ** 2) / 2));
  let sum = 0;
  const sums = bell.map((value, i) => i ? sum += (value + bell[i - 1]!) / 2 : 0);
  return sums.map(value => value / sum);
})();
/** The light at each place across the edge, in stops: 0 in full light, `-stops` in full shade. */
function profileOf(stops: number): Float64Array {
  const left = 2 ** -Math.abs(stops), table = UNCOVERED.map(value => Math.log2(left + (1 - left) * value));
  return stops < 0 ? table.reverse() : table;
}
const read = (table: Float64Array, z: number): number => {
  const at = Math.max(0, Math.min(2 * SPAN * FINE - 1e-6, (z + SPAN) * FINE)), low = Math.floor(at);
  return table[low]! + (table[low + 1]! - table[low]!) * (at - low);
};

type Light = Readonly<{ stops: Float32Array; width: number; height: number }>;
/** A hard edge lies between two columns, where no curve can be laid through it: along the rows made this soft, in columns, it is found as a soft one is. */
const SOFTENED = 1.2, BESIDE = 4;
const BELL = (() => { const bell = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(d => Math.exp(-((d / SOFTENED) ** 2) / 2)), sum = bell.reduce((a, b) => a + b); return bell.map(share => share / sum); })();
/** The light at each place in stops, on the mean of `by` times `by` pixels: finer than one pixel's 256 steps. */
function lightOf({ data, width, height }: Photo, by: number, softened: boolean): Light {
  const w = Math.floor(width / by), h = Math.floor(height / by), stops = new Float32Array(w * h);
  for (let y = 0; y < h * by; y++) for (let x = 0; x < w * by; x++) {
    const at = (y * width + x) * 4;
    stops[Math.floor(y / by) * w + Math.floor(x / by)]! += 0.2126 * LINEAR[data[at]!]! + 0.7152 * LINEAR[data[at + 1]!]! + 0.0722 * LINEAR[data[at + 2]!]!;
  }
  if (softened) for (let y = 0, row = new Float32Array(w); y < h; y++) {
    row.set(stops.subarray(y * w, (y + 1) * w));
    for (let x = 0; x < w; x++) stops[y * w + x] = BELL.reduce((sum, share, i) => sum + share * row[Math.max(0, Math.min(w - 1, x + i - 4))]!, 0);
  }
  for (let i = 0; i < stops.length; i++) stops[i] = Math.log2(0.0005 + stops[i]! / by ** 2);
  return { stops, width: w, height: h };
}

/** Every row's change of light from one side of a pixel to the other. What is all but black tells nothing. */
function changes({ stops: light, width, height }: Light): Float32Array {
  const out = new Float32Array(width * height).fill(NaN);
  for (let y = 0; y < height; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (light[i - 1]! > -8 && light[i + 1]! > -8) out[i] = light[i + 1]! - light[i - 1]!;
  }
  return out;
}

/** First guesses: along which leaning, bowing line do most rows change by the same step at the same place? */
function firstGuesses(steps: Float32Array, width: number, height: number): Edge[] {
  const found: { clear: number; edge: Edge }[] = [];
  const every = Math.max(1, Math.round(height / 48)), used = Math.floor((height - 1) / every) + 1, wide = 2;
  const one = new Float32Array(used), near = Math.max(1, Math.round(width * 0.03 / wide)), columns = Math.floor(width / wide), middles = new Float32Array(columns);
  for (let b = -2; b <= 2; b++) for (let l = -10; l <= 10; l++) {
    const line = { at: 0, lean: l / 10 * LEAN * width, bow: b / 2 * BOW * width };
    const shifts = Array.from({ length: used }, (_, i) => Math.round(lineAt(line, (i * every + 0.5) / height)));
    for (let c = 0; c < columns; c++) {
      let seen = 0;
      for (let i = 0; i < used; i++) {
        const x = c * wide + shifts[i]!, value = x > 0 && x < width - 1 ? steps[i * every * width + x]! : NaN;
        if (!Number.isNaN(value)) one[seen++] = value;
      }
      middles[c] = seen > used / 2 ? one.subarray(0, seen).sort()[seen >> 1]! : 0;
    }
    let clear = 0, best: Edge | null = null;
    for (let c = Math.ceil(width * MIDDLE[0] / wide); c <= width * MIDDLE[1] / wide; c++) {
      let sum = 0, squares = 0;
      for (let i = Math.max(0, c - near); i <= Math.min(columns - 1, c + near); i++) { sum += middles[i]!; squares += middles[i]! ** 2; }
      if (squares > clear && Math.abs(sum) > 0.25) { clear = squares; best = { ...line, at: c * wide, soft: width * 0.02, fan: 0, stops: Math.max(-MOST_STOPS, Math.min(MOST_STOPS, sum * 1.2)) }; }
    }
    if (best) found.push({ clear, edge: best });
  }
  // Things that fill most rows can hide the edge from that; how well a plain shade explains the ground beside them finds it too.
  const plain: { clear: number; edge: Edge }[] = [];
  for (let at = MIDDLE[0]; at <= MIDDLE[1]; at += 0.04) for (let lean = -0.45; lean <= 0.46; lean += 0.15) for (const stops of [-1.7, 1.7]) {
    const edge = { at: at * width, lean: lean * width, bow: 0, soft: width * 0.025, fan: 0, stops };
    plain.push({ clear: -misfit(steps, width, height, edge, 0.12, every), edge });
  }
  const chosen: Edge[] = [];
  for (const list of [found, plain]) {
    let left = STARTS;
    for (const { edge } of list.sort((a, b) => b.clear - a.clear)) {
      if (left && chosen.every(other => Math.sign(other.stops) !== Math.sign(edge.stops) || Math.abs(other.at - edge.at) + Math.abs(other.lean - edge.lean) / 2 + Math.abs(other.bow - edge.bow) / 2 > width * 0.06)) { chosen.push(edge); left--; }
    }
  }
  return chosen;
}

/**
 * How much better the photo's changes of light are explained with this edge than without it (below 0). A place that fits
 * counts in full and one that does not hardly at all: so the even ground beside the things decides, not the things.
 */
function misfit(steps: Float32Array, width: number, height: number, edge: Edge, near: number, every: number): number {
  const profile = profileOf(edge.stops);
  let sum = 0;
  for (let y = every >> 1; y < height; y += every) {
    const v = (y + 0.5) / height, line = lineAt(edge, v), soft = softAt(edge, v), row = y * width;
    for (let x = Math.max(1, Math.ceil(line - SPAN * soft)), to = Math.min(width - 2, line + SPAN * soft); x <= to; x++) {
      const seen = steps[row + x]!;
      if (Number.isNaN(seen)) continue;
      const without = (seen / near) ** 2, rest = ((seen - read(profile, (x + 1 - line) / soft) + read(profile, (x - 1 - line) / soft)) / near) ** 2;
      sum += rest / (1 + rest) - without / (1 + without);
    }
  }
  // An edge that stays equally soft is the likelier one, where the photo tells little about it.
  return sum * (1 - 0.03 * edge.fan ** 2);
}

function fitted(steps: Float32Array, width: number, height: number, guess: Edge, passes: readonly (readonly [near: number, largest: number, rounds: number])[]): Edge {
  let edge = guess;
  const moves: Edge = { at: width * 0.02, lean: width * 0.05, bow: width * 0.04, soft: 0.5, fan: 0.25, stops: 0.3 };
  const names = Object.keys(moves) as (keyof Edge)[];
  for (const [near, largest, rounds] of passes) {
    const every = Math.max(1, Math.round(height / (near > 0.1 ? 60 : 90)));
    let least = misfit(steps, width, height, edge, near, every), size: number = largest;
    for (let round = 0; round < rounds; round++) {
      let moved = false;
      for (const name of names) for (const way of [size, -size]) {
        const next = { ...edge, [name]: name === 'soft' ? edge.soft * 2 ** (moves.soft * way) : edge[name] + moves[name] * way };
        if (next.soft < 0.4 || next.soft > width * SOFTEST || Math.abs(next.fan) > FANS || Math.abs(next.stops) > 3.2 || Math.abs(next.stops) < 0.2) continue;
        const value = misfit(steps, width, height, next, near, every);
        if (value < least) { least = value; edge = next; moved = true; break; }
      }
      if (!moved || round % 2) size /= 2;
    }
  }
  return edge;
}

/** How deep a hard shade is where the ground goes on across its edge: most rows say the same there. A search step by step stops halfway, for its passage is as narrow as the steps. */
function deepened({ stops: light, width, height }: Light, edge: Edge): Edge {
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    const x = Math.round(lineAt(edge, (y + 0.5) / height)), from = y * width + x;
    if (x >= BESIDE && x < width - BESIDE) rows.push(light[from + BESIDE]! - light[from - BESIDE]!);
  }
  const middle = rows.sort((a, b) => a - b)[rows.length >> 1] ?? 0;
  return { ...edge, soft: SOFTENED * 1.1, fan: 0, stops: Math.max(-3, Math.min(3, middle)) };
}

/** How much of the passage changes as the edge says it does, 1 is all of it. */
function agreement(steps: Float32Array, width: number, height: number, edge: Edge): number {
  const profile = profileOf(edge.stops);
  let seen = 0, agreed = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height, line = lineAt(edge, v), soft = softAt(edge, v);
    for (let x = Math.max(1, Math.ceil(line - 2 * soft)), to = Math.min(width - 2, line + 2 * soft); x <= to; x++) {
      const wanted = read(profile, (x + 1 - line) / soft) - read(profile, (x - 1 - line) / soft), weight = Math.abs(wanted);
      seen += weight;
      if (Math.abs(steps[y * width + x]! - wanted) < 0.05 + weight * 0.35) agreed += weight;
    }
  }
  return agreed / seen;
}

/** One part of the edge as it would be after the mending: the ground before and behind it, and how far the passage stands out over both. Null where the ground is not even. */
function mendedPart({ stops: light, width, height }: Light, edge: Edge, part: number, early: number): Readonly<{ before: number; after: number; crest: number }> | null {
  const profile = profileOf(edge.stops), from = Math.floor(part * height / PARTS), to = Math.floor((part + 1) * height / PARTS), one = new Float32Array(to - from);
  const far = Math.ceil(2.5 * softAt(edge, (part + 0.5) / PARTS)) + 4;
  const mended = Array.from({ length: 2 * far + 1 }, (_, d) => {
    let seen = 0;
    for (let y = from; y < to; y++) {
      const v = (y + 0.5) / height, line = lineAt(edge, v), x = Math.round(line) + d - far;
      if (x >= 0 && x < width) one[seen++] = light[y * width + x]! - read(profile, (x - line + early * Math.sign(edge.stops)) / softAt(edge, v));
    }
    return seen ? one.subarray(0, seen).sort()[seen >> 1]! : NaN;
  });
  const sides = [mended.slice(0, 4), mended.slice(-4)] as const;
  // Beside a thing its own colors would pass for a crest.
  if (!sides.every(side => Math.max(...side) - Math.min(...side) < 0.12)) return null;
  const [before, after] = sides.map(side => side.reduce((sum, value) => sum + value, 0) / side.length) as [number, number];
  if (Math.abs(before - after) > 0.6) return null;
  return { before, after, crest: Math.max(...mended.slice(4, -4).map((value, i) => (value + mended[i + 3]! + mended[i + 5]!) / 3)) - Math.max(before, after) };
}

/** The even ground on both sides of the edge has the last word on how much light is missing, where most of its parts say the same. */
function evenedOut(light: Light, edge: Edge): Edge {
  const left = Array.from({ length: PARTS }, (_, part) => mendedPart(light, edge, part, 0)).flatMap(seen => seen ? [(seen.after - seen.before) * Math.sign(edge.stops)] : []).sort((a, b) => a - b);
  const middle = left[left.length >> 1]!;
  return left.length >= 3 && left.filter(value => Math.abs(value - middle) < 0.12).length > left.length / 2 ? { ...edge, stops: edge.stops + middle * Math.sign(edge.stops) } : edge;
}

/** For each part of the edge from top to bottom, how many columns early the light has to end so that the mended ground shows no crest. */
const earlyEnds = (light: Light, edge: Edge): readonly number[] => Array.from({ length: PARTS }, (_, part) =>
  EARLY.find(early => !((mendedPart(light, edge, part, early)?.crest ?? 0) > CREST_STOPS)) ?? EARLY[EARLY.length - 1]!);

/** How many stops brighter the part in full shade can get before more than its glints turn plain white. */
function stopsToWhite({ data, width, height }: Photo, edge: Edge): number {
  const counts = new Uint32Array(256);
  let seen = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height, line = lineAt(edge, v), soft = softAt(edge, v);
    for (let x = edge.stops > 0 ? 0 : Math.max(0, Math.ceil(line + 2 * soft)), to = edge.stops > 0 ? Math.min(width, line - 2 * soft) : width; x < to; x++) {
      const at = (y * width + x) * 4;
      counts[Math.max(data[at]!, data[at + 1]!, data[at + 2]!)]!++; seen++;
    }
  }
  let level = 255;
  for (let above = counts[255]!; level > 1 && above < seen * GLINTS; above += counts[level]!) level--;
  return -Math.log2(LINEAR[level]!);
}

const enlarged = (edge: Edge, by: number): Edge => ({ ...edge, at: (edge.at + 0.5) * by - 0.5, lean: edge.lean * by, bow: edge.bow * by, soft: edge.soft * by });

/** The edge of a shade that explains the photo, on the light it was measured on. Null when none does. */
async function edgeIn(photo: Photo, softened: boolean, pause: Pause): Promise<Readonly<{ light: Light; edge: Edge; agreed: number; better: number }> | null> {
  // Found on a small picture, where the noise is gone, then measured on the large one: a hard edge is placed as finely as it is seen.
  // The edge of a thing can pass for a hard one, so that has to explain the photo as well.
  const agreedOn = (alike: boolean, explained: boolean) => softened ? alike && explained : alike || explained;
  const by = Math.max(1, Math.round(Math.max(photo.width, photo.height) / SMALL)), small = lightOf(photo, by, softened), rough = changes(small);
  await pause();
  const all: Edge[] = [];
  for (const guess of firstGuesses(rough, small.width, small.height)) {
    await pause();
    const first = fitted(rough, small.width, small.height, guess, [[0.12, 1, 6], [0.06, 0.4, 7]]);
    all.push(softened ? fitted(rough, small.width, small.height, deepened(small, first), [[0.12, 0.4, 5], [0.06, 0.2, 7]]) : first);
  }
  const fits = all
    .filter(fit => fit.soft < small.width * SOFTEST * 0.95 && fit.at > small.width * EDGES[0] && fit.at < small.width * EDGES[1] && Math.abs(fit.stops) >= LEAST_STOPS
      && agreedOn(agreement(rough, small.width, small.height, fit) >= LEAST_AGREED, misfit(rough, small.width, small.height, fit, 0.06, 2) < -CLEARLY_BETTER * small.height)
        && Math.abs(fit.stops) <= stopsToWhite(photo, enlarged(fit, by)) + SPARE_STOPS);
  if (!fits.length) return null;
  const errors = fits.map(fit => misfit(rough, small.width, small.height, fit, 0.06, 2)), found = enlarged(fits[errors.indexOf(Math.min(...errors))]!, by);
  await pause();
  const light = by > 1 ? lightOf(photo, 1, softened) : small;
  const best = fits[errors.indexOf(Math.min(...errors))]!, sure = { agreed: agreement(rough, small.width, small.height, best), better: -Math.min(...errors) / small.height };
  if (by === 1) return { light, ...sure, edge: evenedOut(light, found) };
  return { light, ...sure, edge: evenedOut(light, fitted(changes(light), light.width, light.height, softened ? deepened(light, found) : found, [[0.05, 0.4, 7]])) };
}

/**
 * Which side of the photo lies in shade, how much of the light is missing there, and how the shade runs out: its edge may
 * lean, bow and get softer along its way, and all of it is read on every row at once. A side that would turn white with
 * that much more light is not in shade; it only holds darker things.
 */
export async function sideInShade(photo: Photo, pause: Pause = async () => {}): Promise<SideShade | null> {
  const plain = await edgeIn(photo, false, pause), hard = plain && hardestOf(plain.edge) > HARD * 2 ? null : await edgeIn(photo, true, pause);
  // Read right beside a soft edge, the ground still lies in half shade: a hard edge that finds less light missing is that.
  const found = !plain || hard && hard.better > plain.better && Math.abs(hard.edge.stops) > Math.abs(plain.edge.stops) - 0.2 && Math.sqrt(Math.max(0, hardestOf(hard.edge) ** 2 - SOFTENED ** 2)) < HARD ? hard : plain, soft = found === plain;
  if (!found) return null;
  const { light, edge } = found, { width } = light, way = Math.sign(edge.stops), white = stopsToWhite(photo, edge) + SPARE_STOPS;
  const givenOf = (stops: number): number => Math.min(MOST_STOPS, Math.abs(stops), white);
  /** The light that every place gets, from the middle line and the softness of the edge in pixels of the photo as it is lit. */
  const lit = (stops: number, line: (v: number, w: number) => number, soft: (v: number, w: number) => number): SideShade['mask'] => (w, h, full) => {
    const out = new Uint8Array(w * h), most = 2 ** full - 1, share = givenOf(stops) / Math.abs(stops);
    const table = Uint8Array.from(profileOf(stops), light => Math.min(255, Math.floor((2 ** (-light * share) - 1) / most * 255)));
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h, middle = line(v, w), wide = soft(v, w);
      const from = Math.max(0, Math.min(w, Math.ceil(middle - SPAN * wide))), to = Math.max(from, Math.min(w, Math.floor(middle + SPAN * wide)));
      out.fill(table[0]!, y * w, y * w + from);
      for (let x = from; x < to; x++) out[y * w + x] = table[Math.round(((x - middle) / wide + SPAN) * FINE)]!;
      out.fill(table[table.length - 1]!, y * w + to, (y + 1) * w);
    }
    return out;
  };
  const early = earlyEnds(light, edge);
  const shade: SideShade = {
    side: edge.stops > 0 ? 'left' : 'right', stops: givenOf(edge.stops), sure: found.agreed >= SURE_AGREED && found.better >= CLEARLY_BETTER || found.better >= SURE_BETTER, closer: null,
    mask: lit(edge.stops, (v, w) => {
      const part = Math.max(0, Math.min(PARTS - 1, v * PARTS - 0.5)), upper = Math.floor(part), lower = Math.min(PARTS - 1, upper + 1);
      const ends = early[upper]! + (early[lower]! - early[upper]!) * (part - upper);
      return (lineAt(edge, v) + 0.5 - ends * way) * w / width - 0.5;
    }, (v, w) => softAt(edge, v) * w / width),
  };
  const real = (v: number): number => Math.sqrt(Math.max(0, softAt(edge, v) ** 2 - (soft ? 0 : SOFTENED ** 2)));
  if (Math.min(real(0), real(1)) > HARD) return shade;
  return { ...shade, closer(w, h) {
    const column = w / width, profile = profileOf(edge.stops), rough = { column, line: (v: number) => (lineAt(edge, v) + 0.5) * column - 0.5, soft: (v: number) => real(v) * column, light: (z: number) => read(profile, z) };
    const strips = stripsAlong(rough, w, h);
    return { strips, placed(pixels) {
      const placed = placeEdge(rough, strips, pixels, h);
      if (!placed) return null;
      const stops = Math.abs(placed.stops - edge.stops) < 0.4 ? placed.stops : edge.stops;
      return { ...shade, closer: null, stops: givenOf(stops), mask: lit(stops, (v, to) => (placed.line(v) + 0.5) * to / w - 0.5, (v, to) => Math.max(0.4, placed.soft(v) * to / w)) };
    } };
  } };
}
