import type { PixelBuffer } from '@/tools/select/fuzzy';
import { dilate, erode, labelComponents } from './morphology';

// The product on a backdrop that a lamp lights unevenly: a hot spot behind it, a vignette, light from one side, paper
// with a grain. A cutout by colour keeps the bright part of such a backdrop as a jagged disc round the product. Light
// changes slowly and a product ends at an edge, so here the backdrop is what the frame's border reaches without
// crossing an edge, whatever its colour becomes on the way.

/** Longest side of the grid the outline is found on; its edge is then read from the photo's own pixels. */
const GRID = 512;
/** Edge strength from which a place counts as an edge, in units of the frame's median, and its floor for a clean render. */
const EDGE_OVER_MEDIAN = 3, LEAST_EDGE = 0.9;
/** A line of edge counts only when some place on it is this many times stronger, so paper grain is not a wall. */
const STRONG_EDGE = 3;
/** Edge levels tried, each this many times the last; the first above the backdrop's own grain whose outline the next one repeats is taken. */
const LEVELS = 5, LEVEL_STEP = 1.5, REPEATS = 0.95;
/** Half the widest gap in an outline the backdrop does not pass through, in grid pixels. */
const SEAL = 2;
/** Half the thickness of the thinnest part of a product. */
const CORE = 2;
/** Cells from the foot of an edge to the certain inside of the product. */
const EDGE_REACH = 5;
/** Colour distance between product and backdrop below which their mixture cannot be read; from twice this it is read in full. */
const LEAST_CONTRAST = 10;
/** A gap in the product is at least this share of the grid, and fills less of its box than a rectangle does. */
export const LEAST_GAP = 0.0006;
const RECTANGLE = 0.88;
/** The thickest part a gap is looked for across, as a share of the frame; how much of its rim must have backdrop there, and how alike. */
const THIN_WALL = 0.08, GAP_RIM = 0.3, GAP_APART = 16;
/** An outline with this much less of itself on the photo's edges is the worse one. */
const SUPPORT_MARGIN = 0.05;
/** How much of its width a product's half fills where a label in the backdrop's colour cuts it. */
const SQUARE_END = 0.9;
/** Smallest separate part of a product, as a share of its largest, and the most parts one photo shows. */
const LEAST_PART = 0.01, MOST_PARTS = 6;
/** Edges that bound no product, as a share of its outline's length, and in the outer band: more is a room, not a backdrop. */
const LOOSE_EDGES = 0.5, BUSY_BORDER = 0.08;
/** How far above and below the product's foot its shadow reaches, as a share of the frame's height. */
const SHADOW_REACH = 0.12;

export interface LitBackdropCutout {
  /** Coverage at the photo's own size, 0 to 255. */
  readonly alpha: Uint8Array;
  /** Whether this outline is the better one: `mask` runs more of its own where the photo has no edge, lacks a piece, or fills a gap. */
  beats(mask: Uint8Array): boolean;
}

/** A 0/1 plane; a plain loop, because `Uint8Array.from` with a callback is several times slower. */
function planeWhere(n: number, test: (i: number) => boolean): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (test(i)) out[i] = 1;
  return out;
}

export interface LitBackdropGrid { readonly w: number; readonly h: number; readonly n: number; readonly rgb: Float32Array }

/** Averages the photo's pixels under each grid cell, which also quiets its noise. */
export function toLitBackdropGrid({ width, height, data }: PixelBuffer): LitBackdropGrid {
  const scale = Math.min(1, GRID / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), n = w * h;
  const rgb = new Float32Array(n * 3), count = new Uint16Array(n), column = new Int32Array(width);
  for (let x = 0; x < width; x += 1) column[x] = Math.min(w - 1, Math.floor((x + 0.5) * w / width));
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = row + column[x]!, q = g * 3;
      rgb[q]! += data[p]!; rgb[q + 1]! += data[p + 1]!; rgb[q + 2]! += data[p + 2]!;
      count[g]! += 1;
    }
  }
  for (let i = 0; i < n * 3; i += 1) rgb[i]! /= count[Math.floor(i / 3)]!;
  return { w, h, n, rgb };
}

