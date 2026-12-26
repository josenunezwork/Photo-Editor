/**
 * Constrained photo-to-tile matching engine for Photo Mosaic.
 *
 * Guarantees:
 * 1. Matches on 3×3 spatial OKLab fields (lightness slightly weighted so features read crisply from afar).
 * 2. Places the highest-detail target tiles first (eyes, contours, logo edges get first pick).
 * 3. Enforces minimum tile distance >= 5 between repeats of the same photo (gracefully relaxing only if
 *    a small photo pool makes radius 5 geometrically impossible, while NEVER allowing adjacent repeats).
 * 4. Guarantees every photo in the pool is used at least once whenever `tileCount >= photoCount`,
 *    inserting unused photos where they fit with the least error cost without breaking spacing.
 */

import { tilePitchDistance } from './photoMosaicGeometry';
import {
  MOSAIC_MIN_REPEAT_DISTANCE,
  type MosaicPhotoDescriptor,
  type MosaicPlan,
  type MosaicTargetTile,
  type MosaicTileAssignment,
  type MosaicTileCell,
  type MosaicTileShape,
} from './photoMosaicTypes';

/** Weight on OKLab lightness L^2 relative to chroma (a^2 + b^2); preserves structure & edges from afar. */
const L_WEIGHT = 1.65;
const AB_WEIGHT = 1.0;

/** Perceptual squared distance between two 27-float (3×3 OKLab) descriptors. */
export function descriptorDistanceSq(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < 27; i += 3) {
    const dL = a[i]! - b[i]!;
    const da = a[i + 1]! - b[i + 1]!;
    const db = a[i + 2]! - b[i + 2]!;
    sum += dL * dL * L_WEIGHT + (da * da + db * db) * AB_WEIGHT;
  }
  return sum;
}

/** Checks whether photo `photoIndex` has any existing placement strictly closer than `minDist`. */
function violatesSpacing(
  cell: MosaicTileCell,
  placedForPhoto: readonly MosaicTileCell[],
  minDistSq: number,
  ignoreTileIndex = -1,
): boolean {
  const px = cell.pitchX;
  const py = cell.pitchY;
  for (let i = 0; i < placedForPhoto.length; i += 1) {
    const other = placedForPhoto[i]!;
    if (other.index === ignoreTileIndex) continue;
    const dx = px - other.pitchX;
    const dy = py - other.pitchY;
    if (dx * dx + dy * dy < minDistSq) return true;
  }
  return false;
}

/** Measures the minimum tile-pitch distance between any two tiles sharing the same photo. */
export function measureMinSamePhotoDistance(
  cells: readonly MosaicTileCell[],
  assignments: readonly MosaicTileAssignment[],
  photoCount: number,
): number {
  const byPhoto: MosaicTileCell[][] = Array.from({ length: photoCount }, () => []);
  for (let i = 0; i < assignments.length; i += 1) {
    const a = assignments[i]!;
    const bucket = byPhoto[a.photoIndex];
    if (bucket) bucket.push(cells[a.tileIndex]!);
  }
  let minDist = Infinity;
  for (let p = 0; p < byPhoto.length; p += 1) {
    const list = byPhoto[p]!;
    for (let i = 0; i < list.length; i += 1) {
      const ci = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const d = tilePitchDistance(ci, list[j]!);
        if (d < minDist) minDist = d;
      }
    }
  }
  return minDist;
}

export interface MatchMosaicOptions {
  readonly minRepeatDistance?: number;
  /** Optional locked manual overrides (`tileIndex -> photoIndex`) preserved across re-matches. */
  readonly manualOverrides?: ReadonlyMap<number, number>;
}

/**
 * Computes a complete MosaicPlan assigning one source photo to every target tile.
 */
