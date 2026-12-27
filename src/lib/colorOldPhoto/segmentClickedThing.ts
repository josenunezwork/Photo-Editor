import type { HandNatural } from '@/lib/hand/contract';
import { adaptCoverSoftness } from '@/lib/hand/naturalTint';
import { fadeOver, type HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { thingUnderClick } from '@/lib/selection/thingUnderClick';

import { coverArea, fillsGround } from './coverUnder';
import { chooseFoundCover, clamp, lumaAt, refineOutlinedCover, sampleMap } from './refineOutlinedCover';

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
  /** What the object finder outlined under the click: just the part right there, and all it belongs to. */
  readonly found?: { readonly part: HandCover | null; readonly whole: HandCover | null } | null;
  /** The same thing was clicked again: take all it belongs to. */
  readonly wantsMore?: boolean;
  /** Shift-click: the person says that this belongs to the thing, whatever the maps take it for. */
  readonly isAdded?: boolean;
}

export interface SegmentedThing {
  /** False when it is a guess from light and texture alone, because the object finder is not on this device. */
  readonly isSure: boolean;
  /** Refined soft cover at the working photo's resolution. */
  readonly cover: HandCover;
  /** Best guess of what the touched thing is, ordered from most likely to next closest. */
  readonly guess: HandNatural;
  /** Ordered suggestions (up to 4) for quick one-click switching. */
  readonly suggestions: readonly HandNatural[];
  /** Suggested default swatch index (0..5) for `guess` (for skin, matched to the skin's own tone!). */
  readonly swatchIndex: number;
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

/** Bounded 4-connected BFS around `(cx, cy)` inside `allowed` when flat-tone distance ties would flood past `maxCount`. */
function localBoundedCover(allowed: Uint8Array, gw: number, gh: number, cx: number, cy: number, maxCells: number, width: number, height: number): HandCover | null {
  const n = gw * gh, visited = new Uint8Array(n), queue = new Int32Array(n);
  const seed = cy * gw + cx;
  if (!allowed[seed]) return null;
  let head = 0, tail = 0;
  visited[seed] = 1;
  queue[tail++] = seed;
  while (head < tail && tail < maxCells) {
    const i = queue[head++]!, x = i % gw, y = (i - x) / gw;
    for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < gw - 1], [i - gw, y > 0], [i + gw, y < gh - 1]] as const) {
      if (ok && allowed[j] && !visited[j]) {
        visited[j] = 1;
        queue[tail++] = j;
        if (tail >= maxCells) break;
      }
    }
  }
  const soft = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (visited[i]) soft[i] = 1;
  return upsampleGridToCover(soft, gw, gh, width, height);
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
  maxShareOverride?: number,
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
  const maxShare = maxShareOverride ?? (allow ? 0.96 : 0.72);
  const maxCount = Math.floor(finite.length * maxShare);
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
    if (bCount < 6 || inN < 12 || (maxShareOverride !== undefined && inN > maxCount)) continue;
    const meanEdge = bGrad / bCount, stdIn = Math.sqrt(Math.max(0, inL2 / inN - (inL / inN) ** 2));
    // Reward crisp edges and coherent interiors; without a backdrop constraint avoid leaking past a crisp object into >45% of the photo.
    const spillPenalty = allow ? 1 : 1 - Math.max(0, share - 0.42) * 1.1;
    const score = (meanEdge / (stdIn + 0.048)) * spillPenalty;
    if (score > bestScore) { bestScore = score; bestTau = tau; }
  }
  let tieCutCeiling: number | null = null;
  if (maxShareOverride !== undefined && bestScore === -Infinity) {
    // Barrier distances tied across more than `maxShare` of the region (e.g. flat-gray limb against matching dress):
    // take the largest distinct distance still within `maxCount`, or fall back to a compact local BFS around the click.
    const capVal = finite[Math.min(finite.length - 1, maxCount)]!;
    let cut = Math.min(finite.length - 1, maxCount) - 1;
    while (cut >= 0 && finite[cut]! === capVal) cut -= 1;
    if (cut >= 12) {
      bestTau = finite[cut]!;
      tieCutCeiling = capVal;
    } else {
      return localBoundedCover(allowed, gw, gh, cx, cy, Math.max(12, Math.floor(finite.length * Math.min(maxShare * 0.4, 0.12))), width, height);
    }
  }
  if (p92 < 0.16 && allow && maxShare >= 0.5) bestTau = p92 * 1.05;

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
  const outsideTau = tieCutCeiling !== null ? Math.min(bestTau * 1.45, tieCutCeiling) : bestTau * 1.45;
  for (let i = 0; i < n; i += 1) {
    if (!allowed[i]) { fixed[i] = -1; share[i] = 0; continue; }
    if (dist[i]! <= bestTau * 0.45) { fixed[i] = 1; share[i] = 1; }
    else if (dist[i]! >= outsideTau) { fixed[i] = -1; share[i] = 0; }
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
  if (maxShareOverride !== undefined) {
    let solid = 0;
    for (let i = 0; i < n; i += 1) if (comp[i]) solid += 1;
    if (solid > maxCount) {
      return localBoundedCover(allowed, gw, gh, cx, cy, Math.max(12, Math.floor(finite.length * Math.min(maxShare * 0.4, 0.12))), width, height);
    }
  }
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

  if (forced) return pick(forced, forced === 'sky' ? ['water', 'wall', 'paper'] : ['wool', 'hair', 'skin', 'denim']);
  if (pSkin >= 0.34 && pSkin >= pHair && pSkin >= pClothes) return pick('skin', ['hair', 'wool', 'paper']);
  if (pHair >= 0.34 && pHair >= pClothes) return pick('hair', ['wool', 'skin', 'wood']);
  if (pClothes >= 0.34) return pick('wool', ['denim', 'metal', 'hair']);
  if (pSky >= 0.42 || (!hints.person && meanY < 0.3 && meanL > 0.62 && meanTex < 0.025)) return pick('sky', ['paper', 'wool', 'metal']);
  // What fills two or more sides of the photo is a wall above and ground below.
  if (fillsGround(cover, photo) && meanTex < 0.05) return meanY < 0.55 ? pick('wall', ['paper', 'sky', 'wood']) : pick('stone', ['water', 'wood', 'grass']);
  // High fine texture -> foliage (upper/mid) or grass (lower).
  if (meanTex > 0.055 && aniso < 0.22) return meanY > 0.56 ? pick('grass', ['leaves', 'wood', 'brick']) : pick('leaves', ['hair', 'stone', 'wool']);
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

/** How much of `cover` the map holds, 0..1. */
const coverAt = ({ rect, data }: HandCover, x: number, y: number): number => {
  const cx = Math.floor(x) - rect.x, cy = Math.floor(y) - rect.y;
  return cx >= 0 && cy >= 0 && cx < rect.w && cy < rect.h ? data[cy * rect.w + cx]! : 0;
};

function shareOf(cover: HandCover, photo: HandPhoto, value: (nx: number, ny: number) => number): number {
  const { rect, data } = cover, step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 4000)));
  let sum = 0, all = 0;
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    if (data[y * rect.w + x]! < 0.5) continue;
    all += 1; sum += value((rect.x + x + 0.5) / photo.width, (rect.y + y + 0.5) / photo.height);
  }
  return all ? sum / all : 0;
}

