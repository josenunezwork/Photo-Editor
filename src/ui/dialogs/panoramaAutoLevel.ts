import { downsampleRgbaBox } from '@/lib/text/changeWords/boxDownsample';
import { proposeStraighten } from '@/tools/autoStraighten';
import { agreeing, mean, photoLines, proposeSureStraightenFromLines, total, witnesses, type PhotoLine } from '@/tools/sureStraighten';

const MAX_AREA_PIXELS = 250_000;
const MAX_HOUGH_PIXELS = 120_000;
const MAX_ACCEPTED_DEG = 4.25;
const MAX_SURE_CLAMP_DEG = 3.5;
const MAX_PROP_CLAMP_DEG = 3.1;
const MIN_APPLY_DEG = 0.35;
const DEG = Math.PI / 180;

/**
 * Checks via 3-bin Hough line projection at `+lean` vs `-lean` over a single precomputed Sobel edge list that edges
 * supporting `angleRad` on `axis` span a wide part of the panorama and clearly beat the mirror slope `-angleRad`
 * (rejecting symmetric tapered candles/vases while tolerating staircase Sobel quantization along 1..2 deg edges).
 */
function hasBroadAsymmetricSupport(
  sample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  angleRad: number,
  axis: 'vertical' | 'horizontal',
  confidence: number,
): boolean {
  const { width: w, height: h, data } = sample;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    gray[i] = (0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!) * (data[p + 3]! / 255);
  }
  const yStart = axis === 'horizontal' ? Math.max(2, Math.floor(h * 0.14)) : 2;
  const yEnd = axis === 'horizontal' ? Math.min(h - 2, Math.ceil(h * 0.84)) : h - 2;

  // Extract Sobel edge pixels once so scoring `+lean` and `-lean` does not recompute gradients or square roots.
  const ex: number[] = [];
  const ey: number[] = [];
  const enx: number[] = [];
  const eny: number[] = [];
  const ew: number[] = [];
  for (let y = yStart; y < yEnd; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const i = row + x;
      const gx = -gray[i - w - 1]! + gray[i - w + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + w - 1]! + gray[i + w + 1]!;
      const gy = -gray[i - w - 1]! - 2 * gray[i - w]! - gray[i - w + 1]! + gray[i + w - 1]! + 2 * gray[i + w]! + gray[i + w + 1]!;
      const magSq = gx * gx + gy * gy;
      if (magSq < 4900) continue;
      const mag = Math.sqrt(magSq);
      ex.push(x);
      ey.push(y);
      enx.push(gx / mag);
      eny.push(gy / mag);
      ew.push(Math.min(100, mag));
    }
  }
  const edgeCount = ex.length;
  if (edgeCount === 0) return false;

  const lean = -angleRad;
  const radius = Math.ceil(Math.hypot(w, h));
  const bins = radius * 2 + 1;
  const votes = new Float32Array(bins);
  const binMinX = new Int32Array(bins);
  const binMaxX = new Int32Array(bins);

  const scoreAngle = (ang: number) => {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    votes.fill(0);
    binMinX.fill(w);
    binMaxX.fill(-1);
    for (let k = 0; k < edgeCount; k += 1) {
      const nx = enx[k]!;
      const ny = eny[k]!;
      const aligned = axis === 'vertical' ? Math.abs(nx * c + ny * s) > 0.96 : Math.abs(-nx * s + ny * c) > 0.96;
      if (!aligned) continue;
      const x = ex[k]!;
      const y = ey[k]!;
      const proj = axis === 'vertical' ? x * c + y * s : -x * s + y * c;
      const bin = Math.round(proj) + radius;
      if (bin < 1 || bin >= bins - 1) continue;
      votes[bin] = votes[bin]! + ew[k]!;
      if (x < binMinX[bin]!) binMinX[bin] = x;
      if (x > binMaxX[bin]!) binMaxX[bin] = x;
    }
    const picked: number[] = [];
    let sum = 0;
    let minX = w;
    let maxX = -1;
    for (let line = 0; line < 3; line += 1) {
      let bestBin = -1;
      let bestVal = 0;
      for (let b = 1; b < bins - 1; b += 1) {
        if (picked.some((p) => Math.abs(p - b) < 8)) continue;
        const v = votes[b - 1]! + votes[b]! + votes[b + 1]!;
        if (v > bestVal) { bestVal = v; bestBin = b; }
      }
      if (bestBin < 0 || bestVal <= 0) break;
      picked.push(bestBin);
      sum += bestVal;
      for (let db = -1; db <= 1; db += 1) {
        const b = bestBin + db;
        if (binMinX[b]! < minX) minX = binMinX[b]!;
        if (binMaxX[b]! > maxX) maxX = binMaxX[b]!;
      }
    }
    return { score: sum, spreadFrac: maxX > minX ? (maxX - minX) / w : 0 };
  };

  const pos = scoreAngle(lean);
  const minSpread = axis === 'vertical' ? 0.34 : (confidence >= 0.40 ? 0.24 : 0.30);
  if (pos.score <= 0 || pos.spreadFrac < minSpread) return false;
  if (Math.abs(angleRad) > 0.012) {
    const neg = scoreAngle(-lean);
    if (pos.score < neg.score * (axis === 'vertical' ? 1.2 : 1.06)) return false;
  }
  return true;
}