/** Mean over a square of `2 * radius + 1`, stopping at the frame. */
function boxMean(plane: Float32Array, w: number, h: number, radius: number): Float32Array {
  const pass = (from: Float32Array, length: number, lines: number, step: number, next: number): Float32Array => {
    const out = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) {
      const start = line * next;
      let sum = 0, count = 0;
      for (let k = 0; k < Math.min(radius, length); k += 1) { sum += from[start + k * step]!; count += 1; }
      for (let k = 0; k < length; k += 1) {
        if (k + radius < length) { sum += from[start + (k + radius) * step]!; count += 1; }
        if (k - radius - 1 >= 0) { sum -= from[start + (k - radius - 1) * step]!; count -= 1; }
        out[start + k * step] = sum / count;
      }
    }
    return out;
  };
  return pass(pass(plane, w, h, 1, w), h, w, w, 1);
}

const length = (x: number, y: number): number => Math.sqrt(x * x + y * y);

/** How sharply each place changes, less one and a half times the slope of its wider surroundings: a ramp of light reads 0. */
function edgeStrength({ w, h, n, rgb }: LitBackdropGrid): Float32Array {
  const out = new Float32Array(n), plane = new Float32Array(n);
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < n; i += 1) plane[i] = rgb[i * 3 + c]!;
    const fine = boxMean(plane, w, h, 1), wide = boxMean(boxMean(plane, w, h, 5), w, h, 5);
    for (let y = 1; y < h - 1; y += 1) for (let x = 1, i = y * w + 1; x < w - 1; x += 1, i += 1) {
      const slope = length(fine[i + 1]! - fine[i - 1]!, fine[i + w]! - fine[i - w]!) / 2;
      const ramp = length(wide[i + 1]! - wide[i - 1]!, wide[i + w]! - wide[i - w]!) / 2;
      const edge = slope - 1.5 * ramp;
      if (edge > out[i]!) out[i] = edge;
    }
  }
  return out;
}

/** Marks what `seeds` reach through places that `open` admits; four-connected. */
function reach(w: number, n: number, seeds: (add: (i: number) => void) => void, open: (i: number, from: number) => boolean): Uint8Array {
  const reached = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const add = (i: number, from: number): void => { if (!reached[i] && open(i, from)) { reached[i] = 1; queue[tail++] = i; } };
  seeds(i => add(i, i));
  while (head < tail) {
    const i = queue[head++]!, x = i % w;
    if (x > 0) add(i - 1, i);
    if (x < w - 1) add(i + 1, i);
    if (i >= w) add(i - w, i);
    if (i < n - w) add(i + w, i);
  }
  return reached;
}

const frame = (w: number, h: number) => (add: (i: number) => void): void => {
  for (let x = 0; x < w; x += 1) { add(x); add((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y += 1) { add(y * w); add(y * w + w - 1); }
};

/** The backdrop at one edge level, and the edges that bound it. */
function backdropAt(edge: Float32Array, w: number, h: number, weak: number): { wall: Uint8Array; product: Uint8Array } {
  const n = w * h, linked = labelComponents(planeWhere(n, i => edge[i]! > weak), w, h, 8);
  const strong = new Uint8Array(linked.components.length + 1), wall = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (edge[i]! > weak * STRONG_EDGE) strong[linked.labels[i]!] = 1;
  for (let i = 0; i < n; i += 1) wall[i] = linked.labels[i] ? strong[linked.labels[i]!]! : 0;
  // The flood moves as a square `SEAL` wide, so it passes no pinhole, and is then grown back up to the edges.
  const thick = dilate(wall, w, h, SEAL), flood = dilate(reach(w, n, frame(w, h), i => !thick[i]), w, h, SEAL);
  const held = planeWhere(n, i => !flood[i] || wall[i] === 1);
  // A lone line of edge, such as a shadow's rim or a crease, has no body and is not a product.
  const body = dilate(erode(held, w, h, CORE), w, h, CORE + 1);
  return { wall, product: planeWhere(n, i => held[i] === 1 && body[i] === 1) };
}

function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i += 1) { both += a[i]! & b[i]!; either += a[i]! | b[i]!; }
  return either ? both / either : 0;
}

