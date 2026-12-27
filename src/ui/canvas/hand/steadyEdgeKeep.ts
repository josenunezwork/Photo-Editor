/** Steady "Keep to the edge": minimax OKLab barrier (`snapPath.ts`) on a GPU-downsampled patch, refined at full size on release. */
import type { Compositor } from '@/engine/Compositor';
import { eyePlane, type HandPhoto } from '@/lib/hand/snapPath';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { StrokeDirtyRect } from '@/tools/paint/brush';

export type ComputeEdgeKeepMaskAsync = (
  photo: HandPhoto,
  seed: { readonly x: number; readonly y: number },
  seedRadius: number,
  signal?: AbortSignal,
) => Promise<Float32Array | null>;

export interface SteadyEdgeKeepSession {
  readonly alphaAt: (x: number, y: number) => number; readonly ensureCovered: (rect: StrokeDirtyRect | null) => void;
  readonly needsFullSizeRefine: (dirtyRect: StrokeDirtyRect | null) => boolean; readonly refineFullSize: (dirtyRect: StrokeDirtyRect | null) => boolean;
  readonly refineFullSizeAsync: (
    dirtyRect: StrokeDirtyRect | null,
    computeMask: ComputeEdgeKeepMaskAsync,
    readClean?: <T>(read: () => T) => T,
    signal?: AbortSignal,
  ) => Promise<boolean>;
  readonly dispose: () => void;
}
interface MaskPatch { readonly rect: StrokeDirtyRect; readonly width: number; readonly height: number; readonly alpha: Float32Array }

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0: number, e1: number, x: number): number => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

class PixelMinHeap {
  private k = new Float32Array(1024); private v = new Int32Array(1024); size = 0;
  push(key: number, val: number): void {
    if (this.size >= this.k.length) { const nk = new Float32Array(this.k.length * 2), nv = new Int32Array(this.v.length * 2); nk.set(this.k); nv.set(this.v); this.k = nk; this.v = nv; }
    let i = this.size++; while (i > 0) { const p = (i - 1) >> 1; if (this.k[p]! <= key) break; this.k[i] = this.k[p]!; this.v[i] = this.v[p]!; i = p; }
    this.k[i] = key; this.v[i] = val;
  }
  pop(): number {
    const top = this.v[0]!;
    if (--this.size > 0) {
      const key = this.k[this.size]!, val = this.v[this.size]!, half = this.size >> 1; let i = 0;
      while (i < half) { let c = (i << 1) + 1; if (c + 1 < this.size && this.k[c + 1]! < this.k[c]!) c += 1; if (key <= this.k[c]!) break; this.k[i] = this.k[c]!; this.v[i] = this.v[c]!; i = c; }
      this.k[i] = key; this.v[i] = val;
    }
    return top;
  }
}

