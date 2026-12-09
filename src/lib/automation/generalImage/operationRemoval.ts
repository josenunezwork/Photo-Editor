import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { AreaEditRect } from './areaEdit';
import { sameFrameSize } from './framing';

export const GENERAL_IMAGE_REMOVAL_GRID = 10_000;
export const GENERAL_IMAGE_REMOVAL_CONTEXT = 48;
export const GENERAL_IMAGE_REMOVAL_MAX_CROP = 512;
export const GENERAL_IMAGE_REMOVAL_MAX_MARKS = 4;
export const GENERAL_IMAGE_REMOVAL_PROGRAM_ID = '# gimpshop:measured-mark-removal-v1';
export const GENERAL_IMAGE_REMOVAL_SOURCE_ID = 'source';
export const GENERAL_IMAGE_REMOVAL_SOURCE_NAME = 'Native mark detail';
const HALO_MAX_EXPAND = 10;
const HALO_CLEAN_TOLERANCE = 3;
const HALO_SURFACE_TOLERANCE = 18;
const STROKE_MAX_EXPAND = 16;
const STROKE_MIN_CONTEXT = 16;

export interface GeneralImageRemovalLocation {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface GeneralImageRemovalWindow {
  readonly crop: AreaEditRect;
  readonly mask: AreaEditRect;
}

export type GeneralImageRemovalReceipt =
  | Readonly<{ method: 'clean-sample-fill'; reason: 'uniform-surround' }>
  | Readonly<{ method: 'unmix'; reason: 'fitted-opacity'; opacity: number }>
  | Readonly<{ method: 'lama'; reason: 'occluded-texture' }>
  | Readonly<{ method: 'patch-synthesis'; reason: 'occluded-texture' }>;

export interface GeneralImageRemovalMask {
  readonly box: AreaEditRect;
  readonly pixels: Uint8Array;
  readonly tightened: boolean;
}

export interface GeneralImageRemovalPatch {
  readonly native: Size;
  readonly box: AreaEditRect;
  readonly before: Uint8Array;
  readonly rgba: Uint8Array;
  readonly receipt: GeneralImageRemovalReceipt;
}

export function generalImageRemovalWindow(location: GeneralImageRemovalLocation, native: Size): GeneralImageRemovalWindow | null {
  const { left, top, right, bottom } = location;
  if (![left, top, right, bottom].every(Number.isSafeInteger) || left < 0 || top < 0
    || right > GENERAL_IMAGE_REMOVAL_GRID || bottom > GENERAL_IMAGE_REMOVAL_GRID || left >= right || top >= bottom) return null;
  const x = Math.floor(left * native.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y = Math.floor(top * native.height / GENERAL_IMAGE_REMOVAL_GRID);
  const x1 = Math.ceil(right * native.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y1 = Math.ceil(bottom * native.height / GENERAL_IMAGE_REMOVAL_GRID);
  const width = x1 - x, height = y1 - y;
  const cropX = Math.max(0, x - GENERAL_IMAGE_REMOVAL_CONTEXT);
  const cropY = Math.max(0, y - GENERAL_IMAGE_REMOVAL_CONTEXT);
  const crop = { x: cropX, y: cropY, width: Math.min(native.width, x1 + GENERAL_IMAGE_REMOVAL_CONTEXT) - cropX,
    height: Math.min(native.height, y1 + GENERAL_IMAGE_REMOVAL_CONTEXT) - cropY };
  if (width < 3 || height < 3 || crop.width > GENERAL_IMAGE_REMOVAL_MAX_CROP || crop.height > GENERAL_IMAGE_REMOVAL_MAX_CROP) return null;
  return { crop, mask: { x: x - cropX, y: y - cropY, width, height } };
}

export function generalImageRemovalContains(box: AreaEditRect, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

export function generalImageRemovalBoxesDisjoint(a: GeneralImageRemovalLocation, b: GeneralImageRemovalLocation): boolean {
  return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)));
  return sorted[index]!;
}

const COLOR_GRID_BITS = 6;
const COLOR_GRID_SIZE = 1 << COLOR_GRID_BITS;
const COLOR_GRID_SHIFT = 8 - COLOR_GRID_BITS;
const COLOR_GRID_LEN = COLOR_GRID_SIZE * COLOR_GRID_SIZE * COLOR_GRID_SIZE;

function dilateColorGrid(occ: Uint8Array, radius: number): Uint8Array {
  const N = COLOR_GRID_SIZE;
  const tmp1 = new Uint8Array(COLOR_GRID_LEN);
  const tmp2 = new Uint8Array(COLOR_GRID_LEN);
  const out = new Uint8Array(COLOR_GRID_LEN);
  for (let r = 0; r < N; r++) {
    for (let g = 0; g < N; g++) {
      const base = (r * N + g) * N;
      let count = 0;
      for (let b = 0; b <= Math.min(N - 1, radius); b++) count += occ[base + b]!;
      for (let b = 0; b < N; b++) {
        if (count > 0) tmp1[base + b] = 1;
        const leave = b - radius;
        if (leave >= 0) count -= occ[base + leave]!;
        const enter = b + radius + 1;
        if (enter < N) count += occ[base + enter]!;
      }
    }
  }
  for (let r = 0; r < N; r++) {
    for (let b = 0; b < N; b++) {
      let count = 0;
      for (let g = 0; g <= Math.min(N - 1, radius); g++) count += tmp1[(r * N + g) * N + b]!;
      for (let g = 0; g < N; g++) {
        if (count > 0) tmp2[(r * N + g) * N + b] = 1;
        const leave = g - radius;
        if (leave >= 0) count -= tmp1[(r * N + leave) * N + b]!;
        const enter = g + radius + 1;
        if (enter < N) count += tmp1[(r * N + enter) * N + b]!;
      }
    }
  }
  for (let g = 0; g < N; g++) {
    for (let b = 0; b < N; b++) {
      let count = 0;
      for (let r = 0; r <= Math.min(N - 1, radius); r++) count += tmp2[(r * N + g) * N + b]!;
      for (let r = 0; r < N; r++) {
        if (count > 0) out[(r * N + g) * N + b] = 1;
        const leave = r - radius;
        if (leave >= 0) count -= tmp2[(leave * N + g) * N + b]!;
        const enter = r + radius + 1;
        if (enter < N) count += tmp2[(enter * N + g) * N + b]!;
      }
    }
  }
  return out;
}

function dilateBinary8(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx++) out[row + nx] = 1;
      }
    }
  }
  return out;
}

