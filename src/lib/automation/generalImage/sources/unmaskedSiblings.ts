import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { labPlanes, type LabPlanes } from './removalWitnessKernel';

/**
 * Unmasked-sibling detector (removal witness cause 4): after a multi-instance clean-up (crumbs, specks, dust, lint),
 * finds instances of the same kind that the matte never covered and that therefore still sit in the draft.
 *
 * Pure and truth-free. It learns a signature from the removed instances in BEFORE (polarity, median Lab step against
 * the local surround, core radius range), then searches AFTER over `surface \ (removedMatte ∪ protected)` with a
 * local-median residual and keeps components that match the signature's sign, colour and scale. The background is a
 * tile median over search-eligible pixels only, so near the frame edge and the product boundary it is one-sided
 * (no mirror padding, protected pixels never vote). A self-calibrating clutter guard refuses (no findings, with the
 * reason) when the untouched surface holds matching blobs at more than `CLUTTER_DENSITY_MULTIPLE` times the removed
 * set's density: on such a surface "a speck like the removed ones" is the grain, not a miss.
 *
 * Called by `missedSiblingHotspots.ts`, the removal witness's advisory `missed-sibling` read (critic crops and the
 * verification dossier only), on the working grid with full-frame masks on that grid and
 * `searchBox: unmaskedSiblingsSearchBox(removedMatte, width, height)`. That caller, not this detector, decides whether
 * a matte is a set of instances at all: every component of the matte is learned here as an instance, so a
 * single-object matte with stray fragments must not reach it.
 *
 * `clusters[].box` is on the 0..10000 frame grid (x0, y0, x1, y1), ready for critic crops and repair findings.
 *
 * Local search (optional): pass `searchBox: unmaskedSiblingsSearchBox(matte, width, height)` and every plane is
 * computed on that box grown by a context margin (`unmaskedSiblingsContextPx`), not on the whole frame. Tiles stay on
 * the frame's tile lattice, so every whole tile inside the window has exactly the full-frame median, and the margin
 * covers the chain of tile lookups (background, centre, spread); the result then equals the full-frame result
 * restricted to the box: only components wholly inside the box are reported, and the clutter guard's areas are the
 * box's.
 */

export type UnmaskedSiblingsRefusal =
  | 'size-mismatch'
  | 'no-removed-instances'
  | 'single-instance'
  | 'empty-surface'
  | 'clutter'
  /** The search box does not contain the whole removal matte. */
  | 'search-box';

export interface UnmaskedSiblingsInput {
  readonly before: Raster;
  /** The clean-up draft on the same grid as `before`. */
  readonly after: Raster;
  /** Full-frame removal matte (non-zero = removed), one byte per pixel. */
  readonly removedMatte: Uint8Array;
  /** Full-frame protected mask (product, excluded regions); never searched and never votes in the background. */
  readonly protectedMask?: Uint8Array | null;
  /** Full-frame surface mask (where siblings may lie); null = the whole frame. */
  readonly surfaceMask?: Uint8Array | null;
  /** At most 6. */
  readonly maxFindings?: number;
  /**
   * Optional local search, frame pixels [x0, y0, x1, y1) (see `unmaskedSiblingsSearchBox`); must contain the matte.
   * Null = the whole frame (byte-identical to the frame-wide detector).
   */
  readonly searchBox?: readonly [number, number, number, number] | null;
  /** Test reference only: with a search box, still compute every plane on the whole frame (default true = crop). */
  readonly cropToSearchBox?: boolean;
}

export interface UnmaskedSiblingSignature {
  /** Removed instances with a measurable step against their surround. */
  readonly instances: number;
  readonly polarity: 'darker' | 'brighter';
  /** Median Lab step of the instances' cores against the local surround median. */
  readonly dL: number;
  readonly da: number;
  readonly db: number;
  /** Equivalent-disc radius of the instance cores, in pixels. */
  readonly radiusMin: number;
  readonly radiusMax: number;
}

export interface UnmaskedSiblingCluster {
  /** [x0, y0, x1, y1] on the 0..10000 frame grid. */
  readonly box: readonly [number, number, number, number];
  readonly areaPx: number;
  /** |mean Lab residual| of the component against the local surround median (Delta E 1976). */
  readonly contrastDe: number;
  /** Cosine between the component's Lab residual and the signature step. */
  readonly colorSim: number;
  /** Within 48 px of the frame border or 32 px of the protected region. */
  readonly nearEdge: boolean;
}

