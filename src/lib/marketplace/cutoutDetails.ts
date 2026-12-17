import { labelComponents } from './morphology';
import type { PixelBuffer } from '@/tools/select/fuzzy';

interface BorderStatistics { mean: Float64Array; variance: Float64Array; sigma: number }

export function cutoutBorderStatistics({ width, height, data }: PixelBuffer, inset = 0): BorderStatistics | null {
  if (width - 2 * inset < 3 || height - 2 * inset < 3 || data.length !== width * height * 4) return null;
  const mean = new Float64Array(3), variance = new Float64Array(3);
  const right = width - inset - 1, bottom = height - inset - 1;
  const count = 2 * (width + height - 4 * inset - 2);
  for (let y = inset; y <= bottom; y += 1) for (let x = inset; x <= right; x += (y === inset || y === bottom ? 1 : right - inset)) {
    const p = (y * width + x) * 4;
    if (data[p + 3] !== 255) return null;
    for (let c = 0; c < 3; c += 1) mean[c] = mean[c]! + data[p + c]! / count;
  }
  let maxDeviation = 0;
  for (let y = inset; y <= bottom; y += 1) for (let x = inset; x <= right; x += (y === inset || y === bottom ? 1 : right - inset)) {
    const p = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) {
      const d = data[p + c]! - mean[c]!;
      variance[c] = variance[c]! + d * d / count;
      maxDeviation = Math.max(maxDeviation, Math.abs(d));
    }
  }
  const sigma = Math.sqrt(Math.max(...variance));
  return sigma <= 8 && maxDeviation <= 24 ? { mean, variance, sigma } : null;
}

/** Pixels the bounded trim passes visit (keep pass plus output conversion); tests read it. */
export const trimSpillWork = { boundedVisits: 0 };

/** Recover studio white inside a broad subject matte. Only frame-connected color and proven holes count. */
export function trimStudioWhiteMatteSpill(source: PixelBuffer, subject: Uint8Array): Uint8Array {
  const { width, height, data } = source;
  const stats = cutoutBorderStatistics(source);
  if (!stats || stats.sigma > 2 || stats.mean.some(value => value < 247) || subject.length !== width * height) return subject;
  const m0 = stats.mean[0]!, m1 = stats.mean[1]!, m2 = stats.mean[2]!;
  const paper = new Uint8Array(subject.length);
  let spilled = false, foreground = 0;
  // Subject pixels' bounding box: outside it the keep pass and the output are 0, which fresh arrays already hold.
  let minX = width, maxX = -1, minY = height, maxY = -1;
  for (let i = 0, p = 0, x = 0, y = 0; i < subject.length; i++, p += 4) {
    if (data[p + 3] !== 255) return subject;
    const delta = Math.max(Math.abs(data[p]! - m0), Math.abs(data[p + 1]! - m1), Math.abs(data[p + 2]! - m2));
    const isPaper = delta <= 14;
    if (isPaper) paper[i] = 1;
    const value = subject[i]!;
    if (value) {
      if (isPaper) spilled = true;
      else if (value >= 128 && delta >= 32) foreground++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      maxY = y;
    }
    if (++x === width) { x = 0; y++; }
  }
  if (!spilled || foreground < Math.max(16, subject.length * 0.01)) return subject;
  const { components, labels } = labelComponents(paper, width, height, 4);
  // Component ids run 1..n, so a byte per id replaces the Set lookup per pixel.
  const exterior = new Uint8Array(components.length + 1);
  for (const part of components) if (part.touchesFrame) exterior[part.id] = 1;
  const normalized = new Float32Array(subject.length);
  let changed = false;
  for (let y = minY; y <= maxY; y++) for (let x = minX, i = y * width + minX; x <= maxX; x++, i++) {
    trimSpillWork.boundedVisits++;
    const value = subject[i]!;
    if (!value) continue;
    let keep = 1;
    if (exterior[labels[i]!]) {
      const p = 4 * i;
      const delta = Math.max(Math.abs(data[p]! - m0), Math.abs(data[p + 1]! - m1), Math.abs(data[p + 2]! - m2));
      keep = Math.max(0, (delta - 6) / 8);
    }
    normalized[i] = value * keep / 255;
    if (keep < 1) changed = true;
  }
  const removedHoles = removeEnclosedBackground(source, normalized, stats, { studioJpeg: true });
  if (!changed && !removedHoles) return subject;
  // removeEnclosedBackground only zeroes values, so everything outside the box stays 0.
  const output = new Uint8Array(subject.length);
  for (let y = minY; y <= maxY; y++) for (let x = minX, i = y * width + minX; x <= maxX; x++, i++) {
    trimSpillWork.boundedVisits++;
    output[i] = Math.round(normalized[i]! * 255);
  }
  return output;
}

