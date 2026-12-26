/**
 * Shared dense Gaussian elimination with partial pivoting (`A * x = b`) for small panorama systems
 * (normalized DLT homographies, LM normal equations, bundle adjustment, and exposure gain systems).
 */
export function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = new Float64Array(n * (n + 1));
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) M[r * (n + 1) + c] = A[r * n + c]!;
    M[r * (n + 1) + n] = b[r]!;
  }
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col * (n + 1) + col]!);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(M[r * (n + 1) + col]!);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (pivotRow !== col) {
      for (let c = col; c <= n; c += 1) {
        const t = M[col * (n + 1) + c]!;
        M[col * (n + 1) + c] = M[pivotRow * (n + 1) + c]!;
        M[pivotRow * (n + 1) + c] = t;
      }
    }
    const piv = M[col * (n + 1) + col]!;
    for (let r = col + 1; r < n; r += 1) {
      const f = M[r * (n + 1) + col]! / piv;
      if (f === 0) continue;
      for (let c = col + 1; c <= n; c += 1) {
        M[r * (n + 1) + c] = M[r * (n + 1) + c]! - f * M[col * (n + 1) + c]!;
      }
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r -= 1) {
    let s = M[r * (n + 1) + n]!;
    for (let c = r + 1; c < n; c += 1) s -= M[r * (n + 1) + c]! * x[c]!;
    x[r] = s / M[r * (n + 1) + r]!;
  }
  return x;
}
