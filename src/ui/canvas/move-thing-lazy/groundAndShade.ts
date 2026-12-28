import { linearLuma709, linearToSrgb } from '@/lib/color/color';
import { solveLinearSystem } from '@/lib/linearSystem';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { LINEAR } from '@/ui/canvas/put-behind-lazy/inFrontEdge';
import type { CutThing, PhotoPixels, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

/**
 * On even ground a photo is `ground x shade`, and only inside the outline `thing over ground`. So nothing is cut out and
 * nothing is filled: the ground is a smooth surface through all that is neither thing nor shade, the shade is what the
 * photo lacks to it, and each pixel is shared out between the two layers so that together they give the photo again.
 */

/** Room round the thing that is looked at, as shares of its longer side: with other things close by only the nearer ground is even. And the cells along the longer side of that part. */
const ROOMS = [1.5, 0.9, 0.5], NEAREST = 0.3, CELLS = 220;
/** Terms of a surface of the third degree, and of a band across the picture at each of some heights, level or leaning: where a wall meets a floor. */
const DEGREE3 = 10, HEIGHTS = 10, TERMS = DEGREE3 + 2 * HEIGHTS, NEAR = DEGREE3 + 4;
/** The fit goes round so often, each time with the shade better known; and within one round. */
const ROUNDS = 4, STEPS = 6;
/** Ground is even where its light goes no further than this off its own surround (half and nine tenths of its cells), and off the surface no further than so many times that: another thing's soft shade may lie on it. On the whole it lies closer (half and nine tenths of its cells): light that falls in through a window has edges of its own. */
const EVEN_HALF = 0.02, EVEN_MOST = 0.05, EVEN_WIDE = 2.2, OFF_HALF = 0.022, OFF_MOST = 0.058;
/** Least share of the cells round the thing that has to be ground. */
const LEAST_GROUND = 0.55;
/** A view that misses no more than this needs no nearer one. What is neither ground nor shade in it counts as so much of a miss. */
const CLEAN = 0.011, FOREIGN = 0.08;
/** Darker than the surface by so much, or by so many times its own unrest, is shade; and where it runs out; that one if the ground has a fall of light of its own. */
const DARK = 0.04, DARK_TIMES = 3, FAINT_SHADE = 0.018, FAINT_OWN = 0.06, FAINT_TIMES = 1.5;
/** The shade of a thing that floats lies apart from it: so dark at its darkest, soft all round (the largest step from cell to cell), and no smaller than this share of the thing. */
const APART_DARK = 0.08, APART_STEP = 0.14, APART_LEAST = 0.02;
/** On its way out from the thing shade gets lighter: where it is darker again by this much, something else begins. And the share of the cells along the picture that its faint end may lie from what is darker than `CORE`. */
const DARKER_AGAIN = 0.12, CORE = 0.1, FAINT_REACH = 0.07;
/** Another thing is so much brighter than the ground, or of another color; the strip of cells round it that its foot may darken; and how much darker again its shade may get, on its way out. */
const OTHER = 0.3, THEIR_FOOT = 4, THEIR_STEP = 0.01;
/** Shade takes the light of all three colors about alike: by how much their logarithms may differ, for each step of darkness. */
const TINT = 0.75, TINT_FREE = 0.06;
/** More shade than so many times the thing is no shade of it. */
const MOST_SHADE = 1.7;
/** Brighter than the ground by so much, or by so many times its unrest, or darker than any shade, is no ground. */
const BRIGHT = 0.05, BRIGHT_TIMES = 5, NO_SHADE = 1.3;
/** Such a rim that the mark left out lies no further off than this share of the thing's longer side; a whole piece that a guessed mark left out, than that one; no more of it than this share of the thing. */
const RIM_NEAR = 0.04, PIECE_NEAR = 0.5, MOST_RIM = 1;
/** Ground that the mark holds changes no more than this over four pixels of the small copy; least of it, as a share of the thing; and how much darker than the ground it is at most, seen through a handle. */
const HELD_STEP = 0.09, LEAST_HELD = 0.002, SEEN_THROUGH = 0.3;
/** Over what share of its own reach a shade fades that the photo's edge cuts off. */
const BEYOND = 0.5;
/** The ground in that strip is colored for certain where it is twice so much off the surface, and not at all where it is less. */
const COLORED = 0.012;
/** Less shade than this cannot be seen. */
const LEAST_SHADE = 0.002;
/** A sharper step than this, where shade leaves the view, is an edge of the room; and most of the outline that may lie against something else than ground. */
const ROOM_STEP = 0.045, TORN_OUT = 0.15, ROOM = 'the room in the shade';
/** Where the light falls off by itself, dark that goes on to the edge of the view is a dark corner of the photo: the thing's own shade is looked for no further from it than this share of the view. */
const OWN_REACH = 0.06;

type Planes = [Float32Array, Float32Array, Float32Array];

export interface SplitPart { readonly data: Uint8Array; readonly box: PixelBox }
export interface SplitPhoto { readonly ground: SplitPart; readonly thing: SplitPart }
/** How wide a strip round the thing its rim has colored, as a share of the photo's long side. */
const RIM = 0.003;

interface Surface { readonly w: number; readonly h: number; readonly ground: Planes; readonly shade: Planes }

const planes = (n: number): Planes => [new Float32Array(n), new Float32Array(n), new Float32Array(n)];

/** Two passes of a mean over 2 r + 1 cells each way, of the cells that `weight` counts. */
function evened(plane: Float32Array, weight: Float32Array, w: number, h: number, r: number): Float32Array {
  let sum = plane.map((v, i) => v * weight[i]!), count = weight.slice();
  const pass = (from: Float32Array, step: number, length: number, lines: number, next: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      let run = 0;
      for (let k = 0; k < Math.min(length, r); k += 1) run += from[line * next + k * step]!;
      for (let k = 0; k < length; k += 1) {
        if (k + r < length) run += from[line * next + (k + r) * step]!;
        if (k - r - 1 >= 0) run -= from[line * next + (k - r - 1) * step]!;
        to[line * next + k * step] = run;
      }
    }
    return to;
  };
  for (let twice = 0; twice < 2; twice += 1) {
    sum = pass(pass(sum, 1, w, h, w), w, h, w, 1); count = pass(pass(count, 1, w, h, w), w, h, w, 1);
  }
  return sum.map((v, i) => (count[i]! > 1e-3 ? v / count[i]! : plane[i]!));
}

