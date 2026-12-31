/**
 * Ground that goes on past the edge of a photo. Its light goes on as it fell, a line that runs straight out of the photo (the back edge of a table) runs on,
 * and its grain is laid anew from pieces of the photo's own ground, so that no strip comes twice. Known as texture bombing with blending that keeps the
 * contrast (Heitz and Neyret, 2018), here for the grain alone. What is no ground is told by `endsAt` beforehand; nothing is painted over it.
 */
import type { Picture } from './pictures';

export type Side = 'left' | 'top' | 'right' | 'bottom';
export const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];
type Pixels = Pick<Picture, 'data' | 'height' | 'width'>;

/** The strip at an edge is read in so many slices one behind the other, each so deep as a share of the photo, in pixels at least and at most. */
const SLICES = 5, SLICE = 1 / 90, THIN = 4, THICK = 24;
/** A line may lean so much, sideways for each pixel outward. */
const LEANS = 0.5;
/** What is left between the slices, of 255, once light and lean are taken out: from here on it is a thing. More on ground that is rough itself. */
const OTHER = 9, ROUGH_TIMES = 1.1;
/** A soft shadow or a patch of light changes over a wider stretch, and may go on by so much more. */
const SOFT_TIMES = 3.2, THREAD = 0.012, THREAD_TIMES = 3;
/** A line or a fold is told from light by a step of this much. */
const LINE = 10, FAINT = 3, PLAIN = 20, STRAIGHT = 0.05, SHARP = 14, HARD = 40, /** A cord alone does not matter. */ FEW = 0.05;
/** Light goes on falling by this share at most, and rises by less, so that nothing turns blank. */
const DARKER = 0.12, BRIGHTER = 0.02;
/** The rim is no deeper than this share, and so much darker or lighter than what lies behind it. */
const RIM = 0.015, RIM_STEP = 3, /** An uneven rim shows in the mean alone, which a few places far off must not move. */ RIM_MEAN = 1.2, FAR_OFF = 24;
/** Pieces of grain, as many pixels wide at most, and how many places they are taken from. */
const PIECE = 96, PLACES = 72;
/** What runs along the edge and is wider than so many pixels to both sides is a cloud or a fold and no thread: as grain it would come back in every row of pieces, as stripes. */
const THREADS = 5;

/** `along` steps along the edge, `inward` away from it; `edge` is the first pixel. */
const strideOf = ({ height, width }: Pixels, side: Side): { readonly along: number; readonly inward: number; readonly edge: number; readonly long: number; readonly deep: number } => (side === 'left' ? { along: width, inward: 1, edge: 0, long: height, deep: width }
  : side === 'right' ? { along: width, inward: -1, edge: width - 1, long: height, deep: width } : side === 'top' ? { along: 1, inward: width, edge: 0, long: width, deep: height } : { along: 1, inward: -width, edge: (height - 1) * width, long: width, deep: height });

/** Means over `radius` to both sides. */
function smoothed(values: Float32Array, radius: number): Float32Array {
  const out = new Float32Array(values.length), last = values.length - 1, at = (n: number): number => values[Math.min(last, Math.max(0, n))]!;
  let sum = 0;
  for (let n = -radius; n <= radius; n += 1) sum += at(n);
  for (let n = 0; n <= last; n += 1) { out[n] = sum / (2 * radius + 1); sum += at(n + radius + 1) - at(n - radius); }
  return out;
}
const read = (values: Float32Array, at: number): number => { const low = Math.min(values.length - 1, Math.max(0, Math.floor(at))), high = Math.min(values.length - 1, low + 1); return values[low]! + (values[high]! - values[low]!) * Math.min(1, Math.max(0, at - low)); };

interface Edge {
  readonly thick: number;
  /** For each slice the three colors along the edge. */ readonly slices: readonly (readonly Float32Array[])[];
  /** How far a line goes sideways for each pixel outward. */ readonly lean: Float32Array;
  /** The light in the first slice as a share of the last, by the pixel. */ readonly fall: Float32Array;
  /** How far the ground goes apart by itself, of 255. */ readonly rough: number;
}

