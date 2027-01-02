/** An outline as if cut with scissors: steps, notches and frayed bits smaller than `px` go, and the rim is as soft as in a sharp photo. */
import { HALF, withoutThin, type Size } from './maskPixels';

type Cover = Uint8Array;
/** From wholly out to wholly in, in pixels, straight across the rim. */
const RAMP = 1.6;

function mergeIntervals(a: readonly number[], b: readonly number[]): number[] {
  if (a.length === 0) return b.slice();
  if (b.length === 0) return a.slice();
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    let s: number;
    let e: number;
    if (j >= b.length || (i < a.length && a[i]! <= b[j]!)) {
      s = a[i]!;
      e = a[i + 1]!;
      i += 2;
    } else {
      s = b[j]!;
      e = b[j + 1]!;
      j += 2;
    }
    const len = out.length;
    if (len > 0 && s <= out[len - 1]!) {
      if (e > out[len - 1]!) out[len - 1] = e;
    } else {
      out.push(s, e);
    }
  }
  return out;
}

function windowUnion(src: readonly (number[] | null)[], radius: number): (number[] | null)[] {
  const height = src.length;
  const many = radius * 2 + 1;
  const out: (number[] | null)[] = new Array<number[] | null>(height).fill(null);
  const toEnd: (number[] | null)[] = new Array<number[] | null>(many);
  for (let start = 0; start < height; start += many) {
    for (let n = many - 1; n >= 0; n -= 1) {
      const y = start + n - radius;
      const here = y >= 0 && y < height ? src[y]! : null;
      const prev = n < many - 1 ? toEnd[n + 1]! : null;
      if (!here) toEnd[n] = prev;
      else if (!prev) toEnd[n] = here;
      else toEnd[n] = mergeIntervals(prev, here);
    }
    let onward: number[] | null = null;
    const stop = Math.min(height, start + many);
    for (let y = start; y < stop; y += 1) {
      const next = y + radius;
      if (y > start && next < height) {
        const here = src[next]!;
        if (here) onward = onward ? mergeIntervals(onward, here) : here;
      }
      const left = toEnd[y - start]!;
      if (!left) out[y] = onward;
      else if (!onward) out[y] = left;
      else out[y] = mergeIntervals(left, onward);
    }
  }
  return out;
}

function buildRimIntervals(wide: Cover, width: number, height: number, r: number): { rows: (number[] | null)[]; hasRim: boolean } {
  const rows: (number[] | null)[] = new Array<number[] | null>(height).fill(null);
  const canWord = (wide.byteOffset & 3) === 0 && (width & 3) === 0;
  const words = canWord ? new Uint32Array(wide.buffer, wide.byteOffset, wide.length >> 2) : null;
  const wStride = width >> 2;
  let hasRim = false;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const nextRow = row + width;
    const hasNext = y + 1 < height;
    const rowBaseWord = y * wStride;
    let rowIntervals: number[] | null = null;
    let x = 0;
    while (x < width) {
      if (words !== null && (x & 3) === 0 && x + 4 <= width) {
        const wi = rowBaseWord + (x >> 2);
        const w0 = words[wi]!;
        if ((w0 === 0 || w0 === 0xffffffff) && (!hasNext || words[wi + wStride] === w0) && (x + 4 === width || wide[row + x + 4] === (w0 & 0xff))) {
          x += 4;
          continue;
        }
      }
      const v = wide[row + x]!;
      if ((x + 1 < width && v !== wide[row + x + 1]!) || (hasNext && v !== wide[nextRow + x]!)) {
        const a = x > r ? x - r : 0;
        const b = x + r + 1 < width ? x + r + 1 : width;
        if (rowIntervals === null) {
          rowIntervals = [a, b];
        } else {
          const len = rowIntervals.length;
          if (a <= rowIntervals[len - 1]!) rowIntervals[len - 1] = b;
          else rowIntervals.push(a, b);
        }
      }
      x += 1;
    }
    if (rowIntervals !== null) {
      rows[y] = rowIntervals;
      hasRim = true;
    }
  }
  return { rows, hasRim };
}

