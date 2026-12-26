import type { HandPlan, HandStroke } from './contract';
import { LINEAR } from './patch';
import type { HandCover } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import type { HandThing } from './thing';

/** Longest side of the working grid for on-device pixel segmentation. */
const GRID = 320;
/** Width of the implicit background border band, in grid cells. */
const RIM = 2;
/** Histogram bins for OKLab (L, a, b) color likelihood. */
const L_BINS = 12, AB_BINS = 14, UNSEEN = 2e-4;
/** SOR relaxation iterations and over-relaxation factor. */
const ROUNDS = 96, OMEGA = 1.78;
/** Weight of the color-likelihood and geodesic data terms vs neighbor edge bonds. */
const COLOR_WEIGHT = 0.055, EDGE_WEIGHT = 0.045, MAX_LOG = 3.5, PIN = 6;
/** Bucket count for quantized Dijkstra geodesic distance. */
const BUCKETS = 512;

interface Grid {
  readonly w: number;
  readonly h: number;
  readonly lab: Float32Array;
  readonly across: Float32Array;
  readonly down: Float32Array;
  readonly quiet: number;
}

/** Downsamples `photo` to at most `GRID` pixels on its long side in perceptual OKLab (chroma weighted 2x so shadows stay with their material). */
function buildGrid(photo: HandPhoto): Grid {
  const scale = Math.min(1, GRID / Math.max(photo.width, photo.height));
  const w = Math.max(16, Math.round(photo.width * scale)), h = Math.max(16, Math.round(photo.height * scale)), n = w * h;
  const lab = new Float32Array(n * 3), stepX = Math.max(1, Math.floor(photo.width / w / 2)), stepY = Math.max(1, Math.floor(photo.height / h / 2));
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * photo.height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * photo.height / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * photo.width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * photo.width / w));
      let r = 0, g = 0, b = 0, count = 0;
      for (let py = y0; py < y1; py += stepY) for (let px = x0; px < x1; px += stepX) {
        const p = (py * photo.width + px) * 4;
        r += LINEAR[photo.data[p]!]!; g += LINEAR[photo.data[p + 1]!]!; b += LINEAR[photo.data[p + 2]!]!; count += 1;
      }
      r /= count; g /= count; b /= count;
      const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
      const M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
      const S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
      const at = (y * w + x) * 3;
      lab[at] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
      lab[at + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
      lab[at + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
    }
  }
  const across = new Float32Array(n), down = new Float32Array(n), steps: number[] = [];
  const step = (i: number, j: number) => Math.hypot(lab[i * 3]! - lab[j * 3]!, lab[i * 3 + 1]! - lab[j * 3 + 1]!, lab[i * 3 + 2]! - lab[j * 3 + 2]!);
  for (let i = 0; i < n; i += 1) {
    if (i % w < w - 1) { across[i] = step(i, i + 1); steps.push(across[i]!); }
    if (i < n - w) { down[i] = step(i, i + w); steps.push(down[i]!); }
  }
  steps.sort((a, b) => a - b);
  // Median neighbor step sets a crisp edge barrier so smooth shading stays joined while object edges block leaks.
  const quiet = Math.max(0.012, steps[Math.floor(steps.length * 0.5)] ?? 0.025) * 1.45;
  return { w, h, lab, across, down, quiet };
}