/** `bare`: so many pixels inward nothing stands, where that is known. */
export function readEdge(photo: Pixels, side: Side, bare: number): Edge {
  const { along, deep, edge, inward, long } = strideOf(photo, side), { data } = photo, thick = Math.max(1, Math.min(Math.floor(deep / 3 / SLICES), bare >= 1 ? Math.max(1, Math.floor(bare / SLICES)) : Infinity, Math.max(THIN, Math.min(THICK, Math.round(Math.max(photo.width, photo.height) * SLICE)))));
  let apart = 0;
  const slices = Array.from({ length: SLICES }, (_, k) => [0, 1, 2].map((c) => {
    const line = new Float32Array(long);
    for (let d = k * thick; d < (k + 1) * thick; d += 1) for (let i = 0, p = (edge + d * inward) * 4 + c; i < long; i += 1, p += along * 4) line[i]! += data[p]! / thick;
    return line;
  }));
  // The middle of all distances: things at the edge do not count.
  const off: number[] = [], step = Math.max(1, Math.floor(long / 400));
  for (let i = 0; i < long; i += step) { let sum = 0; for (let d = 0; d < thick; d += 1) sum += Math.abs(data[(edge + d * inward + i * along) * 4 + 1]! - slices[0]![1]![i]!); off.push(sum / thick); }
  apart = off.sort((a, b) => a - b)[off.length >> 1]! * 1.25;
  // Where there is a line: how far it is shifted from slice to slice.
  const tone = slices.map((three) => three[0]!.map((_, i) => (three[0]![i]! + three[1]![i]! * 2 + three[2]![i]!) / 4)), window = Math.max(6, Math.round(long / 40)), far = (SLICES - 1) * thick, reach = Math.ceil(far * LEANS), sums = new Float32Array(long), weights = new Float32Array(long), first = tone[0]!, last = tone[SLICES - 1]!;
  for (let middle = window; middle < long - window; middle += Math.max(2, window >> 1)) {
    let low = 255, high = 0;
    for (let i = middle - window; i <= middle + window; i += 1) { low = Math.min(low, first[i]!); high = Math.max(high, first[i]!); }
    if (high - low < Math.max(LINE, apart * 2)) continue;
    let best = Infinity, shift = 0;
    for (let by = -reach; by <= reach; by += 1) {
      if (middle - window + by < 0 || middle + window + by >= long) continue;
      let mean = 0, sum = 0;
      for (let i = middle - window; i <= middle + window; i += 1) mean += (last[i + by]! - first[i]!) / (2 * window + 1);
      for (let i = middle - window; i <= middle + window; i += 1) sum += Math.abs(last[i + by]! - first[i]! - mean);
      sum += Math.abs(by) * 0.02 * window;
      if (sum < best) { best = sum; shift = by; }
    }
    for (let i = middle - window; i <= middle + window; i += 1) { sums[i]! -= shift / far * (high - low); weights[i]! += high - low; }
  }
  const spread = Math.max(1, Math.round(long / 30)), wide = smoothed(smoothed(sums, spread), spread), many = smoothed(smoothed(weights, spread), spread), lean = wide.map((sum, i) => (many[i]! > 0.01 ? sum / many[i]! : 0));
  const calm = Math.max(4, Math.round(long / 6)), near = smoothed(smoothed(first, calm), calm), back = smoothed(smoothed(last.map((_, i) => read(last, i - lean[i]! * far)), calm), calm);
  return { thick, slices, lean, rough: apart, fall: near.map((one, i) => (one / Math.max(1, back[i]!) - 1) / far) };
}