function buildSample(rgba: Uint8Array, width: number, height: number, maxArea: number): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const area = width * height;
  if (area <= maxArea) return { width, height, data: rgba };
  const s = Math.sqrt(maxArea / area);
  const ow = Math.max(32, Math.round(width * s));
  const oh = Math.max(32, Math.round(height * s));
  return { width: ow, height: oh, data: downsampleRgbaBox(rgba, width, height, ow, oh) };
}

function clampRoundedDeg(angleRad: number, maxAccept: number, maxClamp: number): number {
  const deg = (angleRad * 180) / Math.PI;
  if (!Number.isFinite(deg) || Math.abs(deg) > maxAccept) return 0;
  const clamped = Math.max(-maxClamp, Math.min(maxClamp, deg));
  return Math.abs(clamped) >= MIN_APPLY_DEG ? Math.round(clamped * 10) / 10 : 0;
}

/**
 * Mirrors `sureStraighten.ts`'s upright disagreement veto so a receding baseboard, curb, or shelf edge never tilts a
 * scene whose vertical architecture disagrees with `leanRad`.
 */
function uprightDisagrees(upright: readonly PhotoLine[], leanRad: number, contrastFloor: number): boolean {
  const sides = upright.filter((l) => l.contrast >= contrastFloor && Math.abs(2 * leanRad - l.lean) < 14 * DEG);
  if (total(sides) > 0.35 && Math.abs(mean(sides) - leanRad) > 1.0 * DEG) return true;
  const upGroup = agreeing(upright);
  return total(upGroup) > 1.0 && Math.abs(mean(upGroup) - leanRad) > 0.35 * DEG;
}

/**
 * Robust IRLS linear-fan roll at image center for architectural panoramas with upright lines spanning both sides of
 * center (handles streets/interiors whose horizontals recede in 1-point perspective or whose verticals fan under pitch).
 * Returns `0` (authoritative level) when a confident upright fan passes near plumb at center.
 */
function uprightCenterRollRad(upright: readonly PhotoLine[], width: number, height: number): number | null {
  const shorter = Math.min(width, height);
  const mid = (width * 0.5) / shorter;
  const cands = upright.filter((l) => l.seen >= 0.22 && Math.abs(l.lean) <= 5.5 * DEG);
  if (cands.length < 4) return null;
  const places = witnesses(cands);
  if (places.length < 4) return null;
  const span = (places[places.length - 1]! - places[0]!) * (shorter / width);
  if (span < 0.40 || places[0]! > mid - 0.10 * (width / shorter) || places[places.length - 1]! < mid + 0.10 * (width / shorter)) {
    return null;
  }
  // Three-pass IRLS linear fit `lean(x) = a + b * (place - mid)` extracts true camera roll at the center column
  // without letting one side's pitched perspective fan masquerade as camera roll.
  let a = 0;
  let b = 0;
  for (let pass = 0; pass < 3; pass += 1) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const l of cands) {
      const dx = l.place - mid;
      const res = Math.abs(l.lean - (a + b * dx));
      const wt = l.seen * (pass === 0 ? 1 : 1 / (1 + (res / (0.65 * DEG)) ** 2));
      sw += wt; sx += wt * dx; sy += wt * l.lean; sxx += wt * dx * dx; sxy += wt * dx * l.lean;
    }
    const den = sw * sxx - sx * sx;
    if (den < 1e-8 || sw < 1e-6) return null;
    b = (sw * sxy - sx * sy) / den;
    a = (sy - b * sx) / sw;
  }
  const inliers = cands.filter((l) => Math.abs(l.lean - (a + b * (l.place - mid))) <= 0.75 * DEG);
  const inPlaces = witnesses(inliers);
  if (
    inPlaces.length < 4
    || total(inliers) < 1.8
    || total(inliers) < 0.55 * total(cands)
    || inPlaces[0]! > mid - 0.10 * (width / shorter)
    || inPlaces[inPlaces.length - 1]! < mid + 0.10 * (width / shorter)
  ) {
    return null;
  }
  if (Math.abs(a) > 3.6 * DEG) return null;
  // When verticals visibly fan from camera pitch, treat a tiny sub-0.8 deg center intercept as level rather than
  // inventing roll from an asymmetric distribution of left/right buildings.
  if (Math.abs(b) > 0.35 * DEG && Math.abs(a) < 0.8 * DEG) return 0;
  return -a;
}

/**
 * Returns an authoritative horizon correction in degrees (including `0` when strong line evidence confirms the photo is
 * already level), or `null` when sure-line evidence is absent and the caller may consult `proposeStraighten`.
 */