/** Bucketed minimax barrier distance so smooth shading stays inside the object while sharp edges block leaks. */
function geodesic(seeds: readonly number[], { w, h, across, down }: Grid): Float32Array {
  const n = w * h, dist = new Float32Array(n).fill(Infinity), done = new Uint8Array(n), buckets: number[][] = Array.from({ length: BUCKETS }, () => []);
  const slot = (d: number) => Math.min(BUCKETS - 1, Math.floor(d * 500));
  for (const s of seeds) { dist[s] = 0; buckets[0]!.push(s); }
  for (const bucket of buckets) for (let k = 0; k < bucket.length; k += 1) {
    const i = bucket[k]!, own = dist[i]!;
    if (done[i] || buckets[slot(own)] !== bucket) continue;
    done[i] = 1;
    const x = i % w;
    if (x > 0) { const j = i - 1, d = Math.max(own, across[j]!); if (d < dist[j]!) { dist[j] = d; buckets[slot(d)]!.push(j); } }
    if (x < w - 1) { const j = i + 1, d = Math.max(own, across[i]!); if (d < dist[j]!) { dist[j] = d; buckets[slot(d)]!.push(j); } }
    if (i >= w) { const j = i - w, d = Math.max(own, down[j]!); if (d < dist[j]!) { dist[j] = d; buckets[slot(d)]!.push(j); } }
    if (i < n - w) { const j = i + w, d = Math.max(own, down[i]!); if (d < dist[j]!) { dist[j] = d; buckets[slot(d)]!.push(j); } }
  }
  return dist;
}

/** Smoothed 3D OKLab log-likelihood ratio log(P(color|fg) / P(color|bg)), boosting explicit foreground and background touches. */
function colorOdds(lab: Float32Array, side: Int8Array, fgSeeds: readonly number[], bgSeeds: readonly number[], notSeeds: readonly number[]): Float32Array {
  const total = L_BINS * AB_BINS * AB_BINS, fg = new Float32Array(total), bg = new Float32Array(total);
  let fgCount = 0, bgCount = 0;
  const bin = (i: number) => {
    const l = Math.max(1, Math.min(L_BINS - 2, Math.floor(lab[i * 3]! * (L_BINS - 2)) + 1));
    const a = Math.max(1, Math.min(AB_BINS - 2, Math.floor((lab[i * 3 + 1]! + 0.55) / 1.1 * (AB_BINS - 2)) + 1));
    const b = Math.max(1, Math.min(AB_BINS - 2, Math.floor((lab[i * 3 + 2]! + 0.55) / 1.1 * (AB_BINS - 2)) + 1));
    return (l * AB_BINS + a) * AB_BINS + b;
  };
  const add = (hist: Float32Array, i: number, weight: number) => {
    const at = bin(i);
    for (const dl of [-1, 0, 1]) for (const da of [-1, 0, 1]) for (const db of [-1, 0, 1]) {
      const k = (dl ? 0.25 : 0.5) * (da ? 0.25 : 0.5) * (db ? 0.25 : 0.5) * weight;
      hist[at + (dl * AB_BINS + da) * AB_BINS + db]! += k;
    }
  };
  for (let i = 0; i < side.length; i += 1) {
    if (side[i] === 1) { add(fg, i, 1); fgCount += 1; }
    else if (side[i] === 0) { add(bg, i, 1); bgCount += 1; }
  }
  const boostFg = Math.max(1, fgCount * 0.08 / Math.max(1, fgSeeds.length));
  const boostBg = Math.max(1, bgCount * 0.06 / Math.max(1, bgSeeds.length));
  for (const i of fgSeeds) { add(fg, i, boostFg); fgCount += boostFg; }
  for (const i of bgSeeds) { add(bg, i, boostBg); bgCount += boostBg; }
  if (notSeeds.length) {
    const boostNot = Math.max(2, bgCount * 0.14 / notSeeds.length);
    for (const i of notSeeds) { add(bg, i, boostNot); bgCount += boostNot; }
  }
  const invFg = 1 / Math.max(1, fgCount), invBg = 1 / Math.max(1, bgCount);
  return Float32Array.from(side, (_, i) => {
    const at = bin(i);
    return Math.max(-MAX_LOG, Math.min(MAX_LOG, Math.log((fg[at]! * invFg + UNSEEN) / (bg[at]! * invBg + UNSEEN))));
  });
}