export function computeEdgeKeepMask(photo: HandPhoto, seed: { readonly x: number; readonly y: number }, options: { readonly seedRadius?: number } = {}) {
  const { width: w, height: h } = photo, n = w * h, plane = eyePlane(photo);
  const cx = clamp(Math.round(seed.x), 0, w - 1), cy = clamp(Math.round(seed.y), 0, h - 1), r = clamp(Math.round(options.seedRadius ?? 4), 2, 7);
  const ci = (cy * w + cx) * 3, r0 = plane[ci]!, r1 = plane[ci + 1]!, r2 = plane[ci + 2]!;
  let ws = 0, s0 = 0, s1 = 0, s2 = 0, ssq = 0;
  for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
    const x = cx + dx, y = cy + dy; if (x < 0 || x >= w || y < 0 || y >= h || dx * dx + dy * dy > r * r + 1) continue;
    const i = (y * w + x) * 3, p0 = plane[i]!, p1 = plane[i + 1]!, p2 = plane[i + 2]!, wt = Math.exp(-Math.hypot(p0 - r0, p1 - r1, p2 - r2) / 0.08);
    ws += wt; s0 += p0 * wt; s1 += p1 * wt; s2 += p2 * wt; ssq += (p0 * p0 + p1 * p1 + p2 * p2) * wt;
  }
  const c0 = ws > 0 ? s0 / ws : r0, c1 = ws > 0 ? s1 / ws : r1, c2 = ws > 0 ? s2 / ws : r2;
  const sp = clamp(Math.sqrt(Math.max(0, (ws > 0 ? ssq / ws : 0) - (c0 * c0 + c1 * c1 + c2 * c2))), 0.02, 0.062);
  const low = Math.max(0.10, sp * 1.45 + 0.062), high = low + 0.09, stop = high + 0.02;
  const dist = new Float32Array(n).fill(Infinity), done = new Uint8Array(n), heap = new PixelMinHeap();
  const seedIdx = cy * w + cx; dist[seedIdx] = 0; heap.push(0, seedIdx);
  const dirs = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]] as const;
  const stepTol = sp * 0.72, backTol = sp * 0.95, seedTol = Math.min(0.135, sp * 1.65 + 0.032);
  while (heap.size > 0) {
    const idx = heap.pop(); if (done[idx]) continue; done[idx] = 1;
    const cur = dist[idx]!; if (cur >= stop) break;
    const y = Math.floor(idx / w), x = idx - y * w, pi = idx * 3, p0 = plane[pi]!, p1 = plane[pi + 1]!, p2 = plane[pi + 2]!;
    for (const [ox, oy, diag] of dirs) {
      const nx = x + ox, ny = y + oy; if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx; if (done[ni]) continue;
      const qi = ni * 3, q0 = plane[qi]!, q1 = plane[qi + 1]!, q2 = plane[qi + 2]!;
      const b1 = (clamp(y - oy, 0, h - 1) * w + clamp(x - ox, 0, w - 1)) * 3, b2 = (clamp(y - 2 * oy, 0, h - 1) * w + clamp(x - 2 * ox, 0, w - 1)) * 3;
      const step = Math.hypot(q0 - p0, q1 - p1, q2 - p2);
      const back = Math.max(Math.hypot(q0 - plane[b1]!, q1 - plane[b1 + 1]!, q2 - plane[b1 + 2]!) * 0.68, Math.hypot(q0 - plane[b2]!, q1 - plane[b2 + 1]!, q2 - plane[b2 + 2]!) * 0.56);
      const cand = Math.max(cur, Math.max(0, step - stepTol) * 1.75 + Math.max(0, back - backTol) * 1.15 + Math.max(0, Math.hypot(q0 - c0, q1 - c1, q2 - c2) - seedTol) * 1.65) + 0.00006 * diag;
      if (cand < dist[ni]! && cand <= stop) { dist[ni] = cand; heap.push(cand, ni); }
    }
  }
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const d = dist[i]!; alpha[i] = d <= low ? 1 : d >= high ? 0 : 1 - smoothstep(low, high, d); }
  return { alpha, stats: { c0, c1, c2, spread: sp } };
}

function samplePatch(patch: MaskPatch, x: number, y: number): number {
  const { rect, width: w, height: h, alpha } = patch, fx = ((x + 0.5 - rect.x) / rect.w) * w - 0.5, fy = ((y + 0.5 - rect.y) / rect.h) * h - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > w - 0.5 || fy > h - 0.5) return 0;
  const x0 = clamp(Math.floor(fx), 0, w - 1), y0 = clamp(Math.floor(fy), 0, h - 1), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = clamp(fx - x0, 0, 1), ty = clamp(fy - y0, 0, 1);
  return (alpha[y0 * w + x0]! * (1 - tx) + alpha[y0 * w + x1]! * tx) * (1 - ty) + (alpha[y1 * w + x0]! * (1 - tx) + alpha[y1 * w + x1]! * tx) * ty;
}

