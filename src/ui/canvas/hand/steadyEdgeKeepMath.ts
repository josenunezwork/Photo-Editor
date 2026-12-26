/**
 * Pure pixel math for Steady "Keep to the edge": computes a local minimax geodesic mask in perceptual OKLab
 * from one or more seed points, and refines full-size boundary tiles without multi-pass boundary blur.
 * Runs cleanly on both the main thread and inside `steady.worker.ts`.
 */
import { eyeColor, eyePlane, type HandPhoto } from '@/lib/hand/snapPath';

export interface SeedStats {
  readonly c0: number;
  readonly c1: number;
  readonly c2: number;
  readonly spread: number;
}

export interface EdgeKeepMaskOptions {
  readonly seedRadius?: number;
  readonly blurRadius?: number;
  readonly blurPasses?: number;
  readonly allowedMask?: Uint8Array | null;
  /** Optional precomputed eye-color plane (avoids re-converting pixels outside `allowedMask`). */
  readonly precomputedPlane?: Float32Array | null;
}

export interface RefineEdgeKeepTileJob {
  readonly photo: HandPhoto;
  readonly coarseVals: Float32Array;
  readonly seedStats: SeedStats;
  readonly bandPx: number;
  /** Optional local seed positions inside this tile (used as fallback when coarse band has no inner border). */
  readonly fallbackSeeds: readonly { readonly x: number; readonly y: number }[];
}

/** Compact binary min-heap for O(N log N) geodesic expansion; pops every pixel at most once. */
class PixelMinHeap {
  private keys = new Float32Array(1024);
  private vals = new Int32Array(1024);
  size = 0;

  push(key: number, val: number): void {
    if (this.size >= this.keys.length) {
      const nextKeys = new Float32Array(this.keys.length * 2);
      const nextVals = new Int32Array(this.vals.length * 2);
      nextKeys.set(this.keys);
      nextVals.set(this.vals);
      this.keys = nextKeys;
      this.vals = nextVals;
    }
    let i = this.size;
    this.size += 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.vals[i] = this.vals[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }

  pop(): number {
    const top = this.vals[0]!;
    this.size -= 1;
    if (this.size > 0) {
      const key = this.keys[this.size]!;
      const val = this.vals[this.size]!;
      let i = 0;
      const half = this.size >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < this.size && this.keys[r]! < this.keys[c]!) c = r;
        if (key <= this.keys[c]!) break;
        this.keys[i] = this.keys[c]!;
        this.vals[i] = this.vals[c]!;
        i = c;
      }
      this.keys[i] = key;
      this.vals[i] = val;
    }
    return top;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Separable box blur on a 3-channel eye-color plane (O(N)). Used only on coarse drag previews to calm fine
 * surface texture; full-size refinement runs with `blurRadius = 0` so sharp boundaries never erode inward.
 */
function smoothEyePlane(src: Float32Array, width: number, height: number, radius: number, passes = 1): Float32Array {
  if (radius <= 0 || passes <= 0) return src;
  const cur = new Float32Array(src);
  const tmp = new Float32Array(src.length);
  const win = radius * 2 + 1;

  for (let pass = 0; pass < passes; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let s0 = 0, s1 = 0, s2 = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = (row + clamp(k, 0, width - 1)) * 3;
        s0 += cur[idx]!; s1 += cur[idx + 1]!; s2 += cur[idx + 2]!;
      }
      for (let x = 0; x < width; x += 1) {
        const o = (row + x) * 3;
        tmp[o] = s0 / win; tmp[o + 1] = s1 / win; tmp[o + 2] = s2 / win;
        const add = (row + clamp(x + radius + 1, 0, width - 1)) * 3;
        const sub = (row + clamp(x - radius, 0, width - 1)) * 3;
        s0 += cur[add]! - cur[sub]!;
        s1 += cur[add + 1]! - cur[sub + 1]!;
        s2 += cur[add + 2]! - cur[sub + 2]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let s0 = 0, s1 = 0, s2 = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = (clamp(k, 0, height - 1) * width + x) * 3;
        s0 += tmp[idx]!; s1 += tmp[idx + 1]!; s2 += tmp[idx + 2]!;
      }
      for (let y = 0; y < height; y += 1) {
        const o = (y * width + x) * 3;
        cur[o] = s0 / win; cur[o + 1] = s1 / win; cur[o + 2] = s2 / win;
        const add = (clamp(y + radius + 1, 0, height - 1) * width + x) * 3;
        const sub = (clamp(y - radius, 0, height - 1) * width + x) * 3;
        s0 += tmp[add]! - tmp[sub]!;
        s1 += tmp[add + 1]! - tmp[sub + 1]!;
        s2 += tmp[add + 2]! - tmp[sub + 2]!;
      }
    }
  }
  return cur;
}