export interface UnmaskedSiblingsResult {
  readonly status: 'measured' | 'refused';
  readonly reason: UnmaskedSiblingsRefusal | null;
  readonly signature: UnmaskedSiblingSignature | null;
  /** All matching components found (the clusters list keeps the strongest `maxFindings`). */
  readonly missedSiblingCount: number;
  readonly clusters: readonly UnmaskedSiblingCluster[];
  /** missed / (missed + removed instances): the share of the instance set the matte did not cover. */
  readonly coverageGapFraction: number;
  /** (matching blobs per untouched-surface pixel) / (removed instances per surface pixel); null when not measured. */
  readonly densityRatio: number | null;
}

export const UNMASKED_SIBLINGS_MAX_FINDINGS = 6;
/** The clutter guard's stated multiple: refuse when the untouched surface is denser in matches than this x removed. */
export const CLUTTER_DENSITY_MULTIPLE = 2;
const MIN_INSTANCES = 2;
/** An instance (or a match) must step at least this far from its surround, Delta E. */
const MIN_STEP_DE = 2;
const Z_PIXEL = 3;
const Z_PEAK = 4.5;
/** A match's Lab step must point this closely along the removed instances' step (cosine). */
export const UNMASKED_SIBLING_COLOR_SIM_MIN = 0.75;
const COLOR_SIM_MIN = UNMASKED_SIBLING_COLOR_SIM_MIN;
/** Allowed chroma departure from the scaled signature chroma, as a share of max(signature chroma, 0.4 x |step|). */
const CHROMA_TOLERANCE = 0.5;
const SCALE_LO = 0.35;
const SCALE_HI = 2.5;
const MAX_ELONGATION = 4;
const EXCLUSION_DILATE = 2;
const FRAME_EDGE_PX = 48;
const PRODUCT_EDGE_PX = 32;
const SPREAD_FLOOR = 0.6;
const FIRST_TILE = 24;
const MIN_TILE = 12;
const MAX_TILE = 64;
/**
 * Context margin of a cropped run, in tiles of the run's tile. A tile-field value at a pixel interpolates the two tiles
 * whose centres bracket it, so it reads pixels up to 1.5 tiles away, and tiles on the frame lattice that lie wholly
 * inside the window are exactly the full-frame tiles. The spread reads the centre, the centre reads the smoothed
 * residual, the residual reads the AFTER background: three chained fields, 4.5 tiles, plus one tile so hole tiles
 * (filled from their 8 neighbours) one tile deep at any level still read only whole in-window tiles.
 */
const CONTEXT_TILES = 5.5;

/** The tile a run picks for instances of core radius `radius` (about 8 radii, so one instance is < 5% of a tile). */
function instanceTile(radius: number): number {
  return Math.max(MIN_TILE, Math.min(MAX_TILE, Math.round(8 * radius)));
}

function refused(reason: UnmaskedSiblingsRefusal, signature: UnmaskedSiblingSignature | null = null, densityRatio: number | null = null): UnmaskedSiblingsResult {
  return { status: 'refused', reason, signature, missedSiblingCount: 0, clusters: [], coverageGapFraction: 0, densityRatio };
}

function medianOf(values: Float32Array, count: number): number {
  const v = values.subarray(0, count).sort();
  const mid = count >> 1;
  return count % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** Square dilation by `radius` (separable max). */
function dilate(source: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const row = new Uint8Array(source.length);
  for (let y = 0; y < height; y += 1) {
    let last = -Infinity;
    for (let x = 0; x < width; x += 1) {
      if (source[y * width + x]) last = x;
      if (x - last <= radius) row[y * width + x] = 1;
    }
    last = Infinity;
    for (let x = width - 1; x >= 0; x -= 1) {
      if (source[y * width + x]) last = x;
      if (last - x <= radius) row[y * width + x] = 1;
    }
  }
  const out = new Uint8Array(source.length);
  for (let x = 0; x < width; x += 1) {
    let last = -Infinity;
    for (let y = 0; y < height; y += 1) {
      if (row[y * width + x]) last = y;
      if (y - last <= radius) out[y * width + x] = 1;
    }
    last = Infinity;
    for (let y = height - 1; y >= 0; y -= 1) {
      if (row[y * width + x]) last = y;
      if (last - y <= radius) out[y * width + x] = 1;
    }
  }
  return out;
}

/** 8-connected components of `select`; returns labels (0 = none, 1..count). */
function components(select: Uint8Array, width: number, height: number): { labels: Int32Array; count: number } {
  const labels = new Int32Array(select.length);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < select.length; start += 1) {
    if (!select[start] || labels[start]) continue;
    count += 1;
    labels[start] = count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (select[j] && !labels[j]) { labels[j] = count; stack.push(j); }
        }
      }
    }
  }
  return { labels, count };
}

