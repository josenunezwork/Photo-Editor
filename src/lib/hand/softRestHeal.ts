import { healLineAlong } from '@/tools/paint/healAlong';
import { changedPatch, cutOut, middleOfList, type HandPatch } from './patch';
import { cornersOf, coverAlong, rectAround, type HandCover, type HandRect, type PressedPoint } from './shape';
import { evenPoints, normalsOf, type HandPhoto, type HandPoint } from './snapPath';
import { findSoftRest, sampleLWC, type SoftRestPoint } from './softRest';

/** Minimum fractional reduction in soft-rest score required to keep the second pass. */
const CLEARLY_BETTER = 0.6;
/** Maximum padded chunk bbox passed to `healLineAlong` so diagonal 24 MP strips never allocate huge buffers or bail out. */
const MAX_CHUNK_BBOX_PX = 2_500_000;
const CHUNK_OVERLAP_PTS = 4;

export type StripFiller = (
  pixels: Uint8ClampedArray,
  state: Uint8Array,
  width: number,
  height: number,
  rect: HandRect,
) => Promise<Uint8ClampedArray | null>;

export interface SoftRestHealOptions {
  readonly signal?: AbortSignal;
  /** Continuous `0..1` selection/cutout strength at integer photo pixel `(x, y)`. */
  readonly strengthAt?: (x: number, y: number) => number;
  readonly isInteriorStart?: boolean;
  readonly isInteriorEnd?: boolean;
}

interface GroundRef { readonly l: number; readonly w: number; readonly c: number }

/** Reads `rect` from `before` with `overlays` RGB applied directly (preserving semi-transparent alpha without darkening). */
function readWithOverlays(before: HandPhoto, overlays: readonly HandPatch[], rect: HandRect): Uint8Array {
  const buf = new Uint8Array(cutOut(before, rect).buffer);
  for (const ov of overlays) {
    const x0 = Math.max(rect.x, ov.rect.x), y0 = Math.max(rect.y, ov.rect.y);
    const x1 = Math.min(rect.x + rect.w, ov.rect.x + ov.rect.w), y1 = Math.min(rect.y + rect.h, ov.rect.y + ov.rect.h);
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y += 1) {
      let src = ((y - ov.rect.y) * ov.rect.w + x0 - ov.rect.x) * 4;
      let dst = ((y - rect.y) * rect.w + x0 - rect.x) * 4;
      for (let x = x0; x < x1; x += 1, src += 4, dst += 4) {
        if (ov.data[src + 3]! > 0 && buf[dst + 3]! > 0) {
          buf[dst] = ov.data[src]!;
          buf[dst + 1] = ov.data[src + 1]!;
          buf[dst + 2] = ov.data[src + 2]!;
        }
      }
    }
  }
  return buf;
}

/** Estimates local flanking ground LWC for each station in `run` using medians of both flanks (never averaging an adjacent object into the ground). */
function runGroundRefs(
  photo: HandPhoto,
  overlays: readonly HandPatch[],
  run: readonly SoftRestPoint[],
  wEff: number,
): (GroundRef | null)[] {
  const n = run.length;
  const nms = normalsOf(run, false, Math.min(4, Math.max(1, n >> 2)));
  const sides: GroundRef[][] = Array.from({ length: n }, () => []);
  const tmp = new Float32Array(3);
  for (let i = 0; i < n; i += 1) {
    const pt = run[i]!, nm = nms[i]!, far = Math.max(wEff * 0.85, pt.halfWidth * 2.0);
    for (const dir of [-1, 1] as const) {
      if (sampleLWC(photo, pt.x + nm.x * dir * far, pt.y + nm.y * dir * far, tmp, 0, overlays)) {
        sides[i]!.push({ l: tmp[0]!, w: tmp[1]!, c: tmp[2]! });
      }
    }
  }
  const win = Math.max(4, Math.min(14, Math.round(n * 0.18)));
  return sides.map((_, i) => {
    const ls: number[] = [], ws: number[] = [], cs: number[] = [];
    for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j += 1) {
      for (const r of sides[j]!) { ls.push(r.l); ws.push(r.w); cs.push(r.c); }
    }
    return ls.length ? { l: middleOfList(ls), w: middleOfList(ws), c: middleOfList(cs) } : null;
  });
}

