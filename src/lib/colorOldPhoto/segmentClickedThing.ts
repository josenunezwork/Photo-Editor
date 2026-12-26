import type { HandNatural } from '@/lib/hand/contract';
import { adaptCoverSoftness } from '@/lib/hand/naturalTint';
import { LINEAR } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { thingUnderClick } from '@/lib/selection/thingUnderClick';

/** Soft 0..255 class probabilities from the bundled 6-class person model, at the working photo's size or 256px grid. */
export interface PersonClassMaps {
  readonly width: number;
  readonly height: number;
  readonly hair: Uint8Array;
  readonly bodySkin: Uint8Array;
  readonly faceSkin: Uint8Array;
  readonly clothes: Uint8Array;
  readonly accessories: Uint8Array;
}

export interface ClickedThingHints {
  readonly person?: PersonClassMaps | null;
  readonly sky?: { readonly width: number; readonly height: number; readonly alpha8: Uint8Array } | null;
  /** Optional SAM mask at working photo size (0..1) from `cx/mb-u5-handthing` when cached on device. */
  readonly samMask?: Float32Array | null;
}

export interface SegmentedThing {
  /** Refined soft cover at the working photo's resolution. */
  readonly cover: HandCover;
  /** Best guess of what the touched thing is, ordered from most likely to next closest. */
  readonly guess: HandNatural;
  /** Ordered suggestions (up to 4) for quick one-click switching. */
  readonly suggestions: readonly HandNatural[];
  /** Suggested default swatch index (0..5) for `guess` (for skin, matched to the skin's own tone!). */
  readonly swatchIndex: number;
}

const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const lumaAt = (data: ArrayLike<number>, p: number): number =>
  Math.cbrt(LINEAR[data[p]!]! * 0.2126 + LINEAR[data[p + 1]!]! * 0.7152 + LINEAR[data[p + 2]!]! * 0.0722);

function sampleMap(map: Uint8Array, mw: number, mh: number, nx: number, ny: number): number {
  const x = clamp(nx * mw - 0.5, 0, mw - 1), y = clamp(ny * mh - 0.5, 0, mh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(mw - 1, x0 + 1), y1 = Math.min(mh - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  return ((map[y0 * mw + x0]! * (1 - fx) + map[y0 * mw + x1]! * fx) * (1 - fy)
    + (map[y1 * mw + x0]! * (1 - fx) + map[y1 * mw + x1]! * fx) * fy) / 255;
}

/** Connected component containing `(sx, sy)` on a binary grid `on` (0/1). */
function connectedAt(on: Uint8Array, w: number, h: number, sx: number, sy: number): Uint8Array {
  const out = new Uint8Array(w * h);
  let seed = sy * w + sx;
  if (!on[seed]) {
    // Search a tiny radius in case click sits on a 1-pixel softened edge.
    let best = -1, bestD = Infinity;
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const x = sx + dx, y = sy + dy;
      if (x >= 0 && y >= 0 && x < w && y < h && on[y * w + x]) {
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = y * w + x; }
      }
    }
    if (best < 0) return out;
    seed = best;
  }
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  out[seed] = 1; queue[tail++] = seed;
  while (head < tail) {
    const i = queue[head++]!, x = i % w, y = (i - x) / w;
    if (x > 0 && on[i - 1] && !out[i - 1]) { out[i - 1] = 1; queue[tail++] = i - 1; }
    if (x < w - 1 && on[i + 1] && !out[i + 1]) { out[i + 1] = 1; queue[tail++] = i + 1; }
    if (y > 0 && on[i - w] && !out[i - w]) { out[i - w] = 1; queue[tail++] = i - w; }
    if (y < h - 1 && on[i + w] && !out[i + w]) { out[i + w] = 1; queue[tail++] = i + w; }
  }
  return out;
}

/** Converts a full-size float mask (0..1) into a tight `HandCover`, or null when empty. */
export function coverFromFullMask(mask: Float32Array, width: number, height: number, threshold = 0.02): HandCover | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (mask[y * width + x]! >= threshold) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  const pad = 2;
  const rx = Math.max(0, x0 - pad), ry = Math.max(0, y0 - pad);
  const rw = Math.min(width, x1 + 1 + pad) - rx, rh = Math.min(height, y1 + 1 + pad) - ry;
  const data = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y += 1) data.set(mask.subarray((ry + y) * width + rx, (ry + y) * width + rx + rw), y * rw);
  return { rect: { x: rx, y: ry, w: rw, h: rh }, data };
}