const PERSON_PARTS = ['skin', 'hair', 'clothes', 'worn'] as const;
/** `worn`: glasses, an earring, a bag. It is no part of the skin or the clothes and gets no color with them. */
type PersonPart = (typeof PERSON_PARTS)[number];

/** What each place of a person is, 0..1 each: the maps say how sure they are of the person too, which is not asked here. */
function personPartsAt(p: PersonClassMaps, nx: number, ny: number): Record<PersonPart | 'any', number> {
  const at = (map: Uint8Array) => sampleMap(map, p.width, p.height, nx, ny);
  const skin = at(p.faceSkin) + at(p.bodySkin), hair = at(p.hair), clothes = at(p.clothes), worn = at(p.accessories);
  return { skin, hair, clothes, worn, any: skin + hair + clothes + worn };
}

/**
 * Of the outlined person only the skin, the hair or the clothes. Inside the outline every pixel is one of them, so arms, a
 * braid and dark folds are not left gray. The maps were made for color photos: on a gray arm beside a dress they are of
 * two minds, and then it counts whether the place is as light as the face or as the cloth.
 */
function partOfPerson(photo: HandPhoto, person: HandCover, maps: PersonClassMaps, part: PersonPart): HandCover {
  const { rect } = person, { w, h } = rect, n = w * h, edge = Math.max(photo.width, photo.height), light = new Float32Array(n), vague = new Float32Array(n), shares = PERSON_PARTS.map(() => new Float32Array(n));
  const seen = PERSON_PARTS.map(() => new Uint32Array(100));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) light[y * w + x] = lumaAt(photo.data, ((rect.y + y) * photo.width + rect.x + x) * 4);
  const calm = fadeOver(light, w, h, Math.max(3, edge / 200));
  for (let i = 0; i < n; i += 1) {
    if (person.data[i]! < 0.004) continue;
    const nx = (rect.x + i % w + 0.5) / photo.width, ny = (rect.y + Math.floor(i / w) + 0.5) / photo.height, at = personPartsAt(maps, nx, ny);
    vague[i] = person.data[i]! * clamp((0.6 - at.any) / 0.2);
    for (const [k, name] of PERSON_PARTS.entries()) {
      const share = (at[name] + 0.004) / (at.any + 0.016);
      shares[k]![i] = share;
      // A face is never taken for cloth, so it says how light the skin is.
      if ((name === 'skin' ? sampleMap(maps.faceSkin, maps.width, maps.height, nx, ny) : share) > 0.7) seen[k]![Math.min(99, Math.floor(calm[i]! * 100))]! += 1;
    }
  }
  const known = seen.map((counts) => {
    const all = counts.reduce((sum, v) => sum + v, 0), at = (part: number) => { let sum = 0, i = 0; while (i < 99 && (sum += counts[i]!) < all * part) i += 1; return i / 100; };
    return all > 50 ? { mean: at(0.5), spread: Math.max(0.05, (at(0.7) - at(0.3)) * 0.95) } : null;
  });
  // The maps know faces, hair and cloth, but not bare arms and legs of somebody further away: a broad place that they cannot
  // name, that is as light as the face and not beside the hair, is skin.
  const skin = known[0], bare = new Float32Array(n);
  if (skin) {
    const vagueNear = fadeOver(vague, w, h, edge / 90), near = fadeOver(person.data, w, h, edge / 90), hairNear = fadeOver(shares[1]!.map((v, i) => (v > 0.5 ? person.data[i]! : 0)), w, h, edge / 40);
    for (let i = 0; i < n; i += 1) bare[i] = clamp((vagueNear[i]! / (near[i]! + 1e-6) - 0.6) / 0.2) * clamp((0.24 - Math.abs(calm[i]! - skin.mean)) / 0.06) * clamp(1 - hairNear[i]! * 20);
  }
  // Curls that fall over a shirt are cloth to them: close to the hair, as dark as it, and not as light as the cloth.
  // Symmetrically, cloth showing under coarse 256px hair blobs near a shoulder belongs to cloth (otherwise `strandsOnly`
  // strips it from hair too, leaving uncolored shoulder bays).
  const hair = known[1], cloth = known[2], curls = new Float32Array(n), clothPeek = new Float32Array(n);
  if (hair && cloth && Math.abs(hair.mean - cloth.mean) > 0.2) {
    const delta = Math.abs(hair.mean - cloth.mean);
    const hairNear = fadeOver(shares[1]!.map((v, i) => (v > 0.5 ? person.data[i]! : 0)), w, h, edge / 4);
    const clothNear = fadeOver(shares[2]!.map((v, i) => (v > 0.5 ? person.data[i]! : 0)), w, h, edge / 8);
    const clothBand = Math.max(0.14, cloth.spread * 2.2);
    for (let i = 0; i < n; i += 1) {
      curls[i] = clamp((Math.abs(calm[i]! - cloth.mean) / delta - 0.45) / 0.25) * clamp((hairNear[i]! - 0.03) / 0.05) * shares[2]![i]!;
      clothPeek[i] = clamp((Math.abs(light[i]! - hair.mean) / delta - 0.55) / 0.25)
        * clamp((clothBand - Math.abs(light[i]! - cloth.mean)) / 0.06)
        * clamp((clothNear[i]! - 0.03) / 0.05)
        * shares[1]![i]!;
    }
  }
  const data = new Float32Array(n), mine = PERSON_PARTS.indexOf(part);
  for (let i = 0; i < n; i += 1) {
    if (person.data[i]! < 0.004) continue;
    let own = 0, other = 0;
    for (let k = 0; k < shares.length; k += 1) {
      const of = known[k], fits = of ? Math.exp(-0.5 * Math.min(9, ((calm[i]! - of.mean) / of.spread) ** 2)) / of.spread : 4, taken = k === 0 ? bare[i]! : k === 1 ? curls[i]! : k === 2 ? clothPeek[i]! : 0, v = (shares[k]![i]! * (1 - Math.max(bare[i]!, curls[i]!, clothPeek[i]!)) + taken) ** 1.5 * Math.sqrt(fits);
      if (k === mine) own = v; else other = Math.max(other, v);
    }
    const t = clamp((own / (own + other + 1e-6) - 0.36) / 0.28);
    data[i] = person.data[i]! * t * t * (3 - 2 * t);
  }
  return part === 'hair' ? strandsOnly(photo, { rect, data }, person, light) : { rect, data };
}

