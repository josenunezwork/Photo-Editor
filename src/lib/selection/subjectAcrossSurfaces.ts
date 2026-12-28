// A product that stands in front of more than one surface: a wall and the table under it. Told by colour alone, a part
// of it that is close to either surface falls out (the pale foot of a vase), and the shade it throws comes along. Here
// the backdrop is what runs past the product on both sides: every row is compared with the same row at the left and the
// right end of the photo, a darker patch of the same hue counts as shade, and the outline settles on the photo's edges.

/** Longest side of the grid the product is found on. */
const GRID = 288;
/** Share of the photo's width at either end that is taken as backdrop, and of its height at the top. */
const END = 0.035;
/** How far up or down a row's ends may lie from the row itself, as a share of the height: a photo tilted by a few degrees. */
const TILT = 0.06;
/** A wall's pattern is read from this share of the height at the top, checked on this share of the width at either side, and is one from this mean change, in levels. */
const PATTERN_STRIP = 0.05, PATTERN_SIDE = 0.2, PATTERN_LEAST = 2;
/** Darkest shade a surface takes, and brightest light, as a factor on its colour. */
const DARKEST = 0.42, BRIGHTEST = 1.18;
/**
 * On a coloured surface (its channels this far apart, as a share of their mean) a darker place of the very same hue is
 * its shade, however dark: between these levels, and this near in hue. On a grey one the same hue says nothing.
 */
const COLOURED = 0.35, SHADE_FROM = 0.12, SHADE_TO = 0.7, SHADE_HUE = 0.06;
/** A tongue sticking out of the product is thrown shade when nearly all of it is such: half its greatest thickness in cells, its least share of the photo. */
const TONGUE = 7, LEAST_TONGUE = 0.0015, TONGUE_SHADE = 0.8;
/** Colour distance, in levels, at which a place is as likely product as backdrop, and the noise that raises it. */
const LEAST_APART = 9, APART_OVER_NOISE = 2.2;
/** Colour distance up to which a place is plainly backdrop, at the least. */
const LEAST_ALIKE = 3;
/** Change over two cells that ends the backdrop, as a share of the distance at which a place may be product. */
const EDGE = 0.75;
/** How strongly a place's own colour counts beside what its neighbours say. */
const OWN_WORD = 0.035;
/** Rounds of the solver; the answer no longer moves after about half of them. */
const ROUNDS = 260;
/** Least share of the surroundings that must read as backdrop, and of the outline that must lie on an edge of the photo. */
const LEAST_EXPLAINED = 0.9, LEAST_ON_EDGE = 0.85;
/** From this distance up the ends of the photo are a room, not surfaces. */
const MOST_UNEVEN = 24;
/** Half the thickness of the thinnest part kept: a line along the table's edge is thinner. */
const SPUR = 2;
/** Thickest handle, as a share of the photo's longer side, and the smallest opening behind one, as a share of the photo. */
const HANDLE = 0.08, LEAST_OPENING = 0.0006;
/** How much of such an opening's rim must differ from the surfaces, and have the outside just across it. */
const HANDLE_RIM = 0.55, HANDLE_THIN = 0.4;
/** Widest notch in an outline that is doubtful, half of it in cells, and the share of the product all of them may take up. */
const NOTCH = 3, MOST_NOTCHED = 0.006;
/** Widest notch that is filled, half of it in cells, and its least size: a gap in a product has an edge all round, a side that fades through the wall's tone has none. */
const FADED = 7, LEAST_FADED = 12;
/** Smallest and largest share of the photo such a product fills. */
const LEAST_AREA = 0.015, MOST_AREA = 0.6;
/** A second piece larger than this share of the first makes it a photo of several things. */
const SECOND_PIECE = 0.08;

/** Share of the product an earlier answer must lack, or carry along as shade, to be replaced, and how much of what only it holds must be backdrop. */
const MISSING_PIECE = 0.06, EXTRA_SHADE = 0.05, EXTRA_BACKDROP = 0.7;

