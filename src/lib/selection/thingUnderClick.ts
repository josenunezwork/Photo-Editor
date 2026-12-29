// The one thing under a click, without the board or the table it stands on. Nothing is known of it but where it was
// clicked: every place goes to the click or to the rim of the photo, whichever is reached over the smaller step, and
// then the colors of both sides and the photo's edges settle what lies in between.

import { squareMost } from './subjectAcrossSurfaces';

export interface ClickGridPhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
  /** Optional compositor content/revision key; when omitted, every pixel is hashed so edits never hit stale caches. */
  readonly key?: string;
}

export interface PreparedClickGrid {
  readonly key: string;
  readonly w: number;
  readonly h: number;
  /** Mean sRGB [0..255] per grid cell (interleaved R, G, B; length w * h * 3), shared with `clickThingCandidate`. */
  readonly rgb: Float32Array;
  readonly look: Float32Array;
  readonly rim: number[];
  readonly far: Float32Array;
  readonly across: Float32Array;
  readonly down: Float32Array;
  readonly quiet: number;
}

/** Longest side of the grid, and the rim read as ground, in cells. */
const GRID = 320, RIM = 3;
/** Levels added to a brightness before a step is taken as a share of it, and how much more a change of hue counts than one of light. */
const DARK = 10, HUE = 3;
/** Half the side of the patch that was clicked, in cells. */
const PATCH = 2;
/** A place belongs to one side when the way there is this share of the way to the other. */
const PLAIN = 0.75;
/** Bins of the color tables: brightness, and either lean of the hue; the range of a lean; what an unseen color counts. */
const TONES = 14, LEANS = 28, LEAN_RANGE = 0.7, UNSEEN = 2e-4;
/** The ground's own shade, as shares of its brightness: such colors are ground as well. */
const SHADES = [0.75, 0.55, 0.4, 0.28, 0.18];
/** The thing's side in stronger or weaker light, and how much such a color counts beside one that was seen on it. */
const LIGHTS = [1.3, 1.7], LIT = 0.3;
/** How strongly a place's own color counts beside its neighbours, and at most; how strongly the click and the rim do; looks taken, and rounds of each. */
const OWN_WORD = 0.06, MOST_TOLD = 4, FIRM = 5, LOOKS = 2, ROUNDS = 110;
/** Half the widest line that parts two pieces of one thing, in cells, and a wider reach kept only where the thing holds the gap on most sides. */
const JOIN = 3, WIDE_JOIN = 8, JOIN_HELD = 1.8;
/** The next larger thing is this much larger, and is parted from the ground by a step this many times that of a quiet place. */
const LARGER = 1.2, PARTED = 1.5;
/** Smallest and largest share of the photo a thing fills, and most of the photo's rim it touches. */
const LEAST_AREA = 0.0008, MOST_AREA = 0.6, MOST_ON_RIM = 0.3;
/** The step across four cells that is an edge, and the least share of a thing's outline on one. */
const EDGE = 0.2, LEAST_ON_EDGE = 0.85;
/** A piece taken for its color goes where its line to the ground is at most this share of its line to the thing; one taken for the edges comes along where it is this many times that line. */
const SHADE_LINE = 0.6, INSIDE_LINE = 1.1;
/** Most of the thing that a piece may be which neither look took, the least step from it to the ground, and the most it may be darker: sand seen between a dog's legs is more or has no edge to the sand beside it, and the shade under a thing has less than half the ground's light. */
const SMALL_PIECE = 0.03, SMALL_STEP = 0.4, DEEP_SHADE = 0.7;
/** Most of the thing that may be ground which ran on into it. */
const MOST_DRAINED = 0.3;
/** Smallest enclosed hole opened again (in cells and as a share of the thing), least share of its cells on the ground's side, least share of its rim on a plain edge, and most brighter than the ground beside the thing (a white label or glint is brighter than the ground). */
const LEAST_HOLE = 40, LEAST_HOLE_SHARE = 0.01, HOLE_GROUND = 0.85, HOLE_EDGE = 0.9, HOLE_BRIGHT = 1.15;
/** Handle-rim geometry for reopened holes: thickest handle wall (as a share of the photo and of the thing), least rim share crossing to outside, and four-sided / upright panel limits that keep bottle labels filled. */
const HOLE_HANDLE = 0.08, HOLE_THING_REACH = 0.22, HOLE_THIN = 0.4, HOLE_THIN_FREE = 0.55, HOLE_SIDE_THIN = 0.5, HOLE_SIDE_BLOCKED = 0.2;
const HOLE_FOUR = 0.86, HOLE_FOUR_MAX = 1.15, HOLE_BOX = 0.88;
/** Foot-shade bounds: where the lower part starts, how much of the thing a cast shadow may take, brightness/hue/grain closeness to nearby ground, and soft-edge reach. */
const FOOT_FROM = 0.55, SHADE_SEED_DARK = 0.12, SHADE_SEED_HUE = 0.35, MOST_SHADE = 0.55, SHADE_HELD = 0.95;
const SHADE_LUM = 0.78, SHADE_HUE = 0.22, SHADE_SOFT = 0.12, SHADE_GRAIN_LOW = 0.4, SHADE_GRAIN_HIGH = 3, GRAIN_FLOOR = 0.004;
const SHADE_TAIL_LUM = 0.42, SHADE_TAIL_HUE_MARGIN = 0.65;

interface ThingUnderClick {
  readonly width: number;
  readonly height: number;
  /** The share of the thing's outline that lies on an edge of the photo. */
  readonly onEdge: number;
  /** 255 inside the thing, 0 outside. */
  readonly seed: Uint8Array;
  /** The same for what the thing stands on or lies in, where that is a thing as well. */
  readonly larger: Uint8Array | null;
  /** Enclosed background openings cleared from `seed` (1 inside an opening, 0 elsewhere), or null when none were opened. */
  readonly holes: Uint8Array | null;
}