function erodeBinary8(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
      let all = 1;
      for (let ny = y0; ny <= y1 && all; ny++) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx++) {
          if (!src[row + nx]) { all = 0; break; }
        }
      }
      out[y * w + x] = all;
    }
  }
  return out;
}

function fillEnclosedHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const exterior = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  const push = (idx: number) => {
    if (!mask[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % w, cy = (cur - cx) / w;
    if (cx > 0) push(cur - 1);
    if (cx + 1 < w) push(cur + 1);
    if (cy > 0) push(cur - w);
    if (cy + 1 < h) push(cur + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (!exterior[i]) out[i] = 1;
  return out;
}

/**
 * Intersects a planner box with the connected opaque foreground mark component(s) inside it so
 * non-rectangular stickers, price tags, and loose boxes never overwrite uncovered hinges, seams,
 * keypads, or adjacent compartments. Returns null for translucent overlays, sparse multi-letter
 * text, or faint specks so those keep their full refined box context.
 */
function tightenOpaqueMarkComponent(source: RgbaImage, box: AreaEditRect): { readonly box: AreaEditRect; readonly pixels: Uint8Array } | null {
  const { width: w, height: h, data } = source;
  const bx0 = box.x, by0 = box.y, bw = box.width, bh = box.height;
  const bx1 = bx0 + bw, by1 = by0 + bh;
  if (bw < 6 || bh < 6) return null;

  const occ = new Uint8Array(COLOR_GRID_LEN);
  let ringCount = 0;
  for (let y = Math.max(0, by0 - 20); y < Math.min(h, by1 + 20); y++) {
    for (let x = Math.max(0, bx0 - 20); x < Math.min(w, bx1 + 20); x++) {
      const dx = x < bx0 ? bx0 - x : x >= bx1 ? x - bx1 + 1 : 0;
      const dy = y < by0 ? by0 - y : y >= by1 ? y - by1 + 1 : 0;
      const dist = Math.max(dx, dy);
      if (dist < 2 || dist > 20) continue;
      const p = (y * w + x) * 4;
      if (data[p + 3] !== 255) continue;
      const bin = (((data[p]! >> COLOR_GRID_SHIFT) * COLOR_GRID_SIZE + (data[p + 1]! >> COLOR_GRID_SHIFT)) * COLOR_GRID_SIZE)
        + (data[p + 2]! >> COLOR_GRID_SHIFT);
      occ[bin] = 1;
      ringCount++;
    }
  }
  if (ringCount < 32) return null;

  const near24 = dilateColorGrid(occ, 6);
  const cand = new Uint8Array(bw * bh);
  const candR: number[] = [], candG: number[] = [], candB: number[] = [];
  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const p = (sy * w + bx0 + lx) * 4;
      if (data[p + 3] !== 255) continue;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const bin = (((r >> COLOR_GRID_SHIFT) * COLOR_GRID_SIZE + (g >> COLOR_GRID_SHIFT)) * COLOR_GRID_SIZE) + (b >> COLOR_GRID_SHIFT);
      if (!near24[bin]) {
        cand[ly * bw + lx] = 1;
        candR.push(r); candG.push(g); candB.push(b);
      }
    }
  }
  const candCount = candR.length;
  if (candCount < 32) return null;

  candR.sort((a, b) => a - b);
  candG.sort((a, b) => a - b);
  candB.sort((a, b) => a - b);
  const domR = percentile(candR, 0.5), domG = percentile(candG, 0.5), domB = percentile(candB, 0.5);

  const coreSeed = new Uint8Array(bw * bh);
  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const li = ly * bw + lx;
      if (!cand[li]) continue;
      const p = (sy * w + bx0 + lx) * 4;
      const d = Math.max(Math.abs(data[p]! - domR), Math.abs(data[p + 1]! - domG), Math.abs(data[p + 2]! - domB));
      if (d <= 28) coreSeed[li] = 1;
    }
  }

  const labels = new Int32Array(bw * bh);
  const queue = new Int32Array(bw * bh);
  const compSizes: number[] = [0];
  let nextLabel = 0;
  for (let i = 0; i < bw * bh; i++) {
    if (!coreSeed[i] || labels[i]) continue;
    nextLabel++;
    let head = 0, tail = 0;
    labels[i] = nextLabel;
    queue[tail++] = i;
    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % bw, cy = (cur - cx) / bw;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= bh) continue;
        const row = ny * bw;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= bw) continue;
          const ni = row + nx;
          if (coreSeed[ni] && !labels[ni]) {
            labels[ni] = nextLabel;
            queue[tail++] = ni;
          }
        }
      }
    }
    compSizes.push(tail);
  }
  if (nextLabel === 0) return null;

  let maxSize = 0;
  for (let id = 1; id <= nextLabel; id++) {
    if (compSizes[id]! > maxSize) maxSize = compSizes[id]!;
  }
  if (maxSize < Math.max(24, Math.floor(bw * bh * 0.08))) return null;

  const minKeep = Math.max(16, Math.floor(maxSize * 0.08));
  const keep = new Uint8Array(bw * bh);
  let growHead = 0, growTail = 0;
  for (let i = 0; i < bw * bh; i++) {
    const id = labels[i]!;
    if (id > 0 && compSizes[id]! >= minKeep) {
      keep[i] = 1;
      queue[growTail++] = i;
    }
  }
  // Absorb 8-connected distinct pixels touching the dominant body (captures two-tone stickers and printed borders).
  while (growHead < growTail) {
    const cur = queue[growHead++]!;
    const cx = cur % bw, cy = (cur - cx) / bw;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= bh) continue;
      const row = ny * bw;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= bw) continue;
        const ni = row + nx;
        if (cand[ni] && !keep[ni]) {
          keep[ni] = 1;
          queue[growTail++] = ni;
        }
      }
    }
  }

  // Close internal 1-2 px text/border gaps and fill enclosed interior holes (text printed inside the sticker).
  const closed = erodeBinary8(erodeBinary8(dilateBinary8(dilateBinary8(keep, bw, bh), bw, bh), bw, bh), bw, bh);
  const filled = fillEnclosedHoles(closed, bw, bh);
  const near12 = dilateColorGrid(occ, 3);
  const edgeZone = dilateBinary8(dilateBinary8(filled, bw, bh), bw, bh);
  const grown = new Uint8Array(bw * bh);
  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const li = ly * bw + lx;
      if (filled[li]) { grown[li] = 1; continue; }
      if (!edgeZone[li]) continue;
      const p = (sy * w + bx0 + lx) * 4;
      if (data[p + 3] !== 255) continue;
      const bin = (((data[p]! >> COLOR_GRID_SHIFT) * COLOR_GRID_SIZE + (data[p + 1]! >> COLOR_GRID_SHIFT)) * COLOR_GRID_SIZE)
        + (data[p + 2]! >> COLOR_GRID_SHIFT);
      if (!near12[bin]) grown[li] = 1;
    }
  }
  const holeFilled = fillEnclosedHoles(grown, bw, bh);

  let coveredCand = 0;
  for (let i = 0; i < bw * bh; i++) {
    if (cand[i] && holeFilled[i]) coveredCand++;
  }
  if (coveredCand / candCount < 0.70) return null;

  const finalLocal = dilateBinary8(holeFilled, bw, bh);
  let minX = bw, minY = bh, maxX = -1, maxY = -1;
  let finalCount = 0;
  const cropMask = new Uint8Array(w * h);
  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      if (!finalLocal[ly * bw + lx]) continue;
      finalCount++;
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
      cropMask[sy * w + bx0 + lx] = 255;
    }
  }
  if (maxX < minX || maxY < minY || finalCount < 24) return null;
  const tightW = maxX - minX + 1, tightH = maxY - minY + 1;
  if (tightW < 3 || tightH < 3) return null;
  return { box: { x: bx0 + minX, y: by0 + minY, width: tightW, height: tightH }, pixels: cropMask };
}