function measureSeed(plane: Float32Array, width: number, height: number, sx: number, sy: number, radius: number): SeedStats {
  const cx = clamp(Math.round(sx), 0, width - 1);
  const cy = clamp(Math.round(sy), 0, height - 1);
  const ci = (cy * width + cx) * 3;
  const ref0 = plane[ci]!;
  const ref1 = plane[ci + 1]!;
  const ref2 = plane[ci + 2]!;
  const r = clamp(Math.round(radius), 2, 7);

  let wSum = 0, s0 = 0, s1 = 0, s2 = 0;
  for (let dy = -r; dy <= r; dy += 1) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -r; dx <= r; dx += 1) {
      const x = cx + dx;
      if (x < 0 || x >= width || dx * dx + dy * dy > r * r + 1) continue;
      const i = (y * width + x) * 3;
      const d = Math.hypot(plane[i]! - ref0, plane[i + 1]! - ref1, plane[i + 2]! - ref2);
      const w = Math.exp(-d / 0.08);
      wSum += w;
      s0 += plane[i]! * w;
      s1 += plane[i + 1]! * w;
      s2 += plane[i + 2]! * w;
    }
  }
  const c0 = wSum > 0 ? s0 / wSum : ref0;
  const c1 = wSum > 0 ? s1 / wSum : ref1;
  const c2 = wSum > 0 ? s2 / wSum : ref2;

  let varSum = 0;
  for (let dy = -r; dy <= r; dy += 1) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -r; dx <= r; dx += 1) {
      const x = cx + dx;
      if (x < 0 || x >= width || dx * dx + dy * dy > r * r + 1) continue;
      const i = (y * width + x) * 3;
      const d = Math.hypot(plane[i]! - ref0, plane[i + 1]! - ref1, plane[i + 2]! - ref2);
      const w = Math.exp(-d / 0.08);
      varSum += w * ((plane[i]! - c0) ** 2 + (plane[i + 1]! - c1) ** 2 + (plane[i + 2]! - c2) ** 2);
    }
  }
  const spread = clamp(Math.sqrt(wSum > 0 ? varSum / wSum : 0), 0.02, 0.062);
  return { c0, c1, c2, spread };
}

/**
 * Computes a soft [0..1] minimax edge-barrier mask on `photo` starting from `seed`.
 * Uses directional backward steps (`q` vs `p` and `p - step`) instead of central-difference gradients so sharp
 * step boundaries keep `alpha = 1` right up to the last interior pixel instead of eroding 1-2 px inward.
 */
