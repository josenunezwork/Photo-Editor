/**
 * Multi-scale overlapping-tile face detection over the bundled `selfie_multiclass_256x256.tflite` logits.
 *
 * Pure worker-safe module (no DOM, no React) so `subjectCutout.worker.ts` can load it dynamically on demand
 * without pulling page chunks into the worker. Locates where faces are, never whose.
 */

import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { HidePrivateMask, HidePrivateRect } from './hidePrivateTypes';

export interface LocalPreprocessBox {
  readonly padLeft: number;
  readonly padTop: number;
  readonly resizedWidth: number;
  readonly resizedHeight: number;
}

export interface FaceTileSpec {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Larger scale = finer crop (preferred when resolving individual heads in a group). */
  readonly fineness: number;
}

export interface DetectedFaceCandidate {
  readonly rect: HidePrivateRect;
  readonly mask: HidePrivateMask;
  readonly score: number;
  readonly fineness: number;
  /** True when the detection touched an interior sub-tile seam and may be only part of a face. */
  readonly clippedEdge?: boolean;
}

export interface FaceModelFrame {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

const MODEL_EDGE = 256;
const MODEL_CELLS = MODEL_EDGE * MODEL_EDGE;

function softmaxClassProb(logits: ArrayLike<number>, offset: number, classMask: number): number {
  let maxLogit = -Infinity;
  for (let c = 0; c < 6; c += 1) {
    const v = logits[offset + c]!;
    if (v > maxLogit) maxLogit = v;
  }
  if (!Number.isFinite(maxLogit)) return 0;
  let sum = 0;
  let selected = 0;
  for (let c = 0; c < 6; c += 1) {
    const w = Math.exp(logits[offset + c]! - maxLogit);
    sum += w;
    if ((classMask & (1 << c)) !== 0) selected += w;
  }
  return sum > 0 ? selected / sum : 0;
}

/**
 * Generates multi-scale overlapping tiles so `selfie_multiclass_256x256.tflite` finds both close portraits and
 * small heads in groups or street scenes without slicing a face at a tile seam.
 */
export function buildOverlappingFaceTiles(width: number, height: number): readonly FaceTileSpec[] {
  const tiles: FaceTileSpec[] = [{ x: 0, y: 0, w: width, h: height, fineness: 1 }];
  if (width < 280 && height < 280) return tiles;

  // 2×2 overlapping tiles (60% width/height -> 20% overlap across center).
  const w2 = Math.max(128, Math.ceil(width * 0.6));
  const h2 = Math.max(128, Math.ceil(height * 0.6));
  const xs2 = [0, Math.max(0, width - w2)];
  const ys2 = [0, Math.max(0, height - h2)];
  for (const y of ys2) {
    for (const x of xs2) {
      tiles.push({ x, y, w: Math.min(w2, width - x), h: Math.min(h2, height - y), fineness: 2 });
    }
  }

  // 3×3 (or 4×3 for wide photos) overlapping tiles (~42% size -> ~25% overlap) for small heads.
  if (Math.max(width, height) >= 480) {
    const cols = width / Math.max(1, height) >= 1.45 ? 4 : 3;
    const rows = height / Math.max(1, width) >= 1.45 ? 4 : 3;
    const tw = Math.max(160, Math.ceil((width * 1.32) / cols));
    const th = Math.max(160, Math.ceil((height * 1.32) / rows));
    for (let r = 0; r < rows; r += 1) {
      const y = Math.round((r * (height - th)) / (rows - 1));
      const cy = Math.max(0, Math.min(height - 1, y));
      const ch = Math.min(th, height - cy);
      for (let c = 0; c < cols; c += 1) {
        const x = Math.round((c * (width - tw)) / (cols - 1));
        const cx = Math.max(0, Math.min(width - 1, x));
        const cw = Math.min(tw, width - cx);
        tiles.push({ x: cx, y: cy, w: cw, h: ch, fineness: 3 });
      }
    }
  }
  return tiles;
}

/**
 * Area-averages a tile crop into a letterboxed 256×256 RGBA square for `selfie_multiclass_256x256.tflite`,
 * matching `photoPeople.ts`'s box-averaged downsampling while returning exact letterbox bounds.
 */
export function letterboxFaceTileTo256(
  frame: FaceModelFrame,
  tile: FaceTileSpec,
): { readonly rgba: Uint8Array; readonly preprocess: LocalPreprocessBox } {
  const scale = Math.min(MODEL_EDGE / Math.max(1, tile.w), MODEL_EDGE / Math.max(1, tile.h));
  const resizedWidth = Math.max(1, Math.min(MODEL_EDGE, Math.round(tile.w * scale)));
  const resizedHeight = Math.max(1, Math.min(MODEL_EDGE, Math.round(tile.h * scale)));
  const padLeft = Math.floor((MODEL_EDGE - resizedWidth) / 2);
  const padTop = Math.floor((MODEL_EDGE - resizedHeight) / 2);
  const out = new Uint8Array(MODEL_CELLS * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;

  const stepX = tile.w / resizedWidth;
  const stepY = tile.h / resizedHeight;
  for (let y = 0; y < resizedHeight; y += 1) {
    const sy0 = Math.max(0, Math.floor(tile.y + y * stepY));
    const sy1 = Math.min(frame.height, Math.max(sy0 + 1, Math.floor(tile.y + (y + 1) * stepY)));
    const dRow = (padTop + y) * MODEL_EDGE + padLeft;
    for (let x = 0; x < resizedWidth; x += 1) {
      const sx0 = Math.max(0, Math.floor(tile.x + x * stepX));
      const sx1 = Math.min(frame.width, Math.max(sx0 + 1, Math.floor(tile.x + (x + 1) * stepX)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let v = sy0; v < sy1; v += 1) {
        const sRow = v * frame.width;
        for (let u = sx0; u < sx1; u += 1) {
          const at = (sRow + u) * 4;
          r += frame.rgba[at]!;
          g += frame.rgba[at + 1]!;
          b += frame.rgba[at + 2]!;
          n += 1;
        }
      }
      if (n > 0) {
        const dst = (dRow + x) * 4;
        out[dst] = Math.round(r / n);
        out[dst + 1] = Math.round(g / n);
        out[dst + 2] = Math.round(b / n);
      }
    }
  }
  return { rgba: out, preprocess: { padLeft, padTop, resizedWidth, resizedHeight } };
}

/**
 * Extracts face regions from one 256×256 multiclass selfie inference tile and maps them into document coordinates.
 * Requires either strong face confidence + oval fill or surrounding hair/body/clothes context so cardboard, wood,
 * and warm objects do not produce false face suggestions.
 */
export function extractFacesFromTileLogits(
  logits: ArrayLike<number>,
  preprocess: LocalPreprocessBox,
  tileRect: FaceTileSpec,
  workWidth: number,
  workHeight: number,
  docWidth: number,
  docHeight: number,
): readonly DetectedFaceCandidate[] {
  if (logits.length !== MODEL_CELLS * 6) return [];
  const x0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padLeft)));
  const y0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padTop)));
  const x1 = Math.max(x0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth)));
  const y1 = Math.max(y0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight)));
  const validArea = (x1 - x0) * (y1 - y0);
  if (validArea < 64) return [];

  const faceProb = new Float32Array(MODEL_CELLS);
  const subjectProb = new Float32Array(MODEL_CELLS);
  const active = new Uint8Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      const fp = softmaxClassProb(logits, idx * 6, 0b001000);
      const sp = softmaxClassProb(logits, idx * 6, 0b111110);
      faceProb[idx] = fp;
      subjectProb[idx] = sp;
      if (fp >= 0.44) active[idx] = 1;
    }
  }

  const { components, labels } = labelComponents(active, MODEL_EDGE, MODEL_EDGE, 4);
  const results: DetectedFaceCandidate[] = [];
  const minCells = Math.max(48, Math.ceil(validArea * 0.0012));
  const scaleDocX = docWidth / Math.max(1, workWidth);
  const scaleDocY = docHeight / Math.max(1, workHeight);
  // Overlapping tiles cover every interior seam; discard fragments touching an interior sub-tile edge so a close
  // portrait is never shredded into partial cheek/chin detections.
  const touchesInteriorSeam = (loX: number, loY: number, hiX: number, hiY: number): boolean => (
    tileRect.fineness > 1 && (
      (tileRect.x > 0 && loX <= x0 + 2)
      || (tileRect.x + tileRect.w < workWidth && hiX >= x1 - 3)
      || (tileRect.y > 0 && loY <= y0 + 2)
      || (tileRect.y + tileRect.h < workHeight && hiY >= y1 - 3)
    )
  );

  for (const comp of components) {
    if (comp.pixels < minCells || comp.pixels > validArea * 0.72) continue;
    const { x: minX, y: minY, width: fw, height: fh } = comp.box;
    if (fw < 8 || fh < 10) continue;
    const maxX = minX + fw - 1;
    const maxY = minY + fh - 1;
    const aspect = fw / Math.max(1, fh);
    const fill = comp.pixels / Math.max(1, fw * fh);
    if (aspect < 0.36 || aspect > 2.1 || fill < 0.24) continue;
    if (touchesInteriorSeam(minX, minY, maxX, maxY)) continue;

    let peak = 0;
    let probSum = 0;
    for (let cy = minY; cy <= maxY; cy += 1) {
      const row = cy * MODEL_EDGE;
      for (let cx = minX; cx <= maxX; cx += 1) {
        if (labels[row + cx] !== comp.id) continue;
        const p = faceProb[row + cx]!;
        if (p > peak) peak = p;
        probSum += p;
      }
    }
    const meanProb = probSum / comp.pixels;

    // Check hair above (class 1) and body/clothes below (classes 2 & 4) so warm food, wood, and hair gaps are rejected,
    // while small/shaded/tilted portraits (with BOTH hair+body context OR high standalone oval certainty) survive.
    let hairCells = 0;
    let bodyCells = 0;
    let strictContextCells = 0;
    const cy0 = Math.max(y0, minY - Math.ceil(fh * 0.65));
    const cy1 = Math.min(y1, maxY + Math.ceil(fh * 1.45) + 1);
    const cx0 = Math.max(x0, minX - Math.ceil(fw * 0.75));
    const cx1 = Math.min(x1, maxX + Math.ceil(fw * 0.75) + 1);
    for (let sy = cy0; sy < cy1; sy += 1) {
      for (let sx = cx0; sx < cx1; sx += 1) {
        const off = (sy * MODEL_EDGE + sx) * 6;
        if (sy < minY + fh * 0.55) {
          const hp = softmaxClassProb(logits, off, 0b000010);
          if (hp >= 0.48) hairCells += 1;
          if (hp >= 0.58 && sy < minY + fh * 0.45) strictContextCells += 1;
        }
        if (sy > maxY - fh * 0.10) {
          const bp = softmaxClassProb(logits, off, 0b010100);
          if (bp >= 0.48) bodyCells += 1;
          if (bp >= 0.58 && sy > maxY) strictContextCells += 1;
        }
      }
    }
    const hasPersonContext = strictContextCells >= comp.pixels * 0.16;
    // Both hair above AND shoulders/clothes below: distinguishes real shaded/tilted headshots from single-sided food/object blobs.
    const hasStrongPersonContext = hairCells >= Math.max(4, comp.pixels * 0.03)
      && bodyCells >= Math.max(12, comp.pixels * 0.15);

    const minFill = hasStrongPersonContext ? 0.28 : tileRect.fineness >= 2 ? 0.40 : 0.34;
    if (fill < minFill) continue;
    if (!hasStrongPersonContext && (aspect < 0.42 || aspect > 1.85)) continue;

    // Compact oval face with very high confidence (e.g. tight dark-hair/dark-shirt headshot in shade):
    // requires at least minimal adjacent hair or body context so context-free warm ovals on fine tiles stay rejected.
    const isStrongStandaloneOval = !hasPersonContext
      && comp.pixels >= 120
      && aspect >= 0.52
      && aspect <= 1.05
      && fill >= 0.62
      && peak >= 0.905
      && meanProb >= 0.80
      && (hairCells >= 4 || bodyCells >= 4);

    if (hasStrongPersonContext) {
      if (peak < 0.78 || meanProb < 0.58) continue;
    } else if (hasPersonContext) {
      const minPeak = tileRect.fineness >= 2 ? 0.88 : 0.78;
      const minMean = tileRect.fineness >= 2 ? 0.74 : 0.64;
      if (peak < minPeak || meanProb < minMean) continue;
    } else if (!isStrongStandaloneOval) {
      if (tileRect.fineness >= 2) continue;
      if (meanProb < 0.82 || peak < 0.92 || fill < 0.46) continue;
    }

    const contextBonus = hasStrongPersonContext
      ? 0.34
      : hasPersonContext
        ? 0.15
        : (isStrongStandaloneOval ? 0.18 : 0);
    const score = meanProb * 0.65 + peak * 0.35 + contextBonus;
    if (score < (hasStrongPersonContext ? 0.92 : tileRect.fineness >= 2 ? 0.96 : 0.90)) continue;

    // Grow shaded/tilted face seeds into connected soft face-skin within a bounded head halo so glare or shadow across
    // one cheek or eye does not leave half a face uncovered. Confirmed hair/body heads follow softer glare skin (>= 0.05)
    // while strictly stopping at hair and clothes/collars so masks never bloat onto shirts.
    const hasConfirmedContext = hasStrongPersonContext || hasPersonContext;
    const headSpan = Math.max(fw, fh);
    const growLimX0 = Math.max(x0, minX - Math.max(2, Math.round((hasConfirmedContext ? headSpan * 0.65 : fw * 0.38))));
    const growLimY0 = Math.max(y0, minY - Math.max(2, Math.round(fh * 0.32)));
    const growLimX1 = Math.min(x1 - 1, maxX + Math.max(2, Math.round((hasConfirmedContext ? headSpan * 0.65 : fw * 0.38))));
    const growLimY1 = Math.min(y1 - 1, maxY + Math.max(2, Math.round(fh * 0.55)));
    const grown = new Uint8Array(MODEL_CELLS);
    const queue: number[] = [];
    let gMinX = minX, gMinY = minY, gMaxX = maxX, gMaxY = maxY;
    for (let cy = minY; cy <= maxY; cy += 1) {
      const row = cy * MODEL_EDGE;
      for (let cx = minX; cx <= maxX; cx += 1) {
        if (labels[row + cx] === comp.id) {
          const idx = row + cx;
          grown[idx] = 1;
          queue.push(idx);
        }
      }
    }
    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++]!;
      const gx = idx % MODEL_EDGE;
      const gy = (idx - gx) / MODEL_EDGE;
      if (gx < gMinX) gMinX = gx;
      if (gx > gMaxX) gMaxX = gx;
      if (gy < gMinY) gMinY = gy;
      if (gy > gMaxY) gMaxY = gy;
      for (const [nx, ny] of [[gx - 1, gy], [gx + 1, gy], [gx, gy - 1], [gx, gy + 1]] as const) {
        if (nx < growLimX0 || nx > growLimX1 || ny < growLimY0 || ny > growLimY1) continue;
        const nIdx = ny * MODEL_EDGE + nx;
        if (grown[nIdx]) continue;
        const nfp = faceProb[nIdx]!;
        if (nfp < 0.16) {
          if (!hasConfirmedContext || nfp < 0.05) continue;
          const nOff = nIdx * 6;
          if (softmaxClassProb(logits, nOff, 0b010100) >= 0.40 || softmaxClassProb(logits, nOff, 0b000010) >= 0.65) continue;
        }
        grown[nIdx] = 1;
        queue.push(nIdx);
      }
    }
    if (touchesInteriorSeam(gMinX, gMinY, gMaxX, gMaxY)) continue;
    const gfw = gMaxX - gMinX + 1;
    const gfh = gMaxY - gMinY + 1;

    // Pad slightly so forehead/eyes/chin are covered cleanly, then close interior gaps (eyes, glasses, glare, mouth).
    const padX = Math.max(1, Math.round(gfw * 0.14));
    const padTop = Math.max(1, Math.round(gfh * 0.16));
    const padBot = Math.max(1, Math.round(gfh * 0.14));
    const bx0 = Math.max(x0, gMinX - padX);
    const by0 = Math.max(y0, gMinY - padTop);
    const bx1 = Math.min(x1 - 1, gMaxX + padX);
    const by1 = Math.min(y1 - 1, gMaxY + padBot);
    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;

    const compMask = new Uint8Array(bw * bh);
    for (let cy = gMinY; cy <= gMaxY; cy += 1) {
      const row = cy * MODEL_EDGE;
      const dRow = (cy - by0) * bw;
      for (let cx = gMinX; cx <= gMaxX; cx += 1) {
        if (grown[row + cx]) compMask[dRow + (cx - bx0)] = 1;
      }
    }
    // Faces are convex across eyes, nose, sunglasses and mouth: close horizontal spans (horseshoe glare/shadow gaps)
    // and vertical spans (sunglasses bands) strictly inside the grown face pixels so masks never bloat onto collars.
    for (let my = 0; my < bh; my += 1) {
      const row = my * bw;
      let lo = bw, hi = -1;
      for (let mx = 0; mx < bw; mx += 1) {
        if (compMask[row + mx]) { if (mx < lo) lo = mx; hi = mx; }
      }
      for (let mx = lo + 1; mx < hi; mx += 1) compMask[row + mx] = 1;
    }
    for (let mx = 0; mx < bw; mx += 1) {
      let lo = bh, hi = -1;
      for (let my = 0; my < bh; my += 1) {
        if (compMask[my * bw + mx]) { if (my < lo) lo = my; hi = my; }
      }
      for (let my = lo + 1; my < hi; my += 1) compMask[my * bw + mx] = 1;
    }

    // Close 1px gaps into immediate head/hair pixels, then fill interior background holes via `labelComponents`.
    const closed = new Uint8Array(bw * bh);
    for (let my = 0; my < bh; my += 1) {
      for (let mx = 0; mx < bw; mx += 1) {
        if (compMask[my * bw + mx]) {
          closed[my * bw + mx] = 1;
          continue;
        }
        let near = false;
        for (let dy = -1; dy <= 1 && !near; dy += 1) {
          const ny = my + dy;
          if (ny < 0 || ny >= bh) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = mx + dx;
            if (nx >= 0 && nx < bw && compMask[ny * bw + nx]) { near = true; break; }
          }
        }
        if (near && subjectProb[(by0 + my) * MODEL_EDGE + (bx0 + mx)]! >= 0.45) {
          closed[my * bw + mx] = 1;
        }
      }
    }

    const inv = new Uint8Array(bw * bh);
    for (let p = 0; p < inv.length; p += 1) inv[p] = closed[p] ? 0 : 1;
    const bg = labelComponents(inv, bw, bh, 4);
    const exteriorIds = new Uint8Array(bg.components.length + 1);
    for (const bgComp of bg.components) {
      if (bgComp.touchesFrame) exteriorIds[bgComp.id] = 1;
    }
    const alpha = new Uint8Array(bw * bh);
    for (let p = 0; p < alpha.length; p += 1) {
      if (closed[p] || !exteriorIds[bg.labels[p]!]) alpha[p] = 255;
    }

    // Map tile grid coordinates back to work image and document coordinates.
    const tileLeft = tileRect.x + ((bx0 - preprocess.padLeft) / Math.max(1e-6, preprocess.resizedWidth)) * tileRect.w;
    const tileTop = tileRect.y + ((by0 - preprocess.padTop) / Math.max(1e-6, preprocess.resizedHeight)) * tileRect.h;
    const tileRight = tileRect.x + ((bx1 + 1 - preprocess.padLeft) / Math.max(1e-6, preprocess.resizedWidth)) * tileRect.w;
    const tileBottom = tileRect.y + ((by1 + 1 - preprocess.padTop) / Math.max(1e-6, preprocess.resizedHeight)) * tileRect.h;

    const docLeft = Math.max(0, tileLeft * scaleDocX);
    const docTop = Math.max(0, tileTop * scaleDocY);
    const docRight = Math.min(docWidth, tileRight * scaleDocX);
    const docBottom = Math.min(docHeight, tileBottom * scaleDocY);
    const rect: HidePrivateRect = {
      x: docLeft,
      y: docTop,
      w: Math.max(4, docRight - docLeft),
      h: Math.max(4, docBottom - docTop),
    };
    results.push({ rect, mask: { width: bw, height: bh, alpha }, score, fineness: tileRect.fineness });
  }
  return results;
}

