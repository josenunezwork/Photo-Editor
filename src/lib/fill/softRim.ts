/**
 * Finds when a tight selection left the soft rim of a stain just outside it on calm ground.
 *
 * `prepareSelectionFill` treats every pixel outside the selection as known ground, and `carryLight` then carries that
 * outline color across the whole patch. On a plain sky or wall a softly fading rim turns the fill gray. Walking
 * outward in rings from each hole component's exterior boundary against the clean ground plane farther out tells when
 * the rim is soiled and how far the hole must grow to clear it, while leaving busy ground, edges, hard object outlines,
 * interior unselected islands and photo borders untouched.
 */
import { planeThrough } from './carriedLight';
import { FILL_HOLE, FILL_KNOWN } from './textureFill';

const DIRECTIONS = 24;
const RING = 2;
export const SOFT_RIM_MAX_REACH = 24;
const MAX_SHARE = 0.15;
const OUTER_NEAR = 1.5;
const OUTER_FAR = 3;
const START_OFF = 4;
const MAX_STEP = 12;
const OUTLINE_STEP = 18;
const CALM_FIT = 3;
const CLEAN_DIR_LIMIT = 8;
const MIN_CLEAN_DIRS = Math.ceil(DIRECTIONS * 0.6);
const MIN_SOILED_DIRS = Math.ceil(DIRECTIONS / 3);
const PERSISTENT_EDGE = 9;
const BLOCK_EDGE = 16;
const FADE = 4;
const SOLID_ALPHA = 250;
const TILE_SHIFT = 6;
const TILE_MASK = (1 << TILE_SHIFT) - 1;
const TILE_SIZE = 1 << (TILE_SHIFT * 2);

const T1 = Math.tan(Math.PI / 12), T2 = Math.tan(Math.PI / 6), T4 = Math.tan(Math.PI / 3), T5 = Math.tan((5 * Math.PI) / 12);
const SQRT_LUT = new Float32Array(SOFT_RIM_MAX_REACH * SOFT_RIM_MAX_REACH + 1);
for (let d2 = 1; d2 < SQRT_LUT.length; d2 += 1) SQRT_LUT[d2] = Math.sqrt(d2);

export interface SoftRimBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface SoftRimResult {
  readonly grow: number;
  readonly box: SoftRimBox;
  readonly pixels: Int32Array;
  readonly strength: Float32Array;
}

const NONE: SoftRimResult = { grow: 0, box: { x: 0, y: 0, w: 0, h: 0 }, pixels: new Int32Array(0), strength: new Float32Array(0) };
const maxDiff = (a: number, b: number, c: number): number => Math.max(Math.abs(a), Math.abs(b), Math.abs(c));

/** Maps `(dx, dy)` to its 15-degree sector `0..23` matching `atan2(dy, dx) + PI`, without calling `atan2`. */
function sectorOf(dx: number, dy: number): number {
  const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
  const k = ay < ax ? (ay < ax * T1 ? 0 : ay < ax * T2 ? 1 : 2) : (ay < ax * T4 ? 3 : ay < ax * T5 ? 4 : 5);
  return dy < 0 ? (dx < 0 ? k : 11 - k) : (dx >= 0 ? 12 + k : 23 - k);
}

/** True when partial coverage runs deeper than a single AA outline (ignoring isolated pixels inside a sharp lasso corner). */
export function isFeatheredCoverage(coverage: Float32Array, w: number, h: number): boolean {
  let partial = 0, inner = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const c = coverage[y * w + x]!;
    if (c <= 0.05 || c >= 0.95) continue;
    partial += 1;
    if (y > 0 && y < h - 1 && x > 0 && x < w - 1
      && coverage[(y - 1) * w + x - 1]! > 0 && coverage[(y - 1) * w + x]! > 0 && coverage[(y - 1) * w + x + 1]! > 0
      && coverage[y * w + x - 1]! > 0 && coverage[y * w + x + 1]! > 0
      && coverage[(y + 1) * w + x - 1]! > 0 && coverage[(y + 1) * w + x]! > 0 && coverage[(y + 1) * w + x + 1]! > 0) inner += 1;
  }
  return inner >= 16 && inner * 4 >= partial;
}

interface HoleComponent {
  x0: number; y0: number; x1: number; y1: number; cxSum: number; cySum: number; area: number;
  boundary: number[];
  /** Adjacent exterior non-hole seed triples `[ex, ey, (sdy + 1) * 3 + (sdx + 1)]`. */
  seeds: number[];
}

