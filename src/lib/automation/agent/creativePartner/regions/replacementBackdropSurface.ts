import { srgbToLinearChannel } from '@/lib/color/color';

// The backdrop of a product photo as one smooth surface, carried on behind the product and through its shadow. It tells
// what shows the backdrop from what only resembles it: both questions need its colour where the product hides it.

/** Linear light by 8-bit code. */
export const LINEAR: Float64Array = /* @__PURE__ */ Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const DEGREE = 4;
/** Powers of x and y: light falls off in a curve, and once more where a wall meets the floor. */
const TERMS: readonly (readonly [number, number])[] = /* @__PURE__ */ Array.from({ length: (DEGREE + 1) ** 2 }, (_, n) => [Math.floor(n / (DEGREE + 1)), n % (DEGREE + 1)] as const).filter(([a, b]) => a + b <= DEGREE);
/** Pixels between the points the surface is kept at. */
export const CELL = 8;

/** The clear backdrop in linear light, and how far clear backdrop strays from it, as a share of its light. */
export interface BackdropSurface {
  readonly noise: number;
  at(x: number, y: number, c: number): number;
}

function solve(a: Float64Array, rhs: Float64Array, n: number, sides: number): boolean {
  for (let p = 0; p < n; p += 1) {
    let best = p;
    for (let r = p + 1; r < n; r += 1) if (Math.abs(a[r * n + p]!) > Math.abs(a[best * n + p]!)) best = r;
    if (Math.abs(a[best * n + p]!) < 1e-9) return false;
    for (let c = 0; c < n; c += 1) { const t = a[p * n + c]!; a[p * n + c] = a[best * n + c]!; a[best * n + c] = t; }
    for (let c = 0; c < sides; c += 1) { const t = rhs[p * sides + c]!; rhs[p * sides + c] = rhs[best * sides + c]!; rhs[best * sides + c] = t; }
    for (let r = 0; r < n; r += 1) if (r !== p) {
      const f = a[r * n + p]! / a[p * n + p]!;
      for (let c = p; c < n; c += 1) a[r * n + c]! -= f * a[p * n + c]!;
      for (let c = 0; c < sides; c += 1) rhs[r * sides + c]! -= f * rhs[p * sides + c]!;
    }
  }
  for (let p = 0; p < n; p += 1) for (let c = 0; c < sides; c += 1) rhs[p * sides + c]! /= a[p * n + p]!;
  return true;
}

/**
 * Fits the backdrop outside the matte. Samples darker than the surface lose their weight, so a shadow does not pull it
 * down; one average would call the dim side of an evenly lit sweep a shadow. Null where there is no smooth, light
 * backdrop to fit.
 */
export function fitBackdrop(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): BackdropSurface | null {
  const span = Math.min(width, height), n = TERMS.length, clear = Math.max(4, Math.round(span / 80)), pitch = Math.max(CELL, Math.round(span / 72));
  const rows: number[] = [], logs: number[] = [], term = new Float64Array(n);
  const terms = (x: number, y: number): void => {
    const u = x / width * 2 - 1, v = y / height * 2 - 1;
    for (let t = 0; t < n; t += 1) term[t] = u ** TERMS[t]![0] * v ** TERMS[t]![1];
  };
  for (let y = 3; y < height - 3; y += pitch) for (let x = 3; x < width - 3; x += pitch) {
    let free = true;
    for (let dy = -clear; dy <= clear && free; dy += clear) for (let dx = -clear; dx <= clear; dx += clear) {
      const nx = Math.max(0, Math.min(width - 1, x + dx)), ny = Math.max(0, Math.min(height - 1, y + dy));
      if (alpha[ny * width + nx]! > 0) { free = false; break; }
    }
    if (!free) continue;
    terms(x, y);
    for (let t = 0; t < n; t += 1) rows.push(term[t]!);
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) sum += LINEAR[rgba[((y + dy) * width + x + dx) * 4 + c]!]!;
      logs.push(Math.log(Math.max(1e-4, sum / 25)));
    }
  }
  const count = logs.length / 3;
  if (count < 60) return null;
  const weight = new Float64Array(count).fill(1), off = new Float64Array(count);
  let surface = new Float64Array(n * 3), noise = 1;
  for (let pass = 0; pass < 12; pass += 1) {
    const a = new Float64Array(n * n), rhs = new Float64Array(n * 3);
    for (let s = 0; s < count; s += 1) {
      const w = weight[s]!;
      for (let p = 0; p < n; p += 1) {
        const v = rows[s * n + p]! * w;
        for (let q = 0; q < n; q += 1) a[p * n + q]! += v * rows[s * n + q]!;
        for (let c = 0; c < 3; c += 1) rhs[p * 3 + c]! += v * logs[s * 3 + c]!;
      }
    }
    for (let p = 0; p < n; p += 1) a[p * n + p]! += 1e-3;
    if (!solve(a, rhs, n, 3)) return null;
    surface = rhs;
    const spread: number[] = [];
    for (let s = 0; s < count; s += 1) {
      let r = 0;
      for (let c = 0; c < 3; c += 1) { let v = 0; for (let p = 0; p < n; p += 1) v += rows[s * n + p]! * surface[p * 3 + c]!; r += (logs[s * 3 + c]! - v) / 3; }
      off[s] = r;
      if (r > -0.02) spread.push(Math.abs(r));
    }
    spread.sort((p, q) => p - q);
    noise = Math.max(0.002, (spread[spread.length >> 1] ?? 1) * 1.5);
    for (let s = 0; s < count; s += 1) { const under = -off[s]! - 2 * noise; weight[s] = under > 0 ? Math.exp(-((under / (2 * noise)) ** 2)) + 1e-4 : 1; }
  }
  let used = 0, level = 0;
  for (let s = 0; s < count; s += 1) if (weight[s]! > 0.5) { used += 1; level += (logs[s * 3]! + logs[s * 3 + 1]! + logs[s * 3 + 2]!) / 3; }
  // Texture, a busy scene, or a backdrop too dark to tell shadow from.
  if (noise > 0.05 || !(Math.exp(level / used) >= 0.1)) return null;
  // The surface is smooth, so it is read from a coarse grid.
  const gw = Math.ceil(width / CELL) + 2, gh = Math.ceil(height / CELL) + 2, grid = new Float32Array(gw * gh * 3);
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    terms(gx * CELL, gy * CELL);
    for (let c = 0; c < 3; c += 1) { let v = 0; for (let p = 0; p < n; p += 1) v += term[p]! * surface[p * 3 + c]!; grid[(gy * gw + gx) * 3 + c] = Math.exp(v); }
  }
  return {
    noise,
    at(x, y, c) {
      const u = x / CELL, v = y / CELL, gx = Math.floor(u), gy = Math.floor(v), fx = u - gx, fy = v - gy, o = (gy * gw + gx) * 3 + c;
      return (grid[o]! * (1 - fx) + grid[o + 3]! * fx) * (1 - fy) + (grid[o + gw * 3]! * (1 - fx) + grid[o + gw * 3 + 3]! * fx) * fy;
    },
  };
}