/** The computing window: its size and its origin in frame pixels (0, 0 for a frame-wide run). */
interface Grid {
  readonly width: number;
  readonly height: number;
  readonly ox: number;
  readonly oy: number;
}

interface TileField {
  readonly tile: number;
  /** Frame-lattice index of the window's first tile column and row. */
  readonly tx0: number;
  readonly ty0: number;
  readonly nx: number;
  readonly ny: number;
  /** Per-tile value per channel (NaN where the tile had too few voters before filling). */
  readonly values: Float32Array[];
}

/**
 * Per-tile median of each channel over `voters`, holes filled from the nearest valid tiles. Border tiles only see
 * in-frame pixels and tiles at the product only see surface pixels: the median there is one-sided by construction.
 */
function tileMedians(channels: readonly Float32Array[], voters: Uint8Array, grid: Grid, tile: number): TileField | null {
  const { width, height, ox, oy } = grid;
  // Tiles sit on the frame's lattice (multiples of `tile` in frame pixels); a window clips its first and last tiles.
  const tx0 = Math.floor(ox / tile), ty0 = Math.floor(oy / tile);
  const nx = Math.floor((ox + width - 1) / tile) - tx0 + 1, ny = Math.floor((oy + height - 1) / tile) - ty0 + 1;
  const values = channels.map(() => new Float32Array(nx * ny).fill(Number.NaN));
  const scratch = new Float32Array(tile * tile);
  let any = false;
  for (let ty = 0; ty < ny; ty += 1) {
    for (let tx = 0; tx < nx; tx += 1) {
      const x0 = Math.max(0, (tx0 + tx) * tile - ox), y0 = Math.max(0, (ty0 + ty) * tile - oy);
      const x1 = Math.min(width, (tx0 + tx + 1) * tile - ox), y1 = Math.min(height, (ty0 + ty + 1) * tile - oy);
      // 15% of the tile's in-window area (a whole tile: 15% of tile^2, as before), at least 8.
      const minVoters = Math.max(8, Math.floor((x1 - x0) * (y1 - y0) * 0.15));
      channels.forEach((plane, c) => {
        let k = 0;
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
          const i = y * width + x;
          if (voters[i]) scratch[k++] = plane[i]!;
        }
        if (k >= minVoters) { values[c]![ty * nx + tx] = medianOf(scratch, k); any = true; }
      });
    }
  }
  if (!any) return null;
  // Fill empty tiles by repeated 8-neighbour averaging of valid ones (product interiors, matte-covered tiles).
  for (let pass = 0; pass < nx + ny; pass += 1) {
    let missing = 0;
    for (const v of values) {
      const next = v.slice();
      for (let ty = 0; ty < ny; ty += 1) for (let tx = 0; tx < nx; tx += 1) {
        const k = ty * nx + tx;
        if (!Number.isNaN(v[k]!)) continue;
        let sum = 0, m = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          const ux = tx + dx, uy = ty + dy;
          if (ux < 0 || uy < 0 || ux >= nx || uy >= ny) continue;
          const w = v[uy * nx + ux]!;
          if (!Number.isNaN(w)) { sum += w; m += 1; }
        }
        if (m) next[k] = sum / m; else missing += 1;
      }
      v.set(next);
    }
    if (!missing) break;
  }
  return { tile, tx0, ty0, nx, ny, values };
}

/** Bilinear interpolation of a tile field between tile centres, clamped (not mirrored) at the frame. */
function interpolate(field: TileField, channel: number, grid: Grid): Float32Array {
  const { tile, tx0, ty0, nx, ny } = field;
  const { width, height, ox, oy } = grid;
  const v = field.values[channel]!;
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    // Positions in frame-lattice units, so a window and the full frame use the same weights at the same pixel.
    const fy = Math.min(ty0 + ny - 1, Math.max(ty0, (oy + y + 0.5) / tile - 0.5));
    const fy0 = Math.floor(fy), wy = fy - fy0;
    const y0 = fy0 - ty0, y1 = Math.min(ny - 1, y0 + 1);
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(tx0 + nx - 1, Math.max(tx0, (ox + x + 0.5) / tile - 0.5));
      const fx0 = Math.floor(fx), wx = fx - fx0;
      const x0 = fx0 - tx0, x1 = Math.min(nx - 1, x0 + 1);
      const top = v[y0 * nx + x0]! * (1 - wx) + v[y0 * nx + x1]! * wx;
      const bottom = v[y1 * nx + x0]! * (1 - wx) + v[y1 * nx + x1]! * wx;
      out[y * width + x] = top * (1 - wy) + bottom * wy;
    }
  }
  return out;
}

