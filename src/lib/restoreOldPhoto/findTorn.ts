import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { Point } from '@/model/types';

import { cutOut, layPatches, patchesWhereChanged, type Patch, type Rect } from './patches';
import type { RestoreImage } from './restoreTypes';

const DETECT_EDGE = 640;
/** Spread of light inside a scanner bed stays under 4 levels. */
const MAX_SPREAD = 4;
const DX = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const DY = [-1, -1, 0, 1, 1, 1, 0, -1] as const;

export interface TornArea {
  /** Crop rectangle (tear + rim + surround) in `photo` pixels. */
  readonly crop: Rect;
  /** Mean RGB of the flat scanner bed inside this tear. */
  readonly bed: readonly [number, number, number];
  /** Mask at `maskWidth × maskHeight`: 2 = core bed, 1 = boundary band for high-res snapping, 0 = photo. */
  readonly mask: Uint8Array;
  readonly maskWidth: number;
  readonly maskHeight: number;
  readonly outline: readonly Point[];
}

const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp = (v: number, hi: number): number => (v < 0 ? 0 : v > hi ? hi : v);
const diff = (d: Uint8Array, i: number, r: number, g: number, b: number): number => Math.hypot(d[i]! - r, d[i + 1]! - g, d[i + 2]! - b);

/** Whether `chain` is ragged (not a straight architectural edge or smooth sky), steps sharply, and carries a bright paper fiber rim. */
function isTornEdge(data: Uint8Array, mark: Uint8Array, w: number, h: number, chain: readonly number[]): boolean {
  const axisShare = (get: (p: number) => number): number => {
    const vals = chain.map(get).sort((a, b) => a - b), med = vals[vals.length >> 1]!;
    return vals.filter((v) => Math.abs(v - med) <= 2).length / vals.length;
  };
  if (axisShare((p) => p % w) > 0.5 || axisShare((p) => (p / w) | 0) > 0.5) return false;

  const half = Math.max(5, Math.min(7, chain.length >> 3));
  let wavy = 0, nPts = 0, sign = 0, flips = 0;
  for (let i = half; i < chain.length - half; i += 1) {
    const p = chain[i]!, a = chain[i - half]!, b = chain[i + half]!, ax = a % w, ay = (a / w) | 0;
    const dx = (b % w) - ax, dy = ((b / w) | 0) - ay, len = Math.hypot(dx, dy);
    const dev = len ? (((p % w) - ax) * -dy + (((p / w) | 0) - ay) * dx) / len : 0;
    if (Math.abs(dev) >= 0.55) wavy += 1;
    nPts += 1;
    if (dev >= 0.7) { if (sign < 0) flips += 1; sign = 1; } else if (dev <= -0.7) { if (sign > 0) flips += 1; sign = -1; }
  }
  if (!nPts || wavy < 0.38 * nPts || flips < 4 || flips < 0.05 * chain.length) return false;

  let sampled = 0, sharp = 0, crisp = 0, rimmed = 0;
  for (let idx = 4; idx < chain.length - 4; idx += 2) {
    const p = chain[idx]!, px = p % w, py = (p / w) | 0, a = chain[idx - 4]!, b = chain[idx + 4]!;
    const tx = (b % w) - (a % w), ty = ((b / w) | 0) - ((a / w) | 0), tLen = Math.hypot(tx, ty);
    if (tLen < 1) continue;
    let nx = ty / tLen, ny = -tx / tLen;
    if (mark[clamp(Math.round(py + ny * 3), h - 1) * w + clamp(Math.round(px + nx * 3), w - 1)] === 2) { nx = -nx; ny = -ny; }
    if (px + nx * 14 < 0 || px + nx * 14 >= w || py + ny * 14 < 0 || py + ny * 14 >= h) continue;
    const off = (k: number) => (clamp(Math.round(py + ny * (k - 3)), h - 1) * w + clamp(Math.round(px + nx * (k - 3)), w - 1)) * 4;
    const i0 = off(0), br = data[i0]!, bg = data[i0 + 1]!, bb = data[i0 + 2]!, bedL = luma(br, bg, bb);
    let or = 0, og = 0, ob = 0, step = 0;
    if (bedL >= 225) {
      for (let k = 7; k <= 17; k += 1) {
        const j = off(k), d = diff(data, j, br, bg, bb);
        if (d > step) { step = d; or = data[j]!; og = data[j + 1]!; ob = data[j + 2]!; }
      }
    } else {
      for (let k = 15; k <= 17; k += 1) { const j = off(k); or += data[j]! / 3; og += data[j + 1]! / 3; ob += data[j + 2]! / 3; }
      step = Math.hypot(or - br, og - bg, ob - bb);
    }
    let maxG = 0;
    for (let k = 2; k <= 14; k += 1) { const j = off(k), j2 = off(k + 2); maxG = Math.max(maxG, diff(data, j, data[j2]!, data[j2 + 1]!, data[j2 + 2]!)); }
    sampled += 1;
    if (step >= 20 && maxG >= 14) sharp += 1;
    if (maxG >= Math.max(18, step * 0.52)) crisp += 1;

    const outL = luma(or, og, ob);
    for (let k = 4; k <= 13; k += 1) {
      const j = off(k), r = data[j]!, g = data[j + 1]!, bv = data[j + 2]!, rL = luma(r, g, bv);
      if (rL < 195 || Math.max(r, g, bv) - Math.min(r, g, bv) > 38) continue;
      if ((bedL >= 225 ? Math.hypot(r - br, g - bg, bv - bb) >= 8 : rL >= bedL + 20)
        && (bedL >= 225 ? (rL >= outL + 8 && Math.hypot(r - or, g - og, bv - ob) >= 12) : rL >= outL + 4)) { rimmed += 1; break; }
    }
  }
  return sampled >= 10 && sharp >= 0.72 * sampled && crisp >= 0.55 * sampled && rimmed >= 0.55 * sampled;
}