export function createSteadyEdgeKeepSession(params: {
  readonly compositor: Compositor; readonly document: EditorDocument; readonly target: { readonly kind: 'layer' | 'mask'; readonly layer: Layer; readonly width: number; readonly height: number } | null;
  readonly startDocPoints: readonly { readonly x: number; readonly y: number }[]; readonly brushSize: number; readonly zoom: number;
  readonly withCleanComposite?: (refresh: () => void) => void;
  readonly skipInitialCoarse?: boolean;
}): SteadyEdgeKeepSession | null {
  const { compositor, document: doc, target, startDocPoints, brushSize, zoom, withCleanComposite, skipInitialCoarse } = params;
  if (compositor.isContextLost() || !startDocPoints.length) return null;
  const canReadLive = target === null || target.kind === 'mask', viewScale = Math.max(1, 1 / Math.max(0.05, zoom));
  const initPad = Math.max(Math.round(brushSize * 3), Math.round((viewScale > 1.35 ? 540 : 360) * viewScale));
  const toDoc = target ? prepareSourceToDocumentPoint(target.layer) : null, pt = { x: 0, y: 0 };

  const sessions = startDocPoints.map((seedDoc) => {
    const sx = clamp(seedDoc.x, 0, doc.width - 1), sy = clamp(seedDoc.y, 0, doc.height - 1);
    let coarse: MaskPatch | null = null, full: MaskPatch | null = null;
    const readPatch = (x0: number, y0: number, x1: number, y1: number, maxPx: number) => {
      const rx0 = clamp(Math.floor(x0), 0, doc.width - 1), ry0 = clamp(Math.floor(y0), 0, doc.height - 1), rx1 = clamp(Math.ceil(x1), rx0 + 1, doc.width), ry1 = clamp(Math.ceil(y1), ry0 + 1, doc.height);
      const rect = { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };
      const read = rect.w * rect.h <= maxPx ? compositor.readCompositeRegionPixelsSrgb(doc, rect) : compositor.captureCompositeRectSample(doc, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, maxPx);
      if (!read) return null;
      return {
        rect,
        photo: { width: read.width, height: read.height, data: read.data },
        seed: { x: ((sx - rect.x) / rect.w) * read.width, y: ((sy - rect.y) / rect.h) * read.height },
        seedRadius: clamp(brushSize / ((rect.w / read.width) * 5), 2, 6),
      };
    };
    const build = (x0: number, y0: number, x1: number, y1: number, maxPx: number): MaskPatch | null => {
      const patch = readPatch(x0, y0, x1, y1, maxPx);
      return patch ? { rect: patch.rect, width: patch.photo.width, height: patch.photo.height, alpha: computeEdgeKeepMask(patch.photo, patch.seed, { seedRadius: patch.seedRadius }).alpha } : null;
    };
    if (!skipInitialCoarse) {
      coarse = build(sx - initPad, sy - initPad, sx + initPad, sy + initPad, Math.min(80_000, Math.max(16_384, Math.ceil(((initPad * 2) / viewScale) ** 2))));
      if (!coarse) return null;
    }
    const straddles = (dr: StrokeDirtyRect) => {
      if (!coarse) return false;
      const step = Math.max(1, Math.floor(Math.max(coarse.rect.w / coarse.width, coarse.rect.h / coarse.height)));
      let hasIn = false, hasOut = false;
      for (let y = dr.y; y < dr.y + dr.h && !(hasIn && hasOut); y += step) for (let x = dr.x; x < dr.x + dr.w; x += step) { const a = samplePatch(coarse, x, y); if (a >= 0.85) hasIn = true; else if (a <= 0.15) hasOut = true; }
      return hasIn && hasOut;
    };
    return {
      alphaAt: (dx: number, dy: number) => (full ? samplePatch(full, dx, dy) : coarse ? samplePatch(coarse, dx, dy) : 1),
      ensure: (dr: StrokeDirtyRect) => {
        if (!coarse || (!canReadLive && !withCleanComposite)) return;
        const m = Math.max(24, Math.round(brushSize * 0.75)), r = coarse.rect;
        // Clamp required bounds to the document so border-clamped patches do not rebuild every drag frame.
        if (Math.max(0, dr.x - m) >= r.x && Math.max(0, dr.y - m) >= r.y && Math.min(doc.width, dr.x + dr.w + m) <= r.x + r.w && Math.min(doc.height, dr.y + dr.h + m) <= r.y + r.h) return;
        const g = Math.max(Math.round(brushSize * 2), Math.round(Math.max(dr.w, dr.h) * 0.35));
        const refresh = () => { coarse = build(Math.min(r.x, dr.x - m - g, sx - initPad), Math.min(r.y, dr.y - m - g, sy - initPad), Math.max(r.x + r.w, dr.x + dr.w + m + g, sx + initPad), Math.max(r.y + r.h, dr.y + dr.h + m + g, sy + initPad), 80_000) ?? coarse; };
        if (canReadLive) refresh(); else withCleanComposite!(refresh);
      },
      needsRefine: (dr: StrokeDirtyRect) => Boolean(!coarse || dr.x < coarse.rect.x || dr.y < coarse.rect.y || dr.x + dr.w > coarse.rect.x + coarse.rect.w || dr.y + dr.h > coarse.rect.y + coarse.rect.h || (Math.max(coarse.rect.w / coarse.width, coarse.rect.h / coarse.height) > 1.25 && straddles(dr))),
      readRefine: (dr: StrokeDirtyRect) => {
        const pad = Math.round(brushSize) + 16;
        return readPatch(Math.min(dr.x - pad, sx - 8), Math.min(dr.y - pad, sy - 8), Math.max(dr.x + dr.w + pad, sx + 8), Math.max(dr.y + dr.h + pad, sy + 8), 1_048_576);
      },
      applyRefine: (rect: StrokeDirtyRect, width: number, height: number, alpha: Float32Array) => { full = { rect, width, height, alpha }; },
      refine: (dr: StrokeDirtyRect) => { const pad = Math.round(brushSize) + 16, next = build(Math.min(dr.x - pad, sx - 8), Math.min(dr.y - pad, sy - 8), Math.max(dr.x + dr.w + pad, sx + 8), Math.max(dr.y + dr.h + pad, sy + 8), 1_048_576); if (!next) return false; full = next; return true; },
      dispose: () => { coarse = null; full = null; },
    };
  }).filter((s): s is NonNullable<typeof s> => s !== null);
  if (!sessions.length) return null;
  const toDocRect = (r: StrokeDirtyRect | null): StrokeDirtyRect | null => {
    if (!r) return null;
    const xs = toDoc ? [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([cx, cy]) => (toDoc(cx!, cy!, pt), { x: pt.x, y: pt.y })) : [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }];
    const x0 = clamp(Math.floor(Math.min(...xs.map((p) => p.x))), 0, doc.width), y0 = clamp(Math.floor(Math.min(...xs.map((p) => p.y))), 0, doc.height);
    const x1 = clamp(Math.ceil(Math.max(...xs.map((p) => p.x))), x0, doc.width), y1 = clamp(Math.ceil(Math.max(...xs.map((p) => p.y))), y0, doc.height);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  return {
    alphaAt: (x, y) => { let dx = x, dy = y; if (toDoc) { toDoc(x + 0.5, y + 0.5, pt); dx = pt.x - 0.5; dy = pt.y - 0.5; } let best = 0; for (const s of sessions) { best = Math.max(best, s.alphaAt(dx, dy)); if (best >= 1) return 1; } return best; },
    ensureCovered: (rect) => { const dr = toDocRect(rect); if (dr) for (const s of sessions) s.ensure(dr); },
    needsFullSizeRefine: (rect) => { const dr = toDocRect(rect); return Boolean(dr && sessions.some((s) => s.needsRefine(dr))); },
    refineFullSize: (rect) => { const dr = toDocRect(rect); return Boolean(dr && sessions.reduce((c, s) => s.refine(dr) || c, false)); },
    refineFullSizeAsync: async (rect, computeMask, readClean, signal) => {
      const dr = toDocRect(rect);
      if (!dr || signal?.aborted) return false;
      const patches = readClean ? readClean(() => sessions.map((s) => s.readRefine(dr))) : sessions.map((s) => s.readRefine(dr));
      let updated = false;
      for (let i = 0; i < sessions.length; i += 1) {
        const patch = patches[i];
        if (!patch || signal?.aborted) continue;
        const alpha = await computeMask(patch.photo, patch.seed, patch.seedRadius, signal);
        if (!alpha || signal?.aborted) return false;
        sessions[i]!.applyRefine(patch.rect, patch.photo.width, patch.photo.height, alpha);
        updated = true;
      }
      return updated;
    },
    dispose: () => { for (const s of sessions) s.dispose(); },
  };
}