/** 1 for each place along the edge where something other than ground reaches it. */
export function endsAt(photo: Pixels, side: Side, bare: number): Uint8Array {
  const { along, edge, long } = strideOf(photo, side), { fall, lean, rough, slices, thick } = readEdge(photo, side, bare), out = new Uint8Array(long), least = Math.max(OTHER, rough * ROUGH_TIMES), few = Math.max(1, Math.round(long / 300));
  for (let i = 0; i < long; i += 1) if (photo.data[(edge + i * along) * 4 + 3]! < 255) out[i] = 1;
  const worst = new Float32Array(long);
  for (let k = 1; k < SLICES; k += 1) for (let c = 0; c < 3; c += 1) {
    const off = smoothed(slices[0]![c]!.map((one, i) => read(slices[k]![c]!, i - lean[i]! * k * thick) * (1 + fall[i]! * k * thick) - one), few), soft = smoothed(off, Math.max(3, Math.round(long / 30)));
    for (let i = 0; i < long; i += 1) worst[i] = Math.max(worst[i]!, Math.abs(off[i]! - soft[i]!) / least, Math.abs(soft[i]!) / least / SOFT_TIMES);
  }
  // From one hard edge to the next one back: a thing that the photo cuts off, however straight its sides are.
  const tone = smoothed(slices[0]![0]!.map((one, i) => (one + slices[0]![1]![i]! * 2 + slices[0]![2]![i]!) / 4), few), near = Math.max(2, Math.round(long / 90)), step = (i: number): number => read(tone, i + near) - read(tone, i - near);
  for (let i = near, last = -1, was = 0; i < long - near; i += 1) {
    const by = step(i);
    if (Math.abs(by) < HARD || Math.abs(by) < Math.abs(step(i + 1)) || Math.abs(by) < Math.abs(step(i - 1))) continue;
    if (last >= 0 && by * was < 0 && i - last > long * THREAD) out.fill(1, last, i + 1);
    last = i; was = by;
  }
  for (let from = 0; from < long; from += 1) {
    if (worst[from]! <= 1) continue;
    let to = from, most = 0;
    while (to < long && worst[to]! > 1) { most = Math.max(most, worst[to]!); to += 1; }
    // A cord or a thread that bends a little runs on straight, and nobody sees where.
    if (to - from > long * THREAD || most > THREAD_TIMES) out.fill(1, from, to);
    from = to;
  }
  return out;
}

/** So many of the outermost pixels are no ground but the rim of a scan or of an old cut: a darker or lighter line along all of the side. They are left out before the ground goes on. */
export function rimAt(photo: Pixels, side: Side): number {
  const { along, deep, edge, inward, long } = strideOf(photo, side), { data } = photo, most = Math.floor(deep * RIM), step = Math.max(1, Math.floor(long / 200));
  const at = (d: number, i: number): number => data[(edge + d * inward + i * along) * 4 + 1]!, light = (d: number): number => { const line: number[] = []; for (let i = 0; i < long; i += step) line.push(at(d, i)); return line.sort((a, b) => a - b)[line.length >> 1]!; };
  const behind = Math.round(most * 1.5), mean = (d: number): number => { let sum = 0, count = 0; for (let i = 0; i < long; i += step) { sum += Math.max(-FAR_OFF, Math.min(FAR_OFF, at(d, i) - at(behind, i))); count += 1; } return sum / count; };
  if (most < 1) return 0;
  const usual = light(most * 2);
  let last = 0;
  // Light that goes on changing is no rim.
  if (Math.abs(usual - light(most * 3)) <= RIM_STEP) for (let d = 0; d < most; d += 1) if (Math.abs(light(d) - usual) > RIM_STEP) last = d + 1;
  // An uneven rim: a clear step in the first few rows, and calm behind it.
  let calm = behind;
  while (calm > 0 && Math.abs(mean(calm - 1)) < RIM_MEAN) calm -= 1;
  if (calm <= most / 4 && Math.abs(mean(0)) > RIM_MEAN * 2) last = Math.max(last, calm);
  return last ? Math.min(most, last + 2) : 0;
}

