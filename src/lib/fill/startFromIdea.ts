/**
 * Where a fill starts when a small model has an idea of what stood behind the hole (holeView.ts).
 *
 * The model's picture is soft, and its details may be wrong, so nothing of it is ever seen. Each place in the hole takes
 * the piece of the photo that looks most like the idea there, and stays with its neighbours' piece unless the idea
 * clearly asks for another: whole pieces keep the weave and the grain that pixels gathered from everywhere would lose.
 */
import { VIEW_SIZE, type HoleView } from './holeView';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillIdea, type TextureFillLevel } from './textureFill';

const HALF = 3;
const PATCH = 2 * HALF + 1;
/** R, G, B and two texture-energy planes, as `textureFill.ts` keeps them. */
const CHANNELS = 5;
/** The search starts on a copy with no more places to fill than this: more take too long, and a coarser one loses a table's edge. */
const MOST_TARGETS = 12_000;
/** What a piece is judged by: how much its softened colors differ from the idea's, how much its texture from the texture that belongs there. */
const LOOKS = 0.75;
const FEELS = 0.55;
/** A pixel that is known counts for so many the idea made up. */
const KNOWN_WEIGHT = 2.5;
/** Each round: how much a piece must suit what its neighbours have put there, and the price of leaving a neighbour's piece. */
const ROUNDS = [{ suits: 0, apart: 24 }, { suits: 0.45, apart: 95 }, { suits: 0.6, apart: 95 }, { suits: 0.6, apart: 95 }] as const;
/** In the first round only what is known is there to suit. */
const SUITS_KNOWN = 0.35;
/** Price of a piece from the other end of the photo: near ones are lit and focused alike. */
const FAR = 0.03 * 512 ** 2;
/** A place that has supplied more copies than this costs more with every further one. */
const OFTEN = 18;
const OFTEN_PRICE = 0.22;
/** Pixels around the hole that are asked how much texture belongs in it. */
const ASKED = 160;

/** The level's pixels with the idea in the hole. A copy's pixel is the mean of the idea's pixels that it covers. */
function withIdea({ width, height, state, px }: TextureFillLevel, f: number, { x, y, w, h }: HoleView, picture: Uint8ClampedArray): Float32Array {
  const out = px.slice(), n = Math.max(1, Math.round((f * VIEW_SIZE) / Math.max(w, h))), color = [0, 0, 0];
  const at = (value: number): number => Math.min(VIEW_SIZE - 1.001, Math.max(0, value));
  for (let j = 0, p = 0; j < height; j += 1) for (let i = 0; i < width; i += 1, p += 1) {
    if (state[p] === FILL_KNOWN) continue;
    color.fill(0);
    for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) {
      const a = at((((i + (u + 0.5) / n) * f - x) * VIEW_SIZE) / w - 0.5), b = at((((j + (v + 0.5) / n) * f - y) * VIEW_SIZE) / h - 0.5);
      const left = a | 0, top = b | 0, s = a - left, t = b - top, k = (top * VIEW_SIZE + left) * 4, below = k + VIEW_SIZE * 4;
      for (let c = 0; c < 3; c += 1) {
        color[c]! += (picture[k + c]! * (1 - s) + picture[k + 4 + c]! * s) * (1 - t) + (picture[below + c]! * (1 - s) + picture[below + 4 + c]! * s) * t;
      }
    }
    for (let c = 0; c < 3; c += 1) out[p * CHANNELS + c] = color[c]! / (n * n);
  }
  return out;
}

/** Two passes of a mean over three pixels each way: weave and grain go, edges stay. Three planes of the five. */
function softened(px: Float32Array, width: number, height: number): Float32Array {
  let from = new Float32Array(width * height * 3), to = new Float32Array(from.length);
  for (let p = 0; p < width * height; p += 1) for (let c = 0; c < 3; c += 1) from[p * 3 + c] = px[p * CHANNELS + c]!;
  for (let pass = 0; pass < 4; pass += 1) {
    const across = pass % 2 === 0;
    for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
      const a = across ? (x > 0 ? p - 1 : p) : y > 0 ? p - width : p;
      const b = across ? (x < width - 1 ? p + 1 : p) : y < height - 1 ? p + width : p;
      for (let c = 0; c < 3; c += 1) to[p * 3 + c] = (from[a * 3 + c]! + from[p * 3 + c]! + from[b * 3 + c]!) / 3;
    }
    [from, to] = [to, from];
  }
  return from;
}