/**
 * Finds torn corners or edges of a scanned print: flat scanner-bed areas touching one or two adjacent edges,
 * with spread of light under 4 levels and a ragged border carrying a bright paper fiber rim.
 */
export function findTorn(photo: RestoreImage): TornArea[] {
  const { width: w, height: h, data } = downsamplePixelBuffer({ width: photo.width, height: photo.height, data: photo.data as Uint8Array }, DETECT_EDGE), n = w * h;
  if (Math.min(w, h) < 48) return [];
  const inB = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const L = (i: number) => luma(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  const mark = new Uint8Array(n), stack: number[] = [], areas: TornArea[] = [];
  const onEdge = (i: number) => { const x = i % w, y = (i / w) | 0; return !x || !y || x === w - 1 || y === h - 1; };

  for (let seed = 0; seed < n; seed += 1) {
    if (mark[seed] || !onEdge(seed) || data[seed * 4 + 3] !== 255) continue;
    const sx = seed % w, sy = (seed / w) | 0;
    let ps = 0, ps2 = 0, pn = 0;
    for (let dy = Math.max(0, sy - 2); dy <= Math.min(h - 1, sy + 2); dy += 1) for (let dx = Math.max(0, sx - 2); dx <= Math.min(w - 1, sx + 2); dx += 1) {
      const v = L(dy * w + dx); ps += v; ps2 += v * v; pn += 1;
    }
    if (ps2 / pn - (ps / pn) ** 2 >= MAX_SPREAD ** 2) continue;

    mark[seed] = 2; stack.push(seed);
    const members: number[] = [], r0 = data[seed * 4]!, g0 = data[seed * 4 + 1]!, b0 = data[seed * 4 + 2]!;
    let minX = w, minY = h, maxX = -1, maxY = -1, topLeft = seed;
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i / w) | 0, pL = L(i);
      members.push(i);
      if (i < topLeft) topLeft = i;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let d = 0; d < 8; d += 2) {
        const nx = x + DX[d]!, ny = y + DY[d]!, j = ny * w + nx;
        if (inB(nx, ny) && !mark[j] && data[j * 4 + 3] === 255
          && Math.abs(data[j * 4]! - r0) <= 10 && Math.abs(data[j * 4 + 1]! - g0) <= 10 && Math.abs(data[j * 4 + 2]! - b0) <= 10 && Math.abs(L(j) - pL) <= 7) {
          mark[j] = 2; stack.push(j);
        }
      }
    }
    try {
      const boxW = maxX - minX + 1, boxH = maxY - minY + 1;
      const touched = Number(!minY) + Number(maxY === h - 1) + Number(!minX) + Number(maxX === w - 1);
      if (members.length < Math.max(160, 0.002 * n) || members.length > 0.35 * n || boxW < 14 || boxH < 14 || !touched || touched > 2) continue;
      if ((!minY && maxY === h - 1) || (!minX && maxX === w - 1) || boxW > 0.75 * w || boxH > 0.75 * h || members.length < 0.22 * boxW * boxH) continue;

      const s = [0, 0, 0, 0], s2 = [0, 0, 0, 0];
      let cnt = 0;
      for (const i of members) {
        if (onEdge(i) || mark[i - 1] !== 2 || mark[i + 1] !== 2 || mark[i - w] !== 2 || mark[i + w] !== 2) continue;
        for (let c = 0; c < 4; c += 1) { const v = c < 3 ? data[i * 4 + c]! : L(i); s[c]! += v; s2[c]! += v * v; }
        cnt += 1;
      }
      if (!cnt || s2[3]! / cnt - (s[3]! / cnt) ** 2 >= MAX_SPREAD ** 2 || [0, 1, 2].some((c) => s2[c]! / cnt - (s[c]! / cnt) ** 2 >= 20.25)) continue;

      const loop: number[] = [];
      let cx = topLeft % w, cy = (topLeft / w) | 0, back = 0;
      for (let step = 0; step < n * 2; step += 1) {
        loop.push(cy * w + cx);
        let moved = false;
        for (let k = 1; k <= 8; k += 1) {
          const dir = (back + k) & 7, nx = cx + DX[dir]!, ny = cy + DY[dir]!;
          if (inB(nx, ny) && mark[ny * w + nx] === 2) { cx = nx; cy = ny; back = (dir + 4) & 7; moved = true; break; }
        }
        if (!moved || (cy * w + cx === topLeft && loop.length > 2)) break;
      }
      const firstFrame = loop.findIndex(onEdge);
      if (firstFrame < 0) continue;
      let chain: number[] = [], run: number[] = [];
      for (const i of firstFrame ? [...loop.slice(firstFrame), ...loop.slice(0, firstFrame)] : loop) {
        if (onEdge(i)) { if (run.length > chain.length) chain = run; run = []; } else run.push(i);
      }
      if (run.length > chain.length) chain = run;
      const chord = chain.length >= 25 ? Math.hypot((chain.at(-1)! % w) - (chain[0]! % w), ((chain.at(-1)! / w) | 0) - ((chain[0]! / w) | 0)) : 0;
      if (chord < 20 || chain.length > 2.2 * chord || !isTornEdge(data, mark, w, h, chain)) continue;

      // 2 = interior bed core, 1 = narrow boundary band (1 px inside .. 4 px outside) for high-resolution snapping.
      const mask = new Uint8Array(n);
      let front: number[] = [];
      for (const i of members) {
        const core = !onEdge(i) && mark[i - 1] === 2 && mark[i + 1] === 2 && mark[i - w] === 2 && mark[i + w] === 2;
        mask[i] = core ? 2 : 1;
        if (!core) front.push(i);
      }
      for (let step = 0; step < 4; step += 1) {
        const next: number[] = [];
        for (const i of front) for (let d = 0; d < 8; d += 1) {
          const nx = (i % w) + DX[d]!, ny = ((i / w) | 0) + DY[d]!, j = ny * w + nx;
          if (inB(nx, ny) && !mask[j] && data[j * 4 + 3] === 255) { mask[j] = 1; next.push(j); }
        }
        front = next;
      }
      const pad = Math.max(24, Math.min(120, Math.round(Math.max(boxW, boxH) * 0.75))) + 5;
      const sc = (v: number, from: number, to: number) => clamp(Math.round((v * to) / from), to);
      const sx0 = sc(minX - pad, w, photo.width), sy0 = sc(minY - pad, h, photo.height);
      const outline: Point[] = [];
      for (let k = 0; k < loop.length; k += Math.max(1, loop.length >> 6)) outline.push({ x: ((loop[k]! % w) + 0.5) / w, y: (((loop[k]! / w) | 0) + 0.5) / h });
      areas.push({
        crop: { x: sx0, y: sy0, width: Math.max(1, sc(maxX + pad + 1, w, photo.width) - sx0), height: Math.max(1, sc(maxY + pad + 1, h, photo.height) - sy0) },
        bed: [s[0]! / cnt, s[1]! / cnt, s[2]! / cnt], mask, maskWidth: w, maskHeight: h, outline,
      });
    } finally {
      for (const i of members) mark[i] = 1;
    }
  }
  return areas;
}

