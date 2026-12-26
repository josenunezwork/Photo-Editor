/**
 * Heals a set of cables and wires out of a photo through `healAlong` (`src/tools/paint/healAlong.ts`),
 * chunking long cables so 24-megapixel diagonal power lines stay within memory bounds,
 * skipping occluded gap intervals so chimneys, poles and branches are never damaged,
 * masking out sibling cables so parallel lines are never cloned into one another,
 * and snapshotting only touched 128x128 tiles for a single atomic Undo step without cloning the whole photo.
 */
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { evenPoints } from '@/lib/hand/snapPath';
import { healAlong } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import type { CableFind, CableImage, CablePoint } from './types';

export interface CableHealPatch {
  readonly rect: HealRect;
  /** 1 where a pixel was modified, 0 where it stays untouched (preserves 16-bit precision outside the line). */
  readonly mask: Uint8Array;
  /** Straight-alpha sRGB bytes of `rect` before healing, verified before uploading back to the layer. */
  readonly before: Uint8Array;
  /** Straight-alpha sRGB bytes of `rect` after healing. */
  readonly after: Uint8Array;
}

/** Max length per chunk passed to `healAlong`, keeping bounding boxes well under `healAlong`'s stroke cap even at 24 MP. */
const CHUNK_LEN = 650;
const CHUNK_OVERLAP = 28;
/** Patch tile size for changed pixels uploaded back to the layer. */
const PATCH_TILE = 128;
const FALLBACK_PIECE = 180;

/** Flat perpendicular cut plane at an occluder edge (`(tx, ty)` points INTO the excluded occluder). */
interface CutPlane {
  readonly x: number;
  readonly y: number;
  readonly tx: number;
  readonly ty: number;
}

interface CableChunk {
  readonly cableIndex: number;
  readonly points: readonly CablePoint[];
  readonly width: number;
  readonly startCut: CutPlane | null;
  readonly endCut: CutPlane | null;
}

function isPastCut(cut: CutPlane | null, x: number, y: number): boolean {
  if (!cut) return false;
  return (x - cut.x) * cut.tx + (y - cut.y) * cut.ty > 0;
}

function cutFromEnd(pts: readonly CablePoint[], atEnd: 0 | 1): CutPlane | null {
  if (pts.length < 2) return null;
  const span = Math.min(pts.length - 1, 4);
  if (atEnd === 0) {
    const a = pts[0]!, b = pts[span]!;
    const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    return { x: a.x, y: a.y, tx: (a.x - b.x) / len, ty: (a.y - b.y) / len };
  }
  const a = pts[pts.length - 1]!, b = pts[pts.length - 1 - span]!;
  const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  return { x: a.x, y: a.y, tx: (a.x - b.x) / len, ty: (a.y - b.y) / len };
}