/** How much texture belongs at each place: in the hole that of the pixels around it which look like the idea there. */
function textureOf({ width, height, state, px }: TextureFillLevel, soft: Float32Array): Float32Array {
  const out = new Float32Array(width * height * 2), ring: number[] = [];
  const besideHole = (x: number, y: number): boolean => {
    for (let v = Math.max(0, y - HALF); v <= Math.min(height - 1, y + HALF); v += 1) {
      for (let u = Math.max(0, x - HALF); u <= Math.min(width - 1, x + HALF); u += 1) if (state[v * width + u] === FILL_HOLE) return true;
    }
    return false;
  };
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (state[p] !== FILL_KNOWN) continue;
    out[p * 2] = px[p * CHANNELS + 3]!; out[p * 2 + 1] = px[p * CHANNELS + 4]!;
    if (besideHole(x, y)) ring.push(p);
  }
  const every = Math.max(1, Math.floor(ring.length / ASKED)), asked = ring.filter((_, n) => n % every === 0);
  for (let p = state.indexOf(FILL_HOLE); p >= 0; p = state.indexOf(FILL_HOLE, p + 1)) {
    let sum = 0, a = 0, b = 0;
    for (const q of asked) {
      const r = soft[p * 3]! - soft[q * 3]!, g = soft[p * 3 + 1]! - soft[q * 3 + 1]!, c = soft[p * 3 + 2]! - soft[q * 3 + 2]!;
      const dx = (p % width) - (q % width), dy = ((p / width) | 0) - ((q / width) | 0);
      const weight = 1 / (1 + (r * r + g * g + c * c) / 450 + (dx * dx + dy * dy) / 12_000) ** 2;
      sum += weight; a += weight * out[q * 2]!; b += weight * out[q * 2 + 1]!;
    }
    if (sum > 0) { out[p * 2] = a / sum; out[p * 2 + 1] = b / sum; }
  }
  return out;
}

interface Places {
  /** Centers of the patches that touch the hole, in raster order, and the centers that may be copied from. */
  readonly targets: Int32Array;
  readonly allowed: Uint8Array;
  /** What the coarser copy found for each target, or null on the first. */
  readonly before: Int32Array | null;
}

