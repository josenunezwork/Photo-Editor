/**
 * Small dense linear system solver (`A * x = b`) via Gaussian elimination with partial pivoting.
 * Pure math, zero DOM or React dependencies — shared across photo alignment and panorama geometry.
 */

export function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const stride = n + 1;
  const M = new Float64Array(n * stride);
  for (let r = 0; r < n; r += 1) {
    const aOff = r * n;
    const mOff = r * stride;
    for (let c = 0; c < n; c += 1) M[mOff + c] = A[aOff + c]!;
    M[mOff + n] = b[r]!;
  }

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col * stride + col]!);
    for (let r = col + 1; r < n; r += 1) {
      const abs = Math.abs(M[r * stride + col]!);
      if (abs > maxAbs) {
        maxAbs = abs;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxAbs) || maxAbs < 1e-13) return null;
    if (pivotRow !== col) {
      const cOff = col * stride;
      const pOff = pivotRow * stride;
      for (let c = col; c <= n; c += 1) {
        const tmp = M[cOff + c]!;
        M[cOff + c] = M[pOff + c]!;
        M[pOff + c] = tmp;
      }
    }
    const cOff = col * stride;
    const pivot = M[cOff + col]!;
    for (let r = col + 1; r < n; r += 1) {
      const rOff = r * stride;
      const factor = M[rOff + col]! / pivot;
      if (factor === 0) continue;
      for (let c = col + 1; c <= n; c += 1) {
        M[rOff + c] = M[rOff + c]! - factor * M[cOff + c]!;
      }
    }
  }

  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r -= 1) {
    const rOff = r * stride;
    let sum = M[rOff + n]!;
    for (let c = r + 1; c < n; c += 1) sum -= M[rOff + c]! * x[c]!;
    const diag = M[rOff + r]!;
    if (!Number.isFinite(diag) || Math.abs(diag) < 1e-13) return null;
    const val = sum / diag;
    if (!Number.isFinite(val)) return null;
    x[r] = val;
  }
  return x;
}