/** Splits each cable around its occluded `gaps` first, then into compact overlapping chunks. */
function splitIntoChunks(cables: readonly CableFind[]): CableChunk[] {
  const chunks: CableChunk[] = [];
  for (let ci = 0; ci < cables.length; ci += 1) {
    const cable = cables[ci]!;
    if (cable.points.length < 2) continue;
    const dense = evenPoints(cable.points, 4, false);
    if (dense.length < 2) continue;

    const dists = new Float64Array(dense.length);
    for (let i = 1; i < dense.length; i += 1) {
      dists[i] = dists[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y);
    }
    const total = dists[dense.length - 1]!;
    if (!(total > 0)) continue;

    // Build visible spans between occluded gaps.
    const gaps = [...(cable.gaps ?? [])]
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0]);
    const spans: { from: number; to: number; cutStart: boolean; cutEnd: boolean }[] = [];
    let cursor = 0;
    let prevWasGap = false;
    for (const [g0, g1] of gaps) {
      const a = Math.max(cursor, Math.min(total, g0));
      const b = Math.max(a, Math.min(total, g1));
      if (a - cursor >= 6) spans.push({ from: cursor, to: a, cutStart: prevWasGap, cutEnd: true });
      cursor = Math.max(cursor, b);
      prevWasGap = true;
    }
    if (total - cursor >= 6) spans.push({ from: cursor, to: total, cutStart: prevWasGap, cutEnd: false });

    for (const span of spans) {
      const spanPts: CablePoint[] = [];
      const spanDists: number[] = [];
      for (let i = 0; i < dense.length; i += 1) {
        const d = dists[i]!;
        if (d >= span.from && d <= span.to) {
          spanPts.push(dense[i]!);
          spanDists.push(d - span.from);
        }
      }
      if (spanPts.length < 2) continue;
      const spanTotal = spanDists[spanDists.length - 1]!;
      const spanStartCut = span.cutStart ? cutFromEnd(spanPts, 0) : null;
      const spanEndCut = span.cutEnd ? cutFromEnd(spanPts, 1) : null;

      if (spanTotal <= CHUNK_LEN) {
        chunks.push({ cableIndex: ci, points: spanPts, width: cable.width, startCut: spanStartCut, endCut: spanEndCut });
        continue;
      }

      let startS = 0;
      while (startS < spanTotal) {
        const endS = Math.min(spanTotal, startS + CHUNK_LEN);
        const isFirst = startS === 0;
        const isLast = endS >= spanTotal;
        const fromS = Math.max(0, startS - (isFirst ? 0 : CHUNK_OVERLAP));
        const toS = Math.min(spanTotal, endS + (isLast ? 0 : CHUNK_OVERLAP));
        const part: CablePoint[] = [];
        for (let i = 0; i < spanPts.length; i += 1) {
          if (spanDists[i]! >= fromS && spanDists[i]! <= toS) part.push(spanPts[i]!);
        }
        if (part.length >= 2) {
          chunks.push({
            cableIndex: ci,
            points: part,
            width: cable.width,
            startCut: isFirst ? spanStartCut : null,
            endCut: isLast ? spanEndCut : null,
          });
        }
        if (isLast) break;
        startS = endS;
      }
    }
  }
  return chunks;
}

/** Rasterizes all visible cable chunks into a compact per-chunk exclusion grid so neither sibling cables nor unhealed chunks of the same cable are sampled as donors. */
function buildChunkIndexGrid(chunks: readonly CableChunk[], width: number, height: number): {
  readonly grid: Uint16Array;
  readonly scale: number;
  readonly gw: number;
  readonly gh: number;
} {
  const scale = Math.max(1, Math.ceil(Math.max(width, height) / 1500));
  const gw = Math.ceil(width / scale);
  const gh = Math.ceil(height / scale);
  const grid = new Uint16Array(gw * gh);

  for (let ci = 0; ci < chunks.length; ci += 1) {
    const chunk = chunks[ci]!;
    const tag = Math.min(65535, ci + 1);
    const rad = Math.max(1.5, (chunk.width * 0.65 + 3.5) / scale);
    const dense = evenPoints(chunk.points, Math.max(2, scale * 1.5), false);
    const rInt = Math.ceil(rad);
    const rSq = rad * rad;
    for (const p of dense) {
      const cx = p.x / scale, cy = p.y / scale;
      const x0 = Math.max(0, Math.floor(cx - rInt)), x1 = Math.min(gw - 1, Math.ceil(cx + rInt));
      const y0 = Math.max(0, Math.floor(cy - rInt)), y1 = Math.min(gh - 1, Math.ceil(cy + rInt));
      for (let y = y0; y <= y1; y += 1) {
        const row = y * gw;
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x += 1) {
          const dx = x + 0.5 - cx;
          if (dx * dx + dy * dy <= rSq) grid[row + x] = tag;
        }
      }
    }
  }
  return { grid, scale, gw, gh };
}

/** Reads a sub-rectangle out of the working RGBA buffer. */
function readRect(data: Uint8Array, width: number, height: number, rect: HealRect): { width: number; height: number; data: Uint8Array } | null {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > width || rect.y + rect.h > height || rect.w <= 0 || rect.h <= 0) return null;
  const out = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) {
    const start = ((rect.y + y) * width + rect.x) * 4;
    out.set(data.subarray(start, start + rect.w * 4), y * rect.w * 4);
  }
  return { width: rect.w, height: rect.h, data: out };
}

