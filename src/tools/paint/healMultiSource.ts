/**
 * Multi-source patch composition and fine phase alignment for Healing Brush and Spot Healing.
 *
 * When a single sampled patch cannot match all sides of the spot's surroundings (a skin gradient,
 * a wood plank seam, a curved edge, a fabric weave transition), this chooses from multiple
 * spatially distinct clean donor patches by angular rim fit, places the internal stitch along
 * the lowest-error pixel path (keeping 100% crisp photo pixels with zero blending blur), and
 * solves a single linear-light Poisson membrane that closes both the outer border and internal
 * stitches at once.
 */
import { srgbToLinearChannel } from '@/lib/color/color';
import { healRegion } from './heal';
import { solveByteHealMembrane } from './healMembraneMultigrid';
import type { SpotHealImage } from './spotHeal';

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const ENCODE_THRESHOLDS = Float64Array.from({ length: 255 }, (_, i) => srgbToLinearChannel((i + 0.5) / 255));
const ENCODE_LUT_SIZE = 4096;
let encodeLutCache: Uint8Array | null = null;

function encodeLinear(linear: number): number {
  if (linear <= 0) return 0;
  if (linear >= 1) return 255;
  if (!encodeLutCache) {
    const lut = new Uint8Array(ENCODE_LUT_SIZE + 1);
    let k = 0;
    for (let i = 0; i <= ENCODE_LUT_SIZE; i += 1) {
      const v = i / ENCODE_LUT_SIZE;
      while (k < 255 && v >= ENCODE_THRESHOLDS[k]!) k += 1;
      lut[i] = k;
    }
    encodeLutCache = lut;
  }
  const lo = encodeLutCache[(linear * ENCODE_LUT_SIZE) | 0]!;
  return lo < 255 && linear >= ENCODE_THRESHOLDS[lo]! ? lo + 1 : lo;
}

const SECTORS = 16;
/** Multi-source must beat the best single source's rim mismatch by at least this share to stitch. */
const MULTI_WIN_RATIO = 0.68;
/** Minimum share of rim sectors a second donor must win so we never paste a tiny noisy island. */
const MIN_SECTOR_SHARE = 4;

export interface ComposedHealDonor {
  readonly donor: Uint8ClampedArray;
  readonly stitched: boolean;
  /** Interleaved linear-light×255 right-hand-side push across internal seams (undefined when single-source). */
  readonly seamPush?: Float32Array;
}

/**
 * Composes one crisp RGBA donor from 1..4 spatially distinct source buffers aligned to `destination`.
 * Every interior pixel is copied verbatim from a single source (preserving grain and sharpness),
 * and `seamPush` carries the internal lighting step across any stitch into the Poisson membrane.
 */