/** Whether the ground there is one even surface: then it goes on as far as one likes. Folds, lines and patches of light go on a short way only, or they turn into shapes that nobody ever saw. */
export function isPlain(photo: Pixels, side: Side, bare: number): boolean {
  const { lean, slices } = readEdge(photo, side, bare), { long } = strideOf(photo, side), n = long - 1;
  // Soft shades run on softly, and a sharp line may when it goes straight out, like the one between wall and table.
  const near = Math.max(2, Math.round(long / 90)), leans = lean.filter((one, i) => Math.abs(one) >= STRAIGHT && i >= near && i < long - near && slices[0]!.some((line) => Math.abs(line[i + near]! - line[i - near]!) >= SHARP)).length, isStraight = leans < long * FEW;
  return isStraight || [0, 1, 2].every((c) => {
    // Against the best slope from end to end with one bend in it, as light falls.
    const line = smoothed(slices[0]![c]!, Math.max(2, Math.round(long / 60))), start = line[0]!, end = line[n]!, middle = line[n >> 1]!, bend = middle - (start + end) / 2;
    let most = 0;
    for (let i = 0; i <= n; i += 1) { const u = i / n; most = Math.max(most, Math.abs(line[i]! - (start + (end - start) * u + bend * 4 * u * (1 - u)))); }
    return most < PLAIN;
  });
}