/**
 * Deterministically refines a planner-supplied tight mark box inside its already-granted native crop
 * when contiguous JPEG ringing on a uniform surround or a clipped coloured overlay stroke crosses the box edge.
 * Both client and worker run this exact function on the same crop bytes so no untrusted mask crosses the wire.
 */
export function refineGeneralImageRemovalMask(source: RgbaImage, window: GeneralImageRemovalWindow): AreaEditRect {
  const { crop, mask } = window;
  if (!sameFrameSize(source, crop) || source.data.length !== crop.width * crop.height * 4) return mask;
  let x0 = mask.x, y0 = mask.y, x1 = mask.x + mask.width, y1 = mask.y + mask.height;
  const { width: w, height: h, data } = source;

  // 1. Check whether the outer surround ring (10..24 px outside mask) is strictly uniform opaque paint/backdrop.
  const farChannels: [number[], number[], number[]] = [[], [], []];
  let farOpaque = true;
  for (let y = Math.max(0, y0 - 24); y < Math.min(h, y1 + 24); y++) {
    for (let x = Math.max(0, x0 - 24); x < Math.min(w, x1 + 24); x++) {
      const dx = x < x0 ? x0 - x : x >= x1 ? x - x1 + 1 : 0;
      const dy = y < y0 ? y0 - y : y >= y1 ? y - y1 + 1 : 0;
      const dist = Math.max(dx, dy);
      if (dist < 10 || dist > 24) continue;
      const i = (y * w + x) * 4;
      if (data[i + 3] !== 255) { farOpaque = false; break; }
      farChannels[0].push(data[i]!);
      farChannels[1].push(data[i + 1]!);
      farChannels[2].push(data[i + 2]!);
    }
    if (!farOpaque) break;
  }
  if (farOpaque && farChannels[0].length >= 64) {
    for (const ch of farChannels) ch.sort((a, b) => a - b);
    const span = Math.max(
      percentile(farChannels[0], 0.95) - percentile(farChannels[0], 0.05),
      percentile(farChannels[1], 0.95) - percentile(farChannels[1], 0.05),
      percentile(farChannels[2], 0.95) - percentile(farChannels[2], 0.05),
    );
    if (span <= 12) {
      const med: [number, number, number] = [
        percentile(farChannels[0], 0.5),
        percentile(farChannels[1], 0.5),
        percentile(farChannels[2], 0.5),
      ];
      const maxDiffAt = (x: number, y: number): number => {
        const i = (y * w + x) * 4;
        if (data[i + 3] !== 255) return 255;
        return Math.max(Math.abs(data[i]! - med[0]), Math.abs(data[i + 1]! - med[1]), Math.abs(data[i + 2]! - med[2]));
      };
      const rowWorst = (y: number, left: number, right: number) => {
        let worst = 0;
        for (let x = left; x < right; x++) worst = Math.max(worst, maxDiffAt(x, y));
        return worst;
      };
      const colWorst = (x: number, top: number, bottom: number) => {
        let worst = 0;
        for (let y = top; y < bottom; y++) worst = Math.max(worst, maxDiffAt(x, y));
        return worst;
      };
      const cleanTolerance = Math.max(HALO_CLEAN_TOLERANCE, Math.ceil(span / 2) + 1);
      const canStep = (current: number, next: number) =>
        current > cleanTolerance && current <= HALO_SURFACE_TOLERANCE && next <= HALO_SURFACE_TOLERANCE;
      for (let step = 0; step < HALO_MAX_EXPAND && y0 > STROKE_MIN_CONTEXT; step++) {
        if (!canStep(rowWorst(y0 - 1, x0, x1), rowWorst(y0 - 2, x0, x1))) break;
        y0 -= 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && y1 < h - STROKE_MIN_CONTEXT; step++) {
        if (!canStep(rowWorst(y1, x0, x1), rowWorst(y1 + 1, x0, x1))) break;
        y1 += 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && x0 > STROKE_MIN_CONTEXT; step++) {
        if (!canStep(colWorst(x0 - 1, y0, y1), colWorst(x0 - 2, y0, y1))) break;
        x0 -= 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && x1 < w - STROKE_MIN_CONTEXT; step++) {
        if (!canStep(colWorst(x1, y0, y1), colWorst(x1 + 1, y0, y1))) break;
        x1 += 1;
      }
      // On a uniform corner/margin where faint specks sit within 1..10 px of the box toward an interior edge
      // (such as a follow-up cleanup box clipped flush to the image bottom), absorb contiguous faint pixels while
      // stopping clear of any product boundary (> HALO_SURFACE_TOLERANCE).
      if (y0 === mask.y && y1 === mask.y + mask.height && x0 === mask.x && x1 === mask.x + mask.width) {
        // Also check when the box touches the crop edge (image edge) and faint specks extend right above/left.
        const nearBottomEdge = y1 === h && y0 > STROKE_MIN_CONTEXT;
        if (nearBottomEdge) {
          for (let step = 0; step < HALO_MAX_EXPAND && y0 > STROKE_MIN_CONTEXT; step++) {
            const cur = rowWorst(y0 - 1, x0, x1);
            const nxt = rowWorst(y0 - 2, x0, x1);
            if (cur <= 1 || cur > HALO_SURFACE_TOLERANCE || nxt > HALO_SURFACE_TOLERANCE) break;
            y0 -= 1;
          }
        }
      }
    }
  }

  const currentBox = (): AreaEditRect => ({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });

  // 2. For coloured translucent overlays whose planner box clipped the edge of a letter stroke,
  // follow only connected high-chroma stroke pixels crossing the box perimeter (never jumping across clean background).
  let sumDr = 0, sumDg = 0, sumDb = 0, chromaCount = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] !== 255) continue;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const mean = (r + g + b) / 3;
      const dr = r - mean, dg = g - mean, db = b - mean;
      const mag = Math.hypot(dr, dg, db);
      if (mag >= 28) {
        sumDr += dr; sumDg += dg; sumDb += db; chromaCount++;
      }
    }
  }
  if (chromaCount < 32) return currentBox();
  const norm = Math.hypot(sumDr, sumDg, sumDb);
  if (norm < 1) return currentBox();
  const ur = sumDr / norm, ug = sumDg / norm, ub = sumDb / norm;
  const isAlignedStroke = (x: number, y: number): boolean => {
    const i = (y * w + x) * 4;
    if (data[i + 3] !== 255) return false;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const mean = (r + g + b) / 3;
    const proj = (r - mean) * ur + (g - mean) * ug + (b - mean) * ub;
    return proj >= 22;
  };
  // Do not treat the host surface's own paint colour (e.g. a green or blue locker panel) as a clipped overlay stroke:
  // an overlay stroke's chroma direction is absent from the outer surround ring (10..24 px outside the mask).
  let outerSamples = 0, outerAligned = 0;
  for (let y = Math.max(0, y0 - 24); y < Math.min(h, y1 + 24); y++) {
    for (let x = Math.max(0, x0 - 24); x < Math.min(w, x1 + 24); x++) {
      const dx = x < x0 ? x0 - x : x >= x1 ? x - x1 + 1 : 0;
      const dy = y < y0 ? y0 - y : y >= y1 ? y - y1 + 1 : 0;
      const dist = Math.max(dx, dy);
      if (dist < 10 || dist > 24) continue;
      outerSamples++;
      if (isAlignedStroke(x, y)) outerAligned++;
    }
  }
  if (outerSamples > 0 && outerAligned / outerSamples >= 0.15) return currentBox();
  const minX = Math.min(x0, Math.max(STROKE_MIN_CONTEXT, x0 - STROKE_MAX_EXPAND));
  const minY = Math.min(y0, Math.max(STROKE_MIN_CONTEXT, y0 - STROKE_MAX_EXPAND));
  const maxX = Math.max(x1, Math.min(w - STROKE_MIN_CONTEXT, x1 + STROKE_MAX_EXPAND));
  const maxY = Math.max(y1, Math.min(h - STROKE_MIN_CONTEXT, y1 + STROKE_MAX_EXPAND));
  if (minX >= x0 && minY >= y0 && maxX <= x1 && maxY <= y1) return currentBox();

  const visited = new Uint8Array(w * h);
  const queue: number[] = [];
  const seed = (x: number, y: number) => {
    if (x < minX || x >= maxX || y < minY || y >= maxY) return;
    const idx = y * w + x;
    if (visited[idx] || !isAlignedStroke(x, y)) return;
    visited[idx] = 1;
    queue.push(idx);
  };
  // Seed only from exterior pixels immediately adjacent to an aligned stroke pixel inside the planner box.
  for (let x = x0; x < x1; x++) {
    if (y0 > minY && isAlignedStroke(x, y0)) seed(x, y0 - 1);
    if (y1 < maxY && isAlignedStroke(x, y1 - 1)) seed(x, y1);
  }
  for (let y = y0; y < y1; y++) {
    if (x0 > minX && isAlignedStroke(x0, y)) seed(x0 - 1, y);
    if (x1 < maxX && isAlignedStroke(x1 - 1, y)) seed(x1, y);
  }

  let head = 0;
  let ex0 = x0, ey0 = y0, ex1 = x1, ey1 = y1;
  while (head < queue.length) {
    const idx = queue[head++]!;
    const x = idx % w, y = (idx - x) / w;
    if (x < ex0) ex0 = x;
    if (x + 1 > ex1) ex1 = x + 1;
    if (y < ey0) ey0 = y;
    if (y + 1 > ey1) ey1 = y + 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= x0 && nx < x1 && ny >= y0 && ny < y1) continue;
        seed(nx, ny);
      }
    }
  }
  // Translucent overlays often carry a dark drop shadow offset 3–6 px from the coloured letter strokes.
  // Solid opaque stickers/tags do not carry an unmasked exterior drop shadow; expanding their box by 6 px
  // on every side would needlessly swallow nearby hinges, seams, keypads, or vents. Reserve shadowMargin
  // only when the box does not contain a solid opaque occluder component.
  const isOpaqueOccluder = tightenOpaqueMarkComponent(source, currentBox()) !== null;
  if (isOpaqueOccluder) {
    const clipMargin = 1;
    if (ex0 < x0) x0 = Math.max(minX, ex0 - clipMargin);
    if (ey0 < y0) y0 = Math.max(minY, ey0 - clipMargin);
    if (ex1 > x1) x1 = Math.min(maxX, ex1 + clipMargin);
    if (ey1 > y1) y1 = Math.min(maxY, ey1 + clipMargin);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  const shadowMargin = 6;
  let nearLeft = false, nearRight = false, nearTop = false, nearBottom = false;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (x >= x0 + shadowMargin && x < x1 - shadowMargin && y >= y0 + shadowMargin && y < y1 - shadowMargin) continue;
      if (!isAlignedStroke(x, y)) continue;
      if (x < x0 + shadowMargin) nearLeft = true;
      if (x >= x1 - shadowMargin) nearRight = true;
      if (y < y0 + shadowMargin) nearTop = true;
      if (y >= y1 - shadowMargin) nearBottom = true;
    }
  }
  if (ex0 < x0 || nearLeft) x0 = Math.max(minX, Math.min(ex0, x0) - shadowMargin);
  if (ey0 < y0 || nearTop) y0 = Math.max(minY, Math.min(ey0, y0) - shadowMargin);
  if (ex1 > x1 || nearRight) x1 = Math.min(maxX, Math.max(ex1, x1) + shadowMargin);
  if (ey1 > y1 || nearBottom) y1 = Math.min(maxY, Math.max(ey1, y1) + shadowMargin);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Resolves the exact per-pixel removal mask shared deterministically by client and worker.
 * Opaque marks tighten to their connected foreground silhouette inside the refined planner box;
 * translucent overlays, sparse lettering, and faint specks keep the full refined box.
 */