export interface SubjectAcrossSurfaces {
  readonly width: number;
  readonly height: number;
  /** 255 inside the product, 0 outside, on a grid of `width` by `height`. */
  readonly seed: Uint8Array;
  /** Share of the surroundings that read as backdrop, and of the outline on an edge of the photo. */
  readonly explained: number;
  readonly onEdge: number;
  /** Narrow notches run into the outline or were filled, or thrown shade was cut from it: part of the product may have the backdrop's very colour. */
  readonly notched: boolean;
  /** Whether this is the better answer: `mask` (at any size, 0 to 255) lacks a real piece of it or carries its shade along, and what only `mask` holds is backdrop. */
  completes(mask: Uint8Array, width: number, height: number): boolean;
}

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** The photo's colors on a grid no longer than `side`. */
export function toGrid({ width, height, data }: Photo, side = GRID): { w: number; h: number; rgb: Float32Array } {
  const scale = Math.min(1, side / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const rgb = new Float32Array(w * h * 3), count = new Uint32Array(w * h);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      rgb[g * 3]! += data[p]!; rgb[g * 3 + 1]! += data[p + 1]!; rgb[g * 3 + 2]! += data[p + 2]!;
      count[g]! += 1;
    }
  }
  for (let i = 0; i < rgb.length; i += 1) rgb[i]! /= Math.max(1, count[Math.floor(i / 3)]!);
  return { w, h, rgb };
}

/** Mean colour of each row's first or last cells. */
function rowEnds(rgb: Float32Array, w: number, h: number, from: number, to: number): Float32Array {
  const out = new Float32Array(h * 3);
  for (let y = 0; y < h; y += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let x = from; x < to; x += 1) sum += rgb[(y * w + x) * 3 + c]!;
    out[y * 3 + c] = sum / (to - from);
  }
  return out;
}

/**
 * A wall whose pattern repeats down its columns (stripes, tiles, panels): what each cell of it should show, read from
 * the strip above the product and the row's own ends. Only for the rows that this tells better than their ends alone.
 */
function patternedWall(rgb: Float32Array, w: number, h: number, left: Float32Array, right: Float32Array, end: number): { rows: Uint8Array; at(x: number, y: number, c: number): number } | null {
  const strip = Math.max(3, Math.round(h * PATTERN_STRIP)), above = new Float32Array(w * 3), rows = new Uint8Array(h), start = [0, 0, 0, 0, 0, 0];
  for (let y = 1; y <= strip; y += 1) for (let c = 0; c < 3; c += 1) {
    for (let x = 0; x < w; x += 1) above[x * 3 + c]! += rgb[(y * w + x) * 3 + c]! / strip;
    start[c]! += left[y * 3 + c]! / strip; start[c + 3]! += right[y * 3 + c]! / strip;
  }
  const at = (x: number, y: number, c: number): number => { const t = x / (w - 1); return above[x * 3 + c]! + (left[y * 3 + c]! - start[c]!) * (1 - t) + (right[y * 3 + c]! - start[c + 3]!) * t; };
  const side = Math.round(w * PATTERN_SIDE);
  let any = false;
  for (let y = 0; y < h; y += 1) {
    let plain = 0, pattern = 0;
    for (let k = end; k < side; k += 1) for (const x of [k, w - 1 - k]) for (let c = 0; c < 3; c += 1) {
      const t = x / (w - 1), v = rgb[(y * w + x) * 3 + c]!;
      plain += Math.abs(v - left[y * 3 + c]! * (1 - t) - right[y * 3 + c]! * t); pattern += Math.abs(v - at(x, y, c));
    }
    if (plain > (side - end) * 6 * PATTERN_LEAST && pattern < plain * 0.5) { rows[y] = 1; any = true; }
  }
  return any ? { rows, at } : null;
}

