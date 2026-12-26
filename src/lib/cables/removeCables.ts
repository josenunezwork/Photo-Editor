/**
 * Heals cables through `healAlong`, reusing `cutOut`, `coverAlong`, `rectAround` and `evenPoints`.
 * Skips occluded gaps, excludes sibling/unhealed chunks from donors, and snapshots only touched 128px tiles.
 */
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { cutOut } from '@/lib/hand/patch';
import { coverAlong, rectAround } from '@/lib/hand/shape';
import { evenPoints } from '@/lib/hand/snapPath';
import { healAlong } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import type { CableFind, CableImage, CablePoint } from './findCables';

export interface CableHealPatch { readonly rect: HealRect; readonly mask: Uint8Array; readonly before: Uint8Array; readonly after: Uint8Array }

const CHUNK_LEN = 320, CHUNK_OVERLAP = 28, PATCH_TILE = 128;
interface CutPlane { readonly x: number; readonly y: number; readonly tx: number; readonly ty: number }
interface CableChunk { readonly points: readonly CablePoint[]; readonly width: number; readonly startCut: CutPlane | null; readonly endCut: CutPlane | null }

const pastCut = (cut: CutPlane | null, x: number, y: number) => cut !== null && (x - cut.x) * cut.tx + (y - cut.y) * cut.ty > 0;
function cutFromEnd(pts: readonly CablePoint[], atEnd: 0 | 1): CutPlane | null {
  if (pts.length < 2) return null;
  const span = Math.min(pts.length - 1, 4), a = atEnd === 0 ? pts[0]! : pts.at(-1)!, b = atEnd === 0 ? pts[span]! : pts[pts.length - 1 - span]!, l = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  return { x: a.x, y: a.y, tx: (a.x - b.x) / l, ty: (a.y - b.y) / l };
}

function splitIntoChunks(cables: readonly CableFind[]): CableChunk[] {
  const chunks: CableChunk[] = [];
  for (const cable of cables) {
    const dense = cable.points.length >= 2 ? evenPoints(cable.points, 4, false) : [];
    if (dense.length < 2) continue;
    const dists = new Float64Array(dense.length);
    for (let i = 1; i < dense.length; i += 1) dists[i] = dists[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y);
    const total = dists[dense.length - 1]!; if (!(total > 0)) continue;
    const spans: { from: number; to: number; cs: boolean; ce: boolean }[] = [];
    let cursor = 0, prevGap = false;
    for (const [g0, g1] of [...(cable.gaps ?? [])].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
      const a = Math.max(cursor, Math.min(total, g0)), b = Math.max(a, Math.min(total, g1));
      if (a - cursor >= 6) spans.push({ from: cursor, to: a, cs: prevGap, ce: true });
      cursor = Math.max(cursor, b); prevGap = true;
    }
    if (total - cursor >= 6) spans.push({ from: cursor, to: total, cs: prevGap, ce: false });
    for (const { from, to, cs, ce } of spans) {
      const sPts = dense.filter((_, i) => dists[i]! >= from && dists[i]! <= to), sD = dists.filter((d) => d >= from && d <= to).map((d) => d - from);
      if (sPts.length < 2) continue;
      const sTot = sD[sD.length - 1]!, sCut = cs ? cutFromEnd(sPts, 0) : null, eCut = ce ? cutFromEnd(sPts, 1) : null;
      for (let s = 0; s < sTot; s += CHUNK_LEN) {
        const end = Math.min(sTot, s + CHUNK_LEN), fS = Math.max(0, s - (s ? CHUNK_OVERLAP : 0)), tS = Math.min(sTot, end + (end < sTot ? CHUNK_OVERLAP : 0));
        const part = sPts.filter((_, i) => sD[i]! >= fS && sD[i]! <= tS);
        if (part.length >= 2) chunks.push({ points: part, width: cable.width, startCut: s === 0 ? sCut : null, endCut: end >= sTot ? eCut : null });
        if (end >= sTot) break;
      }
    }
  }
  return chunks;
}