/** Splits `FILL_HOLE` into 8-connected components and marks the 4-connected exterior via scanline runs. */
function findExteriorComponents(state: Uint8Array, w: number, h: number, ring: number, minShorter: number): HoleComponent[] {
  let hx0 = w, hy0 = h, hx1 = -1, hy1 = -1;
  for (let y = 0; y < h; y += 1) {
    const row = state.subarray(y * w, (y + 1) * w), first = row.indexOf(FILL_HOLE);
    if (first < 0) continue;
    const last = row.lastIndexOf(FILL_HOLE);
    if (first < hx0) hx0 = first;
    if (last + 1 > hx1) hx1 = last + 1;
    if (y < hy0) hy0 = y;
    hy1 = y + 1;
  }
  if (hx1 < 0 || Math.min(hx1 - hx0, hy1 - hy0) < minShorter) return [];

  const px0 = Math.max(0, hx0 - 1), py0 = Math.max(0, hy0 - 1), px1 = Math.min(w, hx1 + 1), py1 = Math.min(h, hy1 + 1);
  const rows = py1 - py0, rowOff = new Int32Array(rows + 1);
  let cap = Math.max(1024, rows * 6), nRuns = 0;
  let rStart = new Int32Array(cap), rEnd = new Int32Array(cap), rPar = new Int32Array(cap), rHole = new Uint8Array(cap);
  const find = (x: number): number => { let r = x; while (rPar[r]! !== r) { rPar[r] = rPar[rPar[r]!]!; r = rPar[r]!; } return r; };
  const union = (a: number, b: number): void => { const ra = find(a), rb = find(b); if (ra !== rb) rPar[ra < rb ? rb : ra] = ra < rb ? ra : rb; };

  for (let ry = 0; ry < rows; ry += 1) {
    rowOff[ry] = nRuns;
    const base = (py0 + ry) * w;
    for (let x = px0; x < px1;) {
      const isHole = state[base + x] === FILL_HOLE ? 1 : 0, sx = x;
      if (isHole) while (x < px1 && state[base + x] === FILL_HOLE) x += 1;
      else { const nxt = state.indexOf(FILL_HOLE, base + x); x = nxt < 0 || nxt >= base + px1 ? px1 : nxt - base; }
      if (nRuns === cap) {
        cap *= 2;
        const grow = (src: Int32Array) => { const d = new Int32Array(cap); d.set(src); return d; };
        const h2 = new Uint8Array(cap); h2.set(rHole);
        rStart = grow(rStart); rEnd = grow(rEnd); rPar = grow(rPar); rHole = h2;
      }
      rStart[nRuns] = sx; rEnd[nRuns] = x; rHole[nRuns] = isHole; rPar[nRuns] = nRuns; nRuns += 1;
    }
    if (ry === 0) continue;
    let a = rowOff[ry - 1]!, b = rowOff[ry]!;
    const aEnd = rowOff[ry]!, bEnd = nRuns;
    while (a < aEnd && b < bEnd) {
      if (rHole[a] === rHole[b] && rStart[a]! < rEnd[b]! && rStart[b]! < rEnd[a]!) union(a, b);
      if (rEnd[a]! < rEnd[b]!) a += 1;
      else if (rEnd[b]! < rEnd[a]!) b += 1;
      else {
        if (b + 1 < bEnd && rHole[a] && rHole[b + 1]) union(a, b + 1);
        if (a + 1 < aEnd && rHole[a + 1] && rHole[b]) union(a + 1, b);
        a += 1; b += 1;
      }
    }
  }
  rowOff[rows] = nRuns;

  let extRoot = -1;
  for (let ry = 0; ry < rows; ry += 1) for (let r = rowOff[ry]!; r < rowOff[ry + 1]!; r += 1) {
    if (!rHole[r] && (ry === 0 || ry === rows - 1 || rStart[r] === px0 || rEnd[r] === px1)) {
      if (extRoot < 0) extRoot = find(r); else union(extRoot, r);
    }
  }
  if (extRoot < 0) return [];
  extRoot = find(extRoot);

  const isExt = new Uint8Array(nRuns), compsByRoot = new Map<number, HoleComponent>();
  for (let ry = 0; ry < rows; ry += 1) for (let r = rowOff[ry]!; r < rowOff[ry + 1]!; r += 1) {
    const root = find(r);
    if (!rHole[r]) { if (root === extRoot) isExt[r] = 1; continue; }
    let c = compsByRoot.get(root);
    if (!c) { c = { x0: w, y0: h, x1: 0, y1: 0, cxSum: 0, cySum: 0, area: 0, boundary: [], seeds: [] }; compsByRoot.set(root, c); }
    const y = py0 + ry, sx = rStart[r]!, ex = rEnd[r]!, len = ex - sx;
    if (sx < c.x0) c.x0 = sx; if (ex > c.x1) c.x1 = ex; if (y < c.y0) c.y0 = y; if (y + 1 > c.y1) c.y1 = y + 1;
    c.cxSum += len * (sx + ex - 1) * 0.5; c.cySum += len * y; c.area += len;
  }

  const eligible: HoleComponent[] = [], rootToIdx = new Map<number, number>();
  for (const [root, c] of compsByRoot) {
    if (Math.min(c.x1 - c.x0, c.y1 - c.y0) < minShorter || c.x0 < ring || c.y0 < ring || c.x1 > w - ring || c.y1 > h - ring) continue;
    rootToIdx.set(root, eligible.length);
    eligible.push(c);
  }
  if (eligible.length === 0) return [];

  const rowMarks = new Int32Array(px1 - px0).fill(-1);
  for (let ry = 0; ry < rows; ry += 1) {
    const y = py0 + ry, r0 = rowOff[ry]!, r1 = rowOff[ry + 1]!;
    const a1 = ry > 0 ? rowOff[ry]! : 0, b1 = ry + 1 < rows ? rowOff[ry + 2]! : 0;
    let ia = ry > 0 ? rowOff[ry - 1]! : 0, ib = ry + 1 < rows ? rowOff[ry + 1]! : 0;
    for (let r = r0; r < r1; r += 1) {
      const ci = rHole[r] ? rootToIdx.get(find(r)) : undefined;
      if (ci === undefined) continue;
      const comp = eligible[ci]!, sx = rStart[r]!, ex = rEnd[r]!;
      const addB = (x: number): void => { if (rowMarks[x - px0] !== ry) { rowMarks[x - px0] = ry; comp.boundary.push(y * w + x); } };
      if (r > r0 && isExt[r - 1]) { addB(sx); comp.seeds.push(sx - 1, y, 3); }
      if (r + 1 < r1 && isExt[r + 1]) { addB(ex - 1); comp.seeds.push(ex, y, 5); }
      const adj = (start: number, end: number, ey: number, dc: number): number => {
        let k = start;
        while (k < end && rEnd[k]! <= sx) k += 1;
        for (let j = k; j < end && rStart[j]! < ex; j += 1) if (isExt[j]) {
          for (let x = Math.max(sx, rStart[j]!); x < Math.min(ex, rEnd[j]!); x += 1) { addB(x); comp.seeds.push(x, ey, dc); }
        }
        return k;
      };
      ia = adj(ia, a1, y - 1, 1);
      ib = adj(ib, b1, y + 1, 7);
    }
  }
  return eligible;
}

