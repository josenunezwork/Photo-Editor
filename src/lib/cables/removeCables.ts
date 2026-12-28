/**
 * Heals cables through `healLineAlong` and `coverOfCable`, reusing `cutOut` and `evenPoints`.
 * Skips occluded gaps, excludes sibling/unhealed chunks from donors, and snapshots only touched 128px tiles.
 */
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { coversOfCable } from '@/lib/hand/cableCover';
import { cutOut } from '@/lib/hand/patch';
import { evenPoints } from '@/lib/hand/snapPath';
import { healSoftRest } from '@/lib/hand/softRestHeal';
import { healLineAlong } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import type { CableFind, CableImage, CablePoint } from './findCables';

export interface CableHealPatch { readonly rect: HealRect; readonly mask: Uint8Array; readonly before: Uint8Array; readonly after: Uint8Array }

const MAX_CHUNK_BBOX_PX = 2_500_000, CHUNK_PAD = 260, CHUNK_OVERLAP = 48, PATCH_TILE = 128;
interface CutPlane { readonly x: number; readonly y: number; readonly tx: number; readonly ty: number }
interface CableChunk { readonly points: readonly CablePoint[]; readonly width: number; readonly startCut: CutPlane | null; readonly endCut: CutPlane | null; readonly isInteriorStart: boolean; readonly isInteriorEnd: boolean }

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
      let s = 0;
      while (s < sTot) {
        let end = s, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < sPts.length; i += 1) {
          if (sD[i]! < s) continue;
          const p = sPts[i]!;
          const nx0 = Math.min(minX, p.x), nx1 = Math.max(maxX, p.x), ny0 = Math.min(minY, p.y), ny1 = Math.max(maxY, p.y);
          if (end > s && (nx1 - nx0 + CHUNK_PAD) * (ny1 - ny0 + CHUNK_PAD) > MAX_CHUNK_BBOX_PX) break;
          minX = nx0; maxX = nx1; minY = ny0; maxY = ny1; end = sD[i]!;
        }
        if (end <= s) end = sTot;
        const fS = Math.max(0, s - (s ? CHUNK_OVERLAP : 0)), tS = Math.min(sTot, end + (end < sTot ? CHUNK_OVERLAP : 0));
        const part = sPts.filter((_, i) => sD[i]! >= fS && sD[i]! <= tS);
        if (part.length >= 2) chunks.push({ points: part, width: cable.width, startCut: s === 0 ? sCut : null, endCut: end >= sTot ? eCut : null, isInteriorStart: s > 0, isInteriorEnd: end < sTot });
        if (end >= sTot) break;
        s = end;
      }
    }
  }
  return chunks;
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
  const coverScale = Math.max(1, Math.min(3, Math.max(width, height) / 1024));
  for (let idx = 0; idx < chunks.length; idx += 1) {
    if (signal.aborted) return null;
    const chunk = chunks[idx]!, wide = chunk.width * 1.18 + 2.5, coverWide = Math.min(wide, chunk.width + 3.5);
    const chunkStrength = (x: number, y: number) => (pastCut(chunk.startCut, x + 0.5, y + 0.5) || pastCut(chunk.endCut, x + 0.5, y + 0.5) ? 0 : strengthAt(x, y));
    let ox = 0, oy = 0;
    const covers = coversOfCable(photo, chunk.points, coverWide, coverScale, { isInteriorStart: chunk.isInteriorStart, isInteriorEnd: chunk.isInteriorEnd }), found = covers?.();
    const radius = Math.max(14, Math.min(60, Math.ceil(wide * 1.5 + 10)));
    if (found && (chunk.startCut || chunk.endCut)) {
      const { rect: cr, data: cd } = found;
      for (let y = 0; y < cr.h; y += 1) for (let x = 0; x < cr.w; x += 1) {
        if (pastCut(chunk.startCut, cr.x + x + 0.5, cr.y + y + 0.5) || pastCut(chunk.endCut, cr.x + x + 0.5, cr.y + y + 0.5)) cd[y * cr.w + x] = 0;
      }
    }
    const healed = found ? await healLineAlong({ radius, kept: [], start: null }, chunk.points, {
      size: photo, strengthAt: chunkStrength, signal, solid: true, reach: covers?.reach ? Math.max(0, Math.ceil(covers.reach) - radius) : 0,
      read: (r) => { ox = r.x; oy = r.y; return { width: r.w, height: r.h, data: new Uint8Array(cutOut(photo, r).buffer) }; },
      cover: () => ({ rect: { ...found.rect, x: found.rect.x - ox, y: found.rect.y - oy }, cover: found.data }),
      fill: async (r, pixels, state) => {
        if (signal.aborted) return null;
        applyIgnore({ x: ox + r.x, y: oy + r.y, w: r.w, h: r.h }, state);
        const img = { width: r.w, height: r.h, data: pixels };
        return fillTexture(img, state, { seed: 1, native }) ?? fillSmooth(img, state, { seed: 1, native });
      },
    }) : null;
    if (signal.aborted) return null;
    if (healed) {
      const { rect, now, healed: after } = healed;
      const firstData = new Uint8ClampedArray(after.length);
      for (let i = 0; i < after.length; i += 4) {
        if (after[i] !== now[i] || after[i + 1] !== now[i + 1] || after[i + 2] !== now[i + 2]) {
          firstData[i] = after[i]!; firstData[i + 1] = after[i + 1]!; firstData[i + 2] = after[i + 2]!; firstData[i + 3] = now[i + 3]!;
        }
      }
      const best = await healSoftRest(
        photo,
        { rect, data: firstData },
        chunk.points,
        Math.max(4, chunk.width),
        coverScale,
        async (pixels, state, w, h, fillRect) => {
          if (signal.aborted) return null;
          applyIgnore(fillRect, state);
          const img = { width: w, height: h, data: pixels };
          return fillTexture(img, state, { seed: 1, native }) ?? fillSmooth(img, state, { seed: 1, native });
        },
        { signal, strengthAt: chunkStrength, isInteriorStart: chunk.isInteriorStart, isInteriorEnd: chunk.isInteriorEnd },
      );
      if (!best || signal.aborted) return null;
      snapshotTiles(best.rect);
      for (let y = 0; y < best.rect.h; y += 1) for (let x = 0; x < best.rect.w; x += 1) {
        const q = (y * best.rect.w + x) * 4, d = ((best.rect.y + y) * width + best.rect.x + x) * 4;
        if (best.data[q + 3]! > 0) { work[d] = best.data[q]!; work[d + 1] = best.data[q + 1]!; work[d + 2] = best.data[q + 2]!; }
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