/** True when a smoothed 5-point sample at `(x, y)` sits on local ground (or its soft achromatic shadow), not a foreground object. */
function isRunGround(
  photo: HandPhoto,
  overlays: readonly HandPatch[],
  x: number,
  y: number,
  ground: GroundRef,
  tmp: Float32Array,
  rad: number,
  brightTol = 0.32,
  darkTol = 0.72,
  chromaTol = 0.095,
): boolean {
  let sl = 0, sw = 0, sc = 0, cnt = 0;
  for (const [dx, dy] of [[0, 0], [-rad, 0], [rad, 0], [0, -rad], [0, rad]] as const) {
    if (sampleLWC(photo, x + dx, y + dy, tmp, 0, overlays)) {
      sl += tmp[0]!; sw += tmp[1]!; sc += tmp[2]!; cnt += 1;
    }
  }
  if (cnt === 0) return false;
  const dl = sl / cnt - ground.l;
  const dc = Math.hypot(sw / cnt - ground.w, sc / cnt - ground.c);
  return dl <= brightTol && -dl <= darkTol && dc <= chromaTol;
}

/**
 * Safely extends a run endpoint along the cable's own curved path (`stations`/`normals`), stopping at `way`'s ends
 * or before any foreground object (including a lookahead buffer equal to the brush half-width so the round cap never
 * overlaps adjacent objects). Past a short feather margin, continues only while the shadow dip itself persists.
 */
function extendEnd(
  photo: HandPhoto,
  overlays: readonly HandPatch[],
  anchor: SoftRestPoint,
  stations: readonly HandPoint[],
  normals: readonly HandPoint[],
  stepPx: number,
  dir: -1 | 1,
  maxExt: number,
  shortExt: number,
  wEff: number,
  fine: number,
  ground: GroundRef | null,
): HandPoint[] {
  if (!ground || !(maxExt > 0) || stations.length < 2) return [];
  // Find nearest station along `way` to `anchor`.
  let bestI = 0, bestD2 = Infinity;
  for (let i = 0; i < stations.length; i += 1) {
    const p = stations[i]!, nm = normals[i]!;
    const px = p.x + nm.x * anchor.offset, py = p.y + nm.y * anchor.offset;
    const d2 = (px - anchor.x) ** 2 + (py - anchor.y) ** 2;
    if (d2 < bestD2) { bestD2 = d2; bestI = i; }
  }
  const lookSteps = Math.max(1, Math.ceil((3 * fine) / stepPx));
  const maxSteps = Math.floor(maxExt / stepPx), shortSteps = Math.ceil(shortExt / stepPx);
  const rad = Math.max(1.5, fine), far = Math.max(wEff * 0.85, anchor.halfWidth * 2.0), tmp = new Float32Array(3);
  const out: HandPoint[] = [];
  for (let s = 1; s <= maxSteps; s += 1) {
    const idx = bestI + dir * s;
    if (idx < 0 || idx >= stations.length) break;
    const p = stations[idx]!, nm = normals[idx]!;
    const px = p.x + nm.x * anchor.offset, py = p.y + nm.y * anchor.offset;
    if (!isRunGround(photo, overlays, px, py, ground, tmp, rad)) break;
    const lookIdx = Math.min(stations.length - 1, Math.max(0, idx + dir * lookSteps));
    const lp = stations[lookIdx]!, lnm = normals[lookIdx]!;
    const lx = lp.x + lnm.x * anchor.offset, ly = lp.y + lnm.y * anchor.offset;
    if (!isRunGround(photo, overlays, lx, ly, ground, tmp, rad)) break;
    if (s > shortSteps) {
      if (!sampleLWC(photo, px, py, tmp, 0, overlays)) break;
      const cL = tmp[0]!;
      let localDip = ground.l - cL;
      if (sampleLWC(photo, px - nm.x * far, py - nm.y * far, tmp, 0, overlays)) {
        const aL = tmp[0]!;
        if (sampleLWC(photo, px + nm.x * far, py + nm.y * far, tmp, 0, overlays)) {
          const bL = tmp[0]!;
          localDip = Math.max(localDip, Math.min(aL - cL, bL - cL));
        }
      }
      if (localDip < 0.035) break;
    }
    out.push({ x: px, y: py });
  }
  return out;
}