/** Upsamples a small grid `src` (sw x sh, values 0..1) bilinearly into a tight `HandCover` at `width x height`. */
function upsampleGridToCover(src: Float32Array, sw: number, sh: number, width: number, height: number): HandCover | null {
  let gx0 = sw, gy0 = sh, gx1 = -1, gy1 = -1;
  for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) if (src[y * sw + x]! > 0.05) {
    if (x < gx0) gx0 = x;
    if (x > gx1) gx1 = x;
    if (y < gy0) gy0 = y;
    if (y > gy1) gy1 = y;
  }
  if (gx1 < gx0) return null;
  const pad = Math.max(4, Math.ceil(Math.max(width, height) / Math.max(sw, sh) * 2));
  const rx = Math.max(0, Math.floor(gx0 * width / sw) - pad), ry = Math.max(0, Math.floor(gy0 * height / sh) - pad);
  const rx1 = Math.min(width, Math.ceil((gx1 + 1) * width / sw) + pad), ry1 = Math.min(height, Math.ceil((gy1 + 1) * height / sh) + pad);
  const rw = rx1 - rx, rh = ry1 - ry, data = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y += 1) {
    const v = clamp(((ry + y + 0.5) / height) * sh - 0.5, 0, sh - 1), y0 = Math.floor(v), y1 = Math.min(sh - 1, y0 + 1), fy = v - y0;
    for (let x = 0; x < rw; x += 1) {
      const u = clamp(((rx + x + 0.5) / width) * sw - 0.5, 0, sw - 1), x0 = Math.floor(u), x1 = Math.min(sw - 1, x0 + 1), fx = u - x0;
      data[y * rw + x] = (src[y0 * sw + x0]! * (1 - fx) + src[y0 * sw + x1]! * fx) * (1 - fy)
        + (src[y1 * sw + x0]! * (1 - fx) + src[y1 * sw + x1]! * fx) * fy;
    }
  }
  return { rect: { x: rx, y: ry, w: rw, h: rh }, data };
}

/**
 * Edge-aware monochrome click segmenter: finds the natural object or region under `(point.x, point.y)` even when it
 * touches the photo's borders (grass, wood table, brick wall, coat, sky, sofa) and without needing SAM downloaded.
 * `allow` optionally restricts the region (for example, inside `clothes` so a jacket separates cleanly from a shirt).
 */
