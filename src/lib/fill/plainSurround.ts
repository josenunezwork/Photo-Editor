/**
 * Whether a selection lies on plain ground, judged along its own outline, before Content-Aware Fill looks for sources.
 *
 * The fill settles its structure on a small copy, where one pixel can stand for 32. There, anything within some 60
 * pixels of the selection counts as its surround, and an object the selection only grazes counts as much as the wall
 * it stands on: a lock taken off a white page came back as two other locks. So the outline is read at half size first
 * (scaled down to 640 cells on high-resolution regions). Where it is plain but for objects that end at it, every pixel
 * that is not that ground is set aside.
 */
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Cells along the longer side of the picture: normal regions keep half size (`f = 2`), while 24 MP regions scale cleanly. */
const CELLS = 640;
/** Colour distance within which two colours are the same ground. */
const REACH = 26;
/** A colour that at least this share of the outline resembles is ground. */
const COMMON = 0.12;
/** With more of the outline than this taken up by objects, the selection does not lie on plain ground. */
const MOST_OBJECT = 0.45;
/** The same for a single object: one this large is itself a surface the selection lies on. */
const LARGEST_OBJECT = 0.25;
/** An object has a step of at least this much between neighbours somewhere; a soft shadow has none, and is ground. */
export const HARD_STEP = 30;
/** Two sides of an object are different ground from this colour distance on; between, it is the soft edge of the object. */
const OTHER_GROUND = 44;
/** Neighbours of ground this far apart are a line or a pattern, and the share of the outline that may show one. */
const PATTERN_STEP = 12;
const MOST_PATTERN = 0.12;
/** Fewest cells of an object at the outline; less is grain. */
const LEAST_RUN = 2;
/** How far a selection may reach into an object it only grazes, as a share of the way to its middle, in pixels and cells. */
const GRAZE_SHARE = 0.1;
const GRAZE_LEAST_PX = 4;
const GRAZE_MOST = 20;
/** Selections narrower than twice this half-width (in pixels) are hairs or scratches, where nothing is grazed. */
const HAIR_HALF_WIDTH_PX = 16;
/** More than this of the hole taken up by something beside a line, in cells and as a share: that is what goes, not the line. */
const BESIDE_LEAST = 12;
const BESIDE_SHARE = 0.005;
/** Ground that must be left to copy from, as a share of what was known. */
const LEAST_GROUND = 0.2;

const BITS = 5;
const DROP = 8 - BITS;
const CELL = 1 << DROP;

/** Colours by 8-level cells: how many outline cells each holds, and whether a colour is ground. */
export class Ground {
  private readonly counts = new Map<number, number>();
  private readonly known = new Map<number, boolean>();
  private readonly ground: number[] = [];
  private total = 0;

  static key(r: number, g: number, b: number): number { return ((r >> DROP) << (2 * BITS)) | ((g >> DROP) << BITS) | (b >> DROP); }
  static alike(a: number, b: number, reach = REACH): boolean {
    const mask = (1 << BITS) - 1;
    const dr = ((a >> (2 * BITS)) - (b >> (2 * BITS))) * CELL;
    const dg = (((a >> BITS) & mask) - ((b >> BITS) & mask)) * CELL;
    const db = ((a & mask) - (b & mask)) * CELL;
    return dr * dr + dg * dg + db * db <= reach * reach;
  }

  add(key: number): void { this.counts.set(key, (this.counts.get(key) ?? 0) + 1); this.total += 1; }
  settle(common = COMMON): void {
    for (const key of this.counts.keys()) if (this.share(key) >= this.total * common) this.ground.push(key);
  }
  /** How many outline cells look like this colour. */
  share(key: number): number {
    let alike = 0;
    for (const [other, count] of this.counts) if (Ground.alike(key, other)) alike += count;
    return alike;
  }
  /** Whether shades of the ground lead from one colour to the other in small steps, as they do on lit paper or a wall. */
  runsInto(from: number, to: number): boolean {
    const reached = [from];
    const left = new Set(this.ground);
    for (let n = 0; n < reached.length; n += 1) {
      if (Ground.alike(reached[n]!, to)) return true;
      for (const other of left) if (Ground.alike(reached[n]!, other)) { left.delete(other); reached.push(other); }
    }
    return false;
  }
  /** Colours of a soft shadow join the ground. */
  accept(keys: Iterable<number>): void { this.ground.push(...keys); this.known.clear(); }
  has(key: number): boolean {
    let is = this.known.get(key);
    if (is === undefined) { is = this.ground.some((other) => Ground.alike(key, other)); this.known.set(key, is); }
    return is;
  }
}