/** Lazily snapshots only the 128x128 tiles overlapping `rect` before mutating `work`, avoiding any full-photo backup clone. */
function snapshotTilesInRect(
  work: Uint8Array,
  width: number,
  height: number,
  rect: HealRect,
  tilesX: number,
  savedBefore: Map<number, { readonly rect: HealRect; readonly data: Uint8Array }>,
): void {
  const tx0 = Math.max(0, Math.floor(rect.x / PATCH_TILE));
  const ty0 = Math.max(0, Math.floor(rect.y / PATCH_TILE));
  const tx1 = Math.min(tilesX - 1, Math.floor((rect.x + rect.w - 1) / PATCH_TILE));
  const ty1 = Math.min(Math.ceil(height / PATCH_TILE) - 1, Math.floor((rect.y + rect.h - 1) / PATCH_TILE));
  for (let ty = ty0; ty <= ty1; ty += 1) {
    const py = ty * PATCH_TILE;
    const ph = Math.min(PATCH_TILE, height - py);
    for (let tx = tx0; tx <= tx1; tx += 1) {
      const key = ty * tilesX + tx;
      if (savedBefore.has(key)) continue;
      const px = tx * PATCH_TILE;
      const pw = Math.min(PATCH_TILE, width - px);
      const tileRect: HealRect = { x: px, y: py, w: pw, h: ph };
      const snap = readRect(work, width, height, tileRect);
      if (snap) savedBefore.set(key, { rect: tileRect, data: snap.data });
    }
  }
}

/**
 * Fallback tube fill when `healAlong` returns null (e.g. a very wide >14px cable or a faint manual stroke)
 * or leaves most of the centerline untouched. Reads directly from `work` + local `out` without cloning `work`,
 * and trims ends adjacent to occluded gaps with flat butt caps so occluders stay untouched.
 */