/** Along the rim of the hair the wall behind it shows between the strands: as far as a pixel is as light as the wall, it is wall. */
function strandsOnly(photo: HandPhoto, { rect, data }: HandCover, person: HandCover, light: Float32Array): HandCover {
  const { w, h } = rect, soft = Math.max(photo.width, photo.height) / 11, out = data.map((v) => v);
  const outside = person.data.map((v) => (v < 0.05 ? 1 : 0)), ground = fadeOver(outside, w, h, soft), hair = fadeOver(data, w, h, soft);
  const groundLight = fadeOver(outside.map((v, i) => v * light[i]!), w, h, soft, true), hairLight = fadeOver(data.map((v, i) => v * light[i]!), w, h, soft, true);
  for (let i = 0; i < out.length; i += 1) {
    if (out[i]! < 0.004 || ground[i]! < 0.03 || hair[i]! < 0.01) continue;
    const behind = groundLight[i]! / ground[i]!, own = hairLight[i]! / hair[i]!, apart = own - behind;
    if (Math.abs(apart) < 0.1) continue;
    // Gleaming strands are lighter than hair is on the whole, so half of the way already counts as hair.
    const share = clamp((light[i]! - behind) / (apart * 0.6)), reach = clamp((ground[i]! - 0.03) / 0.12) * clamp((Math.abs(apart) - 0.1) / 0.1);
    out[i] = out[i]! * (1 - reach * (1 - share));
  }
  return { rect, data: out };
}