/** Mean sRGB and smoothed brightness/hue per cell, computed in one pass over the preview photo. */
function readGrid({ data, height, width }: ClickGridPhoto, w: number, h: number): { readonly rgb: Float32Array; readonly look: Float32Array } {
  const sum = new Float32Array(w * h * 4), rgb = new Float32Array(w * h * 3), out = new Float32Array(w * h * 3), across = new Float32Array(w * h * 3);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = (row + Math.min(w - 1, Math.floor((x + 0.5) * w / width))) * 4;
      sum[g]! += data[p]!; sum[g + 1]! += data[p + 1]!; sum[g + 2]! += data[p + 2]!; sum[g + 3]! += 1;
    }
  }
  for (let i = 0; i < w * h; i += 1) {
    const n = Math.max(1, sum[i * 4 + 3]!), r = sum[i * 4]! / n, g = sum[i * 4 + 1]! / n, b = sum[i * 4 + 2]! / n, mean = (r + g + b) / 3;
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    out[i * 3] = Math.log(mean + DARK); out[i * 3 + 1] = (r - mean) / (mean + DARK) * HUE; out[i * 3 + 2] = (b - mean) / (mean + DARK) * HUE;
  }
  for (const [from, to, side] of [[out, across, 1], [across, out, w]] as const) for (let i = 0; i < w * h; i += 1) {
    const x = i % w, a = side === 1 ? x > 0 : i >= w, b = side === 1 ? x < w - 1 : i < w * (h - 1);
    for (let c = 0; c < 3; c += 1) to[i * 3 + c] = (from[(a ? i - side : i) * 3 + c]! + 2 * from[i * 3 + c]! + from[(b ? i + side : i) * 3 + c]!) / 4;
  }
  return { rgb, look: out };
}

/** High-pass relative luminance grain per cell read from the photo at its working size inside `[x0..x1, y0..y1]`. */
function readGrain({ data, height, width }: ClickGridPhoto, w: number, h: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const grain = new Float32Array(w * h), cnt = new Uint32Array(w * h);
  const px0 = Math.max(1, Math.floor(x0 * width / w)), px1 = Math.min(width - 2, Math.ceil((x1 + 1) * width / w));
  const py0 = Math.max(1, Math.floor(y0 * height / h)), py1 = Math.min(height - 2, Math.ceil((y1 + 1) * height / h));
  const stride = width * 4;
  for (let y = py0; y <= py1; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = px0; x <= px1; x += 1) {
      const p = (y * width + x) * 4, lum = (data[p]! + data[p + 1]! + data[p + 2]!) / 3;
      const avg = (
        data[p - 4]! + data[p - 3]! + data[p - 2]!
        + data[p + 4]! + data[p + 5]! + data[p + 6]!
        + data[p - stride]! + data[p - stride + 1]! + data[p - stride + 2]!
        + data[p + stride]! + data[p + stride + 1]! + data[p + stride + 2]!
      ) / 12;
      const g = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      grain[g]! += Math.abs(lum - avg) / (lum + DARK);
      cnt[g]! += 1;
    }
  }
  for (let i = 0; i < w * h; i += 1) if (cnt[i]) grain[i]! /= cnt[i]!;
  return grain;
}

/** The largest single step on the easiest way from `starts` to every cell, optionally restricted to `allow`. */
function wayFrom(starts: readonly number[], look: Float32Array, w: number, h: number, allow?: Uint8Array): Float32Array {
  const way = new Float32Array(w * h).fill(Infinity), buckets: number[][] = Array.from({ length: 512 }, () => []), slot = (d: number) => Math.min(511, Math.floor(d * 256));
  for (const i of starts) { way[i] = 0; buckets[0]!.push(i); }
  for (const bucket of buckets) for (let k = 0; k < bucket.length; k += 1) {
    const i = bucket[k]!, x = i % w, own = way[i]!;
    if (buckets[slot(own)] !== bucket) continue;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) {
      if (!inside || (allow && !allow[j])) continue;
      const d = Math.max(own, Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!));
      if (d < way[j]!) { way[j] = d; buckets[slot(d)]!.push(j); }
    }
  }
  return way;
}

/** Separable `[0.25, 0.5, 0.25]` smoothing along each axis of the 3D color table; equivalent to a 27-point scatter per cell. */
function smoothTable(raw: Float32Array): Float32Array {
  const size = TONES * LEANS * LEANS, plane = LEANS * LEANS, a = new Float32Array(size), b = new Float32Array(size);
  for (let i = 1; i < size - 1; i += 1) a[i] = raw[i - 1]! * 0.25 + raw[i]! * 0.5 + raw[i + 1]! * 0.25;
  for (let t = 0; t < TONES; t += 1) {
    const base = t * plane;
    for (let r = 1; r < LEANS - 1; r += 1) for (let k = 0; k < LEANS; k += 1) {
      const i = base + r * LEANS + k;
      b[i] = a[i - LEANS]! * 0.25 + a[i]! * 0.5 + a[i + LEANS]! * 0.25;
    }
  }
  a.fill(0);
  for (let t = 1; t < TONES - 1; t += 1) {
    const base = t * plane;
    for (let k = 0; k < plane; k += 1) {
      const i = base + k;
      a[i] = b[i - plane]! * 0.25 + b[i]! * 0.5 + b[i + plane]! * 0.25;
    }
  }
  return a;
}

/** How much more often each cell's color stands on side 1 than on side 0 of `side` (-1 counts for neither), as a logarithm. */
function tellByColour(look: Float32Array, side: Int8Array): Float32Array {
  const bin = (i: number, shade = 1): number => {
    const own = Math.exp(look[i * 3]!), mean = Math.max(1, own - DARK), dark = mean * shade + DARK;
    // The last levels count for less in a lean, so a hue pales as its shade deepens.
    const lean = (v: number): number => Math.max(1, Math.min(LEANS - 2, Math.floor((v * shade * own / dark / HUE / LEAN_RANGE + 0.5) * LEANS)));
    return (Math.max(1, Math.min(TONES - 2, Math.floor((Math.log(dark) - 2.3) / 3.3 * TONES))) * LEANS + lean(look[i * 3 + 1]!)) * LEANS + lean(look[i * 3 + 2]!);
  };
  const raw = [new Float32Array(TONES * LEANS * LEANS), new Float32Array(TONES * LEANS * LEANS)], counts = [0, 0];
  for (let i = 0; i < side.length; i += 1) if (side[i]! >= 0) {
    const s = side[i]!, table = raw[s]!;
    counts[s]! += 1;
    table[bin(i)]! += 1;
    for (const shade of s ? LIGHTS : SHADES) table[bin(i, shade)]! += s ? LIT : 1;
  }
  const tables = [smoothTable(raw[0]!), smoothTable(raw[1]!)];
  const inv0 = 1 / Math.max(1, counts[0]!), inv1 = 1 / Math.max(1, counts[1]!);
  return Float32Array.from(side, (_, i) => { const at = bin(i); return Math.log((tables[1]![at]! * inv1 + UNSEEN) / (tables[0]![at]! * inv0 + UNSEEN)); });
}

