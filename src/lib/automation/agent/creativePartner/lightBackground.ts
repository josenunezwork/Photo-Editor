import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import type { CreativeAssignmentGraphV1, CreativeAssignmentBriefV1, CreativeAssignmentOperationV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1 } from './assignmentTypes';

export interface LightBackgroundSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}
export interface LightBackgroundReference {
  readonly rgb: readonly [number, number, number];
  readonly borderFraction: number;
}
export interface LightBackgroundMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

const BORDER_FRACTION = 0.06;
const TEXTURE_LIMIT = 3;
const CONNECTED_BACKDROP_FRACTION = 0.75;

function initialQueueCapacity(width: number, height: number, maxSize: number): number {
  const target = Math.min(maxSize, Math.max(16, (width + height) * 4));
  let cap = 16;
  while (cap < target) cap *= 2;
  return cap;
}

function growRingQueue(queue: Uint32Array, head: number, cap: number): Uint32Array<ArrayBuffer> {
  const next = new Uint32Array(cap * 2);
  const start = head & (cap - 1);
  const firstLen = cap - start;
  next.set(queue.subarray(start, cap), 0);
  if (start > 0) next.set(queue.subarray(0, start), firstLen);
  return next;
}

function matchesToneAt(data: Uint8Array | Uint8ClampedArray, offset: number, mode24: number): boolean {
  if (data[offset + 3] !== 255) return false;
  const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
  const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
  if (min < 205) return false;
  const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
  if (max - min > 20) return false;
  const diff = r + g + b - mode24;
  return diff <= 72 && diff >= -72;
}

function backdropPixelClass(data: Uint8Array | Uint8ClampedArray, i: number, refR: number, refG: number, refB: number): number {
  if (data[i + 3] !== 255) return 0;
  const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
  const dr = r >= refR ? r - refR : refR - r;
  if (dr > 56) return 0;
  const dg = g >= refG ? g - refG : refG - g;
  if (dg > 56) return 0;
  const db = b >= refB ? b - refB : refB - b;
  if (db > 56) return 0;
  const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
  const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
  if (maxC - minC > 25) return 0;
  return dr > 40 || dg > 40 || db > 40 ? 2 : 1;
}

function backdropRampAlpha(data: Uint8Array | Uint8ClampedArray, p: number, refR: number, refG: number, refB: number): number {
  const i = p * 4;
  const dr = Math.abs(data[i]! - refR);
  const dg = Math.abs(data[i + 1]! - refG);
  const db = Math.abs(data[i + 2]! - refB);
  const distance = dr >= dg ? (dr >= db ? dr : db) : (dg >= db ? dg : db);
  const t = Math.min(1, (distance - 40) / 16);
  return Math.round(255 * t * t * (3 - 2 * t));
}

function hasSmoothConnectedBackdrop(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  leftEnd: number,
  rightStart: number,
  topEnd: number,
  bottomStart: number,
  matches: number,
  mode24: number,
): boolean {
  const rowStride = width * 4;
  let grain = 0, pairs = 0;
  for (let y = 0; y < height; y++) {
    const rowBase = y * width;
    const fullRow = y < topEnd || y >= bottomStart;
    const segCount = fullRow ? 1 : 2;
    for (let seg = 0; seg < segCount; seg++) {
      const xStart = seg === 0 ? 0 : rightStart;
      const xEnd = seg === 0 ? (fullRow ? width : leftEnd) : width;
      for (let x = xStart, offset = (rowBase + xStart) * 4; x < xEnd; x++, offset += 4) {
        if (!matchesToneAt(data, offset, mode24)) continue;
        const light = (data[offset]! + data[offset + 1]! + data[offset + 2]!) / 3;
        if (x + 1 < width && matchesToneAt(data, offset + 4, mode24)) {
          grain += Math.abs(light - (data[offset + 4]! + data[offset + 5]! + data[offset + 6]!) / 3);
          pairs++;
        }
        if (y + 1 < height) {
          const below = offset + rowStride;
          if (matchesToneAt(data, below, mode24)) {
            grain += Math.abs(light - (data[below]! + data[below + 1]! + data[below + 2]!) / 3);
            pairs++;
          }
        }
      }
    }
  }
  if (pairs === 0 || grain / pairs > TEXTURE_LIMIT) return false;

  // Smooth areas between seams also have low grain. Follow the tone through the frame so a
  // subject can split the studio backdrop into two large pieces, while repeated seams cannot.
  const size = width * height;
  const visited = new Uint8Array(size);
  let cap = initialQueueCapacity(width, height, size);
  let queue = new Uint32Array(cap);
  let mask = cap - 1;
  let head = 0, tail = 0;
  const topLimitP = topEnd * width;
  const bottomLimitP = bottomStart * width;
  const targetBorder = matches * CONNECTED_BACKDROP_FRACTION;
  let largest = 0;

  const visit = (nb: number) => {
    if (visited[nb]) return;
    visited[nb] = 1;
    if (!matchesToneAt(data, nb * 4, mode24)) return;
    if (tail - head === cap) {
      queue = growRingQueue(queue, head, cap);
      head = 0; tail = cap; cap *= 2; mask = cap - 1;
    }
    queue[tail & mask] = nb;
    tail++;
  };

  for (let y = 0; y < height; y++) {
    const rowBase = y * width;
    const fullRow = y < topEnd || y >= bottomStart;
    const segCount = fullRow ? 1 : 2;
    for (let seg = 0; seg < segCount; seg++) {
      const xStart = seg === 0 ? 0 : rightStart;
      const xEnd = seg === 0 ? (fullRow ? width : leftEnd) : width;
      for (let x = xStart, seedP = rowBase + xStart; x < xEnd; x++, seedP++) {
        if (visited[seedP]) continue;
        visited[seedP] = 1;
        if (!matchesToneAt(data, seedP * 4, mode24)) continue;
        head = 0; tail = 1; queue[0] = seedP;
        let borderCount = 0;
        while (head < tail) {
          const p = queue[head & mask]!;
          head++;
          const px = p % width;
          if (px < leftEnd || px >= rightStart || p < topLimitP || p >= bottomLimitP) borderCount++;
          if (px > 0 && !visited[p - 1]) visit(p - 1);
          if (px + 1 < width && !visited[p + 1]) visit(p + 1);
          if (p >= width && !visited[p - width]) visit(p - width);
          if (p + width < size && !visited[p + width]) visit(p + width);
        }
        if (borderCount + largest >= targetBorder) return true;
        if (borderCount > largest) largest = borderCount;
      }
    }
  }
  return false;
}