/** What is left of a photo once its patterned wall, and the table under it, are taken away; null where no wall has a pattern. */
export function withoutPatternedWall(rgb: Float32Array, w: number, h: number): Float32Array | null {
  const end = Math.max(2, Math.round(w * END)), left = rowEnds(rgb, w, h, 1, 1 + end), right = rowEnds(rgb, w, h, w - 1 - end, w - 1), wall = patternedWall(rgb, w, h, left, right, end), out = new Float32Array(rgb.length);
  if (!wall) return null;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
    const i = (y * w + x) * 3 + c, t = x / (w - 1);
    out[i] = rgb[i]! - (wall.rows[y] ? wall.at(x, y, c) : left[y * 3 + c]! * (1 - t) + right[y * 3 + c]! * t);
  }
  return out;
}

/** How unlike the surfaces at both ends of its row each cell is, shade and light on them left out, and where it is plainly their shade. */
function unlikeBackdrop(rgb: Float32Array, w: number, h: number): { unlike: Float32Array; shade: Uint8Array } {
  const end = Math.max(2, Math.round(w * END)), tilt = Math.max(1, Math.round(h * TILT));
  const left = rowEnds(rgb, w, h, 1, 1 + end), right = rowEnds(rgb, w, h, w - 1 - end, w - 1);
  const out = new Float32Array(w * h), shade = new Uint8Array(w * h), wall = patternedWall(rgb, w, h, left, right, end);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 3, r = rgb[i]!, g = rgb[i + 1]!, b = rgb[i + 2]!, t = x / (w - 1);
    let least = Infinity;
    const patterned = wall?.rows[y] === 1, turn = patterned ? 0 : tilt;
    for (let step = -turn; step <= turn; step += 1) {
      // One line through the photo: as far up at one end as down at the other, seen from this place.
      const l = Math.max(0, Math.min(h - 1, Math.round(y - step * t * 2))) * 3, k = Math.max(0, Math.min(h - 1, Math.round(y + step * (1 - t) * 2))) * 3;
      const br = patterned ? wall!.at(x, y, 0) : left[l]! * (1 - t) + right[k]! * t, bg = patterned ? wall!.at(x, y, 1) : left[l + 1]! * (1 - t) + right[k + 1]! * t, bb = patterned ? wall!.at(x, y, 2) : left[l + 2]! * (1 - t) + right[k + 2]! * t;
      const own = (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb), level = Math.max(DARKEST, Math.min(BRIGHTEST, own));
      if (own >= SHADE_FROM && own <= SHADE_TO && Math.max(br, bg, bb) - Math.min(br, bg, bb) >= (br + bg + bb) / 3 * COLOURED
        && Math.hypot(r - br * own, g - bg * own, b - bb * own) <= Math.hypot(br, bg, bb) * own * SHADE_HUE) shade[y * w + x] = 1;
      // Hue is read at the backdrop's own brightness, so a dark product and a dark shade are told apart as well as pale ones.
      const lift = 1 / Math.max(0.6, level);
      const apart = Math.hypot(r - br * level, g - bg * level, b - bb * level) * lift + Math.max(0, 1 - level) * 6;
      if (apart < least) least = apart;
    }
    out[y * w + x] = least;
  }
  return { unlike: out, shade };
}

/** Middle value of `values` at `share`. */
function quantile(values: number[], share: number): number {
  values.sort((a, b) => a - b);
  return values.length ? values[Math.min(values.length - 1, Math.floor(values.length * share))]! : 0;
}

/**
 * Settles every cell between product (1) and backdrop (0): each leans to its own colour's word and to its neighbours',
 * and listens to a neighbour less the more the photo changes between them. Solved in place, over-relaxed.
 */