export function composeMultiSourceDonor(
  sources: readonly ArrayLike<number>[],
  destination: ArrayLike<number>,
  holes: Uint8Array,
  width: number,
  height: number,
): ComposedHealDonor {
  const first = sources[0]!;
  if (sources.length <= 1 || width < 9 || height < 9) {
    return { donor: Uint8ClampedArray.from(first), stitched: false };
  }

  // Locate hole centre and immediate opaque rim pixels.
  let sumX = 0, sumY = 0, holeCount = 0;
  const rim: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      if (holes[p]) {
        sumX += x; sumY += y; holeCount += 1;
        continue;
      }
      if ((destination[p * 4 + 3] ?? 0) === 0) continue;
      if (holes[p - 1] || holes[p + 1] || holes[p - width] || holes[p + width]) rim.push(p);
    }
  }
  if (holeCount < 24 || rim.length < 16) {
    return { donor: Uint8ClampedArray.from(first), stitched: false };
  }
  const cx = sumX / holeCount;
  const cy = sumY / holeCount;
  const count = Math.min(4, sources.length);
  const shifts: [number, number, number][] = [];
  const sectorCost = Array.from({ length: count }, () => new Float64Array(SECTORS));
  const sectorCount = new Uint32Array(SECTORS);
  const rimSector = new Uint8Array(rim.length);

  for (let i = 0; i < rim.length; i += 1) {
    const p = rim[i]!;
    const angle = Math.atan2(Math.floor(p / width) - cy, (p % width) - cx);
    const sec = Math.floor(((angle + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
    rimSector[i] = sec;
    sectorCount[sec] = sectorCount[sec]! + 1;
  }

  // Per-sector mean tone shift and lighting-invariant + gradient fit per source.
  // Evaluating each source's tone shift per sector avoids cross-edge bias (e.g. bright side vs dark side).
  const row = width * 4;
  const secSr = Array.from({ length: count }, () => new Float64Array(SECTORS));
  const secSg = Array.from({ length: count }, () => new Float64Array(SECTORS));
  const secSb = Array.from({ length: count }, () => new Float64Array(SECTORS));
  for (let k = 0; k < count; k += 1) {
    const src = sources[k]!;
    const srArr = secSr[k]!, sgArr = secSg[k]!, sbArr = secSb[k]!;
    for (let i = 0; i < rim.length; i += 1) {
      const o = rim[i]! * 4;
      const sec = rimSector[i]!;
      srArr[sec] = srArr[sec]! + (destination[o] ?? 0) - (src[o] ?? 0);
      sgArr[sec] = sgArr[sec]! + (destination[o + 1] ?? 0) - (src[o + 1] ?? 0);
      sbArr[sec] = sbArr[sec]! + (destination[o + 2] ?? 0) - (src[o + 2] ?? 0);
    }
    const costs = sectorCost[k]!;
    for (let i = 0; i < rim.length; i += 1) {
      const p = rim[i]!;
      const o = p * 4;
      const sec = rimSector[i]!;
      const nSec = sectorCount[sec]!;
      const mr = Math.max(-70, Math.min(70, srArr[sec]! / nSec));
      const mg = Math.max(-70, Math.min(70, sgArr[sec]! / nSec));
      const mb = Math.max(-70, Math.min(70, sbArr[sec]! / nSec));
      const dr = (destination[o] ?? 0) - (src[o] ?? 0) - mr;
      const dg = (destination[o + 1] ?? 0) - (src[o + 1] ?? 0) - mg;
      const db = (destination[o + 2] ?? 0) - (src[o + 2] ?? 0) - mb;
      const stepX = !holes[p + 1] ? 4 : !holes[p - 1] ? -4 : 0;
      const stepY = !holes[p + width] ? row : !holes[p - width] ? -row : 0;
      let grad = 0;
      for (let c = 0; c < 3; c += 1) {
        const dt = (destination[o + c] ?? 0), st = (src[o + c] ?? 0);
        if (stepX !== 0) {
          const tdx = dt - (destination[o + stepX + c] ?? dt), sdx = st - (src[o + stepX + c] ?? st);
          grad += (tdx - sdx) ** 2;
        }
        if (stepY !== 0) {
          const tdy = dt - (destination[o + stepY + c] ?? dt), sdy = st - (src[o + stepY + c] ?? st);
          grad += (tdy - sdy) ** 2;
        }
      }
      const shiftPen = (mr * mr + mg * mg + mb * mb) * 0.18;
      costs[sec] = costs[sec]! + dr * dr + dg * dg + db * db + grad * 2.2 + shiftPen;
    }
  }

  // Smooth sector costs circularly so source regions are coherent contiguous sectors.
  const smooth = sectorCost.map((costs) => {
    const out = new Float64Array(SECTORS);
    for (let s = 0; s < SECTORS; s += 1) {
      const prev = (s + SECTORS - 1) % SECTORS;
      const next = (s + 1) % SECTORS;
      const wPrev = sectorCount[prev]!, wCur = sectorCount[s]!, wNext = sectorCount[next]!;
      const denom = wPrev * 0.25 + wCur * 0.5 + wNext * 0.25;
      out[s] = denom > 0 ? (costs[prev]! * 0.25 + costs[s]! * 0.5 + costs[next]! * 0.25) / denom : 0;
    }
    return out;
  });

  const sectorWinner = new Uint8Array(SECTORS);
  const winsBySource = new Uint8Array(count);
  let singleTotal = 0;
  let multiTotal = 0;
  for (let s = 0; s < SECTORS; s += 1) {
    if (sectorCount[s] === 0) continue;
    let bestK = 0;
    let bestC = smooth[0]![s]!;
    for (let k = 1; k < count; k += 1) {
      if (smooth[k]![s]! < bestC) { bestC = smooth[k]![s]!; bestK = k; }
    }
    sectorWinner[s] = bestK;
    winsBySource[bestK] = winsBySource[bestK]! + 1;
    singleTotal += smooth[0]![s]! * sectorCount[s]!;
    multiTotal += bestC * sectorCount[s]!;
  }
  const activeSources = winsBySource.filter((n) => n >= MIN_SECTOR_SHARE).length;
  if (activeSources < 2 || multiTotal >= singleTotal * MULTI_WIN_RATIO) {
    return { donor: Uint8ClampedArray.from(first), stitched: false };
  }
  // Reassign minor sectors (< MIN_SECTOR_SHARE) to their best major winner to avoid noisy islands.
  for (let s = 0; s < SECTORS; s += 1) {
    if (winsBySource[sectorWinner[s]!]! >= MIN_SECTOR_SHARE) continue;
    let bestK = 0;
    let bestC = Infinity;
    for (let k = 0; k < count; k += 1) {
      if (winsBySource[k]! >= MIN_SECTOR_SHARE && smooth[k]![s]! < bestC) {
        bestC = smooth[k]![s]!; bestK = k;
      }
    }
    sectorWinner[s] = bestK;
  }
  // Compute each active source's mean tone shift over the rim sectors it actually won.
  for (let k = 0; k < count; k += 1) {
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let s = 0; s < SECTORS; s += 1) {
      if (sectorWinner[s] !== k || sectorCount[s] === 0) continue;
      sr += secSr[k]![s]!; sg += secSg[k]![s]!; sb += secSb[k]![s]!; n += sectorCount[s]!;
    }
    shifts.push(n > 0 ? [Math.max(-70, Math.min(70, sr / n)), Math.max(-70, Math.min(70, sg / n)), Math.max(-70, Math.min(70, sb / n))] : [0, 0, 0]);
  }

  // Assign each pixel its initial source label by sector around hole centre.
  const total = width * height;
  const label = new Uint8Array(total);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const angle = Math.atan2(y - cy, x - cx);
      const sec = Math.floor(((angle + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
      label[y * width + x] = sectorWinner[sec]!;
    }
  }

  // Minimum-error seam relaxation (2 ICM passes along internal boundaries): snakes seams through quiet pixels.
  const seamMismatch = (p: number, a: number, b: number): number => {
    const sa = sources[a]!, sb = sources[b]!;
    const [ar, ag, ab] = shifts[a]!, [br, bg, bb] = shifts[b]!;
    const o = p * 4;
    const dr = ((sa[o] ?? 0) + ar) - ((sb[o] ?? 0) + br);
    const dg = ((sa[o + 1] ?? 0) + ag) - ((sb[o + 1] ?? 0) + bg);
    const db = ((sa[o + 2] ?? 0) + ab) - ((sb[o + 2] ?? 0) + bb);
    return dr * dr + dg * dg + db * db;
  };
  const neighbors = [-1, 1, -width, width];
  for (let pass = 0; pass < 2; pass += 1) {
    const rev = pass === 1;
    for (let y = rev ? height - 2 : 1; rev ? y >= 1 : y < height - 1; y += rev ? -1 : 1) {
      for (let x = rev ? width - 2 : 1; rev ? x >= 1 : x < width - 1; x += rev ? -1 : 1) {
        const p = y * width + x;
        if (!holes[p]) continue;
        // Keep pixels touching the known rim pinned to their rim sector's winner.
        if (!holes[p - 1] || !holes[p + 1] || !holes[p - width] || !holes[p + width]) continue;
        const cur = label[p]!;
        let alt = cur;
        for (const step of neighbors) {
          if (label[p + step]! !== cur) { alt = label[p + step]!; break; }
        }
        if (alt === cur) continue;
        let costCur = 0, costAlt = 0;
        for (const step of neighbors) {
          const q = p + step;
          const nLab = label[q]!;
          if (nLab !== cur) costCur += seamMismatch(p, cur, nLab) + seamMismatch(q, cur, nLab);
          if (nLab !== alt) costAlt += seamMismatch(p, alt, nLab) + seamMismatch(q, alt, nLab);
        }
        if (costAlt < costCur * 0.92) label[p] = alt;
      }
    }
  }

  // Assemble crisp donor buffer and compute linear-light Poisson seam push across internal stitches.
  const donor = new Uint8ClampedArray(total * 4);
  for (let p = 0; p < total; p += 1) {
    const src = sources[label[p]!]!;
    const o = p * 4;
    donor[o] = src[o] ?? 0;
    donor[o + 1] = src[o + 1] ?? 0;
    donor[o + 2] = src[o + 2] ?? 0;
    donor[o + 3] = src[o + 3] ?? 255;
  }

  const seamPush = new Float32Array(total * 3);
  let hasSeam = false;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      if (!holes[p]) continue;
      const lp = label[p]!;
      const sp = sources[lp]!;
      for (const step of [1, width] as const) {
        const q = p + step;
        if (!holes[q] || label[q] === lp) continue;
        hasSeam = true;
        const sq = sources[label[q]!]!;
        const op = p * 4, oq = q * 4;
        for (let c = 0; c < 3; c += 1) {
          // Desired gradient across the seam is the mean of both sources' own gradients there.
          const here = LINEAR[sp[op + c] ?? 0]!;
          const there = LINEAR[sq[oq + c] ?? 0]!;
          const gradP = LINEAR[sp[oq + c] ?? 0]! - here;
          const gradQ = there - LINEAR[sq[op + c] ?? 0]!;
          const wanted = (gradP + gradQ) * 0.5;
          const missing = Math.max(-0.25, Math.min(0.25, wanted - (there - here))) * 255;
          seamPush[p * 3 + c] = seamPush[p * 3 + c]! - missing;
          seamPush[q * 3 + c] = seamPush[q * 3 + c]! + missing;
        }
      }
    }
  }
  return { donor, stitched: hasSeam, seamPush: hasSeam ? seamPush : undefined };
}