/** Requires one dominant light neutral on three frame edges, rather than merely a bright scene. */
export function analyseLightBackground(sample: LightBackgroundSample): LightBackgroundReference | null {
  const { width: w, height: h, data } = sample;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 8 || h < 8 || data.length !== w * h * 4) return null;

  const leftEnd = Math.min(w, Math.ceil(w * BORDER_FRACTION));
  const rightStart = Math.min(w, Math.ceil(w * (1 - BORDER_FRACTION)));
  const topEnd = Math.min(h, Math.ceil(h * BORDER_FRACTION));
  const bottomStart = Math.min(h, Math.ceil(h * (1 - BORDER_FRACTION)));

  // Fixed histogram (bins 0..32) plus insertion-order table so bin-count ties match Map iteration order.
  const binCounts = new Int32Array(33);
  const binOrder = new Int32Array(33);
  let binOrderLen = 0;

  for (let y = 0; y < h; y++) {
    const rowBase = y * w;
    const fullRow = y < topEnd || y >= bottomStart;
    const segCount = fullRow ? 1 : 2;
    for (let seg = 0; seg < segCount; seg++) {
      const xStart = seg === 0 ? 0 : rightStart;
      const xEnd = seg === 0 ? (fullRow ? w : leftEnd) : w;
      for (let x = xStart, i = (rowBase + xStart) * 4; x < xEnd; x++, i += 4) {
        if (data[i + 3] !== 255) continue;
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
        const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
        if (min < 205) continue;
        const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
        if (max - min > 20) continue;
        const bin = Math.round((r + g + b) / 24);
        if (binCounts[bin] === 0) binOrder[binOrderLen++] = bin;
        binCounts[bin]!++;
      }
    }
  }

  let mode = -1, count = 0;
  for (let k = 0; k < binOrderLen; k++) {
    const bin = binOrder[k]!;
    const n = binCounts[bin]!;
    if (n > count) { mode = bin; count = n; }
  }
  if (mode < 0) return null;

  const mode24 = mode * 24;
  const rowStride = w * 4;
  let rSum = 0, gSum = 0, bSum = 0, matches = 0;
  let lightCount = 0, lightSum = 0, lightSquareSum = 0;
  let textureSum = 0, textureCount = 0;
  let edgeLeft = 0, edgeRight = 0, edgeTop = 0, edgeBottom = 0;
  let candidateCount = 0;

  for (let y = 0; y < h; y++) {
    const rowBase = y * w;
    const isTop = y < topEnd;
    const isBottom = y >= bottomStart;
    const fullRow = isTop || isBottom;
    const hasBelow = y + 1 < h;
    const segCount = fullRow ? 1 : 2;
    for (let seg = 0; seg < segCount; seg++) {
      const xStart = seg === 0 ? 0 : rightStart;
      const xEnd = seg === 0 ? (fullRow ? w : leftEnd) : w;
      candidateCount += xEnd - xStart;
      for (let x = xStart, i = (rowBase + xStart) * 4; x < xEnd; x++, i += 4) {
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
        const sum = r + g + b;
        const light = sum / 3;
        let neutral = false;
        if (data[i + 3] === 255) {
          const min = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
          if (min >= 205) {
            const max = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
            neutral = max - min <= 20;
          }
        }
        if (neutral) {
          lightSum += light;
          lightSquareSum += light * light;
          lightCount++;
          const diff = sum - mode24;
          if (diff <= 72 && diff >= -72) {
            matches++;
            rSum += r;
            gSum += g;
            bSum += b;
            if (x < leftEnd) edgeLeft++;
            else if (x >= rightStart) edgeRight++;
            if (isTop) edgeTop++;
            if (isBottom) edgeBottom++;
          }
        }
        if (x + 1 < w) {
          textureSum += Math.abs(light - (data[i + 4]! + data[i + 5]! + data[i + 6]!) / 3);
          textureCount++;
        }
        if (hasBelow) {
          const below = i + rowStride;
          textureSum += Math.abs(light - (data[below]! + data[below + 1]! + data[below + 2]!) / 3);
          textureCount++;
        }
      }
    }
  }

  const totalLeft = leftEnd * h;
  const totalRight = (w - rightStart) * h;
  const totalTop = topEnd * w;
  const totalBottom = (h - bottomStart) * w;
  const qualifyingEdges =
    (edgeLeft / totalLeft >= 0.65 ? 1 : 0)
    + (edgeRight / totalRight >= 0.65 ? 1 : 0)
    + (edgeTop / totalTop >= 0.65 ? 1 : 0)
    + (edgeBottom / totalBottom >= 0.65 ? 1 : 0);

  const fraction = matches / candidateCount;
  const variance = lightSquareSum / Math.max(1, lightCount) - (lightSum / Math.max(1, lightCount)) ** 2;
  if (variance > 144 || fraction < 0.7 || qualifyingEdges < 3) return null;
  // At small sample sizes, the border can register a product edge as texture. Recheck only
  // texture failures with evidence from the backdrop tone, leaving accepted references intact.
  if (textureSum / Math.max(1, textureCount) > TEXTURE_LIMIT
    && !hasSmoothConnectedBackdrop(data, w, h, leftEnd, rightStart, topEnd, bottomStart, matches, mode24)) return null;
  return { rgb: [rSum / matches, gSum / matches, bSum / matches], borderFraction: fraction };
}