export function resolveGeneralImageRemovalMask(source: RgbaImage, window: GeneralImageRemovalWindow): GeneralImageRemovalMask {
  const box = refineGeneralImageRemovalMask(source, window);
  const { crop } = window;
  if (!sameFrameSize(source, crop) || source.data.length !== crop.width * crop.height * 4) {
    const pixels = new Uint8Array(crop.width * crop.height);
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) pixels[y * crop.width + x] = 255;
    }
    return { box, pixels, tightened: false };
  }
  const tight = tightenOpaqueMarkComponent(source, box);
  if (tight) return { box: tight.box, pixels: tight.pixels, tightened: true };
  const pixels = new Uint8Array(crop.width * crop.height);
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) pixels[y * crop.width + x] = 255;
  }
  return { box, pixels, tightened: false };
}

export function readGeneralImageRemovalReceipt(measurements: Readonly<Record<string, number>>): GeneralImageRemovalReceipt | null {
  const { removalMethod, overlayAlpha } = measurements;
  if (removalMethod === 1) return { method: 'clean-sample-fill', reason: 'uniform-surround' };
  if (removalMethod === 2 && overlayAlpha !== undefined && overlayAlpha >= 0.15 && overlayAlpha <= 0.85) {
    return { method: 'unmix', reason: 'fitted-opacity', opacity: overlayAlpha };
  }
  if (removalMethod === 3) return { method: 'lama', reason: 'occluded-texture' };
  return removalMethod === 4 ? { method: 'patch-synthesis', reason: 'occluded-texture' } : null;
}