/** Border-colour islands need a sharp enclosing contour; flat labels and gradual highlights stay opaque. */
export function removeEnclosedBackground(
  source: PixelBuffer, subject: Float32Array, stats: BorderStatistics,
  { studioJpeg = false }: Readonly<{ studioJpeg?: boolean }> = {},
): boolean {
  const { width, height, data } = source;
  const { mean, variance, sigma } = stats;
  let changed = false;
  const candidates = new Uint8Array(subject.length);
  // Studio lettering can leave several almost-white JPEG pixels inside a sharp hole.
  const tolerance = studioJpeg ? 14 : Math.min(6, Math.max(2, sigma * 2));
  const minimumArea = studioJpeg ? Math.max(9, subject.length * 0.0006) : 9;
  const meanTolerance = Math.max(studioJpeg ? 2 : 1.5, sigma * 0.5);
  const extraVariance = studioJpeg ? 8 : 2;
  for (let i = 0; i < subject.length; i += 1) {
    const p = i * 4;
    if (subject[i]! < 0.5 || data[p + 3] !== 255) continue;
    if (Math.abs(data[p]! - mean[0]!) <= tolerance && Math.abs(data[p + 1]! - mean[1]!) <= tolerance
      && Math.abs(data[p + 2]! - mean[2]!) <= tolerance) candidates[i] = 1;
  }
  const queue = new Int32Array(subject.length);
  const sums = new Float64Array(3), squares = new Float64Array(3);
  for (let start = 0; start < candidates.length; start += 1) {
    if (candidates[start] !== 1) continue;
    let head = 0, tail = 1, perimeter = 0, sharp = 0;
    let minX = width, maxX = 0, minY = height, maxY = 0, frame = false;
    queue[0] = start; candidates[start] = 2; sums.fill(0); squares.fill(0);
    while (head < tail) {
      const i = queue[head++]!, x = i % width, y = (i - x) / width, p = i * 4;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) frame = true;
      for (let c = 0; c < 3; c += 1) { const v = data[p + c]!; sums[c] = sums[c]! + v; squares[c] = squares[c]! + v * v; }
      for (let d = 0; d < 4; d += 1) {
        const dx = d === 0 ? -1 : d === 1 ? 1 : 0, dy = d === 2 ? -1 : d === 3 ? 1 : 0;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const j = ny * width + nx;
        if (candidates[j] && candidates[j] !== 3) {
          if (candidates[j] === 1) { candidates[j] = 2; queue[tail++] = j; }
        } else {
          perimeter += 1;
          // Antialiased contours may take five working pixels to reach the surrounding product.
          for (let step = 1; step <= 5; step += 1) {
            const sx = x + dx * step, sy = y + dy * step;
            if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
            const q = (sy * width + sx) * 4;
            const contrast = Math.max(Math.abs(data[q]! - mean[0]!), Math.abs(data[q + 1]! - mean[1]!), Math.abs(data[q + 2]! - mean[2]!));
            if (contrast >= Math.max(24, sigma * 6)) { sharp += 1; break; }
          }
        }
      }
    }
    const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
    if (frame || tail < minimumArea || tail > subject.length * 0.12 || tail / boxArea > 0.9 || !perimeter || sharp / perimeter < 0.9) continue;
    let matches = true;
    for (let c = 0; c < 3; c += 1) {
      const average = sums[c]! / tail, spread = Math.max(0, squares[c]! / tail - average * average);
      if (Math.abs(average - mean[c]!) > meanTolerance || spread > variance[c]! + extraVariance) matches = false;
    }
    if (matches) {
      changed = true;
      for (let n = 0; n < tail; n += 1) { subject[queue[n]!] = 0; candidates[queue[n]!] = 3; }
      // Include only the antialiased fringe of an already-proven hole, never a new colour island.
      let first = 0;
      for (let pass = 0; pass < 2; pass += 1) {
        const end = tail;
        for (let n = first; n < end; n += 1) {
          const i = queue[n]!, x = i % width, y = (i - x) / width;
          for (let d = 0; d < 4; d += 1) {
            const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0), ny = y + (d === 2 ? -1 : d === 3 ? 1 : 0);
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const j = ny * width + nx, p = j * 4;
            if (candidates[j] === 3 || subject[j]! < 0.5 || data[p + 3] !== 255) continue;
            if (Math.max(Math.abs(data[p]! - mean[0]!), Math.abs(data[p + 1]! - mean[1]!), Math.abs(data[p + 2]! - mean[2]!)) > 12) continue;
            subject[j] = 0; candidates[j] = 3; queue[tail++] = j;
          }
        }
        first = end;
      }
    }
  }
  return changed;
}

