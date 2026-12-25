// The one thing under a click, without the board or the table it stands on. Nothing is known of it but where it was
// clicked: every place goes to the click or to the rim of the photo, whichever is reached over the smaller step, and
// then the colours of both sides and the photo's edges settle what lies in between.

import { squareMost } from './subjectAcrossSurfaces';
import { finishFoundSubject, type SubjectFinishPorts } from './subjectFinish';
import { fitSubjectOutline } from './subjectOutline';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Longest side of the grid, and the rim read as ground, in cells. */
const GRID = 320, RIM = 3;
/** Levels added to a brightness before a step is taken as a share of it, and how much more a change of hue counts than one of light. */
const DARK = 10, HUE = 3;
/** Half the side of the patch that was clicked, in cells. */
const PATCH = 2;
/** A place belongs to one side when the way there is this share of the way to the other. */
const PLAIN = 0.75;
/** Bins of the colour tables: brightness, and either lean of the hue; the range of a lean; what an unseen colour counts. */
const TONES = 14, LEANS = 28, LEAN_RANGE = 0.7, UNSEEN = 2e-4;
/** The ground's own shade, as shares of its brightness: such colours are ground as well. */
const SHADES = [0.75, 0.55, 0.4, 0.28, 0.18];
/** The thing's side in stronger or weaker light, and how much such a colour counts beside one that was seen on it. */
const LIGHTS = [1.3, 1.7], LIT = 0.3;
/** How strongly a place's own colour counts beside its neighbours, and at most; how strongly the click and the rim do; looks taken, and rounds of each. */
const OWN_WORD = 0.06, MOST_TOLD = 4, FIRM = 5, LOOKS = 2, ROUNDS = 110;
/** Half the widest line that parts two pieces of one thing, in cells. */
const JOIN = 3;
/** The next larger thing is this much larger, and is parted from the ground by a step this many times that of a quiet place. */
const LARGER = 1.2, PARTED = 1.5;
/** Smallest and largest share of the photo a thing fills, and most of the photo's rim it touches. */
const LEAST_AREA = 0.0008, MOST_AREA = 0.6, MOST_ON_RIM = 0.3;
/** The step across four cells that is an edge, and the least share of a thing's outline on one. */
const EDGE = 0.2, LEAST_ON_EDGE = 0.85;
/** A piece taken for its colour goes where its line to the ground is at most this share of its line to the thing; one taken for the edges comes along where it is this many times that line. */
const SHADE_LINE = 0.6, INSIDE_LINE = 1.1;

/** A thing and what it stands on, cut out at the photo's size, 0 to 255. */
export interface ThingCutOut { readonly thing: Uint8Array; readonly larger: Uint8Array | null }

interface ThingUnderClick {
  readonly width: number;
  readonly height: number;
  /** 255 inside the thing, 0 outside. */
  readonly seed: Uint8Array;
  /** The same for what the thing stands on or lies in, where that is a thing as well. */
  readonly larger: Uint8Array | null;
}

/** Brightness and hue of every cell, evened out over its neighbours; a step between two cells is a distance here. */
function readGrid({ data, height, width }: Photo, w: number, h: number): Float32Array {
  const sum = new Float32Array(w * h * 4), out = new Float32Array(w * h * 3), across = new Float32Array(w * h * 3);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = (row + Math.min(w - 1, Math.floor((x + 0.5) * w / width))) * 4;
      sum[g]! += data[p]!; sum[g + 1]! += data[p + 1]!; sum[g + 2]! += data[p + 2]!; sum[g + 3]! += 1;
    }
  }
  for (let i = 0; i < w * h; i += 1) {
    const n = Math.max(1, sum[i * 4 + 3]!), r = sum[i * 4]! / n, g = sum[i * 4 + 1]! / n, b = sum[i * 4 + 2]! / n, mean = (r + g + b) / 3;
    out[i * 3] = Math.log(mean + DARK); out[i * 3 + 1] = (r - mean) / (mean + DARK) * HUE; out[i * 3 + 2] = (b - mean) / (mean + DARK) * HUE;
  }
  for (const [from, to, side] of [[out, across, 1], [across, out, w]] as const) for (let i = 0; i < w * h; i += 1) {
    const x = i % w, a = side === 1 ? x > 0 : i >= w, b = side === 1 ? x < w - 1 : i < w * (h - 1);
    for (let c = 0; c < 3; c += 1) to[i * 3 + c] = (from[(a ? i - side : i) * 3 + c]! + 2 * from[i * 3 + c]! + from[(b ? i + side : i) * 3 + c]!) / 4;
  }
  return out;
}