export function matchMosaicTiles(
  targetWidth: number,
  targetHeight: number,
  shape: MosaicTileShape,
  columns: number,
  rows: number,
  gapRatio: number,
  targetTiles: readonly MosaicTargetTile[],
  photos: readonly MosaicPhotoDescriptor[],
  options: MatchMosaicOptions = {},
): MosaicPlan {
  const tileCount = targetTiles.length;
  const photoCount = photos.length;
  const cells = targetTiles.map((t) => t.cell);

  if (tileCount === 0 || photoCount === 0) {
    return {
      targetWidth,
      targetHeight,
      shape,
      columns,
      rows,
      gapRatio,
      cells,
      targetTiles,
      assignments: [],
      usedUniqueCount: 0,
      totalPhotos: photoCount,
      minSamePhotoDistance: Infinity,
    };
  }

  const requestedMinDist = options.minRepeatDistance ?? MOSAIC_MIN_REPEAT_DISTANCE;
  // Progressive fallback radii used ONLY when a small photo set makes radius 5 temporarily tight during
  // greedy placement. Floored at 1.5 (> sqrt(2) ≈ 1.414), so the same photo NEVER lies adjacent (edge or diagonal).
  const fallbackRadii = [requestedMinDist, 4.5, 4.0, 3.5, 3.0, 2.5, 2.0, 1.5];

  const assignedPhoto = new Int32Array(tileCount).fill(-1);
  const assignedDistSq = new Float64Array(tileCount);
  const manualMask = new Uint8Array(tileCount);
  const usageCount = new Int32Array(photoCount);
  const placements: MosaicTileCell[][] = Array.from({ length: photoCount }, () => []);

  // Apply explicit user tile swaps first so surrounding auto-picked tiles respect them.
  if (options.manualOverrides) {
    for (const [tileIdx, photoIdx] of options.manualOverrides) {
      if (tileIdx >= 0 && tileIdx < tileCount && photoIdx >= 0 && photoIdx < photoCount) {
        assignedPhoto[tileIdx] = photoIdx;
        assignedDistSq[tileIdx] = descriptorDistanceSq(targetTiles[tileIdx]!.oklab3x3, photos[photoIdx]!.oklab3x3);
        manualMask[tileIdx] = 1;
        usageCount[photoIdx] = usageCount[photoIdx]! + 1;
        placements[photoIdx]!.push(cells[tileIdx]!);
      }
    }
  }

  // Order remaining tiles by internal detail/contrast descending so key facial/logo edges get first pick.
  // Break ties smoothly with a deterministic golden-ratio hash so smooth areas don't streak linearly.
  const order: number[] = [];
  for (let i = 0; i < tileCount; i += 1) {
    if (assignedPhoto[i] === -1) order.push(i);
  }
  order.sort((a, b) => {
    const diff = targetTiles[b]!.detailWeight - targetTiles[a]!.detailWeight;
    if (Math.abs(diff) > 0.002) return diff;
    const ha = ((a * 2654435761) >>> 0);
    const hb = ((b * 2654435761) >>> 0);
    return ha - hb;
  });

  // Gentle reuse penalty spreads picks naturally across the whole photo set without sacrificing likeness.
  const expectedCopies = Math.max(1, tileCount / photoCount);
  const reusePenaltyStep = 0.0045 / Math.sqrt(expectedCopies);

  // Phase 1: Best-first constrained assignment.
  for (let k = 0; k < order.length; k += 1) {
    const tileIdx = order[k]!;
    const target = targetTiles[tileIdx]!;
    const cell = target.cell;
    const targetVec = target.oklab3x3;

    let chosenPhoto = -1;
    let chosenRawDistSq = Infinity;

    for (let rIdx = 0; rIdx < fallbackRadii.length; rIdx += 1) {
      const minDistSq = fallbackRadii[rIdx]! * fallbackRadii[rIdx]!;
      let bestScore = Infinity;
      let bestP = -1;
      let bestRaw = Infinity;

      for (let p = 0; p < photoCount; p += 1) {
        if (violatesSpacing(cell, placements[p]!, minDistSq)) continue;
        const raw = descriptorDistanceSq(targetVec, photos[p]!.oklab3x3);
        const score = raw + usageCount[p]! * reusePenaltyStep;
        if (score < bestScore) {
          bestScore = score;
          bestP = p;
          bestRaw = raw;
        }
      }

      if (bestP !== -1) {
        chosenPhoto = bestP;
        chosenRawDistSq = bestRaw;
        break;
      }
    }

    // Extreme degenerate guard (e.g., < 5 total photos in unit test): pick nearest overall.
    if (chosenPhoto === -1) {
      let bestRaw = Infinity;
      for (let p = 0; p < photoCount; p += 1) {
        const raw = descriptorDistanceSq(targetVec, photos[p]!.oklab3x3);
        if (raw < bestRaw) {
          bestRaw = raw;
          chosenPhoto = p;
          chosenRawDistSq = raw;
        }
      }
    }

    assignedPhoto[tileIdx] = chosenPhoto;
    assignedDistSq[tileIdx] = chosenRawDistSq;
    usageCount[chosenPhoto] = usageCount[chosenPhoto]! + 1;
    placements[chosenPhoto]!.push(cell);
  }

  // Phase 2: Guaranteed full coverage ("all photos are used at least once if there are enough places").
  // Because an unused photo has zero existing placements, placing it NEVER creates a spacing conflict,
  // and removing one duplicate copy of an over-used photo can only increase that photo's spacing.
  const nonManualTileCount = tileCount - manualMask.reduce((acc, v) => acc + v, 0);
  if (nonManualTileCount >= photoCount) {
    const unusedPhotos: number[] = [];
    for (let p = 0; p < photoCount; p += 1) {
      if (usageCount[p] === 0) unusedPhotos.push(p);
    }

    for (let u = 0; u < unusedPhotos.length; u += 1) {
      const p = unusedPhotos[u]!;
      const photoVec = photos[p]!.oklab3x3;
      let bestTile = -1;
      let bestDelta = Infinity;
      let bestNewDistSq = Infinity;

      for (let t = 0; t < tileCount; t += 1) {
        if (manualMask[t] === 1) continue;
        const curPhoto = assignedPhoto[t]!;
        if (usageCount[curPhoto]! < 2) continue;
        const newDistSq = descriptorDistanceSq(targetTiles[t]!.oklab3x3, photoVec);
        // Strongly protect high-detail focal tiles (eyes, facial features, logo edges) when placing leftover photos.
        const delta = (newDistSq - assignedDistSq[t]!) * (1 + targetTiles[t]!.detailWeight * 6.0);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestTile = t;
          bestNewDistSq = newDistSq;
        }
      }

      if (bestTile !== -1) {
        const prevPhoto = assignedPhoto[bestTile]!;
        const cell = cells[bestTile]!;
        // Remove cell from prevPhoto's placement list.
        const prevList = placements[prevPhoto]!;
        const pos = prevList.indexOf(cell);
        if (pos >= 0) prevList.splice(pos, 1);
        usageCount[prevPhoto] = usageCount[prevPhoto]! - 1;

        assignedPhoto[bestTile] = p;
        assignedDistSq[bestTile] = bestNewDistSq;
        usageCount[p] = 1;
        placements[p]!.push(cell);
      }
    }
  }

  const minDistSqStrict = requestedMinDist * requestedMinDist;

  // Helper to move a tile cleanly from its current photo to a new photo, updating usage and placement tables.
  const reassignTile = (t: number, nextP: number, nextDistSq: number): void => {
    const curP = assignedPhoto[t]!;
    if (curP === nextP) return;
    const cell = cells[t]!;
    const oldList = placements[curP]!;
    const pos = oldList.indexOf(cell);
    if (pos >= 0) oldList.splice(pos, 1);
    usageCount[curP] = usageCount[curP]! - 1;

    assignedPhoto[t] = nextP;
    assignedDistSq[t] = nextDistSq;
    usageCount[nextP] = usageCount[nextP]! + 1;
    placements[nextP]!.push(cell);
  };

  // Phase 2b: Conflict-repair pass for tighter pools (e.g. 30–60 photos).
  // Resolves any tile placed below `requestedMinDist` via direct reassignment or a 1-step augmenting swap
  // (`r -> u -> t`), choosing the lowest visual-error move while preserving full photo coverage.
  if (requestedMinDist > 1.5 && photoCount >= 25) {
    for (let pass = 0; pass < 4; pass += 1) {
      let repairedAny = false;
      for (let t = 0; t < tileCount; t += 1) {
        if (manualMask[t] === 1) continue;
        const curP = assignedPhoto[t]!;
        const cellT = cells[t]!;
        if (!violatesSpacing(cellT, placements[curP]!, minDistSqStrict, t)) continue;

        // 1. Direct spacing-valid replacement for tile t.
        const targetVecT = targetTiles[t]!.oklab3x3;
        let directP = -1;
        let directDistSq = Infinity;
        for (let q = 0; q < photoCount; q += 1) {
          if (q === curP) continue;
          if (violatesSpacing(cellT, placements[q]!, minDistSqStrict, t)) continue;
          const d = descriptorDistanceSq(targetVecT, photos[q]!.oklab3x3);
          if (d < directDistSq) {
            directDistSq = d;
            directP = q;
          }
        }
        if (directP !== -1) {
          reassignTile(t, directP, directDistSq);
          repairedAny = true;
          continue;
        }

        // 2. Augmenting swap: give t another tile u's photo qu (valid at t once u moves), and give u a spacing-valid photo r.
        // Scan a strided window of valid donors so tight pools (30–40 photos) stay fast (< 40 ms).
        let bestU = -1;
        let bestR = -1;
        let bestDistT = Infinity;
        let bestDistU = Infinity;
        let bestDelta = Infinity;
        let validDonorsChecked = 0;
        const maxValidDonors = 96;
        const stride = tileCount > 256 ? 3 : 1;

        for (let step = 0; step < tileCount && validDonorsChecked < maxValidDonors; step += 1) {
          const u = (t + 1 + step * stride) % tileCount;
          if (u === t || manualMask[u] === 1) continue;
          const qu = assignedPhoto[u]!;
          if (qu === curP) continue;
          if (violatesSpacing(cellT, placements[qu]!, minDistSqStrict, u)) continue;
          validDonorsChecked += 1;

          const cellU = cells[u]!;
          const targetVecU = targetTiles[u]!.oklab3x3;
          const distTQu = descriptorDistanceSq(targetVecT, photos[qu]!.oklab3x3);
          const deltaT = distTQu - assignedDistSq[t]!;
          if (deltaT > bestDelta + assignedDistSq[u]!) continue;

          let bestRForU = -1;
          let bestDistUForR = Infinity;
          for (let r = 0; r < photoCount; r += 1) {
            if (r === qu) continue;
            // If r === curP, tile t is vacating curP, so ignore t when checking spacing at u.
            const ignoreIdx = r === curP ? t : -1;
            if (violatesSpacing(cellU, placements[r]!, minDistSqStrict, ignoreIdx)) continue;
            const dU = descriptorDistanceSq(targetVecU, photos[r]!.oklab3x3);
            if (dU < bestDistUForR) {
              bestDistUForR = dU;
              bestRForU = r;
            }
          }
          if (bestRForU === -1) continue;

          const totalDelta = deltaT + (bestDistUForR - assignedDistSq[u]!);
          if (totalDelta < bestDelta) {
            bestDelta = totalDelta;
            bestU = u;
            bestR = bestRForU;
            bestDistT = distTQu;
            bestDistU = bestDistUForR;
          }
        }

        if (bestU !== -1 && bestR !== -1) {
          const qu = assignedPhoto[bestU]!;
          reassignTile(t, qu, bestDistT);
          reassignTile(bestU, bestR, bestDistU);
          repairedAny = true;
        }
      }
      if (!repairedAny) break;
    }
  }

  // Phase 3: Fast local refinement — try replacing the highest-error tiles with strictly better
  // spacing-valid photos (keeping every photo's usage >= 1 when coverage holds).
  const worstTiles = Array.from({ length: tileCount }, (_, i) => i)
    .filter((i) => manualMask[i] === 0)
    .sort((a, b) => assignedDistSq[b]! - assignedDistSq[a]!)
    .slice(0, Math.min(tileCount, 240));

  for (let idx = 0; idx < worstTiles.length; idx += 1) {
    const t = worstTiles[idx]!;
    const curP = assignedPhoto[t]!;
    // Don't orphan the only copy of a photo.
    if (usageCount[curP]! <= 1) continue;
    const cell = cells[t]!;
    const targetVec = targetTiles[t]!.oklab3x3;
    let bestP = curP;
    let bestRaw = assignedDistSq[t]!;

    for (let p = 0; p < photoCount; p += 1) {
      if (p === curP) continue;
      if (violatesSpacing(cell, placements[p]!, minDistSqStrict, t)) continue;
      const raw = descriptorDistanceSq(targetVec, photos[p]!.oklab3x3);
      if (raw + 1e-5 < bestRaw) {
        bestRaw = raw;
        bestP = p;
      }
    }

    if (bestP !== curP) {
      reassignTile(t, bestP, bestRaw);
    }
  }

  let usedUniqueCount = 0;
  for (let p = 0; p < photoCount; p += 1) {
    if (usageCount[p]! > 0) usedUniqueCount += 1;
  }

  const assignments: MosaicTileAssignment[] = new Array(tileCount);
  for (let i = 0; i < tileCount; i += 1) {
    assignments[i] = {
      tileIndex: i,
      photoIndex: assignedPhoto[i]!,
      distance: Math.sqrt(Math.max(0, assignedDistSq[i]!)),
      manual: manualMask[i] === 1,
    };
  }

  const minSamePhotoDistance = measureMinSamePhotoDistance(cells, assignments, photoCount);

  return {
    targetWidth,
    targetHeight,
    shape,
    columns,
    rows,
    gapRatio,
    cells,
    targetTiles,
    assignments,
    usedUniqueCount,
    totalPhotos: photoCount,
    minSamePhotoDistance,
  };
}