/** Whether what lies outside the product is one quiet surface, and the product neither a speck nor the whole photo. */
function onQuietBackdrop(wall: Uint8Array, solid: Uint8Array, w: number, h: number): boolean {
  const n = w * h, inner = erode(solid, w, h, 1), round = dilate(solid, w, h, 5), band = Math.max(3, Math.round(Math.min(w, h) * 0.05));
  let area = 0, outline = 0, loose = 0, border = 0, busy = 0;
  let foot = n - 1;
  while (foot > 0 && !solid[foot]) foot -= 1;
  foot = Math.floor(foot / w);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    area += solid[i]!; outline += solid[i]! - inner[i]!;
    const stray = wall[i]! & (round[i]! ^ 1);
    // A shadow on the floor may end in an edge of its own.
    if (Math.abs(y - foot) > h * SHADOW_REACH) loose += stray;
    if (x < band || y < band || x >= w - band || y >= h - band) { border += 1; busy += stray; }
  }
  return area >= n * 0.01 && area <= n * 0.85 && loose <= outline * LOOSE_EDGES && busy <= border * BUSY_BORDER;
}

/**
 * Opens the gaps that show the backdrop, such as the inside of a handle. Printing in the backdrop's own colour looks the
 * same, so colour is not enough: a gap also has backdrop just across a thin part of the product along much of its rim,
 * and is not a rectangle, the shape of labels and windows. Answers with the cells it opened.
 */
export function openGaps({ w, h, n, rgb }: LitBackdropGrid, wall: Uint8Array, product: Uint8Array): Uint8Array {
  const opened = new Uint8Array(n);
  const { labels, components } = labelComponents(planeWhere(n, i => product[i] === 1 && !wall[i]), w, h, 4);
  for (const { id, box, pixels, touchesFrame } of components) {
    if (touchesFrame || pixels < n * LEAST_GAP || pixels > box.width * box.height * RECTANGLE) continue;
    const across = Math.min(Math.max(w, h) * THIN_WALL, Math.sqrt(pixels) * 0.8), apart: number[] = [];
    let rim = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * w + x;
      if (labels[i] !== id) continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const d = dy * w + dx;
        if (labels[i + d] === id) continue;
        rim += 1;
        const most = Math.min(across, dx < 0 ? x : dx > 0 ? w - 1 - x : dy < 0 ? y : h - 1 - y);
        for (let step = 2; step <= most; step += 1) {
          const j = i + d * step;
          if (labels[j] === id) break;
          if (product[j]) continue;
          apart.push(Math.max(Math.abs(rgb[i * 3]! - rgb[j * 3]!), Math.abs(rgb[i * 3 + 1]! - rgb[j * 3 + 1]!), Math.abs(rgb[i * 3 + 2]! - rgb[j * 3 + 2]!)));
          break;
        }
      }
    }
    apart.sort((a, b) => a - b);
    if (apart.length < rim * GAP_RIM || apart[apart.length >> 1]! > GAP_APART) continue;
    // Back up to the edges round it, as the flood outside stops at them.
    const gap = dilate(planeWhere(n, i => labels[i] === id), w, h, 1);
    for (let i = 0; i < n; i += 1) if (gap[i] && !wall[i]) { product[i] = 0; opened[i] = 1; }
  }
  return opened;
}