function settle(rgb: Float32Array, own: Float32Array, w: number, h: number): Float32Array {
  const n = w * h, across = new Float32Array(n), down = new Float32Array(n), steps: number[] = [];
  const step = (i: number, j: number): number => Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (x < w - 1) { across[i] = step(i, i + 1); steps.push(across[i]!); }
    if (y < h - 1) { down[i] = step(i, i + w); steps.push(down[i]!); }
  }
  const quiet = Math.max(1.5, quantile(steps, 0.6)) * 2.5, bond = (d: number): number => Math.exp(-((d / quiet) ** 2)) + 0.004;
  for (let i = 0; i < n; i += 1) { across[i] = i % w < w - 1 ? bond(across[i]!) : 0; down[i] = i < n - w ? bond(down[i]!) : 0; }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = own[i]! > 0 ? 1 : 0;
  for (let round = 0; round < ROUNDS; round += 1) for (let half = 0; half < 2; half += 1) for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1 + ((y + half) & 1); x < w - 1; x += 2) {
      const i = y * w + x, l = across[i - 1]!, r = across[i]!, u = down[i - w]!, d = down[i]!, word = Math.abs(own[i]!) * OWN_WORD;
      const next = (l * out[i - 1]! + r * out[i + 1]! + u * out[i - w]! + d * out[i + w]! + (own[i]! > 0 ? word : 0)) / (l + r + u + d + word);
      out[i] = out[i]! + 1.8 * (next - out[i]!);
    }
  }
  return out;
}

/**
 * Backdrop seen through the product: an enclosed patch that reads as the surfaces beside it, held by a rim that does
 * not, with the outside just across that rim along much of it. A part in the wall's colour has no such rim.
 */
function throughHandles(seed: Uint8Array, unlike: Float32Array, change: (i: number, j: number) => number, w: number, h: number, even: number): number[] {
  const n = w * h, ground = new Uint8Array(n), reach = Math.round(Math.max(w, h) * HANDLE), out: number[] = [];
  for (let i = 0; i < n; i += 1) ground[i] = seed[i] && unlike[i]! < even * 0.7 && Math.max(change(i - 1, i + 1), change(i - w, i + w)) < even * EDGE ? 1 : 0;
  for (const cells of pieces(ground, w, h)) {
    if (cells.length < n * LEAST_OPENING) break;
    const own = new Set(cells);
    let rim = 0, held = 0, thin = 0;
    for (const i of cells) for (const d of [-1, 1, -w, w]) {
      if (own.has(i + d)) continue;
      rim += 1;
      let solid = 0, k = 1;
      for (; k <= reach && seed[i + d * k]; k += 1) if (unlike[i + d * k]! >= even) solid += 1;
      if (solid >= 2) { held += 1; if (k <= reach) thin += 1; }
    }
    if (held < rim * HANDLE_RIM || thin < rim * HANDLE_THIN) continue;
    // Back up to the edges it stopped before.
    for (const i of cells) for (const j of [i, i - 1, i + 1, i - w, i + w]) if (unlike[j]! < even) out.push(j);
  }
  return out;
}

/** Grows (`value` 1) or shrinks (`value` 0) `plane` by a square of half width `radius` in O(n) time. */
export function squareMost(plane: Uint8Array, w: number, h: number, radius: number, value: 0 | 1): Uint8Array {
  const n = w * h, mid = new Uint8Array(n), out = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let d = radius + 1;
    for (let x = 0; x < w; x += 1) { d = plane[row + x] === value ? 0 : d + 1; mid[row + x] = d <= radius ? value : plane[row + x]!; }
    d = radius + 1;
    for (let x = w - 1; x >= 0; x -= 1) { d = plane[row + x] === value ? 0 : d + 1; if (d <= radius) mid[row + x] = value; }
  }
  for (let x = 0; x < w; x += 1) {
    let d = radius + 1;
    for (let y = 0; y < h; y += 1) { d = mid[y * w + x] === value ? 0 : d + 1; out[y * w + x] = d <= radius ? value : mid[y * w + x]!; }
    d = radius + 1;
    for (let y = h - 1; y >= 0; y -= 1) { d = mid[y * w + x] === value ? 0 : d + 1; if (d <= radius) out[y * w + x] = value; }
  }
  return out;
}

