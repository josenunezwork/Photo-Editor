import type { StraightenSample } from './autoStraighten';
import { CROP_TIP_FOCAL } from './cropOutput';
import { agreeing, mean, photoLines, proposeSureStraightenFromLines, total, witnesses, type PhotoLine } from './sureStraighten';

/**
 * Vertical perspective (tip) and roll (angle) from straight lines in a photo:
 * three or more distinct upright places across the frame whose lean changes evenly with place,
 * confirmed by at least one level line that agrees with the fan's roll at the middle.
 * Refuses two-sided or narrow symmetrical objects (a vase, bag or bottle) and turn-only photos.
 */
export interface SurePerspective {
  /** Radians clockwise on screen to turn the photo level. */
  readonly angle: number;
  /** Radians of vertical pitch correction (`cropMapPoint`). */
  readonly tip: number;
}

const DEGREE = Math.PI / 180;
const MAX_TURN = 14 * DEGREE;
const FAN_TOL = 0.7 * DEGREE;
const LEVEL_TOL = 1.2 * DEGREE;
const MIN_TIP = 4.5 * DEGREE;
const MAX_TIP = 24 * DEGREE;
/** Allows steep outer uprights (up to 22°) on wide/pitched scenes without admitting diagonal foreground clutter. */
const MAX_UPRIGHT_SLOPE = Math.tan(22 * DEGREE);
const MIN_SWEEP = 2 * DEGREE;
const MIN_UPRIGHT = 0.14;
const MIN_LEVEL = 0.14;
const MIN_LEVEL_TOTAL = 0.18;
const WITNESS_GAP = 0.06;
const MIN_SPAN_SHARE = 0.42;

/** Weight each upright by its length divided by how many lines crowd the same place, so window slats never drown out a far wall. */
function balancedWeights(lines: readonly PhotoLine[]): number[] {
  return lines.map(line => {
    let crowd = 0;
    for (const other of lines) if (Math.abs(other.place - line.place) <= WITNESS_GAP) crowd += 1;
    return line.seen / crowd;
  });
}

function refineFan(
  uprights: readonly PhotoLine[],
  levels: readonly PhotoLine[],
  middle: number,
  startTurn: number,
  startK: number,
): { readonly turn: number; readonly k: number } {
  const weights = balancedWeights(uprights);
  let turn = startTurn, k = startK;
  for (let round = 0; round < 4; round += 1) {
    let s11 = 0, s12 = 0, s22 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < uprights.length; i += 1) {
      const line = uprights[i]!, w = weights[i]!, d = line.place - middle;
      const kd = k * d, g = d / (1 + kd * kd);
      const r = line.lean - (turn + Math.atan(kd));
      s11 += w; s12 += w * g; s22 += w * g * g; b1 += w * r; b2 += w * g * r;
    }
    for (const line of levels) {
      const w = Math.min(line.seen, 1), r = line.lean - turn;
      s11 += w; b1 += w * r;
    }
    const det = s11 * s22 - s12 * s12;
    if (!(det > 1e-12)) break;
    turn += (b1 * s22 - b2 * s12) / det;
    k += (s11 * b2 - s12 * b1) / det;
  }
  return { turn, k };
}

function fanRms(inliers: readonly PhotoLine[], middle: number, turn: number, k: number): number {
  const weights = balancedWeights(inliers);
  let sumW = 0, sumSq = 0;
  for (let i = 0; i < inliers.length; i += 1) {
    const line = inliers[i]!, w = weights[i]!;
    const err = line.lean - (turn + Math.atan(k * (line.place - middle)));
    sumW += w; sumSq += w * err * err;
  }
  return sumW > 0 ? Math.sqrt(sumSq / sumW) : Infinity;
}