interface BandGrid {
  readonly bx0: number; readonly by0: number; readonly gw: number; readonly gh: number;
  readonly tw: number; readonly step: number; readonly tiles: (Uint16Array | undefined)[]; readonly activeTiles: number[];
}

/** Bounded exterior-only vector-propagation BFS in sparse 64x64 tiles (never enters enclosed islands or hole interiors). */
function exteriorBandBfs(
  state: Uint8Array, w: number, h: number, bx0: number, by0: number, bx1: number, by1: number,
  seeds: readonly number[], radius: number, step: 1 | 2,
): BandGrid {
  const gw = step === 1 ? bx1 - bx0 : (bx1 - bx0 + 1) >> 1, gh = step === 1 ? by1 - by0 : (by1 - by0 + 1) >> 1;
  const tw = (gw + TILE_MASK) >> TILE_SHIFT, th = (gh + TILE_MASK) >> TILE_SHIFT;
  const tiles: (Uint16Array | undefined)[] = new Array(tw * th), activeTiles: number[] = [];
  const r2 = radius * radius;
  let cur = new Int32Array(Math.max(256, seeds.length)), curLen = 0, next = new Int32Array(cur.length), nextLen = 0;

  const relax = (gx: number, gy: number, dx: number, dy: number, toCur: boolean): void => {
    const d2 = dx * dx + dy * dy;
    if (d2 > r2) return;
    const ti = (gy >> TILE_SHIFT) * tw + (gx >> TILE_SHIFT), slot = ((gy & TILE_MASK) << TILE_SHIFT) | (gx & TILE_MASK);
    let tile = tiles[ti];
    if (!tile) { tile = new Uint16Array(TILE_SIZE); tiles[ti] = tile; activeTiles.push(ti); }
    const prev = tile[slot]!;
    if (prev !== 0 && d2 >= ((prev & 255) - 128) ** 2 + ((prev >> 8) - 128) ** 2) return;
    tile[slot] = ((dy + 128) << 8) | (dx + 128);
    const pk = (gy << 16) | gx;
    if (toCur) { if (curLen === cur.length) { const nb = new Int32Array(cur.length * 2); nb.set(cur); cur = nb; } cur[curLen++] = pk; }
    else { if (nextLen === next.length) { const nb = new Int32Array(next.length * 2); nb.set(next); next = nb; } next[nextLen++] = pk; }
  };

  for (let i = 0; i < seeds.length; i += 3) {
    const ex = seeds[i]!, ey = seeds[i + 1]!, dc = seeds[i + 2]!, sdx = (dc % 3) - 1, sdy = ((dc / 3) | 0) - 1;
    if (step === 1) { if (ex >= bx0 && ey >= by0 && ex < bx1 && ey < by1) relax(ex - bx0, ey - by0, sdx, sdy, true); continue; }
    let rx = ((ex - bx0) & 1) !== 0 ? (sdx !== 0 ? ex + sdx : ex - 1) : ex;
    let ry = ((ey - by0) & 1) !== 0 ? (sdy !== 0 ? ey + sdy : ey - 1) : ey;
    if (rx < bx0 || ry < by0 || rx >= bx1 || ry >= by1 || state[ry * w + rx] === FILL_HOLE) {
      if (sdx === 0 && ((ex - bx0) & 1) !== 0) rx = ex + 1;
      if (sdy === 0 && ((ey - by0) & 1) !== 0) ry = ey + 1;
      if (rx < bx0 || ry < by0 || rx >= bx1 || ry >= by1 || state[ry * w + rx] === FILL_HOLE) continue;
    }
    relax((rx - bx0) >> 1, (ry - by0) >> 1, rx - (ex - sdx), ry - (ey - sdy), true);
  }

  while (curLen > 0) {
    nextLen = 0;
    for (let i = 0; i < curLen; i += 1) {
      const pk = cur[i]!, gx = pk & 0xffff, gy = pk >>> 16;
      const code = tiles[(gy >> TILE_SHIFT) * tw + (gx >> TILE_SHIFT)]![((gy & TILE_MASK) << TILE_SHIFT) | (gx & TILE_MASK)]!;
      const dx = (code & 255) - 128, dy = (code >> 8) - 128, rx = bx0 + gx * step, ry = by0 + gy * step, row = ry * w;
      if (gx + 1 < gw && rx + step < w && state[row + rx + step] !== FILL_HOLE && (step === 1 || state[row + rx + 1] !== FILL_HOLE)) relax(gx + 1, gy, dx + step, dy, false);
      if (gx > 0 && state[row + rx - step] !== FILL_HOLE && (step === 1 || state[row + rx - 1] !== FILL_HOLE)) relax(gx - 1, gy, dx - step, dy, false);
      if (gy + 1 < gh && ry + step < h && state[(ry + step) * w + rx] !== FILL_HOLE && (step === 1 || state[(ry + 1) * w + rx] !== FILL_HOLE)) relax(gx, gy + 1, dx, dy + step, false);
      if (gy > 0 && state[(ry - step) * w + rx] !== FILL_HOLE && (step === 1 || state[(ry - 1) * w + rx] !== FILL_HOLE)) relax(gx, gy - 1, dx, dy - step, false);
    }
    const tmp = cur; cur = next; next = tmp; curLen = nextLen;
  }
  return { bx0, by0, gw, gh, tw, step, tiles, activeTiles };
}