function background(lab: LabPlanes, voters: Uint8Array, grid: Grid, tile: number): LabPlanes | null {
  const field = tileMedians([lab.l, lab.a, lab.b], voters, grid, tile);
  if (!field) return null;
  return { l: interpolate(field, 0, grid), a: interpolate(field, 1, grid), b: interpolate(field, 2, grid) };
}

interface Instance { readonly dL: number; readonly da: number; readonly db: number; readonly radius: number }

function medianList(values: readonly number[]): number {
  const v = Float32Array.from(values);
  return medianOf(v, v.length);
}

/** Each matte component's core step against the surround median, from BEFORE. */
function learnInstances(lab: LabPlanes, bg: LabPlanes, matte: Uint8Array, width: number, height: number): Instance[] {
  const { labels, count } = components(matte, width, height);
  const members: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) members[labels[i]! - 1]!.push(i);
  const out: Instance[] = [];
  for (const px of members) {
    const mag = px.map(i => Math.hypot(lab.l[i]! - bg.l[i]!, lab.a[i]! - bg.a[i]!, lab.b[i]! - bg.b[i]!));
    const sorted = Float32Array.from(mag).sort();
    const peak = sorted[Math.floor((sorted.length - 1) * 0.95)]!;
    if (peak < MIN_STEP_DE) continue;
    const core = px.filter((_, k) => mag[k]! >= 0.5 * peak);
    const step = (plane: Float32Array, base: Float32Array) => medianList(core.map(i => plane[i]! - base[i]!));
    out.push({ dL: step(lab.l, bg.l), da: step(lab.a, bg.a), db: step(lab.b, bg.b), radius: Math.sqrt(core.length / Math.PI) });
  }
  return out;
}

/** Two-pass chamfer (3-4) distance in pixels to the nearest `source` pixel. */
function distanceTo(source: Uint8Array, width: number, height: number): Float32Array {
  const INF = 1 << 28;
  const d = new Int32Array(width * height);
  for (let i = 0; i < d.length; i += 1) d[i] = source[i] ? 0 : INF;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    let v = d[i]!;
    if (x > 0) v = Math.min(v, d[i - 1]! + 3);
    if (y > 0) {
      v = Math.min(v, d[i - width]! + 3);
      if (x > 0) v = Math.min(v, d[i - width - 1]! + 4);
      if (x < width - 1) v = Math.min(v, d[i - width + 1]! + 4);
    }
    d[i] = v;
  }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) {
    const i = y * width + x;
    let v = d[i]!;
    if (x < width - 1) v = Math.min(v, d[i + 1]! + 3);
    if (y < height - 1) {
      v = Math.min(v, d[i + width]! + 3);
      if (x < width - 1) v = Math.min(v, d[i + width + 1]! + 4);
      if (x > 0) v = Math.min(v, d[i + width - 1]! + 4);
    }
    d[i] = v;
  }
  return Float32Array.from(d, v => v / 3);
}

type PixelBox = readonly [number, number, number, number];

/** Matte bounding box [x0, y0, x1, y1) and the largest 8-connected component's equivalent-disc radius. */
function matteExtent(matte: Uint8Array, width: number, height: number): { readonly box: PixelBox; readonly radius: number } | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!matte[y * width + x]) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const crop = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (matte[(y0 + y) * width + x0 + x]) crop[y * w + x] = 1;
  const { labels, count } = components(crop, w, h);
  const area = new Int32Array(count + 1);
  for (let i = 0; i < labels.length; i += 1) area[labels[i]!] += 1;
  let largest = 0;
  for (let k = 1; k <= count; k += 1) largest = Math.max(largest, area[k]!);
  return { box: [x0, y0, x1 + 1, y1 + 1], radius: Math.sqrt(largest / Math.PI) };
}

/**
 * Reach of the default search box beyond the matte's bounding box, for instances up to `instanceRadius`: the
 * exclusion dilation, one tile at that instance scale, and the largest match radius the scale gate admits.
 */
export function unmaskedSiblingsReachPx(instanceRadius: number): number {
  return EXCLUSION_DILATE + instanceTile(instanceRadius) + Math.ceil(SCALE_HI * instanceRadius);
}