export function computeEdgeKeepMask(
  photo: HandPhoto,
  seed: { readonly x: number; readonly y: number } | { readonly indices: readonly number[]; readonly stats: SeedStats },
  options: EdgeKeepMaskOptions = {},
): { readonly alpha: Float32Array; readonly stats: SeedStats } {
  const { width, height } = photo;
  const n = width * height;
  const blurRadius = options.blurRadius ?? (Math.min(width, height) >= 64 ? 1 : 0);
  const blurPasses = options.blurPasses ?? 1;
  const rawPlane = options.precomputedPlane ?? eyePlane(photo);
  const plane = blurRadius > 0 ? smoothEyePlane(rawPlane, width, height, blurRadius, blurPasses) : rawPlane;

  let stats: SeedStats;
  let seedIndices: number[];
  if ('indices' in seed) {
    stats = seed.stats;
    seedIndices = [...seed.indices];
  } else {
    stats = measureSeed(plane, width, height, seed.x, seed.y, options.seedRadius ?? 4);
    const sx = clamp(Math.round(seed.x), 0, width - 1);
    const sy = clamp(Math.round(seed.y), 0, height - 1);
    seedIndices = [sy * width + sx];
  }

  const spread = clamp(stats.spread, 0.02, 0.062);
  const low = Math.max(0.10, spread * 1.45 + 0.062);
  const high = low + 0.09;
  const stopCost = high + 0.02;

  const dist = new Float32Array(n).fill(Infinity);
  const settled = new Uint8Array(n);
  const heap = new PixelMinHeap();
  const allowed = options.allowedMask ?? null;

  for (const idx of seedIndices) {
    if (idx < 0 || idx >= n) continue;
    dist[idx] = 0;
    heap.push(0, idx);
  }

  const offsets = [
    [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
    [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414],
  ] as const;

  const { c0, c1, c2 } = stats;
  const stepTol = spread * 0.72;
  const backTol = spread * 0.95;
  const seedTol = Math.min(0.135, spread * 1.65 + 0.032);

  while (heap.size > 0) {
    const idx = heap.pop();
    if (settled[idx]) continue;
    settled[idx] = 1;
    const cur = dist[idx]!;
    if (cur >= stopCost) break;
    const y = Math.floor(idx / width);
    const x = idx - y * width;
    const pi = idx * 3;
    const p0 = plane[pi]!, p1 = plane[pi + 1]!, p2 = plane[pi + 2]!;

    for (let k = 0; k < 8; k += 1) {
      const [ox, oy, diag] = offsets[k]!;
      const nx = x + ox;
      const ny = y + oy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (settled[nIdx] || (allowed && allowed[nIdx] === 0)) continue;
      const qi = nIdx * 3;
      const q0 = plane[qi]!, q1 = plane[qi + 1]!, q2 = plane[qi + 2]!;
      const stepDiff = Math.hypot(q0 - p0, q1 - p1, q2 - p2);
      // Backward 2- and 3-pixel steps catch defocused lens ramps once `q` enters them, without peeking ahead across sharp edges.
      const b1i = (clamp(y - oy, 0, height - 1) * width + clamp(x - ox, 0, width - 1)) * 3;
      const b2i = (clamp(y - 2 * oy, 0, height - 1) * width + clamp(x - 2 * ox, 0, width - 1)) * 3;
      const backDiff1 = Math.hypot(q0 - plane[b1i]!, q1 - plane[b1i + 1]!, q2 - plane[b1i + 2]!) * 0.68;
      const backDiff2 = Math.hypot(q0 - plane[b2i]!, q1 - plane[b2i + 1]!, q2 - plane[b2i + 2]!) * 0.56;
      const backDiff = Math.max(backDiff1, backDiff2);
      const fromSeed = Math.hypot(q0 - c0, q1 - c1, q2 - c2);
      const barrier = Math.max(0, stepDiff - stepTol) * 1.75
        + Math.max(0, backDiff - backTol) * 1.15
        + Math.max(0, fromSeed - seedTol) * 1.65;
      const cand = Math.max(cur, barrier) + 0.00006 * diag;
      if (cand < dist[nIdx]! && cand <= stopCost) {
        dist[nIdx] = cand;
        heap.push(cand, nIdx);
      }
    }
  }

  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = dist[i]!;
    alpha[i] = d <= low ? 1 : d >= high ? 0 : 1 - smoothstep(low, high, d);
  }
  return { alpha, stats };
}

/**
 * Refines one full-resolution tile along the coarse transition band.
 * Completes the full 2D dilation (`allowed`) before placing inner seeds so horizontal edges never get
 * over-seeded, and runs with `blurRadius: 0` (adapting spread to unblurred interior texture) so sharp
 * boundaries stay pixel-exact with zero inward rim.
 */