/** Zeros cover pixels that fall on foreground objects (or within a safety ring of them), using local ground along the chunk. */
function maskOutForeground(
  cover: HandCover,
  chunkPts: readonly PressedPoint[],
  chunkGrounds: readonly (GroundRef | null)[],
  photo: HandPhoto,
  overlays: readonly HandPatch[],
  marginPx: number,
): boolean {
  const { rect: { x: rx, y: ry, w, h }, data } = cover;
  // Subsample anchor points so nearest-ground lookup stays O(1) even on long 24 MP runs.
  const anchors: { readonly x: number; readonly y: number; readonly g: GroundRef }[] = [];
  const stepA = Math.max(1, Math.floor(chunkPts.length / 24));
  for (let k = 0; k < chunkPts.length; k += stepA) {
    const g = chunkGrounds[k];
    if (g) anchors.push({ x: chunkPts[k]!.x, y: chunkPts[k]!.y, g });
  }
  const lastG = chunkGrounds.at(-1);
  if (lastG && (anchors.length === 0 || anchors.at(-1)!.x !== chunkPts.at(-1)!.x)) {
    anchors.push({ x: chunkPts.at(-1)!.x, y: chunkPts.at(-1)!.y, g: lastG });
  }
  if (anchors.length === 0) return true;

  const foreign = new Uint8Array(w * h);
  const tmp = new Float32Array(3);
  const rad = Math.max(1.5, marginPx);
  let hasForeign = false;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const idx = y * w + x;
    if (!(data[idx]! > 0)) continue;
    const gx = rx + x, gy = ry + y;
    let bestD2 = Infinity, bestG = anchors[0]!.g;
    for (let k = 0; k < anchors.length; k += 1) {
      const a = anchors[k]!, d2 = (gx - a.x) ** 2 + (gy - a.y) ** 2;
      if (d2 < bestD2) { bestD2 = d2; bestG = a.g; }
    }
    // Fast single-pixel check first; only run 5-point smoothed check if the pixel itself looks suspicious.
    if (sampleLWC(photo, gx, gy, tmp, 0, overlays)) {
      const dl = tmp[0]! - bestG.l;
      const dc = Math.hypot(tmp[1]! - bestG.w, tmp[2]! - bestG.c);
      if (dl <= 0.42 && -dl <= 1.1 && dc <= 0.12) continue;
    }
    if (!isRunGround(photo, overlays, gx, gy, bestG, tmp, rad, 0.42, 1.1, 0.12)) {
      foreign[idx] = 1;
      hasForeign = true;
    }
  }
  if (hasForeign) {
    const m = Math.max(1, Math.min(4, Math.round(marginPx)));
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      if (!foreign[y * w + x]) continue;
      for (let dy = -m; dy <= m; dy += 1) {
        const ny = y + dy; if (ny < 0 || ny >= h) continue;
        for (let dx = -m; dx <= m; dx += 1) {
          const nx = x + dx; if (nx < 0 || nx >= w) continue;
          data[ny * w + nx] = 0;
        }
      }
    }
  }
  for (let i = 0; i < data.length; i += 1) if (data[i]! > 0) return true;
  return false;
}

/** Splits a single strip polyline (with matching per-point local ground refs) into chunks whose padded bboxes fit within `MAX_CHUNK_BBOX_PX`. */
function chunkRunPoints(
  pts: readonly PressedPoint[],
  grounds: readonly (GroundRef | null)[],
  pad: number,
): { readonly pts: PressedPoint[]; readonly grounds: (GroundRef | null)[] }[] {
  if (pts.length < 2) return [];
  const chunks: { readonly pts: PressedPoint[]; readonly grounds: (GroundRef | null)[] }[] = [];
  let start = 0;
  while (start < pts.length - 1) {
    let minX = pts[start]!.x, maxX = minX, minY = pts[start]!.y, maxY = minY, end = start;
    for (let i = start + 1; i < pts.length; i += 1) {
      const p = pts[i]!;
      const nx0 = Math.min(minX, p.x), nx1 = Math.max(maxX, p.x), ny0 = Math.min(minY, p.y), ny1 = Math.max(maxY, p.y);
      if (end > start && (nx1 - nx0 + 2 * pad) * (ny1 - ny0 + 2 * pad) > MAX_CHUNK_BBOX_PX) break;
      minX = nx0; maxX = nx1; minY = ny0; maxY = ny1; end = i;
    }
    if (end <= start) end = Math.min(pts.length - 1, start + 1);
    const from = Math.max(0, start - (start > 0 ? CHUNK_OVERLAP_PTS : 0));
    const to = Math.min(pts.length - 1, end + (end < pts.length - 1 ? CHUNK_OVERLAP_PTS : 0));
    chunks.push({ pts: pts.slice(from, to + 1), grounds: grounds.slice(from, to + 1) });
    if (end >= pts.length - 1) break;
    start = end;
  }
  return chunks;
}