/** Where the backdrop gets to from the ends of the photo without crossing an edge, through gaps of three cells or more. */
function reachedBackdrop(unlike: Float32Array, change: (i: number, j: number) => number, w: number, h: number, even: number): Uint8Array {
  const n = w * h, wall = new Uint8Array(n), out = new Uint8Array(n);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (unlike[i]! < even && Math.max(change(i - 1, i + 1), change(i - w, i + w)) < even * EDGE) continue;
    for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx += 1) wall[i + dy + dx] = 1;
  }
  const queue: number[] = [];
  const add = (i: number): void => { if (!wall[i] && !out[i]) { out[i] = 1; queue.push(i); } };
  for (let x = 0; x < w; x += 1) { add(x); add(n - w + x); }
  for (let y = 0; y < h; y += 1) { add(y * w); add(y * w + w - 1); }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, x = i % w;
    if (x > 0) add(i - 1);
    if (x < w - 1) add(i + 1);
    if (i >= w) add(i - w);
    if (i < n - w) add(i + w);
  }
  // Back up to the edges it stopped before.
  for (const i of queue) for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx += 1) if (i + dy + dx >= 0 && i + dy + dx < n) out[i + dy + dx] = 1;
  return out;
}

/** The pieces of `on`, largest first, as lists of cells; four-connected. */
export function pieces(on: Uint8Array, w: number, h: number): number[][] {
  const seen = new Uint8Array(on.length), found: number[][] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (!on[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w;
      const add = (j: number): void => { if (on[j] && !seen[j]) { seen[j] = 1; cells.push(j); } };
      if (x > 0) add(i - 1);
      if (x < w - 1) add(i + 1);
      if (i >= w) add(i - w);
      if (i < w * (h - 1)) add(i + w);
    }
    found.push(cells);
  }
  return found.sort((a, b) => b.length - a.length);
}

/**
 * One product in front of the surfaces that run past it, or null when the photo is not that: the surroundings do not
 * read as such surfaces, there are several things, or the outline does not follow the photo.
 */