/** 4-connected cells where `u >= 0.5` reachable from at least one foreground seed; preserves interior holes and rejects twin objects. */
function connectedMask(seeds: readonly number[], u: Float32Array, w: number, h: number): Uint8Array<ArrayBuffer> {
  const n = w * h, out = new Uint8Array(n), queue: number[] = [];
  for (const s of seeds) if (u[s]! >= 0.5 && !out[s]) { out[s] = 1; queue.push(s); }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, x = i % w;
    if (x > 0 && u[i - 1]! >= 0.5 && !out[i - 1]) { out[i - 1] = 1; queue.push(i - 1); }
    if (x < w - 1 && u[i + 1]! >= 0.5 && !out[i + 1]) { out[i + 1] = 1; queue.push(i + 1); }
    if (i >= w && u[i - w]! >= 0.5 && !out[i - w]) { out[i - w] = 1; queue.push(i - w); }
    if (i < n - w && u[i + w]! >= 0.5 && !out[i + w]) { out[i + w] = 1; queue.push(i + w); }
  }
  return out;
}

/** Bilinearly upsamples the smooth relaxation field inside the tight bounding box of `mask` to full document resolution. */
function upsampleMask(u: Float32Array, mask: Uint8Array, w: number, h: number, docW: number, docH: number): HandCover | null {
  let gx0 = w, gy0 = h, gx1 = -1, gy1 = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (mask[y * w + x]) {
    if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y;
  }
  if (gx1 < gx0) return null;
  // Clamp disconnected regions below 0.5 so bilinear interpolation never wakes an untouched twin object.
  const field = Float32Array.from(u, (v, i) => (mask[i] ? Math.max(0.5, v) : Math.min(0.45, v)));
  const x0 = Math.max(0, Math.floor((gx0 - 2) * docW / w)), y0 = Math.max(0, Math.floor((gy0 - 2) * docH / h));
  const x1 = Math.min(docW, Math.ceil((gx1 + 3) * docW / w)), y1 = Math.min(docH, Math.ceil((gy1 + 3) * docH / h));
  const rw = x1 - x0, rh = y1 - y0, data = new Float32Array(rw * rh), sx = w / docW, sy = h / docH;
  for (let y = 0; y < rh; y += 1) {
    const fy = Math.max(0, Math.min(h - 1.001, (y + y0 + 0.5) * sy - 0.5)), iy = Math.floor(fy), ty = fy - iy;
    const r0 = iy * w, r1 = Math.min(h - 1, iy + 1) * w;
    for (let x = 0; x < rw; x += 1) {
      const fx = Math.max(0, Math.min(w - 1.001, (x + x0 + 0.5) * sx - 0.5)), ix = Math.floor(fx), tx = fx - ix;
      const ix1 = Math.min(w - 1, ix + 1);
      const v = (field[r0 + ix]! * (1 - tx) + field[r0 + ix1]! * tx) * (1 - ty) + (field[r1 + ix]! * (1 - tx) + field[r1 + ix1]! * tx) * ty;
      if (v >= 0.5) data[y * rw + x] = 1;
    }
  }
  return { rect: { x: x0, y: y0, w: rw, h: rh }, data };
}