/** Mean colour of the cells `where` holds round each cell of `band`, in a square widened until there are some; -1 for none. */
function nearbyColour({ w, h, n, rgb }: LitBackdropGrid, where: (i: number) => boolean, band: Uint8Array): Float32Array {
  const out = new Float32Array(n * 3).fill(-1);
  for (let i = 0; i < n; i += 1) {
    if (!band[i]) continue;
    const x = i % w, y = (i - x) / w;
    let count = 0, r = 0, g = 0, b = 0;
    for (let radius = 3; radius <= 12 && count < 3; radius *= 2) {
      count = r = g = b = 0;
      for (let ny = Math.max(0, y - radius); ny <= Math.min(h - 1, y + radius); ny += 1) for (let nx = Math.max(0, x - radius); nx <= Math.min(w - 1, x + radius); nx += 1) {
        const j = ny * w + nx;
        if (where(j)) { count += 1; r += rgb[j * 3]!; g += rgb[j * 3 + 1]!; b += rgb[j * 3 + 2]!; }
      }
    }
    if (count) { out[i * 3] = r / count; out[i * 3 + 1] = g / count; out[i * 3 + 2] = b / count; }
  }
  return out;
}

/** Fills a label in the backdrop's own colour that runs right round a product and parts it in two: both halves have the
 * same sides and square ends towards each other. Two equal boxes stacked with a gap between look the same and are joined. */
function joinAcrossBand(boxes: readonly Readonly<{ x: number; y: number; width: number; height: number }>[], solid: Uint8Array, w: number): void {
  for (const upper of boxes) for (const lower of boxes) {
    const from = upper.y + upper.height, gap = lower.y - from;
    if (gap < 1 || gap > upper.height + lower.height || Math.abs(upper.x - lower.x) > 3 || Math.abs(upper.x + upper.width - lower.x - lower.width) > 3) continue;
    const left = Math.max(upper.x, lower.x), right = Math.min(upper.x + upper.width, lower.x + lower.width);
    let held = 0;
    for (let x = left; x < right; x += 1) held += solid[(from - 1) * w + x]! + solid[lower.y * w + x]!;
    if (held < (right - left) * 2 * SQUARE_END) continue;
    for (let y = from; y < lower.y; y += 1) solid.fill(1, y * w + left, y * w + right);
  }
}