/**
 * Context a cropped run computes around the part it must reproduce exactly, for a run whose tile is `tile`:
 * `CONTEXT_TILES` tiles, or the product-edge distance plus the largest admitted match when that is wider, plus the
 * exclusion dilation and the 3x3 smoothing and component rings.
 */
export function unmaskedSiblingsContextPx(tile: number, maxMatchRadius: number): number {
  return Math.max(Math.ceil(CONTEXT_TILES * tile), PRODUCT_EDGE_PX + Math.ceil(maxMatchRadius) + 1) + EXCLUSION_DILATE + 2;
}

/**
 * The default search box for a removal matte: its bounding box grown by `unmaskedSiblingsReachPx` of its largest
 * component's radius, clipped to the frame; null when the matte is empty or the wrong size.
 */
export function unmaskedSiblingsSearchBox(removedMatte: Uint8Array, width: number, height: number): PixelBox | null {
  if (removedMatte.length !== width * height) return null;
  const extent = matteExtent(removedMatte, width, height);
  if (!extent) return null;
  const reach = unmaskedSiblingsReachPx(extent.radius);
  const [x0, y0, x1, y1] = extent.box;
  return [Math.max(0, x0 - reach), Math.max(0, y0 - reach), Math.min(width, x1 + reach), Math.min(height, y1 + reach)];
}

/** `box` grown by `margin`, clipped to the frame, as a computing window. */
function windowAround(box: PixelBox, margin: number, width: number, height: number): Grid {
  const x0 = Math.max(0, box[0] - margin), y0 = Math.max(0, box[1] - margin);
  const x1 = Math.min(width, box[2] + margin), y1 = Math.min(height, box[3] + margin);
  return { width: x1 - x0, height: y1 - y0, ox: x0, oy: y0 };
}

function isFrame(grid: Grid, width: number, height: number): boolean {
  return grid.ox === 0 && grid.oy === 0 && grid.width === width && grid.height === height;
}

function cropRaster(raster: Raster, grid: Grid): Raster {
  if (isFrame(grid, raster.width, raster.height)) return raster;
  const data = new Uint8Array(grid.width * grid.height * 4);
  for (let y = 0; y < grid.height; y += 1) {
    const from = ((grid.oy + y) * raster.width + grid.ox) * 4;
    data.set(raster.data.subarray(from, from + grid.width * 4), y * grid.width * 4);
  }
  return { width: grid.width, height: grid.height, data };
}

/** Binary (0/1) copy of a frame mask on the window; an absent mask stays null. */
function cropMask(mask: Uint8Array | null | undefined, grid: Grid, frameWidth: number): Uint8Array | null {
  if (!mask) return null;
  const out = new Uint8Array(grid.width * grid.height);
  for (let y = 0; y < grid.height; y += 1) for (let x = 0; x < grid.width; x += 1) {
    if (mask[(grid.oy + y) * frameWidth + grid.ox + x]) out[y * grid.width + x] = 1;
  }
  return out;
}

interface WindowMasks {
  readonly grid: Grid;
  readonly matte: Uint8Array;
  readonly protectedRaw: Uint8Array;
  readonly protectedWide: Uint8Array;
  readonly matteWide: Uint8Array;
  /** Cropped surface mask (1 = surface); null = the whole window. */
  readonly surface: Uint8Array | null;
}

function windowMasks(input: UnmaskedSiblingsInput, grid: Grid, frameWidth: number): WindowMasks {
  const { width, height } = grid;
  const matte = cropMask(input.removedMatte, grid, frameWidth)!;
  const protectedRaw = cropMask(input.protectedMask, grid, frameWidth) ?? new Uint8Array(width * height);
  return {
    grid,
    matte,
    protectedRaw,
    protectedWide: dilate(protectedRaw, width, height, EXCLUSION_DILATE),
    matteWide: dilate(matte, width, height, EXCLUSION_DILATE),
    surface: cropMask(input.surfaceMask, grid, frameWidth),
  };
}