export function proposeSurePerspectiveFromLines(
  { level, upright }: { readonly level: readonly PhotoLine[]; readonly upright: readonly PhotoLine[] },
  size: { readonly width: number; readonly height: number },
): SurePerspective | null {
  const shorter = Math.min(size.width, size.height);
  if (shorter < 32) return null;
  const longer = Math.max(size.width, size.height);
  const span = size.width / shorter, middle = span / 2, focal = CROP_TIP_FOCAL * longer / shorter;
  const candidates = upright.filter(line => line.seen >= MIN_UPRIGHT);
  if (candidates.length < 3) return null;

  // Pairwise consensus over the longest upright seeds using precomputed crowd weights, immune to diagonal foreground clutter.
  const candidateWeights = balancedWeights(candidates);
  const seeds = [...candidates].sort((a, b) => b.seen - a.seen).slice(0, 48);
  let best: { turn: number; k: number; score: number } | null = null;
  for (let i = 0; i < seeds.length; i += 1) {
    const a = seeds[i]!, da = a.place - middle;
    for (let j = i + 1; j < seeds.length; j += 1) {
      const b = seeds[j]!, db = b.place - middle;
      if (Math.abs(db - da) < 0.12 * span) continue;
      let turn = (a.lean * db - b.lean * da) / (db - da);
      let k = (Math.tan(b.lean - turn) - Math.tan(a.lean - turn)) / (db - da);
      turn = a.lean - Math.atan(k * da);
      k = (Math.tan(b.lean - turn) - Math.tan(a.lean - turn)) / (db - da);
      const tip = Math.atan(k * focal);
      if (!Number.isFinite(turn) || !Number.isFinite(tip) || Math.abs(turn) > MAX_TURN || Math.abs(tip) < MIN_TIP || Math.abs(tip) > MAX_TIP) continue;
      let count = 0, score = 0;
      for (let m = 0; m < candidates.length; m += 1) {
        const line = candidates[m]!;
        if (Math.abs(line.lean - (turn + Math.atan(k * (line.place - middle)))) <= FAN_TOL) {
          count += 1;
          score += candidateWeights[m]!;
        }
      }
      if (count >= 3 && (!best || score > best.score)) best = { turn, k, score };
    }
  }
  if (!best) return null;

  const seedInliers = candidates.filter(line => Math.abs(line.lean - (best.turn + Math.atan(best.k * (line.place - middle)))) <= FAN_TOL);
  let { turn, k } = refineFan(seedInliers, [], middle, best.turn, best.k);
  const inliers = candidates.filter(line => Math.abs(line.lean - (turn + Math.atan(k * (line.place - middle)))) <= FAN_TOL);
  const places = witnesses(inliers, WITNESS_GAP);
  if (places.length < 3) return null;
  const left = places[0]!, right = places[places.length - 1]!, apart = right - left;
  if (apart < MIN_SPAN_SHARE * span) return null;
  // Two thick sides of one tapered vase, bag or bottle leave the middle empty; require a third place well clear of both ends.
  if (!places.some(place => place - left >= 0.1 * span && right - place >= 0.1 * span)) return null;
  // A single densely ribbed vessel sitting away from both edges has uniform tight rib spacing and no open gaps.
  if (inliers.length >= 8 && left > 0.15 * span && span - right > 0.15 * span) {
    const sorted = inliers.map(line => line.place).sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 1; i < sorted.length; i += 1) maxGap = Math.max(maxGap, sorted[i]! - sorted[i - 1]!);
    if (maxGap < 0.04 * span) return null;
  }
  if (Math.abs(k) * apart < MIN_SWEEP || total(inliers) < 0.7 || total(inliers) < 0.45 * total(candidates)) return null;
  if (fanRms(inliers, middle, turn, k) > 0.45 * DEGREE) return null;

  // At least one solid level line must agree with the fan's roll at the middle, and not be outweighed by an oblique wall.
  const levels = level.filter(line => line.seen >= MIN_LEVEL);
  const agreeingLevels = levels.filter(line => Math.abs(line.lean - turn) <= LEVEL_TOL);
  if (total(agreeingLevels) < MIN_LEVEL_TOTAL) return null;
  const dominantLevel = agreeing(levels);
  if (dominantLevel.length > 0 && Math.abs(mean(dominantLevel) - turn) > LEVEL_TOL
    && (dominantLevel.some(line => line.crosses) || total(dominantLevel) >= 0.8 * span)
    && total(dominantLevel) > 1.5 * total(agreeingLevels)) return null;

  // Jointly refine turn and tip with the agreeing level lines so both axes settle together.
  ({ turn, k } = refineFan(inliers, agreeingLevels, middle, turn, k));
  const tip = Math.atan(k * focal);
  if (!Number.isFinite(turn) || !Number.isFinite(tip) || Math.abs(turn) > MAX_TURN || Math.abs(tip) < MIN_TIP || Math.abs(tip) > MAX_TIP) return null;
  if (Math.abs(k) * apart < MIN_SWEEP || fanRms(inliers, middle, turn, k) > 0.5 * DEGREE || Math.abs(mean(agreeingLevels) - turn) > 0.8 * DEGREE) return null;
  return { angle: -turn || 0, tip: tip || 0 };
}

export function proposeSurePerspective(sample: StraightenSample): SurePerspective | null {
  if (Math.min(sample.width, sample.height) < 32) return null;
  return proposeSurePerspectiveFromLines(photoLines(sample, { maxUprightSlope: MAX_UPRIGHT_SLOPE }), sample);
}

/** Reads lines once for Crop's Auto: returns turn + tip when falling uprights are clear, else turn only. */
export function proposeSureAutoLevel(sample: StraightenSample): SurePerspective | null {
  if (Math.min(sample.width, sample.height) < 32) return null;
  const lines = photoLines(sample, { maxUprightSlope: MAX_UPRIGHT_SLOPE });
  const perspective = proposeSurePerspectiveFromLines(lines, sample);
  if (perspective) return perspective;
  const level = proposeSureStraightenFromLines(
    { level: lines.level, upright: lines.upright.filter(line => Math.abs(line.lean) <= MAX_TURN) },
    sample,
  );
  return level ? { angle: level.angle, tip: 0 } : null;
}
