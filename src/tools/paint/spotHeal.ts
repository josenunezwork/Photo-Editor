/**
 * Deterministic auto-source selection for the Spot Heal gesture.
 *
 * A spot heal must not sample the blemish it is about to cover.  This small,
 * bounded ring search scores source patches against the target's *surrounding*
 * ring, then hands the winning source point to the normal Healing Brush
 * pipeline.  It deliberately has no document, selection, provider, or input
 * authority: callers supply the operator's click and the already-local pixels.
 */
export interface SpotHealImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

export interface SpotHealScoreStats {
  signedGradientReached: number;
}

export interface SpotHealSearchOptions {
  /** Radius of the painted spot in source pixels. */
  radius: number;
  /** Maximum source-centre distance from the operator click. */
  maxSearchRadius?: number;
  /**
   * Shift the best few candidates pixel by pixel until an edge or a weave lines
   * up with the target. The fixed candidates lie about a brush radius apart, so
   * without this a source for a spot beside an edge has the edge in the wrong
   * place. Off by default: other callers replay the unshifted choice.
   */
  refine?: boolean;
  /** The brush may hang over the edge of the image or over see-through pixels: the ring is then compared where there is something to see. */
  targetPastEdge?: boolean;
  stats?: SpotHealScoreStats;
}

/** Candidates shifted into place, and the mismatch below which a source already fits as well as noise allows. */
const REFINED_CANDIDATES = 4;
const REFINE_ABOVE_SCORE = 120;

export interface SpotHealSource {
  x: number;
  y: number;
  score: number;
}

/** Hard cap for deterministic source candidates per automatic Spot Heal dab. */
export const SPOT_HEAL_MAX_CANDIDATES = 128;
/** A 96px brush stays inside the bounded regional readback budget. */
export const SPOT_HEAL_MAX_RADIUS = 96;
/** The largest radius a source is scored at. A larger spot is scored on a reduced copy, then taken at full size. */
export const SPOT_HEAL_AUTOMATIC_MAX_RADIUS = 48;
/** How far the scored copy may be reduced for what a person asks for; a spot found under the largest brush may need one step more. */
export const SPOT_HEAL_MAX_REDUCTION = 4;
export const SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS = 192;
/**
 * From this radius on, a source this unlike the spot's surroundings is refused: over print, a face or a product's
 * edge it would smear. Smaller dabs keep whatever they find, as they always did.
 */
const LARGE_HEAL_RADIUS = 40;
const LARGE_HEAL_WORST_SCORE = 10_000;
export const SPOT_HEAL_MAX_REGION_PIXELS = 512 * 512;

interface SpotHealSpace {
  width: number;
  height: number;
  center: Readonly<{ x: number; y: number }>;
}

export function spotHealBoundary(radius: number): number {
  return Math.max(2, Math.min(12, Math.ceil(radius * 0.25)));
}

/** The full read rectangle, including the unpainted Poisson boundary. */
export function spotHealDabRect({ center, width, height }: SpotHealSpace, diameter: number) {
  const pad = diameter / 2 + spotHealBoundary(diameter / 2);
  const x = Math.floor(center.x - pad);
  const y = Math.floor(center.y - pad);
  const side = 2 * pad + 1;
  if (x < 0 || y < 0 || x + side > width || y + side > height || side * side > SPOT_HEAL_MAX_REGION_PIXELS) return null;
  return { x, y, w: side, h: side };
}

/** {@link spotHealDabRect} for a brush that hangs over the edge; null once the brush lies off the photo altogether. */
export function spotHealEdgeDabRect({ center, width, height }: SpotHealSpace, diameter: number) {
  const radius = diameter / 2;
  if (center.x + radius <= 0 || center.y + radius <= 0 || center.x - radius >= width || center.y - radius >= height) return null;
  const pad = radius + spotHealBoundary(radius);
  const side = 2 * pad + 1;
  if (side * side > SPOT_HEAL_MAX_REGION_PIXELS) return null;
  return { x: Math.floor(center.x - pad), y: Math.floor(center.y - pad), w: side, h: side };
}