export function detectUnmaskedSiblings(input: UnmaskedSiblingsInput): UnmaskedSiblingsResult {
  const { before, after, removedMatte } = input;
  const frameWidth = before.width, frameHeight = before.height, frameN = frameWidth * frameHeight;
  const sized = (m: Uint8Array | null | undefined) => !m || m.length === frameN;
  if (after.width !== frameWidth || after.height !== frameHeight || removedMatte.length !== frameN
    || !sized(input.protectedMask) || !sized(input.surfaceMask) || before.data.length !== frameN * 4 || after.data.length !== frameN * 4) {
    return refused('size-mismatch');
  }
  const maxFindings = Math.max(0, Math.min(UNMASKED_SIBLINGS_MAX_FINDINGS, Math.floor(input.maxFindings ?? UNMASKED_SIBLINGS_MAX_FINDINGS)));

  // The box findings are reported for (frame pixels; the whole frame without one) and the windows planes are computed on.
  const frame: Grid = { width: frameWidth, height: frameHeight, ox: 0, oy: 0 };
  let box: PixelBox = [0, 0, frameWidth, frameHeight];
  let signatureGrid = frame;
  const boxed = Boolean(input.searchBox);
  if (input.searchBox) {
    const [bx0, by0, bx1, by1] = input.searchBox;
    if (![bx0, by0, bx1, by1].every(Number.isInteger) || bx0 < 0 || by0 < 0 || bx1 > frameWidth || by1 > frameHeight
      || bx0 >= bx1 || by0 >= by1) return refused('search-box');
    const extent = matteExtent(removedMatte, frameWidth, frameHeight);
    if (!extent) return refused('no-removed-instances');
    const [mx0, my0, mx1, my1] = extent.box;
    if (mx0 < bx0 || my0 < by0 || mx1 > bx1 || my1 > by1) return refused('search-box');
    box = [bx0, by0, bx1, by1];
    // The signature reads BEFORE only around the matte, at the first tile and at the instance tile (core radius <=
    // the largest component's radius, so `instanceTile(extent.radius)` bounds the tile the run picks).
    if (input.cropToSearchBox !== false) {
      const tileBound = Math.max(FIRST_TILE, instanceTile(extent.radius));
      signatureGrid = windowAround(extent.box, unmaskedSiblingsContextPx(tileBound, 0), frameWidth, frameHeight);
    }
  }

  const sm = windowMasks(input, signatureGrid, frameWidth);
  let mattePixels = 0;
  for (let i = 0; i < sm.matte.length; i += 1) if (sm.matte[i]) mattePixels += 1;
  if (!mattePixels) return refused('no-removed-instances');

  // 1) Signature from BEFORE: the surround votes, the matte and the product do not.
  const n = signatureGrid.width * signatureGrid.height;
  const beforeLab = labPlanes(cropRaster(before, signatureGrid));
  const signatureVoters = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if ((!sm.surface || sm.surface[i]) && !sm.matteWide[i] && !sm.protectedWide[i]) signatureVoters[i] = 1;
  const firstBg = background(beforeLab, signatureVoters, signatureGrid, FIRST_TILE);
  if (!firstBg) return refused('empty-surface');
  const firstPass = learnInstances(beforeLab, firstBg, sm.matte, signatureGrid.width, signatureGrid.height);
  if (!firstPass.length) return refused('no-removed-instances');
  // Re-learn with a tile matched to the instance scale.
  const tile = instanceTile(Math.max(...firstPass.map(k => k.radius)));
  const beforeBg = tile === FIRST_TILE ? firstBg : background(beforeLab, signatureVoters, signatureGrid, tile);
  // A thin frame can leave no tile at the instance scale with enough voters.
  if (!beforeBg) return refused('empty-surface');
  const instances = tile === FIRST_TILE ? firstPass : learnInstances(beforeLab, beforeBg, sm.matte, signatureGrid.width, signatureGrid.height);
  if (!instances.length) return refused('no-removed-instances');
  if (instances.length < MIN_INSTANCES) return refused('single-instance');
  const sig = { dL: medianList(instances.map(k => k.dL)), da: medianList(instances.map(k => k.da)), db: medianList(instances.map(k => k.db)) };
  const radii = instances.map(k => k.radius);
  const signature: UnmaskedSiblingSignature = {
    instances: instances.length,
    polarity: sig.dL < 0 ? 'darker' : 'brighter',
    dL: sig.dL, da: sig.da, db: sig.db,
    radiusMin: Math.min(...radii), radiusMax: Math.max(...radii),
  };
  if (Math.hypot(sig.dL, sig.da, sig.db) < MIN_STEP_DE) return refused('no-removed-instances', signature);
  const searchGrid = boxed && input.cropToSearchBox !== false
    ? windowAround(box, unmaskedSiblingsContextPx(tile, SCALE_HI * signature.radiusMax), frameWidth, frameHeight)
    : frame;
  const masks = searchGrid === signatureGrid ? sm : windowMasks(input, searchGrid, frameWidth);
  return searchSiblings(input, masks, box, boxed, frame, tile, signature, instances.length, maxFindings);
}