/** `plane` where `weight` knows it, and carried on smoothly where it does not. */
function carriedOn(plane: Float32Array, weight: Float32Array, w: number, h: number): Float32Array {
  if (w <= 2 && h <= 2) {
    let sum = 0, all = 0;
    for (let i = 0; i < plane.length; i += 1) { sum += plane[i]! * weight[i]!; all += weight[i]!; }
    return new Float32Array(plane.length).fill(all > 0 ? sum / all : 0);
  }
  const cw = (w + 1) >> 1, ch = (h + 1) >> 1, coarse = new Float32Array(cw * ch), known = new Float32Array(cw * ch);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, to = (y >> 1) * cw + (x >> 1);
    coarse[to]! += plane[i]! * weight[i]!; known[to]! += weight[i]!;
  }
  for (let i = 0; i < coarse.length; i += 1) { if (known[i]! > 0) coarse[i]! /= known[i]!; known[i] = Math.min(1, known[i]!); }
  const below = carriedOn(coarse, known, cw, ch), read = sampler([below], cw, ch, w, h);
  let from: Float32Array = plane.map((v, i) => { const share = weight[i]!; return share >= 1 ? v : v * share + read(0, i % w, Math.floor(i / w)) * (1 - share); });
  // A few rounds of its neighbors' mean take the cells of the coarser picture out again.
  for (let round = 0; round < 6; round += 1) {
    const last = from;
    from = last.map((v, i) => {
      if (weight[i]! >= 1) return v;
      const x = i % w, y = (i - x) / w, mean = (last[x > 0 ? i - 1 : i]! + last[x + 1 < w ? i + 1 : i]! + last[y > 0 ? i - w : i]! + last[y + 1 < h ? i + w : i]!) / 4;
      return plane[i]! * weight[i]! + mean * (1 - weight[i]!);
    });
  }
  return from;
}

/** Reads planes of `w` x `h` cells as if they were `wide` x `high` pixels, in between smoothly. */
function sampler(from: readonly Float32Array[], w: number, h: number, wide: number, high: number): (plane: number, x: number, y: number) => number {
  const along = (n: number, cells: number) => Array.from({ length: n }, (_, i) => { const at = Math.max(0, Math.min(cells - 1, ((i + 0.5) * cells) / n - 0.5)), low = Math.min(Math.max(0, cells - 2), Math.floor(at)); return [low, at - low] as const; });
  const xs = along(wide, w), ys = along(high, h), across = w > 1 ? 1 : 0, down = h > 1 ? w : 0;
  return (plane, x, y) => {
    const [i, s] = xs[x]!, [j, t] = ys[y]!, at = j * w + i, p = from[plane]!;
    return (p[at]! * (1 - s) + p[at + across]! * s) * (1 - t) + (p[at + down]! * (1 - s) + p[at + down + across]! * s) * t;
  };
}

/** The surface through the cells that `weight` counts, for each color. */
function surfaceThrough(from: Planes, weight: Float32Array, w: number, h: number): Planes | null {
  const A = new Float64Array(TERMS * TERMS), B = [0, 1, 2].map(() => new Float64Array(TERMS)), t = new Float64Array(NEAR), term = Uint8Array.from({ length: NEAR }, (_, k) => k);
  // Of the bands a cell lies in two, so the rest need not be reckoned with.
  const terms = (i: number) => {
    const x = ((i % w) / w) * 2 - 1, y = (Math.floor(i / w) / h) * 2 - 1;
    t[0] = 1; t[1] = x; t[2] = y; t[3] = x * x; t[4] = x * y; t[5] = y * y; t[6] = x * x * x; t[7] = x * x * y; t[8] = x * y * y; t[9] = y * y * y;
    const height = ((y + 1) / 2) * (HEIGHTS - 1), low = Math.min(HEIGHTS - 2, Math.floor(height)), up = height - low, first = DEGREE3 + low;
    t[10] = 1 - up; t[11] = up; t[12] = (1 - up) * x; t[13] = up * x;
    term[10] = first; term[11] = first + 1; term[12] = first + HEIGHTS; term[13] = first + HEIGHTS + 1;
  };
  let all = 0;
  for (let i = 0; i < weight.length; i += 1) if (weight[i]! > 0) {
    terms(i); all += weight[i]!;
    for (let r = 0; r < NEAR; r += 1) {
      const part = t[r]! * weight[i]!, row = term[r]! * TERMS;
      for (let c = 0; c < NEAR; c += 1) A[row + term[c]!]! += part * t[c]!;
      for (let c = 0; c < 3; c += 1) B[c]![term[r]!]! += part * from[c]![i]!;
    }
  }
  // Where one side of the thing shows no ground the surface must not swing out there.
  for (let r = 1; r < TERMS; r += 1) A[r * TERMS + r]! += all * (r < 3 ? 1e-5 : r < 6 ? 1e-4 : r < DEGREE3 + HEIGHTS ? 1e-3 : 4e-3);
  const solved = B.map((b) => solveLinearSystem(A, b, TERMS));
  if (solved.some((s) => !s)) return null;
  const out = planes(weight.length);
  for (let i = 0; i < weight.length; i += 1) {
    terms(i);
    for (let c = 0; c < 3; c += 1) { let sum = 0; for (let r = 0; r < NEAR; r += 1) sum += t[r]! * solved[c]![term[r]!]!; out[c]![i] = sum; }
  }
  return out;
}