function acceptSureFromLines(
  sample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  lines: { readonly level: readonly PhotoLine[]; readonly upright: readonly PhotoLine[] },
): number | null {
  const sure = proposeSureStraightenFromLines(lines, sample);
  if (sure !== null) {
    return clampRoundedDeg(sure.angle, MAX_ACCEPTED_DEG, MAX_SURE_CLAMP_DEG);
  }
  const uprightRad = uprightCenterRollRad(lines.upright, sample.width, sample.height);
  if (uprightRad !== null) {
    return clampRoundedDeg(uprightRad, MAX_ACCEPTED_DEG, MAX_SURE_CLAMP_DEG);
  }
  // Single clean crossing horizon/table edge (not vetoed by short foreground texture such as shoe laces,
  // but still requiring real contrast and non-contradicting vertical architecture).
  const maxCrossContrast = Math.max(0, ...lines.level.filter((l) => l.crosses).map((l) => l.contrast));
  const crossEdge = Math.max(3.0, maxCrossContrast * 0.5);
  const crossing = lines.level.filter(
    (l) => l.crosses && l.contrast >= crossEdge && Math.abs(l.lean) <= 3.6 * DEG && Math.abs(l.kink ?? 0) < 1.0 * DEG,
  );
  if (crossing.length > 0) {
    const same = agreeing(crossing);
    const conflicting = crossing.some((l) => !same.includes(l) && l.seen >= 0.35);
    if (!conflicting && total(same) >= 0.55) {
      const lean = mean(same);
      if (!uprightDisagrees(lines.upright, lean, crossEdge)) {
        return clampRoundedDeg(-lean, MAX_ACCEPTED_DEG, MAX_SURE_CLAMP_DEG);
      }
    }
  }
  return null;
}

function acceptProposalSync(
  houghSample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  lines: { readonly level: readonly PhotoLine[]; readonly upright: readonly PhotoLine[] },
): number {
  const proposal = proposeStraighten(houghSample);
  if (!proposal || !Number.isFinite(proposal.angle) || proposal.confidence < 0.30) return 0;
  const deg = (proposal.angle * 180) / Math.PI;
  if (Math.abs(deg) > 3.2 || Math.abs(deg) < MIN_APPLY_DEG) return 0;
  if (proposal.axis === 'horizontal' && uprightDisagrees(lines.upright, -proposal.angle, 3.5)) return 0;
  if (!hasBroadAsymmetricSupport(houghSample, proposal.angle, proposal.axis, proposal.confidence)) return 0;
  const clamped = Math.max(-MAX_PROP_CLAMP_DEG, Math.min(MAX_PROP_CLAMP_DEG, deg));
  return Math.round(clamped * 10) / 10;
}

/**
 * Estimates a small automatic horizon correction in degrees for under-constrained panoramas (2-view, narrow 3-view,
 * and 2×2 grids) using line-segment consensus (`proposeSureStraighten` + asymmetry-verified `proposeStraighten`).
 * Returns `0` whenever straight-line evidence is absent, diagonal, or belongs to a centered object.
 */
export function computePanoramaAutoTiltDeg(
  rgba: Uint8Array,
  width: number,
  height: number,
  mode: 'sure' | 'full' = 'full',
): number {
  if (width < 32 || height < 32) return 0;
  const sample = buildSample(rgba, width, height, MAX_AREA_PIXELS);
  const lines = photoLines(sample);
  const sureDeg = acceptSureFromLines(sample, lines);
  if (sureDeg !== null) return sureDeg;
  if (mode === 'sure') return 0;
  return acceptProposalSync(buildSample(rgba, width, height, MAX_HOUGH_PIXELS), lines);
}

function yieldTick(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, 0);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cooperative main-thread wrapper that yields between downsample, `photoLines`, `proposeStraighten`, and
 * `hasBroadAsymmetricSupport` so no single tick stalls the UI when opening under-constrained panoramas.
 */
export async function computePanoramaAutoTiltDegAsync(
  rgba: Uint8Array,
  width: number,
  height: number,
  mode: 'sure' | 'full',
  signal: AbortSignal,
): Promise<number> {
  if (width < 32 || height < 32) return 0;
  const sample = buildSample(rgba, width, height, MAX_AREA_PIXELS);
  await yieldTick(signal);
  const lines = photoLines(sample);
  const sureDeg = acceptSureFromLines(sample, lines);
  if (sureDeg !== null) return sureDeg;
  if (mode === 'sure') return 0;
  await yieldTick(signal);
  const houghSample = buildSample(rgba, width, height, MAX_HOUGH_PIXELS);
  const proposal = proposeStraighten(houghSample);
  if (!proposal || !Number.isFinite(proposal.angle) || proposal.confidence < 0.30) return 0;
  const deg = (proposal.angle * 180) / Math.PI;
  if (Math.abs(deg) > 3.2 || Math.abs(deg) < MIN_APPLY_DEG) return 0;
  if (proposal.axis === 'horizontal' && uprightDisagrees(lines.upright, -proposal.angle, 3.5)) return 0;
  await yieldTick(signal);
  if (!hasBroadAsymmetricSupport(houghSample, proposal.angle, proposal.axis, proposal.confidence)) return 0;
  const clamped = Math.max(-MAX_PROP_CLAMP_DEG, Math.min(MAX_PROP_CLAMP_DEG, deg));
  return Math.round(clamped * 10) / 10;
}