/** Both, where they lie on each other. */
function overlapOf(a: HandCover, b: HandCover): HandCover {
  const data = new Float32Array(a.data.length);
  for (let y = 0; y < a.rect.h; y += 1) for (let x = 0; x < a.rect.w; x += 1) {
    const u = a.rect.x + x - b.rect.x, v = a.rect.y + y - b.rect.y;
    if (u >= 0 && v >= 0 && u < b.rect.w && v < b.rect.h) data[y * a.rect.w + x] = Math.min(a.data[y * a.rect.w + x]!, b.data[v * b.rect.w + u]!);
  }
  return { rect: a.rect, data };
}

/**
 * Thin breaks in an outlined thing are scratches of the old print: they are colored with it. So are the bays that a
 * wall's or a sky's outline left beside a curl or a small figure, as far as they are as light as the wall itself is there.
 */
function withoutBreaks(cover: HandCover, photo: HandPhoto): HandCover {
  const long = Math.max(photo.width, photo.height), { x, y, w, h } = cover.rect;
  const closed = (reach: number) => { const outside = fadeOver(cover.data, w, h, reach * 1.8).map((v) => (v > 0.004 ? 0 : 1)); return fadeOver(outside, w, h, reach * 1.8, true); };
  const thin = closed(Math.max(2, Math.round(long / 320))), wide = closed(Math.max(6, Math.round(long / 34)));
  const isGround = fillsGround(cover, photo);
  const light = Float32Array.from(cover.data, (v, i) => lumaAt(photo.data, ((Math.floor(i / w) + y) * photo.width + i % w + x) * 4) * v);
  const soft = Math.max(8, long / 22), sum = fadeOver(cover.data, w, h, soft), mean = fadeOver(light, w, h, soft, true);
  return { rect: { x, y, w, h }, data: cover.data.map((v, i) => {
    if (v > 0.996) return v;
    if (thin[i]! <= 0.004) return 1;
    if (!isGround || wide[i]! > 0.004 || sum[i]! < 0.01) return v;
    const off = Math.abs(lumaAt(photo.data, ((Math.floor(i / w) + y) * photo.width + i % w + x) * 4) - mean[i]! / sum[i]!);
    return Math.max(v, clamp((0.13 - off) / 0.05));
  }) };
}