function visitGrid(grid: BandGrid, stride: number, visit: (x: number, y: number, d2: number) => boolean | void): boolean {
  const { bx0, by0, gw, gh, tw, step, tiles, activeTiles } = grid;
  for (let ai = 0; ai < activeTiles.length; ai += 1) {
    const ti = activeTiles[ai]!, tile = tiles[ti]!, ty = (ti / tw) | 0, tx = ti - ty * tw;
    const gx0 = tx << TILE_SHIFT, gy0 = ty << TILE_SHIFT, gx1 = Math.min(gw, gx0 + (1 << TILE_SHIFT)), gy1 = Math.min(gh, gy0 + (1 << TILE_SHIFT));
    for (let gy = gy0; gy < gy1; gy += stride) {
      const ly = (gy & TILE_MASK) << TILE_SHIFT, y = by0 + gy * step;
      for (let gx = gx0; gx < gx1; gx += stride) {
        const code = tile[ly | (gx & TILE_MASK)]!;
        if (code === 0) continue;
        const dx = (code & 255) - 128, dy = (code >> 8) - 128;
        if (visit(bx0 + gx * step, y, dx * dx + dy * dy) === false) return false;
      }
    }
  }
  return true;
}

/** 6-slot RGBXYN accumulator (`[r, g, b, x, y, n]`). */
const addSample = (acc: Float64Array, slot: number, pixels: Uint8ClampedArray | Uint8Array, p: number, x: number, y: number): void => {
  const s = slot * 6, o = p * 4;
  acc[s] = acc[s]! + pixels[o]!; acc[s + 1] = acc[s + 1]! + pixels[o + 1]!; acc[s + 2] = acc[s + 2]! + pixels[o + 2]!;
  acc[s + 3] = acc[s + 3]! + x; acc[s + 4] = acc[s + 4]! + y; acc[s + 5] = acc[s + 5]! + 1;
};

interface ComponentBand { readonly grow: number; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly pixels: number[]; readonly strength: number[] }
interface ScaleParams { readonly ring: number; readonly maxReach: number; readonly fade: number; readonly maxStep: number; readonly outlineStep: number }

function scaleParams(scale: number): ScaleParams {
  if (scale >= 0.9) return { ring: RING, maxReach: SOFT_RIM_MAX_REACH, fade: FADE, maxStep: MAX_STEP, outlineStep: OUTLINE_STEP };
  const s = Math.max(0.1, Math.min(1, scale)), ring = s <= 0.65 ? 1 : RING, ratio = Math.min(3, ring / (RING * s));
  return { ring, maxReach: Math.max(2, Math.round(SOFT_RIM_MAX_REACH * s)), fade: Math.max(1, Math.round(FADE * s)), maxStep: MAX_STEP * ratio, outlineStep: OUTLINE_STEP * ratio };
}

