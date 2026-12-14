/**
 * Weighted Voronoi Stippling (Lloyd's method).
 *
 * Secord, "Weighted Voronoi Stippling" (NPAR 2002), built on Lloyd's algorithm for
 * Centroidal Voronoi Tessellations (Lloyd 1957). Stipple points are scattered with
 * a density proportional to image darkness, then repeatedly relaxed: each point
 * moves to the *density-weighted centroid* of its Voronoi cell. After a few
 * iterations the points are evenly spaced within tonal regions — denser where the
 * image is dark — reproducing the look of hand-drawn pen-and-ink stippling.
 *
 * The Voronoi assignment + relaxation run at a bounded working resolution (like the
 * seam-carving / PatchMatch ops) and use a rebuilt spatial grid for approximate
 * nearest-point queries (exact nearest is unnecessary — Lloyd converges regardless).
 * The dots are then rendered at full output resolution onto a white "paper". The
 * randomness is a seeded `mulberry32` so the result is deterministic and testable.
 * Pure, no GPU. Alpha preserved.
 */

import { REC709, type RgbaImage } from './rgbaImage';

export interface StippleOptions {
  /** Max long edge of the working resolution for relaxation. Default 360. */
  workingEdge?: number;
  /** Stipple count factor (points ≈ meanDarkness · area · this). Default 0.05. */
  density?: number;
  /** Lloyd relaxation iterations. Default 6. */
  iterations?: number;
  /** Dot radius in OUTPUT pixels. Default 1.4. */
  dotRadius?: number;
  /** PRNG seed. Default 1. */
  seed?: number;
}

const MAX_POINTS = 6000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stipple an image. Returns a new black-on-white image; the input is not mutated
 * and the original alpha channel is preserved (transparent pixels stay invisible).
 */