/** How many cells each cell of the hole lies from its nearest edge. */
export function depths(role: Uint8Array, w: number, h: number): Uint16Array {
  const depth = new Uint16Array(w * h);
  for (let q = 0; q < depth.length; q += 1) if (role[q] === FILL_HOLE) depth[q] = 1 + Math.min(q % w > 0 ? depth[q - 1]! : 0, q >= w ? depth[q - w]! : 0);
  for (let q = depth.length - 1; q >= 0; q -= 1) if (role[q] === FILL_HOLE) {
    depth[q] = Math.min(depth[q]!, 1 + Math.min(q % w < w - 1 ? depth[q + 1]! : 0, q < depth.length - w ? depth[q + w]! : 0));
  }
  return depth;
}
/** The same for the middle of the hole. */
const deepest = (role: Uint8Array, w: number, h: number): number => depths(role, w, h).reduce((most, depth) => Math.max(most, depth), 0);

/** Downsampled cell grid shared by `keepToPlainSurround` and `setThingsAside` so 24 MP regions scan once. */
export interface SurroundGrid {
  readonly f: number;
  readonly w: number;
  readonly h: number;
  readonly role: Uint8Array;
  readonly key: Uint16Array;
  readonly luma: Uint8Array;
  readonly rgb: Uint8Array;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function writeCell(sums: Int32Array, role: Uint8Array, key: Uint16Array, luma: Uint8Array, rgb: Uint8Array, q: number): number {
  const own = sums[FILL_HOLE * 4 + 3]! > 0 ? FILL_HOLE : sums[FILL_IGNORED * 4 + 3]! > 0 ? FILL_IGNORED : FILL_KNOWN;
  const at = own * 4, n = sums[at + 3]!, r = (sums[at]! / n) | 0, g = (sums[at + 1]! / n) | 0, b = (sums[at + 2]! / n) | 0;
  role[q] = own; key[q] = Ground.key(r, g, b); luma[q] = (r + 2 * g + b) >> 2;
  rgb[q * 3] = r; rgb[q * 3 + 1] = g; rgb[q * 3 + 2] = b;
  return own;
}

/** Downsamples `image` and `state` into coarse cells with one reused buffer. */
export function buildSurroundGrid(image: TextureFillImage, state: Uint8Array, cells = CELLS): SurroundGrid {
  const { width, height, data } = image;
  const f = Math.max(2, Math.ceil(Math.max(width, height) / cells));
  const w = Math.ceil(width / f), h = Math.ceil(height / f);
  const role = new Uint8Array(w * h), key = new Uint16Array(w * h), luma = new Uint8Array(w * h), rgb = new Uint8Array(w * h * 3);
  const sums = new Int32Array(12);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, q = 0; y < h; y += 1) {
    const yEnd = Math.min(height, y * f + f);
    for (let x = 0; x < w; x += 1, q += 1) {
      sums.fill(0);
      const xStart = x * f, xEnd = Math.min(width, xStart + f);
      for (let j = y * f; j < yEnd; j += 1) {
        for (let p = j * width + xStart, end = j * width + xEnd; p < end; p += 1) {
          const at = state[p]! * 4, o = p * 4;
          sums[at] = sums[at]! + data[o]!; sums[at + 1] = sums[at + 1]! + data[o + 1]!;
          sums[at + 2] = sums[at + 2]! + data[o + 2]!; sums[at + 3] = sums[at + 3]! + 1;
        }
      }
      if (writeCell(sums, role, key, luma, rgb, q) === FILL_HOLE) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  }
  return { f, w, h, role, key, luma, rgb, x0, y0, x1, y1 };
}

/** Coarsens an already-built `SurroundGrid` to a smaller cell budget without rescanning full-resolution pixels. */
export function coarsenSurroundGrid(grid: SurroundGrid, width: number, height: number, cells: number): SurroundGrid {
  const f = Math.max(2, Math.ceil(Math.max(width, height) / cells));
  if (f <= grid.f) return grid;
  const w = Math.ceil(width / f), h = Math.ceil(height / f);
  const role = new Uint8Array(w * h), key = new Uint16Array(w * h), luma = new Uint8Array(w * h), rgb = new Uint8Array(w * h * 3);
  const sums = new Int32Array(12);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const { f: sf, w: sw, h: sh, role: sRole, rgb: sRgb } = grid;
  for (let ty = 0, q = 0; ty < h; ty += 1) {
    const py0 = ty * f, py1 = Math.min(height, py0 + f), sy0 = Math.floor(py0 / sf), sy1 = Math.min(sh, Math.ceil(py1 / sf));
    for (let tx = 0; tx < w; tx += 1, q += 1) {
      sums.fill(0);
      const px0 = tx * f, px1 = Math.min(width, px0 + f), sx0 = Math.floor(px0 / sf), sx1 = Math.min(sw, Math.ceil(px1 / sf));
      for (let sy = sy0; sy < sy1; sy += 1) {
        const oy = Math.min((sy + 1) * sf, py1) - Math.max(sy * sf, py0);
        for (let sx = sx0; sx < sx1; sx += 1) {
          const wt = (Math.min((sx + 1) * sf, px1) - Math.max(sx * sf, px0)) * oy;
          if (wt <= 0) continue;
          const sq = sy * sw + sx, at = sRole[sq]! * 4, o = sq * 3;
          sums[at] = sums[at]! + sRgb[o]! * wt; sums[at + 1] = sums[at + 1]! + sRgb[o + 1]! * wt;
          sums[at + 2] = sums[at + 2]! + sRgb[o + 2]! * wt; sums[at + 3] = sums[at + 3]! + wt;
        }
      }
      if (writeCell(sums, role, key, luma, rgb, q) === FILL_HOLE) { x0 = Math.min(x0, tx); x1 = Math.max(x1, tx); y0 = Math.min(y0, ty); y1 = Math.max(y1, ty); }
    }
  }
  return { f, w, h, role, key, luma, rgb, x0, y0, x1, y1 };
}

/**
 * Refines grazed `FILL_HOLE -> FILL_IGNORED` boundaries at pixel resolution inside the coarse grazed zone so 24 MP
 * fills follow the photo's real contour without `f × f` blocky stair-stepping or pockets cut out behind the rim.
 */
export function refineGrazedHole(
  image: TextureFillImage,
  state: Uint8Array,
  next: Uint8Array,
  grid: SurroundGrid,
  seedCells: readonly number[],
  holeCells: readonly number[],
  isForeign: (colorKey: number) => boolean,
  maxDepthPx?: number,
  depthMap?: Uint16Array,
): void {
  const { width, height, data } = image;
  const { f, w, h } = grid;
  let gx0 = w, gy0 = h, gx1 = -1, gy1 = -1;
  for (const cells of [seedCells, holeCells]) for (const q of cells) {
    const x = q % w, y = (q / w) | 0;
    if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y;
  }
  if (gx1 < 0) return;
  gx0 = Math.max(0, gx0 - 1); gy0 = Math.max(0, gy0 - 1);
  gx1 = Math.min(w - 1, gx1 + 1); gy1 = Math.min(h - 1, gy1 + 1);
  const gw = gx1 - gx0 + 1, gh = gy1 - gy0 + 1;
  // Bit 1: allowed grazed zone; bit 2: boundary seed zone adjacent to the grazed outline.
  const zone = new Uint8Array(gw * gh);
  const markZone = (cells: readonly number[], bit: number): void => {
    for (const q of cells) {
      const cx = q % w, cy = (q / w) | 0;
      for (let j = Math.max(gy0, cy - 1); j <= Math.min(gy1, cy + 1); j += 1) {
        for (let i = Math.max(gx0, cx - 1); i <= Math.min(gx1, cx + 1); i += 1) zone[(j - gy0) * gw + (i - gx0)]! |= bit;
      }
    }
  };
  markZone(seedCells, 3);
  markZone(holeCells, 1);

  const px0 = gx0 * f, py0 = gy0 * f, px1 = Math.min(width, (gx1 + 1) * f), py1 = Math.min(height, (gy1 + 1) * f);
  const bw = px1 - px0, bh = py1 - py0;
  const foreignCache = new Uint8Array(bw * bh);
  const isForeignAt = (lx: number, ly: number): boolean => {
    const idx = ly * bw + lx, cached = foreignCache[idx]!;
    if (cached) return cached === 2;
    const x = px0 + lx, y = py0 + ly;
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j += 1) {
      for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i += 1) {
        const o = (j * width + i) * 4;
        r += data[o]!; g += data[o + 1]!; b += data[o + 2]!; n += 1;
      }
    }
    const foreign = isForeign(Ground.key((r / n) | 0, (g / n) | 0, (b / n) | 0));
    foreignCache[idx] = foreign ? 2 : 1;
    return foreign;
  };
  const zoneAt = (x: number, y: number): number => zone[(((y / f) | 0) - gy0) * gw + (((x / f) | 0) - gx0)]!;

  const kept = new Uint8Array(bw * bh);
  const queue: number[] = [];
  for (let ly = 0; ly < bh; ly += 1) {
    const y = py0 + ly, row = y * width;
    for (let lx = 0; lx < bw; lx += 1) {
      const x = px0 + lx, p = row + x;
      if (state[p] !== FILL_HOLE || (zoneAt(x, y) & 2) === 0) continue;
      const touchesKnown = (x > 0 && state[p - 1] === FILL_KNOWN) || (x + 1 < width && state[p + 1] === FILL_KNOWN)
        || (y > 0 && state[p - width] === FILL_KNOWN) || (y + 1 < height && state[p + width] === FILL_KNOWN);
      if (!touchesKnown || !isForeignAt(lx, ly)) continue;
      const idx = ly * bw + lx;
      kept[idx] = 1; queue.push(idx);
    }
  }
  if (queue.length === 0) return;

  const limit = maxDepthPx !== undefined ? maxDepthPx + 1 : 0;
  for (let head = 0; head < queue.length; head += 1) {
    const idx = queue[head]!, lx = idx % bw, ly = (idx / bw) | 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = ly + dy;
      if (ny < 0 || ny >= bh) continue;
      const gy = py0 + ny, row = gy * width;
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = lx + dx;
        if (nx < 0 || nx >= bw) continue;
        const nIdx = ny * bw + nx;
        if (kept[nIdx]) continue;
        const gx = px0 + nx;
        if (state[row + gx] !== FILL_HOLE || (zoneAt(gx, gy) & 1) === 0 || !isForeignAt(nx, ny)) continue;
        if (limit > 0 && (!depthMap || (depthMap[((gy / f) | 0) * w + ((gx / f) | 0)]! + 1) * f > limit)) {
          let d = 1;
          while (d <= limit && gx - d >= 0 && gx + d < width && gy - d >= 0 && gy + d < height
            && state[row + gx - d] === FILL_HOLE && state[row + gx + d] === FILL_HOLE
            && state[row - d * width + gx] === FILL_HOLE && state[row + d * width + gx] === FILL_HOLE) d += 1;
          if (d > limit) return;
        }
        kept[nIdx] = 1; queue.push(nIdx);
      }
    }
  }

  // Dilate by 1 px (on top of the 3x3 local mean) so anti-aliased edges stay smooth without coarse blocks.
  // Also exclude adjacent straddling FILL_KNOWN pixels of the grazed object from patch sources.
  for (const idx of queue) {
    const x = px0 + (idx % bw), y = py0 + ((idx / bw) | 0);
    for (let dy = -1; dy <= 1; dy += 1) {
      const gy = y + dy;
      if (gy < 0 || gy >= height) continue;
      const row = gy * width;
      for (let dx = -1; dx <= 1; dx += 1) {
        const gx = x + dx;
        if (gx >= 0 && gx < width && state[row + gx] !== FILL_IGNORED) next[row + gx] = FILL_IGNORED;
      }
    }
  }

  // Close tiny hole pockets trapped behind the grazed band (e.g., light wicker reeds behind a basket's dark shadow).
  let hasBorderHole = false;
  for (let lx = 0; lx < bw && !hasBorderHole; lx += 1) {
    if (next[py0 * width + px0 + lx] === FILL_HOLE || next[(py1 - 1) * width + px0 + lx] === FILL_HOLE) hasBorderHole = true;
  }
  for (let ly = 0; ly < bh && !hasBorderHole; ly += 1) {
    if (next[(py0 + ly) * width + px0] === FILL_HOLE || next[(py0 + ly) * width + px1 - 1] === FILL_HOLE) hasBorderHole = true;
  }
  if (!hasBorderHole) return;
  const seen = new Uint8Array(bw * bh);
  const pocket: number[] = [];
  for (const idx of queue) {
    const sx = idx % bw, sy = (idx / bw) | 0;
    for (let dy = -2; dy <= 2; dy += 1) {
      const ay = sy + dy;
      if (ay <= 0 || ay >= bh - 1) continue;
      for (let dx = -2; dx <= 2; dx += 1) {
        const ax = sx + dx;
        if (ax <= 0 || ax >= bw - 1) continue;
        const start = ay * bw + ax;
        if (seen[start] || next[(py0 + ay) * width + px0 + ax] !== FILL_HOLE) continue;
        seen[start] = 1;
        pocket.length = 0;
        pocket.push(start);
        let escaped = false;
        for (let n = 0; n < pocket.length; n += 1) {
          const cur = pocket[n]!, cx = cur % bw, cy = (cur / bw) | 0;
          if (cx === 0 || cy === 0 || cx === bw - 1 || cy === bh - 1) { escaped = true; continue; }
          for (const nb of [cur - 1, cur + 1, cur - bw, cur + bw]) {
            if (seen[nb] || next[(py0 + ((nb / bw) | 0)) * width + px0 + (nb % bw)] !== FILL_HOLE) continue;
            seen[nb] = 1;
            pocket.push(nb);
          }
        }
        if (!escaped) for (const cur of pocket) next[(py0 + ((cur / bw) | 0)) * width + px0 + (cur % bw)] = FILL_IGNORED;
      }
    }
  }
}