const quantile = (values: number[], share: number): number => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;

/** What tells whether the split may be trusted; for whoever looks why it was not. */
export interface SplitReading { half: number; most: number; free: number; shade: number; rough: number; rougher: number; why?: string }

/**
 * The ground and the shade in `part` of the small copy `look`, in cells. `thing` is 1 where the thing or its rim lies.
 * What is dark where the mark was, `marked`, is the thing's own shade, even if it no longer touches it.
 * Null when the ground is not even enough to tell the two apart.
 */
function readGround({ data, height, width }: PhotoPixels, part: PixelBox, thing: Uint8Array, reading: SplitReading, marked = thing, runsOut = FAINT_SHADE): Surface | null {
  const f = Math.max(1, Math.ceil(Math.max(part.w, part.h) / CELLS)), w = Math.ceil(part.w / f), h = Math.ceil(part.h / f), n = w * h;
  const light = planes(n), free = new Float32Array(n), was = new Uint8Array(n);
  for (let y = 0; y < part.h; y += 1) for (let x = 0; x < part.w; x += 1) {
    const to = Math.floor(y / f) * w + Math.floor(x / f), at = ((y + part.y) * width + x + part.x) * 4;
    if (marked[y * part.w + x]) was[to] = 1;
    if (thing[y * part.w + x]) continue;
    free[to]! += 1;
    for (let c = 0; c < 3; c += 1) light[c]![to]! += LINEAR[data[at + c]!]!;
  }
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 3; c += 1) light[c]![i] = Math.log(Math.max(0.0008, free[i]! > 0 ? light[c]![i]! / free[i]! : 1));
    free[i] = free[i]! >= f * f * 0.5 ? 1 : 0;
  }
  const covered = free.map((on) => 1 - on), beside = dilate(Uint8Array.from(covered, (on, i) => on || was[i]!), w, h, 2), close = dilate(beside, w, h, 4);
  let shade: Uint8Array = new Uint8Array(n), shadeCells = 0, theirShade: number[] = [], weight = free.slice(), fit: Planes | null = null;
  const off = planes(n), dark = new Float32Array(n);
  const measure = () => {
    for (let i = 0; i < n; i += 1) { for (let c = 0; c < 3; c += 1) off[c]![i] = light[c]![i]! - fit![c]![i]!; dark[i] = linearLuma709(off[0][i]!, off[1][i]!, off[2][i]!); }
  };
  const unrest = () => { const all: number[] = []; for (let i = 0; i < n; i += 1) if (weight[i]! > 0.5) all.push(Math.abs(dark[i]!)); return Math.max(0.004, 1.48 * quantile(all, 0.5)); };
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let step = 0; step < STEPS; step += 1) {
      fit = surfaceThrough(light, weight, w, h);
      if (!fit) return null;
      measure();
      // Shade only takes light away, so as long as it is not known what is darker counts less than what is lighter.
      const loose = unrest(), dim = round ? 3 : 1.5;
      for (let i = 0; i < n; i += 1) {
        const by = dark[i]! / loose;
        weight[i] = !free[i] || shade[i] ? 0 : by < -dim ? Math.exp(-((-by - dim) ** 2)) : by > 3 ? Math.exp(-((by - 3) ** 2)) : 1;
      }
    }
    const loose = unrest();
    // Ground as restless as this does not become even in the next rounds.
    if (loose > 1.48 * EVEN_WIDE * EVEN_HALF) { reading.why = 'restless'; return null; }
    const calm = evened(dark, free, w, h, 1), least = Math.max(DARK, runsOut, DARK_TIMES * loose);
    const tintOf = (i: number) => Math.max(off[0][i]!, off[1][i]!, off[2][i]!) - Math.min(off[0][i]!, off[1][i]!, off[2][i]!);
    const isShade = (i: number, from: number) => free[i]! > 0 && calm[i]! < -from && tintOf(i) <= TINT_FREE - TINT * calm[i]!;
    const next = new Uint8Array(n), queue: number[] = [];
    for (let i = 0; i < n; i += 1) if (beside[i] && isShade(i, least)) { next[i] = 1; queue.push(i); }
    const faint = Math.max(runsOut, FAINT_TIMES * loose), around = (i: number) => [i % w > 0 ? i - 1 : -1, i % w + 1 < w ? i + 1 : -1, i - w, i + w].filter((j) => j >= 0 && j < n);
    const lightest = calm.slice(), far = new Uint8Array(n), most = Math.min(250, Math.round(Math.max(w, h) * FAINT_REACH));
    const follow = (from: number[]) => {
      for (let head = 0; head < from.length; head += 1) {
        const i = from[head]!;
        for (const j of around(i)) {
          const off = calm[j]! < -CORE ? 0 : far[i]! + 1;
          if (next[j] || off > most || !isShade(j, faint) || (!beside[j] && calm[j]! < lightest[i]! - DARKER_AGAIN)) continue;
          next[j] = 1; far[j] = off; lightest[j] = beside[j] ? calm[j]! : Math.max(lightest[i]!, calm[j]!); from.push(j);
        }
      }
      return from;
    };
    follow(queue);
    const column = new Uint8Array(w);
    for (let i = 0; i < n; i += 1) if (covered[i]) column[i % w] = 1;
    const thingCells = covered.reduce((sum, on) => sum + on, 0);
    for (let i = 0; i < n; i += 1) if (!next[i] && isShade(i, Math.max(APART_DARK, least))) {
      next[i] = 1;
      const piece = follow([i]);
      const isSoft = piece.every((j) => around(j).every((k) => !free[k] || Math.abs(calm[k]! - calm[j]!) <= APART_STEP));
      if (!isSoft || piece.length < thingCells * APART_LEAST || piece.filter((j) => column[j % w]).length < piece.length / 2) for (const j of piece) next[j] = 0;
    }
    // What stands close by, in another color than the ground, has shade of its own: as far as it only gets lighter from there, it is that thing's.
    const theirs = next.map((_, i) => (free[i] && !close[i] && (calm[i]! > OTHER || (tintOf(i) > OTHER && !isShade(i, 0))) ? 1 : 0)), others: number[] = [];
    theirs.set(dilate(erode(theirs, w, h, 1), w, h, 1 + THEIR_FOOT));
    for (let i = 0; i < n; i += 1) if (theirs[i]) others.push(i);
    const things = others.length, theirLightest = calm.slice();
    for (let head = 0; head < others.length; head += 1) {
      const i = others[head]!;
      next[i] = 0;
      for (const j of around(i)) if (!theirs[j] && isShade(j, faint) && calm[j]! >= theirLightest[i]! - THEIR_STEP) { theirs[j] = 1; theirLightest[j] = Math.max(theirLightest[i]!, calm[j]!); others.push(j); }
    }
    theirShade = others.slice(things);
    shadeCells = next.reduce((sum, on) => sum + on, 0);
    const wider = dilate(next, w, h, 2 + Math.round(Math.max(w, h) * 0.015)).map((on, i) => (theirs[i] ? 0 : on));
    weight = free.map((on, i) => (on && !wider[i] && !theirs[i] ? 1 : 0));
    shade = wider;
  }
  if (!fit) return null;
  let wide = 0, thingCells = 0, ground = 0, isCut = false;
  const open = { l: part.x > 0, r: part.x + part.w < width, t: part.y > 0, f: part.y + part.h < height };
  const miss: number[] = [], rough: number[] = [], around3 = evened(dark, Float32Array.from(weight, (v, i) => (v > 0.5 && Math.abs(dark[i]!) <= EVEN_MOST * EVEN_WIDE ? 1 : 0)), w, h, 2);
  for (let i = 0; i < n; i += 1) {
    if (!free[i]) { thingCells += 1; continue; }
    if (shade[i]) {
      const x = i % w, y = (i - x) / w;
      wide += 1; isCut ||= dark[i]! < -Math.max(DARK, runsOut) && ((open.l && x === 0) || (open.r && x === w - 1) || (open.t && y === 0) || (open.f && y === h - 1));
      continue;
    }
    if (Math.abs(dark[i]!) > EVEN_MOST * EVEN_WIDE) continue;
    ground += 1; miss.push(Math.abs(dark[i]!)); rough.push(Math.abs(dark[i]! - around3[i]!));
  }
  reading.half = quantile(miss, 0.5); reading.most = quantile(miss, 0.9); reading.rough = quantile(rough, 0.5); reading.rougher = quantile(rough, 0.9); reading.free = ground / Math.max(1, n - thingCells - wide); reading.shade = shadeCells / Math.max(1, thingCells);
  const why = reading.rough > EVEN_HALF || reading.rougher > EVEN_MOST || reading.half > OFF_HALF || reading.most > OFF_MOST ? 'uneven' : reading.free < LEAST_GROUND ? 'no ground' : reading.shade > MOST_SHADE ? 'shade too large' : isCut ? 'shade goes on' : runsOut === FAINT_SHADE && holdsRoom(evened(dark, free, w, h, 1), shade, (i) => free[i]! > 0 && !beside[i], w, h) ? ROOM : null;
  if (why) { reading.why = why; return null; }

  // What the surface misses beside the shade is carried on under it, so the two meet without a step.
  const known = Float32Array.from(weight, (v, i) => (v > 0.5 && Math.abs(dark[i]!) <= EVEN_MOST * EVEN_WIDE ? 1 : 0)), out = planes(n);
  // The shade of another thing is part of the ground here, and goes on where the thing stood.
  for (const i of theirShade) if (!shade[i]) known[i] = 1;
  if (runsOut === FAINT_OWN && shade.some((on, i) => on && (i % w === 0 || i % w === w - 1 || i < w || i >= n - w))) {
    const own = dilate(beside, w, h, Math.round(Math.max(w, h) * OWN_REACH));
    for (let i = 0; i < n; i += 1) if (shade[i] && !own[i]) { shade[i] = 0; known[i] = free[i]!; }
  }
  for (let c = 0; c < 3; c += 1) {
    const rest = carriedOn(evened(off[c]!, known, w, h, 1), known, w, h);
    for (let i = 0; i < n; i += 1) out[c]![i] = Math.exp(fit[c]![i]! + rest[i]!);
  }
  const soft = evened(Float32Array.from(shade), new Float32Array(n).fill(1), w, h, 2);
  return { w, h, ground: out, shade: [soft, soft, soft] };
}

