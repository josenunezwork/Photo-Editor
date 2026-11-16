/**
 * Poisson / harmonic fill — gradient-domain hole filling.
 *
 * This is the math behind Photoshop's healing brush and "Paste seamlessly":
 * instead of copying pixels, it reconstructs the masked region by solving
 * Laplace's equation ∇²f = 0 on the hole interior with the surrounding pixels as
 * a fixed (Dirichlet) boundary. The solution is the smoothest possible surface
 * that exactly matches the boundary colour — perfect for erasing scratches,
 * power lines, or small objects sitting on a smooth/gradient background, where a
 * texture-copy fill would look busy.
 *
 * Solved per RGB channel with Gauss–Seidel + successive over-relaxation (SOR)
 * for fast convergence. Pure, deterministic (no RNG), no GPU.
 */

export interface PoissonImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PoissonOptions {
  /** Solver sweeps. Default: auto (~1.5 × the larger region dimension, capped). */
  iterations?: number;
  /** SOR relaxation factor in (1, 2). Higher converges faster but less stably. Default 1.9. */
  omega?: number;
}

/**
 * Fill the masked region of `image` by solving Laplace's equation with the
 * surrounding pixels as the boundary. `mask` is one byte per pixel; non-zero =
 * hole. Returns a new image; the input is not mutated.
 */
export function solveLaplaceFill(image: PoissonImage, mask: Uint8Array, options: PoissonOptions = {}): PoissonImage {
  const { width, height, data } = image;
  const out: PoissonImage = { width, height, data: new Uint8ClampedArray(data) };

  const hole: number[] = [];
  let boundarySum = 0;
  let boundaryCount = 0;
  for (let i = 0; i < width * height; i += 1) {
    if (mask[i]) hole.push(i);
  }
  if (hole.length === 0) return out;

  const omega = Math.min(1.99, Math.max(1, options.omega ?? 1.9));
  const iterations = Math.max(
    1,
    Math.floor(options.iterations ?? Math.min(1500, 1.5 * Math.max(width, height))),
  );

  const holeCount = hole.length;
  const holeIndices = new Int32Array(holeCount);
  const holeInterior = new Uint8Array(holeCount);
  for (let k = 0; k < holeCount; k += 1) {
    const p = hole[k]!;
    holeIndices[k] = p;
    const x = p % width;
    const y = (p / width) | 0;
    if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
      holeInterior[k] = 1;
    }
  }

  // Solve each channel independently on a float grid seeded from the source.
  const f = new Float64Array(width * height);
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < width * height; i += 1) f[i] = data[i * 4 + c]!;

    // Seed hole pixels with the mean boundary value for a faster start.
    boundarySum = 0;
    boundaryCount = 0;
    for (let k = 0; k < holeCount; k += 1) {
      const p = holeIndices[k]!;
      const x = p % width;
      const y = (p / width) | 0;
      if (x > 0 && !mask[p - 1]) { boundarySum += f[p - 1]!; boundaryCount += 1; }
      if (x < width - 1 && !mask[p + 1]) { boundarySum += f[p + 1]!; boundaryCount += 1; }
      if (y > 0 && !mask[p - width]) { boundarySum += f[p - width]!; boundaryCount += 1; }
      if (y < height - 1 && !mask[p + width]) { boundarySum += f[p + width]!; boundaryCount += 1; }
    }
    const seed = boundaryCount > 0 ? boundarySum / boundaryCount : data[holeIndices[0]! * 4 + c]!;
    for (let k = 0; k < holeCount; k += 1) f[holeIndices[k]!] = seed;

    // Gauss–Seidel with SOR. Boundary (known) pixels stay fixed; for hole pixels
    // on the image edge, missing neighbours are dropped (Neumann-like), so the
    // averaging count adapts. Interior pixels always average four neighbours
    // (`* 0.25` is IEEE-754 bit-exact with `/ 4`) without per-step modulo checks.
    for (let iter = 0; iter < iterations; iter += 1) {
      for (let k = 0; k < holeCount; k += 1) {
        const p = holeIndices[k]!;
        if (holeInterior[k] === 1) {
          const gaussSeidel = (f[p - 1]! + f[p + 1]! + f[p - width]! + f[p + width]!) * 0.25;
          f[p] = f[p]! + omega * (gaussSeidel - f[p]!);
          continue;
        }
        const x = p % width;
        const y = (p / width) | 0;
        let sum = 0;
        let n = 0;
        if (x > 0) { sum += f[p - 1]!; n += 1; }
        if (x < width - 1) { sum += f[p + 1]!; n += 1; }
        if (y > 0) { sum += f[p - width]!; n += 1; }
        if (y < height - 1) { sum += f[p + width]!; n += 1; }
        if (n > 0) {
          const gaussSeidel = sum / n;
          f[p] = f[p]! + omega * (gaussSeidel - f[p]!);
        }
      }
    }

    for (let k = 0; k < holeCount; k += 1) {
      const p = holeIndices[k]!;
      const v = Math.round(f[p]!);
      out.data[p * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }

  return out;
}