/** Flooding from the border leaves enclosed white labels and disconnected highlights on the subject. */
export function lightBackgroundSubjectMask(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundMask {
  const { width: w, height: h, data } = sample;
  const n = w * h;
  // Reuse the output alpha buffer during flood-fill:
  //   0 = unvisited / subject foreground
  //   1 = background with distance <= 40 (final alpha is 0, no data re-read needed)
  //   2 = background with 40 < distance <= 56 (final alpha uses smoothstep in pass 2)
  const alpha = new Uint8Array(n);
  if (n === 0) return { width: w, height: h, alpha };

  const refR = reference.rgb[0];
  const refG = reference.rgb[1];
  const refB = reference.rgb[2];

  // Scanline span stack storing 4 values per entry: (y, lx, rx, dir) where dir in {-1, 0, 1}.
  let stack = new Uint32Array(Math.min(Math.max(256, (w + h) * 8), Math.max(256, n * 4)));
  let sp = 0;

  const pushSpan = (y: number, lx: number, rx: number, dir: number) => {
    if (sp + 4 > stack.length) {
      const next = new Uint32Array(stack.length * 2);
      next.set(stack);
      stack = next;
    }
    stack[sp] = y;
    stack[sp + 1] = lx;
    stack[sp + 2] = rx;
    stack[sp + 3] = dir + 1; // store {0, 1, 2} for dir {-1, 0, +1} in Uint32Array
    sp += 4;
  };

  // Seed all four frame edges.
  pushSpan(0, 0, w - 1, 0);
  if (h > 1) pushSpan(h - 1, 0, w - 1, 0);
  for (let y = 1; y < h - 1; y++) {
    pushSpan(y, 0, 0, 0);
    if (w > 1) pushSpan(y, w - 1, w - 1, 0);
  }

  while (sp > 0) {
    sp -= 4;
    const y = stack[sp]!;
    const lx = stack[sp + 1]!;
    const rx = stack[sp + 2]!;
    const dir = stack[sp + 3]! - 1;
    const rowBase = y * w;

    let x = lx;
    while (x <= rx) {
      let p = rowBase + x;
      if (alpha[p]) { x++; continue; }
      let i = p * 4;
      const cls = backdropPixelClass(data, i, refR, refG, refB);
      if (cls === 0) { x++; continue; }
      alpha[p] = cls;

      // Expand left of lx when the span touches lx.
      let spanStart = x;
      if (x === lx) {
        let lp = p, li = i;
        while (spanStart > 0 && !alpha[lp - 1]) {
          lp--; li -= 4;
          const lc = backdropPixelClass(data, li, refR, refG, refB);
          if (lc === 0) break;
          spanStart--;
          alpha[lp] = lc;
        }
      }

      // Expand right across and past rx.
      let spanEnd = x;
      while (spanEnd + 1 < w && !alpha[p + 1]) {
        p++; i += 4;
        const rc = backdropPixelClass(data, i, refR, refG, refB);
        if (rc === 0) break;
        spanEnd++;
        alpha[p] = rc;
      }

      if (dir === 0) {
        if (y > 0) pushSpan(y - 1, spanStart, spanEnd, -1);
        if (y + 1 < h) pushSpan(y + 1, spanStart, spanEnd, 1);
      } else if (dir === 1) {
        if (y + 1 < h) pushSpan(y + 1, spanStart, spanEnd, 1);
        if (y > 0) {
          if (spanStart < lx) pushSpan(y - 1, spanStart, lx - 1, -1);
          if (spanEnd > rx) pushSpan(y - 1, rx + 1, spanEnd, -1);
        }
      } else {
        if (y > 0) pushSpan(y - 1, spanStart, spanEnd, -1);
        if (y + 1 < h) {
          if (spanStart < lx) pushSpan(y + 1, spanStart, lx - 1, 1);
          if (spanEnd > rx) pushSpan(y + 1, rx + 1, spanEnd, 1);
        }
      }
      x = spanEnd + 1;
    }
  }

  const hasCached = cached != null && cached.alpha.length === cached.width * cached.height;
  if (hasCached && (cached.width === 0 || cached.height === 0)) {
    alpha.fill(0);
    return { width: w, height: h, alpha };
  }

  for (let p = 0; p < n; p++) {
    const flag = alpha[p]!;
    alpha[p] = flag === 1 ? 0 : flag === 0 ? 255 : backdropRampAlpha(data, p, refR, refG, refB);
  }

  if (hasCached) {
    const cw = cached.width, ch = cached.height, cachedAlpha = cached.alpha;
    if (cw === w && ch === h) {
      for (let p = 0; p < n; p++) {
        const cv = cachedAlpha[p]!;
        if (cv > alpha[p]!) alpha[p] = cv;
      }
    } else {
      const cxTable = new Int32Array(w);
      for (let x = 0; x < w; x++) cxTable[x] = Math.min(cw - 1, Math.floor((x + 0.5) * cw / w));
      for (let y = 0; y < h; y++) {
        const cyOffset = Math.min(ch - 1, Math.floor((y + 0.5) * ch / h)) * cw;
        const rowBase = y * w;
        for (let x = 0, p = rowBase; x < w; x++, p++) {
          const cv = cachedAlpha[cyOffset + cxTable[x]!]!;
          if (cv > alpha[p]!) alpha[p] = cv;
        }
      }
    }
  }
  return { width: w, height: h, alpha };
}

/** What a look on a light backdrop may use: the product alone, or the whole photo when the product is not held whole. */
export type LightBackgroundProductDecisionV1 =
  | Readonly<{ code: 'product'; mask: LightBackgroundMask }>
  | Readonly<{ code: 'whole-photo'; reason: 'backdrop-inside-product' | 'product-in-pieces' }>;

/** An outline gap narrower than twice this share of the short side is closed; wider openings are backdrop. */
const PRODUCT_GAP_DIVISOR = 150;
/** Pixels taken as backdrop inside the product that do not look like it, as a share of the product. */
const UNSURE_BACKDROP_SHARE = 0.02;
/** How far, in levels, backdrop inside the product may sit on average from the backdrop beside it on its rows. */
const UNSURE_BACKDROP_LEVELS = 1.5;
/**
 * A piece of the product at least this share of the largest, closer to it than a tenth of their joint size, means the
 * product came apart.
 */
const PRODUCT_PIECE_SHARE = 0.02;
const PRODUCT_PIECE_GAP = 0.1;
/** Around a hole, out to a quarter of its smaller side, at least this share is product. */
const HOLE_RING_SHARE = 0.35;
const HOLE_RING_DEPTH = 0.25;
/** The least share of the change across eight pixels that an edge makes between two of them. */
const EDGE_CONCENTRATION = 0.2;

function percentile(histogram: Uint32Array, total: number, share: number): number {
  const target = total * share;
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value]!;
    if (seen >= target) return value;
  }
  return histogram.length - 1;
}