function fallbackHealChunk(photo: CableImage, chunk: CableChunk, applyIgnore: (r: HealRect, s: Uint8Array) => void, native: TextureFillNative | null) {
  const soft = Math.min(2.5, Math.max(1.2, chunk.width * 0.18)), cover = coverAlong(chunk.points, chunk.width * 1.16 + 5, soft, photo);
  const region = cover && rectAround(chunk.points, chunk.width * 0.58 + 2.5 + soft + Math.max(28, Math.min(52, Math.ceil(chunk.width * 2.4))), photo);
  if (!cover || !region) return null;
  const { rect, data: mask } = cover, pixels = cutOut(photo, region), state = new Uint8Array(region.w * region.h);
  let holes = 0;
  for (let y = 0; y < region.h; y += 1) for (let x = 0; x < region.w; x += 1) {
    const idx = y * region.w + x, lx = region.x + x - rect.x, ly = region.y + y - rect.y;
    if (pixels[idx * 4 + 3]! < 255) state[idx] = FILL_IGNORED;
    else if (lx >= 0 && ly >= 0 && lx < rect.w && ly < rect.h && mask[ly * rect.w + lx]! > 0 && !pastCut(chunk.startCut, region.x + x + 0.5, region.y + y + 0.5) && !pastCut(chunk.endCut, region.x + x + 0.5, region.y + y + 0.5)) { state[idx] = FILL_HOLE; holes += 1; }
  }
  if (!holes) return null;
  applyIgnore(region, state);
  const img = { width: region.w, height: region.h, data: pixels }, filled = fillTexture(img, state, { seed: 1, native }) ?? fillSmooth(img, state, { seed: 1, native });
  if (!filled) return null;
  const out = new Uint8Array(cutOut(photo, rect).buffer);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const rx = rect.x + x - region.x, ry = rect.y + y - region.y;
    if (rx < 0 || ry < 0 || rx >= region.w || ry >= region.h || state[ry * region.w + rx] !== FILL_HOLE) continue;
    const a = mask[y * rect.w + x]!, dst = (y * rect.w + x) * 4, src = (ry * region.w + rx) * 4;
    for (let c = 0; c < 3; c += 1) out[dst + c] = Math.round(out[dst + c]! + (filled[src + c]! - out[dst + c]!) * a);
  }
  return { rect, healed: out };
}

