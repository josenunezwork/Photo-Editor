/**
 * PatchMatch inpainting — content-aware fill.
 *
 * This is the algorithm behind GIMP's Resynthesizer / "Heal selection" and
 * Photoshop's Content-Aware Fill: given a hole (a selection to erase) and the
 * surrounding image as a texture source, it synthesizes a plausible fill by
 * copying small overlapping patches from elsewhere in the image.
 *
 * It uses PatchMatch (Barnes et al., SIGGRAPH 2009) to find, for every hole
 * patch, an approximate nearest-neighbour source patch, and an EM loop that
 * alternates that search with a voting reconstruction:
 *
 *   1. init    — every hole patch points at a random fully-known source patch
 *   2. search  — PatchMatch: cheap random init refined by *propagation* (good
 *                offsets spread to neighbours) + *random search* (exponentially
 *                shrinking random probes), repeated in alternating scan order
 *   3. vote    — each hole pixel becomes the average of the source pixels that
 *                overlapping patches map it to
 *   4. repeat 2–3 for a few EM iterations
 *
 * Everything is pure and deterministic given a seed (a self-contained
 * mulberry32 PRNG), so the core is fully unit-testable without a GPU.
 *
 * References:
 *   - Barnes, Shechtman, Finkelstein, Goldman, "PatchMatch: A Randomized
 *     Correspondence Algorithm for Structural Image Editing" (SIGGRAPH 2009).
 */

/** An RGBA8 image buffer (sRGB bytes, non-premultiplied). */
export interface InpaintImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface InpaintOptions {
  /** Square patch edge length; forced odd and >= 3. Default 7. */
  patchSize?: number;
  /** EM iterations (search + vote). Default 6. */
  iterations?: number;
  /** PRNG seed for deterministic output. Default 1. */
  seed?: number;
  /**
   * One byte per pixel; any non-zero value keeps that pixel out of every source patch (another mark, a protected
   * object). Excluded pixels that are not holes still count as known context for the patch distance (unless
   * `ignoreExcludedContext`). Omitted, the result is byte-identical to the unconstrained search.
   */
  excludeSourceMask?: Uint8Array;
  /**
   * With `excludeSourceMask`, also leave excluded non-hole pixels out of the patch distance (normalised by the pixels
   * used), so a hole beside a protected object is matched on the surround alone. Default off: byte-identical search.
   */
  ignoreExcludedContext?: boolean;
}

/**
 * Test seam, unset in production: with a context mask, called on every patch distance with the masked function's result,
 * the result the search used, and whether that pixel was dispatched to the unmasked function.
 */
export const patchDistanceProbe: {
  compare: ((masked: number, used: number, unmaskedDispatch: boolean) => void) | null;
} = { compare: null };

/**
 * mulberry32 — a tiny, fast, deterministic 32-bit PRNG. Returns a function that
 * yields floats in [0, 1). Used so inpainting is reproducible (and testable)
 * instead of depending on Math.random.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Inpaint the masked region of `image` from the surrounding pixels.
 * `mask` has one byte per pixel; any non-zero value marks a hole to fill.
 * Returns a new image; the source image is not mutated.
 */
export function inpaint(image: InpaintImage, mask: Uint8Array, options: InpaintOptions = {}): InpaintImage {
  return inpaintDetailed(image, mask, options).image;
}

export interface InpaintResult {
  readonly image: InpaintImage;
  /** Clean source patch centers the search could use; 0 means the hole was flat-filled or left as it was. */
  readonly validSources: number;
}

