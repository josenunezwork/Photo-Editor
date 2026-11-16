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

export interface SpotHealSearchOptions {
  /** Radius of the painted spot in source pixels. */
  radius: number;
  /** Maximum source-centre distance from the operator click. */
  maxSearchRadius?: number;
}

export interface SpotHealSource {
  x: number;
  y: number;
  score: number;
}

/** Hard cap for deterministic source candidates per automatic Spot Heal dab. */
export const SPOT_HEAL_MAX_CANDIDATES = 128;
export const SPOT_HEAL_MAX_RADIUS = 96;
/** Automatic source search is deliberately narrower than manual repair. */
/** A 96px brush stays inside the bounded regional readback budget. */
export const SPOT_HEAL_AUTOMATIC_MAX_RADIUS = 48;
export const SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS = 192;

export interface SpotHealSearchPlan {
  radius: number;
  boundary: number;
  exclusion: number;
  maxSearchRadius: number;
  searchPad: number;
}

/** Shared caller/helper geometry. `null` means use an explicit Alt-click source. */
export function spotHealAutomaticSearchPlan(radiusInput: number): SpotHealSearchPlan | null {
  const radius = Math.max(1, Math.min(SPOT_HEAL_MAX_RADIUS, Math.round(radiusInput)));
  if (radius > SPOT_HEAL_AUTOMATIC_MAX_RADIUS) return null;
  const boundary = Math.max(2, Math.min(12, Math.ceil(radius * 0.25)));
  const exclusion = radius * 2 + 1;
  const maxSearchRadius = Math.max(exclusion, Math.min(SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS, radius * 6));
  return { radius, boundary, exclusion, maxSearchRadius, searchPad: maxSearchRadius + radius + boundary };
}

/** Proves the full source footprint and the Poisson boundary are opaque. */
export function spotHealSourceRegionIsOpaque(image: SpotHealImage): boolean {
  for (let index = 3; index < image.data.length; index += 4) if ((image.data[index] ?? 0) !== 255) return false;
  return true;
}