/** Chessboard distance to the nearest pixel outside `inside`, capped at `cap`; the photo's edge does not count. */
function chessboardDistance(inside: Uint8Array, w: number, h: number, cap: number): Uint8Array {
  const d = new Uint8Array(w * h);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (!inside[p]) continue;
      let v = cap;
      if (x > 0) v = Math.min(v, d[p - 1]! + 1);
      if (y > 0) {
        v = Math.min(v, d[p - w]! + 1);
        if (x > 0) v = Math.min(v, d[p - w - 1]! + 1);
        if (x + 1 < w) v = Math.min(v, d[p - w + 1]! + 1);
      }
      d[p] = v;
    }
  }
  for (let y = h - 1, p = w * h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--, p--) {
      if (!d[p]) continue;
      let v = d[p]!;
      if (x + 1 < w) v = Math.min(v, d[p + 1]! + 1);
      if (y + 1 < h) {
        v = Math.min(v, d[p + w]! + 1);
        if (x + 1 < w) v = Math.min(v, d[p + w + 1]! + 1);
        if (x > 0) v = Math.min(v, d[p + w - 1]! + 1);
      }
      d[p] = v;
    }
  }
  return d;
}

/** Beside a strong edge the deep change outruns the shallow one; only a reading that agrees with both is an edge. */
function stepAcross(narrow: number, wide: number): number {
  const value = 2 * narrow - wide;
  return value > 0 === narrow > 0 && narrow > 0 === wide > 0 ? Math.abs(value) : 0;
}

/**
 * An edge changes most of its tone between two pixels even after the blur; a shadow spreads its change over many.
 * `sharp` is the change between the two pixels on their own row or column, so a slanted edge stays sharp, and
 * `spread` the change across eight, averaged along the edge.
 */
function concentrated(sharp: number, spread: number): boolean {
  return Math.abs(sharp) >= EDGE_CONCENTRATION * Math.abs(spread);
}

function mergeCachedAlpha(alpha: Uint8Array, w: number, h: number, cached: LightBackgroundMask): void {
  const cw = cached.width, ch = cached.height, source = cached.alpha;
  if (cw === 0 || ch === 0 || source.length !== cw * ch) return;
  const xs = new Int32Array(w);
  for (let x = 0; x < w; x++) xs[x] = Math.min(cw - 1, Math.floor((x + 0.5) * cw / w));
  for (let y = 0, p = 0; y < h; y++) {
    const row = Math.min(ch - 1, Math.floor((y + 0.5) * ch / h)) * cw;
    for (let x = 0; x < w; x++, p++) {
      const value = source[row + xs[x]!]!;
      if (value > alpha[p]!) alpha[p] = value;
    }
  }
}

/**
 * The trust test. Inside the product's bounds (between its first and last pixel on the row and on the column), pixels
 * left to the backdrop must look like the backdrop, and the product must not have come apart into pieces there.
 */
function productHeldWhole(alpha: Uint8Array, tone: Uint8Array, data: LightBackgroundSample['data'], w: number, h: number, unlike: number):'product' | 'backdrop-inside-product' | 'product-in-pieces' {
  const n = w * h;
  const rowFirst = new Int32Array(h).fill(w), rowLast = new Int32Array(h).fill(-1);
  const colFirst = new Int32Array(w).fill(h), colLast = new Int32Array(w).fill(-1);
  let area = 0;
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (alpha[p]! < 128) continue;
      area++;
      if (x < rowFirst[y]!) rowFirst[y] = x;
      rowLast[y] = x;
      if (y < colFirst[x]!) colFirst[x] = y;
      colLast[x] = y;
    }
  }
  if (area === 0) return 'product';
  // Per pixel against the backdrop's tone, and on average against the backdrop beside it on the same rows, which
  // finds a face that grain hides pixel by pixel and lets a sweep darken the backdrop from top to bottom.
  let unsure = 0, inside = 0, offset = 0;
  for (let y = 0, p = 0; y < h; y++) {
    let outsideSum = 0, outsideCount = 0, insideSum = 0, insideCount = 0;
    for (let x = 0; x < w; x++, p++) {
      if (alpha[p]! >= 128) continue;
      const level = (data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!) / 3;
      if (x <= rowFirst[y]! || x >= rowLast[y]!) { outsideSum += level; outsideCount++; continue; }
      if (y <= colFirst[x]! || y >= colLast[x]!) continue;
      if (tone[p]! > unlike) unsure++;
      insideSum += level; insideCount++;
    }
    if (insideCount > 0 && outsideCount > 0) { offset += insideSum - insideCount * outsideSum / outsideCount; inside += insideCount; }
  }
  if (unsure > area * UNSURE_BACKDROP_SHARE) return 'backdrop-inside-product';
  if (inside > area * UNSURE_BACKDROP_SHARE && Math.abs(offset / inside) > UNSURE_BACKDROP_LEVELS) return 'backdrop-inside-product';

  // Eight-connected pieces, each with its bounds.
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const boxes: number[][] = [];
  for (let start = 0; start < n; start++) {
    if (alpha[start]! < 128 || label[start] !== -1) continue;
    const id = boxes.length;
    const box = [w, h, -1, -1, 0];
    let top = 0;
    stack[top++] = start;
    label[start] = id;
    while (top > 0) {
      const p = stack[--top]!;
      const x = p % w, y = (p - x) / w;
      box[4]!++;
      if (x < box[0]!) box[0] = x;
      if (y < box[1]!) box[1] = y;
      if (x > box[2]!) box[2] = x;
      if (y > box[3]!) box[3] = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (alpha[q]! >= 128 && label[q] === -1) { label[q] = id; stack[top++] = q; }
        }
      }
    }
    boxes.push(box);
  }
  let main = boxes[0]!;
  for (const box of boxes) if (box[4]! > main[4]!) main = box;
  for (const box of boxes) {
    if (box === main || box[4]! < main[4]! * PRODUCT_PIECE_SHARE) continue;
    // Pieces closer than a tenth of their joint size are one product come apart, not two products.
    const apart = Math.max(Math.max(box[0]!, main[0]!) - Math.min(box[2]!, main[2]!), Math.max(box[1]!, main[1]!) - Math.min(box[3]!, main[3]!));
    const joint = Math.max(Math.max(box[2]!, main[2]!) - Math.min(box[0]!, main[0]!), Math.max(box[3]!, main[3]!) - Math.min(box[1]!, main[1]!));
    if (apart <= PRODUCT_PIECE_GAP * joint) return 'product-in-pieces';
  }
  return 'product';
}