/** Fills each torn area and its high-res fiber rim with `fillTexture`, leaving the rest of the photo untouched. */
export function mendTorn(photo: RestoreImage, areas: readonly TornArea[], native: TextureFillNative | null, onProgress?: (share: number) => void): Patch[] {
  const dilate = Math.max(2, Math.min(6, Math.round(Math.max(photo.width, photo.height) / 1000)));
  return areas.flatMap(({ crop, bed, mask, maskWidth: mw, maskHeight: mh }, index) => {
    const before = cutOut(photo, crop), cw = crop.width, ch = crop.height, roles = new Uint8Array(cw * ch), bedL = luma(...bed);
    for (let y = 0; y < ch; y += 1) {
      const my = clamp(Math.floor(((crop.y + y + 0.5) * mh) / photo.height), mh - 1) * mw;
      for (let x = 0; x < cw; x += 1) {
        const i = y * cw + x, m = my + clamp(Math.floor(((crop.x + x + 0.5) * mw) / photo.width), mw - 1);
        if (before.data[i * 4 + 3] !== 255 || areas.some((other, j) => j !== index && other.mask[m])) { roles[i] = FILL_IGNORED; continue; }
        const mv = mask[m]!;
        if (mv === 2) { roles[i] = FILL_HOLE; continue; }
        if (!mv) continue;
        const r = before.data[i * 4]!, g = before.data[i * 4 + 1]!, b = before.data[i * 4 + 2]!, rl = luma(r, g, b);
        const isRim = diff(before.data, i * 4, bed[0], bed[1], bed[2]) <= 24 || (rl >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 36 && (bedL >= 225 || rl >= bedL + 20));
        // 3 temporarily marks un-snapped band pixels so high-res dilation stays inside the narrow boundary band.
        roles[i] = isRim ? FILL_HOLE : 3;
      }
    }
    for (let step = 0; step < dilate; step += 1) {
      const grow: number[] = [];
      for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
        const i = y * cw + x;
        if (roles[i] === 3 && ((x > 0 && roles[i - 1] === FILL_HOLE) || (x + 1 < cw && roles[i + 1] === FILL_HOLE) || (y > 0 && roles[i - cw] === FILL_HOLE) || (y + 1 < ch && roles[i + cw] === FILL_HOLE))) grow.push(i);
      }
      for (const i of grow) roles[i] = FILL_HOLE;
    }
    for (let i = 0; i < roles.length; i += 1) if (roles[i] === 3) roles[i] = 0;
    const filled = roles.includes(FILL_HOLE)
      ? fillTexture({ width: cw, height: ch, data: new Uint8ClampedArray(before.data) }, roles, { seed: 1, native, onProgress: (share) => onProgress?.((index + share) / areas.length) })
      : null;
    const patches = filled ? patchesWhereChanged(before, { width: cw, height: ch, data: filled }, crop.x, crop.y) : [];
    layPatches(photo, patches);
    onProgress?.((index + 1) / areas.length);
    return patches;
  });
}