function softRimForComponent(
  pixels: Uint8ClampedArray | Uint8Array, state: Uint8Array, w: number, h: number, comp: HoleComponent, sp: ScaleParams,
): ComponentBand | null {
  const { x0: hx0, y0: hy0, x1: hx1, y1: hy1, boundary, seeds } = comp;
  if (boundary.length === 0 || seeds.length === 0) return null;
  const shorter = Math.min(hx1 - hx0, hy1 - hy0), cap = Math.min(sp.maxReach, Math.floor(shorter * MAX_SHARE));
  const numRings = Math.floor(cap / sp.ring);
  if (numRings < 2) return null;
  const ringEnd = numRings * sp.ring, outerNear = OUTER_NEAR * ringEnd, outerFar = Math.max(Math.ceil(outerNear) + 4, Math.ceil(OUTER_FAR * ringEnd));
  const cx = comp.cxSum / comp.area, cy = comp.cySum / comp.area;
  const bx0 = Math.max(0, hx0 - outerFar), by0 = Math.max(0, hy0 - outerFar), bx1 = Math.min(w, hx1 + outerFar), by1 = Math.min(h, hy1 + outerFar);
  const step: 1 | 2 = sp.ring === RING && shorter >= 120 ? 2 : 1;
  const grid = exteriorBandBfs(state, w, h, bx0, by0, bx1, by1, seeds, outerFar, step);

  const slots = DIRECTIONS * numRings;
  const ringAcc = new Float64Array(slots * 6), outAcc = new Float64Array(DIRECTIONS * 6);
  const in0 = new Float64Array(DIRECTIONS * 6), in1 = new Float64Array(DIRECTIONS * 6);
  for (let i = 0; i < boundary.length; i += 1) {
    const p = boundary[i]!, y = (p / w) | 0, x = p - y * w;
    addSample(in0, sectorOf(x - cx, y - cy), pixels, p, x, y);
    for (const q of [p - 1, p + 1, p - w, p + w]) {
      if (q > w && q < w * (h - 1) && state[q] === FILL_HOLE && (state[q - 1]! & state[q + 1]! & state[q - w]! & state[q + w]!) === FILL_HOLE) {
        const qy = (q / w) | 0;
        addSample(in1, sectorOf(q - qy * w - cx, qy - cy), pixels, q, q - qy * w, qy);
      }
    }
  }

  const ringEnd2 = ringEnd * ringEnd, outerNear2 = outerNear * outerNear, strideOuter = step === 1 && ringEnd >= 12;
  visitGrid(grid, 1, (x, y, d2) => {
    const p = y * w + x;
    if (state[p] !== FILL_KNOWN || pixels[p * 4 + 3]! < SOLID_ALPHA) return;
    if (d2 <= ringEnd2) addSample(ringAcc, sectorOf(x - cx, y - cy) * numRings + Math.min(numRings - 1, Math.floor((SQRT_LUT[d2]! - 1e-6) / sp.ring)), pixels, p, x, y);
    else if (d2 >= outerNear2 && (!strideOuter || ((x | y) & 1) === 0)) addSample(outAcc, sectorOf(x - cx, y - cy), pixels, p, x, y);
  });

  const ptsR: [number, number, number][] = [], ptsG: [number, number, number][] = [], ptsB: [number, number, number][] = [];
  for (let d = 0; d < DIRECTIONS; d += 1) {
    const s = d * 6, n = outAcc[s + 5]!;
    if (n < 4) continue;
    const x = outAcc[s + 3]! / n, y = outAcc[s + 4]! / n;
    ptsR.push([x, y, outAcc[s]! / n]); ptsG.push([x, y, outAcc[s + 1]! / n]); ptsB.push([x, y, outAcc[s + 2]! / n]);
  }
  if (ptsR.length < MIN_CLEAN_DIRS) return null;
  const planeR = planeThrough(ptsR), planeG = planeThrough(ptsG), planeB = planeThrough(ptsB);

  const blkErrSum = new Float64Array(DIRECTIONS), blkCount = new Uint32Array(DIRECTIONS);
  const edgeZones = new Uint8Array(DIRECTIONS), blocked = new Uint8Array(DIRECTIONS);
  const nearEdge2 = (sp.ring * 2) ** 2, farEdge2 = Math.max(0, ringEnd - sp.ring * 2) ** 2;
  visitGrid(grid, sp.ring === 1 ? 2 : (step === 1 ? 4 : 2), (x, y, dist2) => {
    if (x + 3 >= bx1 || y + 3 >= by1) return;
    let sr = 0, sg = 0, sb = 0, lo = 255, hi = 0;
    for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) {
      const p = (y + j) * w + x + i;
      if (state[p] !== FILL_KNOWN || pixels[p * 4 + 3]! < SOLID_ALPHA) return;
      const o = p * 4, r = pixels[o]!, g = pixels[o + 1]!, b = pixels[o + 2]!;
      sr += r; sg += g; sb += b;
      const l = (r + 2 * g + b) >> 2;
      if (l < lo) lo = l; if (l > hi) hi = l;
    }
    const mx = x + 1.5, my = y + 1.5, dir = sectorOf(mx - cx, my - cy);
    const err = maxDiff(sr * 0.0625 - planeR(mx, my), sg * 0.0625 - planeG(mx, my), sb * 0.0625 - planeB(mx, my));
    if (dist2 >= outerNear2) {
      blkErrSum[dir] = blkErrSum[dir]! + err; blkCount[dir] = blkCount[dir]! + 1;
      if (err > BLOCK_EDGE) edgeZones[dir] = edgeZones[dir]! | 4;
    } else if (dist2 <= ringEnd2 && err > BLOCK_EDGE && hi - lo > BLOCK_EDGE * 1.5) {
      blocked[dir] = 1;
      if (dist2 <= nearEdge2) edgeZones[dir] = edgeZones[dir]! | 1;
      if (dist2 >= farEdge2) edgeZones[dir] = edgeZones[dir]! | 2;
    }
  });
  for (let d = 0; d < DIRECTIONS; d += 1) if (edgeZones[d] === 7) return null;

  const isClean = new Uint8Array(DIRECTIONS);
  const outResR = new Float64Array(DIRECTIONS), outResG = new Float64Array(DIRECTIONS), outResB = new Float64Array(DIRECTIONS), outErr = new Float64Array(DIRECTIONS);
  let cleanDirs = 0, cleanFitSum = 0, blkFitSum = 0, blkFitN = 0;
  for (let d = 0; d < DIRECTIONS; d += 1) {
    const s = d * 6, n = outAcc[s + 5]!;
    if (n < 4) continue;
    const mx = outAcc[s + 3]! / n, my = outAcc[s + 4]! / n;
    outResR[d] = outAcc[s]! / n - planeR(mx, my); outResG[d] = outAcc[s + 1]! / n - planeG(mx, my); outResB[d] = outAcc[s + 2]! / n - planeB(mx, my);
    outErr[d] = maxDiff(outResR[d]!, outResG[d]!, outResB[d]!);
    const dirBlkErr = blkCount[d]! > 0 ? blkErrSum[d]! / blkCount[d]! : outErr[d]!;
    if (outErr[d]! > CLEAN_DIR_LIMIT || dirBlkErr > Math.max(CALM_FIT * 1.5, outErr[d]! + 1.5)) { blocked[d] = 1; continue; }
    isClean[d] = 1; cleanDirs += 1; cleanFitSum += outErr[d]!;
    if (blkCount[d]! > 0) { blkFitSum += blkErrSum[d]!; blkFitN += blkCount[d]!; }
  }
  if (cleanDirs < MIN_CLEAN_DIRS) return null;
  const meanBlockFit = blkFitN > 0 ? blkFitSum / blkFitN : cleanFitSum / cleanDirs;
  if (cleanFitSum / cleanDirs > CALM_FIT || meanBlockFit > CALM_FIT) return null;

  const resR = new Float64Array(slots), resG = new Float64Array(slots), resB = new Float64Array(slots), ringErr = new Float64Array(slots);
  for (let i = 0; i < slots; i += 1) {
    const s = i * 6, n = ringAcc[s + 5]!;
    if (n === 0) continue;
    const mx = ringAcc[s + 3]! / n, my = ringAcc[s + 4]! / n;
    resR[i] = ringAcc[s]! / n - planeR(mx, my); resG[i] = ringAcc[s + 1]! / n - planeG(mx, my); resB[i] = ringAcc[s + 2]! / n - planeB(mx, my);
    ringErr[i] = maxDiff(resR[i]!, resG[i]!, resB[i]!);
  }
  const hasRing = (idx: number): boolean => ringAcc[idx * 6 + 5]! > 0;
  for (let d = 0; d < DIRECTIONS; d += 1) {
    const next = (d + 1) % DIRECTIONS, s0 = d * numRings, n0 = next * numRings;
    if (!isClean[d]) {
      let allHigh = true;
      for (let k = 0; k < numRings; k += 1) if (!hasRing(s0 + k) || ringErr[s0 + k]! <= PERSISTENT_EDGE) { allHigh = false; break; }
      if (allHigh) return null;
    }
    if (!isClean[d] || !isClean[next]) {
      const d0r = resR[s0]! - resR[n0]!, d0g = resG[s0]! - resG[n0]!, d0b = resB[s0]! - resB[n0]!;
      let allJump = true;
      for (let k = 0; k < numRings; k += 1) {
        const sk = s0 + k, nk = n0 + k;
        if (!hasRing(sk) || !hasRing(nk)) { allJump = false; break; }
        const dr = resR[sk]! - resR[nk]!, dg = resG[sk]! - resG[nk]!, db = resB[sk]! - resB[nk]!;
        if (maxDiff(dr, dg, db) <= MAX_STEP || dr * d0r + dg * d0g + db * d0b <= 0) { allJump = false; break; }
      }
      if (allJump) return null;
    }
  }

  const cleanStop = Math.max(1.5, Math.min(2.5, meanBlockFit * 1.4)), noiseTol = Math.max(1.0, Math.min(2.2, meanBlockFit * 1.2));
  const totalReach = new Float64Array(DIRECTIONS);
  let soiledDirs = 0;
  for (let d = 0; d < DIRECTIONS; d += 1) {
    const base = d * numRings;
    if (!hasRing(base) || !hasRing(base + 1)) continue;
    const e0 = ringErr[base]!;
    if (e0 < cleanStop) {
      for (let k = 1; k < numRings; k += 1) if (hasRing(base + k) && ringErr[base + k]! > CLEAN_DIR_LIMIT) blocked[d] = 1;
      continue;
    }
    const stepOut = maxDiff(resR[base]! - resR[base + 1]!, resG[base]! - resG[base + 1]!, resB[base]! - resB[base + 1]!);
    const checkInner = (acc: Float64Array, slopeScale: number, tol: number): boolean => {
      const s = d * 6, n = acc[s + 5]!;
      if (n === 0) return true;
      const ix = acc[s + 3]! / n, iy = acc[s + 4]! / n;
      const ir = acc[s]! / n - planeR(ix, iy), ig = acc[s + 1]! / n - planeG(ix, iy), ib = acc[s + 2]! / n - planeB(ix, iy);
      const stepIn = maxDiff(ir - resR[base]!, ig - resG[base]!, ib - resB[base]!);
      return stepIn <= sp.outlineStep && stepIn <= slopeScale * stepOut + tol
        && ir * resR[base]! + ig * resG[base]! + ib * resB[base]! > 0 && maxDiff(ir, ig, ib) >= e0 - noiseTol * 1.5;
    };
    if (!checkInner(in0, 1.8, Math.max(3.5, noiseTol * 2)) || !checkInner(in1, 2.3, Math.max(4.5, noiseTol * 2.5))) { blocked[d] = 1; continue; }

    let minErr = e0, soiledRings = 0, ok = true;
    for (let k = 0; k < numRings - 1; k += 1) {
      const s = base + k, nxt = s + 1;
      if (!hasRing(s) || !hasRing(nxt) || maxDiff(resR[nxt]! - resR[s]!, resG[nxt]! - resG[s]!, resB[nxt]! - resB[s]!) > sp.maxStep) { ok = false; break; }
      const en = ringErr[nxt]!;
      if (en < minErr) minErr = en;
      if (soiledRings === 0) {
        if (en > ringErr[s]! + noiseTol) { ok = false; break; }
        // Stop once the ring meets the global plane OR the sector's own curved outer sky (vignetting/haze).
        const localClean = isClean[d] && en <= outErr[d]! + noiseTol
          && maxDiff(resR[nxt]! - outResR[d]!, resG[nxt]! - outResG[d]!, resB[nxt]! - outResB[d]!) <= cleanStop;
        if (en <= cleanStop || localClean || (en <= CALM_FIT && ringErr[s]! - en < 0.5)) soiledRings = k + 1;
      } else if (!isClean[d] && en > CLEAN_DIR_LIMIT) { ok = false; break; }
    }
    if (!ok) { blocked[d] = 1; continue; }
    if (isClean[d]) {
      if (soiledRings === 0) { if (minErr <= e0 * 0.65 && e0 - minErr >= 2) soiledRings = numRings; else { blocked[d] = 1; continue; } }
      if (e0 >= START_OFF) soiledDirs += 1;
      totalReach[d] = Math.min(cap, soiledRings * sp.ring + sp.fade);
    } else if (soiledRings > 0 && soiledRings * sp.ring + sp.fade <= ringEnd) {
      totalReach[d] = Math.min(cap, soiledRings * sp.ring + sp.fade);
      blocked[d] = 0;
    }
  }
  if (soiledDirs < MIN_SOILED_DIRS) return null;

  let maxTotal = 0;
  for (let d = 0; d < DIRECTIONS; d += 1) if (totalReach[d]! > maxTotal) maxTotal = totalReach[d]!;
  if (maxTotal <= 0) return null;
  const maxGrow = Math.ceil(maxTotal);
  if (hx0 - maxGrow < 0 || hy0 - maxGrow < 0 || hx1 + maxGrow > w || hy1 + maxGrow > h) return null;

  // Stay strictly 0 inside any blocked sector and ramp smoothly across the neighbor half-sector so no radial cliff appears.
  const reachAt = (dx: number, dy: number): number => {
    const pos = ((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * DIRECTIONS - 0.5;
    const fl = Math.floor(pos), t = pos - fl, i0 = ((fl % DIRECTIONS) + DIRECTIONS) % DIRECTIONS, i1 = (i0 + 1) % DIRECTIONS;
    if (blocked[i0] && blocked[i1]) return 0;
    if (blocked[i0]) return t <= 0.5 ? 0 : totalReach[i1]! * (t * 2 - 1);
    if (blocked[i1]) return t >= 0.5 ? 0 : totalReach[i0]! * (1 - t * 2);
    return totalReach[i0]! + (totalReach[i1]! - totalReach[i0]!) * t;
  };

  const fine = step === 1 ? grid : exteriorBandBfs(state, w, h, hx0 - maxGrow, hy0 - maxGrow, hx1 + maxGrow, hy1 + maxGrow, seeds, maxGrow, 1);
  const maxTotal2 = maxTotal * maxTotal, pixJumpTol = Math.max(18, noiseTol * 6);
  const outPixels: number[] = [], outStrength: number[] = [];
  let actualX0 = hx0, actualY0 = hy0, actualX1 = hx1, actualY1 = hy1, actualGrow = 0;
  const completed = visitGrid(fine, 1, (x, y, d2) => {
    if (d2 > maxTotal2) return;
    const total = reachAt(x - cx, y - cy);
    if (total <= 0 || d2 > total * total) return;
    const p = y * w + x;
    if (state[p] !== FILL_KNOWN || pixels[p * 4 + 3]! < SOLID_ALPHA) return false;
    const base = sectorOf(x - cx, y - cy) * numRings, o = p * 4;
    const pr = pixels[o]! - planeR(x, y), pg = pixels[o + 1]! - planeG(x, y), pb = pixels[o + 2]! - planeB(x, y);
    const pErr = maxDiff(pr, pg, pb);
    if (pErr > ringErr[base]! + pixJumpTol || (pErr > pixJumpTol && pr * resR[base]! + pg * resG[base]! + pb * resB[base]! < 0)) return;
    const dist = SQRT_LUT[d2]!, fade = Math.min(sp.fade, total), full = total + 0.5 - fade;
    const s = dist <= full ? 1 : Math.min(1, (total + 0.5 - dist) / fade);
    if (s <= 0) return;
    outPixels.push(p); outStrength.push(s);
    if (x < actualX0) actualX0 = x; if (x + 1 > actualX1) actualX1 = x + 1;
    if (y < actualY0) actualY0 = y; if (y + 1 > actualY1) actualY1 = y + 1;
    if (dist > actualGrow) actualGrow = dist;
  });
  if (!completed || actualGrow === 0) return null;
  for (let i = 0; i < boundary.length; i += 1) {
    const p = boundary[i]!, y = (p / w) | 0;
    if (reachAt(p - y * w - cx, y - cy) > 0) { outPixels.push(p); outStrength.push(1); }
  }
  return { grow: Math.ceil(actualGrow), x0: actualX0, y0: actualY0, x1: actualX1, y1: actualY1, pixels: outPixels, strength: outStrength };
}

/**
 * Measures whether the exterior outline of any `FILL_HOLE` component in `state` sits inside a soft stain on calm
 * ground, and returns how far the hole must grow plus the sparse indices and strengths of the added band.
 * `scale` (`<= 1`) adjusts ring spacing and caps when running on a downsampled preview copy.
 */
export function softRim(
  pixels: Uint8ClampedArray | Uint8Array, state: Uint8Array, region: Pick<SoftRimBox, 'w' | 'h'>, scale = 1,
): SoftRimResult {
  const sp = scaleParams(scale), minShorter = Math.ceil((sp.ring * 2) / MAX_SHARE);
  const { w, h } = region, comps = findExteriorComponents(state, w, h, sp.ring, minShorter);
  if (comps.length === 0) return NONE;
  const bands: ComponentBand[] = [];
  for (const c of comps) { const band = softRimForComponent(pixels, state, w, h, c, sp); if (band) bands.push(band); }
  if (bands.length === 0) return NONE;
  if (bands.length === 1) {
    const b = bands[0]!;
    return { grow: b.grow, box: { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, pixels: Int32Array.from(b.pixels), strength: Float32Array.from(b.strength) };
  }
  let grow = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
  const merged = new Map<number, number>();
  for (const b of bands) {
    if (b.grow > grow) grow = b.grow; if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0; if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1;
    for (let i = 0; i < b.pixels.length; i += 1) if (b.strength[i]! > (merged.get(b.pixels[i]!) ?? 0)) merged.set(b.pixels[i]!, b.strength[i]!);
  }
  const outP = new Int32Array(merged.size), outS = new Float32Array(merged.size);
  let k = 0;
  for (const [p, s] of merged) { outP[k] = p; outS[k] = s; k += 1; }
  return { grow, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, pixels: outP, strength: outS };
}