export function segmentMonochromeRegion(
  photo: HandPhoto,
  point: HandPoint,
  allow?: ((nx: number, ny: number) => boolean) | null,
): HandCover | null {
  const { width, height, data } = photo;
  const maxGrid = 224, scale = Math.min(1, maxGrid / Math.max(width, height));
  const gw = Math.max(32, Math.round(width * scale)), gh = Math.max(32, Math.round(height * scale)), n = gw * gh;
  const L = new Float32Array(n), tex = new Float32Array(n), allowed = new Uint8Array(n);

  // 1. Downsample luminance and local texture energy on the grid.
  const sum = new Float32Array(n), sumSq = new Float32Array(n), cnt = new Int32Array(n);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y + 0.5) * gh / height)) * gw;
    for (let x = 0; x < width; x += 1) {
      const g = gy + Math.min(gw - 1, Math.floor((x + 0.5) * gw / width));
      const lv = lumaAt(data, (y * width + x) * 4);
      sum[g]! += lv; sumSq[g]! += lv * lv; cnt[g]! += 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    const c = Math.max(1, cnt[i]!), m = sum[i]! / c;
    L[i] = m;
    tex[i] = Math.sqrt(Math.max(0, sumSq[i]! / c - m * m));
    const gx = i % gw, gy = (i - gx) / gw;
    allowed[i] = !allow || allow((gx + 0.5) / gw, (gy + 0.5) / gh) ? 1 : 0;
  }

  // Smooth L slightly to suppress film grain while preserving object edges.
  const smoothL = new Float32Array(n);
  for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
    const i = y * gw + x;
    const l = L[y * gw + Math.max(0, x - 1)]!, r = L[y * gw + Math.min(gw - 1, x + 1)]!;
    const u = L[Math.max(0, y - 1) * gw + x]!, d = L[Math.min(gh - 1, y + 1) * gw + x]!;
    smoothL[i] = (4 * L[i]! + l + r + u + d) / 8;
  }

  const grad = new Float32Array(n);
  for (let y = 1; y < gh - 1; y += 1) for (let x = 1; x < gw - 1; x += 1) {
    const i = y * gw + x;
    grad[i] = Math.hypot(smoothL[i + 1]! - smoothL[i - 1]!, smoothL[i + gw]! - smoothL[i - gw]!) * 0.5;
  }

  const cx = clamp(Math.floor(point.x * gw / width), 1, gw - 2);
  const cy = clamp(Math.floor(point.y * gh / height), 1, gh - 2);
  const click = cy * gw + cx;
  allowed[click] = 1;

  // Seed appearance from a 5x5 patch around click.
  let seedL = 0, seedTex = 0, seedN = 0;
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    const j = (cy + dy) * gw + (cx + dx);
    if (j >= 0 && j < n && allowed[j]) { seedL += smoothL[j]!; seedTex += tex[j]!; seedN += 1; }
  }
  seedL /= Math.max(1, seedN); seedTex /= Math.max(1, seedN);

  // 2. Minimax edge-barrier distance from click patch: smooth walls/tables/sofas flood evenly to true edges, never circles.
  const dist = new Float32Array(n).fill(Infinity);
  const BUCKETS = 512, buckets: number[][] = Array.from({ length: BUCKETS }, () => []);
  const slot = (d: number) => Math.min(BUCKETS - 1, Math.floor(d * 340));
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const j = (cy + dy) * gw + (cx + dx);
    if (j >= 0 && j < n && allowed[j]) { dist[j] = 0; buckets[0]!.push(j); }
  }
  for (let b = 0; b < BUCKETS; b += 1) {
    const list = buckets[b]!;
    for (let k = 0; k < list.length; k += 1) {
      const i = list[k]!, d0 = dist[i]!;
      if (slot(d0) !== b) continue;
      const x = i % gw, y = (i - x) / gw;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < gw - 1], [i - gw, y > 0], [i + gw, y < gh - 1]] as const) {
        if (!ok || !allowed[j]) continue;
        const barrier = Math.abs(smoothL[i]! - smoothL[j]!) * 1.1
          + Math.abs(smoothL[j]! - seedL) * 0.42
          + Math.abs(tex[j]! - seedTex) * 0.50
          + Math.max(grad[i]!, grad[j]!) * 0.90;
        // Minimax edge barrier with a tiny cumulative creep (only 0.08x step, zero spatial circle bias).
        const nd = Math.max(d0, barrier) + Math.abs(smoothL[i]! - smoothL[j]!) * 0.08;
        if (nd < dist[j]!) { dist[j] = nd; buckets[slot(nd)]!.push(j); }
      }
    }
  }

  // 3. Pick the barrier threshold `tau*` whose cut aligns best with strong photo edges (including full walls & backdrops).
  const finite: number[] = [];
  for (let i = 0; i < n; i += 1) if (Number.isFinite(dist[i]!)) finite.push(dist[i]!);
  if (finite.length < 16) return null;
  finite.sort((a, b) => a - b);

  // If the whole allowed region has low barrier (e.g., a uniform backdrop wall around a person), take all of it cleanly.
  const p92 = finite[Math.floor(finite.length * 0.92)]!;
  let bestTau = finite[Math.floor(finite.length * 0.16)]!, bestScore = -Infinity;
  const maxShare = allow ? 0.96 : 0.72;
  for (const share of [0.006, 0.015, 0.03, 0.06, 0.11, 0.18, 0.27, 0.38, 0.50, 0.64, 0.78, 0.90, 0.96]) {
    if (share > maxShare) break;
    const tau = finite[Math.min(finite.length - 1, Math.floor(finite.length * share))]!;
    let bGrad = 0, bCount = 0, inL = 0, inL2 = 0, inN = 0;
    for (let y = 1; y < gh - 1; y += 1) for (let x = 1; x < gw - 1; x += 1) {
      const i = y * gw + x;
      if (dist[i]! > tau) continue;
      inL += smoothL[i]!; inL2 += smoothL[i]! * smoothL[i]!; inN += 1;
      if (dist[i - 1]! > tau || dist[i + 1]! > tau || dist[i - gw]! > tau || dist[i + gw]! > tau) {
        bGrad += Math.max(grad[i]!, grad[i - 1]!, grad[i + 1]!, grad[i - gw]!, grad[i + gw]!);
        bCount += 1;
      }
    }
    if (bCount < 6 || inN < 12) continue;
    const meanEdge = bGrad / bCount, stdIn = Math.sqrt(Math.max(0, inL2 / inN - (inL / inN) ** 2));
    // Reward crisp edges and coherent interiors; without a backdrop constraint avoid leaking past a crisp object into >45% of the photo.
    const spillPenalty = allow ? 1 : 1 - Math.max(0, share - 0.42) * 1.1;
    const score = (meanEdge / (stdIn + 0.048)) * spillPenalty;
    if (score > bestScore) { bestScore = score; bestTau = tau; }
  }
  if (p92 < 0.16 && allow) bestTau = p92 * 1.05;

  // 4. Edge-aware Gauss-Seidel relaxation (random-walker style) between high-confidence inside & outside seeds.
  const across = new Float32Array(n), down = new Float32Array(n);
  const bond = (i: number, j: number) => {
    const dl = smoothL[i]! - smoothL[j]!, dt = tex[i]! - tex[j]!;
    return Math.exp(-(dl * dl / 0.0022 + dt * dt / 0.004)) + 0.004;
  };
  for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
    const i = y * gw + x;
    if (x < gw - 1) across[i] = bond(i, i + 1);
    if (y < gh - 1) down[i] = bond(i, i + gw);
  }
  const share = new Float32Array(n), fixed = new Int8Array(n); // 1 = inside seed, -1 = outside seed, 0 = free
  for (let i = 0; i < n; i += 1) {
    if (!allowed[i]) { fixed[i] = -1; share[i] = 0; continue; }
    if (dist[i]! <= bestTau * 0.45) { fixed[i] = 1; share[i] = 1; }
    else if (dist[i]! >= bestTau * 1.45) { fixed[i] = -1; share[i] = 0; }
    else share[i] = dist[i]! <= bestTau ? 0.7 : 0.3;
  }
  for (let pass = 0; pass < 45; pass += 1) {
    for (let y = 1; y < gh - 1; y += 1) for (let x = 1; x < gw - 1; x += 1) {
      const i = y * gw + x;
      if (fixed[i] !== 0) continue;
      const l = across[i - 1]!, r = across[i]!, u = down[i - gw]!, d = down[i]!;
      const target = (l * share[i - 1]! + r * share[i + 1]! + u * share[i - gw]! + d * share[i + gw]!) / (l + r + u + d);
      share[i] = share[i]! + 1.45 * (target - share[i]!);
    }
  }

  const bin = Uint8Array.from(share, (v) => (v >= 0.5 ? 1 : 0));
  const comp = connectedAt(bin, gw, gh, cx, cy);
  const soft = Float32Array.from(comp, (v, i) => (v ? Math.max(0.55, share[i]!) : Math.min(0.45, share[i]!) * 0.4));
  return upsampleGridToCover(soft, gw, gh, width, height);
}