/**
 * Heals a composed donor into `destination` in linear light, closing both the outer border
 * and any internal multi-source stitch seams in one multigrid Poisson solve.
 */
export function healComposedDonor(
  composed: ComposedHealDonor,
  destination: ArrayLike<number>,
  holes: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  if (!composed.stitched || !composed.seamPush) {
    return healRegion(composed.donor, destination, holes, width, height, { linearLight: true, multigrid: true });
  }
  const total = width * height;
  const output = Uint8ClampedArray.from(composed.donor);
  const free = new Uint8Array(total);
  const values = new Float64Array(total * 3);
  const mean = [0, 0, 0];
  let visible = 0;
  for (let i = 0; i < total; i += 1) {
    if (holes[i] || (destination[i * 4 + 3] ?? 0) === 0) {
      free[i] = 1;
      continue;
    }
    visible += 1;
    for (let c = 0; c < 3; c += 1) {
      const correction = 255 * ((LINEAR[destination[i * 4 + c] ?? 0] ?? 0) - (LINEAR[composed.donor[i * 4 + c] ?? 0] ?? 0));
      values[i * 3 + c] = correction;
      mean[c] = (mean[c] ?? 0) + correction;
    }
  }
  if (!visible) return output;
  for (let i = 0; i < total; i += 1) {
    if (free[i]) for (let c = 0; c < 3; c += 1) values[i * 3 + c] = (mean[c] ?? 0) / visible;
  }
  solveByteHealMembrane(values, free, width, height, undefined, composed.seamPush);
  for (let i = 0; i < total; i += 1) {
    if (!holes[i]) continue;
    for (let c = 0; c < 3; c += 1) {
      output[i * 4 + c] = encodeLinear((LINEAR[composed.donor[i * 4 + c] ?? 0] ?? 0) + values[i * 3 + c]! / 255);
    }
  }
  return output;
}

