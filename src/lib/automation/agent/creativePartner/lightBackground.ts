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