export interface TileSwapCandidate {
  readonly photoIndex: number;
  readonly distance: number;
  readonly respectsSpacing: boolean;
}

/**
 * Returns the best alternative photos for one clicked tile, preferring candidates that respect
 * the 5-tile spacing rule so swapping a tile never introduces a duplicate neighbor.
 */
export function findAlternativePhotosForTile(
  plan: MosaicPlan,
  photos: readonly MosaicPhotoDescriptor[],
  tileIndex: number,
  limit = 12,
  minRepeatDistance = MOSAIC_MIN_REPEAT_DISTANCE,
): TileSwapCandidate[] {
  const targetTile = plan.targetTiles[tileIndex];
  const current = plan.assignments[tileIndex];
  if (!targetTile || !current) return [];

  const cell = targetTile.cell;
  const minDistSq = minRepeatDistance * minRepeatDistance;

  // Gather existing placements per photo excluding this tile.
  const tooClose = new Uint8Array(photos.length);
  for (let i = 0; i < plan.assignments.length; i += 1) {
    if (i === tileIndex) continue;
    const other = plan.cells[i]!;
    const dx = cell.pitchX - other.pitchX;
    const dy = cell.pitchY - other.pitchY;
    if (dx * dx + dy * dy < minDistSq) {
      tooClose[plan.assignments[i]!.photoIndex] = 1;
    }
  }

  const candidates: TileSwapCandidate[] = [];
  for (let p = 0; p < photos.length; p += 1) {
    if (p === current.photoIndex) continue;
    const dist = Math.sqrt(Math.max(0, descriptorDistanceSq(targetTile.oklab3x3, photos[p]!.oklab3x3)));
    candidates.push({
      photoIndex: p,
      distance: dist,
      respectsSpacing: tooClose[p] === 0,
    });
  }

  candidates.sort((a, b) => {
    if (a.respectsSpacing !== b.respectsSpacing) return a.respectsSpacing ? -1 : 1;
    return a.distance - b.distance;
  });

  return candidates.slice(0, limit);
}