/** Whether `shade` holds the line where a wall meets the floor, or a corner of the room: a cast shade runs out of the view on one side at most, such an edge on two. */
function holdsRoom(dark: Float32Array, shade: Uint8Array, isGround: (i: number) => boolean, w: number, h: number): boolean {
  const steps = [0, 1, 2, 3].map((side) => {
    const isLevel = side < 2, along = isLevel ? 1 : w;
    // It goes on further in, and a speck at the edge does not.
    return Math.min(...[1, 3, 6].map((depth) => {
      const from = [depth * w, (h - 1 - depth) * w, depth, w - 1 - depth][side]!;
      let most = 0;
      for (let k = 3; k < (isLevel ? w : h) - 3; k += 1) {
        const i = from + k * along, a = i - 2 * along, b = i + 2 * along;
        if ((shade[a] || shade[b]) && isGround(a) && isGround(i - along) && isGround(i) && isGround(i + along) && isGround(b)) most = Math.max(most, Math.abs(dark[a]! - dark[b]!));
      }
      return most;
    }));
  });
  return steps.filter((step) => step > ROOM_STEP).length > 1;
}

/** Whether much of the outline lies against something else than ground: the thing goes on there, and only a part of it was found. */
function isPart(thing: Uint8Array, other: Uint8Array, { h, w }: PixelBox): boolean {
  const near = dilate(thing, w, h, 2), round = dilate(thing, w, h, 5).map((on, i) => Number(on && !near[i]));
  return round.reduce((sum, on, i) => sum + (on && other[i] ? 1 : 0), 0) > TORN_OUT * round.reduce((sum, on) => sum + on, 0);
}