/** The product's soft outline inside the edges `product` reaches out to; null when what is left is not one product on one backdrop. */
function outlineOf(source: PixelBuffer, grid: LitBackdropGrid, wall: Uint8Array, product: Uint8Array): LitBackdropCutout | null {
  const { width, height, data } = source, { w, h, n, rgb } = grid, opened = openGaps(grid, wall, product);
  // The flood stops at the foot of an edge, two or three cells outside it. Between there and the certain inside, each
  // place is as much product as its colour lies towards the product's own, read beside it, from the backdrop's beside it.
  const inside = erode(product, w, h, EDGE_REACH), band = planeWhere(n, i => product[i] === 1 && !inside[i]);
  // Where the two are too alike to read a mixture, the outline runs down the middle of the edge.
  const near = dilate(band, w, h, 1), middle = erode(product, w, h, 2);
  const front = nearbyColour(grid, i => inside[i] === 1, near), back = nearbyColour(grid, i => product[i] === 0, near);
  const share = (r: number, g: number, b: number, cell: number): number => {
    const q = cell * 3, br = back[q]!, bg = back[q + 1]!, bb = back[q + 2]!;
    // A part too thin to have an inside is told by its difference from the backdrop alone.
    if (br < 0) return 1;
    if (front[q]! < 0) return Math.min(1, Math.hypot(r - br, g - bg, b - bb) / 48);
    const fr = front[q]! - br, fg = front[q + 1]! - bg, fb = front[q + 2]! - bb, length = fr * fr + fg * fg + fb * fb;
    const read = Math.max(0, Math.min(1, Math.sqrt(length) / LEAST_CONTRAST - 1));
    return read === 0 ? middle[cell]! : read * ((r - br) * fr + (g - bg) * fg + (b - bb) * fb) / length + (1 - read) * middle[cell]!;
  };
  const crisp = planeWhere(n, i => product[i] === 1 && (!band[i] || share(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!, i) >= 0.5));
  // Printing in the backdrop's colour that touches the band is not backdrop: only what the outside reaches is.
  const outside = reach(w, n, add => { for (let i = 0; i < n; i += 1) if (!product[i]) add(i); }, i => !crisp[i]);
  const solid = planeWhere(n, i => !outside[i]), parts = labelComponents(solid, w, h, 8);
  const largest = parts.components.reduce((most, part) => Math.max(most, part.pixels), 0);
  const kept = parts.components.filter(part => part.pixels >= largest * LEAST_PART), keep = new Uint8Array(parts.components.length + 1);
  if (kept.length > MOST_PARTS) return null;
  for (const part of kept) keep[part.id] = 1;
  for (let i = 0; i < n; i += 1) solid[i] = keep[parts.labels[i]!]!;
  joinAcrossBand(kept.map(part => part.box), solid, w);
  if (!onQuietBackdrop(wall, solid, w, h)) return null;

  const core = erode(solid, w, h, 1), reachOut = dilate(solid, w, h, 1), alpha = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, i += 1) {
      const cell = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      if (!reachOut[cell]) continue;
      if (core[cell]) { alpha[i] = 255; continue; }
      const value = near[cell] ? share(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, cell) : solid[cell]!;
      alpha[i] = Math.round(255 * Math.max(0, Math.min(1, (value - 0.08) / 0.84)));
    }
  }
  const byEdge = dilate(wall, w, h, 2), pieces = labelComponents(solid, w, h, 8);
  const support = (on: Uint8Array): number => {
    const inner = erode(on, w, h, 1);
    let outline = 0, held = 0;
    for (let i = 0; i < n; i += 1) if (on[i] && !inner[i]) { outline += 1; held += byEdge[i]!; }
    return outline ? held / outline : 0;
  };
  return {
    alpha,
    beats(mask) {
      let gap = 0, filled = 0;
      const on = new Uint8Array(n), covered = new Uint32Array(pieces.components.length + 1);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        gap += opened[i]!;
        if (mask[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! < 128) continue;
        on[i] = 1; covered[pieces.labels[i]!]! += 1; filled += opened[i]!;
      }
      return filled * 2 > gap || pieces.components.some(piece => covered[piece.id]! * 2 < piece.pixels) || support(on) < support(solid) - SUPPORT_MARGIN;
    },
  };
}

export function litBackdropCutout(source: PixelBuffer): LitBackdropCutout | null {
  const { width, height, data } = source;
  if (width < 64 || height < 64 || data.length !== width * height * 4) return null;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return null;
  const grid = toLitBackdropGrid(source), { w, h, n } = grid, edge = edgeStrength(grid);
  const histogram = new Uint32Array(4096);
  for (let i = 0; i < n; i += 1) histogram[Math.min(4095, Math.floor(edge[i]! * 64))]! += 1;
  let median = 0;
  for (let seen = histogram[0]!; seen * 2 < n; seen += histogram[median]!) median += 1;
  const noise = Math.max(LEAST_EDGE, EDGE_OVER_MEDIAN * median / 64);
  let previous: Uint8Array | null = null;
  for (let level = 0; level <= LEVELS; level += 1) {
    const { wall, product } = backdropAt(edge, w, h, noise * LEVEL_STEP ** level);
    // The lowest level may show a pale product on a pale backdrop that the next one already loses, so it stands alone.
    const steady: boolean = level === 0 || (previous !== null && overlap(previous, product) >= REPEATS);
    previous = product.slice();
    if (!onQuietBackdrop(wall, product, w, h) || !steady) continue;
    const found = outlineOf(source, grid, wall, product);
    if (found) return found;
  }
  return null;
}
