import type { HandLightFrom } from './contract';
import { LINEAR, middleOfList } from './patch';
import { boxBlurPlane } from './shape';
import { findStainEdge } from './stainEdge';
import type { HandPhoto, HandPoint } from './snapPath';

/** A place that something in the photo could be meant by: its outline, or the line it runs along, and how plainly it is there. */
export interface OfferedPlace { readonly outline: readonly HandPoint[]; readonly soft: number; readonly score: number; /** Stops of light that a face lacks. */ readonly stops?: number; /** Whether a thing at this foot already has a cast shadow on the ground. */ readonly hasShadow?: boolean; /** Where the light comes from, read from the thing's shadow or shaded side. */ readonly lightFrom?: HandLightFrom }

/** Running sums, so that the mean over any square costs four reads. */
export function sumsOf(plane: Float32Array, w: number, h: number): Float64Array {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) { let row = 0; for (let x = 0; x < w; x += 1) { row += plane[y * w + x]!; s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1]! + row; } }
  return s;
}
/** Sum over the square of half width `r` around a place, and how many cells of it lie in the photo. */
export function squareSum(s: Float64Array, w: number, h: number, x: number, y: number, r: number): readonly [number, number] {
  const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), k = w + 1;
  return [s[y1 * k + x1]! - s[y0 * k + x1]! - s[y1 * k + x0]! + s[y0 * k + x0]!, (x1 - x0) * (y1 - y0)];
}

/** The rim of a patch of cells as a line, walked once around, and at most `count` points of it. */
export function rimOf(inside: (x: number, y: number) => boolean, x0: number, y0: number, count: number): HandPoint[] {
  // From the topmost cell, along the corners between inside and outside, the patch always on the right.
  const line: HandPoint[] = [];
  let x = x0, y = y0, dx = 1, dy = 0;
  do {
    line.push({ x, y }); x += dx; y += dy;
    const ahead = (sx: number, sy: number) => inside(x + (dx + sx - 1) / 2 + (dy ? 0 : 0), y + (dy + sy - 1) / 2);
    const right = ahead(-dy, dx), left = ahead(dy, -dx);
    if (left) [dx, dy] = [dy, -dx]; else if (!right) [dx, dy] = [-dy, dx];
  } while ((x !== x0 || y !== y0) && line.length < 20_000);
  const n = line.length, reach = Math.max(1, Math.round(n / count / 2)), points = Math.min(n, count);
  return Array.from({ length: points }, (_, i) => { const at = Math.floor(i * n / points); let sx = 0, sy = 0; for (let k = -reach; k <= reach; k += 1) { const q = line[(at + k + n) % n]!; sx += q.x; sy += q.y; } return { x: sx / (2 * reach + 1), y: sy / (2 * reach + 1) }; });
}

/** Whether a closed line runs around a point. */
function holds(line: readonly HandPoint[], { x, y }: HandPoint): boolean {
  let inside = false;
  line.forEach((a, i) => { const b = line[(i + 1) % line.length]!; if (a.y > y !== b.y > y && x < a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) inside = !inside; });
  return inside;
}

/** 1 deep inside the patch, 2 in a ring close around it, 0 elsewhere. */
function fadeRing(region: Uint8Array, w: number, h: number, near: number, far: number): Uint8Array {
  const sums = sumsOf(Float32Array.from(region), w, h), out = new Uint8Array(w * h), side = (r: number) => (2 * r + 1) ** 2;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const [a, n] = squareSum(sums, w, h, x, y, near); out[y * w + x] = a === n ? 1 : a === 0 && squareSum(sums, w, h, x, y, far)[0] > side(far) * 0.02 ? 2 : 0; }
  return out;
}

// 0.002 keeps dark channels (blue on yellow cloth, red on dark teal) from flipping sign without letting dark-pixel noise blow up flood-fill; WEAVE_SCALE matches 0.006 so 8-bit dark quantization does not read as extra grain.
const LOG = LINEAR.map((v) => Math.log(v + 0.002)), WEAVE_SCALE = LINEAR.map((v) => (v + 0.002) / (v + 0.006));
/** Linear-light floor against log(0), and camera dark-channel noise used to weigh channel transmittance in `add`. */
const LINEAR_FLOOR = 0.0004, CHANNEL_NOISE = 0.0045;
/** Least score that counts as a stain, shared by whole-photo offers and pointed clicks. */
export const SURE_STAIN = 0.53;
/** Seeds that are looked at closely, and the least shift of hue that is a stain. */
const LOOKS = 40, SEEDS = 120, FAINT = 0.07, RETRIES = 10;
/** So many places are followed to their very rim, and so far out, in the measure of the rim found first. */
const FOLLOWED = 9, WIDER = 1.45;