/** The largest single step on the easiest way from `starts` to every cell. */
function wayFrom(starts: readonly number[], look: Float32Array, w: number, h: number): Float32Array {
  const way = new Float32Array(w * h).fill(Infinity), buckets: number[][] = Array.from({ length: 512 }, () => []), slot = (d: number) => Math.min(511, Math.floor(d * 256));
  for (const i of starts) { way[i] = 0; buckets[0]!.push(i); }
  for (const bucket of buckets) for (let k = 0; k < bucket.length; k += 1) {
    const i = bucket[k]!, x = i % w, own = way[i]!;
    if (buckets[slot(own)] !== bucket) continue;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) {
      if (!inside) continue;
      const d = Math.max(own, Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!));
      if (d < way[j]!) { way[j] = d; buckets[slot(d)]!.push(j); }
    }
  }
  return way;
}

/** How much more often each cell's colour stands on side 1 than on side 0 of `side` (-1 counts for neither), as a logarithm. */
function tellByColour(look: Float32Array, side: Int8Array): Float32Array {
  const bin = (i: number, shade = 1): number => {
    const own = Math.exp(look[i * 3]!), mean = Math.max(1, own - DARK), dark = mean * shade + DARK;
    // The last levels count for less in a lean, so a hue pales as its shade deepens.
    const lean = (v: number): number => Math.max(1, Math.min(LEANS - 2, Math.floor((v * shade * own / dark / HUE / LEAN_RANGE + 0.5) * LEANS)));
    return (Math.max(1, Math.min(TONES - 2, Math.floor((Math.log(dark) - 2.3) / 3.3 * TONES))) * LEANS + lean(look[i * 3 + 1]!)) * LEANS + lean(look[i * 3 + 2]!);
  };
  const tables = [new Float32Array(TONES * LEANS * LEANS), new Float32Array(TONES * LEANS * LEANS)], counts = [0, 0];
  const add = (table: Float32Array, at: number, much = 1): void => {
    for (const t of [-1, 0, 1]) for (const r of [-1, 0, 1]) for (const b of [-1, 0, 1]) table[at + (t * LEANS + r) * LEANS + b]! += (t ? 0.25 : 0.5) * (r ? 0.25 : 0.5) * (b ? 0.25 : 0.5) * much;
  };
  for (let i = 0; i < side.length; i += 1) if (side[i]! >= 0) {
    counts[side[i]!]! += 1;
    add(tables[side[i]!]!, bin(i));
    for (const shade of side[i] ? LIGHTS : SHADES) add(tables[side[i]!]!, bin(i, shade), side[i] ? LIT : 1);
  }
  return Float32Array.from(side, (_, i) => { const at = bin(i); return Math.log((tables[1]![at]! / Math.max(1, counts[1]!) + UNSEEN) / (tables[0]![at]! / Math.max(1, counts[0]!) + UNSEEN)); });
}

/** The cells joined to `start` where `on` is set. */
function joinedTo(start: number, on: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(on.length), cells = [start];
  if (!on[start]) return out;
  out[start] = 1;
  for (let k = 0; k < cells.length; k += 1) {
    const i = cells[k]!, x = i % w;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) if (inside && on[j] && !out[j]) { out[j] = 1; cells.push(j); }
  }
  return out;
}

/** `on` with all that it holds on every side. */
function filled(on: Uint8Array, w: number, h: number): Uint8Array {
  const open = joinedTo(0, on.map(v => 1 - v), w, h);
  return open.map(v => 1 - v);
}