/** Footprints grow monotonically, but the sampled source positions can shift with size. */
export function largestFittingHealDiameter(
  maxDiameter: number,
  footprintFits: (diameter: number) => boolean,
  sourceFits: (diameter: number) => boolean = footprintFits,
): number {
  let low = 0;
  let high = Math.floor(maxDiameter);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (footprintFits(mid)) low = mid;
    else high = mid - 1;
  }
  while (low > 0 && !sourceFits(low)) low -= 1;
  return low;
}

export interface SpotHealSearchPlan {
  radius: number;
  boundary: number;
  exclusion: number;
  maxSearchRadius: number;
  searchPad: number;
}

/** Shared caller/helper geometry; `reach` is how many radii away a source may lie. `null` means use an explicit Alt-click source. */
export function spotHealAutomaticSearchPlan(radiusInput: number, reach = 6): SpotHealSearchPlan | null {
  const radius = Math.max(1, Math.round(radiusInput));
  if (radius > SPOT_HEAL_AUTOMATIC_MAX_RADIUS * SPOT_HEAL_MAX_REDUCTION) return null;
  const boundary = spotHealBoundary(radius);
  const exclusion = radius * 2 + 1;
  const maxSearchRadius = Math.max(exclusion, Math.min(SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS, Math.round(radius * reach)));
  return { radius, boundary, exclusion, maxSearchRadius, searchPad: maxSearchRadius + radius + boundary };
}

/** False where the best source found for a large dab is still too unlike its surroundings to be used. */
export function spotHealSourceFits(found: SpotHealSource, radius: number): boolean {
  return radius < LARGE_HEAL_RADIUS || found.score <= LARGE_HEAL_WORST_SCORE;
}

/** Proves the full source footprint and the Poisson boundary are opaque. */
export function spotHealSourceRegionIsOpaque(image: SpotHealImage): boolean {
  for (let index = 3; index < image.data.length; index += 4) if ((image.data[index] ?? 0) !== 255) return false;
  return true;
}

function inBounds(x: number, y: number, width: number, height: number, edge: number): boolean {
  return x - edge >= 0 && y - edge >= 0 && x + edge < width && y + edge < height;
}

function spotHealCandidate(index: number, targetX: number, targetY: number, exclusion: number, searchLimit: number) {
  const t = index / (SPOT_HEAL_MAX_CANDIDATES - 1);
  const distance = Math.round(exclusion + (searchLimit - exclusion) * t);
  const angle = index * 2.399963229728653;
  return { x: targetX + Math.round(Math.cos(angle) * distance), y: targetY + Math.round(Math.sin(angle) * distance) };
}

/** Checks source room with the same candidate positions as the pixel search. */
export function spotHealSearchHasRoom(space: SpotHealSpace, plan: SpotHealSearchPlan): boolean {
  const { center, width, height } = space;
  const x = Math.round(center.x);
  const y = Math.round(center.y);
  const edge = plan.radius + plan.boundary;
  // Even the farthest corner must reach the first search ring. Candidate coordinates
  // are rounded independently, so allow half a pixel on each axis before ruling it out.
  const farX = Math.max(x - edge, width - 1 - edge - x);
  const farY = Math.max(y - edge, height - 1 - edge - y);
  if (Math.hypot(farX, farY) < plan.exclusion - Math.SQRT1_2) return false;
  for (let index = 0; index < SPOT_HEAL_MAX_CANDIDATES; index += 1) {
    const candidate = spotHealCandidate(index, x, y, plan.exclusion, plan.maxSearchRadius);
    if (inBounds(candidate.x, candidate.y, width, height, edge)) return true;
  }
  return false;
}

/** The bounded search may clip at an edge, but its target comparison ring still has to fit, unless it may lie `pastEdge`. */
export function spotHealSearchRect({ center, width, height }: SpotHealSpace, plan: SpotHealSearchPlan, pastEdge = false) {
  const left = Math.floor(center.x - plan.searchPad);
  const top = Math.floor(center.y - plan.searchPad);
  const side = plan.searchPad * 2 + 1;
  const x = Math.max(0, left);
  const y = Math.max(0, top);
  const w = Math.min(width, left + side) - x;
  const h = Math.min(height, top + side) - y;
  if (w <= 0 || h <= 0 || w * h > SPOT_HEAL_MAX_REGION_PIXELS) return null;
  if (!pastEdge && !inBounds(Math.round(center.x - x), Math.round(center.y - y), w, h, plan.radius + plan.boundary)) return null;
  return { x, y, w, h };
}