function rectIntersectionArea(a: HidePrivateRect, b: HidePrivateRect): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0;
}

function rectIou(a: HidePrivateRect, b: HidePrivateRect): number {
  const inter = rectIntersectionArea(a, b);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Deduplicates face detections across overlapping tiles. When a coarse tile merges two neighboring heads into one
 * wide blob and finer tiles resolve them as separate side-by-side unclipped faces, keeps the separate finer faces.
 */
export function deduplicateFaceCandidates(
  candidates: readonly DetectedFaceCandidate[],
): readonly DetectedFaceCandidate[] {
  if (candidates.length <= 1) return candidates;

  const filtered = candidates.filter((cand) => {
    const finerInside: DetectedFaceCandidate[] = [];
    for (const other of candidates) {
      if (other === cand || other.fineness <= cand.fineness || other.clippedEdge) continue;
      const otherArea = other.rect.w * other.rect.h;
      if (otherArea >= cand.rect.w * cand.rect.h * 0.72) continue;
      const inter = rectIntersectionArea(cand.rect, other.rect);
      if (inter / Math.max(1, otherArea) >= 0.6) {
        const distinct = finerInside.every((prev) => {
          const xOverlap = Math.max(0, Math.min(prev.rect.x + prev.rect.w, other.rect.x + other.rect.w) - Math.max(prev.rect.x, other.rect.x));
          const minW = Math.max(1, Math.min(prev.rect.w, other.rect.w));
          return rectIou(prev.rect, other.rect) < 0.2 && xOverlap / minW < 0.45;
        });
        if (distinct) finerInside.push(other);
      }
    }
    return finerInside.length < 2;
  });

  const rank = (c: DetectedFaceCandidate) => c.score + c.fineness * 0.015 - (c.clippedEdge ? 0.45 : 0);
  const sorted = [...filtered].sort((a, b) => rank(b) - rank(a));
  const kept: DetectedFaceCandidate[] = [];
  for (const cand of sorted) {
    const candArea = cand.rect.w * cand.rect.h;
    const duplicate = kept.some((existing) => {
      const inter = rectIntersectionArea(cand.rect, existing.rect);
      if (inter <= 0) return false;
      const minArea = Math.min(candArea, existing.rect.w * existing.rect.h);
      if (rectIou(cand.rect, existing.rect) >= 0.30 || inter / Math.max(1, minArea) >= 0.50) return true;
      if (cand.clippedEdge && !existing.clippedEdge) {
        const xOverlap = Math.max(0, Math.min(cand.rect.x + cand.rect.w, existing.rect.x + existing.rect.w) - Math.max(cand.rect.x, existing.rect.x));
        const minW = Math.max(1, Math.min(cand.rect.w, existing.rect.w));
        if (xOverlap / minW >= 0.55 && inter / Math.max(1, minArea) >= 0.16) return true;
      }
      return false;
    });
    if (!duplicate) kept.push(cand);
  }
  return kept;
}

/**
 * Runs `scoreSquare` (256×256 RGBA -> 256×256×6 logits) over all overlapping multi-scale tiles of `frame`,
 * reporting progress per tile and aborting promptly between tiles.
 */
export async function findFacesInTiledFrame(
  frame: FaceModelFrame,
  docWidth: number,
  docHeight: number,
  scoreSquare: (rgba256: Uint8Array, signal: AbortSignal) => Promise<Float32Array>,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<readonly DetectedFaceCandidate[]> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const tiles = buildOverlappingFaceTiles(frame.width, frame.height);
  const allCandidates: DetectedFaceCandidate[] = [];

  for (let i = 0; i < tiles.length; i += 1) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const tile = tiles[i]!;
    const { rgba, preprocess } = letterboxFaceTileTo256(frame, tile);
    const logits = await scoreSquare(rgba, signal);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const found = extractFacesFromTileLogits(
      logits,
      preprocess,
      tile,
      frame.width,
      frame.height,
      docWidth,
      docHeight,
    );
    allCandidates.push(...found);
    onProgress?.((i + 1) / tiles.length);
  }

  return deduplicateFaceCandidates(allCandidates);
}