/** Segments a connected object (preserving interior holes) from foreground and background points in document coordinates. */
function segmentFromSeeds(
  grid: Grid,
  fgPoints: readonly HandPoint[],
  bgPoints: readonly HandPoint[],
  docW: number,
  docH: number,
  sizeHint: number,
): HandCover | null {
  const { w, h, lab, across, down, quiet } = grid, n = w * h;
  const toGrid = (p: HandPoint): [number, number] => [
    Math.max(0, Math.min(w - 1, Math.floor(p.x * w / docW))),
    Math.max(0, Math.min(h - 1, Math.floor(p.y * h / docH))),
  ];
  const fgGrid = fgPoints.map(toGrid), bgGrid = bgPoints.map(toGrid);
  const disk = (pts: readonly [number, number][], other: readonly [number, number][], rad: number): number[] => {
    const out: number[] = [], seen = new Uint8Array(n);
    for (const [cx, cy] of pts) for (let dy = -rad; dy <= rad; dy += 1) for (let dx = -rad; dx <= rad; dx += 1) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || dx * dx + dy * dy > rad * rad + 1) continue;
      const dOwn = dx * dx + dy * dy;
      if (other.some(([ox, oy]) => (x - ox) ** 2 + (y - oy) ** 2 <= dOwn)) continue;
      const i = y * w + x;
      if (!seen[i]) { seen[i] = 1; out.push(i); }
    }
    return out;
  };
  const fgSeeds = disk(fgGrid, bgGrid, 2), notSeeds = disk(bgGrid, fgGrid, 2);
  if (!fgSeeds.length) return null;
  // Add implicit photo-border background seeds on edges that no foreground touch sits near.
  const marginX = Math.max(4, Math.round(w * 0.08)), marginY = Math.max(4, Math.round(h * 0.08));
  const nearLeft = fgGrid.some(([x]) => x < marginX), nearRight = fgGrid.some(([x]) => x >= w - marginX);
  const nearTop = fgGrid.some(([, y]) => y < marginY), nearBottom = fgGrid.some(([, y]) => y >= h - marginY);
  const rimSeeds: number[] = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const onRim = (!nearTop && y < RIM) || (!nearBottom && y >= h - RIM) || (!nearLeft && x < RIM) || (!nearRight && x >= w - RIM);
    if (onRim) rimSeeds.push(y * w + x);
  }
  const allBgSeeds = [...notSeeds, ...rimSeeds];
  if (!allBgSeeds.length) return null;
  const dFg = geodesic(fgSeeds, grid), dBg = geodesic(allBgSeeds, grid), side = new Int8Array(n);
  for (let i = 0; i < n; i += 1) side[i] = dFg[i]! < dBg[i]! * 0.82 ? 1 : dBg[i]! < dFg[i]! * 0.82 ? 0 : -1;
  for (const i of fgSeeds) side[i] = 1;
  for (const i of allBgSeeds) side[i] = 0;
  const bondAcross = new Float32Array(n), bondDown = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    bondAcross[i] = i % w < w - 1 ? Math.exp(-((across[i]! / quiet) ** 2)) + 0.0002 : 0;
    bondDown[i] = i < n - w ? Math.exp(-((down[i]! / quiet) ** 2)) + 0.0002 : 0;
  }
  const gridHint = sizeHint > 0 ? sizeHint * (w / docW) * 1.15 : 0;
  const distTerm = new Float32Array(n);
  if (gridHint > 0) for (let i = 0; i < n; i += 1) {
    const gx = i % w, gy = (i - gx) / w;
    let near = Infinity;
    for (const [fx, fy] of fgGrid) near = Math.min(near, Math.hypot(gx - fx, gy - fy));
    if (near > gridHint) distTerm[i] = -Math.min(0.45, 0.09 * (near - gridHint) / Math.max(8, gridHint * 0.25));
  }
  const settle = (useColor: boolean): { readonly mask: Uint8Array; readonly u: Float32Array } => {
    const curSide = side.slice(), u = Float32Array.from(side, (v) => (v < 0 ? 0.5 : v));
    let curMask = new Uint8Array(n);
    for (let round = 0; round < (useColor ? 2 : 1); round += 1) {
      const odds = useColor ? colorOdds(lab, curSide, fgSeeds, allBgSeeds, notSeeds) : null, told = new Float32Array(n);
      for (let i = 0; i < n; i += 1) {
        told[i] = (odds ? odds[i]! * COLOR_WEIGHT : (curSide[i] === 1 ? MAX_LOG : curSide[i] === 0 ? -MAX_LOG : 0) * EDGE_WEIGHT) + distTerm[i]!;
      }
      for (const i of fgSeeds) told[i] = PIN;
      for (const i of allBgSeeds) told[i] = -PIN;
      for (let pass = 0; pass < ROUNDS; pass += 1) for (let half = 0; half < 2; half += 1) {
        for (let y = 0; y < h; y += 1) for (let x = (y + half) & 1; x < w; x += 2) {
          const i = y * w + x, l = x > 0 ? bondAcross[i - 1]! : 0, r = x < w - 1 ? bondAcross[i]! : 0;
          const up = y > 0 ? bondDown[i - w]! : 0, dn = y < h - 1 ? bondDown[i]! : 0, t = told[i]!, absT = Math.abs(t);
          const target = ((x > 0 ? l * u[i - 1]! : 0) + (x < w - 1 ? r * u[i + 1]! : 0) + (y > 0 ? up * u[i - w]! : 0) + (y < h - 1 ? dn * u[i + w]! : 0) + (t > 0 ? absT : 0)) / (l + r + up + dn + absT);
          u[i] = Math.max(0, Math.min(1, u[i]! + OMEGA * (target - u[i]!)));
        }
      }
      curMask = connectedMask(fgSeeds, u, w, h);
      for (let i = 0; i < n; i += 1) curSide[i] = curMask[i] ? 1 : 0;
      for (const i of fgSeeds) curSide[i] = 1;
      for (const i of allBgSeeds) curSide[i] = 0;
    }
    return { mask: curMask, u };
  };
  // Reconcile color-guided and edge-guided masks per disagreement region: drops color leaks across edges (wall, sand) while keeping shaded halves and open holes.
  const byColor = settle(true), byEdge = settle(false);
  const agreed = byColor.mask.slice(), seen = new Uint8Array(n);
  const stepBetween = (i: number, j: number) => Math.hypot(lab[i * 3]! - lab[j * 3]!, lab[i * 3 + 1]! - lab[j * 3 + 1]!, lab[i * 3 + 2]! - lab[j * 3 + 2]!);
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || byColor.mask[start] === byEdge.mask[start]) continue;
    const had = byColor.mask[start]!, piece = [start];
    let fgSum = 0, fgLen = 0, bgSum = 0, bgLen = 0;
    seen[start] = 1;
    for (let k = 0; k < piece.length; k += 1) {
      const i = piece[k]!, x = i % w, y = (i - x) / w;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
        if (!ok) continue;
        if (byColor.mask[j] !== byEdge.mask[j] && byColor.mask[j] === had) { if (!seen[j]) { seen[j] = 1; piece.push(j); } continue; }
        if (byColor.mask[j] === byEdge.mask[j]) {
          const d = stepBetween(i, j);
          if (byColor.mask[j]) { fgSum += d; fgLen += 1; } else { bgSum += d; bgLen += 1; }
        }
      }
    }
    const fgEdge = fgSum / Math.max(1, fgLen), bgEdge = bgSum / Math.max(1, bgLen);
    if (had) {
      // Color-only leak (e.g. cushion into white wall, dog into golden sand): weaker edge to background than to foreground -> drop.
      if (bgLen > 0 && bgEdge < Math.max(0.055, fgEdge * 0.72)) for (const i of piece) agreed[i] = 0;
    } else {
      // Edge-only piece (e.g. shaded half of a candle vs enclosed handle/wall hole): add back only if separated from bg (or smooth specular shine inside).
      const addBack = bgLen > 0 ? bgEdge > fgEdge * 1.15 && fgLen > 0 : fgEdge < 0.07;
      if (addBack) for (const i of piece) agreed[i] = 1;
    }
  }
  // Drain background leaks (wall, sand) whose outer boundary does not sit on an edge and that stop at a real edge against the thing.
  const quietStep = quiet * 0.9, noEdge = Math.max(0.035, quiet * 1.1), fgSet = new Uint8Array(n);
  for (const s of fgSeeds) fgSet[s] = 1;
  const leak = new Uint8Array(n), queue: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (!agreed[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
      if (ok && !agreed[j] && stepBetween(i, j) < noEdge && !leak[i]) { leak[i] = 1; queue.push(i); }
    }
  }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, x = i % w, y = (i - x) / w;
    for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
      if (ok && agreed[j] && !leak[j] && stepBetween(i, j) <= quietStep) { leak[j] = 1; queue.push(j); }
    }
  }
  const seenLeak = new Uint8Array(n);
  for (const start of queue) {
    if (seenLeak[start]) continue;
    const piece = [start];
    let hasFg = fgSet[start] === 1, fgSum = 0, fgLen = 0, bgSum = 0, bgLen = 0;
    seenLeak[start] = 1;
    for (let k = 0; k < piece.length; k += 1) {
      const i = piece[k]!, x = i % w, y = (i - x) / w;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
        if (!ok) continue;
        if (leak[j]) { if (!seenLeak[j]) { seenLeak[j] = 1; if (fgSet[j]) hasFg = true; piece.push(j); } continue; }
        const d = stepBetween(i, j);
        if (agreed[j]) { fgSum += d; fgLen += 1; } else { bgSum += d; bgLen += 1; }
      }
    }
    if (!hasFg && bgLen > 0 && fgLen > 0 && (bgSum / bgLen) < (fgSum / fgLen) * 0.72) {
      for (const i of piece) agreed[i] = 0;
    }
  }
  const mask = connectedMask(fgSeeds, Float32Array.from(agreed, (v) => v), w, h);
  const u = Float32Array.from(mask, (v, i) => (v ? Math.max(byColor.u[i]!, byEdge.u[i]!, 0.52) : Math.min(byColor.u[i]!, byEdge.u[i]!, 0.45)));
  const cover = upsampleMask(u, mask, w, h, docW, docH);
  if (!cover) return null;
  // Reject degenerate masks that swallowed almost the whole photo when implicit border seeds were used.
  const area = mask.reduce((sum, v) => sum + v, 0);
  if (!notSeeds.length && area > n * 0.78) return null;
  return cover;
}