/**
 * The thing under a click. The object finder outlines it, and inside a person the bundled person maps tell skin, hair
 * and clothes apart. Without the finder the person maps, the sky map and the photo's own edges have to do.
 */
export function segmentClickedThing(photo: HandPhoto, point: HandPoint, hints: ClickedThingHints = {}): SegmentedThing | null {
  const { width, height } = photo, { found, person, sky } = hints;
  const nx = clamp(point.x / width, 0, 0.9999), ny = clamp(point.y / height, 0, 0.9999);
  const scale = Math.max(1, Math.max(width, height) / 1024);
  const here = person ? personPartsAt(person, nx, ny) : null;
  const skyShare = (cover: HandCover) => (sky ? shareOf(cover, photo, (u, v) => sampleMap(sky.alpha8, sky.width, sky.height, u, v)) : 0);

  const done = (cover: HandCover | null, isSure: boolean, forced?: HandNatural): SegmentedThing | null =>
    cover && cover.data.some((v) => v >= 0.5) ? { cover, isSure, ...guessThingMaterial(photo, cover, hints, forced) } : null;
  const refine = (raw: HandCover | null, isSure: boolean, forced?: HandNatural) => done(raw && adaptCoverSoftness(photo, raw, scale), isSure, forced);

  const outlined = chooseFoundCover(photo, found, Boolean(hints.wantsMore));
  const body = person && (hints.isAdded || (here && here.any >= 0.4)) ? found?.whole ?? found?.part ?? null : null;
  const isPerson = Boolean(person && body && shareOf(body, photo, (u, v) => (personPartsAt(person, u, v).any >= 0.4 ? 1 : 0)) >= 0.5);
  if (person && hints.isAdded && isPerson && body) {
    // A bare limb or outstretched hand on the body's rim: only the local part (< 35% of body), never a garment/body spill.
    const part = here && here.any >= 0.4 ? PERSON_PARTS.reduce((a, b) => (here[b] > here[a] ? b : a)) : 'skin';
    const picked = found?.part && coverArea(found.part) < 0.35 * coverArea(body)
      ? withoutBreaks(found.part, photo)
      : segmentMonochromeRegion(photo, point, (u, v) => coverAt(body, u * width, v * height) >= 0.5, 0.35);
    const piece = picked && overlapOf(picked, body);
    if (piece) return done(piece, true, part === 'skin' || part === 'hair' ? part : 'wool');
  }
  if (person && here && here.any >= 0.4) {
    const part = PERSON_PARTS.reduce((a, b) => (here[b] > here[a] ? b : a));
    // A dog reads as hair and a cushion as cloth: a person shows some skin.
    if (part !== 'worn' && isPerson && body && shareOf(body, photo, (u, v) => personPartsAt(person, u, v).skin) >= 0.03) {
      // Where the finder tells one garment from the rest of the person it is right: the maps take a sleeve in the shade for skin.
      const alone = part === 'clothes' && !hints.wantsMore && found?.part && coverArea(found.part) < 0.75 * coverArea(body) ? found.part : null;
      if (alone && shareOf(alone, photo, (u, v) => { const p = personPartsAt(person, u, v); return p.clothes > Math.max(p.skin, p.hair) ? 1 : 0; }) >= 0.7) return done(withoutBreaks(alone, photo), true, 'wool');
      const all = partOfPerson(photo, body, person, part), piece = part === 'clothes' && !hints.wantsMore && found?.part ? overlapOf(all, found.part) : null;
      // One garment of several, but never a button or a pocket.
      const mine = piece && coverArea(piece) >= 0.12 * coverArea(all) ? piece : all;
      if (part === 'clothes') return done(withoutBreaks(mine, photo), true, 'wool');
      return refine(mine, true, part);
    }
    if (!outlined) {
      const n = person.width * person.height, soft = new Float32Array(n);
      for (let i = 0; i < n; i += 1) soft[i] = (part === 'skin' ? person.faceSkin[i]! + person.bodySkin[i]! : part === 'hair' ? person.hair[i]! : person.clothes[i]! + person.accessories[i]!) / 255;
      const own = connectedAt(Uint8Array.from(soft, (v) => (v >= 0.35 ? 1 : 0)), person.width, person.height, Math.floor(nx * person.width), Math.floor(ny * person.height));
      return refine(upsampleGridToCover(soft.map((v, i) => (own[i] ? Math.min(1, v / 0.7) : 0)), person.width, person.height, width, height), true, part === 'skin' || part === 'hair' ? part : 'wool');
    }
  }
  if (outlined) return done(refineOutlinedCover(photo, withoutBreaks(outlined, photo), person, scale), true, skyShare(outlined) >= 0.5 ? 'sky' : undefined);

  if (sky && sampleMap(sky.alpha8, sky.width, sky.height, nx, ny) >= 0.45) {
    const own = connectedAt(Uint8Array.from(sky.alpha8, (v) => (v >= 96 ? 1 : 0)), sky.width, sky.height, Math.floor(nx * sky.width), Math.floor(ny * sky.height));
    return refine(upsampleGridToCover(Float32Array.from(own, (v, i) => (v ? sky.alpha8[i]! / 255 : 0)), sky.width, sky.height, width, height), true, 'sky');
  }
  if (!person) {
    const compact = thingUnderClick(photo, nx, ny);
    if (compact && compact.onEdge >= 0.85) {
      const cover = upsampleGridToCover(Float32Array.from(compact.seed, (v) => v / 255), compact.width, compact.height, width, height);
      if (cover) return refine(cover, false);
    }
  }
  return refine(segmentMonochromeRegion(photo, point, person && here!.any < 0.25 ? (u, v) => personPartsAt(person, u, v).any < 0.65 : null), false);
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

/** Connected component of `cover` containing `point`, so clicks inside a Shift-built composite check overlap against that piece. */
export function connectedCoverAt(cover: HandCover, point: HandPoint): HandCover | null {
  const { rect, data } = cover, { w, h } = rect;
  const sx = Math.floor(point.x) - rect.x, sy = Math.floor(point.y) - rect.y;
  if (sx < -4 || sy < -4 || sx >= w + 4 || sy >= h + 4) return null;
  const on = Uint8Array.from(data, (v) => (v >= 0.5 ? 1 : 0));
  const comp = connectedAt(on, w, h, Math.max(0, Math.min(w - 1, sx)), Math.max(0, Math.min(h - 1, sy)));
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (comp[y * w + x]) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < x0) return null;
  const rw = x1 - x0 + 1, rh = y1 - y0 + 1, out = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
    const src = (y0 + y) * w + x0 + x;
    if (comp[src]) out[y * rw + x] = data[src]!;
  }
  return { rect: { x: rect.x + x0, y: rect.y + y0, w: rw, h: rh }, data: out };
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