/** Merges `first` and pass-2 patches into one minimal `HandPatch` without darkening semi-transparent pixels. */
function mergePatches(before: HandPhoto, first: HandPatch, added: readonly HandPatch[]): HandPatch | null {
  const allCorners = [...cornersOf(first.rect), ...added.flatMap((p) => cornersOf(p.rect))];
  const union = rectAround(allCorners, 0, before);
  if (!union) return first;
  const out = new Uint8ClampedArray(union.w * union.h * 4);
  const stamp = (patch: HandPatch) => {
    const ox = patch.rect.x - union.x, oy = patch.rect.y - union.y;
    for (let y = 0; y < patch.rect.h; y += 1) {
      let src = y * patch.rect.w * 4;
      let dst = ((oy + y) * union.w + ox) * 4;
      for (let x = 0; x < patch.rect.w; x += 1, src += 4, dst += 4) {
        if (patch.data[src + 3]! > 0) {
          out[dst] = patch.data[src]!;
          out[dst + 1] = patch.data[src + 1]!;
          out[dst + 2] = patch.data[src + 2]!;
          out[dst + 3] = patch.data[src + 3]!;
        }
      }
    }
  };
  stamp(first);
  for (const p of added) stamp(p);
  // Drop pixels that ended up identical to `before` so untouched pixels remain transparent in the patch.
  const bData = before.data, bw = before.width;
  for (let y = 0; y < union.h; y += 1) {
    let dst = y * union.w * 4, bp = ((union.y + y) * bw + union.x) * 4;
    for (let x = 0; x < union.w; x += 1, dst += 4, bp += 4) {
      if (out[dst + 3] === 0) continue;
      if (bData[bp + 3] === 0 || (out[dst] === bData[bp] && out[dst + 1] === bData[bp + 1] && out[dst + 2] === bData[bp + 2])) {
        out[dst] = 0; out[dst + 1] = 0; out[dst + 2] = 0; out[dst + 3] = 0;
      }
    }
  }
  return { rect: union, data: out };
}

/**
 * Runs the soft-rest measure once on a healed line patch. Returns `null` when aborted, returns `first` untouched
 * (same bytes, zero full-bbox allocation) when nothing is left, and otherwise heals each detected open-ground shadow
 * strip via chunked `healLineAlong` in the same Undo step, keeping the result only if clearly better.
 */