/** Whether any pixel in `cells` lies at least `radius` pixels inside `FILL_HOLE` in Manhattan distance, without allocating. */
function hasWideCore(state: Uint8Array, width: number, height: number, { f, w }: SurroundGrid, cells: readonly number[], radius: number): boolean {
  const r = radius - 1;
  for (const q of cells) {
    const x0 = (q % w) * f, y0 = ((q / w) | 0) * f;
    const x1 = Math.min(width - r, x0 + f), y1 = Math.min(height - r, y0 + f);
    for (let y = Math.max(r, y0); y < y1; y += 1) {
      const row = y * width;
      for (let x = Math.max(r, x0); x < x1; x += 1) {
        const p = row + x;
        if (state[p] !== FILL_HOLE || state[p - r] !== FILL_HOLE || state[p + r] !== FILL_HOLE
          || state[p - r * width] !== FILL_HOLE || state[p + r * width] !== FILL_HOLE) continue;
        let inside = true;
        for (let dy = -r; dy <= r && inside; dy += 1) {
          const span = r - Math.abs(dy), rRow = (y + dy) * width + x;
          for (let dx = -span; dx <= span; dx += 1) if (state[rRow + dx] !== FILL_HOLE) { inside = false; break; }
        }
        if (inside) return true;
      }
    }
  }
  return false;
}