/**
 * Stains: the same weave in another hue. A fold, a sleeve and a shadow change the light and leave the hue; a stain changes
 * both, by about the same step all the way around, and ends in a closed rim. With `at`, only the one that a person points
 * at is looked for; `photo` is then a piece of the picture whose longer side is `long`.
 */
export function findStains(photo: HandPhoto, at?: HandPoint, long = Math.max(photo.width, photo.height)): OfferedPlace[] {
  const { width: w, height: h, data } = photo, n = w * h;
  const log = (c: number) => { const out = new Float32Array(n); for (let i = 0; i < n; i += 1) out[i] = LOG[data[i * 4 + c]!]!; return out; }, calm = (c: number) => boxBlurPlane(log(c), w, h, 3, 2, true);
  const rawG = log(1), r = calm(0), g = boxBlurPlane(rawG, w, h, 3, 2, false), b = calm(2), hues = [r.map((v, i) => v - g[i]!), b.map((v, i) => v - g[i]!)], light = g;
  const sums = hues.map((p) => sumsOf(p, w, h)), squares = hues.map((p) => sumsOf(p.map((v) => v * v), w, h)), bright = sumsOf(light, w, h), seeds: { x: number; y: number; r: number; score: number; own: number[]; around: number[]; rough: number }[] = [];
  for (const share of [0.018, 0.027, 0.04, 0.058]) {
    const r0 = Math.round(share * long), step = Math.max(2, Math.round(r0 / 4)), inner = Math.round(r0 * 0.5), from = Math.round(r0 * 1.35), to = Math.round(r0 * 1.8);
    for (let y = at ? Math.floor(at.y) : Math.round(r0 * 0.6); y < h - (at ? 0 : r0 * 0.4); y += at ? h : step) for (let x = at ? Math.floor(at.x) : Math.round(r0 * 0.6); x < w - (at ? 0 : r0 * 0.6); x += at ? w : step) {
      const [li, ln] = squareSum(bright, w, h, x, y, inner), [lo, lm] = squareSum(bright, w, h, x, y, to), [lx, lk] = squareSum(bright, w, h, x, y, from), outG = (lo - lx) / (lm - lk);
      if (outG - li / ln < 0.18 && !at) continue;
      const own: number[] = [], around: number[] = [];
      let rough = 0;
      for (let c = 0; c < 2; c += 1) {
        const [a, na] = squareSum(sums[c]!, w, h, x, y, inner), [q, nq] = squareSum(sums[c]!, w, h, x, y, to), [d, nd] = squareSum(sums[c]!, w, h, x, y, from), [a2] = squareSum(squares[c]!, w, h, x, y, inner), [q2] = squareSum(squares[c]!, w, h, x, y, to), [d2] = squareSum(squares[c]!, w, h, x, y, from), mean = (q - d) / (nq - nd);
        own.push(a / na); around.push(mean); rough += Math.max(0, (q2 - d2) / (nq - nd) - mean * mean) + Math.max(0, a2 / na - (a / na) ** 2);
      }
      const dRG = own[0]! - around[0]!, dBG = own[1]! - around[1]!, dRB = dRG - dBG;
      // Rank seeds by capped warm shift over surround variance so stains on uniform cloth beat chaotic object edges; keep dark-green (burgundy) surfaces where LOG's offset compresses dG.
      const warmSize = Math.max(0, dRB + Math.min(0, dRG), 1.15 * dRG), size = outG <= -4.3 ? Math.max(warmSize, 0.5 * Math.hypot(dRG, dBG)) : warmSize;
      if (size > FAINT || at) seeds.push({ x, y, r: r0, own, around, rough: Math.sqrt(rough), score: Math.min(1, size) / (0.06 + Math.sqrt(rough) + 1.5 * rough) });
    }
  }
  seeds.sort((p, q) => q.score - p.score);
  const starts: typeof seeds = [], taken = new Uint8Array(n), found: { place: OfferedPlace; mL: number; warmShift: number; outRG: number; outL: number }[] = [];
  for (const s of seeds) { if (starts.length >= SEEDS) break; if (at || starts.every((o) => Math.hypot(o.x - s.x, o.y - s.y) > 0.5 * Math.max(o.r, s.r))) starts.push(s); }
  const planes = { width: w, height: h, planes: [hues[0]!.map((v) => 3 * v), hues[1]!.map((v) => 3 * v), light.map((v) => 0.25 * v)] as [Float32Array, Float32Array, Float32Array] }, gap = Math.max(4, long * 0.006);
  const fine = new Float32Array(n);
  for (let i = 0; i < n; i += 1) fine[i] = Math.abs(rawG[i]! - g[i]!) * WEAVE_SCALE[data[i * 4 + 1]!]!;
  const weave = sumsOf(fine, w, h);
  const meanRgb = (cx: number, cy: number): readonly [number, number, number] => {
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    const x0 = Math.max(0, cx - 2), x1 = Math.min(w - 1, cx + 2), y0 = Math.max(0, cy - 2), y1 = Math.min(h - 1, cy + 2);
    for (let y = y0; y <= y1; y += 1) for (let x = x0, p = (y * w + x0) * 4; x <= x1; x += 1, p += 4) { sr += LINEAR[data[p]!]!; sg += LINEAR[data[p + 1]!]!; sb += LINEAR[data[p + 2]!]!; cnt += 1; }
    return [sr / cnt, sg / cnt, sb / cnt];
  };
  /** Rates a rim by itself, however it was found: one closed step of linear transmittance and light all the way around, uniform surround hue, and the same weave on both sides. */
  const add = (rim: readonly HandPoint[]): { score: number; warm: boolean } => {
    let area = 0, about = 0;
    rim.forEach((p, i) => { const q = rim[(i + 1) % rim.length]!; area += p.x * q.y - q.x * p.y; about += Math.hypot(q.x - p.x, q.y - p.y); });
    const absArea = Math.abs(area) / 2;
    if (absArea < 16) return { score: 0, warm: false };
    const rad = Math.sqrt(absArea / Math.PI), inDist = Math.min(gap * 1.4, rad * 0.6), deepDist = Math.min(gap * 2.2, rad * 0.85);
    const dRs: number[] = [], dGs: number[] = [], dBs: number[] = [], dLs: number[] = [];
    const oRs: number[] = [], oGs: number[] = [], oBs: number[] = [], iRs: number[] = [], iGs: number[] = [], iBs: number[] = [];
    const outRGs: number[] = [], outBGs: number[] = [], outLs: number[] = [], inWeaves: number[] = [], outWeaves: number[] = [];
    rim.forEach((p, i) => {
      const a = rim[(i + rim.length - 1) % rim.length]!, c = rim[(i + 1) % rim.length]!, l = Math.hypot(c.x - a.x, c.y - a.y) || 1, nx = (c.y - a.y) / l, ny = -(c.x - a.x) / l;
      const atPt = (d: number) => { const x = Math.floor(p.x + nx * d), y = Math.floor(p.y + ny * d); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
      const out = atPt(gap * 1.4), inn = atPt(-inDist), far = atPt(gap * 2.2), deep = atPt(-deepDist);
      if (out < 0 || inn < 0 || far < 0 || deep < 0) return;
      const [ro, go, bo] = meanRgb(out % w, Math.floor(out / w)), [ri, gi, bi] = meanRgb(inn % w, Math.floor(inn / w));
      const lo = 0.2126 * ro + 0.7152 * go + 0.0722 * bo, li = 0.2126 * ri + 0.7152 * gi + 0.0722 * bi;
      dRs.push(Math.log((ri + LINEAR_FLOOR) / (ro + LINEAR_FLOOR))); dGs.push(Math.log((gi + LINEAR_FLOOR) / (go + LINEAR_FLOOR))); dBs.push(Math.log((bi + LINEAR_FLOOR) / (bo + LINEAR_FLOOR))); dLs.push(Math.log((lo + LINEAR_FLOOR) / (li + LINEAR_FLOOR)));
      oRs.push(ro); oGs.push(go); oBs.push(bo); iRs.push(ri); iGs.push(gi); iBs.push(bi);
      outRGs.push(Math.log((ro + LINEAR_FLOOR) / (go + LINEAR_FLOOR))); outBGs.push(Math.log((bo + LINEAR_FLOOR) / (go + LINEAR_FLOOR))); outLs.push(Math.log(lo + LINEAR_FLOOR));
      const wr = Math.round(gap), [iw, inCnt] = squareSum(weave, w, h, deep % w, Math.floor(deep / w), wr), [ow, outCnt] = squareSum(weave, w, h, far % w, Math.floor(far / w), wr);
      inWeaves.push(iw / Math.max(1, inCnt)); outWeaves.push(ow / Math.max(1, outCnt));
    });
    const m = dLs.length;
    if (m < 12) return { score: 0, warm: false };
    const med = (arr: number[]) => middleOfList([...arr]), mad = (arr: number[], c: number) => middleOfList(arr.map((v) => Math.abs(v - c)));
    const mR = med(dRs), mG = med(dGs), mB = med(dBs), mL = med(dLs);
    if (mL <= 0.08) return { score: 0, warm: false };
    // Weigh each channel's transmittance against dark-channel noise so yellow/brown (dark blue), dark teal (dark red) and burgundy (dark green) stay accurate without shrinking bright-cloth shifts.
    const wt = (inn: number, out: number) => 1 / (1 + (CHANNEL_NOISE / (inn + LINEAR_FLOOR)) ** 2 + (CHANNEL_NOISE / (out + LINEAR_FLOOR)) ** 2);
    const wR = wt(med(iRs), med(oRs)), wG = wt(med(iGs), med(oGs)), wB = wt(med(iBs), med(oBs)), wRG = wR * wG, wRB = wR * wB, wBG = wB * wG;
    const dRG = mR - mG, dRB = mR - mB, dGB = mG - mB, kRG = wRG * (1 - 0.7 * wB), kGB = wBG * (1 - wR), wBest = Math.max(wRB, wRG, wBG);
    const warmShift = (wRB * dRB + kRG * (1.6 * dRG) + kGB * (1.6 * dGB)) / (wRB + kRG + kGB + 0.35 * (1 - wBest)), warm = 1 / (1 + Math.exp(-(warmShift - 0.115) / 0.038));
    // A stain only takes light away; a painted patch or tag that brightens any reliable channel is none.
    const maxRise = Math.max(wR > 0.3 ? mR : -1, wG > 0.3 ? mG : -1, wB > 0.3 ? mB : -1), absorb = 1 / (1 + Math.exp((maxRise - 0.02) / 0.04));
    const lightClear = dLs.filter((v) => v > Math.max(0.08, 0.35 * mL) && Math.abs(v - mL) < Math.max(0.18, 0.55 * mL)).length / m, lightSpread = mad(dLs, mL), darker = dLs.filter((v) => v > 0.08).length / m;
    const cMid0 = dRG * wRG, cMid1 = (mB - mG) * wBG, cSize = Math.hypot(cMid0, cMid1);
    const cApart = dRs.map((_, j) => Math.hypot((dRs[j]! - dGs[j]!) * wRG - cMid0, (dBs[j]! - dGs[j]!) * wBG - cMid1));
    const cClear = cApart.filter((v) => v < Math.max(0.08, 0.55 * cSize)).length / m, cSpread = med(cApart);
    const outRG = med(outRGs), outBG = med(outBGs), outHMad = Math.hypot(mad(outRGs, outRG) * wRG, mad(outBGs, outBG) * wBG), calmHue = Math.exp(-((outHMad / 0.16) ** 2));
    const same = Math.exp(-Math.abs(Math.log((med(inWeaves) + 0.005) / (med(outWeaves) + 0.005)))), complete = (m / rim.length) ** 2;
    const round = Math.min(1, 4 * Math.PI * absArea / (about * about) * 1.4);
    const large = Math.min(1, absArea / (0.036 * long) ** 2) * (0.6 + 0.4 * Math.min(1, absArea / (0.068 * long) ** 2));
    const stepPower = (mL / (0.35 + mL)) * (Math.max(0, warmShift) / (0.28 + Math.max(0, warmShift)));
    const score = complete * lightClear * cClear * darker * same * calmHue * round * warm * absorb * large * stepPower / (0.08 + cSpread + 0.3 * lightSpread);
    found.push({ place: { outline: rim, soft: gap, score }, mL, warmShift, outRG: outRG * wRG, outL: med(outLs) });
    return { score, warm: mL > 0.1 && warm > 0.35 };
  };
  let looks = 0, retries = 0;
  const lookedAt: { x: number; y: number; r: number; about: number }[] = [];
  const tryEdge = (s: { x: number; y: number; r: number }): void => {
    const about = 2.4 * Math.max(s.r, (at ? 0.027 : 0.04) * long);
    if (looks >= LOOKS || (at ? lookedAt.some((o) => Math.abs(o.about - about) < 1) : lookedAt.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 0.55 * Math.max(o.r, s.r)))) return;
    looks += 1; lookedAt.push({ ...s, about });
    const edge = findStainEdge(planes, { x: s.x + 0.5, y: s.y + 0.5 }, about);
    if (edge) add(edge.outline);
  };
  for (const s of starts) {
    if (taken[s.y * w + s.x] && !at) continue;
    const box = Math.round(s.r * 3), x0 = Math.max(0, s.x - box), x1 = Math.min(w - 1, s.x + box), y0 = Math.max(0, s.y - box), y1 = Math.min(h - 1, s.y + box), bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    let region = new Uint8Array(bw * bh), leak = false, count = 0, { own, around } = s, vx = 0, vy = 0, strong = 0, share = (_i: number): number => 0;
    // First by the hue around the seed, then once more by what this found: its own middle and the ring close around it.
    for (let round = 0; round < 3 && !leak; round += 1) {
      if (round) {
        const ring = fadeRing(region, bw, bh, Math.max(3, Math.round(s.r * 0.2)), Math.max(8, Math.round(s.r * 0.45))), mean = (mark: number) => { let a = 0, c = 0, m = 0; for (let k = 0; k < ring.length; k += 1) if (ring[k] === mark) { const i = (Math.floor(k / bw) + y0) * w + k % bw + x0; a += hues[0]![i]!; c += hues[1]![i]!; m += 1; } return m ? [a / m, c / m] : null; }, q = mean(1), o = mean(2);
        if (!q || !o) break;
        own = q; around = o;
      }
      const [ax, ay] = around as [number, number];
      vx = own[0]! - ax; vy = own[1]! - ay; strong = vx * vx + vy * vy; region = new Uint8Array(bw * bh); count = 0;
      if (strong < 0.008) { leak = true; break; }
      const [wx, wy, all] = [vx, vy, strong];
      share = (i) => ((hues[0]![i]! - ax) * wx + (hues[1]![i]! - ay) * wy) / all;
      const list = [(s.y - y0) * bw + s.x - x0];
      region[list[0]!] = 1;
      for (let k = list.pop(); k !== undefined && !leak; k = list.pop()) {
        const x = k % bw, y = (k - x) / bw; count += 1;
        if ((x === 0 && x0 > 0) || (y === 0 && y0 > 0) || (x === bw - 1 && x1 < w - 1) || (y === bh - 1 && y1 < h - 1)) leak = true;
        for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) if (u >= 0 && v >= 0 && u < bw && v < bh && !region[v * bw + u]) {
          const sh = share((v + y0) * w + u + x0);
          // Upper bound stops a faint stain from flooding straight into an adjacent strongly colored object.
          if (sh > 0.5 && sh < 2.5) { region[v * bw + u] = 1; list.push(v * bw + u); }
        }
      }
    }
    if (leak) { tryEdge(s); continue; }
    if (count < s.r * s.r * 0.6) continue;
    const top = region.indexOf(1), rim = rimOf((x, y) => x >= 0 && y >= 0 && x < bw && y < bh && region[y * bw + x] === 1, top % bw, Math.floor(top / bw), 40).map((p) => ({ x: p.x + x0, y: p.y + y0 }));
    const { score, warm } = add(rim);
    if (score >= SURE_STAIN || (!at && (!warm || retries >= RETRIES))) { for (let k = 0; k < region.length; k += 1) if (region[k]) taken[(Math.floor(k / bw) + y0) * w + k % bw + x0] = 1; }
    else { if (!at) retries += 1; tryEdge(s); }
  }
  found.sort((p, q) => q.place.score - p.place.score);
  if (at) found.splice(0, found.length, ...found.filter(({ place: { outline } }) => holds(outline, at)).slice(0, 1));
  const kept: { item: (typeof found)[number]; x: number; y: number; r: number }[] = [];
  for (const item of found) {
    const { outline } = item.place, m = outline.length, x = outline.reduce((q, p) => q + p.x, 0) / m, y = outline.reduce((q, p) => q + p.y, 0) / m, r = outline.reduce((q, p) => q + Math.hypot(p.x - x, p.y - y), 0) / m;
    if (kept.every((o) => Math.hypot(o.x - x, o.y - y) > 0.6 * Math.max(o.r, r))) kept.push({ item, x, y, r });
  }
  // Repeated spots of the same size and color (polka dots, prints, rows of buttons) count for less than a lone stain.
  const ranked = (at ? kept : kept.map((one) => {
    const alike = kept.filter((other) => other !== one && other.item.place.score >= 0.25 && other.r > 0.68 * one.r && other.r < 1.48 * one.r && Math.abs(other.item.mL - one.item.mL) < 0.35 && Math.abs(other.item.warmShift - one.item.warmShift) < 0.3 && Math.abs(other.item.outRG - one.item.outRG) < 0.28 && Math.abs(other.item.outL - one.item.outL) < 0.4);
    return alike.length < 2 ? one : { ...one, item: { ...one.item, place: { ...one.item.place, score: one.item.place.score * 0.05 } } };
  })).sort((a, b) => b.item.place.score - a.item.place.score);
  return ranked.slice(0, FOLLOWED).map(({ item: { place }, x, y }) => ({ ...place, outline: follow(place.outline, x, y) }));

  /** A smooth rim cuts off the tips of a stain: in each direction it goes on as long as the hue is nearer to the stain's than to what lies around it, if that ends close by. */
  function follow(rim: readonly HandPoint[], mx: number, my: number): readonly HandPoint[] {
    const turns = 72, far = new Float32Array(turns), way = (px: number, py: number) => Math.floor((Math.atan2(py, px) / 2 / Math.PI + 1) * turns + 0.5) % turns;
    for (let i = 0; i < rim.length; i += 1) for (let k = 0, a = rim[i]!, b = rim[(i + 1) % rim.length]!; k < 8; k += 1) { const px = a.x + (b.x - a.x) * k / 8 - mx, py = a.y + (b.y - a.y) * k / 8 - my, t = way(px, py); far[t] = Math.max(far[t]!, Math.hypot(px, py)); }
    for (let t = 0; t < 2 * turns; t += 1) far[t % turns] ||= far[(t + turns - 1) % turns]!;
    const cell = (t: number, r: number) => { const x = Math.floor(mx + r * Math.cos(t / turns * 2 * Math.PI)), y = Math.floor(my + r * Math.sin(t / turns * 2 * Math.PI)); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
    const mean = (from: number, to: number) => { let a = 0, b = 0, m = 0; for (let t = 0; t < turns; t += 1) for (let k = from; k < to; k += 0.04) { const i = cell(t, k * far[t]!); if (i >= 0) { a += hues[0]![i]!; b += hues[1]![i]!; m += 1; } } return [a / Math.max(1, m), b / Math.max(1, m)] as const; };
    const [ox, oy] = mean(1.25, WIDER), [ix, iy] = mean(0.2, 0.8), vx = ix - ox, vy = iy - oy, all = vx * vx + vy * vy;
    return Array.from({ length: turns }, (_, t) => {
      let r = far[t]!;
      for (let i = cell(t, r); r < WIDER * far[t]! && i >= 0 && ((hues[0]![i]! - ox) * vx + (hues[1]![i]! - oy) * vy) / all > 0.4; i = cell(t, r)) r += 1;
      if (r >= WIDER * far[t]!) r = far[t]!;
      return { x: mx + r * Math.cos(t / turns * 2 * Math.PI), y: my + r * Math.sin(t / turns * 2 * Math.PI) };
    });
  }
}