function fallbackHealChunk(
  work: Uint8Array,
  width: number,
  height: number,
  chunk: CableChunk,
  applyIgnore: (region: HealRect, state: Uint8Array) => void,
  native: TextureFillNative | null,
): { rect: HealRect; healed: Uint8Array } | null {
  const half = Math.max(2.5, chunk.width * 0.58 + 2.5);
  const soft = Math.min(2.5, Math.max(1.2, chunk.width * 0.18));
  const outer = half + soft;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of chunk.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const rx = Math.max(0, Math.floor(minX - outer - 2));
  const ry = Math.max(0, Math.floor(minY - outer - 2));
  const rx1 = Math.min(width, Math.ceil(maxX + outer + 2));
  const ry1 = Math.min(height, Math.ceil(maxY + outer + 2));
  const rw = rx1 - rx, rh = ry1 - ry;
  if (rw <= 0 || rh <= 0) return null;

  const lineRect: HealRect = { x: rx, y: ry, w: rw, h: rh };
  const cover = new Float32Array(rw * rh);
  const dense = evenPoints(chunk.points, 1.5, false);
  const rInt = Math.ceil(outer);
  for (const p of dense) {
    const cx = p.x - rx, cy = p.y - ry;
    const x0 = Math.max(0, Math.floor(cx - rInt)), x1 = Math.min(rw - 1, Math.ceil(cx + rInt));
    const y0 = Math.max(0, Math.floor(cy - rInt)), y1 = Math.min(rh - 1, Math.ceil(cy + rInt));
    for (let y = y0; y <= y1; y += 1) {
      const row = y * rw;
      const gy = ry + y + 0.5;
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x += 1) {
        const gx = rx + x + 0.5;
        if (isPastCut(chunk.startCut, gx, gy) || isPastCut(chunk.endCut, gx, gy)) continue;
        const d = Math.hypot(x + 0.5 - cx, dy);
        if (d < outer) {
          const val = d <= half ? 1 : Math.max(0, (outer - d) / soft);
          if (val > cover[row + x]!) cover[row + x] = val;
        }
      }
    }
  }

  // Split into ~180px sub-pieces along the chunk so texture fill stays fast and crisp.
  const margin = Math.max(28, Math.min(52, Math.ceil(chunk.width * 2.4)));
  const totalLen = dense.length * 1.5;
  const pieceCount = Math.max(1, Math.round(totalLen / FALLBACK_PIECE));
  const out = readRect(work, width, height, lineRect)!.data;

  for (let pi = 0; pi < pieceCount; pi += 1) {
    const i0 = Math.floor((pi / pieceCount) * dense.length);
    const i1 = Math.min(dense.length - 1, Math.ceil(((pi + 1) / pieceCount) * dense.length));
    let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
    for (let i = i0; i <= i1; i += 1) {
      const p = dense[i]!;
      if (p.x < px0) px0 = p.x;
      if (p.y < py0) py0 = p.y;
      if (p.x > px1) px1 = p.x;
      if (p.y > py1) py1 = p.y;
    }
    const bx = Math.max(0, Math.floor(px0 - outer - margin));
    const by = Math.max(0, Math.floor(py0 - outer - margin));
    const bx1 = Math.min(width, Math.ceil(px1 + outer + margin));
    const by1 = Math.min(height, Math.ceil(py1 + outer + margin));
    const bw = bx1 - bx, bh = by1 - by;
    if (bw <= 0 || bh <= 0) continue;

    const region: HealRect = { x: bx, y: by, w: bw, h: bh };
    const sub = readRect(work, width, height, region);
    if (!sub) continue;

    // Overlay any already-healed sub-pieces from `out` into `sub` without ever cloning the full image.
    const ox0 = Math.max(bx, rx), oy0 = Math.max(by, ry);
    const ox1 = Math.min(bx + bw, rx + rw), oy1 = Math.min(by + bh, ry + rh);
    if (ox1 > ox0 && oy1 > oy0) {
      const rowBytes = (ox1 - ox0) * 4;
      for (let y = oy0; y < oy1; y += 1) {
        const srcOff = ((y - ry) * rw + (ox0 - rx)) * 4;
        const dstOff = ((y - by) * bw + (ox0 - bx)) * 4;
        sub.data.set(out.subarray(srcOff, srcOff + rowBytes), dstOff);
      }
    }

    const pixels = new Uint8ClampedArray(sub.data.buffer);
    const state = new Uint8Array(bw * bh);
    let holeCount = 0;

    for (let y = 0; y < bh; y += 1) {
      const ly = by + y - ry;
      for (let x = 0; x < bw; x += 1) {
        const idx = y * bw + x;
        if (pixels[idx * 4 + 3]! < 255) {
          state[idx] = FILL_IGNORED;
          continue;
        }
        const lx = bx + x - rx;
        if (lx >= 0 && ly >= 0 && lx < rw && ly < rh && cover[ly * rw + lx]! > 0) {
          const gx = bx + x, gy = by + y;
          const inPiece = gx >= px0 - outer - 2 && gx <= px1 + outer + 2 && gy >= py0 - outer - 2 && gy <= py1 + outer + 2;
          if (inPiece) {
            state[idx] = FILL_HOLE;
            holeCount += 1;
          } else {
            state[idx] = FILL_IGNORED;
          }
        }
      }
    }
    if (holeCount === 0) continue;
    applyIgnore(region, state);

    const img = { width: bw, height: bh, data: pixels };
    const filled = fillTexture(img, state, { seed: 1, native }) ?? fillSmooth(img, state, { seed: 1, native });
    if (!filled) continue;

    for (let y = 0; y < bh; y += 1) {
      const ly = by + y - ry;
      if (ly < 0 || ly >= rh) continue;
      for (let x = 0; x < bw; x += 1) {
        const lx = bx + x - rx;
        if (lx < 0 || lx >= rw) continue;
        const idx = y * bw + x;
        if (state[idx] !== FILL_HOLE) continue;
        const alpha = cover[ly * rw + lx]!;
        if (!(alpha > 0)) continue;
        const dst = (ly * rw + lx) * 4;
        const src = idx * 4;
        for (let c = 0; c < 3; c += 1) {
          out[dst + c] = Math.round(out[dst + c]! + (filled[src + c]! - out[dst + c]!) * alpha);
        }
      }
    }
  }

  return { rect: lineRect, healed: out };
}