/**
 * Pure-pixel, zero-download on-device object finder for `thing` and `not` touches.
 * Preserves interior holes (handles, gaps between leaves) and keeps only components connected to the touches.
 */
export function findThingInPhoto(
  photo: HandPhoto,
  stroke: Pick<HandStroke, 'thing' | 'not' | 'path' | 'size'>,
  docSize: { readonly width: number; readonly height: number } = photo,
  cachedGrid?: Grid,
): HandThing | null {
  if (!(stroke.thing.length + stroke.not.length)) return null;
  const grid = cachedGrid ?? buildGrid(photo), { width: docW, height: docH } = docSize;
  if (stroke.thing.length) {
    const sizeHint = !stroke.path.length && stroke.size > 0 ? stroke.size : 0;
    const on = segmentFromSeeds(grid, stroke.thing, stroke.not, docW, docH, sizeHint);
    return on ? { on: [on], off: [] } : null;
  }
  // `not` without `thing` (e.g. "everything but the dog" or "wall, not the picture"): segment each excluded thing against far path corners + rim.
  const farBg = stroke.path.filter((p) => stroke.not.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > Math.min(docW, docH) * 0.14)).slice(0, 12);
  const off = segmentFromSeeds(grid, stroke.not, farBg, docW, docH, 0);
  return off ? { on: [], off: [off] } : null;
}

/** Finds pixel-based `HandThing` covers for every stroke in `plan` that uses `thing` or `not`, sharing one downsampled OKLab grid. */
export function findThingsInPhoto(
  photo: HandPhoto,
  plan: HandPlan,
  docSize: { readonly width: number; readonly height: number } = photo,
): readonly (HandThing | null)[] {
  if (!plan.strokes.some((s) => s.thing.length + s.not.length > 0)) return [];
  const grid = buildGrid(photo);
  return plan.strokes.map((stroke) => findThingInPhoto(photo, stroke, docSize, grid));
}