export function checkedGeneralImageRemovalPatch(source: RgbaImage, output: RgbaImage, native: Size,
  window: GeneralImageRemovalWindow, receipt: GeneralImageRemovalReceipt, maskPixels?: Uint8Array): GeneralImageRemovalPatch | null {
  const { crop, mask } = window;
  if (!sameFrameSize(source, crop) || !sameFrameSize(output, crop) || source.data.length !== crop.width * crop.height * 4
    || output.data.length !== source.data.length
    || maskPixels && maskPixels.length !== crop.width * crop.height) return null;
  const rgba = new Uint8Array(mask.width * mask.height * 4);
  const before = new Uint8Array(rgba.length);
  let changed = false;
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const pixelIndex = y * crop.width + x;
      const index = pixelIndex * 4;
      const inRect = generalImageRemovalContains(mask, x, y);
      const inside = maskPixels ? maskPixels[pixelIndex] !== 0 : inRect;
      for (let channel = 0; channel < 4; channel++) {
        if (source.data[index + channel] === output.data[index + channel]) continue;
        if (!inside || !inRect || channel === 3) return null;
        changed = true;
      }
      if (inRect) {
        const offset = ((y - mask.y) * mask.width + x - mask.x) * 4;
        rgba.set(output.data.subarray(index, index + 4), offset);
        before.set(source.data.subarray(index, index + 4), offset);
      }
    }
  }
  return changed ? { native, box: { ...mask, x: crop.x + mask.x, y: crop.y + mask.y }, before, rgba, receipt } : null;
}