function inBounds(x: number, y: number, width: number, height: number, edge: number): boolean {
  return x - edge >= 0 && y - edge >= 0 && x + edge < width && y + edge < height;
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
): SpotHealSource | null {
  const radius = Math.max(1, Math.min(SPOT_HEAL_MAX_RADIUS, Math.round(options.radius)));
  const targetX = Math.round(target.x);
  const targetY = Math.round(target.y);
  // The comparison ring sits immediately outside the *full brush footprint*.
  // Sampling a smaller proxy admits sources that only fit a small centre while
  // the actual dab later reads off-edge or through transparency.
  const boundaryMargin = Math.max(2, Math.min(12, Math.ceil(radius * 0.25)));
  const sampleRadius = radius + boundaryMargin;
  // Centre separation needs to exclude the two painted footprints; the extra
  // comparison boundary must fit in the drawable but does not enlarge either
  // footprint itself.
  const exclusion = radius * 2 + 1;
  const searchLimit = Math.max(exclusion, Math.min(SPOT_HEAL_AUTOMATIC_MAX_SEARCH_RADIUS, Math.round(options.maxSearchRadius ?? radius * 6)));

  if (!inBounds(targetX, targetY, image.width, image.height, sampleRadius)) return null;

  let best: SpotHealSource | null = null;
  // Bound the search rather than letting a 96px brush turn into tens of
  // millions of candidate/patch comparisons. Candidate rings are sampled at a
  // deterministic stride, then the winner is still validated pixel-for-pixel.
  const scoreStride = Math.max(1, Math.ceil(sampleRadius / 12));
  const maxCandidates = SPOT_HEAL_MAX_CANDIDATES;
  const footprintIsOpaque = (candidateX: number, candidateY: number): boolean => {
    // The square includes the complete brush footprint *and* every Poisson
    // boundary sample. Literal 255 avoids semi-transparent source leakage.
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += 1) for (let ox = -sampleRadius; ox <= sampleRadius; ox += 1) {
      if ((image.data[((candidateY + oy) * image.width + candidateX + ox) * 4 + 3] ?? 0) !== 255) return false;
    }
    return true;
  };
  const scoreCandidate = (candidateX: number, candidateY: number): number | null => {
    if (!inBounds(candidateX, candidateY, image.width, image.height, sampleRadius) || !footprintIsOpaque(candidateX, candidateY)) return null;
    let sum = 0;
    let count = 0;
    let targetEnergy = 0;
    let sourceEnergy = 0;
    let sourceR = 0;
    let sourceG = 0;
    let sourceB = 0;
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += scoreStride) {
      for (let ox = -sampleRadius; ox <= sampleRadius; ox += scoreStride) {
        // The painted footprint is intentionally excluded: evaluate only its
        // surrounding tone/texture, never the defect itself.
        if (Math.max(Math.abs(ox), Math.abs(oy)) <= radius) continue;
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
        // Adjacent differences measure texture independently of the patch's tone.
        for (let c = 0; c < 3; c += 1) {
          const ti = targetIndex + c;
          const si = sourceIndex + c;
          targetEnergy += ((image.data[ti] ?? 0) - (image.data[ti + 4] ?? image.data[ti] ?? 0)) ** 2;
          sourceEnergy += ((image.data[si] ?? 0) - (image.data[si + 4] ?? image.data[si] ?? 0)) ** 2;
        }
        count += 1;
      }
    }
    if (count === 0) return null;
    sourceR /= count;
    sourceG /= count;
    sourceB /= count;
    // Boundary agreement alone cannot see a second dust spot inside a source.
    // Prefer low-contrast interiors when two patches fit the surrounding tone,
    // so a clean sky patch wins over one that would copy another blemish back.
    let contrast = 0;
    let interiorCount = 0;
    let interiorEnergy = 0;
    for (let oy = -radius; oy <= radius; oy += scoreStride) for (let ox = -radius; ox <= radius; ox += scoreStride) {
      const index = ((candidateY + oy) * image.width + candidateX + ox) * 4;
      const dr = (image.data[index] ?? 0) - sourceR;
      const dg = (image.data[index + 1] ?? 0) - sourceG;
      const db = (image.data[index + 2] ?? 0) - sourceB;
      contrast += dr * dr + dg * dg + db * db;
      for (let c = 0; c < 3; c++) interiorEnergy += ((image.data[index + c] ?? 0) - (image.data[index + c + 4] ?? 0)) ** 2;
      interiorCount += 1;
    }
    // Penalizing all interior contrast picks a blurred disc on skin and grass.
    // Match boundary roughness instead, with a separate outlier cost for dust.
    const roughness = (Math.sqrt(sourceEnergy / count) - Math.sqrt(targetEnergy / count)) ** 2;
    const boundaryVariance = sourceEnergy / count;
    const excessContrast = Math.max(0, contrast / interiorCount - boundaryVariance * 8 - 100);
    const interiorRoughness = (Math.sqrt(interiorEnergy / interiorCount) - Math.sqrt(targetEnergy / count)) ** 2;
    return sum / count + roughness * 4 + interiorRoughness * 2 + excessContrast;
  };

  // Stratified golden-angle points cover the *entire* admitted annulus within
  // the fixed budget, rather than spending all 128 candidates on near rings.
  for (let index = 0; index < maxCandidates; index += 1) {
    const t = index / (maxCandidates - 1);
    const distance = Math.round(exclusion + (searchLimit - exclusion) * t);
    const angle = index * 2.399963229728653;
    const candidateX = targetX + Math.round(Math.cos(angle) * distance);
    const candidateY = targetY + Math.round(Math.sin(angle) * distance);
    const score = scoreCandidate(candidateX, candidateY);
    if (score === null) continue;
    const next = { x: candidateX, y: candidateY, score };
    const distanceSq = (next.x - targetX) ** 2 + (next.y - targetY) ** 2;
    const bestDistanceSq = best ? (best.x - targetX) ** 2 + (best.y - targetY) ** 2 : Infinity;
    if (!best || next.score < best.score || (next.score === best.score && (distanceSq < bestDistanceSq || (distanceSq === bestDistanceSq && (next.y < best.y || (next.y === best.y && next.x < best.x)))))) best = next;
  }
  return best;
}