export function refineEdgeKeepTile(job: RefineEdgeKeepTileJob): Float32Array | null {
  const { photo, coarseVals, seedStats, bandPx, fallbackSeeds } = job;
  const w = photo.width;
  const h = photo.height;
  const n = w * h;
  if (coarseVals.length !== n) return null;

  const isEdge = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = coarseVals[i]!;
    if (v > 0.06 && v < 0.94) isEdge[i] = 1;
  }

  // Horizontal dilation pass
  const dilH = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let count = 0;
    for (let x = 0; x < Math.min(w, bandPx + 1); x += 1) count += isEdge[row + x]!;
    for (let x = 0; x < w; x += 1) {
      if (count > 0) dilH[row + x] = 1;
      const add = x + bandPx + 1;
      const sub = x - bandPx;
      if (add < w) count += isEdge[row + add]!;
      if (sub >= 0) count -= isEdge[row + sub]!;
    }
  }

  // Vertical dilation pass — completes the full 2D band `allowed` before seed placement.
  const allowed = new Uint8Array(n);
  for (let x = 0; x < w; x += 1) {
    let count = 0;
    for (let y = 0; y < Math.min(h, bandPx + 1); y += 1) count += dilH[y * w + x]!;
    for (let y = 0; y < h; y += 1) {
      if (count > 0) allowed[y * w + x] = 1;
      const add = y + bandPx + 1;
      const sub = y - bandPx;
      if (add < h) count += dilH[add * w + x]!;
      if (sub >= 0) count -= dilH[sub * w + x]!;
    }
  }

  // Place seeds strictly along the inner perimeter of the finished 2D `allowed` band.
  const seeds: number[] = [];
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (allowed[i] !== 1 || coarseVals[i]! < 0.95) continue;
      const nearInside = (x > 0 && allowed[i - 1] === 0 && coarseVals[i - 1]! >= 0.95)
        || (x + 1 < w && allowed[i + 1] === 0 && coarseVals[i + 1]! >= 0.95)
        || (y > 0 && allowed[i - w] === 0 && coarseVals[i - w]! >= 0.95)
        || (y + 1 < h && allowed[i + w] === 0 && coarseVals[i + w]! >= 0.95);
      if (nearInside) seeds.push(i);
    }
  }

  if (seeds.length === 0) {
    for (const fs of fallbackSeeds) {
      const lx = Math.round(fs.x);
      const ly = Math.round(fs.y);
      if (lx >= 0 && lx < w && ly >= 0 && ly < h) {
        const idx = ly * w + lx;
        seeds.push(idx);
        allowed[idx] = 1;
      }
    }
  }
  if (seeds.length === 0) {
    for (let i = 0; i < n; i += 1) {
      if (allowed[i] === 1 && coarseVals[i]! >= 0.92) seeds.push(i);
    }
  }
  if (seeds.length === 0) return null;

  // Compute perceptual eye-color ONLY on the narrow `allowed` band (+2 px ring for backward 3-px steps) so
  // 512x512 full-size refinement skips >80% of the tile and avoids a second full-tile conversion.
  const rawPlane = new Float32Array(n * 3);
  const computed = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (allowed[row + x] !== 1) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const r2 = yy * w;
        for (let dx = -2; dx <= 2; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const idx = r2 + xx;
          if (computed[idx] === 1) continue;
          computed[idx] = 1;
          eyeColor(photo, xx + 0.5, yy + 0.5, rawPlane, idx * 3);
        }
      }
    }
  }
  let varSum = 0;
  let sampleCount = 0;
  const stride = Math.max(1, Math.floor(seeds.length / 256));
  for (let k = 0; k < seeds.length; k += stride) {
    const pi = seeds[k]! * 3;
    const d2 = (rawPlane[pi]! - seedStats.c0) ** 2
      + (rawPlane[pi + 1]! - seedStats.c1) ** 2
      + (rawPlane[pi + 2]! - seedStats.c2) ** 2;
    if (d2 < 0.04) {
      varSum += d2;
      sampleCount += 1;
    }
  }
  const tileSpread = sampleCount >= 4 ? Math.sqrt(varSum / sampleCount) : 0;
  const adaptedStats: SeedStats = {
    ...seedStats,
    spread: clamp(Math.max(seedStats.spread, tileSpread * 0.8), 0.02, 0.062),
  };

  const refined = computeEdgeKeepMask(
    photo,
    { indices: seeds, stats: adaptedStats },
    { allowedMask: allowed, blurRadius: 0, precomputedPlane: rawPlane },
  );
  const merged = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    merged[i] = allowed[i] === 1 ? refined.alpha[i]! : coarseVals[i]! >= 0.5 ? 1 : 0;
  }
  return merged;
}