function searchSiblings(
  input: UnmaskedSiblingsInput, masks: WindowMasks, box: PixelBox, boxed: boolean, frame: Grid,
  tile: number, signature: UnmaskedSiblingSignature, instanceCount: number, maxFindings: number,
): UnmaskedSiblingsResult {
  const { grid, protectedRaw, protectedWide, matteWide } = masks;
  const { width, height, ox, oy } = grid;
  const n = width * height;
  const sig = { dL: signature.dL, da: signature.da, db: signature.db };
  const sigNorm = Math.hypot(sig.dL, sig.da, sig.db);
  const ux = sig.dL / sigNorm, uy = sig.da / sigNorm, uz = sig.db / sigNorm;
  const sigChroma = Math.hypot(sig.da, sig.db);
  // The search box on the window; findings and the clutter guard's areas count only inside it.
  const bx0 = box[0] - ox, by0 = box[1] - oy, bx1 = box[2] - ox, by1 = box[3] - oy;
  const inBox = (i: number) => {
    if (!boxed) return true;
    const x = i % width, y = (i - x) / width;
    return x >= bx0 && x < bx1 && y >= by0 && y < by1;
  };

  // 2) Local-median residual on AFTER over surface \ (matte ∪ protected), projected on the signature step.
  const search = new Uint8Array(n);
  let searchArea = 0, surfaceArea = 0;
  for (let i = 0; i < n; i += 1) {
    if ((masks.surface && !masks.surface[i]) || protectedRaw[i]) continue;
    const counted = inBox(i);
    if (counted) surfaceArea += 1;
    if (!matteWide[i] && !protectedWide[i]) { search[i] = 1; if (counted) searchArea += 1; }
  }
  if (!searchArea) return refused('empty-surface', signature);
  const afterLab = labPlanes(cropRaster(input.after, grid));
  const afterBg = background(afterLab, search, grid, tile);
  if (!afterBg) return refused('empty-surface', signature);
  const proj = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!search[i]) continue;
    proj[i] = (afterLab.l[i]! - afterBg.l[i]!) * ux + (afterLab.a[i]! - afterBg.a[i]!) * uy + (afterLab.b[i]! - afterBg.b[i]!) * uz;
  }
  // 3x3 mean over search pixels only (matched filter against pixel noise; one-sided at every exclusion edge).
  const smooth = new Float32Array(n);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!search[i]) continue;
    let sum = 0, k = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const j = py * width + px;
      if (search[j]) { sum += proj[j]!; k += 1; }
    }
    smooth[i] = sum / k;
  }
  // Local robust spread of the smoothed projection (tile MAD), so grain and weave raise their own threshold.
  const centreField = tileMedians([smooth], search, grid, tile);
  if (!centreField) return refused('empty-surface', signature);
  const centre = interpolate(centreField, 0, grid);
  const absDev = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (search[i]) absDev[i] = Math.abs(smooth[i]! - centre[i]!);
  const spreadField = tileMedians([absDev], search, grid, tile);
  if (!spreadField) return refused('empty-surface', signature);
  const spread = interpolate(spreadField, 0, grid);
  const z = new Float32Array(n);
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!search[i]) continue;
    z[i] = (smooth[i]! - centre[i]!) / Math.max(SPREAD_FLOOR, 1.4826 * spread[i]!);
    if (z[i]! >= Z_PIXEL && smooth[i]! >= MIN_STEP_DE * 0.5) candidate[i] = 1;
  }

  // 3) Components matching sign, colour and scale.
  const { labels, count } = components(candidate, width, height);
  const stats = Array.from({ length: count }, () => ({
    area: 0, peak: 0, peakZ: 0, core: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, dL: 0, da: 0, db: 0,
    x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity,
  }));
  for (let i = 0; i < n; i += 1) {
    const label = labels[i]!;
    if (!label) continue;
    const s = stats[label - 1]!;
    const x = i % width, y = (i - x) / width;
    s.area += 1;
    s.peak = Math.max(s.peak, proj[i]!);
    s.peakZ = Math.max(s.peakZ, z[i]!);
    s.x0 = Math.min(s.x0, x); s.y0 = Math.min(s.y0, y); s.x1 = Math.max(s.x1, x); s.y1 = Math.max(s.y1, y);
  }
  // Scale, colour and shape come from the unsmoothed half-peak core, the same core the instances were learnt from
  // (the 3x3 smoothing would otherwise grow a one-pixel fleck to a 3x3 blob).
  for (let i = 0; i < n; i += 1) {
    const label = labels[i]!;
    if (!label) continue;
    const s = stats[label - 1]!;
    if (proj[i]! < 0.5 * s.peak) continue;
    const x = i % width, y = (i - x) / width;
    s.core += 1; s.sx += x; s.sy += y; s.sxx += x * x; s.syy += y * y; s.sxy += x * y;
    s.dL += afterLab.l[i]! - afterBg.l[i]!; s.da += afterLab.a[i]! - afterBg.a[i]!; s.db += afterLab.b[i]! - afterBg.b[i]!;
  }
  const rLo = Math.max(1, SCALE_LO * signature.radiusMin);
  const rHi = SCALE_HI * signature.radiusMax;
  const distProduct = input.protectedMask ? distanceTo(protectedRaw, width, height) : null;
  const frameWidth = frame.width, frameHeight = frame.height;
  const matches: (UnmaskedSiblingCluster & { readonly score: number })[] = [];
  for (const s of stats) {
    if (!s.core) continue;
    // Only components wholly inside the search box (always, without one): a window's margin is context, not search.
    if (boxed && (s.x0 < bx0 || s.y0 < by0 || s.x1 >= bx1 || s.y1 >= by1)) continue;
    const radius = Math.sqrt(s.core / Math.PI);
    if (radius < rLo || radius > rHi || s.peakZ < Z_PEAK) continue;
    const mL = s.dL / s.core, ma = s.da / s.core, mb = s.db / s.core;
    const contrast = Math.hypot(mL, ma, mb);
    if (contrast < MIN_STEP_DE) continue;
    const colorSim = (mL * ux + ma * uy + mb * uz) / contrast;
    if (colorSim < COLOR_SIM_MIN) continue;
    // Cosine alone is lightness-dominated (a grey fleck scores ~0.9 against brown crumbs): the chroma must also be
    // the signature's chroma scaled by the match's strength along the signature.
    const k = (mL * ux + ma * uy + mb * uz) / sigNorm;
    const chromaError = Math.hypot(ma - k * sig.da, mb - k * sig.db);
    if (chromaError > Math.max(MIN_STEP_DE, CHROMA_TOLERANCE * k * Math.max(sigChroma, sigNorm * 0.4))) continue;
    const mx = s.sx / s.core, my = s.sy / s.core;
    const cxx = s.sxx / s.core - mx * mx + 1 / 12, cyy = s.syy / s.core - my * my + 1 / 12, cxy = s.sxy / s.core - mx * my;
    const root = Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy);
    const major = (cxx + cyy) / 2 + root, minor = Math.max(1e-6, (cxx + cyy) / 2 - root);
    if (Math.sqrt(major / minor) > MAX_ELONGATION) continue;
    const fx0 = s.x0 + ox, fy0 = s.y0 + oy, fx1 = s.x1 + ox, fy1 = s.y1 + oy;
    const frameDist = Math.min(fx0, fy0, frameWidth - 1 - fx1, frameHeight - 1 - fy1);
    const productDist = distProduct ? distProduct[Math.round(my) * width + Math.round(mx)]! - radius : Infinity;
    matches.push({
      box: [
        Math.floor((fx0 * 10000) / frameWidth), Math.floor((fy0 * 10000) / frameHeight),
        Math.ceil(((fx1 + 1) * 10000) / frameWidth), Math.ceil(((fy1 + 1) * 10000) / frameHeight),
      ],
      areaPx: s.area,
      contrastDe: Math.round(contrast * 10) / 10,
      colorSim: Math.round(colorSim * 100) / 100,
      nearEdge: frameDist <= FRAME_EDGE_PX || productDist <= PRODUCT_EDGE_PX,
      score: contrast * s.core,
    });
  }

  // 4) Self-calibrating clutter guard: matches per untouched pixel vs removed instances per surface pixel.
  const densityRatio = (matches.length / searchArea) / (instanceCount / Math.max(1, surfaceArea));
  if (densityRatio > CLUTTER_DENSITY_MULTIPLE) return refused('clutter', signature, densityRatio);
  matches.sort((p, q) => q.score - p.score);
  const clusters = matches.slice(0, maxFindings).map(({ score: _score, ...cluster }) => cluster);
  return {
    status: 'measured',
    reason: null,
    signature,
    missedSiblingCount: matches.length,
    clusters,
    coverageGapFraction: matches.length / (matches.length + instanceCount),
    densityRatio,
  };
}