/** The center each target is copied from, so that the photo's own pieces draw `idea`. */
function drawIdea(level: TextureFillLevel, idea: Float32Array, { targets, allowed, before }: Places, random: () => number): Int32Array {
  const { width, height, state, px } = level;
  const soft = softened(idea, width, height), texture = textureOf(level, soft), now = idea.slice();
  const sources: number[] = [], isTarget = new Uint8Array(state.length);
  for (let p = 0; p < allowed.length; p += 1) if (allowed[p]) sources.push(p);
  for (const p of targets) isTarget[p] = 1;
  const source = new Int32Array(state.length), cost = new Float32Array(state.length);
  const cells = (width >> 2) + 1, uses = new Uint16Array(cells * ((height >> 2) + 1));
  const cellOf = (s: number): number => (((s / width) | 0) >> 2) * cells + ((s % width) >> 2);
  const paint = (p: number): void => { for (let c = 0; c < CHANNELS; c += 1) now[p * CHANNELS + c] = px[source[p]! * CHANNELS + c]!; };
  for (const p of targets) {
    source[p] = before ? before[p]! : sources[(random() * sources.length) | 0]!;
    uses[cellOf(source[p]!)]! += 1;
    if (before && state[p] === FILL_HOLE) paint(p);
  }
  const far = FAR / Math.max(width, height) ** 2;
  /** How badly the piece at `s` suits the place `p`; Infinity once it cannot beat `least`. */
  const unlike = (p: number, s: number, suits: number, least: number): number => {
    const x = p % width, y = (p / width) | 0, dx = x - (s % width), dy = y - ((s / width) | 0);
    const away = far * (dx * dx + dy * dy), joining = suits || SUITS_KNOWN;
    if (away >= least) return Infinity;
    let looks = 0, feels = 0, joins = 0, n = 0, m = 0;
    for (let j = -HALF; j <= HALF; j += 1) {
      if (y + j < 0 || y + j >= height) continue;
      for (let i = -HALF; i <= HALF; i += 1) {
        if (x + i < 0 || x + i >= width) continue;
        const t = p + j * width + i, q = s + j * width + i, role = state[t];
        if (role === FILL_IGNORED) continue;
        const known = role === FILL_KNOWN, weight = known ? KNOWN_WEIGHT : 1;
        let r = soft[t * 3]! - soft[q * 3]!, g = soft[t * 3 + 1]! - soft[q * 3 + 1]!, b = soft[t * 3 + 2]! - soft[q * 3 + 2]!;
        looks += weight * (r * r + g * g + b * b);
        r = texture[t * 2]! - px[q * CHANNELS + 3]!; g = texture[t * 2 + 1]! - px[q * CHANNELS + 4]!;
        feels += weight * (r * r + g * g);
        n += weight;
        if (!known && suits === 0) continue;
        r = now[t * CHANNELS]! - px[q * CHANNELS]!; g = now[t * CHANNELS + 1]! - px[q * CHANNELS + 1]!; b = now[t * CHANNELS + 2]! - px[q * CHANNELS + 2]!;
        const e = now[t * CHANNELS + 3]! - px[q * CHANNELS + 3]!, f = now[t * CHANNELS + 4]! - px[q * CHANNELS + 4]!;
        joins += weight * (r * r + g * g + b * b + 0.6 * (e * e + f * f));
        m += weight;
      }
      if ((LOOKS * looks + FEELS * feels + joining * joins) / (PATCH * PATCH * KNOWN_WEIGHT) + away > least) return Infinity;
    }
    return n === 0 ? Infinity : away + (LOOKS * looks + FEELS * feels) / n + (m > 0 ? (joining * joins) / m : 0);
  };
  const beside = [-1, 1, -width, width];
  // A start from a coarser copy has had its first look at everything.
  for (let round = before ? 1 : 0; round < ROUNDS.length; round += 1) {
    const { suits, apart } = ROUNDS[round]!;
    let sum = 0;
    for (const p of targets) { cost[p] = unlike(p, source[p]!, suits, Infinity); sum += cost[p]!; }
    const again = OFTEN_PRICE * (sum / targets.length) + 1, step = round % 2 === 0 ? 1 : -1;
    for (let n = step > 0 ? 0 : targets.length - 1; n >= 0 && n < targets.length; n += step) {
      const p = targets[n]!, x = p % width, y = (p / width) | 0;
      /** What it costs to leave the neighbours' pieces, and to use one place over and over. */
      const extra = (s: number): number => {
        let left = 0;
        if (x > 0 && isTarget[p - 1] && source[p - 1]! - s !== -1) left += 1;
        if (x < width - 1 && isTarget[p + 1] && source[p + 1]! - s !== 1) left += 1;
        if (y > 0 && isTarget[p - width] && source[p - width]! - s !== -width) left += 1;
        if (y < height - 1 && isTarget[p + width] && source[p + width]! - s !== width) left += 1;
        const over = uses[cellOf(s)]! / OFTEN - 1;
        return apart * left + (over > 0 ? again * Math.min(over, 3) : 0);
      };
      let best = source[p]!, least = cost[p]! + extra(best);
      const consider = (s: number): void => {
        if (s === best || !allowed[s]) return;
        const more = extra(s);
        if (more >= least) return;
        const own = unlike(p, s, suits, least - more);
        if (own + more < least) { least = own + more; best = s; cost[p] = own; }
      };
      for (const d of beside) if (isTarget[p + d]) consider(source[p + d]! - d);
      const bx = best % width, by = (best / width) | 0;
      for (let reach = round < 2 && !before ? Math.max(width, height) : 32; reach >= 1; reach >>= 1) {
        const u = Math.min(width - 1 - HALF, Math.max(HALF, bx + Math.round((random() * 2 - 1) * reach)));
        const v = Math.min(height - 1 - HALF, Math.max(HALF, by + Math.round((random() * 2 - 1) * reach)));
        consider(v * width + u);
      }
      if (best === source[p]) continue;
      uses[cellOf(source[p]!)]! -= 1;
      source[p] = best;
      uses[cellOf(best)]! += 1;
    }
    for (const p of targets) if (state[p] === FILL_HOLE) paint(p);
  }
  return source;
}

/** The model's picture of what `view` showed it, as the start of a texture fill: followed on every copy no finer than the picture itself. */
export function startFromIdea(view: HoleView, picture: Uint8ClampedArray): TextureFillIdea {
  const detail = Math.max(view.w, view.h) / VIEW_SIZE;
  return {
    startsOn: (f, targets) => f >= detail && targets <= MOST_TARGETS,
    sources: (level, f, places, random) => (places.before && f < detail ? null : drawIdea(level, withIdea(level, f, view, picture), places, random)),
  };
}