/** Recover small colour-coherent pieces with a sharp boundary and direct contact with the original subject. */
export function preserveAttachedCutoutParts(source: PixelBuffer, alpha: Uint8Array): Uint8Array {
  const { width, height, data } = source;
  const seen = new Uint8Array(alpha.length);
  const limit = Math.max(64, Math.min(1600, Math.round(alpha.length * 0.001)));
  const queue = new Int32Array(limit + 4);
  let output: Uint8Array | null = null;
  const difference = (a: number, b: number) => Math.max(Math.abs(data[a * 4]! - data[b * 4]!),
    Math.abs(data[a * 4 + 1]! - data[b * 4 + 1]!), Math.abs(data[a * 4 + 2]! - data[b * 4 + 2]!));
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const start = y * width + x;
    if (seen[start] || alpha[start]! >= 128 || data[start * 4 + 3] !== 255) continue;
    if (alpha[start - 1]! < 160 && alpha[start + 1]! < 160 && alpha[start - width]! < 160 && alpha[start + width]! < 160) continue;
    let head = 0, tail = 1, boundary = 0, sharp = 0, contact = 0, rejected = false;
    queue[0] = start; seen[start] = 2;
    while (head < tail && !rejected) {
      const i = queue[head++]!, px = i % width, py = (i - px) / width;
      if (px === 0 || px === width - 1 || py === 0 || py === height - 1) { rejected = true; break; }
      for (let d = 0; d < 4; d += 1) {
        const j = i + (d === 0 ? -1 : d === 1 ? 1 : d === 2 ? -width : width);
        if (alpha[j]! >= 128) { boundary += 1; if (alpha[j]! >= 160) contact += 1; continue; }
        if (difference(start, j) <= 16 && data[j * 4 + 3] === 255) {
          if (seen[j] === 1) { rejected = true; break; }
          if (!seen[j]) {
            seen[j] = 2;
            if (tail >= limit) { rejected = true; break; }
            queue[tail++] = j;
          }
        } else { boundary += 1; if (difference(i, j) >= 32) sharp += 1; }
      }
    }
    for (let n = 0; n < tail; n += 1) seen[queue[n]!] = 1;
    if (rejected || tail < 4 || contact < 2 || contact / boundary < 0.08 || contact / boundary > 0.6 || sharp / (boundary - contact) < 0.8) continue;
    output ??= alpha.slice();
    for (let n = 0; n < tail; n += 1) output[queue[n]!] = 255;
  }
  return output ?? alpha;
}

export interface CutoutDetailMask { readonly width: number; readonly height: number; readonly alpha: Int16Array }

export function cutoutDetailMask(width: number, height: number, before: Uint8Array, after: Uint8Array): CutoutDetailMask | null {
  let alpha: Int16Array | null = null;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] === after[i]) continue;
    alpha ??= new Int16Array(before.length);
    alpha[i] = after[i]! > before[i]! ? after[i]! : after[i]! - 255;
  }
  return alpha ? { width, height, alpha } : null;
}

/** Apply only recovered details over the original full-size refinement; untouched contours remain byte-identical. */
export function applyCutoutDetailMask(output: Uint8Array, width: number, height: number, detail: CutoutDetailMask): void {
  const { width: gw, height: gh, alpha } = detail;
  if (output.length !== width * height || alpha.length !== gw * gh || gw < 1 || gh < 1) throw new Error('Invalid cutout detail mask');
  const sx = width / gw, sy = height / gh;
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) / sy - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    for (let cx = 0; cx < gw; cx += 1) {
      const x1 = Math.min(gw - 1, cx + 1);
      const a = alpha[y0 * gw + cx]!, b = alpha[y0 * gw + x1]!, c = alpha[y1 * gw + cx]!, d = alpha[y1 * gw + x1]!;
      if (a === 0 && b === 0 && c === 0 && d === 0) continue;
      const start = cx === 0 ? 0 : Math.max(0, Math.ceil((cx + 0.5) * sx - 0.5));
      const end = cx === gw - 1 ? width : Math.min(width, Math.ceil((cx + 1.5) * sx - 0.5));
      for (let x = start; x < end; x += 1) {
        const fx = Math.max(0, Math.min(1, (x + 0.5) / sx - 0.5 - cx));
        const add = (Math.max(0, a) * (1 - fx) + Math.max(0, b) * fx) * (1 - fy)
          + (Math.max(0, c) * (1 - fx) + Math.max(0, d) * fx) * fy;
        const remove = (Math.max(0, -a) * (1 - fx) + Math.max(0, -b) * fx) * (1 - fy)
          + (Math.max(0, -c) * (1 - fx) + Math.max(0, -d) * fx) * fy;
        const i = y * width + x;
        output[i] = Math.round(Math.min(255 - remove, Math.max(output[i]!, add)));
      }
    }
  }
}