/** Takes the thing off a photo with even ground, with all of its shade. Null when the ground is not even, and `part` when the thing goes on beyond its outline. */
export function splitPhoto(photo: PhotoPixels, look: PhotoPixels, cut: CutThing, guessed = false, reading: SplitReading = { half: 0, most: 0, free: 0, shade: 0, rough: 0, rougher: 0 }): SplitPhoto | 'part' | null {
  const zoom = photo.width / look.width, { height, width } = look;
  const at = (v: number, most: number) => Math.max(0, Math.min(most, Math.round(v / zoom)));
  const box = { x: at(cut.at.x, width - 1), y: at(cut.at.y, height - 1), r: at(cut.at.x + cut.width, width), f: at(cut.at.y + cut.height, height) };
  let best: { readonly part: PixelBox; readonly thing: Uint8Array; readonly surface: Surface; readonly miss: number; readonly runsOut: number } | null = null;
  // Where the light falls off by itself the faint dark is the ground's, and only what is darker is shade.
  for (const [share, runsOut] of [...ROOMS.map((room) => [room, FAINT_SHADE] as const), ...[...ROOMS, NEAREST].map((room) => [room, FAINT_OWN] as const)]) {
    if (best && runsOut === FAINT_OWN) break;
    const room = Math.ceil(Math.max(box.r - box.x, box.f - box.y) * share), x = Math.max(0, box.x - room), y = Math.max(0, box.y - room);
    const part = { x, y, w: Math.min(width, box.r + room) - x, h: Math.min(height, box.f + room) - y }, thing = thingIn(part, cut, zoom), surface = readGround(look, part, thing, reading, thing, runsOut);
    const miss = reading.half + (1 - reading.free) * FOREIGN;
    // In a nearer view the edge would only be seen less well.
    if (!surface && reading.why === ROOM) return null;
    if (surface && (!best || miss < best.miss)) best = { part, thing, surface, miss, runsOut };
    if (best && best.miss <= CLEAN) break;
  }
  if (!best) return null;
  const { miss, part, runsOut, thing: marked } = best, side = Math.max(box.r - box.x, box.f - box.y);
  // Now that the ground is known it tells better than the colors did what is thing: the mark may hold ground in shade, and lack a rim.
  const first = against(look, part, best.surface, miss), held = groundHeld(first, marked, part), lacks = pieceLeftOut(first, marked, part, side * (guessed ? PIECE_NEAR : RIM_NEAR), side);
  const thing = held || lacks ? marked.map((on, i) => ((on && !held?.[i]) || lacks?.[i] ? 1 : 0)) : marked;
  const surface = (thing === marked ? null : readGround(look, part, thing, reading, marked, runsOut)) ?? best.surface, now = against(look, part, surface, miss), readS = sampler(surface.shade, surface.w, surface.h, part.w, part.h);
  // What is darker than the ground and yet no shade that reaches the thing from outside stays a part of it.
  const taken = held?.map((on, i) => Number(on && (now.dark[i]! > -DARK || readS(0, i % part.w, Math.floor(i / part.w)) > 0.5))) ?? null;
  if (taken) for (let i = 0; i < thing.length; i += 1) if (held![i] && !taken[i]) thing[i] = 1;
  const own = taken ? without(cut, dilate(taken, part.w, part.h, 2).map((on, i) => Number(on && !(held![i] && !taken[i]))), part, zoom) : cut;
  if (isPart(thing, now.other, part)) return 'part';
  // The ground was first read partly from a piece the mark left out. Now that it is not, the rest of that piece shows, within the bounds the thing has.
  const rest = lacks && pieceLeftOut(now, thing, part, side * RIM_NEAR, side);
  if (rest) {
    const has = boundsOf(thing, part.w);
    for (let i = 0; i < thing.length; i += 1) if (rest[i] && i % part.w >= has.l && i % part.w <= has.r && i >= has.t * part.w && i < (has.f + 1) * part.w) { thing[i] = 1; lacks[i] = 1; }
  }
  return shareOut(photo, own, zoom, part, { ...surface, shade: shadeIn(look, part, thing, surface, now.other) }, lacks);
}

/** The first and last column and row with anything in them. */
function boundsOf(mask: Uint8Array, w: number): { l: number; r: number; t: number; f: number } {
  const has = { l: w, r: -1, t: mask.length, f: -1 };
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) { const x = i % w, y = (i - x) / w; has.l = Math.min(has.l, x); has.r = Math.max(has.r, x); has.t = Math.min(has.t, y); has.f = Math.max(has.f, y); }
  return has;
}

/** What the small copy shows, held against the ground: how much darker each pixel is, as a logarithm, and whether that may be shade or must be some thing. */
interface Against { readonly dark: Float32Array; readonly other: Uint8Array }

function against(look: PhotoPixels, part: PixelBox, { ground, h, w }: Surface, miss: number): Against {
  const n = part.w * part.h, readG = sampler(ground, w, h, part.w, part.h), all = new Float32Array(n).fill(1), dark = new Float32Array(n), other = new Uint8Array(n), most = Math.log(1 + Math.max(BRIGHT, BRIGHT_TIMES * miss));
  const off = [0, 1, 2].map((c) => evened(new Float32Array(n).map((_, i) => { const x = i % part.w, y = (i - x) / part.w; return Math.log(Math.max(0.0008, LINEAR[look.data[((y + part.y) * look.width + x + part.x) * 4 + c]!]!) / readG(c, x, y)); }), all, part.w, part.h, 1));
  for (let i = 0; i < n; i += 1) {
    const r = off[0]![i]!, g = off[1]![i]!, b = off[2]![i]!;
    dark[i] = linearLuma709(r, g, b);
    other[i] = Number(Math.max(r, g, b) > most || dark[i]! < -NO_SHADE || Math.max(r, g, b) - Math.min(r, g, b) > TINT_FREE - TINT * Math.min(0, dark[i]!));
  }
  return { dark, other };
}