/** An own row of chances, so that the same photo always gives the same picture. */
function chances(seed: number): () => number { let s = seed | 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** The ground of `into` past one side of the photo that lies in it at `left`, `top`; `from` to `to` along the edge is ground. `bare` pixels inward from the edge nothing stands. */
export function carryOn(into: Picture, photo: Pixels, side: Side, { bare, more }: { readonly more: number; readonly bare: number }, { left, top }: { readonly left: number; readonly top: number }): void {
  const { along, deep, edge, inward, long } = strideOf(photo, side), { fall, lean, slices } = readEdge(photo, side, bare), { data } = photo, there = strideOf(into, side), start = (top * into.width + left) + (side === 'right' ? photo.width - 1 : side === 'bottom' ? (photo.height - 1) * into.width : 0), outward = -there.inward, soft = more * 0.3 + 40;
  const depth = Math.max(8, Math.min(deep, 2 * PIECE, Math.max(8, Math.floor(bare)))), piece = Math.max(4, Math.min(PIECE, depth, long) & ~1), half = piece / 2, blur = Math.max(2, Math.min(piece >> 1, depth >> 1)), narrow = Math.max(1, Math.round(long / 400)), wide = Math.max(4, Math.round(long / 40));
  // The grain: what is left once the light along each line inward is taken out.
  const grain = new Float32Array(depth * long * 3);
  for (let c = 0; c < 3; c += 1) {
    const sum = new Float32Array(long), value = (d: number, i: number): number => data[(edge + Math.min(depth - 1, Math.max(0, d)) * inward + i * along) * 4 + c]!;
    for (let d = -blur; d <= blur; d += 1) for (let i = 0; i < long; i += 1) sum[i]! += value(d, i);
    for (let d = 0; d < depth; d += 1) {
      const row = d * long * 3 + c;
      for (let i = 0; i < long; i += 1) { grain[row + i * 3] = value(d, i) - sum[i]! / (2 * blur + 1); sum[i]! += value(d + blur + 1, i) - value(d - blur, i); }
    }
    const bands = Array.from({ length: depth }, (_, d) => smoothed(smoothed(Float32Array.from({ length: long }, (_one, i) => grain[(d * long + i) * 3 + c]!), blur >> 1), blur >> 1));
    for (let d = 0; d < depth; d += 1) { const beside = bands.slice(Math.max(0, d - THREADS), d + THREADS + 1); for (let i = 0; i < long; i += 1) { let all = 0; for (const band of beside) all += band[i]!; grain[(d * long + i) * 3 + c]! -= all / beside.length; } }
  }
  const random = chances(long * 31 + more), spots = Array.from({ length: PLACES }, (_, n) => {
    const d = Math.floor(random() * (depth - piece + 1)), i = Math.min(long - piece, Math.floor((n + random()) / PLACES * (long - piece + 1)));
    let sum = 0, most = 0;
    for (let y = 0; y < piece; y += 2) for (let x = 0; x < piece; x += 2) { const g = grain[((d + y) * long + i + x) * 3 + 1]!; sum += g * g; most = Math.max(most, Math.abs(g)); }
    return { d, i, rough: Math.sqrt(sum / (half * half)), most };
  }), usual = spots.map(({ rough }) => rough).sort((a, b) => a - b)[Math.floor(PLACES * 0.4)]!, good = spots.filter(({ most, rough }) => rough <= usual * 1.35 + 0.3 && most <= usual * 7 + 4), take = good.length ? good : [spots.reduce((one, other) => (other.rough < one.rough ? other : one))];
  // Of two that overlap the squares of the shares add up to one, so grain laid over grain is as strong as before.
  const share = Float32Array.from({ length: piece }, (_, n) => Math.sin((n + 0.5) / piece * Math.PI)), laid = new Float32Array(half * long * 3), next = new Float32Array(half * long * 3);
  const strips = [0, 1, 2].map((c) => ({ sharp: smoothed(slices[0]![c]!, narrow), near: smoothed(smoothed(slices[0]![c]!, wide >> 2), wide >> 2), even: smoothed(smoothed(slices[0]![c]!, wide), wide), vast: smoothed(smoothed(slices[0]![c]!, wide * 4), wide * 4) }));
  /** How much of a line there is at a place: there it stays as sharp as it is. */
  const lined = smoothed(strips[1]!.sharp.map((one, i) => Math.min(1, Math.max(0, (Math.max(...strips.map(({ even, sharp }) => Math.abs(sharp[i]! - even[i]!)), Math.abs(one - strips[1]!.even[i]!)) - FAINT) / FAINT))), Math.max(1, narrow * 3));
  const lay = (row: number): void => {
    for (let n = -1; n * half < long; n += 1) {
      const near = take.filter(({ i }) => Math.abs(i - n * half) < long / 5), pool = near.length > 3 ? near : take, { d, i: at } = pool[Math.floor(random() * pool.length)]!, isTurned = random() < 0.5, shift = n * half;
      for (let y = 0; y < piece; y += 1) {
        const target = y < half ? laid : next, from = (y % half) * long, own = d + (row % 2 ? piece - 1 - y : y);
        for (let x = Math.max(0, -shift); x < piece && shift + x < long; x += 1) { const by = share[y]! * share[x]!, to = (from + shift + x) * 3, g = (own * long + at + (isTurned ? piece - 1 - x : x)) * 3; target[to]! += grain[g]! * by; target[to + 1]! += grain[g + 1]! * by; target[to + 2]! += grain[g + 2]! * by; }
      }
    }
  };
  lay(0); laid.set(next); next.fill(0);
  for (let t = 0; t < more; t += 1) {
    if (t % half === 0) { if (t) laid.set(next); next.fill(0); lay(t / half + 1); }
    const far = Math.min(1, t / soft), farther = Math.min(1, t / soft / 3), way = soft * (1 - Math.exp(-t / soft)), row = (t % half) * long;
    for (let i = 0; i < long; i += 1) {
      const rate = fall[i]! * way, most = rate < 0 ? DARKER : BRIGHTER, light = 1 + most * Math.tanh(rate / most), from = i - lean[i]! * (t + 1), to = (start + i * there.along + (t + 1) * outward) * 4, keeps = read(lined, from);
      for (let c = 0; c < 3; c += 1) { const { even, near, sharp, vast } = strips[c]!, broad = even[i]! + (vast[i]! - even[i]!) * farther, calm = near[i]! + (broad - near[i]!) * far; into.data[to + c] = (calm + (read(sharp, from) - calm) * keeps) * light + laid[(row + i) * 3 + c]!; }
      into.data[to + 3] = 255;
    }
  }
}