/** Suggests the best material + 3 next alternatives + matching swatch index for a segmented grayscale thing. */
export function guessThingMaterial(
  photo: HandPhoto,
  cover: HandCover,
  hints: ClickedThingHints,
  forced?: HandNatural,
): { readonly guess: HandNatural; readonly suggestions: readonly HandNatural[]; readonly swatchIndex: number } {
  const { rect, data } = cover;
  const step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 8000)));
  let sumL = 0, sumY = 0, sumTex = 0, sumHoriz = 0, sumVert = 0, cnt = 0;
  let skinScore = 0, hairScore = 0, clothesScore = 0, skyScore = 0;
  const lVals: number[] = [];

  for (let y = 1; y < rect.h - 1; y += step) for (let x = 1; x < rect.w - 1; x += step) {
    if (data[y * rect.w + x]! < 0.5) continue;
    const fx = rect.x + x, fy = rect.y + y, nx = fx / photo.width, ny = fy / photo.height;
    const l = lumaAt(photo.data, (fy * photo.width + fx) * 4);
    const lx = lumaAt(photo.data, (fy * photo.width + Math.min(photo.width - 1, fx + 2)) * 4);
    const ly = lumaAt(photo.data, (Math.min(photo.height - 1, fy + 2) * photo.width + fx) * 4);
    const gx = Math.abs(lx - l), gy = Math.abs(ly - l);
    sumL += l; sumY += ny; sumTex += Math.hypot(gx, gy); sumHoriz += gy; sumVert += gx; cnt += 1;
    lVals.push(l);
    if (hints.person) {
      const p = hints.person;
      skinScore += sampleMap(p.faceSkin, p.width, p.height, nx, ny) + sampleMap(p.bodySkin, p.width, p.height, nx, ny);
      hairScore += sampleMap(p.hair, p.width, p.height, nx, ny);
      clothesScore += sampleMap(p.clothes, p.width, p.height, nx, ny) + sampleMap(p.accessories, p.width, p.height, nx, ny);
    }
    if (hints.sky) skyScore += sampleMap(hints.sky.alpha8, hints.sky.width, hints.sky.height, nx, ny);
  }
  const n = Math.max(1, cnt), meanL = sumL / n, meanY = sumY / n, meanTex = sumTex / n;
  const aniso = Math.abs(sumHoriz - sumVert) / (sumHoriz + sumVert + 1e-4);
  lVals.sort((a, b) => a - b);
  const p50 = lVals[lVals.length >> 1] ?? meanL, p95 = lVals[Math.floor(lVals.length * 0.95)] ?? meanL, p10 = lVals[Math.floor(lVals.length * 0.1)] ?? meanL;
  const specJump = p95 - p50, range = p95 - p10;
  const pSkin = skinScore / n, pHair = hairScore / n, pClothes = clothesScore / n, pSky = skyScore / n;

  // Pick a fitting default swatch index (0..5) by the thing's grayscale lightness for Skin & Hair!
  const skinIdx = p50 > 0.74 ? 0 : p50 > 0.65 ? 1 : p50 > 0.56 ? 2 : p50 > 0.46 ? 3 : p50 > 0.34 ? 4 : 5;
  const hairIdx = p50 > 0.68 ? 1 : p50 > 0.54 ? 2 : p50 > 0.42 ? 3 : p50 > 0.28 ? 4 : 5;

  const pick = (guess: HandNatural, alts: readonly HandNatural[]): { guess: HandNatural; suggestions: readonly HandNatural[]; swatchIndex: number } => {
    const swatchesIdx = guess === 'skin' ? skinIdx : guess === 'hair' ? hairIdx : guess === 'denim' ? 2 : guess === 'leaves' ? 2 : guess === 'sky' ? 0 : 1;
    return { guess, suggestions: [guess, ...alts.filter((m) => m !== guess)].slice(0, 4), swatchIndex: swatchesIdx };
  };

  if (forced) return pick(forced, ['wool', 'wood', 'leaves', 'denim']);
  if (pSkin >= 0.34 && pSkin >= pHair && pSkin >= pClothes) return pick('skin', ['hair', 'wool', 'paper']);
  if (pHair >= 0.34 && pHair >= pClothes) return pick('hair', ['wool', 'skin', 'wood']);
  if (pClothes >= 0.34) return meanL < 0.52 && meanTex > 0.025 ? pick('denim', ['wool', 'paper', 'metal']) : pick('wool', ['denim', 'paper', 'wood']);
  if (pSky >= 0.42 || (meanY < 0.34 && meanL > 0.58 && meanTex < 0.032)) return pick('sky', ['paper', 'wool', 'metal']);
  // High fine texture -> foliage (upper/mid) or grass (lower).
  if (meanTex > 0.055 && aniso < 0.22) return meanY > 0.56 ? pick('grass', ['leaves', 'wood', 'brick']) : pick('leaves', ['grass', 'wood', 'wool']);
  // Crisp directional grain/masonry -> brick or wood.
  if (aniso > 0.22 && meanTex > 0.025) return meanL < 0.52 ? pick('brick', ['wood', 'metal', 'wool']) : pick('wood', ['brick', 'paper', 'wool']);
  // Specular highlights + wide dynamic range -> metal.
  if (specJump > 0.24 && range > 0.45 && meanTex > 0.02) return pick('metal', ['wood', 'denim', 'wool']);
  // Smooth bright surface -> paper or sky.
  if (meanL > 0.72 && meanTex < 0.028) return pick('paper', ['wool', 'sky', 'wood']);
  // Warm midtone organic -> wood / wool / denim.
  if (meanY > 0.6) return pick('wood', ['grass', 'brick', 'wool']);
  return pick('wool', ['wood', 'denim', 'brick']);
}