function fillAcrossRow(
  wide: Cover,
  width: number,
  ry: number,
  hSpans: readonly number[],
  weights: Float32Array,
  reach: number,
  fullWeightF32: number,
  ring: Float32Array,
  ringRowOff: number,
): void {
  const wlen = weights.length;
  const row = ry * width;
  const lastX = width - 1;
  for (let i = 0; i < hSpans.length; i += 2) {
    const sx0 = hSpans[i]!;
    const sx1 = hSpans[i + 1]!;
    let x = sx0;
    while (x < sx1) {
      const winStart = x > reach ? x - reach : 0;
      const winEnd = x + reach < lastX ? x + reach : lastX;
      const val = wide[row + winStart]!;
      let uniform = true;
      let k = winStart + 1;
      while (k <= winEnd) {
        if (wide[row + k] !== val) {
          uniform = false;
          break;
        }
        k += 1;
      }
      if (uniform) {
        let runStop = winEnd + 1;
        const limit = sx1 + reach < width ? sx1 + reach : width;
        while (runStop < limit && wide[row + runStop] === val) runStop += 1;
        const fillVal = val ? fullWeightF32 : 0;
        const fillEnd = runStop === width ? sx1 : Math.min(sx1, runStop - reach);
        ring.fill(fillVal, ringRowOff + x, ringRowOff + fillEnd);
        x = fillEnd;
      } else {
        const edgeEnd = Math.min(sx1, k + reach);
        for (; x < edgeEnd; x += 1) {
          let sum = 0;
          if (x >= reach && x + reach < width) {
            const base = row + x - reach;
            for (let n = 0; n < wlen; n += 1) {
              if (wide[base + n]) sum += weights[n]!;
            }
          } else {
            for (let n = -reach; n <= reach; n += 1) {
              const cx = x + n;
              const clamped = cx < 0 ? 0 : cx > lastX ? lastX : cx;
              if (wide[row + clamped]) sum += weights[n + reach]!;
            }
          }
          ring[ringRowOff + x] = sum;
        }
      }
    }
  }
}

/** What is thinner than that, a cord or a wire, stays as it was: a rim evened there would take it away. */
export function evened(cover: Cover, size: Size, px: number): Cover {
  const total = cover.length;
  const body = new Uint8Array(total);
  let hasOn = false;
  let hasOff = false;
  for (let p = 0; p < total; p += 1) {
    if (cover[p]! >= HALF) {
      body[p] = 255;
      hasOn = true;
    } else {
      hasOff = true;
    }
  }
  if (!hasOn) return new Uint8Array(total);
  if (!hasOff) return new Uint8Array(total).fill(255);
  const wide = withoutThin(body, size, Math.max(2, Math.round(px * 1.5)));
  const out = new Uint8Array(total);
  if (wide === body) {
    out.set(wide);
  } else {
    for (let p = 0; p < total; p += 1) out[p] = wide[p] ? 255 : body[p] ? cover[p]! : 0;
  }
  const sigma = Math.max(0.7, px / 2);
  const reach = Math.ceil(sigma * 3);
  const { height, width } = size;
  const { rows: rimRows, hasRim } = buildRimIntervals(wide, width, height, reach + 1);
  if (!hasRim) return out;
  const wlen = reach * 2 + 1;
  const weights = Float32Array.from({ length: wlen }, (_, n) => Math.exp(-((n - reach) ** 2) / (2 * sigma * sigma)));
  let all = 0;
  for (let n = 0; n < wlen; n += 1) all += weights[n]!;
  for (let n = 0; n < wlen; n += 1) weights[n] = weights[n]! / all;
  let weightsSum = 0;
  for (let n = 0; n < wlen; n += 1) weightsSum += weights[n]!;
  const fullWeightF32 = Math.fround(weightsSum);
  const steep = sigma * Math.sqrt(2 * Math.PI) / RAMP;
  const active = windowUnion(rimRows, reach + 1);
  const acrossActive = windowUnion(active, reach);
  const ring = new Float32Array(wlen * width);
  const rowOff = new Int32Array(wlen);
  let nextRow = 0;
  for (let y = 0; y < height; y += 1) {
    const spans = active[y];
    if (!spans) continue;
    const needTo = Math.min(height - 1, y + reach);
    while (nextRow <= needTo) {
      const hSpans = acrossActive[nextRow];
      if (hSpans) fillAcrossRow(wide, width, nextRow, hSpans, weights, reach, fullWeightF32, ring, (nextRow % wlen) * width);
      nextRow += 1;
    }
    for (let n = 0; n < wlen; n += 1) {
      const ry = y + n - reach;
      const clamped = ry < 0 ? 0 : ry >= height ? height - 1 : ry;
      rowOff[n] = (clamped % wlen) * width;
    }
    const row = y * width;
    for (let i = 0; i < spans.length; i += 2) {
      const x0 = spans[i]!;
      const x1 = spans[i + 1]!;
      for (let x = x0; x < x1; x += 1) {
        let sum = 0;
        for (let n = 0; n < wlen; n += 1) sum = Math.fround(sum + ring[rowOff[n]! + x]! * weights[n]!);
        const soft = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (sum - 0.5) * steep)));
        const p = row + x;
        out[p] = body[p] && !wide[p] ? Math.max(soft, cover[p]!) : soft;
      }
    }
  }
  return out;
}