/** What stands under a click at `x`, `y` (0 to 1), or null where that is the ground or no thing of its own. */
export function thingUnderClick(photo: Photo, x: number, y: number): ThingUnderClick | null {
  const scale = Math.min(1, GRID / Math.max(photo.width, photo.height)), w = Math.round(photo.width * scale), h = Math.round(photo.height * scale), n = w * h;
  if (w < 48 || h < 48 || photo.data.length !== photo.width * photo.height * 4) return null;
  const look = readGrid(photo, w, h), cx = Math.max(PATCH, Math.min(w - 1 - PATCH, Math.floor(x * w))), cy = Math.max(PATCH, Math.min(h - 1 - PATCH, Math.floor(y * h)));
  const patch: number[] = [], rim: number[] = [], click = cy * w + cx;
  for (let dy = -PATCH; dy <= PATCH; dy += 1) for (let dx = -PATCH; dx <= PATCH; dx += 1) patch.push(click + dy * w + dx);
  for (let i = 0; i < n; i += 1) { const gx = i % w, gy = (i - gx) / w; if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) rim.push(i); }
  const near = wayFrom(patch, look, w, h), far = wayFrom(rim, look, w, h), side = new Int8Array(n);
  for (let i = 0; i < n; i += 1) side[i] = near[i]! < far[i]! * PLAIN ? 1 : far[i]! < near[i]! * PLAIN ? 0 : -1;
  for (const i of patch) side[i] = 1;
  for (const i of rim) side[i] = 0;
  const across = new Float32Array(n), down = new Float32Array(n), steps: number[] = [];
  const step = (i: number, j: number): number => Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!);
  for (let i = 0; i < n; i += 1) {
    if (i % w < w - 1) { across[i] = step(i, i + 1); steps.push(across[i]!); }
    if (i < n - w) { down[i] = step(i, i + w); steps.push(down[i]!); }
  }
  const quiet = Math.max(0.012, steps.sort((a, b) => a - b)[Math.floor(steps.length * 0.7)]!) * 2, bond = (d: number): number => Math.exp(-((d / quiet) ** 2)) + 0.003;
  for (let i = 0; i < n; i += 1) { across[i] = i % w < w - 1 ? bond(across[i]!) : 0; down[i] = i < n - w ? bond(down[i]!) : 0; }
  // What the thing holds all round is part of it; thin threads that lead over to something else are not.
  const whole = (cells: Uint8Array): Uint8Array => {
    const full = filled(cells, w, h);
    return filled(joinedTo(click, squareMost(squareMost(full, w, h, 1, 0), w, h, 1, 1).map((v, i) => v & full[i]!), w, h), w, h).map(v => v * 255);
  };
  /** The cells of the thing once neighbours, edges and colours agree, from a first look by colour or by the plain places alone. */
  const settle = (byColour: boolean): Uint8Array => {
    const sides = side.slice(), share = Float32Array.from(side, v => v < 0 ? 0.5 : v);
    let on: Uint8Array = new Uint8Array(n);
    for (let round = 0; round < LOOKS; round += 1) {
      const told = round || byColour ? tellByColour(look, sides) : Float32Array.from(side, v => v < 0 ? 0 : v ? MOST_TOLD : -MOST_TOLD);
      for (let i = 0; i < n; i += 1) told[i] = Math.max(-MOST_TOLD, Math.min(MOST_TOLD, told[i]!)) * OWN_WORD;
      for (const i of patch) told[i] = FIRM;
      for (const i of rim) told[i] = -FIRM;
      for (let pass = 0; pass < ROUNDS; pass += 1) for (let half = 0; half < 2; half += 1) for (let gy = 1; gy < h - 1; gy += 1) for (let gx = 1 + ((gy + half) & 1); gx < w - 1; gx += 2) {
        const i = gy * w + gx, l = across[i - 1]!, r = across[i]!, u = down[i - w]!, d = down[i]!, word = Math.abs(told[i]!);
        share[i] = share[i]! + 1.8 * ((l * share[i - 1]! + r * share[i + 1]! + u * share[i - w]! + d * share[i + w]! + (told[i]! > 0 ? word : 0)) / (l + r + u + d + word) - share[i]!);
      }
      // Parts of one thing that a thin light or dark line parts, a mug and its inside, are one.
      on = joinedTo(click, squareMost(squareMost(Uint8Array.from(share, v => Number(v >= 0.5)), w, h, JOIN, 1), w, h, JOIN, 0), w, h);
      sides.set(on);
    }
    return whole(on);
  };
  const size = (cells: Uint8Array): number => cells.reduce((sum, v) => sum + Number(v > 0), 0);
  /** Half of a lampshade ends where the light does, not at an edge, and a wall ends at the photo's rim. */
  const sound = (cells: Uint8Array): boolean => {
    let outline = 0, held = 0;
    for (let i = 0; i < n; i += 1) {
      const gx = i % w, gy = (i - gx) / w;
      if (!cells[i] || gx <= RIM || gy <= RIM || gx >= w - 1 - RIM || gy >= h - 1 - RIM || (cells[i - 1] && cells[i + 1] && cells[i - w] && cells[i + w])) continue;
      outline += 1;
      held += Number(Math.max(step(i - 2, i + 2), step(i - w * 2, i + w * 2)) >= EDGE);
    }
    return outline > 0 && held >= outline * LEAST_ON_EDGE && rim.reduce((sum, i) => sum + Number(cells[i]! > 0), 0) <= rim.length * MOST_ON_RIM;
  };
  /**
   * What the look by colour gives, but for the pieces on which the look by edges differs: such a piece is of the side from
   * which the weaker edge parts it. So the shade of a mug goes, and its inside comes along.
   */
  const agreed = (colours: Uint8Array, edges: Uint8Array): Uint8Array => {
    const out = colours.map(v => Number(v > 0)), seen = new Uint8Array(n);
    for (let start = 0; start < n; start += 1) {
      if (seen[start] || colours[start] === edges[start]) continue;
      const piece = [start], had = colours[start]!, lines = [[0, 0], [0, 0]];
      seen[start] = 1;
      for (let k = 0; k < piece.length; k += 1) for (const by of [1, -1, w, -w]) {
        const i = piece[k]!, j = i + by, gx = j % w, gy = (j - gx) / w;
        if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) continue;
        if (colours[j] !== edges[j]) { if (!seen[j] && colours[j] === had) { seen[j] = 1; piece.push(j); } continue; }
        const line = lines[colours[j] ? 1 : 0]!;
        line[0]! += step(i - by, j + by); line[1]! += 1;
      }
      const [ground, thing] = lines.map(([sum, count]) => sum! / Math.max(1, count!)) as [number, number];
      if (had ? ground < thing * SHADE_LINE : ground > thing * INSIDE_LINE && lines[1]![1]! > lines[0]![1]! * 0.1) for (const i of piece) out[i] = Number(!had);
    }
    return whole(out);
  };
  const things: Uint8Array[] = [];
  let next = agreed(settle(true), settle(false)), area = size(next);
  if (area >= n * LEAST_AREA && area <= n * MOST_AREA && sound(next)) things.push(next);
  // What it stands on or lies in: all that is joined to it and parted from the ground, by ever smaller steps.
  for (let least = far[click]!; least > quiet * PARTED && things.length < 2; least *= 0.93) {
    const last = next;
    next = whole(joinedTo(click, Uint8Array.from(far, (v, i) => Number(v >= least || last[i]! > 0)), w, h));
    const much = size(next);
    if (much > n * MOST_AREA) break;
    if (much < area * LARGER) { next = last; continue; }
    area = much;
    if (sound(next)) things.push(next);
  }
  return things[0] ? { width: w, height: h, seed: things[0], larger: things[1] ?? null } : null;
}

/** The same at the photo's own size, its edge drawn as that of a found subject is; what it stands on only where that is asked for (`withLarger`). */
export async function cutThingUnderClick(x: number, y: number, withLarger: boolean, width: number, height: number, ports: SubjectFinishPorts): Promise<ThingCutOut | null> {
  const small = await ports.preview(), found = small && thingUnderClick(small, x, y);
  if (!small || !found) return null;
  const cut = async (seed: Uint8Array): Promise<Uint8Array | null> => {
    const outlined = fitSubjectOutline(seed, found.width, found.height, small);
    const alpha = small.width === width && small.height === height ? outlined : await ports.refine(outlined, { width: small.width, height: small.height });
    return alpha?.length === width * height ? (await finishFoundSubject({ alpha, unsure: false }, width, height, { ...ports, preview: async () => small }))?.alpha ?? null : null;
  };
  const thing = await cut(found.seed);
  return thing && { thing, larger: withLarger && found.larger ? await cut(found.larger) : null };
}
