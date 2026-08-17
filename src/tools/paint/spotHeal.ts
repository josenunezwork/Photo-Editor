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
  const radius = Math.max(1, Math.min(64, Math.round(options.radius)));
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
  const searchLimit = Math.max(exclusion, Math.min(256, Math.round(options.maxSearchRadius ?? radius * 6)));

  if (!inBounds(targetX, targetY, image.width, image.height, sampleRadius)) return null;

  let best: SpotHealSource | null = null;
  const scoreCandidate = (candidateX: number, candidateY: number): number | null => {
    if (!inBounds(candidateX, candidateY, image.width, image.height, sampleRadius)) return null;
    let sum = 0;
    let count = 0;
    for (let oy = -sampleRadius; oy <= sampleRadius; oy += 1) {
      for (let ox = -sampleRadius; ox <= sampleRadius; ox += 1) {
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
        count += 1;
      }
    }
    return count > 0 ? sum / count : null;
  };

  for (let distance = exclusion; distance <= searchLimit; distance += 1) {
    for (let offset = -distance; offset <= distance; offset += 1) {
      const candidates = [
        { x: targetX + offset, y: targetY - distance },
        { x: targetX + offset, y: targetY + distance },
        { x: targetX - distance, y: targetY + offset },
        { x: targetX + distance, y: targetY + offset },
      ];
      for (const candidate of candidates) {
        const score = scoreCandidate(candidate.x, candidate.y);
        if (score === null) continue;
        const next = { x: candidate.x, y: candidate.y, score };
        if (!best || next.score < best.score || (next.score === best.score && (next.y < best.y || (next.y === best.y && next.x < best.x)))) best = next;
      }
    }
  }
  return best;
}