/** Composes multiple spatially distinct donors when available and heals into `rim`, returning healed bytes and the effective donor. */
export function healDabDonors(
  primary: ArrayLike<number>,
  extras: readonly ArrayLike<number>[],
  rim: ArrayLike<number>,
  holes: Uint8Array,
  width: number,
  height: number,
): { readonly healed: Uint8ClampedArray; readonly donor: ArrayLike<number> } {
  if (extras.length === 0) {
    return { healed: healRegion(primary, rim, holes, width, height, { linearLight: true, multigrid: true }), donor: primary };
  }
  const composed = composeMultiSourceDonor([primary, ...extras], rim, holes, width, height);
  return { healed: healComposedDonor(composed, rim, holes, width, height), donor: composed.donor };
}

/**
 * Bounded ±`maxShift` pixel alignment around a user-chosen Healing Brush source so edges, creases,
 * wood planks and fabric weaves snap cleanly into phase with the destination border.
 * Returns `{ dx: 0, dy: 0 }` unless a shift is 100% opaque and improves the rim fit by >= 12%.
 */
export function microAlignSampledSource(
  targetPatch: SpotHealImage,
  sourceWindow: SpotHealImage,
  pad: number,
  radius: number,
  maxShift = 3,
): { readonly dx: number; readonly dy: number } {
  const { width: tw, height: th, data: td } = targetPatch;
  const { width: sw, height: sh, data: sd } = sourceWindow;
  const limit = Math.min(maxShift, pad);
  if (limit < 1 || sw < tw + limit * 2 || sh < th + limit * 2) return { dx: 0, dy: 0 };

  const cx = (tw - 1) * 0.5;
  const cy = (th - 1) * 0.5;
  const rInner = Math.max(1, radius - 0.5);
  const stride = Math.max(1, Math.ceil(tw / 28));
  const rimPts: number[] = [];
  for (let y = 1; y < th - 1; y += stride) {
    for (let x = 1; x < tw - 1; x += stride) {
      if (Math.hypot(x - cx, y - cy) <= rInner) continue;
      if ((td[(y * tw + x) * 4 + 3] ?? 0) !== 255) continue;
      rimPts.push(y * tw + x);
    }
  }
  if (rimPts.length < 10) return { dx: 0, dy: 0 };

  const tRow = tw * 4;
  const sRow = sw * 4;
  const scoreShift = (dx: number, dy: number): number => {
    const ox = pad + dx;
    const oy = pad + dy;
    let sum = 0, sumDr = 0, sumDg = 0, sumDb = 0, grad = 0;
    for (let i = 0; i < rimPts.length; i += 1) {
      const p = rimPts[i]!;
      const x = p % tw;
      const y = (p - x) / tw;
      const to = p * 4;
      const so = ((y + oy) * sw + (x + ox)) * 4;
      if ((sd[so + 3] ?? 0) !== 255) return Infinity;
      const dr = (td[to] ?? 0) - (sd[so] ?? 0);
      const dg = (td[to + 1] ?? 0) - (sd[so + 1] ?? 0);
      const db = (td[to + 2] ?? 0) - (sd[so + 2] ?? 0);
      sum += dr * dr + dg * dg + db * db;
      sumDr += dr; sumDg += dg; sumDb += db;
      for (let c = 0; c < 3; c += 1) {
        const tv = td[to + c] ?? 0, sv = sd[so + c] ?? 0;
        const tdx = tv - (td[to + 4 + c] ?? tv), sdx = sv - (sd[so + 4 + c] ?? sv);
        const tdy = tv - (td[to + tRow + c] ?? tv), sdy = sv - (sd[so + sRow + c] ?? sv);
        grad += (tdx - sdx) ** 2 + (tdy - sdy) ** 2;
      }
    }
    const n = rimPts.length;
    const meanSq = (sumDr * sumDr + sumDg * sumDg + sumDb * sumDb) / (n * n);
    return Math.max(0, sum / n - meanSq) + Math.min(meanSq, 900) * 0.35 + (grad / n) * 2.4;
  };

  const base = scoreShift(0, 0);
  if (!Number.isFinite(base) || base < 80) return { dx: 0, dy: 0 };

  let bestX = 0, bestY = 0, best = base;
  for (let dy = -limit; dy <= limit; dy += 1) {
    for (let dx = -limit; dx <= limit; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const s = scoreShift(dx, dy);
      if (s < best) { best = s; bestX = dx; bestY = dy; }
    }
  }
  if (best >= base * 0.75) return { dx: 0, dy: 0 };
  // Verify full shifted rectangle is opaque.
  for (let y = 0; y < th; y += 1) {
    const rowOff = ((y + pad + bestY) * sw + pad + bestX) * 4;
    for (let x = 0; x < tw; x += 1) {
      if ((sd[rowOff + x * 4 + 3] ?? 0) !== 255) return { dx: 0, dy: 0 };
    }
  }
  return { dx: bestX, dy: bestY };
}