/**
 * Finds the exact thing under `point` on `photo` using:
 *   1. Bundled 6-class person maps (face skin, body skin, hair, clothes) + guided edge refinement,
 *   2. SAM (`cx/mb-u5-handthing`) when cached on-device,
 *   3. Sky map when touching sky,
 *   4. `thingUnderClick` + monochrome geodesic/edge-aware region segmenter for everything else.
 */
export function segmentClickedThing(photo: HandPhoto, point: HandPoint, hints: ClickedThingHints = {}): SegmentedThing | null {
  const { width, height } = photo;
  const nx = clamp(point.x / width, 0, 0.9999), ny = clamp(point.y / height, 0, 0.9999);
  const scale = Math.max(1, Math.max(width, height) / 1024);

  const refine = (raw: HandCover | null, forced?: HandNatural): SegmentedThing | null => {
    if (!raw) return null;
    const cover = adaptCoverSoftness(photo, raw, scale);
    const { guess, suggestions, swatchIndex } = guessThingMaterial(photo, cover, hints, forced);
    return { cover, guess, suggestions, swatchIndex };
  };

  // 1. Person classes (face skin, body skin, hair, clothes) — accurate offline on monochrome portraits too.
  if (hints.person) {
    const p = hints.person;
    const pSkin = sampleMap(p.faceSkin, p.width, p.height, nx, ny) + sampleMap(p.bodySkin, p.width, p.height, nx, ny);
    const pHair = sampleMap(p.hair, p.width, p.height, nx, ny);
    const pClothes = sampleMap(p.clothes, p.width, p.height, nx, ny) + sampleMap(p.accessories, p.width, p.height, nx, ny);

    if (pSkin >= 0.42 && pSkin >= pHair && pSkin >= pClothes) {
      const bin = new Uint8Array(p.width * p.height);
      for (let i = 0; i < bin.length; i += 1) bin[i] = p.faceSkin[i]! + p.bodySkin[i]! >= 96 ? 1 : 0;
      const comp = connectedAt(bin, p.width, p.height, Math.floor(nx * p.width), Math.floor(ny * p.height));
      const soft = Float32Array.from(comp, (v, i) => (v ? Math.min(1, (p.faceSkin[i]! + p.bodySkin[i]!) / 200) : 0));
      return refine(upsampleGridToCover(soft, p.width, p.height, width, height), 'skin');
    }

    if (pHair >= 0.42 && pHair >= pClothes) {
      const bin = new Uint8Array(p.width * p.height);
      for (let i = 0; i < bin.length; i += 1) bin[i] = p.hair[i]! >= 82 ? 1 : 0;
      const comp = connectedAt(bin, p.width, p.height, Math.floor(nx * p.width), Math.floor(ny * p.height));
      const soft = Float32Array.from(comp, (v, i) => (v ? Math.min(1, p.hair[i]! / 185) : 0));
      return refine(upsampleGridToCover(soft, p.width, p.height, width, height), 'hair');
    }

    if (pClothes >= 0.42) {
      // If SAM found a garment piece inside clothes (e.g. jacket vs shirt), prefer SAM clipped cleanly off skin/hair.
      if (hints.samMask) {
        const clipped = new Float32Array(hints.samMask.length);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          const v = hints.samMask[y * width + x]!;
          if (v < 0.02) continue;
          const keep = 1 - clamp((sampleMap(p.faceSkin, p.width, p.height, x / width, y / height) + sampleMap(p.hair, p.width, p.height, x / width, y / height) - 0.35) * 2.5);
          clipped[y * width + x] = v * keep;
        }
        const samCover = coverFromFullMask(clipped, width, height);
        if (samCover) return refine(samCover);
      }
      // Take the whole connected garment cleanly (shading across folds stays one garment; SAM splits if cached).
      const bin = new Uint8Array(p.width * p.height);
      for (let i = 0; i < bin.length; i += 1) bin[i] = p.clothes[i]! + p.accessories[i]! >= 72 ? 1 : 0;
      const comp = connectedAt(bin, p.width, p.height, Math.floor(nx * p.width), Math.floor(ny * p.height));
      const soft = Float32Array.from(comp, (v, i) => (v ? Math.min(1, (p.clothes[i]! + p.accessories[i]!) / 170) : 0));
      return refine(upsampleGridToCover(soft, p.width, p.height, width, height));
    }
  }

  // 2. Sky prior (when not on a person).
  if (hints.sky && sampleMap(hints.sky.alpha8, hints.sky.width, hints.sky.height, nx, ny) >= 0.45) {
    const s = hints.sky;
    const bin = Uint8Array.from(s.alpha8, (v) => (v >= 96 ? 1 : 0));
    const comp = connectedAt(bin, s.width, s.height, Math.floor(nx * s.width), Math.floor(ny * s.height));
    const soft = Float32Array.from(comp, (v, i) => (v ? s.alpha8[i]! / 255 : 0));
    const cover = upsampleGridToCover(soft, s.width, s.height, width, height);
    if (cover) return refine(cover, 'sky');
  }

  // 3. Cached SAM object mask (`cx/mb-u5-handthing`).
  if (hints.samMask) {
    const samCover = coverFromFullMask(hints.samMask, width, height);
    if (samCover) return refine(samCover);
  }

  // 4. Compact foreground object via `thingUnderClick` when edges are clear (only when not on a backdrop around a person).
  const onBackground = !hints.person || (
    sampleMap(hints.person.faceSkin, hints.person.width, hints.person.height, nx, ny)
    + sampleMap(hints.person.bodySkin, hints.person.width, hints.person.height, nx, ny)
    + sampleMap(hints.person.hair, hints.person.width, hints.person.height, nx, ny)
    + sampleMap(hints.person.clothes, hints.person.width, hints.person.height, nx, ny)
  ) < 0.25;
  if (!hints.person) {
    const compact = thingUnderClick(photo, nx, ny);
    if (compact && compact.onEdge >= 0.85) {
      const soft = Float32Array.from(compact.seed, (v) => v / 255);
      const cover = upsampleGridToCover(soft, compact.width, compact.height, width, height);
      if (cover) return refine(cover);
    }
  }

  // 5. General monochrome barrier + edge-aware region segmenter; respects solid person interior without a halo around hair.
  const allowBg = hints.person && onBackground
    ? (ux: number, uy: number) => {
        const p = hints.person!;
        return sampleMap(p.faceSkin, p.width, p.height, ux, uy)
          + sampleMap(p.bodySkin, p.width, p.height, ux, uy)
          + sampleMap(p.hair, p.width, p.height, ux, uy)
          + sampleMap(p.clothes, p.width, p.height, ux, uy) < 0.65;
      }
    : null;
  return refine(segmentMonochromeRegion(photo, point, allowBg));
}