/**
 * A shadow or a sweep fades into the backdrop; a white face taken for backdrop is walled by the product's edges. Each
 * patch of backdrop that does not look like the backdrop, away from the photo's edge, must meet the backdrop smoothly
 * along most of its rim.
 */
function walledBackdropPatch(backdrop: Uint8Array, free: Uint8Array, tone: Uint8Array, w: number, h: number, unlike: number, least: number): boolean {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (seen[start] || !backdrop[start] || tone[start]! <= unlike) continue;
    let head = 0, tail = 0, walled = 0, smooth = 0, size = 0, touchesEdge = false;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const p = queue[head++]!;
      size++;
      const x = p % w;
      if (x === 0 || x === w - 1 || p < w || p >= n - w) { touchesEdge = true; continue; }
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (backdrop[q] && tone[q]! > unlike) {
          if (!seen[q]) { seen[q] = 1; queue[tail++] = q; }
        } else if (backdrop[q] && free[q]) smooth++;
        else walled++;
      }
    }
    if (!touchesEdge && size >= least && walled > smooth) return true;
  }
  return false;
}

/**
 * The one product mask for a look on a light backdrop, for a look asked alone and for one said with a crop or turn,
 * in the draft and at Keep. Flooding by tone alone takes the near-white faces of a white product for backdrop, so
 * the backdrop here stops at faint edges and at grain a flat backdrop lacks, outline gaps narrower than the
 * product's own lines stay closed, and an enclosed patch that matches the backdrop is a hole through the product.
 * When the flood by tone already holds every part found here, as for a coloured product, its mask is used unchanged.
 * Where parts left to the backdrop inside the product do not look like it, or the product comes apart, a stored
 * subject mask may settle it; otherwise the look goes on the whole photo, never on part of the product.
 */
