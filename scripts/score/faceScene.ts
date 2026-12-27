/**
 * Draws realistic facial faults onto clean synthetic portraits in linear light, keeping soft edges and the skin's own
 * pores/grain, and scaling smoothly from 1,200 to 6,000 pixels (with sensor grain when enlarged).
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { linearLuma709 } from '@/lib/color/color';
import { LINEAR, toByteFast } from '@/lib/hand/patch';
import { boxBlurPlane } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { assertAllowedPath, loadHandImage } from '../hand/io';
import { FACES, type FaceCase, type Point2 } from './faceCases';

const PHOTOS = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

export interface PixelBox { x0: number; y0: number; x1: number; y1: number }

export interface FaceScene {
  readonly truth: HandPhoto;
  readonly damaged: HandPhoto;
  /** Per-pixel fault strength 0..1 inside `faultBox` (packed to `faultBox` dimensions to keep 24 MP memory lean). */
  readonly faultMask: Float32Array;
  readonly faultBox: PixelBox;
  readonly faceWidthPx: number;
  readonly faceBox: PixelBox;
}

function randomFrom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 >>> 0;
    const t = Math.imul(state ^ (state >>> 13), 0x297a2d39);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  };
}

/** Deterministic smooth value noise in [-1, 1] for organic edge wobble and dry-patch micro-flakes. */
function smoothNoise(x: number, y: number, seed: number): number {
  const hash = (ix: number, iy: number) => {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (((h ^ (h >>> 16)) >>> 0) / 2147483648) - 1;
  };
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

const ramp = (v: number): number => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

/** Fast separable bilinear resize; when upscaling past 1.15x, adds fine sensor grain so high-MP skin is not overly smooth. */
function resized(photo: HandPhoto, longEdge: number): HandPhoto {
  const curLong = Math.max(photo.width, photo.height);
  if (Math.abs(curLong - longEdge) <= 2) return photo;
  const by = longEdge / curLong, width = Math.round(photo.width * by), height = Math.round(photo.height * by);
  const sw = photo.width, sh = photo.height, src = photo.data;
  const x0 = new Int32Array(width), x1 = new Int32Array(width), fx = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const p = Math.min(sw - 1, Math.max(0, (x + 0.5) * sw / width - 0.5)), k = Math.floor(p);
    x0[x] = k * 4; x1[x] = Math.min(sw - 1, k + 1) * 4; fx[x] = p - k;
  }
  const rows = new Float32Array(width * sh * 3);
  for (let y = 0; y < sh; y += 1) {
    const rowOff = y * sw * 4;
    for (let x = 0, to = y * width * 3; x < width; x += 1, to += 3) {
      const a = rowOff + x0[x]!, b = rowOff + x1[x]!, t = fx[x]!, s = 1 - t;
      rows[to] = src[a]! * s + src[b]! * t;
      rows[to + 1] = src[a + 1]! * s + src[b + 1]! * t;
      rows[to + 2] = src[a + 2]! * s + src[b + 2]! * t;
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const addGrain = by > 1.15 ? Math.min(2.6, (by - 1) * 1.4) : 0, random = randomFrom(19);
  for (let y = 0; y < height; y += 1) {
    const p = Math.min(sh - 1, Math.max(0, (y + 0.5) * sh / height - 0.5)), k = Math.floor(p), t = p - k, s = 1 - t;
    const r0 = k * width * 3, r1 = Math.min(sh - 1, k + 1) * width * 3;
    for (let x = 0, to = y * width * 4, c3 = 0; x < width; x += 1, to += 4, c3 += 3) {
      const grain = addGrain ? (random() + random() + random() - 1.5) * addGrain : 0;
      data[to] = rows[r0 + c3]! * s + rows[r1 + c3]! * t + grain;
      data[to + 1] = rows[r0 + c3 + 1]! * s + rows[r1 + c3 + 1]! * t + grain;
      data[to + 2] = rows[r0 + c3 + 2]! * s + rows[r1 + c3 + 2]! * t + grain;
      data[to + 3] = 255;
    }
  }
  return { width, height, data };
}

const sourceCache = new Map<string, HandPhoto>();
const sizedCache = new Map<string, HandPhoto>();

function loadPortrait(photo: string, longEdge: number): HandPhoto {
  const key = `${photo}@${longEdge}`;
  const hit = sizedCache.get(key);
  if (hit) return hit;
  let raw = sourceCache.get(photo);
  if (!raw) {
    const path = join(PHOTOS, `${photo}.jpg`);
    assertAllowedPath(path);
    raw = loadHandImage(path).photo;
    sourceCache.set(photo, raw);
  }
  const photoSized = resized(raw, longEdge);
  // Keep up to 2 sized portraits cached so memory stays lean on 24+ MP runs.
  if (sizedCache.size >= 2) sizedCache.delete(sizedCache.keys().next().value!);
  sizedCache.set(key, photoSized);
  return photoSized;
}

/** Local smooth linear RGB over a sub-box, used to extract skin's own high-frequency pores/grain (`orig / smooth`). */
function boxSmoothLinear(photo: HandPhoto, box: PixelBox, radius: number): readonly [Float32Array, Float32Array, Float32Array] {
  const w = box.x1 - box.x0, h = box.y1 - box.y0, r = Math.max(1, Math.round(radius));
  const planes = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)] as const;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = ((box.y0 + y) * photo.width + box.x0 + x) * 4, q = y * w + x;
    planes[0][q] = LINEAR[photo.data[p]!]!;
    planes[1][q] = LINEAR[photo.data[p + 1]!]!;
    planes[2][q] = LINEAR[photo.data[p + 2]!]!;
  }
  for (const plane of planes) boxBlurPlane(plane, w, h, r, 2, true);
  return planes;
}

