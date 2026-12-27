import { LINEAR, toByteFast } from './patch';
import type { HandCover, HandRect } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

type Rgb = readonly [number, number, number];

/**
 * Along its edge a thing shares its pixels with what lies behind it, and a photo file blurs color wider than light. This
 * compares the edge with the colors a few pixels further in and further out, finds where it really runs and how wide it is,
 * and so how much of each pixel is the thing. A new color then takes all of the old one with it and nothing of the
 * background: no fringe stays, nothing spills over. The edge is judged as one line, not pixel by pixel: a bright thread in
 * a dark weave is no piece of a white wall.
 */
export interface HandRim {
  readonly cover: HandCover;
  /** The bytes of a pixel the thing shares, once `change` has been made to the thing's own color (linear light), or, `beside` it, to the color of what lies behind it; null for all others. */
  readonly mix: (index: number, change: (own: Rgb) => Rgb, amount: number, beside?: boolean) => Rgb | null;
  /** True when the pixel at `index` belongs to the blended rim band; skips closure creation for interior pixels. */
  readonly has?: (index: number) => boolean;
}

/** A side of the edge: its middle brightness, its middle color without the brightness, and how much both vary. */
interface Side { light: number; tr: number; tg: number; tb: number; lightVaries: number; toneVaries: number }

const clamp = (v: number, least = 0, most = 1): number => (v < least ? least : v > most ? most : v);
const ramp = (v: number, from: number, to: number): number => clamp((v - from) / (to - from));
const lightOf = (r: number, g: number, b: number): number => r * 0.299 + g * 0.587 + b * 0.114;

/** Sparse tile size for band-only storage: avoids allocating full-rect `near`, `gap` and `parts` planes on 24 MP shapes. */
const TILE_SHIFT = 5;
const TILE = 1 << TILE_SHIFT;
const TILE_MASK = TILE - 1;
const TILE_CELLS = TILE * TILE;