export function lightBackgroundProductMaskV1(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundProductDecisionV1 {
  // The same pixels, backdrop and stored subject mask always give the same answer; a preview asks again on each change.
  const key = `${sample.width}x${sample.height}:${reference.rgb.join(',')}`;
  const stored = productDecisions.get(sample.data);
  const decision = stored && stored.key === key && stored.cached === (cached?.alpha ?? null) ? stored.decision : decideProductMask(sample, reference, cached ?? null);
  if (decision !== stored?.decision) productDecisions.set(sample.data, { key, cached: cached?.alpha ?? null, decision });
  return decision.code === 'product' ? { code: 'product', mask: { ...decision.mask, alpha: decision.mask.alpha.slice() } } : decision;
}

/** The decision as a coverage mask for previews that always draw through one: the whole photo is full coverage. */
export function lightBackgroundLookMaskV1(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundMask {
  const decided = lightBackgroundProductMaskV1(sample, reference, cached);
  return decided.code === 'product' ? decided.mask : { width: sample.width, height: sample.height, alpha: new Uint8Array(sample.width * sample.height).fill(255) };
}

const productDecisions = new WeakMap<object, { key: string; cached: Uint8Array | null; decision: LightBackgroundProductDecisionV1 }>();

function decideProductMask(sample: LightBackgroundSample, reference: LightBackgroundReference, cached: LightBackgroundMask | null): LightBackgroundProductDecisionV1 {
  const { width: w, height: h, data } = sample;
  const n = w * h;
  const byTone = lightBackgroundSubjectMask(sample, reference, null);
  const asToday = (): LightBackgroundProductDecisionV1 => ({ code: 'product', mask: cached ? lightBackgroundSubjectMask(sample, reference, cached) : byTone });
  if (w < 8 || h < 8 || data.length !== n * 4) return asToday();
  const refR = reference.rgb[0], refG = reference.rgb[1], refB = reference.rgb[2];

  // Tone: the largest channel distance from the backdrop.
  const tone = new Uint8Array(n), near = new Uint8Array(n);
  let light = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    tone[p] = Math.min(255, Math.round(Math.max(Math.abs(r - refR), Math.abs(g - refG), Math.abs(b - refB))));
    near[p] = backdropPixelClass(data, i, refR, refG, refB) === 0 ? 0 : 1;
    light[p] = (r + g + b) / 3;
  }
  // A three by three blur quiets the grain so that a faint edge outlasts it, in any direction.
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(n);
    const horizontal = pass % 2 === 0;
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        const before = horizontal ? (x > 0 ? p - 1 : p) : (y > 0 ? p - w : p);
        const after = horizontal ? (x + 1 < w ? p + 1 : p) : (y + 1 < h ? p + w : p);
        out[p] = (light[before]! + light[p]! + light[after]!) / 3;
      }
    }
    light = out;
  }
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0, p = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++, p++) {
      row += light[p]!;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row;
    }
  }
  const mean = (x0: number, y0: number, x1: number, y1: number) => {
    const ax = Math.max(0, x0), ay = Math.max(0, y0), bx = Math.min(w - 1, x1) + 1, by = Math.min(h - 1, y1) + 1;
    if (bx <= ax || by <= ay) return 0;
    const s = sum[by * (w + 1) + bx]! - sum[ay * (w + 1) + bx]! - sum[by * (w + 1) + ax]! + sum[ay * (w + 1) + ax]!;
    return s / ((bx - ax) * (by - ay));
  };
  // Step: the change across a pixel boundary, four and eight pixels deep on each side, averaged five pixels along it.
  // A step reads the same at both depths, while a ramp or a curve of shading or a soft shadow reads exactly twice as
  // much at the deeper one, so twice the shallow change less the deep one keeps faint edges and drops shading.
  const across = new Float32Array(n), along = new Float32Array(n);
  const reach = 2, shallow = 4, deep = 8;
  // Away from the photo's edge every window lies inside it, so the sums are read without clamping.
  const stride = w + 1, rows = 2 * reach + 1;
  const box = (x0: number, y0: number, x1: number, y1: number) =>
    sum[(y1 + 1) * stride + x1 + 1]! - sum[y0 * stride + x1 + 1]! - sum[(y1 + 1) * stride + x0]! + sum[y0 * stride + x0]!;
  for (let y = deep; y + deep < h; y++) {
    for (let x = deep, p = y * w + deep; x + deep < w; x++, p++) {
      const sharpAcross = light[p + 1]! - light[p]!;
      const spreadAcross = (box(x + shallow, y - reach, x + shallow, y + reach) - box(x + 1 - shallow, y - reach, x + 1 - shallow, y + reach)) / rows;
      if (concentrated(sharpAcross, spreadAcross)) {
        const narrow = (box(x + 1, y - reach, x + shallow, y + reach) - box(x + 1 - shallow, y - reach, x, y + reach)) / (shallow * rows);
        const wide = (box(x + 1, y - reach, x + deep, y + reach) - box(x + 1 - deep, y - reach, x, y + reach)) / (deep * rows);
        across[p] = stepAcross(narrow, wide);
      }
      const sharpAlong = light[p + w]! - light[p]!;
      const spreadAlong = (box(x - reach, y + shallow, x + reach, y + shallow) - box(x - reach, y + 1 - shallow, x + reach, y + 1 - shallow)) / rows;
      if (concentrated(sharpAlong, spreadAlong)) {
        const narrow = (box(x - reach, y + 1, x + reach, y + shallow) - box(x - reach, y + 1 - shallow, x + reach, y)) / (shallow * rows);
        const wide = (box(x - reach, y + 1, x + reach, y + deep) - box(x - reach, y + 1 - deep, x + reach, y)) / (deep * rows);
        along[p] = stepAcross(narrow, wide);
      }
    }
  }
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (x >= deep && x + deep < w && y >= deep && y + deep < h) continue;
      if (x + 1 < w) {
        const narrow = mean(x + 1, y - reach, x + shallow, y + reach) - mean(x + 1 - shallow, y - reach, x, y + reach);
        const wide = mean(x + 1, y - reach, x + deep, y + reach) - mean(x + 1 - deep, y - reach, x, y + reach);
        const sharp = light[p + 1]! - light[p]!;
        const spread = mean(x + shallow, y - reach, x + shallow, y + reach) - mean(x + 1 - shallow, y - reach, x + 1 - shallow, y + reach);
        across[p] = concentrated(sharp, spread) ? stepAcross(narrow, wide) : 0;
      }
      if (y + 1 < h) {
        const narrow = mean(x - reach, y + 1, x + reach, y + shallow) - mean(x - reach, y + 1 - shallow, x + reach, y);
        const wide = mean(x - reach, y + 1, x + reach, y + deep) - mean(x - reach, y + 1 - deep, x + reach, y);
        const sharp = light[p + w]! - light[p]!;
        const spread = mean(x - reach, y + shallow, x + reach, y + shallow) - mean(x - reach, y + 1 - shallow, x + reach, y + 1 - shallow);
        along[p] = concentrated(sharp, spread) ? stepAcross(narrow, wide) : 0;
      }
    }
  }
  // Only the strongest boundary across each edge counts, so the edge is as thin as the photo drew it.
  const step = new Float32Array(n);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      const a = across[p]!;
      if (a > 0 && (x === 0 || a >= across[p - 1]!) && (x + 2 >= w || a >= across[p + 1]!)) {
        if (a > step[p]!) step[p] = a;
        if (a > step[p + 1]!) step[p + 1] = a;
      }
      const b = along[p]!;
      if (b > 0 && (y === 0 || b >= along[p - w]!) && (y + 2 >= h || b >= along[p + w]!)) {
        if (b > step[p]!) step[p] = b;
        if (b > step[p + w]!) step[p + w] = b;
      }
    }
  }

  // The backdrop's own steps and tone, read where the tone flood found backdrop in the border bands.
  const leftEnd = Math.ceil(w * BORDER_FRACTION), rightStart = Math.floor(w * (1 - BORDER_FRACTION));
  const topEnd = Math.ceil(h * BORDER_FRACTION), bottomStart = Math.floor(h * (1 - BORDER_FRACTION));
  const stepHistogram = new Uint32Array(256), toneHistogram = new Uint32Array(256);
  let border = 0;
  for (let y = 0, p = 0; y < h; y++) {
    const band = y < topEnd || y >= bottomStart;
    for (let x = 0; x < w; x++, p++) {
      if (!band && x >= leftEnd && x < rightStart) continue;
      if (byTone.alpha[p] !== 0) continue;
      stepHistogram[Math.min(255, Math.round(step[p]! * 4))]!++;
      toneHistogram[tone[p]!]!++;
      border++;
    }
  }
  if (border === 0) return asToday();
  // Read at the 80th percentile so a product cut by the photo's edge does not count as backdrop.
  const stepLimit = Math.max(2, percentile(stepHistogram, border, 0.8) / 4 * 2 + 1);
  const sameTone = Math.max(1, Math.ceil(percentile(toneHistogram, border, 0.8) * 1.5));

  // A faint stretch of edge counts where it continues one that clears the limit, so noise does not break the outline.
  const free = new Uint8Array(n);
  const edgeQueue = new Int32Array(n);
  let edgeTail = 0;
  for (let p = 0; p < n; p++) {
    free[p] = near[p] ? 1 : 0;
    if (free[p] && step[p]! >= stepLimit) { free[p] = 0; edgeQueue[edgeTail++] = p; }
  }
  const faint = stepLimit * 0.55;
  for (let edgeHead = 0; edgeHead < edgeTail; edgeHead++) {
    const p = edgeQueue[edgeHead]!;
    const x = p % w, y = (p - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const q = yy * w + xx;
        if (free[q] && step[q]! >= faint) { free[q] = 0; edgeQueue[edgeTail++] = q; }
      }
    }
  }
  const gap = Math.max(2, Math.min(12, Math.round(Math.min(w, h) / PRODUCT_GAP_DIVISOR)));
  const room = chessboardDistance(free, w, h, 3 * gap);

  // The backdrop's core: wide enough to pass no outline gap, reached from border pixels in the backdrop's tone.
  const core = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (p: number) => { if (!core[p] && room[p]! >= gap && tone[p]! <= sameTone + 4) { core[p] = 1; queue[tail++] = p; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { seed(y * w); seed(y * w + w - 1); }
  if (tail === 0) return asToday();
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % w;
    const visit = (q: number) => { if (!core[q] && room[q]! >= gap) { core[q] = 1; queue[tail++] = q; } };
    if (x > 0) visit(p - 1);
    if (x + 1 < w) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p + w < n) visit(p + w);
  }
  // Square brushes the core's width fill the backdrop up to the product without reaching through a gap.
  const notCore = new Uint8Array(n);
  for (let p = 0; p < n; p++) notCore[p] = core[p] ? 0 : 1;
  const fromCore = chessboardDistance(notCore, w, h, gap);
  const backdrop = new Uint8Array(n);
  for (let p = 0; p < n; p++) backdrop[p] = fromCore[p]! < gap ? 1 : 0;

  // An enclosed patch in the backdrop's own tone, wide enough not to be a highlight, is a hole through the product.
  const seen = new Uint8Array(n);
  const members = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (!free[start] || backdrop[start] || seen[start]) continue;
    let count = 0, same = 0, deepest = 0;
    head = 0; tail = 0;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const p = queue[head++]!;
      members[count++] = p;
      if (tone[p]! <= sameTone + 1) same++;
      if (room[p]! > deepest) deepest = room[p]!;
      const x = p % w;
      const visit = (q: number) => { if (free[q] && !backdrop[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } };
      if (x > 0) visit(p - 1);
      if (x + 1 < w) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p + w < n) visit(p + w);
    }
    if (deepest < 3 * gap || same < count * 0.95) continue;
    // A handle or a frame rings its hole with a band of product; an outline drawn round a white face is a thin line.
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let k = 0; k < count; k++) {
      const p = members[k]!, x = p % w, y = (p - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const band = Math.max(deepest, Math.round(Math.min(x1 - x0, y1 - y0) * HOLE_RING_DEPTH));
    const ax = Math.max(0, x0 - band), bx = Math.min(w - 1, x1 + band), ay = Math.max(0, y0 - band), by = Math.min(h - 1, y1 + band);
    for (let k = 0; k < count; k++) seen[members[k]!] = 2;
    let around = 0, product = 0;
    for (let y = ay; y <= by; y++) {
      for (let x = ax, p = y * w + ax; x <= bx; x++, p++) {
        if (seen[p] === 2) continue;
        around++;
        if (!backdrop[p]) product++;
      }
    }
    for (let k = 0; k < count; k++) seen[members[k]!] = 1;
    if (product < around * HOLE_RING_SHARE) continue;
    for (let k = 0; k < count; k++) backdrop[members[k]!] = 1;
  }

  // Next to the backdrop the product fades by its difference from the backdrop beside it, so the backdrop stays as it is.
  const alpha = new Uint8Array(n);
  const notBackdrop = new Uint8Array(n);
  for (let p = 0; p < n; p++) { notBackdrop[p] = backdrop[p] ? 0 : 1; alpha[p] = backdrop[p] ? 0 : 255; }
  const fromBackdrop = chessboardDistance(notBackdrop, w, h, 2);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (fromBackdrop[p] !== 1) continue;
      // The backdrop beside the pixel and the product further in, each averaged over five by five pixels.
      const back = [0, 0, 0], inner = [0, 0, 0];
      let backCount = 0, innerCount = 0;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2); yy++) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx++) {
          const q = yy * w + xx, into = backdrop[q] ? back : fromBackdrop[q]! >= 2 ? inner : null;
          if (!into) continue;
          for (let c = 0; c < 3; c++) into[c]! += data[q * 4 + c]!;
          if (into === back) backCount++; else innerCount++;
        }
      }
      const i = p * 4;
      let far = 0, apart = 0;
      for (let c = 0; c < 3; c++) {
        const b = backCount ? back[c]! / backCount : data[i + c]!;
        far = Math.max(far, Math.abs(data[i + c]! - b));
        if (innerCount) apart = Math.max(apart, Math.abs(inner[c]! / innerCount - b));
      }
      // How far the pixel lies from the backdrop toward the product; where the two are alike the pixel stays product,
      // and with no product beside it the difference from the backdrop alone decides.
      const t = innerCount && apart > sameTone ? Math.max(0, Math.min(1, (far / apart - 0.2) / 0.6))
        : innerCount ? 1 : Math.max(0, Math.min(1, (far - sameTone) / 6));
      alpha[p] = Math.round(255 * t * t * (3 - 2 * t));
    }
  }

  const unlike = sameTone + 3;
  const least = 4 * gap * gap;
  const judge = (mask: Uint8Array): 'product' | 'backdrop-inside-product' | 'product-in-pieces' => {
    const left = new Uint8Array(n);
    for (let p = 0; p < n; p++) left[p] = backdrop[p] && mask[p]! < 128 ? 1 : 0;
    return walledBackdropPatch(left, free, tone, w, h, unlike, least) ? 'backdrop-inside-product' : productHeldWhole(mask, tone, data, w, h, unlike);
  };
  const walled = walledBackdropPatch(backdrop, free, tone, w, h, unlike, least);
  if (!walled) {
    // The tone flood is kept unchanged when it left to the backdrop no part found here that looks unlike the backdrop.
    let found = 0, missed = 0;
    for (let p = 0; p < n; p++) {
      if (alpha[p]! < 128) continue;
      found++;
      if (byTone.alpha[p]! < 128 && tone[p]! > unlike) missed++;
    }
    if (missed <= found * 0.01) return asToday();
  }

  const verdict = walled ? 'backdrop-inside-product' : productHeldWhole(alpha, tone, data, w, h, unlike);
  if (verdict === 'product') {
    if (cached) mergeCachedAlpha(alpha, w, h, cached);
    return { code: 'product', mask: { width: w, height: h, alpha } };
  }
  if (cached && cached.width > 0 && cached.height > 0) {
    const settled = alpha.slice();
    mergeCachedAlpha(settled, w, h, cached);
    if (judge(settled) === 'product') return { code: 'product', mask: { width: w, height: h, alpha: settled } };
  }
  return { code: 'whole-photo', reason: verdict };
}

