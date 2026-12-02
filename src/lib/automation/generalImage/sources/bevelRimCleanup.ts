import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

const MIN_SOLID_MARK_AREA = 400;
const MIN_CORE_AREA = 150;
const MIN_CORE_FRACTION = 0.2;
const MIN_MARK_CONTRAST = 20;
const MAX_PROBE_DIST = 10;
const CLEAN_MIN_DIST = 5;
const MIN_SIDE_INNER = 16;
const MIN_SIDE_CLEAN = 32;
const MAX_RIM_RADIUS = 3;

function lumaAt(data: Uint8Array, offset: number): number {
  return 0.2126 * data[offset]! + 0.7152 * data[offset + 1]! + 0.0722 * data[offset + 2]!;
}

function percentileChannel(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)))] ?? 0;
}

/**
 * Detects a tight-mask physical bevel or drop-shadow rim (2–3 px) around a solid opaque
 * sticker/plate on an open removal matte. Returns an expanded binary alpha strictly within
 * `alpha | band` only when opposing sides both show a steep contour-normal gradient at
 * distance 1–2 that decays back to the clean surround by distance 4; otherwise returns null
 * so clean shams, thin strokes, loose masks, and one-sided neighbours stay byte-identical.
 */
export function detectOpenBevelRim(
  crop: RgbCrop,
  alpha: Uint8Array,
  band: Uint8Array,
): Uint8Array | null {
  const { width, height, data } = crop;
  const n = width * height;
  if (width < 24 || height < 24 || alpha.length !== n || band.length !== n) return null;

  let area = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i]! >= 128 && data[i * 4 + 3] === 255) area++;
  }
  if (area < MIN_SOLID_MARK_AREA) return null;

  // Compute 4-connected inward distance (to identify solid opaque interior) and outward distance
  // up to MAX_PROBE_DIST along with each exterior pixel's nearest interior anchor.
  const distIn = new Int16Array(n).fill(-1);
  const distOut = new Int16Array(n).fill(-1);
  const anchor = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);

  // Inward BFS from exterior boundary (stops at depth 3).
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i]! < 128) {
      distIn[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const i = queue[head++]!;
    const d = distIn[i]!;
    if (d >= 3) continue;
    const x = i % width;
    const y = (i - x) / width;
    const next = d + 1;
    if (x > 0 && distIn[i - 1] === -1) { distIn[i - 1] = next; queue[tail++] = i - 1; }
    if (x + 1 < width && distIn[i + 1] === -1) { distIn[i + 1] = next; queue[tail++] = i + 1; }
    if (y > 0 && distIn[i - width] === -1) { distIn[i - width] = next; queue[tail++] = i - width; }
    if (y + 1 < height && distIn[i + width] === -1) { distIn[i + width] = next; queue[tail++] = i + width; }
  }

  // Outward BFS from interior mask up to MAX_PROBE_DIST.
  head = 0;
  tail = 0;
  const coreR: number[] = [];
  const coreG: number[] = [];
  const coreB: number[] = [];
  for (let i = 0; i < n; i++) {
    if (alpha[i]! >= 128) {
      distOut[i] = 0;
      anchor[i] = i;
      queue[tail++] = i;
      if ((distIn[i] === -1 || distIn[i]! >= 3) && data[i * 4 + 3] === 255) {
        const p = i * 4;
        coreR.push(data[p]!);
        coreG.push(data[p + 1]!);
        coreB.push(data[p + 2]!);
      }
    }
  }
  if (coreR.length < Math.max(MIN_CORE_AREA, Math.floor(area * MIN_CORE_FRACTION))) return null;

  while (head < tail) {
    const i = queue[head++]!;
    const d = distOut[i]!;
    if (d >= MAX_PROBE_DIST) continue;
    const x = i % width;
    const y = (i - x) / width;
    const src = anchor[i]!;
    const next = d + 1;
    if (x > 0 && distOut[i - 1] === -1) { distOut[i - 1] = next; anchor[i - 1] = src; queue[tail++] = i - 1; }
    if (x + 1 < width && distOut[i + 1] === -1) { distOut[i + 1] = next; anchor[i + 1] = src; queue[tail++] = i + 1; }
    if (y > 0 && distOut[i - width] === -1) { distOut[i - width] = next; anchor[i - width] = src; queue[tail++] = i - width; }
    if (y + 1 < height && distOut[i + width] === -1) { distOut[i + width] = next; anchor[i + width] = src; queue[tail++] = i + width; }
  }

  // Require the solid interior to contrast with the clean outer surround (rejects clean shams).
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = distOut[i]!;
    if (d >= CLEAN_MIN_DIST && d <= MAX_PROBE_DIST && data[i * 4 + 3] === 255) {
      const p = i * 4;
      bgR.push(data[p]!);
      bgG.push(data[p + 1]!);
      bgB.push(data[p + 2]!);
    }
  }
  if (bgR.length < 64) return null;
  coreR.sort((a, b) => a - b);
  coreG.sort((a, b) => a - b);
  coreB.sort((a, b) => a - b);
  bgR.sort((a, b) => a - b);
  bgG.sort((a, b) => a - b);
  bgB.sort((a, b) => a - b);
  const medCoreR = percentileChannel(coreR, 0.5);
  const medCoreG = percentileChannel(coreG, 0.5);
  const medCoreB = percentileChannel(coreB, 0.5);
  const medBgR = percentileChannel(bgR, 0.5);
  const medBgG = percentileChannel(bgG, 0.5);
  const medBgB = percentileChannel(bgB, 0.5);
  const bgLoR = percentileChannel(bgR, 0.15) - 18;
  const bgHiR = percentileChannel(bgR, 0.85) + 18;
  const bgLoG = percentileChannel(bgG, 0.15) - 18;
  const bgHiG = percentileChannel(bgG, 0.85) + 18;
  const bgLoB = percentileChannel(bgB, 0.15) - 18;
  const bgHiB = percentileChannel(bgB, 0.85) + 18;
  const markContrast = Math.max(
    Math.abs(medCoreR - medBgR),
    Math.abs(medCoreG - medBgG),
    Math.abs(medCoreB - medBgB),
  );
  if (markContrast < MIN_MARK_CONTRAST) return null;

  // Measure radial contour-normal luma gradient by side: 0=TOP, 1=BOT, 2=LEFT, 3=RIGHT.
  // Bins 0..4 hold d=1..4 plus bin 4 = clean baseline (d=5..10).
  const sideSum = new Float64Array(4 * 5);
  const sideCount = new Int32Array(4 * 5);

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const d = distOut[i]!;
      if (d < 1 || d > MAX_PROBE_DIST || data[i * 4 + 3] !== 255) continue;
      if (data[(i - 1) * 4 + 3] !== 255 || data[(i + 1) * 4 + 3] !== 255
        || data[(i - width) * 4 + 3] !== 255 || data[(i + width) * 4 + 3] !== 255) continue;

      const src = anchor[i]!;
      const sx = src % width;
      const sy = (src - sx) / width;
      const dx = x - sx;
      const dy = y - sy;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const ux = dx / len;
      const uy = dy / len;

      // 3x3 Sobel gradient divided by 8.
      const tl = lumaAt(data, (i - width - 1) * 4);
      const tc = lumaAt(data, (i - width) * 4);
      const tr = lumaAt(data, (i - width + 1) * 4);
      const ml = lumaAt(data, (i - 1) * 4);
      const mr = lumaAt(data, (i + 1) * 4);
      const bl = lumaAt(data, (i + width - 1) * 4);
      const bc = lumaAt(data, (i + width) * 4);
      const br = lumaAt(data, (i + width + 1) * 4);
      const gx = (-tl + tr - 2 * ml + 2 * mr - bl + br) * 0.125;
      const gy = (-tl - 2 * tc - tr + bl + 2 * bc + br) * 0.125;
      const gn = Math.abs(gx * ux + gy * uy);

      const bin = d <= 4 ? d - 1 : 4;
      if (uy < -0.5) { sideSum[0 * 5 + bin]! += gn; sideCount[0 * 5 + bin]!++; }
      else if (uy > 0.5) { sideSum[1 * 5 + bin]! += gn; sideCount[1 * 5 + bin]!++; }
      if (ux < -0.5) { sideSum[2 * 5 + bin]! += gn; sideCount[2 * 5 + bin]!++; }
      else if (ux > 0.5) { sideSum[3 * 5 + bin]! += gn; sideCount[3 * 5 + bin]!++; }
    }
  }

  const sideRadius = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) {
    const baseN = sideCount[s * 5 + 4]!;
    const n1 = sideCount[s * 5 + 0]!;
    const n2 = sideCount[s * 5 + 1]!;
    const n4 = sideCount[s * 5 + 3]!;
    if (baseN < MIN_SIDE_CLEAN || n1 < MIN_SIDE_INNER || n2 < MIN_SIDE_INNER || n4 < MIN_SIDE_INNER) continue;
    const base = sideSum[s * 5 + 4]! / baseN;
    const m1 = sideSum[s * 5 + 0]! / n1;
    const m2 = sideSum[s * 5 + 1]! / n2;
    const m3 = sideCount[s * 5 + 2]! > 0 ? sideSum[s * 5 + 2]! / sideCount[s * 5 + 2]! : base;
    const m4 = sideSum[s * 5 + 3]! / n4;
    if (m1 > Math.max(base * 2.2, base + 8)
      && m2 > Math.max(base * 1.5, base + 4)
      && m4 <= Math.max(base * 1.4, base + 3.5)) {
      sideRadius[s] = m3 > Math.max(base * 1.4, base + 2) ? MAX_RIM_RADIUS : 2;
    }
  }

  const verticalPair = sideRadius[0]! > 0 && sideRadius[1]! > 0;
  const horizontalPair = sideRadius[2]! > 0 && sideRadius[3]! > 0;
  if (!verticalPair && !horizontalPair) return null;

  const radius = Math.min(
    MAX_RIM_RADIUS,
    Math.max(
      verticalPair ? Math.max(sideRadius[0]!, sideRadius[1]!) : 0,
      horizontalPair ? Math.max(sideRadius[2]!, sideRadius[3]!) : 0,
    ),
  );

  const expanded = new Uint8Array(n);
  let added = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i]! >= 128) {
      expanded[i] = 255;
      continue;
    }
    const d = distOut[i]!;
    if (d < 1 || d > radius + 1 || !band[i] || data[i * 4 + 3] !== 255) continue;

    // Require Euclidean distance <= radius + 0.25 so rounded corners stay smooth, and guard
    // against absorbing a touching external object/seam that continues past the rim.
    const src = anchor[i]!;
    const x = i % width;
    const y = (i - x) / width;
    const sx = src % width;
    const sy = (src - sx) / width;
    const dx = x - sx;
    const dy = y - sy;
    const len = Math.hypot(dx, dy);
    if (len > radius + 0.25) continue;
    if (len >= 1e-6) {
      const step = radius + 2 - len;
      const ox = Math.round(x + (dx / len) * step);
      const oy = Math.round(y + (dy / len) * step);
      if (ox >= 0 && ox < width && oy >= 0 && oy < height) {
        const op = (oy * width + ox) * 4;
        if (data[op + 3] === 255) {
          const p = i * 4;
          const pr = data[p]!, pg = data[p + 1]!, pb = data[p + 2]!;
          const or = data[op]!, og = data[op + 1]!, ob = data[op + 2]!;
          const pixOutsideBg = pr < bgLoR || pr > bgHiR || pg < bgLoG || pg > bgHiG || pb < bgLoB || pb > bgHiB;
          const outOutsideBg = or < bgLoR || or > bgHiR || og < bgLoG || og > bgHiG || ob < bgLoB || ob > bgHiB;
          const diffPixOut = Math.max(Math.abs(pr - or), Math.abs(pg - og), Math.abs(pb - ob));
          if (pixOutsideBg && outOutsideBg && diffPixOut <= 10) continue;
        }
      }
    }

    expanded[i] = 255;
    added++;
  }

  return added > 0 ? expanded : null;
}