/** `lines` are the outlines of the thing, all with the thing on the same side: around it, and around its holes the other way round. */
export function rimOf(photo: HandPhoto, lines: readonly (readonly HandPoint[])[], { rect, data }: HandCover, scale: number): HandRim {
  const band = 5 + Math.round(clamp(scale - 1, 0, 3) * 2), far = band * 3;
  const rings = lines.map((line) => evenPoints(line, 1, true)), points = rings.flat(), n = points.length;
  const ringOf = new Int32Array(n), starts = new Int32Array(rings.length);
  for (let r = 0, at = 0; r < rings.length; r += 1) {
    starts[r] = at;
    const len = rings[r]!.length;
    for (let k = 0; k < len; k += 1) ringOf[at + k] = r;
    at += len;
  }
  /** The point `k` steps further along the same outline. */
  const along = (s: number, k: number) => {
    const r = ringOf[s]!, many = rings[r]!.length, from = starts[r]!;
    return from + (((s - from + k) % many) + many) % many;
  };

  // Only `band + 1` pixels beyond `rect` can ever receive modified cover values; `beside` reads beyond `wide` as 0.
  const pad = band + 1;
  const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad);
  const w = Math.min(photo.width, rect.x + rect.w + pad) - x0, h = Math.min(photo.height, rect.y + rect.h + pad) - y0;
  const wide: HandRect = { x: x0, y: y0, w, h }, share = new Float32Array(w * h);
  for (let y = 0; y < rect.h; y += 1) share.set(data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - y0) * w + rect.x - x0);

  const src = photo.data, pw = photo.width, ph = photo.height, inv255 = 1 / 255;
  let turnSum = 0;
  for (let i = 0; i < n; i += 1) { const a = points[i]!, b = points[along(i, 1)]!; turnSum += a.x * b.y - b.x * a.y; }
  const turn = turnSum > 0 ? 1 : -1;
  const outX = new Float64Array(n), outY = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = points[along(i, -2)]!, b = points[along(i, 2)]!, dx = b.x - a.x, dy = b.y - a.y, inv = 1 / (Math.hypot(dx, dy) || 1);
    outX[i] = dy * inv * turn; outY[i] = -dx * inv * turn;
  }

  const tilesX = (w + TILE - 1) >> TILE_SHIFT, tileCount = tilesX * ((h + TILE - 1) >> TILE_SHIFT);
  const nearTiles: (Int32Array | null)[] = new Array(tileCount).fill(null);
  const gapTiles: (Float32Array | null)[] = new Array(tileCount).fill(null);
  const touched: number[] = [], bandSq = band * band;
  const cellOf = (x: number, y: number) => ((y & TILE_MASK) << TILE_SHIFT) + (x & TILE_MASK);
  const tileOf = (x: number, y: number) => (y >> TILE_SHIFT) * tilesX + (x >> TILE_SHIFT);

  for (let s = 0; s < n; s += 1) {
    const px = points[s]!.x - x0, py = points[s]!.y - y0;
    for (let y = Math.max(0, Math.floor(py - band)); y <= Math.min(h - 1, Math.floor(py + band)); y += 1) {
      const dy2 = (y + 0.5 - py) ** 2;
      for (let x = Math.max(0, Math.floor(px - band)); x <= Math.min(w - 1, Math.floor(px + band)); x += 1) {
        const d = (x + 0.5 - px) ** 2 + dy2;
        if (d > bandSq) continue;
        const tk = tileOf(x, y), li = cellOf(x, y);
        let nt = nearTiles[tk], gt = gapTiles[tk];
        if (!nt) { nearTiles[tk] = nt = new Int32Array(TILE_CELLS).fill(-1); gapTiles[tk] = gt = new Float32Array(TILE_CELLS).fill(Infinity); touched.push(tk); }
        if (d < gt![li]!) { gt![li] = d; nt[li] = s; }
      }
    }
  }
  const nearAt = (x: number, y: number) => nearTiles[tileOf(x, y)]?.[cellOf(x, y)] ?? -1;

  const beside = (s: number, sign: 1 | -1): Side | null => {
    const p = points[s]!, ox = outX[s]!, oy = outY[s]!;
    let count = 0, sL = 0, sL2 = 0, sTr = 0, sTg = 0, sTb = 0, sT2 = 0;
    for (let a = band + 1; a <= far; a += Math.max(1, band / 4)) for (let b = -band; b <= band; b += band / 2) {
      const gx = Math.floor(p.x + ox * a * sign - oy * b), gy = Math.floor(p.y + oy * a * sign + ox * b);
      if (gx < 0 || gy < 0 || gx >= pw || gy >= ph) continue;
      const wx = gx - x0, wy = gy - y0, inW = wx >= 0 && wy >= 0 && wx < w && wy < h;
      if (inW && nearAt(wx, wy) >= 0) continue;
      const sh = inW ? share[wy * w + wx]! : 0;
      if (sign < 0 ? sh < 0.99 : sh > 0.01) continue;
      const off = (gy * pw + gx) * 4;
      if (src[off + 3]! < 255) continue;
      const r = src[off]! * inv255, g = src[off + 1]! * inv255, bl = src[off + 2]! * inv255, l = lightOf(r, g, bl);
      const tr = r - l, tg = g - l, tb = bl - l;
      count += 1; sL += l; sL2 += l * l; sTr += tr; sTg += tg; sTb += tb; sT2 += tr * tr + tg * tg + tb * tb;
    }
    if (count < 6) return null;
    const invC = 1 / count, light = sL * invC, tr = sTr * invC, tg = sTg * invC, tb = sTb * invC;
    return { light, tr, tg, tb, lightVaries: Math.sqrt(Math.max(0, sL2 * invC - light * light)), toneVaries: Math.sqrt(Math.max(0, sT2 * invC - tr * tr - tg * tg - tb * tb)) };
  };

  const inner: (Side | null)[] = new Array(n), outer: (Side | null)[] = new Array(n);
  const trustL = new Float32Array(n), trustT = new Float32Array(n);
  for (let s = 0; s < n; s += 1) {
    const a = inner[s] = beside(s, -1), b = outer[s] = beside(s, 1);
    if (!a || !b) continue;
    // How far the sides differ, against how much each varies by itself: that is how far light and color can be trusted there.
    trustL[s] = ramp(Math.abs(a.light - b.light) / (a.lightVaries + b.lightVaries + 0.015), 1, 2.6);
    trustT[s] = ramp(Math.hypot(a.tr - b.tr, a.tg - b.tg, a.tb - b.tb) / (a.toneVaries + b.toneVaries + 0.015), 1, 2.6);
  }

  let pixCount = 0;
  for (const tk of touched) for (const s of nearTiles[tk]!) if (s >= 0) pixCount += 1;
  const pixIdx = new Int32Array(pixCount), pixNear = new Int32Array(pixCount);
  const pixOff = new Float32Array(pixCount), pixBL = new Float32Array(pixCount), pixBT = new Float32Array(pixCount);
  const lean = new Float64Array(n), held = new Float64Array(n);
  let pk = 0;
  for (const tk of touched) {
    const nt = nearTiles[tk]!, ty = (tk / tilesX) | 0, baseY = ty << TILE_SHIFT, baseX = (tk - ty * tilesX) << TILE_SHIFT;
    for (let ly = 0; ly < Math.min(TILE, h - baseY); ly += 1) for (let lx = 0; lx < Math.min(TILE, w - baseX); lx += 1) {
      const s = nt[(ly << TILE_SHIFT) + lx]!;
      if (s < 0) continue;
      const x = baseX + lx, y = baseY + ly, p = points[s]!, off = (x + x0 + 0.5 - p.x) * outX[s]! + (y + y0 + 0.5 - p.y) * outY[s]!;
      pixIdx[pk] = y * w + x; pixNear[pk] = s; pixOff[pk] = off; held[s]! += 1;
      const tL = trustL[s]!, tT = trustT[s]!;
      if (tL + tT > 0) {
        const a = inner[s]!, b = outer[s]!, po = ((y + y0) * pw + x + x0) * 4;
        const r = src[po]! * inv255, g = src[po + 1]! * inv255, bl = src[po + 2]! * inv255, l = lightOf(r, g, bl);
        const wr = a.tr - b.tr, wg = a.tg - b.tg, wb = a.tb - b.tb;
        // Where the pixel lies between the two sides, 0 behind and 1 the thing, by light and by color.
        const bL = clamp((l - b.light) / ((a.light - b.light) || 1), -0.6, 1.6);
        const bT = clamp(((r - l - b.tr) * wr + (g - l - b.tg) * wg + (bl - l - b.tb) * wb) / ((wr * wr + wg * wg + wb * wb) || 1), -0.6, 1.6);
        pixBL[pk] = bL; pixBT[pk] = bT;
        const drawn = clamp(0.5 - off);
        lean[s]! += ((bL - drawn) * tL + (bT - drawn) * tT) / (tL + tT);
      }
      pk += 1;
    }
  }

  const weight = Float64Array.from({ length: n }, (_, s) => (held[s]! > 0 ? Math.max(trustL[s]!, trustT[s]!) : 0));
  for (let s = 0; s < n; s += 1) lean[s] = held[s]! > 0 ? lean[s]! / held[s]! * 2 * band : 0;
  // How far the real edge lies outside the outline, first for each point by itself, then evened out along it.
  const reach = band + 1, sure = new Float64Array(n), moved = new Float64Array(n);
  for (let s = 0; s < n; s += 1) {
    let sum = 0, all = 0, shareW = 0;
    for (let k = -reach; k <= reach; k += 1) { const j = along(s, k), m = reach + 1 - Math.abs(k), wj = weight[j]! * m; sum += lean[j]! * wj; all += wj; shareW += m; }
    sure[s] = ramp(all / shareW, 0.15, 0.5);
    moved[s] = all > 0 ? clamp(sum / all, 2 - band, band - 2) : 0;
  }

  const slots = band * 4 + 1, slotOf = (d: number) => clamp((d + band) * 2, 0, slots - 1);
  /** How light or color really change across this edge, over its whole length. */
  const profile = (trustArr: Float32Array, valArr: Float32Array): Float64Array | null => {
    const sum = new Float64Array(slots), all = new Float64Array(slots);
    for (let i = 0; i < pixCount; i += 1) {
      const s = pixNear[i]!, t = trustArr[s]! * sure[s]!;
      if (t > 0) { const k = Math.round(slotOf(pixOff[i]! - moved[s]!)); sum[k]! += valArr[i]! * t; all[k]! += t; }
    }
    const middle = (from: number, to: number) => { let a = 0, b = 0; for (let k = from; k < to; k += 1) { a += sum[k]!; b += all[k]!; } return b > 12 ? a / b : null; };
    const top = middle(2, band), floor = middle(slots - band, slots - 2);
    if (top === null || floor === null || top - floor < 0.5) return null;
    const steps = Float64Array.from(sum, (v, k) => (all[k]! > 0 ? clamp((v / all[k]! - floor) / (top - floor)) : k < slots / 2 ? 1 : 0));
    for (let k = slots - 2; k >= 0; k -= 1) steps[k] = Math.max(steps[k]!, steps[k + 1]!);
    return steps;
  };
  const lightProf = profile(trustL, pixBL), toneProf = profile(trustT, pixBT), step = Float64Array.from({ length: slots }, (_, k) => clamp(0.5 - (k / 2 - band)));
  const pLight = lightProf ?? toneProf ?? step, pTone = toneProf ?? lightProf ?? step;
  const read = (steps: Float64Array, d: number) => { const at = slotOf(d), k = at | 0; return steps[k]! + ((steps[k + 1] ?? steps[k]!) - steps[k]!) * (at - k); };

  const partTiles: (Float32Array | null)[] = new Array(tileCount).fill(null);
  for (let i = 0; i < pixCount; i += 1) {
    const idx = pixIdx[i]!, s = pixNear[i]!, off = pixOff[i]!, t = sure[s]! * ramp(band - Math.abs(off), 0, 2), drawn = share[idx]!;
    // Towards the end of the band the cover goes over into what was drawn, so that no faint line stays where the band ends.
    if (!(t > 0) || !inner[s] || !outer[s]) continue;
    const d = off - moved[s]!, a = drawn + (read(pLight, d) - drawn) * t, b = drawn + (read(pTone, d) - drawn) * t;
    share[idx] = Math.max(a, b);
    if (Math.max(a, b) > 0.004 && Math.min(a, b) < 0.996) {
      const y = (idx / w) | 0, x = idx - y * w, tk = tileOf(x, y), pt = partTiles[tk] ?? (partTiles[tk] = new Float32Array(TILE_CELLS * 2)), li = cellOf(x, y) * 2;
      pt[li] = a; pt[li + 1] = b;
    }
  }

  return {
    cover: { rect: wide, data: share },
    has: (idx) => { const y = (idx / w) | 0, x = idx - y * w, pt = partTiles[tileOf(x, y)], li = cellOf(x, y) * 2; return Boolean(pt && (pt[li]! > 0 || pt[li + 1]! > 0)); },
    mix: (idx, change, amount, besideFlag = false) => {
      const y = (idx / w) | 0, x = idx - y * w, tk = tileOf(x, y), pt = partTiles[tk], cell = cellOf(x, y), li = cell * 2;
      if (!pt || !(pt[li]! > 0 || pt[li + 1]! > 0)) return null;
      const s = nearTiles[tk]![cell]!, a = besideFlag ? outer[s]! : inner[s]!, b = besideFlag ? inner[s]! : outer[s]!;
      const p0 = besideFlag ? 1 - pt[li]! : pt[li]!, p1 = besideFlag ? 1 - pt[li + 1]! : pt[li + 1]!, po = ((y + y0) * pw + x + x0) * 4;
      const nr = src[po]! * inv255, ng = src[po + 1]! * inv255, nb = src[po + 2]! * inv255, light = lightOf(nr, ng, nb);
      // The thing's own light and color there: what is left once the background's part is taken out, the steadier the smaller the part.
      const own = (here: number, thing: number, behind: number, sh: number) => thing + (behind + (here - behind) / Math.max(0.3, sh) - thing) * sh;
      const ownL = clamp(own(light, a.light, b.light, p0));
      const f0 = clamp(own(nr - light, a.tr, b.tr, p1) + ownL), f1 = clamp(own(ng - light, a.tg, b.tg, p1) + ownL), f2 = clamp(own(nb - light, a.tb, b.tb, p1) + ownL);
      const outLin = change([LINEAR[(f0 * 255 + 0.5) | 0]!, LINEAR[(f1 * 255 + 0.5) | 0]!, LINEAR[(f2 * 255 + 0.5) | 0]!]);
      const b0 = toByteFast(outLin[0]) * inv255, b1 = toByteFast(outLin[1]) * inv255, b2 = toByteFast(outLin[2]) * inv255;
      const wasL = lightOf(f0, f1, f2), isL = lightOf(b0, b1, b2), dL = p0 * (isL - wasL);
      return [
        Math.round(clamp(nr + amount * (dL + p1 * (b0 - isL - f0 + wasL))) * 255),
        Math.round(clamp(ng + amount * (dL + p1 * (b1 - isL - f1 + wasL))) * 255),
        Math.round(clamp(nb + amount * (dL + p1 * (b2 - isL - f2 + wasL))) * 255),
      ];
    },
  };
}