/** A loose lettering stroke can cover the same flat studio tone as the border. Protect the glyphs and their tinted edges. */
export function excludeFlatBackdropFromLettering(sample: LightBackgroundSample, lettering: Uint8Array): Uint8Array {
  if (lettering.length !== sample.width * sample.height) return lettering;
  const reference = analyseLightBackground(sample);
  if (!reference) return lettering;
  const foreground = lightBackgroundSubjectMask(sample, reference).alpha;
  const [red, green, blue] = reference.rgb;
  const { data } = sample;
  const len = lettering.length;
  const refined = new Uint8Array(len);
  let hasCoverage = false;
  for (let index = 0; index < len; index++) {
    const coverage = lettering[index]!;
    if (!coverage) continue;
    if (foreground[index] !== 0) {
      refined[index] = coverage;
      hasCoverage = true;
      continue;
    }
    const offset = index * 4;
    const dr = data[offset]! - red;
    const dg = data[offset + 1]! - green;
    const db = data[offset + 2]! - blue;
    if (dr <= 2 && dr >= -2 && dg <= 2 && dg >= -2 && db <= 2 && db >= -2) continue;
    refined[index] = coverage;
    hasCoverage = true;
  }
  return hasCoverage ? refined : lettering;
}

/** A private mask is expanded once for native resource admission; no inference is started. */
export function expandLightBackgroundMask(mask: LightBackgroundMask, width: number, height: number, selection?: Readonly<{ width: number; height: number; data: Float32Array }> | null): Uint8Array {
  if (!selection && mask.width === width && mask.height === height) return mask.alpha.slice();
  const out = new Uint8Array(width * height);
  if (width === 0 || height === 0) return out;
  const mw = mask.width, mh = mask.height, src = mask.alpha;
  const x0Arr = new Int32Array(width);
  const x1Arr = new Int32Array(width);
  const fxArr = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const sx = Math.max(0, Math.min(mw - 1, (x + 0.5) * mw / width - 0.5));
    const x0 = Math.floor(sx);
    x0Arr[x] = x0;
    x1Arr[x] = Math.min(mw - 1, x0 + 1);
    fxArr[x] = sx - x0;
  }
  if (!selection) {
    for (let y = 0; y < height; y++) {
      const sy = Math.max(0, Math.min(mh - 1, (y + 0.5) * mh / height - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(mh - 1, y0 + 1), fy = sy - y0;
      const oneMinusFy = 1 - fy;
      const row0 = y0 * mw, row1 = y1 * mw, outRow = y * width;
      for (let x = 0; x < width; x++) {
        const x0 = x0Arr[x]!, x1 = x1Arr[x]!, fx = fxArr[x]!, oneMinusFx = 1 - fx;
        const top = src[row0 + x0]! * oneMinusFx + src[row0 + x1]! * fx;
        const bottom = src[row1 + x0]! * oneMinusFx + src[row1 + x1]! * fx;
        out[outRow + x] = Math.round(top * oneMinusFy + bottom * fy);
      }
    }
  } else {
    const sw = selection.width, sh = selection.height, selData = selection.data;
    const selXArr = new Int32Array(width);
    for (let x = 0; x < width; x++) selXArr[x] = Math.min(sw - 1, Math.floor((x + 0.5) * sw / width));
    for (let y = 0; y < height; y++) {
      const sy = Math.max(0, Math.min(mh - 1, (y + 0.5) * mh / height - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(mh - 1, y0 + 1), fy = sy - y0;
      const oneMinusFy = 1 - fy;
      const row0 = y0 * mw, row1 = y1 * mw, outRow = y * width;
      const selRow = Math.min(sh - 1, Math.floor((y + 0.5) * sh / height)) * sw;
      for (let x = 0; x < width; x++) {
        const x0 = x0Arr[x]!, x1 = x1Arr[x]!, fx = fxArr[x]!, oneMinusFx = 1 - fx;
        const top = src[row0 + x0]! * oneMinusFx + src[row0 + x1]! * fx;
        const bottom = src[row1 + x0]! * oneMinusFx + src[row1 + x1]! * fx;
        const coverage = selData[selRow + selXArr[x]!]!;
        out[outRow + x] = Math.round((top * oneMinusFy + bottom * fy) * coverage);
      }
    }
  }
  return out;
}

export function lookRequestsMood(text: string): boolean {
  return !/\b(?:clean|catalogue|catalog|pure white|keep (?:the )?background white)\b/iu.test(text)
    && /\b(?:cinematic|moody|moodier|noir|dramatic|vintage|film|golden hour|night look|vignette|darken the (?:edges|corners))\b/iu.test(text);
}

export function readWholeFrameLook(text: string): Readonly<{ text: string; includingBackground: boolean }> {
  const includingBackground = /\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/iu.test(text);
  if (!includingBackground) return { includingBackground: false, text };
  const stripped = text.replace(/[,;]?\s*\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/giu, '').trim();
  return { includingBackground: true, text: stripConversationalEdgesV1(stripped).length > 0 ? stripped : '' };
}

const WHOLE_PHOTO_ONLY_KINDS = new Set(['crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow']);

/**
 * Scope changes retain operation identity and values so steering never compounds the look. `wholePhoto` names looks
 * already kept across the whole photo, which changing their strength must not narrow to the product.
 */
export function scopeLightBackgroundLook<T extends { graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>(input: T, region: CreativeAssignmentRegionV1, protect: boolean, forceProtection = false,
  wholePhoto: readonly CreativeAssignmentOperationV1[] = []): T {
  if (protect && !forceProtection && input.brief.clauses.some(clause => lookRequestsMood(clause.wording))) return input;
  const scope = (value: CreativeAssignmentScopeV1, kind?: string): CreativeAssignmentScopeV1 => protect
    ? value.kind === 'whole-photo' && (!kind || !WHOLE_PHOTO_ONLY_KINDS.has(kind)) ? { kind: 'region', regionId: region.regionId } : value
    : value.kind === 'region' && value.regionId === region.regionId ? { kind: 'whole-photo' } : value;
  const regions = input.graph.regions.filter(value => value.regionId !== region.regionId);
  const stays = (kind: string | undefined) => protect && !forceProtection && wholePhoto.some(look => look.kind === kind
    && input.graph.operations.some(operation => operation.instanceId === look.instanceId));
  const operations = input.graph.operations.map(operation => ({ ...operation, scope: stays(operation.kind) ? operation.scope : scope(operation.scope, operation.kind) }));
  if (protect && operations.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId)) regions.push(region);
  const rank = (value: CreativeAssignmentScopeV1) => value.kind === 'whole-photo' ? -1 : regions.findIndex(item => item.regionId === value.regionId);
  // Lifting the mask puts the look beside a crop in one scope, where a graph lists its operations by kind.
  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  if (input.graph.operationOrder !== 'request') operations.sort((a, b) => rank(a.scope) - rank(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  return { ...input, graph: { ...input.graph, regions, operations },
    brief: { ...input.brief, clauses: input.brief.clauses.map(clause => ({ ...clause, scope: stays(clause.operation?.kind) ? clause.scope : scope(clause.scope, clause.operation?.kind) })) } };
}