/** The cells joined to `start` where `on` is set. */
export function joinedTo(start: number, on: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h, out = new Uint8Array(n);
  if (!on[start]) return out;
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  out[start] = 1;
  q[tail++] = start;
  while (head < tail) {
    const i = q[head++]!, x = i % w;
    if (x > 0 && on[i - 1] && !out[i - 1]) { out[i - 1] = 1; q[tail++] = i - 1; }
    if (x < w - 1 && on[i + 1] && !out[i + 1]) { out[i + 1] = 1; q[tail++] = i + 1; }
    if (i >= w && on[i - w] && !out[i - w]) { out[i - w] = 1; q[tail++] = i - w; }
    if (i < n - w && on[i + w] && !out[i + w]) { out[i + w] = 1; q[tail++] = i + w; }
  }
  return out;
}

/** `on` with all that it holds on every side (flooding outside from all four image borders). */
export function filled(on: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h, outside = new Uint8Array(n), q = new Int32Array(n);
  let head = 0, tail = 0;
  const push = (i: number) => { if (!on[i] && !outside[i]) { outside[i] = 1; q[tail++] = i; } };
  for (let x = 0; x < w; x += 1) { push(x); push(n - w + x); }
  for (let y = 0; y < h; y += 1) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const i = q[head++]!, x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Red-black SOR relaxation bringing `share` (0 ground, 1 thing) to agree with bonded neighbours and `told`. */
export function relaxGrid(
  across: Float32Array,
  down: Float32Array,
  told: Float32Array,
  share: Float32Array,
  w: number,
  h: number,
  rounds: number,
  omega: number,
): void {
  const n = w * h, weigh = new Float32Array(n), own = new Float32Array(n), keep = 1 - omega;
  for (let i = 0; i < n; i += 1) {
    const word = told[i]!;
    const sum = (i % w ? across[i - 1]! : 0) + across[i]! + (i >= w ? down[i - w]! : 0) + down[i]! + Math.abs(word);
    weigh[i] = sum > 0 ? omega / sum : 0;
    own[i] = Math.max(0, word);
  }
  for (let pass = 0; pass < rounds; pass += 1) {
    for (let half = 0; half < 2; half += 1) {
      for (let gy = 1; gy < h - 1; gy += 1) {
        for (let i = gy * w + 1 + ((gy + half) & 1), end = gy * w + w - 1; i < end; i += 2) {
          share[i] = share[i]! * keep + weigh[i]! * (across[i - 1]! * share[i - 1]! + across[i]! * share[i + 1]! + down[i - w]! * share[i - w]! + down[i]! * share[i + w]! + own[i]!);
        }
      }
    }
  }
}

let cachedGrid: PreparedClickGrid | null = null;

function photoStamp({ width, height, data, key }: ClickGridPhoto): string {
  if (key) return `${width}:${height}:${key}`;
  // Hash every pixel (never stride-skipping) so local edits anywhere in the photo invalidate the grid cache.
  let h1 = Math.imul(width, 2654435761) >>> 0, h2 = Math.imul(height, 2246822519) >>> 0;
  if ((data.byteOffset & 3) === 0 && (data.byteLength & 3) === 0) {
    const u32 = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
    for (let i = 0; i < u32.length; i += 1) {
      const v = u32[i]!;
      h1 = Math.imul(h1 ^ v, 2654435761) >>> 0;
      h2 = (Math.imul(h2, 2246822519) ^ (v + i)) >>> 0;
    }
  } else {
    for (let i = 0; i < data.length; i += 4) {
      const v = (data[i]! | (data[i + 1]! << 8) | (data[i + 2]! << 16) | (data[i + 3]! << 24)) >>> 0;
      h1 = Math.imul(h1 ^ v, 2654435761) >>> 0;
      h2 = (Math.imul(h2, 2246822519) ^ (v + (i >>> 2))) >>> 0;
    }
  }
  return `${width}:${height}:${h1.toString(36)}:${h2.toString(36)}`;
}

/** Shared 320 px grid preparation cached per photo content key so `thingUnderClick` and `clickThingCandidate` downsample once. */
export function preparedClickGridOf(photo: ClickGridPhoto): PreparedClickGrid | null {
  const scale = Math.min(1, GRID / Math.max(photo.width, photo.height)), w = Math.round(photo.width * scale), h = Math.round(photo.height * scale);
  if (w < 48 || h < 48 || photo.data.length !== photo.width * photo.height * 4) return null;
  const key = photoStamp(photo);
  if (cachedGrid && cachedGrid.key === key && cachedGrid.w === w && cachedGrid.h === h) return cachedGrid;
  const n = w * h, { rgb, look } = readGrid(photo, w, h), rim: number[] = [];
  for (let i = 0; i < n; i += 1) { const gx = i % w, gy = (i - gx) / w; if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) rim.push(i); }
  const far = wayFrom(rim, look, w, h), across = new Float32Array(n), down = new Float32Array(n), steps: number[] = [];
  const step = (i: number, j: number): number => Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!);
  for (let i = 0; i < n; i += 1) {
    if (i % w < w - 1) { across[i] = step(i, i + 1); steps.push(across[i]!); }
    if (i < n - w) { down[i] = step(i, i + w); steps.push(down[i]!); }
  }
  const quiet = Math.max(0.012, steps.sort((a, b) => a - b)[Math.floor(steps.length * 0.7)]!) * 2, bond = (d: number): number => Math.exp(-((d / quiet) ** 2)) + 0.003;
  for (let i = 0; i < n; i += 1) { across[i] = i % w < w - 1 ? bond(across[i]!) : 0; down[i] = i < n - w ? bond(down[i]!) : 0; }
  cachedGrid = { key, w, h, rgb, look, rim, far, across, down, quiet };
  return cachedGrid;
}