/** Combines two covers by union (`add`, like Shift-click) or difference (`subtract`, like Alt-click / `not`). */
export function combineCovers(base: HandCover, other: HandCover, mode: 'add' | 'subtract'): HandCover | null {
  const x0 = mode === 'add' ? Math.min(base.rect.x, other.rect.x) : base.rect.x;
  const y0 = mode === 'add' ? Math.min(base.rect.y, other.rect.y) : base.rect.y;
  const x1 = mode === 'add' ? Math.max(base.rect.x + base.rect.w, other.rect.x + other.rect.w) : base.rect.x + base.rect.w;
  const y1 = mode === 'add' ? Math.max(base.rect.y + base.rect.h, other.rect.y + other.rect.h) : base.rect.y + base.rect.h;
  const w = x1 - x0, h = y1 - y0, out = new Float32Array(w * h);
  let any = false;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const px = x0 + x, py = y0 + y;
    const bx = px - base.rect.x, by = py - base.rect.y;
    const ox = px - other.rect.x, oy = py - other.rect.y;
    const bv = bx >= 0 && by >= 0 && bx < base.rect.w && by < base.rect.h ? base.data[by * base.rect.w + bx]! : 0;
    const ov = ox >= 0 && oy >= 0 && ox < other.rect.w && oy < other.rect.h ? other.data[oy * other.rect.w + ox]! : 0;
    const v = mode === 'add' ? Math.max(bv, ov) : bv * (1 - ov);
    out[y * w + x] = v;
    if (v > 0.05) any = true;
  }
  return any ? { rect: { x: x0, y: y0, w, h }, data: out } : null;
}