export function applyGeneralImageRemovalPatch(source: RgbaImage, patch: Omit<GeneralImageRemovalPatch, 'receipt'>): RgbaImage {
  const { box, native, before, rgba } = patch;
  const nativeGrid = sameFrameSize(source, native);
  const scaleX = native.width / source.width, scaleY = native.height / source.height;
  const data = source.data.slice();
  const endX = box.x + box.width, endY = box.y + box.height;
  for (let y = Math.floor(box.y / scaleY); y < Math.min(source.height, Math.ceil(endY / scaleY)); y++) {
    for (let x = Math.floor(box.x / scaleX); x < Math.min(source.width, Math.ceil(endX / scaleX)); x++) {
      const to = (y * source.width + x) * 4;
      if (nativeGrid) {
        const from = ((y - box.y) * box.width + x - box.x) * 4;
        for (let channel = 0; channel < 4; channel++) {
          if (before[from + channel] !== data[to + channel]) throw new Error('The native mark patch no longer matches the photo.');
        }
        data.set(rgba.subarray(from, from + 3), to);
        continue;
      }
      // Average the edit over the preview pixel so unchanged texture inside the box keeps its original sampling.
      const left = x * scaleX, top = y * scaleY, right = left + scaleX, bottom = top + scaleY;
      for (let channel = 0; channel < 3; channel++) {
        let delta = 0;
        for (let py = Math.max(box.y, Math.floor(top)); py < Math.min(endY, Math.ceil(bottom)); py++) {
          const weightY = Math.min(bottom, py + 1) - Math.max(top, py);
          for (let px = Math.max(box.x, Math.floor(left)); px < Math.min(endX, Math.ceil(right)); px++) {
            const weightX = Math.min(right, px + 1) - Math.max(left, px);
            const from = ((py - box.y) * box.width + px - box.x) * 4 + channel;
            delta += weightX * weightY * (SRGB8_TO_LINEAR[rgba[from]!]! - SRGB8_TO_LINEAR[before[from]!]!);
          }
        }
        if (delta) data[to + channel] = encodeLinear(SRGB8_TO_LINEAR[data[to + channel]!]! + delta / (scaleX * scaleY));
      }
    }
  }
  return { width: source.width, height: source.height, data };
}