/**
 * `state` with everything that is not the plain ground around the selection set aside (`FILL_IGNORED`), and with the
 * edge of a merely grazed object left out of the hole. Null when the selection does not lie on plain ground, or when
 * nothing needs setting aside: the fill then goes on as it is.
 */
export function keepToPlainSurround(image: TextureFillImage, state: Uint8Array, grid = buildSurroundGrid(image, state)): Uint8Array | null {
  const { width, height } = image;
  const { f, w, h, role, key, luma, x0, y0, x1, y1 } = grid;
  if (x1 < 0) return null;

  /** Calls `visit` for the cells within `reach` of `q`, itself left out. */
  const around = (q: number, reach: number, visit: (cell: number) => void): void => {
    const x = q % w, y = (q / w) | 0;
    for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j += 1) {
      for (let i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); i += 1) if (j !== y || i !== x) visit(j * w + i);
    }
  };

  // The outline: known cells within two of the hole.
  const onOutline = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const q = y * w + x;
    if (role[q] !== FILL_HOLE || (x > 0 && x < w - 1 && y > 0 && y < h - 1
      && role[q - 1] === FILL_HOLE && role[q + 1] === FILL_HOLE && role[q - w] === FILL_HOLE && role[q + w] === FILL_HOLE)) continue;
    around(q, 2, (cell) => { if (role[cell] === FILL_KNOWN) onOutline[cell] = 1; });
  }
  const outline: number[] = [];
  const ground = new Ground();
  for (let q = 0; q < onOutline.length; q += 1) if (onOutline[q]) { outline.push(q); ground.add(key[q]!); }
  if (outline.length < 24) return null;
  ground.settle();

  // A pattern (doors, bricks, print) has to be continued with all that belongs to it, not only with its usual colour.
  let patterned = 0, meets = false;
  for (const q of outline) {
    if (!ground.has(key[q]!)) continue;
    let step = 0;
    around(q, 1, (cell) => {
      if (!onOutline[cell] || !ground.has(key[cell]!)) return;
      step = Math.max(step, Math.abs(luma[cell]! - luma[q]!));
      // Two surfaces that meet right here: the edge between them has to go on through the hole.
      meets ||= !Ground.alike(key[q]!, key[cell]!, OTHER_GROUND) && !ground.runsInto(key[q]!, key[cell]!);
    });
    if (step >= PATTERN_STEP) patterned += 1;
  }
  if (meets || patterned > outline.length * MOST_PATTERN) return null;

  // What is not ground on the outline, in connected runs.
  const runs: { readonly cells: number[]; readonly ends: number[]; readonly step: number }[] = [];
  const seen = new Uint8Array(w * h);
  for (const start of outline) {
    if (seen[start] || ground.has(key[start]!)) continue;
    const cells = [start];
    const ends: number[] = [];
    let step = 0;
    seen[start] = 1;
    for (let n = 0; n < cells.length; n += 1) {
      const q = cells[n]!;
      around(q, 1, (cell) => { if (role[cell] === FILL_KNOWN) step = Math.max(step, Math.abs(luma[cell]! - luma[q]!)); });
      around(q, 2, (cell) => {
        if (!onOutline[cell] || seen[cell]) return;
        if (ground.has(key[cell]!)) { ends.push(key[cell]!); return; }
        seen[cell] = 1; cells.push(cell);
      });
    }
    if (cells.length >= LEAST_RUN) runs.push({ cells, ends, step });
  }
  const objects = runs.filter((run) => run.step >= HARD_STEP);

  /** The cells of the hole that `like` accepts and that hang together with these outline cells. */
  const reachedFrom = (cells: readonly number[], like: (cell: number) => boolean): Uint8Array => {
    const reached = new Uint8Array(w * h);
    const list: number[] = [];
    const take = (from: number, reach: number): void => around(from, reach, (cell) => {
      if (role[cell] === FILL_HOLE && !reached[cell] && like(cell)) { reached[cell] = 1; list.push(cell); }
    });
    for (const q of cells) take(q, 2);
    for (let n = 0; n < list.length; n += 1) take(list[n]!, 1);
    return reached;
  };
  const touches = (reached: Uint8Array, cells: readonly number[]): boolean => cells.some((q) => {
    let is = false;
    around(q, 2, (cell) => { if (reached[cell]) is = true; });
    return is;
  });
  /**
   * Whether the same thing comes out on two sides of what is being removed: a cable behind a bottle has to go on. Two
   * drawings that end in the selection are not that, and neither is a cable seen all the way through it with nothing
   * else there: that cable is what is being removed.
   */
  const goesOnBehind = (parts: readonly (readonly number[])[]): boolean => parts.some((one, index) => {
    const colors = [...new Set(one.map((q) => key[q]!))];
    const like = (cell: number): boolean => colors.some((color) => Ground.alike(color, key[cell]!));
    const matching = parts.slice(index + 1).filter((other) => other.filter(like).length > other.length / 2);
    if (matching.length === 0) return false;
    const covered = reachedFrom(one, (cell) => !ground.has(key[cell]!));
    const joined = matching.filter((other) => touches(covered, other));
    if (joined.length === 0) return false;
    const seen = reachedFrom(one, (cell) => like(cell) && !ground.has(key[cell]!));
    if (joined.some((other) => !touches(seen, other))) return true;
    // Something of the line's own color sits on it: what was followed is thicker than the line where it comes in.
    if (deepest(seen, w, h) > one.length / 4 + 2) return true;
    let holes = 0, beside = 0;
    for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_HOLE) {
      holes += 1;
      if (seen[q] || ground.has(key[q]!)) continue;
      let edge = false;
      around(q, 2, (cell) => { if (seen[cell]) edge = true; });
      if (!edge) beside += 1;
    }
    return beside > Math.max(BESIDE_LEAST, holes * BESIDE_SHARE);
  });
  ground.accept(new Set(runs.filter((run) => run.step < HARD_STEP).flatMap((run) => run.cells.map((q) => key[q]!))));
  if (objects.reduce((sum, run) => sum + run.cells.length, 0) > outline.length * MOST_OBJECT) return null;
  if (objects.some((run) => run.cells.length > outline.length * LARGEST_OBJECT)) return null;
  for (const run of objects) {
    // Different ground on its two sides: the edge between two surfaces, which has to go on through the hole.
    // The end that most of the outline looks like: the few cells right beside the object are half object.
    let usual = 0, most = -1;
    for (const end of new Set(run.ends)) { const share = ground.share(end); if (share > most) { most = share; usual = end; } }
    const others = run.ends.filter((end) => !Ground.alike(usual, end, OTHER_GROUND));
    if (others.length <= run.ends.length * 0.25) continue;
    // A soft edge has such colors too, but only a few cells of each; a second surface goes on along the outline.
    const surface = outline.filter((q) => !Ground.alike(usual, key[q]!, OTHER_GROUND) && others.some((end) => Ground.alike(end, key[q]!))
      && !run.cells.includes(q)).length;
    if (surface > outline.length * COMMON) return null;
  }
  if (goesOnBehind(objects.map((run) => run.cells))) return null;

  // Everything known that is not this ground, with two cells around it for its soft edge.
  const foreign = new Uint8Array(w * h);
  let known = 0, aside = 0;
  for (let q = 0; q < role.length; q += 1) {
    if (role[q] !== FILL_KNOWN) continue;
    known += 1;
    if (ground.has(key[q]!)) continue;
    let company = 0;
    around(q, 1, (cell) => { if (role[cell] !== FILL_IGNORED && !ground.has(key[cell]!)) company += 1; });
    if (company >= 2) foreign[q] = 1;
  }
  const wide = foreign.slice();
  for (let q = 0; q < foreign.length; q += 1) if (foreign[q]) around(q, 2, (cell) => { if (role[cell] === FILL_KNOWN) wide[cell] = 1; });
  for (const mark of wide) aside += mark;
  if (aside === 0 || known - aside < known * LEAST_GROUND) return null;

  const next = state.slice();
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = ((y / f) | 0) * w;
    for (let cell = row, end = p + width; p < end; cell += 1) {
      const last = Math.min(end, p + f);
      if (!wide[cell]) { p = last; continue; }
      for (; p < last; p += 1) if (state[p] === FILL_KNOWN) next[p] = FILL_IGNORED;
    }
  }

  // Objects the selection only grazes: their edge inside it is theirs, not what is being removed.
  // Measure each hole component's own width in pixels so small or narrow parts inside a 24 MP region keep protection,
  // while hairs and scratches (< 2 * HAIR_HALF_WIDTH_PX wide) are still removed completely.
  const depthMap = depths(role, w, h);
  const comp = new Int32Array(w * h);
  const compMiddlePx: number[] = [0];
  const stack: number[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const start = y * w + x;
    if (role[start] !== FILL_HOLE || comp[start]) continue;
    const id = compMiddlePx.length;
    comp[start] = id;
    stack.length = 0;
    stack.push(start);
    let maxD = depthMap[start]!;
    for (let n = 0; n < stack.length; n += 1) {
      const q = stack[n]!, qx = q % w, qy = (q / w) | 0;
      if (depthMap[q]! > maxD) maxD = depthMap[q]!;
      if (qx > 0 && role[q - 1] === FILL_HOLE && !comp[q - 1]) { comp[q - 1] = id; stack.push(q - 1); }
      if (qx + 1 < w && role[q + 1] === FILL_HOLE && !comp[q + 1]) { comp[q + 1] = id; stack.push(q + 1); }
      if (qy > 0 && role[q - w] === FILL_HOLE && !comp[q - w]) { comp[q - w] = id; stack.push(q - w); }
      if (qy + 1 < h && role[q + w] === FILL_HOLE && !comp[q + w]) { comp[q + w] = id; stack.push(q + w); }
    }
    compMiddlePx.push(f > 2 && maxD < 4
      ? (hasWideCore(state, width, height, grid, stack, HAIR_HALF_WIDTH_PX) ? Math.max(HAIR_HALF_WIDTH_PX, maxD * f) : 0)
      : maxD * f);
  }

  const inside = new Uint8Array(w * h);
  for (const run of objects) {
    let middlePx = Infinity;
    for (const q of run.cells) around(q, 2, (cell) => { const id = comp[cell]!; if (id && compMiddlePx[id]! < middlePx) middlePx = compMiddlePx[id]!; });
    if (!Number.isFinite(middlePx) || middlePx < HAIR_HALF_WIDTH_PX) continue;
    const grazePx = Math.min(GRAZE_MOST * f, Math.max(GRAZE_LEAST_PX, Math.round(GRAZE_SHARE * middlePx)));
    // Allow one extra coarse cell for sub-cell boundary straddling; `refineGrazedHole` enforces exact `grazePx`.
    const graze = Math.ceil(grazePx / f) + 1;
    const cells: number[] = [];
    const take = (from: number): void => around(from, 1, (cell) => {
      if (role[cell] === FILL_HOLE && !inside[cell] && !ground.has(key[cell]!)) { inside[cell] = 1; cells.push(cell); }
    });
    for (const q of run.cells) take(q);
    let reached = 0;
    for (let n = 0; n < cells.length && reached <= graze; n += 1) {
      const q = cells[n]!;
      const x = q % w, y = (q / w) | 0;
      // Straight out to the nearest side of the hole.
      let depth = 1;
      while (depth <= graze && x - depth >= 0 && x + depth < w && y - depth >= 0 && y + depth < h
        && role[q - depth] === FILL_HOLE && role[q + depth] === FILL_HOLE && role[q - depth * w] === FILL_HOLE && role[q + depth * w] === FILL_HOLE) depth += 1;
      reached = Math.max(reached, depth);
      take(q);
    }
    // A hair just inside the edge stays shallow as well, but it runs on far longer than it is wide where it comes in.
    if (reached > graze || cells.length > run.cells.length * (graze + 2)) continue;
    refineGrazedHole(image, state, next, grid, run.cells, cells, (k) => !ground.has(k), grazePx, depthMap);
  }

  return next.includes(FILL_HOLE) ? next : null;
}