/** `inpaint`, also reporting how many clean source patches were available. */
export function inpaintDetailed(image: InpaintImage, mask: Uint8Array, options: InpaintOptions = {}): InpaintResult {
  const result = (out: InpaintImage, validSources = 0): InpaintResult => ({ image: out, validSources });
  const { width, height, data } = image;
  const out: InpaintImage = { width, height, data: new Uint8ClampedArray(data) };

  const patchSize = Math.max(3, (options.patchSize ?? 7) | 1); // force odd, >= 3
  const half = (patchSize - 1) >> 1;
  const iterations = Math.max(1, options.iterations ?? 6);
  const rand = mulberry32(options.seed ?? 1);

  const count = width * height;

  // Working color planes (float) so the vote averaging is clean.
  const workR = new Float32Array(count);
  const workG = new Float32Array(count);
  const workB = new Float32Array(count);
  const isHole = new Uint8Array(count);
  let holeCount = 0;
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  let knownCount = 0;
  for (let i = 0; i < count; i += 1) {
    workR[i] = data[i * 4];
    workG[i] = data[i * 4 + 1];
    workB[i] = data[i * 4 + 2];
    if (mask[i]) {
      isHole[i] = 1;
      holeCount += 1;
    } else {
      meanR += data[i * 4];
      meanG += data[i * 4 + 1];
      meanB += data[i * 4 + 2];
      knownCount += 1;
    }
  }

  if (holeCount === 0 || knownCount === 0) {
    return result(out); // nothing to fill, or nothing to fill from
  }
  meanR /= knownCount;
  meanG /= knownCount;
  meanB /= knownCount;

  // Valid source patch centers: fully in-bounds and hole-free, found via an
  // integral image of the hole mask so the window test is O(1).
  const exclude = options.excludeSourceMask;
  if (exclude && exclude.length !== count) {
    throw new RangeError('PatchMatch source exclusion must have one byte per pixel.');
  }
  const integ = new Float64Array((width + 1) * (height + 1));
  const iw = width + 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      integ[(y + 1) * iw + (x + 1)] =
        (isHole[i] || (exclude && exclude[i]) ? 1 : 0) +
        integ[y * iw + (x + 1)] +
        integ[(y + 1) * iw + x] -
        integ[y * iw + x];
    }
  }
  const holesInPatch = (cx: number, cy: number): number => {
    const x0 = cx - half;
    const y0 = cy - half;
    const x1 = cx + half + 1;
    const y1 = cy + half + 1;
    return integ[y1 * iw + x1] - integ[y0 * iw + x1] - integ[y1 * iw + x0] + integ[y0 * iw + x0];
  };

  const minCenter = half;
  const maxCenterX = width - 1 - half;
  const maxCenterY = height - 1 - half;

  // If the image is too small to host a full patch, just flat-fill the hole.
  if (maxCenterX < minCenter || maxCenterY < minCenter) {
    return result(flatFill(out, isHole, meanR, meanG, meanB));
  }

  const validSources: number[] = [];
  const isValidSource = new Uint8Array(count);
  for (let cy = minCenter; cy <= maxCenterY; cy += 1) {
    for (let cx = minCenter; cx <= maxCenterX; cx += 1) {
      if (holesInPatch(cx, cy) === 0) {
        const idx = cy * width + cx;
        isValidSource[idx] = 1;
        validSources.push(idx);
      }
    }
  }

  if (validSources.length === 0) {
    return result(flatFill(out, isHole, meanR, meanG, meanB)); // hole dominates — no clean source
  }

  // Hole pixels and a per-hole nearest-neighbour field (source center index).
  const holePixels: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (isHole[i]) holePixels.push(i);
  }
  const nnf = new Int32Array(count); // source center index per hole pixel
  const pickSource = (): number => validSources[(rand() * validSources.length) | 0];

  // Init: random source per hole pixel, and seed the working color from it.
  for (const p of holePixels) {
    const src = pickSource();
    nnf[p] = src;
    workR[p] = data[src * 4];
    workG[p] = data[src * 4 + 1];
    workB[p] = data[src * 4 + 2];
  }

  const area = patchSize * patchSize; // every offset contributes (target is clamped, never skipped)
  // Opt-in context mask: excluded non-hole target pixels are skipped. Sources are fully clean, so only the target side
  // can hold one, and the pixels used depend on the target alone.
  const skipContext = options.ignoreExcludedContext && exclude ? exclude : null;
  const usedArea = skipContext ? new Float64Array(count) : null;
  if (skipContext && usedArea) {
    for (let i = 0; i < count; i += 1) {
      if (!isHole[i]) continue;
      const px = i % width;
      const py = (i / width) | 0;
      let used = 0;
      for (let dy = -half; dy <= half; dy += 1) {
        const tyy = clampInt(py + dy, 0, height - 1);
        for (let dx = -half; dx <= half; dx += 1) {
          const ti = tyy * width + clampInt(px + dx, 0, width - 1);
          if (isHole[ti] || !skipContext[ti]) used += 1;
        }
      }
      usedArea[i] = used; // >= 1: the hole pixel itself always counts
    }
  }
  const maskedPatchDistance = (tx: number, ty: number, scx: number, scy: number, cutoff: number): number => {
    const used = usedArea![ty * width + tx]!;
    const rawCutoff = cutoff * used;
    let sum = 0;
    for (let dy = -half; dy <= half; dy += 1) {
      const tyy = clampInt(ty + dy, 0, height - 1);
      const syy = scy + dy;
      for (let dx = -half; dx <= half; dx += 1) {
        const ti = tyy * width + clampInt(tx + dx, 0, width - 1);
        if (!isHole[ti] && skipContext![ti]) continue;
        const si = syy * width + scx + dx;
        const dr = workR[ti] - data[si * 4];
        const dg = workG[ti] - data[si * 4 + 1];
        const db = workB[ti] - data[si * 4 + 2];
        sum += dr * dr + dg * dg + db * db;
      }
      if (sum >= rawCutoff) return Number.POSITIVE_INFINITY;
    }
    return sum / used;
  };
  const unmaskedPatchDistance = (tx: number, ty: number, scx: number, scy: number, cutoff: number): number => {
    // `cutoff` is the incumbent's normalized distance, so `cutoff * area` is its
    // RAW total. Bail only once the (monotonically increasing) running raw sum
    // exceeds that total — the standard safe early-out. Using the partial pixel
    // count here instead would compare prefix *averages* and wrongly reject
    // patches whose early rows are noisy but whole-patch distance is better.
    const rawCutoff = cutoff * area;
    let sum = 0;
    for (let dy = -half; dy <= half; dy += 1) {
      const tyy = clampInt(ty + dy, 0, height - 1);
      const syy = scy + dy;
      for (let dx = -half; dx <= half; dx += 1) {
        const txx = clampInt(tx + dx, 0, width - 1);
        const sxx = scx + dx;
        const ti = tyy * width + txx;
        const si = syy * width + sxx;
        const dr = workR[ti] - data[si * 4];
        const dg = workG[ti] - data[si * 4 + 1];
        const db = workB[ti] - data[si * 4 + 2];
        sum += dr * dr + dg * dg + db * db;
      }
      if (sum >= rawCutoff) {
        return Number.POSITIVE_INFINITY; // already worse than the incumbent
      }
    }
    return sum / area;
  };
  // Per target pixel: a fully usable patch (`usedArea === area`) takes the unmasked function. That is exact: the masked
  // loop visits the same clamped pixels in the same order, never skips one, compares against `cutoff * used` with
  // `used === area`, and returns `sum / used`, so both return the identical double (and the same early exit).
  const distanceFor = (p: number) => {
    const pick = usedArea && usedArea[p] !== area ? maskedPatchDistance : unmaskedPatchDistance;
    const probe = patchDistanceProbe.compare;
    if (!probe || !usedArea) return pick;
    return (tx: number, ty: number, scx: number, scy: number, cutoff: number) => {
      const picked = pick(tx, ty, scx, scy, cutoff);
      probe(maskedPatchDistance(tx, ty, scx, scy, cutoff), picked, pick === unmaskedPatchDistance);
      return picked;
    };
  };

  const maxRadius = Math.max(width, height);

  for (let iter = 0; iter < iterations; iter += 1) {
    const forward = iter % 2 === 0;
    const start = forward ? 0 : holePixels.length - 1;
    const end = forward ? holePixels.length : -1;
    const step = forward ? 1 : -1;

    // --- Search: propagation + random search ---
    for (let k = start; k !== end; k += step) {
      const p = holePixels[k];
      const px = p % width;
      const py = (p / width) | 0;
      const patchDistance = distanceFor(p);

      let bestSrc = nnf[p];
      let bestDist = patchDistance(px, py, bestSrc % width, (bestSrc / width) | 0, Number.POSITIVE_INFINITY);

      // Propagation: try the offset that worked for the previous neighbour.
      const neighborOffsets = forward
        ? [-1, -width] // left, up
        : [1, width]; // right, down
      for (const off of neighborOffsets) {
        const q = p + off;
        if (q < 0 || q >= count || !isHole[q]) continue;
        const qSrc = nnf[q];
        // The neighbour's source, shifted by the same step toward this pixel.
        const shift = off === -1 ? 1 : off === 1 ? -1 : off === -width ? width : -width;
        const candidate = qSrc + shift;
        const ccx = candidate % width;
        const ccy = (candidate / width) | 0;
        if (candidate < 0 || candidate >= count || !isValidSource[candidate]) continue;
        const dist = patchDistance(px, py, ccx, ccy, bestDist);
        if (dist < bestDist) {
          bestDist = dist;
          bestSrc = candidate;
        }
      }

      // Random search: exponentially shrinking windows around the best source.
      const bcx = bestSrc % width;
      const bcy = (bestSrc / width) | 0;
      let radius = maxRadius;
      while (radius >= 1) {
        const rx = clampInt(Math.round(bcx + (rand() * 2 - 1) * radius), minCenter, maxCenterX);
        const ry = clampInt(Math.round(bcy + (rand() * 2 - 1) * radius), minCenter, maxCenterY);
        const candidate = ry * width + rx;
        if (isValidSource[candidate]) {
          const dist = patchDistance(px, py, rx, ry, bestDist);
          if (dist < bestDist) {
            bestDist = dist;
            bestSrc = candidate;
          }
        }
        radius = (radius / 2) | 0;
      }

      nnf[p] = bestSrc;
    }

    // --- Vote: each hole pixel = average of source pixels mapped to it ---
    const accR = new Float32Array(count);
    const accG = new Float32Array(count);
    const accB = new Float32Array(count);
    const accN = new Float32Array(count);
    for (const p of holePixels) {
      const px = p % width;
      const py = (p / width) | 0;
      const src = nnf[p];
      const scx = src % width;
      const scy = (src / width) | 0;
      for (let dy = -half; dy <= half; dy += 1) {
        const tyy = py + dy;
        if (tyy < 0 || tyy >= height) continue;
        const syy = scy + dy;
        for (let dx = -half; dx <= half; dx += 1) {
          const txx = px + dx;
          if (txx < 0 || txx >= width) continue;
          const ti = tyy * width + txx;
          if (!isHole[ti]) continue; // only update hole pixels
          const si = syy * width + (scx + dx);
          accR[ti] += data[si * 4];
          accG[ti] += data[si * 4 + 1];
          accB[ti] += data[si * 4 + 2];
          accN[ti] += 1;
        }
      }
    }
    for (const p of holePixels) {
      if (accN[p] > 0) {
        workR[p] = accR[p] / accN[p];
        workG[p] = accG[p] / accN[p];
        workB[p] = accB[p] / accN[p];
      }
    }
  }

  // Write the synthesized hole back (alpha preserved from the original).
  for (const p of holePixels) {
    out.data[p * 4] = Math.round(workR[p]);
    out.data[p * 4 + 1] = Math.round(workG[p]);
    out.data[p * 4 + 2] = Math.round(workB[p]);
  }
  return result(out, validSources.length);
}

function flatFill(out: InpaintImage, isHole: Uint8Array, r: number, g: number, b: number): InpaintImage {
  for (let i = 0; i < isHole.length; i += 1) {
    if (isHole[i]) {
      out.data[i * 4] = Math.round(r);
      out.data[i * 4 + 1] = Math.round(g);
      out.data[i * 4 + 2] = Math.round(b);
    }
  }
  return out;
}