/** What stands under a click at `x`, `y` (0 to 1), or null where that is the ground or no thing of its own. */
export function thingUnderClick(photo: ClickGridPhoto, x: number, y: number): ThingUnderClick | null {
  const prepared = preparedClickGridOf(photo);
  if (!prepared) return null;
  const { w, h, look, rim, far, across, down, quiet } = prepared, n = w * h;
  const cx = Math.max(PATCH, Math.min(w - 1 - PATCH, Math.floor(x * w))), cy = Math.max(PATCH, Math.min(h - 1 - PATCH, Math.floor(y * h)));
  const patch: number[] = [], click = cy * w + cx;
  for (let dy = -PATCH; dy <= PATCH; dy += 1) for (let dx = -PATCH; dx <= PATCH; dx += 1) patch.push(click + dy * w + dx);
  const near = wayFrom(patch, look, w, h), side = new Int8Array(n);
  for (let i = 0; i < n; i += 1) side[i] = near[i]! < far[i]! * PLAIN ? 1 : far[i]! < near[i]! * PLAIN ? 0 : -1;
  for (const i of patch) side[i] = 1;
  for (const i of rim) side[i] = 0;
  const step = (i: number, j: number): number => Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!);
  // What the thing holds all round is part of it; thin threads that lead over to something else are not.
  const whole = (cells: Uint8Array): Uint8Array => {
    const full = filled(cells, w, h);
    return filled(joinedTo(click, squareMost(squareMost(full, w, h, 1, 0), w, h, 1, 1).map((v, i) => v & full[i]!), w, h), w, h).map(v => v * 255);
  };
  const relax = (told: Float32Array, share: Float32Array): void => { relaxGrid(across, down, told, share, w, h, ROUNDS, 1.8); };
  /**
   * The piece joined to `start` that `within` takes, the mean step along its lines to the ground and to the thing, how much
   * darker than the ground it is there, and how many times as long as its line to the ground that to the thing is. `beyond`
   * names the side of what is not in it, below 0 neither.
   */
  const pieceAt = (start: number, seen: Uint8Array, within: (i: number) => boolean, beyond: (i: number) => number): { piece: number[]; ground: number; thing: number; darker: number; held: number } => {
    const piece = [start], sum = [0, 0], length = [0, 0];
    let darker = 0;
    seen[start] = 1;
    for (let k = 0; k < piece.length; k += 1) for (const by of [1, -1, w, -w]) {
      const i = piece[k]!, j = i + by, gx = j % w, gy = (j - gx) / w;
      if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM) continue;
      if (within(j)) { if (!seen[j]) { seen[j] = 1; piece.push(j); } continue; }
      const to = beyond(j);
      if (to >= 0) { sum[to]! += step(i - by, j + by); length[to]! += 1; }
      if (to === 0) darker += look[(j + by) * 3]! - look[(i - by) * 3]!;
    }
    const ground = Math.max(1, length[0]!);
    return { piece, ground: sum[0]! / ground, thing: sum[1]! / Math.max(1, length[1]!), darker: darker / ground, held: length[1]! / ground };
  };
  /** Bridges wider gaps (bright mug rims, sunlit shoe heels) only where the thing holds the gap on most sides and it is not ground sitting in a concave bay. */
  const joinClose = (raw: Uint8Array): Uint8Array => {
    const tight = squareMost(squareMost(raw, w, h, JOIN, 1), w, h, JOIN, 0);
    const wide = squareMost(squareMost(raw, w, h, WIDE_JOIN, 1), w, h, WIDE_JOIN, 0);
    const out = tight.slice(), seen = new Uint8Array(n);
    for (let start = 0; start < n; start += 1) {
      if (seen[start] || !wide[start] || tight[start]) continue;
      const { piece, ground, thing, held } = pieceAt(start, seen, j => wide[j]! > 0 && !tight[j], j => Number(tight[j]! > 0));
      if (held >= JOIN_HELD && (ground === 0 || ground >= EDGE || thing < EDGE * 2)) for (const i of piece) out[i] = 1;
    }
    return out;
  };
  /** Enclosed openings in the unclosed final color look (smoothed only by radius 1 so narrow handles <= 6 cells wide stay visible). */
  let closedHoles: Uint8Array = new Uint8Array(n);
  /** The cells of the thing once neighbours, edges and colors agree, from a first look by color or by the plain places alone. */
  const settle = (byColour: boolean): Uint8Array => {
    const sides = side.slice(), share = Float32Array.from(side, v => v < 0 ? 0.5 : v);
    let on: Uint8Array = new Uint8Array(n), lastRaw: Uint8Array = new Uint8Array(n);
    for (let round = 0; round < LOOKS; round += 1) {
      const told = round || byColour ? tellByColour(look, sides) : Float32Array.from(side, v => v < 0 ? 0 : v ? MOST_TOLD : -MOST_TOLD);
      for (let i = 0; i < n; i += 1) told[i] = Math.max(-MOST_TOLD, Math.min(MOST_TOLD, told[i]!)) * OWN_WORD;
      for (const i of patch) told[i] = FIRM;
      for (const i of rim) told[i] = -FIRM;
      relax(told, share);
      // Parts of one thing that a thin light or dark line parts, a mug and its inside, are one.
      const raw = Uint8Array.from(share, v => Number(v >= 0.5));
      on = joinedTo(click, joinClose(raw), w, h);
      lastRaw = raw;
      sides.set(on);
    }
    if (byColour) {
      const rawSmooth = squareMost(squareMost(lastRaw, w, h, 1, 1), w, h, 1, 0);
      const fullRaw = filled(rawSmooth, w, h);
      closedHoles = fullRaw.map((v, i) => Number(v > 0 && !lastRaw[i]));
    }
    return whole(on);
  };
  const size = (cells: Uint8Array): number => cells.reduce((sum, v) => sum + Number(v > 0), 0);
  /** The share of an outline that lies on an edge of the photo; half of a lampshade ends where the light does, not at one. */
  const onEdge = (cells: Uint8Array): number => {
    let outline = 0, held = 0;
    for (let i = 0; i < n; i += 1) {
      const gx = i % w, gy = (i - gx) / w;
      if (!cells[i] || gx <= RIM || gy <= RIM || gx >= w - 1 - RIM || gy >= h - 1 - RIM || (cells[i - 1] && cells[i + 1] && cells[i - w] && cells[i + w])) continue;
      outline += 1;
      held += Number(Math.max(step(i - 2, i + 2), step(i - w * 2, i + w * 2)) >= EDGE);
    }
    return held / Math.max(1, outline);
  };
  /** A wall has edges all round as well, but ends at the photo's rim. */
  const sound = (cells: Uint8Array): boolean => onEdge(cells) >= LEAST_ON_EDGE && rim.reduce((sum, i) => sum + Number(cells[i]! > 0), 0) <= rim.length * MOST_ON_RIM;
  /**
   * What the look by color gives, but for the pieces on which the look by edges differs: such a piece is of the side from
   * which the weaker edge parts it, and of the ground where no edge parts it from that. So the shade of a mug goes, and its
   * inside comes along.
   */
  const agreed = (colours: Uint8Array, edges: Uint8Array): Uint8Array => {
    const out = colours.map(v => Number(v > 0)), seen = new Uint8Array(n);
    for (let start = 0; start < n; start += 1) {
      if (seen[start] || colours[start] === edges[start]) continue;
      const had = colours[start]!, { piece, ground, thing, held } = pieceAt(start, seen, j => colours[j] !== edges[j] && colours[j] === had, j => colours[j] !== edges[j] ? -1 : Number(colours[j]! > 0));
      if (had ? ground < Math.max(EDGE, thing * SHADE_LINE) : ground > thing * INSIDE_LINE && held > 0.1) for (const i of piece) out[i] = Number(!had);
    }
    return whole(out);
  };
  /**
   * The thing with the small pieces that neither look took, though they are no plain ground: thing and ground held fast, what
   * lies between is settled once more, and what the thing holds on most sides joins where a plain edge parts it from the
   * ground, unless it is the thing's own deep shade. The forehead of a dog has the color of the sand, and hangs on the rest
   * by the narrow bridge between its eyes.
   */
  const completed = (cells: Uint8Array): Uint8Array => {
    const share = Float32Array.from(side, (v, i) => cells[i] ? 1 : v ? 0.5 : 0), out = cells.map(v => Number(v > 0)), seen = new Uint8Array(n), most = size(cells) * SMALL_PIECE;
    relax(Float32Array.from(side, (v, i) => cells[i] ? FIRM : v ? 0 : -FIRM), share);
    // The blurred cell or two along the thing's own edge are no piece of it.
    const free = squareMost(squareMost(Uint8Array.from(share, (v, i) => Number(!cells[i] && v >= 0.5)), w, h, 1, 0), w, h, 1, 1);
    for (let start = 0; start < n; start += 1) {
      if (seen[start] || !free[start]) continue;
      const { piece, ground, darker, held } = pieceAt(start, seen, j => free[j]! > 0, j => Number(cells[j]! > 0));
      if (piece.length <= most && held >= 1 && ground >= SMALL_STEP && darker <= DEEP_SHADE) for (const i of piece) out[i] = 1;
    }
    return whole(out);
  };
  /**
   * The thing without the ground that runs on inside it. From where the outline lies on no edge, quiet places are followed
   * inwards, and what they fill goes when a plain edge parts it from the thing and none from the ground: sand taken along
   * with a paw, and the beach seen between a dog's ear and its back.
   */
  const drained = (cells: Uint8Array): Uint8Array => {
    const out = cells.map(v => Number(v > 0)), quietly = new Uint8Array(n), run: number[] = [], seen = new Uint8Array(n), most = size(cells) * MOST_DRAINED;
    const take = (i: number): void => {
      const gx = i % w, gy = (i - gx) / w;
      if (cells[i] && !quietly[i] && gx > RIM && gy > RIM && gx < w - 1 - RIM && gy < h - 1 - RIM) { quietly[i] = 1; run.push(i); }
    };
    for (let i = w * (RIM + 1); i < n - w * (RIM + 1); i += 1) for (const by of [1, -1, w, -w]) if (cells[i] && !cells[i + by] && step(i - by, i + by * 2) < EDGE) take(i);
    for (let k = 0; k < run.length; k += 1) for (const by of [1, -1, w, -w]) if (step(run[k]!, run[k]! + by) <= quiet) take(run[k]! + by);
    for (const start of run) {
      if (seen[start]) continue;
      const { piece, ground, thing } = pieceAt(start, seen, j => quietly[j]! > 0, j => Number(cells[j]! > 0));
      if (piece.length <= most && ground < Math.min(EDGE, thing) * SHADE_LINE && !piece.includes(click)) {
        for (const i of piece) out[i] = 0;
        // Do not let draining a small bridge snap off a larger connected part of the thing (e.g. a sofa arm over a throw).
        const kept = joinedTo(click, squareMost(squareMost(out, w, h, 1, 0), w, h, 1, 1).map((v, i) => v & out[i]!), w, h);
        if (size(out) - size(kept) > piece.length) for (const i of piece) out[i] = 1;
      }
    }
    return whole(out);
  };
  /** Share of `cells` filled by a four-sided polygon through their outermost points; 0 when a side is missing. */
  const fourSided = (cells: readonly number[]): number => {
    const far = (score: (gx: number, gy: number) => number): readonly [number, number, number] => {
      let best = -Infinity, bx = 0, by = 0;
      for (const i of cells) { const gx = i % w, gy = (i - gx) / w, val = score(gx, gy); if (val > best) { best = val; bx = gx; by = gy; } }
      return [bx, by, best];
    };
    const s0 = cells[0]!, sx = s0 % w, sy = (s0 - sx) / w;
    const [px, py] = far((gx, gy) => Math.hypot(gx - sx, gy - sy));
    const [qx, qy, len] = far((gx, gy) => Math.hypot(gx - px, gy - py));
    const sideOf = (gx: number, gy: number): number => ((qx - px) * (gy - py) - (qy - py) * (gx - px)) / Math.max(1, len);
    const up = far(sideOf)[2] + 0.5, down = far((gx, gy) => -sideOf(gx, gy))[2] + 0.5;
    return Math.min(up, down) < Math.max(up, down) * 0.35 ? 0 : (len + 1) * (up + down) / 2 / cells.length;
  };
  /** Re-opens holes that `filled()` closed when they sit behind a thin handle rim, stand on the ground's side, and have a plain edge all round. */
  const withOpenHoles = (cells: Uint8Array): { readonly seed: Uint8Array; readonly holes: Uint8Array | null } => {
    const holeMask = new Uint8Array(n);
    let any = false, cMinX = w, cMaxX = 0, cMinY = h, cMaxY = 0;
    for (let i = 0; i < n; i += 1) {
      if (!cells[i]) continue;
      const gx = i % w, gy = (i - gx) / w;
      if (gx < cMinX) cMinX = gx; if (gx > cMaxX) cMaxX = gx;
      if (gy < cMinY) cMinY = gy; if (gy > cMaxY) cMaxY = gy;
      if (closedHoles[i]) { holeMask[i] = 1; any = true; }
    }
    if (!any) return { seed: cells, holes: null };
    // Only still-enclosed interior holes count; pieces touching the rim or the outside of `cells` belong to the outer outline.
    const touchesOut = new Uint8Array(n), q: number[] = [];
    for (let gy = 0; gy < h; gy += 1) for (let gx = 0; gx < w; gx += 1) {
      const i = gy * w + gx;
      if (!holeMask[i]) continue;
      if (gx < RIM || gy < RIM || gx >= w - RIM || gy >= h - RIM || !cells[i - 1] || !cells[i + 1] || !cells[i - w] || !cells[i + w]) {
        touchesOut[i] = 1; q.push(i);
      }
    }
    for (let k = 0; k < q.length; k += 1) {
      const i = q[k]!, gx = i % w, gy = (i - gx) / w;
      for (const [j, ok] of [[i - 1, gx > 0], [i + 1, gx < w - 1], [i - w, gy > 0], [i + w, gy < h - 1]] as const) {
        if (ok && holeMask[j] && !touchesOut[j]) { touchesOut[j] = 1; q.push(j); }
      }
    }
    any = false;
    for (let i = 0; i < n; i += 1) { if (touchesOut[i]) holeMask[i] = 0; if (holeMask[i]) any = true; }
    if (!any) return { seed: cells, holes: null };
    const tell = tellByColour(look, Int8Array.from(cells, (v, i) => v ? (holeMask[i] ? -1 : 1) : 0));
    const leastHole = Math.max(LEAST_HOLE, size(cells) * LEAST_HOLE_SHARE);
    const reach = Math.min(Math.round(Math.max(w, h) * HOLE_HANDLE), Math.max(4, Math.round(Math.min(cMaxX - cMinX + 1, cMaxY - cMinY + 1) * HOLE_THING_REACH)));
    const out = cells.slice(), seen = new Uint8Array(n);
    let opened: Uint8Array | null = null;
    for (let sy = RIM; sy < h - RIM; sy += 1) for (let sx = RIM; sx < w - RIM; sx += 1) {
      const start = sy * w + sx;
      if (seen[start] || !holeMask[start]) continue;
      const { piece } = pieceAt(start, seen, j => holeMask[j]! > 0, j => Number(cells[j]! > 0));
      if (piece.length < leastHole || piece.includes(click)) continue;
      const inPiece = new Uint8Array(n);
      let hMinX = w, hMaxX = 0, hMinY = h, hMaxY = 0, holeLum = 0;
      for (const p of piece) {
        inPiece[p] = 1;
        const px = p % w, py = (p - px) / w;
        if (px < hMinX) hMinX = px; if (px > hMaxX) hMaxX = px;
        if (py < hMinY) hMinY = py; if (py > hMaxY) hMaxY = py;
        holeLum += Math.exp(look[p * 3]!) - DARK;
      }
      let neg = 0, edged = 0, perim = 0, thin = 0;
      const dirTot = [0, 0, 0, 0], dirThin = [0, 0, 0, 0];
      for (const p of piece) {
        if (tell[p]! < 0) neg += 1;
        const px = p % w, py = (p - px) / w;
        for (const [by, most, dIdx] of [[-1, px, 0], [1, w - 1 - px, 1], [-w, py, 2], [w, h - 1 - py, 3]] as const) {
          const nb = p + by;
          if (inPiece[nb]) continue;
          perim += 1; dirTot[dIdx]! += 1;
          if (step(p - by, nb + by) >= EDGE) edged += 1;
          let k = 1;
          while (k <= Math.min(reach, most) && cells[p + by * k]) k += 1;
          if (k <= reach && k <= most && !cells[p + by * k]) { thin += 1; dirThin[dIdx]! += 1; }
        }
      }
      if (neg < piece.length * HOLE_GROUND || edged < perim * HOLE_EDGE) continue;
      // A handle opening sits behind a thin rim without thick body blocking both opposite sides; a label on a bottle or box has thick body above and below (or on all sides) and is rejected even when its color matches the backdrop.
      const thinShare = thin / Math.max(1, perim);
      const dirRatios = dirTot.map((tot, idx) => dirThin[idx]! / Math.max(1, tot));
      const thinSides = dirRatios.filter(r => r >= HOLE_SIDE_THIN).length;
      const oppositeBlocked = (dirRatios[0]! < HOLE_SIDE_BLOCKED && dirRatios[1]! < HOLE_SIDE_BLOCKED) || (dirRatios[2]! < HOLE_SIDE_BLOCKED && dirRatios[3]! < HOLE_SIDE_BLOCKED);
      const four = fourSided(piece), boxFill = piece.length / ((hMaxX - hMinX + 1) * (hMaxY - hMinY + 1));
      const isPanel = (four >= HOLE_FOUR && four < HOLE_FOUR_MAX) || boxFill >= HOLE_BOX;
      if (thinShare < HOLE_THIN || oppositeBlocked) continue;
      if (thinSides < 3 && (isPanel || thinShare < HOLE_THIN_FREE)) continue;
      // Ground seen through a handle is never far brighter than the lit ground nearby; a white label or bright spot is.
      const gLums: number[] = [];
      const pad = Math.max(24, Math.max(hMaxX - hMinX, hMaxY - hMinY) * 2);
      for (let gy = Math.max(RIM, hMinY - pad); gy <= Math.min(h - 1 - RIM, hMaxY + pad); gy += 1) {
        for (let gx = Math.max(RIM, hMinX - pad); gx <= Math.min(w - 1 - RIM, hMaxX + pad); gx += 1) {
          const gi = gy * w + gx;
          if (!cells[gi]) gLums.push(Math.exp(look[gi * 3]!) - DARK);
        }
      }
      if (gLums.length) {
        gLums.sort((a, b) => a - b);
        if (holeLum / piece.length > gLums[Math.floor(gLums.length * 0.9)]! * HOLE_BRIGHT) continue;
      }
      opened ??= new Uint8Array(n);
      for (const p of piece) { out[p] = 0; opened[p] = 1; }
    }
    return { seed: out, holes: opened };
  };
  /** Drops cast shade hanging on the thing's foot: darker than the nearby ground, matching its hue and working-size grain, with a soft reach to it. */
  const unshaded = (cells: Uint8Array): Uint8Array => {
    const on = cells.map(v => Number(v > 0)), area0 = size(on);
    if (area0 < 100) return cells;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    for (let i = 0; i < n; i += 1) if (on[i]) {
      const gx = i % w, gy = (i - gx) / w;
      if (gx < minX) minX = gx; if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy; if (gy > maxY) maxY = gy;
    }
    const footY = Math.floor(minY + (maxY - minY) * FOOT_FROM), seeds: number[] = [], isSeed = new Uint8Array(n);
    let softSeeds = 0;
    for (let gy = Math.max(RIM + 1, footY); gy < h - 1 - RIM; gy += 1) {
      const row = gy * w;
      for (let gx = RIM + 1; gx < w - 1 - RIM; gx += 1) {
        const i = row + gx;
        if (!on[i]) continue;
        for (const by of [1, -1, w, -w]) {
          if (on[i + by]) continue;
          const outCell = i + by * 2, ogx = outCell % w, ogy = (outCell - ogx) / w;
          if (ogx < RIM || ogx >= w - RIM || ogy < RIM || ogy >= h - RIM || on[outCell]) continue;
          const inCell = i - by;
          const dL = look[outCell * 3]! - look[inCell * 3]!;
          const dH = Math.hypot(look[outCell * 3 + 1]! - look[inCell * 3 + 1]!, look[outCell * 3 + 2]! - look[inCell * 3 + 2]!);
          if (dL > SHADE_SEED_DARK && dH < SHADE_SEED_HUE) {
            // Seed from the outside ground cell so sharp object walls pay their full ground-to-object step instead of 0.
            const gCell = i + by;
            if (!isSeed[gCell]) { isSeed[gCell] = 1; seeds.push(gCell); }
            if (step(inCell, outCell) < EDGE) softSeeds += 1;
          }
        }
      }
    }
    if (seeds.length < 12 || softSeeds < 3) return cells;
    const lowerOn = on.map((v, i) => Number(isSeed[i]! > 0 || (v > 0 && ((i - (i % w)) / w) >= footY)));
    const fromClick = wayFrom(patch.filter(i => on[i]), look, w, h, on);
    const fromShade = wayFrom(seeds, look, w, h, lowerOn);
    // Crumbs or spots enclosed inside the shadow stay in `rawCand` instead of inflating `held` as disconnected thing islands.
    const core = joinedTo(click, on.map((v, i) => Number(v > 0 && !(fromShade[i]! < fromClick[i]!))), w, h);
    const rawCand = on.map((v, i) => Number(v > 0 && !core[i]));
    // Strip 1-2 cell dark rim slivers climbing the side of the thing without detaching the shadow from its outer ground border.
    const ext = squareMost(squareMost(rawCand.map((v, i) => Number(v > 0 || !on[i])), w, h, 2, 0), w, h, 2, 1);
    const cand = rawCand.map((v, i) => v & ext[i]!);
    let grain: Float32Array | null = null, dropped = false;
    const out = on.slice(), seen = new Uint8Array(n);
    for (let sy = RIM; sy < h - RIM; sy += 1) for (let sx = RIM; sx < w - RIM; sx += 1) {
      const start = sy * w + sx;
      if (seen[start] || !cand[start]) continue;
      const { piece, thing, held } = pieceAt(start, seen, j => cand[j]! > 0, j => Number(on[j]! > 0));
      if (piece.length < 30 || piece.length > area0 * MOST_SHADE || piece.includes(click)) continue;
      grain ??= readGrain(photo, w, h, Math.max(0, minX - 12), Math.max(0, minY - 12), Math.min(w - 1, maxX + 12), Math.min(h - 1, maxY + 12));
      const inPiece = new Uint8Array(n), ringSeen = new Uint8Array(n), pGr: number[] = [], gGr: number[] = [];
      let pySum = 0, pL = 0, pH1 = 0, pH2 = 0, softG = 0, totG = 0, gL = 0, gH1 = 0, gH2 = 0, gCnt = 0;
      for (const p of piece) {
        inPiece[p] = 1; pySum += (p - (p % w)) / w;
        pL += Math.exp(look[p * 3]!) - DARK; pH1 += look[p * 3 + 1]! / HUE; pH2 += look[p * 3 + 2]! / HUE; pGr.push(grain[p]!);
      }
      for (const p of piece) {
        const px = p % w, py = (p - px) / w;
        for (const by of [1, -1, w, -w]) {
          const nb = p + by;
          if (inPiece[nb] || on[nb]) continue;
          totG += 1;
          if (step(p - by, nb + by) < EDGE) softG += 1;
          for (let k = 3; k <= 10; k += 1) {
            const gx = px + (by === 1 ? k : by === -1 ? -k : 0), gy = py + (by === w ? k : by === -w ? -k : 0);
            if (gx < RIM || gx >= w - RIM || gy < RIM || gy >= h - RIM) break;
            const gi = gy * w + gx;
            if (on[gi]) break;
            if (!ringSeen[gi]) {
              ringSeen[gi] = 1;
              gL += Math.exp(look[gi * 3]!) - DARK; gH1 += look[gi * 3 + 1]! / HUE; gH2 += look[gi * 3 + 2]! / HUE;
              gGr.push(grain[gi]!); gCnt += 1;
            }
          }
        }
      }
      if (!totG || gCnt < 20) continue;
      pGr.sort((a, b) => a - b); gGr.sort((a, b) => a - b);
      const pMedG = pGr[pGr.length >> 1]!, gMedG = gGr[gGr.length >> 1]!;
      pL /= piece.length; pH1 /= piece.length; pH2 /= piece.length;
      gL /= gCnt; gH1 /= gCnt; gH2 /= gCnt;
      const hueDiff = Math.hypot(pH1 - gH1, pH2 - gH2), lumRatio = pL / Math.max(1, gL);
      const yRel = (pySum / piece.length - minY) / Math.max(1, maxY - minY), softShare = softG / totG;
      const grainRatio = (pMedG + GRAIN_FLOOR) / (gMedG + GRAIN_FLOOR);
      if (yRel >= FOOT_FROM && held <= SHADE_HELD && thing >= EDGE && lumRatio <= SHADE_LUM && hueDiff <= SHADE_HUE && softShare >= SHADE_SOFT && grainRatio >= SHADE_GRAIN_LOW && grainRatio <= SHADE_GRAIN_HIGH) {
        for (const p of piece) out[p] = 0;
        // Reclaim narrow contact-shadow tails directly under the foot (clipped by the radius-2 opening or tied in minimax distance)
        // when they stay dark and keep the ground/shadow hue rather than the clicked object's hue.
        const clickH1 = look[click * 3 + 1]! / HUE, clickH2 = look[click * 3 + 2]! / HUE;
        const tailQ = [...piece], tailSeen = new Uint8Array(n);
        for (const p of piece) tailSeen[p] = 1;
        for (let k = 0; k < tailQ.length; k += 1) {
          const i = tailQ[k]!, ix = i % w, iy = (i - ix) / w;
          for (const [j, ok] of [[i - 1, ix > RIM], [i + 1, ix < w - 1 - RIM], [i - w, iy > RIM], [i + w, iy < h - 1 - RIM]] as const) {
            if (!ok || tailSeen[j] || !out[j] || fromClick[j]! === 0) continue;
            if ((j - (j % w)) / w < footY) continue;
            if (!rawCand[j] && !(fromShade[j]! <= fromClick[j]! && fromShade[j]! < Infinity)) continue;
            const jL = Math.exp(look[j * 3]!) - DARK, jH1 = look[j * 3 + 1]! / HUE, jH2 = look[j * 3 + 2]! / HUE;
            const dShade = Math.min(Math.hypot(jH1 - gH1, jH2 - gH2), Math.hypot(jH1 - pH1, jH2 - pH2));
            const dThing = Math.hypot(jH1 - clickH1, jH2 - clickH2);
            if (jL <= gL * SHADE_TAIL_LUM && dShade <= SHADE_HUE && dShade < dThing * SHADE_TAIL_HUE_MARGIN) {
              tailSeen[j] = 1; out[j] = 0; tailQ.push(j);
            }
          }
        }
        dropped = true;
      }
    }
    return dropped ? joinedTo(click, out, w, h).map(v => v * 255) : cells;
  };
  const things: Uint8Array[] = [];
  const first = drained(completed(agreed(settle(true), settle(false))));
  const searchLarger = (start: Uint8Array, startArea: number): void => {
    let next = start, area = startArea;
    for (let least = far[click]!; least > quiet * PARTED && things.length < 2; least *= 0.93) {
      const last = next;
      next = whole(joinedTo(click, Uint8Array.from(far, (v, i) => Number(v >= least || last[i]! > 0)), w, h));
      const much = size(next);
      if (much > n * MOST_AREA) break;
      if (much < area * LARGER) { next = last; continue; }
      area = much;
      if (sound(next)) things.push(next);
    }
  };
  const firstArea = size(first);
  if (firstArea >= n * LEAST_AREA && firstArea <= n * MOST_AREA && sound(first)) things.push(first);
  // What it stands on or lies in: all that is joined to it and parted from the ground, by ever smaller steps.
  searchLarger(first, firstArea);
  let chosen = things[0] ?? null, alreadyUnshaded = false;
  // A cast shadow's soft edge can drag a sound thing just below LEAST_ON_EDGE; try removing it only when the loop found
  // nothing (unshading a partial `first` before the loop traps fragments like a specular bottle before the loop completes them).
  if (!chosen && firstArea >= n * LEAST_AREA && firstArea <= n * MOST_AREA) {
    const retry = unshaded(first), retryArea = retry !== first ? size(retry) : 0;
    if (retryArea >= n * LEAST_AREA && sound(retry)) {
      chosen = retry;
      alreadyUnshaded = true;
      things.push(retry);
      searchLarger(retry, retryArea);
    }
  }
  if (!chosen) return null;
  const unsh = alreadyUnshaded ? chosen : unshaded(chosen);
  const base = unsh !== chosen && size(unsh) >= n * LEAST_AREA && sound(unsh) ? unsh : chosen;
  const { seed: cleaned, holes } = withOpenHoles(base);
  const keptHoles = holes !== null && size(cleaned) >= n * LEAST_AREA && sound(cleaned);
  const finalSeed = keptHoles ? cleaned : base;
  return { width: w, height: h, seed: finalSeed, onEdge: onEdge(finalSeed), larger: things[1] ?? null, holes: keptHoles ? holes : null };
}