/**
 * Finds the closest-looking clean source on expanding square rings.  Scores
 * compare only the target boundary ring so a red spot, wrinkle, or dust mark
 * inside the brush footprint cannot bias its own source choice.  Alpha is
 * required to be non-zero at every candidate source pixel.
 */
export function findSpotHealSource(
  image: SpotHealImage,
  target: Readonly<{ x: number; y: number }>,
  options: SpotHealSearchOptions,
  sourceAllowed?: (x: number, y: number, footprintRadius: number) => boolean,
): SpotHealSource | null {
  return findSpotHealSources(image, target, options, 1, sourceAllowed)[0] ?? null;
}

/**
 * Finds up to `maxSources` spatially distinct, clean donor positions around `target`,
 * ranked best-first. When `options.refine` is off, returns at most the single
 * unshifted candidate so legacy replay callers see identical bytes.
 */
export function findSpotHealSources(
  image: SpotHealImage,
  target: Readonly<{ x: number; y: number }>,
  options: SpotHealSearchOptions,
  maxSources = 4,
  sourceAllowed?: (x: number, y: number, footprintRadius: number) => boolean,
): SpotHealSource[] {
  const radius = Math.max(1, Math.min(SPOT_HEAL_MAX_RADIUS, Math.round(options.radius)));
  const targetX = Math.round(target.x);
  const targetY = Math.round(target.y);
  // The comparison ring sits immediately outside the *full brush footprint*.
  // Sampling a smaller proxy admits sources that only fit a small centre while
  // the actual dab later reads off-edge or through transparency.
  const boundaryMargin = spotHealBoundary(radius);
  const sampleRadius = radius + boundaryMargin;
  // Centre separation needs to exclude the two painted footprints; the extra
  // comparison boundary must fit in the drawable but does not enlarge either
  // footprint itself.
  const exclusion = radius * 2 + 1;
  const searchLimit = Math.max(exclusion, Math.min(SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS, Math.round(options.maxSearchRadius ?? radius * 6)));

  if (options.stats) options.stats.signedGradientReached = 0;
  const targetFits = inBounds(targetX, targetY, image.width, image.height, sampleRadius);
  if (!targetFits && !options.targetPastEdge) return [];
  const footprintIsOpaque = (centerX: number, centerY: number): boolean => {
    // The square includes the complete brush footprint *and* every Poisson
    // boundary sample. Literal 255 avoids semi-transparent source leakage.
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += 1) for (let ox = -sampleRadius; ox <= sampleRadius; ox += 1) {
      if ((image.data[((centerY + oy) * image.width + centerX + ox) * 4 + 3] ?? 0) !== 255) return false;
    }
    return true;
  };
  const targetWhole = targetFits && (!options.targetPastEdge || footprintIsOpaque(targetX, targetY));
  const solid = (x: number, y: number): boolean => (image.data[(y * image.width + x) * 4 + 3] ?? 0) !== 0;
  /** Whether the ring pixel, and the neighbours its gradient is measured to, lie on the image and are not see-through. */
  const targetSeen = (ox: number, oy: number, down = 1): boolean => {
    if (targetWhole) return true;
    const x = targetX + ox;
    const y = targetY + oy;
    return x >= 0 && x + 1 < image.width && y >= 0 && y < image.height && y + down >= 0 && y + down < image.height
      && solid(x, y) && solid(x + 1, y) && solid(x, y + down);
  };

  let best: SpotHealSource | null = null;
  // Bound the search rather than letting a 96px brush turn into tens of
  // millions of candidate/patch comparisons. Candidate rings are sampled at a
  // deterministic stride, then the winner is still validated pixel-for-pixel.
  const scoreStride = Math.max(1, Math.ceil(sampleRadius / 12));
  const maxCandidates = SPOT_HEAL_MAX_CANDIDATES;
  const rowStride = image.width * 4;
  let signedGradientReached = 0;
  let ringSamples = 0;
  const refined = Boolean(options.refine);
  const gradWeight = 1.35;
  const refinedLimit = maxSources > 1 ? Math.max(REFINED_CANDIDATES, maxSources + 2) : REFINED_CANDIDATES;
  const refineAbove = REFINE_ABOVE_SCORE;
  // Measure target rim color variance once so interior speck rejection never penalizes genuine two-tone edge donors.
  let targetRimMeanR = 0, targetRimMeanG = 0, targetRimMeanB = 0, targetRimN = 0, targetRimVar = 0;
  if (refined && radius > 12) {
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += scoreStride) for (let ox = -sampleRadius; ox <= sampleRadius; ox += scoreStride) {
      if (Math.max(Math.abs(ox), Math.abs(oy)) <= radius || !targetSeen(ox, oy, oy === sampleRadius ? -1 : 1)) continue;
      const ti = ((targetY + oy) * image.width + targetX + ox) * 4;
      if ((image.data[ti + 3] ?? 0) === 0) continue;
      targetRimMeanR += image.data[ti] ?? 0; targetRimMeanG += image.data[ti + 1] ?? 0; targetRimMeanB += image.data[ti + 2] ?? 0;
      targetRimN += 1;
    }
    if (targetRimN > 0) {
      targetRimMeanR /= targetRimN; targetRimMeanG /= targetRimN; targetRimMeanB /= targetRimN;
      let varSum = 0;
      for (let oy = -sampleRadius; oy <= sampleRadius; oy += scoreStride) for (let ox = -sampleRadius; ox <= sampleRadius; ox += scoreStride) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) <= radius || !targetSeen(ox, oy, oy === sampleRadius ? -1 : 1)) continue;
        const ti = ((targetY + oy) * image.width + targetX + ox) * 4;
        if ((image.data[ti + 3] ?? 0) === 0) continue;
        const dr = (image.data[ti] ?? 0) - targetRimMeanR, dg = (image.data[ti + 1] ?? 0) - targetRimMeanG, db = (image.data[ti + 2] ?? 0) - targetRimMeanB;
        varSum += dr * dr + dg * dg + db * db;
      }
      targetRimVar = varSum / targetRimN;
    }
  }
  /** `null` when the candidate has no room, or as soon as its ring alone is worse than `limit`. */
  const scoreCandidate = (candidateX: number, candidateY: number, limit = Infinity): number | null => {
    if (!inBounds(candidateX, candidateY, image.width, image.height, sampleRadius)
      || sourceAllowed?.(candidateX, candidateY, sampleRadius) === false) return null;
    let sum = 0;
    let count = 0;
    let targetEnergy = 0;
    let sourceEnergy = 0;
    let gradientMismatch = 0;
    let sourceR = 0;
    let sourceG = 0;
    let sourceB = 0;
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += scoreStride) {
      // Use a backward difference on the bottom row to stay inside the
      // admitted donor footprint without dropping the edge's gradient.
      const verticalStride = oy === sampleRadius ? -rowStride : rowStride;
      if (sum + gradientMismatch * gradWeight > limit * ringSamples) return null;
      for (let ox = -sampleRadius; ox <= sampleRadius; ox += scoreStride) {
        // The painted footprint is intentionally excluded: evaluate only its
        // surrounding tone/texture, never the defect itself.
        if (Math.max(Math.abs(ox), Math.abs(oy)) <= radius || !targetSeen(ox, oy, oy === sampleRadius ? -1 : 1)) continue;
        const targetIndex = ((targetY + oy) * image.width + targetX + ox) * 4;
        const sourceIndex = ((candidateY + oy) * image.width + candidateX + ox) * 4;
        if ((image.data[targetIndex + 3] ?? 0) === 0 || (image.data[sourceIndex + 3] ?? 0) === 0) return null;
        const dr = (image.data[targetIndex] ?? 0) - (image.data[sourceIndex] ?? 0);
        const dg = (image.data[targetIndex + 1] ?? 0) - (image.data[sourceIndex + 1] ?? 0);
        const db = (image.data[targetIndex + 2] ?? 0) - (image.data[sourceIndex + 2] ?? 0);
        sum += dr * dr + dg * dg + db * db;
        sourceR += image.data[sourceIndex] ?? 0;
        sourceG += image.data[sourceIndex + 1] ?? 0;
        sourceB += image.data[sourceIndex + 2] ?? 0;
        // Signed differences distinguish an aligned edge from one that is
        // shifted or has reversed contrast, even when both have the same energy.
        for (let c = 0; c < 3; c += 1) {
          const ti = targetIndex + c;
          const si = sourceIndex + c;
          const targetValue = image.data[ti] ?? 0;
          const sourceValue = image.data[si] ?? 0;
          const targetDx = targetValue - (image.data[ti + 4] ?? targetValue);
          const sourceDx = sourceValue - (image.data[si + 4] ?? sourceValue);
          const targetDy = targetValue - (image.data[ti + verticalStride] ?? targetValue);
          const sourceDy = sourceValue - (image.data[si + verticalStride] ?? sourceValue);
          targetEnergy += targetDx ** 2;
          sourceEnergy += sourceDx ** 2;
          gradientMismatch += (targetDx - sourceDx) ** 2 + (targetDy - sourceDy) ** 2;
        }
        count += 1;
      }
    }
    if (count === 0) return null;
    ringSamples = count;
    sourceR /= count;
    sourceG /= count;
    sourceB /= count;
    // Boundary agreement alone cannot see a second dust spot inside a source.
    // Prefer low-contrast interiors when two patches fit the surrounding tone,
    // so a clean sky patch wins over one that would copy another blemish back.
    let contrast = 0;
    let interiorCount = 0;
    let interiorEnergy = 0;
    let peakInteriorSq = 0;
    for (let oy = -radius; oy <= radius; oy += scoreStride) for (let ox = -radius; ox <= radius; ox += scoreStride) {
      const index = ((candidateY + oy) * image.width + candidateX + ox) * 4;
      const dr = (image.data[index] ?? 0) - sourceR;
      const dg = (image.data[index + 1] ?? 0) - sourceG;
      const db = (image.data[index + 2] ?? 0) - sourceB;
      const sq = dr * dr + dg * dg + db * db;
      contrast += sq;
      if (sq > peakInteriorSq) peakInteriorSq = sq;
      for (let c = 0; c < 3; c++) interiorEnergy += ((image.data[index + c] ?? 0) - (image.data[index + c + 4] ?? 0)) ** 2;
      interiorCount += 1;
    }
    // Penalizing all interior contrast picks a blurred disc on skin and grass.
    // Match boundary roughness instead, with a separate outlier cost for foreign specks (freckles/dust) absent on the target rim.
    const roughness = (Math.sqrt(sourceEnergy / count) - Math.sqrt(targetEnergy / count)) ** 2;
    const boundaryVariance = sourceEnergy / count;
    const excessContrast = Math.max(0, contrast / interiorCount - boundaryVariance * 8 - 100);
    const interiorRoughness = (Math.sqrt(interiorEnergy / interiorCount) - Math.sqrt(targetEnergy / count)) ** 2;
    const spikeAllowance = Math.max(1_200, (targetEnergy / count) * 18, targetRimVar * 7);
    const outlierPenalty = refined && radius > 12 ? Math.max(0, peakInteriorSq - spikeAllowance) * 0.35 : 0;
    if (gradientMismatch > 0) signedGradientReached++;
    return sum / count + (gradientMismatch / count) * gradWeight + roughness * 4 + interiorRoughness * 2 + excessContrast + outlierPenalty;
  };

  const nearest: SpotHealSource[] = [];
  // Stratified golden-angle points cover the *entire* admitted annulus within
  // the fixed budget, rather than spending all 128 candidates on near rings.
  for (let index = 0; index < maxCandidates; index += 1) {
    const { x: candidateX, y: candidateY } = spotHealCandidate(index, targetX, targetY, exclusion, searchLimit);
    const score = scoreCandidate(candidateX, candidateY, nearest.length === refinedLimit ? nearest[refinedLimit - 1]!.score : Infinity);
    if (score === null) continue;
    if (refined) {
      nearest.push({ x: candidateX, y: candidateY, score });
      nearest.sort((a, b) => a.score - b.score);
      nearest.length = Math.min(nearest.length, refinedLimit);
    }
    const distanceSq = (candidateX - targetX) ** 2 + (candidateY - targetY) ** 2;
    const bestDistanceSq = best ? (best.x - targetX) ** 2 + (best.y - targetY) ** 2 : Infinity;
    const winsTie = best && distanceSq === bestDistanceSq
      && (candidateY < best.y || (candidateY === best.y && candidateX < best.x));
    const improves = !best || score < best.score || (score === best.score && (distanceSq < bestDistanceSq || winsTie));
    // A losing score cannot replace the opaque incumbent. Reserve the full
    // alpha scan for candidates that could become the next incumbent.
    if (improves && footprintIsOpaque(candidateX, candidateY)) best = { x: candidateX, y: candidateY, score };
  }
  if (!refined) {
    if (options.stats) options.stats.signedGradientReached = signedGradientReached;
    return best ? [best] : [];
  }
  const results: SpotHealSource[] = [];
  if (best) {
    type Mismatch = (x: number, y: number, limit: number) => number | null;
    const shift = (start: SpotHealSource, firstStep: number, mismatch: Mismatch): SpotHealSource => {
      let at = start;
      for (let step = firstStep; step >= 1; step >>= 1) {
        for (let moved = true, turns = 0; moved && turns < 4; turns += 1) {
          moved = false;
          const { x, y } = at;
          for (let oy = -step; oy <= step; oy += step) for (let ox = -step; ox <= step; ox += step) {
            if ((ox === 0 && oy === 0) || Math.max(Math.abs(x + ox - targetX), Math.abs(y + oy - targetY)) < exclusion) continue;
            const score = mismatch(x + ox, y + oy, at.score);
            if (score !== null && score < at.score) { at = { x: x + ox, y: y + oy, score }; moved = true; }
          }
        }
      }
      return at;
    };
    // Full-ring pixel-exact color score so fine alignment snaps edges and weaves pixel-by-pixel.
    const ringMismatch: Mismatch = (candidateX, candidateY, limit) => {
      if (!inBounds(candidateX, candidateY, image.width, image.height, sampleRadius)
        || sourceAllowed?.(candidateX, candidateY, sampleRadius) === false) return null;
      let sum = 0;
      for (let oy = -sampleRadius; oy <= sampleRadius; oy += 1) {
        if (sum >= limit) return null;
        const inside = Math.abs(oy) <= radius;
        let ti = ((targetY + oy) * image.width + targetX - sampleRadius) * 4;
        let si = ((candidateY + oy) * image.width + candidateX - sampleRadius) * 4;
        for (let ox = -sampleRadius; ox <= sampleRadius; ox += 1, ti += 4, si += 4) {
          if (inside && ox === -radius) { ox = radius; ti += radius * 8; si += radius * 8; continue; }
          if (!targetWhole && !targetSeen(ox, oy, 0)) continue;
          const dr = (image.data[ti] ?? 0) - (image.data[si] ?? 0);
          const dg = (image.data[ti + 1] ?? 0) - (image.data[si + 1] ?? 0);
          const db = (image.data[ti + 2] ?? 0) - (image.data[si + 2] ?? 0);
          sum += dr * dr + dg * dg + db * db;
        }
      }
      return sum;
    };

    const refinedPool: SpotHealSource[] = [];
    const needShift = best.score > refineAbove;
    const seeds = nearest.length > 0 ? nearest : [best];
    for (const start of seeds) {
      let at = needShift ? shift(start, Math.max(1, Math.round(radius / 2)), scoreCandidate) : start;
      if (needShift && scoreStride > 1) {
        const fine = ringMismatch(at.x, at.y, Infinity);
        if (fine !== null) {
          const snapped = shift({ ...at, score: fine }, scoreStride, ringMismatch);
          if (footprintIsOpaque(snapped.x, snapped.y)) at = { x: snapped.x, y: snapped.y, score: at.score };
        }
      }
      if (footprintIsOpaque(at.x, at.y)) refinedPool.push(at);
    }
    if (refinedPool.length === 0) refinedPool.push(best);
    refinedPool.sort((a, b) => a.score - b.score);
    const minSep = Math.max(10, Math.round(radius * 0.9));
    for (const cand of refinedPool) {
      if (results.length >= maxSources) break;
      if (results.every((kept) => Math.hypot(kept.x - cand.x, kept.y - cand.y) >= minSep)) {
        results.push(cand);
      }
    }
  }
  if (options.stats) options.stats.signedGradientReached = signedGradientReached;
  return results;
}