/** The ground that the mark took for the thing: its shade, or what is seen through a handle. 1 there; null when there is none. Taken out by mistake, a piece of the thing still goes along, as it is unlike the ground. */
function groundHeld({ dark, other }: Against, marked: Uint8Array, { h, w }: PixelBox): Uint8Array | null {
  const soft = marked.map((on, i) => {
    const x = i % w, y = (i - x) / w;
    return Number(on && !other[i] && Math.abs(dark[y * w + Math.min(w - 1, x + 2)]! - dark[y * w + Math.max(0, x - 2)]!) <= HELD_STEP && Math.abs(dark[Math.min(h - 1, y + 2) * w + x]! - dark[Math.max(0, y - 2) * w + x]!) <= HELD_STEP);
  }), whole = dilate(erode(soft, w, h, 2), w, h, 2).map((on, i) => Number(on && soft[i])), { components, labels } = labelComponents(whole, w, h), size = marked.reduce((sum, on) => sum + on, 0);
  const outside = dilate(marked.map((on) => 1 - on), w, h, 4), seen = components.map(() => ({ dark: 0, isOpen: false }));
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) { const piece = seen[labels[i]! - 1]!; piece.dark += dark[i]!; piece.isOpen ||= outside[i] === 1; }
  // Through a handle the ground is seen about as light as beside it.
  const isGround = components.map(({ pixels }, k) => pixels >= Math.max(24, size * LEAST_HELD) && (seen[k]!.isOpen || seen[k]!.dark > -SEEN_THROUGH * pixels));
  const held = Uint8Array.from(labels, (label) => Number(label > 0 && isGround[label - 1]!));
  return held.some(Boolean) ? held : null;
}

/** `cut` without what `gone` names, over `part` of the small copy. */
function without(cut: CutThing, gone: Uint8Array, part: PixelBox, zoom: number): CutThing {
  const mask = cut.mask.slice();
  for (let y = 0, i = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1, i += 1) {
    const sx = Math.floor((x + cut.at.x) / zoom) - part.x, sy = Math.floor((y + cut.at.y) / zoom) - part.y;
    if (sx >= 0 && sy >= 0 && sx < part.w && sy < part.h && gone[sy * part.w + sx]) mask[i] = 0;
  }
  return { ...cut, mask };
}

/** The thing in the small copy, 1 on all that has any of it and on two pixels round that. */
function thingIn(part: PixelBox, cut: CutThing, zoom: number): Uint8Array {
  const covered = new Uint8Array(part.w * part.h);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) if (cut.mask[y * cut.width + x]! > 0.02) {
    const sx = Math.floor((x + cut.at.x) / zoom) - part.x, sy = Math.floor((y + cut.at.y) / zoom) - part.y;
    if (sx >= 0 && sy >= 0 && sx < part.w && sy < part.h) covered[sy * part.w + sx] = 1;
  }
  return dilate(covered, part.w, part.h, 2);
}

/** What is neither ground nor shade and hangs on the thing, 1 there, round it and between the two. Null when there is nothing, or so much that it must be something else. */
function pieceLeftOut({ other }: Against, marked: Uint8Array, { h, w }: PixelBox, reaches: number, side: number): Uint8Array | null {
  const near = Math.max(1, Math.round(side * RIM_NEAR)), far = Math.min(250, Math.max(near + 1, Math.round(reaches))), close = dilate(marked, w, h, near), reach = dilate(marked, w, h, far), rim = dilate(marked, w, h, far - 1), touch = dilate(marked, w, h, 2);
  const { components, labels } = labelComponents(other.map((on, i) => Number(on && reach[i] && !marked[i])), w, h), seen = components.map(() => ({ touches: false, goesOn: false }));
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) { const piece = seen[labels[i]! - 1]!; piece.touches ||= touch[i] === 1; piece.goesOn ||= !rim[i]; }
  // What goes on beyond is another thing that stands there: only its rim may be this one's.
  const found = Uint8Array.from(labels, (label, i) => Number(label > 0 && seen[label - 1]!.touches && (!seen[label - 1]!.goesOn || close[i]))), own = marked.reduce((sum, on) => sum + on, 0), more = found.reduce((sum, on) => sum + on, 0);
  if (!more || more > own * MOST_RIM) return null;
  const round = dilate(found, w, h, 2), between = dilate(found, w, h, near);
  return round.map((on, i) => (on || (between[i] && close[i]) ? 1 : 0));
}

/** The shade at the size of the small copy: what the photo lacks to its ground, as logarithms, carried on under the thing. */
function shadeIn(look: PhotoPixels, part: PixelBox, thing: Uint8Array, { ground, h, shade, w }: Surface, other: Uint8Array): Planes {
  const n = part.w * part.h;
  const readG = sampler(ground, w, h, part.w, part.h), readS = sampler(shade, w, h, part.w, part.h), left = planes(n), known = Float32Array.from(thing, (on) => 1 - on);
  for (let c = 0; c < 3; c += 1) {
    const raw = new Float32Array(n);
    for (let y = 0, i = 0; y < part.h; y += 1) for (let x = 0; x < part.w; x += 1, i += 1) if (!thing[i]) raw[i] = LINEAR[look.data[((y + part.y) * look.width + x + part.x) * 4 + c]!]!;
    const even = evened(raw, known, part.w, part.h, 1);
    for (let y = 0, i = 0; y < part.h; y += 1) for (let x = 0; x < part.w; x += 1, i += 1) {
      const share = readS(0, x, y);
      left[c]![i] = thing[i] || other[i] || share <= 0 ? 0 : Math.min(0, Math.log(Math.max(0.02, even[i]! / readG(c, x, y)))) * share;
    }
    left[c]!.set(carriedOn(left[c]!, known, part.w, part.h));
  }
  return left;
}