export async function removeCables(
  image: CableImage, cables: readonly CableFind[],
  { signal, native = null, onProgress, strengthAt = () => 1, inPlace = false }: { readonly signal: AbortSignal; readonly native?: TextureFillNative | null; readonly onProgress?: (f: number) => void; readonly strengthAt?: (x: number, y: number) => number; readonly inPlace?: boolean },
): Promise<readonly CableHealPatch[] | null> {
  if (cables.length === 0) return [];
  if (signal.aborted) return null;
  const { width, height } = image, work = inPlace && image.data instanceof Uint8Array ? image.data : new Uint8Array(image.data), photo: CableImage = { width, height, data: work };
  const chunks = splitIntoChunks(cables); if (chunks.length === 0) return [];
  const scale = Math.max(1, Math.ceil(Math.max(width, height) / 1500)), gw = Math.ceil(width / scale), gh = Math.ceil(height / scale), grid = new Uint16Array(gw * gh);
  chunks.forEach((chunk, ci) => {
    const tag = Math.min(65535, ci + 1), rad = Math.max(1.5, (chunk.width * 0.65 + 3.5) / scale), rI = Math.ceil(rad);
    for (const p of evenPoints(chunk.points, Math.max(2, scale * 1.5), false)) {
      const cx = p.x / scale, cy = p.y / scale;
      for (let y = Math.max(0, Math.floor(cy - rI)); y <= Math.min(gh - 1, Math.ceil(cy + rI)); y += 1)
        for (let x = Math.max(0, Math.floor(cx - rI)); x <= Math.min(gw - 1, Math.ceil(cx + rI)); x += 1) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= rad * rad) grid[y * gw + x] = tag;
    }
  });
  const healedChunks = new Set<number>(), tilesX = Math.ceil(width / PATCH_TILE), savedBefore = new Map<number, { readonly rect: HealRect; readonly data: Uint8Array }>();
  const snapshotTiles = (rect: HealRect) => {
    for (let ty = Math.max(0, Math.floor(rect.y / PATCH_TILE)); ty <= Math.min(Math.ceil(height / PATCH_TILE) - 1, Math.floor((rect.y + rect.h - 1) / PATCH_TILE)); ty += 1)
      for (let tx = Math.max(0, Math.floor(rect.x / PATCH_TILE)); tx <= Math.min(tilesX - 1, Math.floor((rect.x + rect.w - 1) / PATCH_TILE)); tx += 1) {
        const key = ty * tilesX + tx; if (savedBefore.has(key)) continue;
        const r: HealRect = { x: tx * PATCH_TILE, y: ty * PATCH_TILE, w: Math.min(PATCH_TILE, width - tx * PATCH_TILE), h: Math.min(PATCH_TILE, height - ty * PATCH_TILE) };
        savedBefore.set(key, { rect: r, data: new Uint8Array(cutOut(photo, r).buffer) });
      }
  };
  const applyIgnore = (r: HealRect, s: Uint8Array) => {
    for (let y = 0; y < r.h; y += 1) for (let x = 0, gRow = Math.min(gh - 1, Math.floor((r.y + y) / scale)) * gw; x < r.w; x += 1) {
      if (s[y * r.w + x] !== 0) continue;
      const tag = grid[gRow + Math.min(gw - 1, Math.floor((r.x + x) / scale))]!;
      if (tag && !healedChunks.has(tag - 1)) s[y * r.w + x] = FILL_IGNORED;
    }
  };
  for (let idx = 0; idx < chunks.length; idx += 1) {
    if (signal.aborted) return null;
    const chunk = chunks[idx]!, chunkStrength = (x: number, y: number) => (pastCut(chunk.startCut, x + 0.5, y + 0.5) || pastCut(chunk.endCut, x + 0.5, y + 0.5) ? 0 : strengthAt(x, y));
    let ox = 0, oy = 0, fillCalled = false;
    const healed = await healAlong({ way: [...chunk.points], kept: [], start: null, radius: Math.max(12, Math.min(54, Math.ceil(chunk.width * 2.25 + 4))), clicked: false }, {
      rest: [], size: photo, strengthAt: chunkStrength, signal,
      read: (r) => { ox = r.x; oy = r.y; return { width: r.w, height: r.h, data: new Uint8Array(cutOut(photo, r).buffer) }; },
      fill: async (r, pixels, state) => {
        fillCalled = true; if (signal.aborted) return null;
        applyIgnore({ x: ox + r.x, y: oy + r.y, w: r.w, h: r.h }, state);
        const img = { width: r.w, height: r.h, data: pixels };
        return fillTexture(img, state, { seed: 1, native }) ?? fillSmooth(img, state, { seed: 1, native });
      },
    });
    if (signal.aborted) return null;
    let covered = false;
    if (healed && fillCalled) {
      const { rect, now, healed: after } = healed, stride = Math.max(1, Math.floor(chunk.points.length / 24));
      let hit = 0, checked = 0;
      for (let k = 0; k < chunk.points.length; k += stride) {
        const lx = Math.round(chunk.points[k]!.x) - rect.x, ly = Math.round(chunk.points[k]!.y) - rect.y;
        if (lx < 0 || ly < 0 || lx >= rect.w || ly >= rect.h) continue;
        checked += 1;
        let diff = false;
        for (let dy = -1; dy <= 1 && !diff; dy += 1) for (let dx = -1; dx <= 1 && !diff; dx += 1) {
          const xx = lx + dx, yy = ly + dy, q = (yy * rect.w + xx) * 4;
          if (xx >= 0 && yy >= 0 && xx < rect.w && yy < rect.h && (after[q] !== now[q] || after[q + 1] !== now[q + 1] || after[q + 2] !== now[q + 2])) diff = true;
        }
        if (diff) hit += 1;
      }
      if (checked > 0 && hit / checked >= 0.78) {
        covered = true; snapshotTiles(rect);
        for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
          const q = (y * rect.w + x) * 4, d = ((rect.y + y) * width + rect.x + x) * 4;
          if (after[q] !== now[q] || after[q + 1] !== now[q + 1] || after[q + 2] !== now[q + 2]) { work[d] = after[q]!; work[d + 1] = after[q + 1]!; work[d + 2] = after[q + 2]!; }
        }
      }
    }
    if (!covered) {
      const fb = fallbackHealChunk(photo, chunk, applyIgnore, native);
      if (fb) {
        snapshotTiles(fb.rect);
        for (let y = 0; y < fb.rect.h; y += 1) for (let x = 0; x < fb.rect.w; x += 1) {
          const s = chunkStrength(fb.rect.x + x, fb.rect.y + y); if (!(s > 0)) continue;
          const q = (y * fb.rect.w + x) * 4, d = ((fb.rect.y + y) * width + fb.rect.x + x) * 4;
          for (let c = 0; c < 3; c += 1) work[d + c] = Math.round(work[d + c]! + (fb.healed[q + c]! - work[d + c]!) * s);
        }
      }
    }
    healedChunks.add(idx); onProgress?.((idx + 1) / chunks.length);
  }
  const patches: CableHealPatch[] = [];
  for (const { rect, data: before } of savedBefore.values()) {
    const after = new Uint8Array(cutOut(photo, rect).buffer), mask = new Uint8Array(rect.w * rect.h);
    let any = false;
    for (let i = 0; i < mask.length; i += 1) if (after[i * 4] !== before[i * 4] || after[i * 4 + 1] !== before[i * 4 + 1] || after[i * 4 + 2] !== before[i * 4 + 2]) { mask[i] = 1; any = true; }
    if (any) patches.push({ rect, mask, before, after });
  }
  return patches;
}