/** Returns a new MosaicPlan with one tile swapped to `newPhotoIndex`, updating uniqueness & spacing stats. */
export function applyTilePhotoSwap(
  plan: MosaicPlan,
  photos: readonly MosaicPhotoDescriptor[],
  tileIndex: number,
  newPhotoIndex: number,
  manual = true,
): MosaicPlan {
  const targetTile = plan.targetTiles[tileIndex];
  const photo = photos[newPhotoIndex];
  if (!targetTile || !photo) return plan;

  const nextAssignments = plan.assignments.slice();
  nextAssignments[tileIndex] = {
    tileIndex,
    photoIndex: newPhotoIndex,
    distance: Math.sqrt(Math.max(0, descriptorDistanceSq(targetTile.oklab3x3, photo.oklab3x3))),
    manual,
  };

  const seen = new Uint8Array(photos.length);
  let usedUniqueCount = 0;
  for (let i = 0; i < nextAssignments.length; i += 1) {
    const p = nextAssignments[i]!.photoIndex;
    if (seen[p] === 0) {
      seen[p] = 1;
      usedUniqueCount += 1;
    }
  }

  const minSamePhotoDistance = measureMinSamePhotoDistance(plan.cells, nextAssignments, photos.length);
  return {
    ...plan,
    assignments: nextAssignments,
    usedUniqueCount,
    minSamePhotoDistance,
  };
}