export function stipple(img: RgbaImage, options: StippleOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const workingEdge = Math.max(16, Math.floor(options.workingEdge ?? 360));
  const densityFactor = Math.max(0.0001, options.density ?? 0.05);
  const iterations = Math.max(1, Math.floor(options.iterations ?? 6));
  const dotRadius = Math.max(0.5, options.dotRadius ?? 1.4);
  const rand = mulberry32((options.seed ?? 1) >>> 0);

  // Working resolution (downsampled so relaxation is bounded).
  const scale = Math.min(1, workingEdge / Math.max(width, height));
  const wW = Math.max(2, Math.round(width * scale));
  const wH = Math.max(2, Math.round(height * scale));

  // Density field ρ = darkness in [0,1] at working resolution (nearest sample).
  const density = new Float32Array(wW * wH);
  let totalDensity = 0;
  for (let y = 0; y < wH; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y / wH) * height));
    for (let x = 0; x < wW; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x / wW) * width));
      const i = (sy * width + sx) * 4;
      const luma = (data[i] * REC709[0] + data[i + 1] * REC709[1] + data[i + 2] * REC709[2]) / 255;
      // Transparent regions get no density so they neither inflate the dot count
      // nor attract relaxation (their RGB under alpha=0 is arbitrary).
      const d = data[i + 3] === 0 ? 0 : 1 - luma; // darker → denser
      density[y * wW + x] = d;
      totalDensity += d;
    }
  }

  // Paper: paint opaque pixels white, keep original alpha.
  for (let p = 0; p < width * height; p += 1) {
    out.data[p * 4] = 255;
    out.data[p * 4 + 1] = 255;
    out.data[p * 4 + 2] = 255;
    // alpha preserved from the copy.
  }

  const nPoints = Math.min(MAX_POINTS, Math.round(totalDensity * densityFactor));
  if (nPoints <= 0 || totalDensity <= 0) return out; // essentially blank/white image → no dots

  // Density CDF so every fallback draw lands on ink, never on blank paper.
  const cdf = new Float64Array(wW * wH);
  {
    let acc = 0;
    for (let k = 0; k < wW * wH; k += 1) {
      acc += density[k];
      cdf[k] = acc;
    }
  }
  const cdfTotal = cdf[wW * wH - 1];
  const drawFromDensity = (i: number): void => {
    const u = rand() * cdfTotal;
    let lo = 0;
    let hi = wW * wH - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid] <= u) lo = mid + 1;
      else hi = mid;
    }
    px[i] = (lo % wW) + rand();
    py[i] = Math.floor(lo / wW) + rand();
  };

  // Initialise points by rejection sampling weighted by density.
  const px = new Float32Array(nPoints);
  const py = new Float32Array(nPoints);
  {
    let placed = 0;
    let guard = 0;
    const guardMax = nPoints * 400 + 1000;
    while (placed < nPoints && guard < guardMax) {
      guard += 1;
      const x = rand() * wW;
      const y = rand() * wH;
      const gx = Math.min(wW - 1, Math.floor(x));
      const gy = Math.min(wH - 1, Math.floor(y));
      if (rand() <= density[gy * wW + gx]) {
        px[placed] = x;
        py[placed] = y;
        placed += 1;
      }
    }
    // If rejection sampling fell short (very light image), draw the rest from the density CDF.
    for (; placed < nPoints; placed += 1) drawFromDensity(placed);
  }

  // Lloyd relaxation with a rebuilt spatial grid for approximate nearest queries.
  const cellSize = Math.max(1, Math.round(Math.sqrt((wW * wH) / nPoints)));
  const gw = Math.max(1, Math.ceil(wW / cellSize));
  const gh = Math.max(1, Math.ceil(wH / cellSize));

  const sumX = new Float64Array(nPoints);
  const sumY = new Float64Array(nPoints);
  const sumW = new Float64Array(nPoints);

  for (let iter = 0; iter < iterations; iter += 1) {
    // Build grid: cellStart/cellCount via counting sort over cell index.
    const cellOf = new Int32Array(nPoints);
    const cellCount = new Int32Array(gw * gh);
    for (let i = 0; i < nPoints; i += 1) {
      let cx = Math.floor(px[i] / cellSize);
      let cy = Math.floor(py[i] / cellSize);
      if (cx < 0) cx = 0;
      else if (cx >= gw) cx = gw - 1;
      if (cy < 0) cy = 0;
      else if (cy >= gh) cy = gh - 1;
      const c = cy * gw + cx;
      cellOf[i] = c;
      cellCount[c] += 1;
    }
    const cellStart = new Int32Array(gw * gh + 1);
    for (let c = 0; c < gw * gh; c += 1) cellStart[c + 1] = cellStart[c] + cellCount[c];
    const cellItems = new Int32Array(nPoints);
    const cursor = cellStart.slice(0, gw * gh);
    for (let i = 0; i < nPoints; i += 1) {
      const c = cellOf[i];
      cellItems[cursor[c]] = i;
      cursor[c] += 1;
    }

    sumX.fill(0);
    sumY.fill(0);
    sumW.fill(0);

    // Assign each working pixel to its (approximate) nearest point.
    for (let y = 0; y < wH; y += 1) {
      const pcy = Math.min(gh - 1, Math.floor(y / cellSize));
      for (let x = 0; x < wW; x += 1) {
        const w = density[y * wW + x];
        const pcx = Math.min(gw - 1, Math.floor(x / cellSize));

        let best = -1;
        let bestDist = Infinity;
        // Expand rings until a candidate is found, then one extra ring for safety.
        let found = false;
        let extra = 1;
        for (let ring = 0; ring <= gw + gh; ring += 1) {
          const x0 = Math.max(0, pcx - ring);
          const x1 = Math.min(gw - 1, pcx + ring);
          const y0 = Math.max(0, pcy - ring);
          const y1 = Math.min(gh - 1, pcy + ring);
          for (let cy = y0; cy <= y1; cy += 1) {
            for (let cx = x0; cx <= x1; cx += 1) {
              // Only the ring shell (skip interior already scanned).
              if (ring > 0 && cx > x0 && cx < x1 && cy > y0 && cy < y1) continue;
              const c = cy * gw + cx;
              for (let k = cellStart[c]; k < cellStart[c + 1]; k += 1) {
                const pi = cellItems[k];
                const dx = px[pi] - x;
                const dy = py[pi] - y;
                const dd = dx * dx + dy * dy;
                if (dd < bestDist) {
                  bestDist = dd;
                  best = pi;
                }
              }
            }
          }
          if (found) {
            extra -= 1;
            if (extra < 0) break;
          } else if (best >= 0) {
            found = true;
          }
          if (x0 === 0 && y0 === 0 && x1 === gw - 1 && y1 === gh - 1) break;
        }

        if (best >= 0) {
          sumX[best] += w * x;
          sumY[best] += w * y;
          sumW[best] += w;
        }
      }
    }

    // Move each point to its density-weighted centroid. Empty cells reseed from the
    // density CDF, except on the final pass, where they are left for the renderer to skip.
    const lastIter = iter === iterations - 1;
    for (let i = 0; i < nPoints; i += 1) {
      if (sumW[i] > 1e-6) {
        px[i] = sumX[i] / sumW[i];
        py[i] = sumY[i] / sumW[i];
      } else if (!lastIter) {
        drawFromDensity(i);
      }
    }
  }

  // Render dots at full output resolution.
  const invScaleX = width / wW;
  const invScaleY = height / wH;
  const r = dotRadius;
  const rCeil = Math.ceil(r + 0.5);
  for (let i = 0; i < nPoints; i += 1) {
    // A point whose final cell holds no density would be a dot on blank paper.
    if (sumW[i] <= 1e-6) continue;
    const cx = (px[i] + 0.5) * invScaleX;
    const cy = (py[i] + 0.5) * invScaleY;
    const x0 = Math.max(0, Math.floor(cx - rCeil));
    const x1 = Math.min(width - 1, Math.ceil(cx + rCeil));
    const y0 = Math.max(0, Math.floor(cy - rCeil));
    const y1 = Math.min(height - 1, Math.ceil(cy + rCeil));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        let coverage = r + 0.5 - dist; // 1px anti-aliased edge
        if (coverage <= 0) continue;
        if (coverage > 1) coverage = 1;
        const p = (y * width + x) * 4;
        // Darkest wins (overlapping dots stay dark).
        const ink = Math.round(255 * (1 - coverage));
        if (ink < out.data[p]) {
          out.data[p] = ink;
          out.data[p + 1] = ink;
          out.data[p + 2] = ink;
        }
      }
    }
  }

  return out;
}