/** Distance from `(px, py)` to a polyline in pixels, plus normalized parameter along it `t` in 0..1. */
function distToArc(px: number, py: number, pts: readonly Point2[], width: number, height: number): { dist: number; t: number } {
  let best = Infinity, bestT = 0, total = 0;
  const segs: { ax: number; ay: number; bx: number; by: number; len: number; start: number }[] = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const ax = pts[i]![0] * width, ay = pts[i]![1] * height, bx = pts[i + 1]![0] * width, by = pts[i + 1]![1] * height;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    segs.push({ ax, ay, bx, by, len, start: total });
    total += len;
  }
  for (const s of segs) {
    const dx = s.bx - s.ax, dy = s.by - s.ay;
    const u = Math.min(1, Math.max(0, ((px - s.ax) * dx + (py - s.ay) * dy) / (s.len * s.len)));
    const d = Math.hypot(px - (s.ax + u * dx), py - (s.ay + u * dy));
    if (d < best) { best = d; bestT = (s.start + u * s.len) / Math.max(1, total); }
  }
  return { dist: best, t: bestT };
}

export function faceSceneOf(one: FaceCase, seed: number): FaceScene {
  const truth = loadPortrait(one.photo, one.longEdge);
  const { width, height } = truth;
  const lm = FACES[one.photo];
  const faceWidthPx = lm.faceWidth * width;
  const faceBox: PixelBox = {
    x0: Math.max(0, Math.floor(lm.faceBox[0] * width)),
    y0: Math.max(0, Math.floor(lm.faceBox[1] * height)),
    x1: Math.min(width, Math.ceil(lm.faceBox[2] * width)),
    y1: Math.min(height, Math.ceil(lm.faceBox[3] * height)),
  };

  if (one.kind === 'clean') {
    return { truth, damaged: truth, faultMask: new Float32Array(0), faultBox: { x0: 0, y0: 0, x1: 0, y1: 0 }, faceWidthPx, faceBox };
  }

  const data = truth.data.slice();
  const isDark = lm.skin === 'dark';

  // Compute tight fault bounding box first so 24 MP processing stays fast and compact.
  const box: PixelBox = { x0: width, y0: height, x1: 0, y1: 0 };
  const expand = (x: number, y: number, rx: number, ry: number) => {
    box.x0 = Math.max(0, Math.min(box.x0, Math.floor(x - rx)));
    box.y0 = Math.max(0, Math.min(box.y0, Math.floor(y - ry)));
    box.x1 = Math.min(width, Math.max(box.x1, Math.ceil(x + rx)));
    box.y1 = Math.min(height, Math.max(box.y1, Math.ceil(y + ry)));
  };

  if (one.kind === 'pimple') {
    const r = (one.size ?? 0.014) * faceWidthPx;
    for (const [fx, fy] of one.at!) expand(fx * width, fy * height, r * 2.4 + 4, r * 2.4 + 4);
  } else if (one.kind === 'scratch') {
    const [ax, ay] = one.at![0]!, [bx, by] = one.to!;
    const pad = Math.max(12, faceWidthPx * 0.03);
    expand(ax * width, ay * height, pad, pad);
    expand(bx * width, by * height, pad, pad);
  } else if (one.kind === 'red-blotches' || one.kind === 'dry-patch') {
    const r = (one.size ?? 0.075) * faceWidthPx;
    for (const [fx, fy] of one.at!) expand(fx * width, fy * height, r * 1.8 + 6, r * 1.6 + 6);
  } else if (one.kind === 'forehead-shine') {
    const rx = (one.size ?? 0.11) * faceWidthPx, ry = rx * 0.62;
    for (const [fx, fy] of one.at!) expand(fx * width, fy * height, rx * 1.7 + 6, ry * 1.7 + 6);
  } else if (one.kind === 'dark-rings') {
    const half = faceWidthPx * 0.045;
    const arcs = one.detail === 'left-under-eye' ? [lm.underEyes[0]] : one.detail === 'right-under-eye' ? [lm.underEyes[1]] : lm.underEyes;
    for (const arc of arcs) for (const [fx, fy] of arc) expand(fx * width, fy * height, half * 2.2, half * 2.2);
  }

  const bw = Math.max(1, box.x1 - box.x0), bh = Math.max(1, box.y1 - box.y0);
  const faultMask = new Float32Array(bw * bh);
  // Extract the skin's own high-frequency grain/pores over the fault box.
  const poreR = Math.max(2, Math.round(faceWidthPx * 0.0045));
  const smooth = boxSmoothLinear(truth, box, poreR);
  const grainAt = (lx: number, ly: number, c: number, origLin: number) => {
    const s = smooth[c]![ly * bw + lx]!;
    return Math.min(1.55, Math.max(0.6, origLin / Math.max(0.005, s)));
  };

  if (one.kind === 'pimple') {
    const baseR = (one.size ?? 0.014) * faceWidthPx;
    const spots = one.at!.map(([fx, fy], k) => ({
      cx: fx * width, cy: fy * height,
      r: baseR * (k === 0 ? 1 : 0.86),
      phi: seed * 1.7 + k * 2.3,
    }));
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      let a = 0, core = 0;
      for (const s of spots) {
        const dx = px - s.cx, dy = py - s.cy, theta = Math.atan2(dy, dx);
        const wobble = 1 + 0.12 * Math.sin(2 * theta + s.phi) + 0.07 * Math.cos(3 * theta - s.phi);
        const d = Math.hypot(dx, dy) / (s.r * wobble);
        // Soft Gaussian-like erythematous halo + slightly raised inflamed core.
        const body = Math.exp(-d * d * 1.45) * ramp((1.8 - d) / 0.65);
        const center = Math.exp(-d * d * 4.5);
        if (body > a) a = body;
        if (center > core) core = center;
      }
      if (a <= 0.004) continue;
      faultMask[ly * bw + lx] = a;
      const p = (py * width + px) * 4;
      // Blood-rich inflamed red-brown shift; slightly darker & redder in the core, keeping skin's own grain.
      const mult = isDark
        ? [1 - 0.08 * a - 0.10 * core, 1 - 0.56 * a - 0.14 * core, 1 - 0.62 * a - 0.12 * core]
        : [1 - 0.12 * a - 0.08 * core, 1 - 0.58 * a - 0.16 * core, 1 - 0.60 * a - 0.14 * core];
      // Subtle raised pinpoint center on medium/large pimples (natural dome specular/head).
      const bump = one.detail !== 'small' ? core * (isDark ? 0.015 : 0.04) * Math.max(0, Math.min(1, 0.5 + 0.5 * smoothNoise(px * 0.25, py * 0.25, seed + 5))) : 0;
      for (let c = 0; c < 3; c += 1) {
        const orig = LINEAR[truth.data[p + c]!]!;
        const s = smooth[c]![ly * bw + lx]!;
        const g = 1 + (grainAt(lx, ly, c, orig) - 1) * (1 - 0.25 * core);
        data[p + c] = toByteFast(Math.max(0, s * mult[c]! * g + bump * (c === 0 ? 1.15 : c === 1 ? 0.85 : 0.72)));
      }
    }
  } else if (one.kind === 'scratch') {
    const [ax, ay] = one.at![0]!, [bx, by] = one.to!;
    const p0x = ax * width, p0y = ay * height, p1x = bx * width, p1y = by * height;
    const len = Math.hypot(p1x - p0x, p1y - p0y), nx = -(p1y - p0y) / len, ny = (p1x - p0x) / len;
    const bow = len * 0.06 * (seed % 2 === 0 ? 1 : -1);
    const arc: Point2[] = Array.from({ length: 21 }, (_, k) => {
      const t = k / 20, offset = bow * 4 * t * (1 - t) + smoothNoise(t * 5, seed, 31) * faceWidthPx * 0.003;
      return [(p0x + (p1x - p0x) * t + nx * offset) / width, (p0y + (p1y - p0y) * t + ny * offset) / height];
    });
    const half = Math.max(1.3, faceWidthPx * 0.0028), soft = Math.max(1.1, half * 0.85);
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      const { dist, t } = distToArc(px, py, arc, width, height);
      const taper = ramp(t / 0.1) * ramp((1 - t) / 0.1);
      const rough = 0.85 + 0.15 * smoothNoise(px / Math.max(2, half), py / Math.max(2, half), seed + 17);
      const a = ramp((half + soft - dist) / (2 * soft)) * taper * rough;
      if (a <= 0.004) continue;
      faultMask[ly * bw + lx] = a;
      const p = (py * width + px) * 4;
      const r0 = LINEAR[truth.data[p]!]!, g0 = LINEAR[truth.data[p + 1]!]!, b0 = LINEAR[truth.data[p + 2]!]!;
      const luma = linearLuma709(r0, g0, b0);
      // Pale epidermis scratch (lighter, dry/scuffed with skin grain retained).
      const target = isDark ? luma * 2.1 + 0.14 : Math.min(0.92, luma * 1.45 + 0.22);
      const grain = 0.9 + 0.1 * grainAt(lx, ly, 1, g0);
      for (let c = 0; c < 3; c += 1) {
        const orig = c === 0 ? r0 : c === 1 ? g0 : b0;
        const tint = c === 0 ? 1.02 : c === 1 ? 0.99 : 0.96;
        data[p + c] = toByteFast(orig * (1 - a * 0.88) + target * tint * grain * a * 0.88);
      }
    }
  } else if (one.kind === 'red-blotches') {
    const baseR = (one.size ?? 0.075) * faceWidthPx;
    const blobs = one.at!.flatMap(([fx, fy], k) => [
      { cx: fx * width, cy: fy * height, rx: baseR * 1.05, ry: baseR * 0.82, rot: (k + seed) * 0.6 },
      { cx: fx * width + baseR * 0.35 * (k % 2 ? -1 : 1), cy: fy * height + baseR * 0.22, rx: baseR * 0.68, ry: baseR * 0.58, rot: (k + seed) * -0.5 },
    ]);
    const freq = 2.6 / Math.max(8, baseR);
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      let a = 0;
      for (const b of blobs) {
        const dx = px - b.cx, dy = py - b.cy, c = Math.cos(b.rot), s = Math.sin(b.rot);
        const u = (dx * c + dy * s) / b.rx, v = (-dx * s + dy * c) / b.ry;
        const warp = 1 + 0.22 * smoothNoise(px * freq, py * freq, seed + 23);
        const d = Math.hypot(u, v) / warp;
        const val = Math.exp(-d * d * 1.7) * ramp((1.45 - d) / 0.65);
        if (val > a) a = val;
      }
      if (a <= 0.004) continue;
      // Subtle organic mottling within the blotch while preserving 100% of original pores via multiplicative scaling.
      const mottle = 0.82 + 0.18 * smoothNoise(px * freq * 2.4, py * freq * 2.4, seed + 41);
      const strength = Math.min(1, a * mottle);
      faultMask[ly * bw + lx] = strength;
      const p = (py * width + px) * 4;
      const mult = isDark ? [1 + 0.04 * strength, 1 - 0.38 * strength, 1 - 0.42 * strength] : [1 - 0.02 * strength, 1 - 0.36 * strength, 1 - 0.40 * strength];
      for (let c = 0; c < 3; c += 1) data[p + c] = toByteFast(LINEAR[truth.data[p + c]!]! * mult[c]!);
    }
  } else if (one.kind === 'dark-rings') {
    const arcs = one.detail === 'left-under-eye' ? [lm.underEyes[0]] : one.detail === 'right-under-eye' ? [lm.underEyes[1]] : lm.underEyes;
    const half = faceWidthPx * 0.030;
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      let a = 0;
      for (const arc of arcs) {
        const { dist, t } = distToArc(px, py, arc, width, height);
        const ends = ramp(t / 0.22) * ramp((1 - t) / 0.22);
        const fall = Math.exp(-((dist / half) ** 2) * 1.35) * ramp((1.75 - dist / half) / 0.7);
        const v = fall * ends;
        if (v > a) a = v;
      }
      if (a <= 0.004) continue;
      faultMask[ly * bw + lx] = a;
      const p = (py * width + px) * 4;
      // Realistic tired-eye cool purplish-brown shadow, purely multiplicative so pores & fine lines stay intact.
      const mult = isDark
        ? [1 - 0.48 * a, 1 - 0.52 * a, 1 - 0.44 * a]
        : [1 - 0.44 * a, 1 - 0.48 * a, 1 - 0.36 * a];
      for (let c = 0; c < 3; c += 1) data[p + c] = toByteFast(LINEAR[truth.data[p + c]!]! * mult[c]!);
    }
  } else if (one.kind === 'forehead-shine') {
    const rx = (one.size ?? 0.11) * faceWidthPx, ry = rx * 0.60;
    const [fx, fy] = one.at![0]!, cx = fx * width, cy = fy * height;
    // Measure local average forehead linear luma so specular highlight scales naturally to both light and dark skin.
    let lumaSum = 0, lumaN = 0;
    for (let ly = 0; ly < bh; ly += 3) for (let lx = 0; lx < bw; lx += 3) {
      const p = ((box.y0 + ly) * width + box.x0 + lx) * 4;
      lumaSum += linearLuma709(LINEAR[truth.data[p]!]!, LINEAR[truth.data[p + 1]!]!, LINEAR[truth.data[p + 2]!]!);
      lumaN += 1;
    }
    const baseLuma = lumaSum / Math.max(1, lumaN);
    // Dielectric oil specular reflection: neutral white-sky light added on top of skin diffuse light, catching pore peaks.
    const specAmp = isDark ? Math.max(0.14, baseLuma * 1.45) : Math.max(0.20, Math.min(0.36, (0.86 - baseLuma) * 0.62));
    const freq = 2.0 / Math.max(10, rx);
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      const warp = 1 + 0.16 * smoothNoise(px * freq, py * freq, seed + 53);
      const d = Math.hypot((px - cx) / rx, (py - cy) / ry) / warp;
      const a = Math.exp(-d * d * 1.8) * ramp((1.55 - d) / 0.65);
      if (a <= 0.004) continue;
      faultMask[ly * bw + lx] = a;
      const p = (py * width + px) * 4;
      const gOrig = LINEAR[truth.data[p + 1]!]!;
      const micro = 0.82 + 0.18 * grainAt(lx, ly, 1, gOrig);
      // Slight cool-neutral sky sheen (`[0.97, 0.99, 1.03]`).
      const sheen = specAmp * a * micro;
      for (let c = 0; c < 3; c += 1) {
        const orig = LINEAR[truth.data[p + c]!]!;
        const cool = c === 0 ? 0.97 : c === 1 ? 0.99 : 1.03;
        data[p + c] = toByteFast(Math.min(0.985, orig + sheen * cool));
      }
    }
  } else if (one.kind === 'dry-patch') {
    const r = (one.size ?? 0.068) * faceWidthPx;
    const [fx, fy] = one.at![0]!, cx = fx * width, cy = fy * height;
    const freqMacro = 2.4 / Math.max(8, r);
    const freqFlake = 1 / Math.max(2.5, faceWidthPx * 0.009);
    for (let ly = 0; ly < bh; ly += 1) for (let lx = 0; lx < bw; lx += 1) {
      const px = box.x0 + lx, py = box.y0 + ly;
      const warp = 1 + 0.24 * smoothNoise(px * freqMacro, py * freqMacro, seed + 71);
      const d = Math.hypot((px - cx) / (r * 1.1), (py - cy) / (r * 0.88)) / warp;
      const a = Math.exp(-d * d * 1.65) * ramp((1.5 - d) / 0.65);
      if (a <= 0.004) continue;
      faultMask[ly * bw + lx] = a;
      const p = (py * width + px) * 4;
      // Flaky/ashy dry skin: uneven pale-desaturated scales over subtly irritated reddish base, preserving pores.
      const flakeRaw = smoothNoise(px * freqFlake, py * freqFlake, seed + 83) * 0.65
        + smoothNoise(px * freqFlake * 2.1, py * freqFlake * 2.1, seed + 97) * 0.35;
      const flake = ramp((flakeRaw + 0.15) / 0.75);
      const r0 = LINEAR[truth.data[p]!]!, g0 = LINEAR[truth.data[p + 1]!]!, b0 = LINEAR[truth.data[p + 2]!]!;
      const luma = linearLuma709(r0, g0, b0);
      const grain = grainAt(lx, ly, 1, g0);
      if (isDark) {
        // Ashy pale dry skin on dark skin: lifts & desaturates unevenly with flaky scale contrast.
        const ash = a * (0.35 + 0.55 * flake);
        const lift = (luma * 1.55 + 0.055) * (0.85 + 0.15 * grain);
        for (let c = 0; c < 3; c += 1) {
          const orig = c === 0 ? r0 : c === 1 ? g0 : b0;
          data[p + c] = toByteFast(orig * (1 - ash * 0.52) + lift * ash * 0.52);
        }
      } else {
        // Fair dry skin: mildly irritated pink-red base + chalky pale scales.
        const pink = a * (1 - 0.45 * flake);
        const scale = a * flake;
        const chalk = Math.min(0.95, (luma * 1.25 + 0.08) * (0.88 + 0.12 * grain));
        const mult = [1 - 0.02 * pink, 1 - 0.24 * pink, 1 - 0.22 * pink];
        for (let c = 0; c < 3; c += 1) {
          const orig = c === 0 ? r0 : c === 1 ? g0 : b0;
          data[p + c] = toByteFast(orig * mult[c]! * (1 - scale * 0.42) + chalk * scale * 0.42);
        }
      }
    }
  }

  return { truth, damaged: { width, height, data }, faultMask, faultBox: box, faceWidthPx, faceBox };
}