export async function healSoftRest(
  before: HandPhoto,
  first: HandPatch,
  way: readonly HandPoint[],
  wide: number,
  scale: number,
  fill: StripFiller,
  options?: SoftRestHealOptions,
): Promise<HandPatch | null> {
  const signal = options?.signal;
  if (signal?.aborted) return null;
  if (way.length < 2) return first;

  const strengthAt = options?.strengthAt ?? (() => 1);
  const fine = Math.max(1, scale), wEff = Math.max(4 * fine, wide);
  const checkOpts = {
    isInteriorStart: options?.isInteriorStart,
    isInteriorEnd: options?.isInteriorEnd,
  };
  const rest1 = findSoftRest(before, way, wEff, scale, { ...checkOpts, overlays: [first] });
  if (signal?.aborted) return null;
  if (!rest1) return first;

  const stepPx = Math.max(3, fine * 2);
  const wayStations = evenPoints(way, stepPx, false);
  const wayNormals = normalsOf(wayStations, false, Math.min(8, Math.max(2, Math.round(14 / stepPx))));
  const feather = Math.max(1.5, 1.4 * fine);
  const sizeOf = (halfWidth: number) => Math.min(wEff * 3.0, Math.max(wEff * 1.25, halfWidth * 3.3 + 5 * fine));
  const shortExt = Math.min(wEff * 0.9, 14 * fine);
  const maxExt = Math.max(wEff * 4.5, 40 * fine);
  const healSignal = signal ?? new AbortController().signal;

  const overlays: HandPatch[] = [first];
  const pass2Patches: HandPatch[] = [];

  for (const run of rest1.runs) {
    if (signal?.aborted) return null;
    if (run.length < 2) continue;

    const grounds = runGroundRefs(before, overlays, run, wEff);
    const a0 = run[0]!, b1 = run.at(-1)!;
    const sStart = sizeOf(a0.halfWidth), sEnd = sizeOf(b1.halfWidth);

    const pts: PressedPoint[] = [];
    const ptGrounds: (GroundRef | null)[] = [];
    const extStart = extendEnd(before, overlays, a0, wayStations, wayNormals, stepPx, -1, maxExt, shortExt, wEff, fine, grounds[0]!);
    for (let k = extStart.length - 1; k >= 0; k -= 1) {
      pts.push({ x: extStart[k]!.x, y: extStart[k]!.y, press: sStart * 0.95 });
      ptGrounds.push(grounds[0]!);
    }
    for (let k = 0; k < run.length; k += 1) {
      const pt = run[k]!;
      pts.push({ x: pt.x, y: pt.y, press: sizeOf(pt.halfWidth) });
      ptGrounds.push(grounds[k]!);
    }
    const extEnd = extendEnd(before, overlays, b1, wayStations, wayNormals, stepPx, 1, maxExt, shortExt, wEff, fine, grounds.at(-1)!);
    for (const ep of extEnd) {
      pts.push({ x: ep.x, y: ep.y, press: sEnd * 0.95 });
      ptGrounds.push(grounds.at(-1)!);
    }
    if (pts.length < 2) continue;

    const runMaxSize = pts.reduce((m, p) => Math.max(m, p.press ?? 0), 0);
    if (!(runMaxSize > 0)) continue;
    const radius = Math.ceil(runMaxSize / 2 + feather) + 2;
    const chunks = chunkRunPoints(pts, ptGrounds, radius + 64);

    for (const { pts: chunkPts, grounds: chunkGrounds } of chunks) {
      if (signal?.aborted) return null;
      const chunkMax = chunkPts.reduce((m, p) => Math.max(m, p.press ?? 0), 0);
      if (!(chunkMax > 0)) continue;
      const cover = coverAlong(
        chunkPts.map((p) => ({ ...p, press: (p.press ?? chunkMax) / chunkMax })),
        chunkMax,
        feather,
        before,
      );
      if (!cover) continue;
      if (!maskOutForeground(cover, chunkPts, chunkGrounds, before, overlays, Math.max(2, fine))) continue;

      let ox = 0, oy = 0;
      const chunkRadius = Math.ceil(chunkMax / 2 + feather) + 2;
      const repaired = await healLineAlong({ radius: chunkRadius, kept: [], start: null }, chunkPts, {
        size: before,
        strengthAt,
        signal: healSignal,
        solid: true,
        read: (rect) => {
          ox = rect.x; oy = rect.y;
          return { width: rect.w, height: rect.h, data: readWithOverlays(before, overlays, rect) };
        },
        cover: () => ({
          rect: { x: cover.rect.x - ox, y: cover.rect.y - oy, w: cover.rect.w, h: cover.rect.h },
          cover: cover.data,
        }),
        fill: (rect, pixels, state) => fill(pixels, state, rect.w, rect.h, { x: ox + rect.x, y: oy + rect.y, w: rect.w, h: rect.h }),
      });
      if (signal?.aborted) return null;
      if (!repaired) continue;

      // Extract only pixels changed by pass 2 relative to the pass-1 view, preserving original alpha.
      const beforeChunk: HandPhoto = { width: repaired.rect.w, height: repaired.rect.h, data: repaired.now };
      const localDiff = changedPatch(beforeChunk, { x: 0, y: 0, w: repaired.rect.w, h: repaired.rect.h }, repaired.healed);
      if (localDiff) {
        const chunkPatch: HandPatch = { rect: repaired.rect, data: localDiff.data };
        pass2Patches.push(chunkPatch);
        overlays.push(chunkPatch);
      }
    }
  }

  if (signal?.aborted) return null;
  if (pass2Patches.length === 0) return first;

  const rest2 = findSoftRest(before, way, wEff, scale, { ...checkOpts, overlays });
  if (signal?.aborted) return null;
  if (rest2 && rest2.sideWord === rest1.sideWord && rest2.score >= rest1.score * CLEARLY_BETTER) return first;

  return mergePatches(before, first, pass2Patches) ?? first;
}