export function findSubjectAcrossSurfaces(photo: Photo): SubjectAcrossSurfaces | null {
  if (photo.width < 64 || photo.height < 64 || photo.data.length !== photo.width * photo.height * 4) return null;
  const { w, h, rgb } = toGrid(photo), n = w * h;
  if (w < 48 || h < 48) return null;
  const { unlike, shade } = unlikeBackdrop(rgb, w, h), rim: number[] = [];
  const end = Math.max(2, Math.round(w * END)), top = Math.max(2, Math.round(h * END));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (x < end * 2 || x >= w - end * 2 || y < top) rim.push(unlike[y * w + x]!);
  const even = Math.max(LEAST_APART, quantile(rim, 0.8) * APART_OVER_NOISE), alike = Math.min(even * 0.8, Math.max(LEAST_ALIKE, quantile(rim, 0.95) * 1.2));
  if (even > MOST_UNEVEN) return null;
  const change = (i: number, j: number): number => Math.hypot(rgb[i * 3]! - rgb[j * 3]!, rgb[i * 3 + 1]! - rgb[j * 3 + 1]!, rgb[i * 3 + 2]! - rgb[j * 3 + 2]!);
  const reached = reachedBackdrop(unlike, change, w, h, even);
  const own = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    // The ends of the photo are backdrop: that is where it was read.
    if (x < end || x >= w - end || y < 2 || y >= h - 2) own[i] = -4;
    else if (unlike[i]! >= even) own[i] = Math.min(1.5, (unlike[i]! - even) / (even * 0.6));
    // Looking like the backdrop says little where the backdrop does not reach: it may be a part of the same colour.
    else if (reached[i]) own[i] = unlike[i]! <= alike ? -1 : -0.3;
  }
  const settled = settle(rgb, own, w, h), on = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) on[i] = settled[i]! >= 0.5 ? 1 : 0;
  const [largest, second] = pieces(on, w, h);
  if (!largest || largest.length < n * LEAST_AREA || largest.length > n * MOST_AREA || (second && second.length > largest.length * SECOND_PIECE)) return null;
  const whole = new Uint8Array(n);
  for (const i of largest) whole[i] = 1;
  // What is left once every part thinner than a spur is gone, and what lies right beside it.
  const seed = squareMost(squareMost(whole, w, h, SPUR, 0), w, h, SPUR + 1, 1);
  for (let i = 0; i < n; i += 1) seed[i] = seed[i]! & whole[i]! ? 255 : 0;
  const body = squareMost(squareMost(seed.map(v => v ? 1 : 0), w, h, TONGUE, 0), w, h, TONGUE + 1, 1), tongue = seed.map((v, i) => v && !body[i] ? 1 : 0);
  let cut = false;
  for (const cells of pieces(tongue, w, h)) {
    if (cells.length < n * LEAST_TONGUE) break;
    if (cells.reduce((sum, i) => sum + shade[i]!, 0) >= cells.length * TONGUE_SHADE) { cut = true; for (const i of cells) seed[i] = 0; }
  }
  // What hung on the product by its shade alone goes with it.
  if (cut) for (const cells of pieces(seed, w, h).slice(1)) for (const i of cells) seed[i] = 0;
  // Enclosed ground is product, unless it is seen through a handle.
  const outside = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) outside[i] = seed[i] ? 0 : 1;
  for (const cells of pieces(outside, w, h)) if (!cells.some(i => i % w === 0 || i % w === w - 1 || i < w || i >= n - w)) for (const i of cells) seed[i] = 255;
  for (const i of throughHandles(seed, unlike, change, w, h, even)) seed[i] = 0;

  const unnotched = squareMost(squareMost(seed.map(v => v ? 1 : 0), w, h, FADED, 1), w, h, FADED, 0);
  let faded = false;
  for (const cells of pieces(unnotched.map((v, i) => v && !seed[i] ? 1 : 0), w, h)) {
    if (cells.length < LEAST_FADED) break;
    const steps: number[] = [];
    for (const i of cells) for (const d of [-1, 1, -w, w]) if (seed[i + d]) steps.push(change(i - d, i + d * 2));
    if (quantile(steps, 0.25) < even) { faded = true; for (const i of cells) seed[i] = 255; }
  }

  const closed = squareMost(squareMost(seed.map(v => v ? 1 : 0), w, h, NOTCH, 1), w, h, NOTCH, 0);
  let notched = 0, area = 0;
  for (let i = 0; i < n; i += 1) { area += seed[i] ? 1 : 0; if (closed[i] && !seed[i]) notched += 1; }
  let backdrop = 0, read = 0, outline = 0, held = 0;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (!seed[i]) { backdrop += 1; if (unlike[i]! < even || shade[i]) read += 1; continue; }
    if (seed[i - 1] && seed[i + 1] && seed[i - w] && seed[i + w]) continue;
    outline += 1;
    if (Math.max(change(i - 2, i + 2), change(i - w * 2, i + w * 2)) > even * 1.6) held += 1;
  }
  const explained = read / Math.max(1, backdrop), onEdge = held / Math.max(1, outline);
  return explained < LEAST_EXPLAINED || onEdge < LEAST_ON_EDGE ? null : {
    width: w, height: h, seed, explained, onEdge, notched: cut || faded || notched > area * MOST_NOTCHED,
    completes(mask, width, height) {
      let area = 0, missing = 0, extra = 0, extraBackdrop = 0, extraShade = 0;
      for (let i = 0; i < n; i += 1) {
        const x = i % w, on = mask[Math.floor(((i - x) / w + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128;
        if (seed[i]) { area += 1; if (!on) missing += 1; } else if (on) { extra += 1; extraShade += shade[i]!; if (unlike[i]! < even || shade[i]) extraBackdrop += 1; }
      }
      return (missing >= area * MISSING_PIECE || extraShade >= area * EXTRA_SHADE) && extraBackdrop >= extra * EXTRA_BACKDROP;
    },
  };
}