/**
 * Heals all `cables` out of `image` through `healAlong` (with automatic fallback for extra-wide or faint
 * strokes where `healAlong`'s ridge finder declines), returning compact changed tile patches with their
 * exact pre-heal bytes for atomic 1-Undo commit.
 */
export async function removeCables(
  image: CableImage,
  cables: readonly CableFind[],
  options: {
    readonly signal: AbortSignal;
    readonly native?: TextureFillNative | null;
    readonly onProgress?: (fraction: number) => void;
    /** Optional per-pixel strength [0..1] (e.g. active selection mask). Defaults to 1 everywhere. */
    readonly strengthAt?: (x: number, y: number) => number;
    /** When true, mutates `image.data` directly (zero full-photo copy; safe inside a worker owning the transferred buffer). */
    readonly inPlace?: boolean;
  },
): Promise<readonly CableHealPatch[] | null> {
  const { width, height } = image;
  const { signal, native = null, onProgress, strengthAt = () => 1, inPlace = false } = options;
  if (cables.length === 0) return [];
  if (signal.aborted) return null;

  const work = inPlace && image.data instanceof Uint8Array
    ? image.data
    : new Uint8Array(image.data);
  const chunks = splitIntoChunks(cables);
  if (chunks.length === 0) return [];

  const exclusion = buildChunkIndexGrid(chunks, width, height);
  const healedChunks = new Set<number>();
  const tilesX = Math.ceil(width / PATCH_TILE);
  const savedBefore = new Map<number, { readonly rect: HealRect; readonly data: Uint8Array }>();

  /** Marks pixels of every not-yet-healed chunk (sibling cables, future chunks of the same cable, and unmasked rims) as FILL_IGNORED. */
  const applyIgnore = (region: HealRect, state: Uint8Array) => {
    const { grid, scale, gw, gh } = exclusion;
    for (let y = 0; y < region.h; y += 1) {
      const gy = Math.min(gh - 1, Math.floor((region.y + y) / scale));
      const gRow = gy * gw;
      const sRow = y * region.w;
      for (let x = 0; x < region.w; x += 1) {
        const p = sRow + x;
        if (state[p] !== 0) continue;
        const gx = Math.min(gw - 1, Math.floor((region.x + x) / scale));
        const tag = grid[gRow + gx]!;
        if (tag !== 0 && !healedChunks.has(tag - 1)) {
          state[p] = FILL_IGNORED;
        }
      }
    }
  };

  for (let idx = 0; idx < chunks.length; idx += 1) {
    if (signal.aborted) return null;
    const chunk = chunks[idx]!;
    const radius = Math.max(12, Math.min(54, Math.ceil(chunk.width * 2.25 + 4)));
    const chunkStrength = (x: number, y: number) => {
      if (isPastCut(chunk.startCut, x + 0.5, y + 0.5) || isPastCut(chunk.endCut, x + 0.5, y + 0.5)) return 0;
      return strengthAt(x, y);
    };
    let readOriginX = 0;
    let readOriginY = 0;
    let fillCalled = false;

    const healed = await healAlong(
      { way: [...chunk.points], kept: [], start: null, radius, clicked: false },
      {
        rest: [],
        size: { width, height },
        read: (rect) => {
          readOriginX = rect.x;
          readOriginY = rect.y;
          return readRect(work, width, height, rect);
        },
        strengthAt: chunkStrength,
        signal,
        fill: async (region, pixels, state) => {
          fillCalled = true;
          if (signal.aborted) return null;
          // `healAlong` passes `region` relative to the `rect` it requested in `read(rect)`.
          applyIgnore({ x: readOriginX + region.x, y: readOriginY + region.y, w: region.w, h: region.h }, state);
          const fillImg = { width: region.w, height: region.h, data: pixels };
          return fillTexture(fillImg, state, { seed: 1, native }) ?? fillSmooth(fillImg, state, { seed: 1, native });
        },
      },
    );
    if (signal.aborted) return null;

    // Accept `healAlong` only when it ran texture fill (not its stain-color-wash path) and covered the centerline.
    let covered = false;
    if (healed && fillCalled) {
      const { rect, now, healed: after } = healed;
      let hit = 0;
      const stride = Math.max(1, Math.floor(chunk.points.length / 24));
      let checked = 0;
      for (let k = 0; k < chunk.points.length; k += stride) {
        const pt = chunk.points[k]!;
        const lx = Math.round(pt.x) - rect.x, ly = Math.round(pt.y) - rect.y;
        if (lx < 0 || ly < 0 || lx >= rect.w || ly >= rect.h) continue;
        checked += 1;
        let diff = false;
        for (let dy = -1; dy <= 1 && !diff; dy += 1) for (let dx = -1; dx <= 1 && !diff; dx += 1) {
          const xx = lx + dx, yy = ly + dy;
          if (xx < 0 || yy < 0 || xx >= rect.w || yy >= rect.h) continue;
          const q = (yy * rect.w + xx) * 4;
          if (after[q] !== now[q] || after[q + 1] !== now[q + 1] || after[q + 2] !== now[q + 2]) diff = true;
        }
        if (diff) hit += 1;
      }
      if (checked > 0 && hit / checked >= 0.78) {
        covered = true;
        snapshotTilesInRect(work, width, height, rect, tilesX, savedBefore);
        for (let y = 0; y < rect.h; y += 1) {
          const dstStart = ((rect.y + y) * width + rect.x) * 4;
          const srcStart = y * rect.w * 4;
          for (let x = 0; x < rect.w; x += 1) {
            const q = srcStart + x * 4;
            if (after[q] === now[q] && after[q + 1] === now[q + 1] && after[q + 2] === now[q + 2]) continue;
            const d = dstStart + x * 4;
            work[d] = after[q]!;
            work[d + 1] = after[q + 1]!;
            work[d + 2] = after[q + 2]!;
          }
        }
      }
    }

    if (!covered) {
      const fb = fallbackHealChunk(work, width, height, chunk, applyIgnore, native);
      if (fb) {
        const { rect, healed: after } = fb;
        snapshotTilesInRect(work, width, height, rect, tilesX, savedBefore);
        for (let y = 0; y < rect.h; y += 1) {
          const dstStart = ((rect.y + y) * width + rect.x) * 4;
          const srcStart = y * rect.w * 4;
          for (let x = 0; x < rect.w; x += 1) {
            const s = chunkStrength(rect.x + x, rect.y + y);
            if (!(s > 0)) continue;
            const q = srcStart + x * 4;
            const d = dstStart + x * 4;
            for (let c = 0; c < 3; c += 1) {
              work[d + c] = Math.round(work[d + c]! + (after[q + c]! - work[d + c]!) * s);
            }
          }
        }
      }
    }

    healedChunks.add(idx);
    onProgress?.((idx + 1) / chunks.length);
  }

  // Diff ONLY the touched 128x128 tiles instead of scanning the entire 24 MP frame.
  const patches: CableHealPatch[] = [];
  for (const { rect, data: before } of savedBefore.values()) {
    const { x: tx, y: ty, w: tw, h: th } = rect;
    let any = false;
    for (let y = 0; y < th && !any; y += 1) {
      let wq = ((ty + y) * width + tx) * 4;
      let bq = y * tw * 4;
      for (let x = 0; x < tw; x += 1, wq += 4, bq += 4) {
        if (work[wq] !== before[bq] || work[wq + 1] !== before[bq + 1] || work[wq + 2] !== before[bq + 2]) {
          any = true;
          break;
        }
      }
    }
    if (!any) continue;
    const mask = new Uint8Array(tw * th);
    const after = new Uint8Array(tw * th * 4);
    for (let y = 0; y < th; y += 1) {
      const srcRow = ((ty + y) * width + tx) * 4;
      const dstRow = y * tw * 4;
      after.set(work.subarray(srcRow, srcRow + tw * 4), dstRow);
      for (let x = 0; x < tw; x += 1) {
        const wq = srcRow + x * 4;
        const bq = dstRow + x * 4;
        if (work[wq] !== before[bq] || work[wq + 1] !== before[bq + 1] || work[wq + 2] !== before[bq + 2]) {
          mask[y * tw + x] = 1;
        }
      }
    }
    patches.push({ rect, mask, before, after });
  }

  return patches;
}