/** Gives each pixel of the photo to the two layers. `shade` is the logarithm of what is left of the light, at the size of `part`. */
function shareOut(photo: PhotoPixels, cut: CutThing, zoom: number, part: PixelBox, { ground, h, shade, w }: Surface, lacks: Uint8Array | null): SplitPhoto {
  const left = Math.round(part.x * zoom), top = Math.round(part.y * zoom), whole = { x: left, y: top, w: Math.min(photo.width, Math.round((part.x + part.w) * zoom)) - left, h: Math.min(photo.height, Math.round((part.y + part.h) * zoom)) - top };
  const readG = sampler(ground, w, h, whole.w, whole.h), readS = sampler(shade, part.w, part.h, whole.w, whole.h), grain = grainOf(photo, whole, readG, readS, cut);
  // Only where there is shade or thing is there anything to do, and beyond the photo's edge the shade goes on and runs out.
  const rim = Math.max(3, Math.round(Math.max(photo.width, photo.height) * RIM)), least = (i: number) => Math.min(shade[0][i]!, shade[1][i]!, shade[2][i]!);
  let l = cut.at.x - rim, t = cut.at.y - rim, r = cut.at.x + cut.width + rim, f = cut.at.y + cut.height + rim;
  const over = { l: 0, t: 0, r: 0, f: 0 }, reach = Math.round(Math.max(cut.box.w, cut.box.h) * BEYOND);
  for (let y = 0, i = 0; y < part.h; y += 1) for (let x = 0; x < part.w; x += 1, i += 1) if (least(i) < -LEAST_SHADE || lacks?.[i]) {
    l = Math.min(l, left + Math.floor((x - 1) * zoom)); r = Math.max(r, left + Math.ceil((x + 2) * zoom)); t = Math.min(t, top + Math.floor((y - 1) * zoom)); f = Math.max(f, top + Math.ceil((y + 2) * zoom));
    if (x === 0 && left === 0) over.l = reach;
    if (y === 0 && top === 0) over.t = reach;
    if (x === part.w - 1 && left + whole.w === photo.width) over.r = reach;
    if (y === part.h - 1 && top + whole.h === photo.height) over.f = reach;
  }
  l = Math.max(l, left); t = Math.max(t, top); r = Math.min(r, left + whole.w); f = Math.min(f, top + whole.h);
  const wide = r - l, high = f - t, W = wide + over.l + over.r, H = high + over.t + over.f, thing = new Uint8Array(W * H * 4), bare = new Uint8Array(wide * high * 4);
  const beside = nearCut(cut, rim), own = [0, 0, 0], base = [0, 0, 0], light = [0, 0, 0];
  // Close to the thing its rim may have colored the ground: 0 where on the mean of a few pixels it is as light as the surface, and up to 1.
  const hop = Math.max(1, Math.round(rim / 6));
  const coloredAt = (u: number, v: number) => {
    let most = 0;
    for (let c = 0; c < 3; c += 1) {
      let sum = 0, count = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
        const px = u + dx * hop, py = v + dy * hop;
        if (px >= 0 && py >= 0 && px < whole.w && py < whole.h && beside.at(px + left - cut.at.x + rim, py + top - cut.at.y + rim) < 1) { sum += LINEAR[photo.data[((py + top) * photo.width + px + left) * 4 + c]!]!; count += 1; }
      }
      if (count) most = Math.max(most, Math.abs(sum / count / (readG(c, u, v) * Math.exp(readS(c, u, v))) - 1));
    }
    return Math.min(1, Math.max(0, (most - COLORED) / COLORED));
  };
  // A cable that runs out of the photo leaves no line in the shade beyond it.
  const thin = Math.round(5 * zoom), middle = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  const shadeAt = (c: number, u: number, v: number, isAside: boolean) => { const at = (d: number) => (isAside ? readS(c, u, Math.max(0, Math.min(whole.h - 1, v + d))) : readS(c, Math.max(0, Math.min(whole.w - 1, u + d)), v)); return middle(at(-thin), at(0), at(thin)); };
  const encode = (v: number) => Math.round(255 * linearToSrgb(Math.max(0, Math.min(1, v))));
  for (let Y = 0; Y < H; Y += 1) for (let X = 0; X < W; X += 1) {
    const x = Math.max(0, Math.min(wide - 1, X - over.l)), y = Math.max(0, Math.min(high - 1, Y - over.t)), u = x + l - left, v = y + t - top, to = (Y * W + X) * 4;
    const beyond = Math.max(Math.abs(X - over.l - x), Math.abs(Y - over.t - y)) / Math.max(1, reach), fades = beyond > 0 ? (1 - beyond) ** 2 * (1 + 2 * beyond) : 1;
    let through = 1;
    for (let c = 0; c < 3; c += 1) { light[c] = Math.exp((beyond > 0 ? shadeAt(c, u, v, X - over.l !== x) : readS(c, u, v)) * fades); through = Math.min(through, light[c]!); }
    if (beyond > 0) {
      const alpha = Math.round((1 - through) * 255);
      if (alpha) { for (let c = 0; c < 3; c += 1) thing[to + c] = encode(((light[c]! - through) * readG(c, u, v)) / (1 - through)); thing[to + 3] = alpha; }
      continue;
    }
    const cx = x + l - cut.at.x + rim, cy = y + t - cut.at.y + rim, isLeftOut = lacks?.[Math.min(part.h - 1, Math.floor(v / zoom)) * part.w + Math.min(part.w - 1, Math.floor(u / zoom))] === 1;
    const near = isLeftOut ? Math.max(0.999, beside.at(cx, cy)) : beside.at(cx, cy), covers = near < 1 ? 0 : cut.mask[(cy - rim) * cut.width + cx - rim]!;
    if (near <= 0 && through > 1 - LEAST_SHADE) continue;
    const from = ((y + t) * photo.width + x + l) * 4, below = (y * wide + x) * 4;
    through *= 1 - covers;
    const anew = near <= 0 || near >= 1 || isLeftOut ? near : near * coloredAt(u, v);
    for (let c = 0; c < 3; c += 1) {
      const even = readG(c, u, v);
      own[c] = LINEAR[photo.data[from + c]!]!;
      // The ground is the photo itself with its shade taken off, grain and all; at the thing it goes over into the surface, with grain from elsewhere.
      const seen = near >= 1 ? 0 : Math.max(even * grain.least, Math.min(even * grain.most, own[c]! / light[c]!));
      // Beside the thing the photo still has grain of its own, and what differs goes along as specks: so there is little of the other grain there.
      const byte = encode(anew <= 0 ? seen : seen * (1 - anew) + even * (1 + (grain.at(c, u, v) - 1) * (near < 1 && !isLeftOut ? 0.3 : 1)) * anew);
      bare[below + c] = byte; base[c] = LINEAR[byte]!;
      // No more ground may show through than leaves the thing a color there is.
      if (own[c]! < base[c]! * through) through = own[c]! / base[c]!;
      if (base[c]! < 1) through = Math.min(through, (1 - own[c]!) / (1 - base[c]!));
    }
    bare[below + 3] = 255;
    const alpha = Math.min(255, Math.ceil((1 - Math.max(0, through)) * 255 - 1e-6)), shows = 1 - alpha / 255;
    if (alpha === 0) continue;
    for (let c = 0; c < 3; c += 1) thing[to + c] = encode(((own[c]! - shows * base[c]!) * 255) / alpha);
    thing[to + 3] = alpha;
  }
  return { ground: { data: bare, box: { x: l, y: t, w: wide, h: high } }, thing: { data: thing, box: { x: l - over.l, y: t - over.t, w: W, h: H } } };
}