/** Intersection over Union of two covers (0..1), to recognize clicking the same already-colored thing. */
export function coverIoU(a: HandCover, b: HandCover): number {
  const x0 = Math.min(a.rect.x, b.rect.x), y0 = Math.min(a.rect.y, b.rect.y);
  const x1 = Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w), y1 = Math.max(a.rect.y + a.rect.h, b.rect.y + b.rect.h);
  const step = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 16_000)));
  let inter = 0, union = 0;
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const ax = x - a.rect.x, ay = y - a.rect.y, bx = x - b.rect.x, by = y - b.rect.y;
    const av = ax >= 0 && ay >= 0 && ax < a.rect.w && ay < a.rect.h && a.data[ay * a.rect.w + ax]! >= 0.5;
    const bv = bx >= 0 && by >= 0 && bx < b.rect.w && by < b.rect.h && b.data[by * b.rect.w + bx]! >= 0.5;
    if (av && bv) inter += 1;
    if (av || bv) union += 1;
  }
  return union ? inter / union : 0;
}

/** Resizes a working-resolution cover smoothly to full document size and refines edges against full-res pixels. */
export function scaleCoverToPhoto(cover: HandCover, fromW: number, fromH: number, fullPhoto: HandPhoto): HandCover {
  if (fromW === fullPhoto.width && fromH === fullPhoto.height) return cover;
  const kx = fullPhoto.width / fromW, ky = fullPhoto.height / fromH;
  const x0 = Math.max(0, Math.floor(cover.rect.x * kx)), y0 = Math.max(0, Math.floor(cover.rect.y * ky));
  const x1 = Math.min(fullPhoto.width, Math.ceil((cover.rect.x + cover.rect.w) * kx));
  const y1 = Math.min(fullPhoto.height, Math.ceil((cover.rect.y + cover.rect.h) * ky));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = clamp((y0 + y + 0.5) / ky - cover.rect.y - 0.5, 0, cover.rect.h - 1);
    const sy0 = Math.floor(sy), sy1 = Math.min(cover.rect.h - 1, sy0 + 1), fy = sy - sy0;
    for (let x = 0; x < w; x += 1) {
      const sx = clamp((x0 + x + 0.5) / kx - cover.rect.x - 0.5, 0, cover.rect.w - 1);
      const sx0 = Math.floor(sx), sx1 = Math.min(cover.rect.w - 1, sx0 + 1), fx = sx - sx0;
      data[y * w + x] = (cover.data[sy0 * cover.rect.w + sx0]! * (1 - fx) + cover.data[sy0 * cover.rect.w + sx1]! * fx) * (1 - fy)
        + (cover.data[sy1 * cover.rect.w + sx0]! * (1 - fx) + cover.data[sy1 * cover.rect.w + sx1]! * fx) * fy;
    }
  }
  return adaptCoverSoftness(fullPhoto, { rect: { x: x0, y: y0, w, h }, data }, Math.max(kx, ky));
}