/** 1 on the thing and close by, and from there down to 0 over `rim` pixels; read from `rim` pixels outside of the cut's corner. */
function nearCut(cut: CutThing, rim: number): { readonly at: (x: number, y: number) => number } {
  const w = cut.width + 2 * rim, h = cut.height + 2 * rim, far = new Uint8Array(w * h).fill(rim * 2 + 1), most = rim * 2 + 1;
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) if (cut.mask[y * cut.width + x]! > 0) far[(y + rim) * w + x + rim] = 0;
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) far[i] = Math.min(far[i]!, x > 0 ? far[i - 1]! + 1 : most, y > 0 ? far[i - w]! + 1 : most);
  for (let y = h - 1, i = w * h - 1; y >= 0; y -= 1) for (let x = w - 1; x >= 0; x -= 1, i -= 1) far[i] = Math.min(far[i]!, x + 1 < w ? far[i + 1]! + 1 : most, y + 1 < h ? far[i + w]! + 1 : most);
  return { at: (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return 0; const d = far[y * w + x]!; return d === 0 ? 1 : Math.max(0, Math.min(0.999, 1.5 - d / rim)); } };
}

/** The grain of the ground, taken from a large free piece close by, and how far it goes off the surface. */
function grainOf(photo: PhotoPixels, { h, w, x: x0, y: y0 }: PixelBox, readG: (c: number, x: number, y: number) => number, readS: (c: number, x: number, y: number) => number, cut: CutThing) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 120)), columns = Math.floor(w / step), rows = Math.floor(h / step), side = new Uint16Array(columns * rows);
  let best = 0, right = 0, foot = 0, most = 0;
  const across = Math.max(cut.width, cut.height) / step, midX = (cut.at.x + cut.width / 2 - x0) / step, midY = (cut.at.y + cut.height / 2 - y0) / step;
  for (let j = 0; j < rows; j += 1) for (let i = 0; i < columns; i += 1) {
    const x = i * step, y = j * step, cx = x + x0 - cut.at.x, cy = y + y0 - cut.at.y;
    if ((cx > -step && cy > -step && cx < cut.width + step && cy < cut.height + step) || readS(1, x, y) < -0.004) continue;
    const p = ((y + y0) * photo.width + x + x0) * 4 + 1;
    if (Math.abs(LINEAR[photo.data[p]!]! / readG(1, x, y) - 1) > 0.12) continue;
    const size = side[j * columns + i] = 1 + (i && j ? Math.min(side[j * columns + i - 1]!, side[(j - 1) * columns + i]!, side[(j - 1) * columns + i - 1]!) : 0);
    // On a table the wall behind it has another grain, so height counts twice.
    const worth = Math.min(size, across / 2) / (across + Math.abs(i - size / 2 - midX) + 2 * Math.abs(j - size / 2 - midY));
    if (worth > most) { most = worth; best = size; right = i; foot = j; }
  }
  const size = Math.max(1, best * step), left = Math.max(0, (right + 1) * step - size), top = Math.max(0, (foot + 1) * step - size), offs: number[] = [];
  const read = (c: number, x: number, y: number) => LINEAR[photo.data[((y + y0) * photo.width + x + x0) * 4 + c]!]! / Math.max(1e-4, readG(c, x, y));
  const hop = Math.max(1, Math.floor(size / 60));
  if (best) for (let y = top; y < top + size && y < h; y += hop) for (let x = left; x < left + size && x < w; x += hop) offs.push(Math.abs(read(1, x, y) - 1));
  const loose = best ? Math.max(0.01, quantile(offs, 0.997)) * 1.3 : 0.02;
  const mirrored = (v: number) => { const at = ((v % (2 * size)) + 2 * size) % (2 * size); return at < size ? at : 2 * size - 1 - at; };
  return {
    least: 1 - loose, most: 1 + loose,
    at: (c: number, x: number, y: number) => (best < 3 ? 1 : Math.max(1 - loose, Math.min(1 + loose, read(c, Math.min(w - 1, left + mirrored(x)), Math.min(h - 1, top + mirrored(y)))))),
  };
}
