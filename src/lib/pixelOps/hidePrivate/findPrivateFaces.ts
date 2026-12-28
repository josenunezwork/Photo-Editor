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

    // Detect forehead face-skin separated by thick dark sunglasses BEFORE counting hair context, so zoomed faces
    // with sunglasses still find hair above the forehead instead of being dropped by `hasStrongPersonContext`.
    let effMinY = minY;
    const fhSearchTop = Math.max(y0, minY - Math.ceil(fh * 0.92));
    let fhCells = 0;
    let fhTop = minY;
    let fhBot = -1;
    for (let sy = fhSearchTop; sy < minY; sy += 1) {
      const row = sy * MODEL_EDGE;
      for (let sx = minX; sx <= maxX; sx += 1) {
        if (faceProb[row + sx]! >= 0.22 && subjectProb[row + sx]! >= 0.40) {
          fhCells += 1;
          if (sy < fhTop) fhTop = sy;
          if (sy > fhBot) fhBot = sy;
        }
      }
    }
    if (fhCells >= Math.max(8, Math.round(fw * 0.30)) && fhBot >= 0 && minY - fhBot >= 2) {
      let gapSubj = 0;
      let gapTot = 0;
      for (let sy = fhBot + 1; sy < minY; sy += 1) {
        const row = sy * MODEL_EDGE;
        for (let sx = minX; sx <= maxX; sx += 1) {
          gapTot += 1;
          if (subjectProb[row + sx]! >= 0.35) gapSubj += 1;
        }
      }
      if (gapTot > 0 && gapSubj / gapTot >= 0.40) effMinY = fhTop;
    }

    // Check hair above (class 1) and body/clothes below (classes 2 & 4) so warm food, wood, and hair gaps are rejected,
    // while small/shaded/tilted portraits (with BOTH hair+body context OR high standalone oval certainty) survive.
    let hairCells = 0;
    let bodyCells = 0;
    let strictContextCells = 0;
    const effFh = maxY - effMinY + 1;
    const cy0 = Math.max(y0, effMinY - Math.ceil(effFh * 0.65));
    const cy1 = Math.min(y1, maxY + Math.ceil(fh * 1.45) + 1);
    const cx0 = Math.max(x0, minX - Math.ceil(fw * 0.75));
    const cx1 = Math.min(x1, maxX + Math.ceil(fw * 0.75) + 1);
    for (let sy = cy0; sy < cy1; sy += 1) {
      for (let sx = cx0; sx < cx1; sx += 1) {
        const off = (sy * MODEL_EDGE + sx) * 6;
        if (sy < effMinY + effFh * 0.55) {
          const hp = softmaxClassProb(logits, off, 0b000010);
          if (hp >= 0.48) hairCells += 1;
          if (hp >= 0.58 && sy < effMinY + effFh * 0.45) strictContextCells += 1;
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

    if (tileRect.fineness >= 4) {
      // Targeted 2× zoomed crops require strong hair+shoulders person context so zoomed pets/objects stay rejected.
      if (!hasStrongPersonContext || peak < 0.84 || meanProb < 0.66) continue;
    } else if (hasStrongPersonContext) {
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
    if (score < (tileRect.fineness >= 4 ? 1.12 : hasStrongPersonContext ? 0.92 : tileRect.fineness >= 2 ? 0.96 : 0.90)) continue;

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
    // Bridge forehead skin separated by thick dark sunglasses: if face-skin sits directly above within the same
    // head silhouette (subjectProb >= 0.40), absorb it into `grown` before vertical convex span closure.
    if (hasConfirmedContext) {
      const bridgeTop = Math.max(y0, gMinY - Math.round((gMaxY - gMinY + 1) * 0.92));
      for (let cy = bridgeTop; cy < gMinY; cy += 1) {
        const row = cy * MODEL_EDGE;
        for (let cx = gMinX; cx <= gMaxX; cx += 1) {
          if (faceProb[row + cx]! >= 0.22 && subjectProb[row + cx]! >= 0.40) {
            grown[row + cx] = 1;
            if (cy < gMinY) gMinY = cy;
          }
        }
      }
      if (touchesInteriorSeam(gMinX, gMinY, gMaxX, gMaxY)) continue;
    }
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

  const rank = (c: DetectedFaceCandidate) => c.score + c.fineness * 0.045 - (c.clippedEdge ? 0.45 : 0);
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

interface FaceHotspot {
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly peak: number;
  readonly hasContext: boolean;
  readonly isRefinement?: boolean;
}

/**
 * Extracts moderate-probability face-skin hotspots from a fine tile, requiring either nearby hair/body person context
 * or strong face probability so warm shoes/baskets/vases do not waste zoomed inference passes.
 */
function extractFaceHotspotsFromTile(
  logits: ArrayLike<number>,
  preprocess: LocalPreprocessBox,
  tileRect: FaceTileSpec,
): FaceHotspot[] {
  if (logits.length !== MODEL_CELLS * 6) return [];
  const x0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padLeft)));
  const y0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padTop)));
  const x1 = Math.max(x0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth)));
  const y1 = Math.max(y0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight)));
  const active = new Uint8Array(MODEL_CELLS);
  const faceProb = new Float32Array(MODEL_CELLS);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = y * MODEL_EDGE + x;
      const fp = softmaxClassProb(logits, idx * 6, 0b001000);
      faceProb[idx] = fp;
      if (fp >= 0.24) active[idx] = 1;
    }
  }
  const { components, labels } = labelComponents(active, MODEL_EDGE, MODEL_EDGE, 4);
  const spots: FaceHotspot[] = [];
  for (const comp of components) {
    if (comp.pixels < 14 || comp.pixels > 6500) continue;
    const { x: minX, y: minY, width: fw, height: fh } = comp.box;
    if (fw < 4 || fh < 5) continue;
    const aspect = fw / Math.max(1, fh);
    if (aspect < 0.28 || aspect > 2.6) continue;
    let peak = 0;
    for (let cy = minY; cy < minY + fh; cy += 1) {
      const row = cy * MODEL_EDGE;
      for (let cx = minX; cx < minX + fw; cx += 1) {
        if (labels[row + cx] === comp.id) {
          const p = faceProb[row + cx]!;
          if (p > peak) peak = p;
        }
      }
    }
    if (peak < 0.36) continue;
    // Sample hair/body context in a coarse halo around the hotspot (stride 2) to skip warm non-person surfaces.
    let ctxHits = 0;
    const hy0 = Math.max(y0, minY - Math.ceil(fh * 0.9));
    const hy1 = Math.min(y1, minY + fh + Math.ceil(fh * 1.3));
    const hx0 = Math.max(x0, minX - Math.ceil(fw * 0.6));
    const hx1 = Math.min(x1, minX + fw + Math.ceil(fw * 0.6));
    for (let sy = hy0; sy < hy1; sy += 2) {
      for (let sx = hx0; sx < hx1; sx += 2) {
        if (softmaxClassProb(logits, (sy * MODEL_EDGE + sx) * 6, 0b010110) >= 0.42) ctxHits += 1;
      }
    }
    const hasContext = ctxHits >= 4;
    if (!hasContext && peak < 0.56) continue;
    const wx0 = tileRect.x + ((minX - preprocess.padLeft) / Math.max(1e-6, preprocess.resizedWidth)) * tileRect.w;
    const wy0 = tileRect.y + ((minY - preprocess.padTop) / Math.max(1e-6, preprocess.resizedHeight)) * tileRect.h;
    const wx1 = tileRect.x + ((minX + fw - preprocess.padLeft) / Math.max(1e-6, preprocess.resizedWidth)) * tileRect.w;
    const wy1 = tileRect.y + ((minY + fh - preprocess.padTop) / Math.max(1e-6, preprocess.resizedHeight)) * tileRect.h;
    spots.push({ cx: (wx0 + wx1) * 0.5, cy: (wy0 + wy1) * 0.5, w: Math.max(4, wx1 - wx0), h: Math.max(4, wy1 - wy0), peak, hasContext });
  }
  return spots;
}

/** Covers confirmed Pass-1 face masks with their local perimeter median color so Pass-2 self-attack inspects the covered frame. */
function coverDetectedFacesInFrame(
  frame: FaceModelFrame,
  faces: readonly DetectedFaceCandidate[],
  scaleToWorkX: number,
  scaleToWorkY: number,
): FaceModelFrame {
  if (faces.length === 0) return frame;
  const rgba = new Uint8Array(frame.rgba);
  const { width, height } = frame;
  for (const face of faces) {
    const x0 = Math.max(0, Math.floor(face.rect.x * scaleToWorkX));
    const y0 = Math.max(0, Math.floor(face.rect.y * scaleToWorkY));
    const x1 = Math.min(width, Math.ceil((face.rect.x + face.rect.w) * scaleToWorkX));
    const y1 = Math.min(height, Math.ceil((face.rect.y + face.rect.h) * scaleToWorkY));
    if (x1 <= x0 || y1 <= y0) continue;
    const rVals: number[] = [];
    const gVals: number[] = [];
    const bVals: number[] = [];
    const sample = (px: number, py: number) => {
      if (px < 0 || py < 0 || px >= width || py >= height) return;
      const off = (py * width + px) * 4;
      rVals.push(rgba[off]!);
      gVals.push(rgba[off + 1]!);
      bVals.push(rgba[off + 2]!);
    };
    const stepX = Math.max(1, Math.floor((x1 - x0) / 16));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 16));
    for (let x = x0; x < x1; x += stepX) { sample(x, y0 - 2); sample(x, y1 + 2); }
    for (let y = y0; y < y1; y += stepY) { sample(x0 - 2, y); sample(x1 + 2, y); }
    const med = (vals: number[]) => {
      if (vals.length === 0) return 120;
      vals.sort((a, b) => a - b);
      return vals[vals.length >> 1]!;
    };
    const fillR = med(rVals), fillG = med(gVals), fillB = med(bVals);
    const { width: mw, height: mh, alpha } = face.mask;
    const rw = Math.max(1, x1 - x0);
    const rh = Math.max(1, y1 - y0);
    for (let y = y0; y < y1; y += 1) {
      const my = Math.min(mh - 1, Math.floor(((y - y0) / rh) * mh));
      const mRow = my * mw;
      const dRow = y * width;
      for (let x = x0; x < x1; x += 1) {
        const mx = Math.min(mw - 1, Math.floor(((x - x0) / rw) * mw));
        if (alpha[mRow + mx]! < 64) continue;
        const off = (dRow + x) * 4;
        rgba[off] = fillR;
        rgba[off + 1] = fillG;
        rgba[off + 2] = fillB;
        rgba[off + 3] = 255;
      }
    }
  }
  return { width, height, rgba };
}

/** Max face-skin probability inside the valid region of a 256×256 logits grid (used to skip ±15° retries on non-faces). */
function maxFaceProbInLogits(logits: ArrayLike<number>, preprocess: LocalPreprocessBox): number {
  const x0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padLeft)));
  const y0 = Math.max(0, Math.min(MODEL_EDGE, Math.floor(preprocess.padTop)));
  const x1 = Math.max(x0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth)));
  const y1 = Math.max(y0, Math.min(MODEL_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight)));
  let peak = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = softmaxClassProb(logits, (y * MODEL_EDGE + x) * 6, 0b001000);
      if (p > peak) peak = p;
    }
  }
  return peak;
}

/** Rotates and contrast-lifts a 256×256 tile by `angleDeg` around its center for stubborn tilted/shaded faces. */
function warpSquare256(rgba256: Uint8Array, angleDeg: number, contrast: number): Uint8Array {
  const out = new Uint8Array(MODEL_CELLS * 4);
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const mid = 127.5;
  const boost = (v: number) => {
    const b = Math.round((v - 110) * contrast + 124);
    return b < 0 ? 0 : b > 255 ? 255 : b;
  };
  for (let y = 0; y < MODEL_EDGE; y += 1) {
    const dy = y - mid;
    const dRow = y * MODEL_EDGE * 4;
    for (let x = 0; x < MODEL_EDGE; x += 1) {
      const dx = x - mid;
      const sx = dx * cosA + dy * sinA + mid;
      const sy = -dx * sinA + dy * cosA + mid;
      const dst = dRow + x * 4;
      if (sx < 0 || sy < 0 || sx >= MODEL_EDGE - 1 || sy >= MODEL_EDGE - 1) {
        out[dst + 3] = 255;
        continue;
      }
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * MODEL_EDGE + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + MODEL_EDGE * 4;
      const i11 = i01 + 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      out[dst] = boost(rgba256[i00]! * w00 + rgba256[i10]! * w10 + rgba256[i01]! * w01 + rgba256[i11]! * w11);
      out[dst + 1] = boost(rgba256[i00 + 1]! * w00 + rgba256[i10 + 1]! * w10 + rgba256[i01 + 1]! * w01 + rgba256[i11 + 1]! * w11);
      out[dst + 2] = boost(rgba256[i00 + 2]! * w00 + rgba256[i10 + 2]! * w10 + rgba256[i01 + 2]! * w01 + rgba256[i11 + 2]! * w11);
      out[dst + 3] = 255;
    }
  }
  return out;
}

/** Rotates a 256×256×6 logits grid back by `-angleDeg` so detections map cleanly to tile coordinates. */
function unrotateLogits256(logits: Float32Array, angleDeg: number): Float32Array {
  const out = new Float32Array(MODEL_CELLS * 6);
  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const mid = 127.5;
  for (let y = 0; y < MODEL_EDGE; y += 1) {
    const dy = y - mid;
    for (let x = 0; x < MODEL_EDGE; x += 1) {
      const dx = x - mid;
      const sx = Math.round(dx * cosA + dy * sinA + mid);
      const sy = Math.round(-dx * sinA + dy * cosA + mid);
      const dOff = (y * MODEL_EDGE + x) * 6;
      if (sx < 0 || sy < 0 || sx >= MODEL_EDGE || sy >= MODEL_EDGE) {
        out[dOff] = 4; // background
        continue;
      }
      const sOff = (sy * MODEL_EDGE + sx) * 6;
      for (let c = 0; c < 6; c += 1) out[dOff + c] = logits[sOff + c]!;
    }
  }
  return out;
}

/**
 * Runs `scoreSquare` (256×256 RGBA -> 256×256×6 logits) over all overlapping multi-scale tiles of `frame`,
 * then runs targeted 2× zoomed crops (`fineness = 4`) ONLY on moderate-probability or small face hotspots
 * (plus a ±15° contrast-lifted retry on stubborn hotspots), reporting progress and aborting promptly.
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
  const rawHotspots: FaceHotspot[] = [];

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
    if (tile.fineness === 3) {
      rawHotspots.push(...extractFaceHotspotsFromTile(logits, preprocess, tile));
    }
    onProgress?.(((i + 1) / tiles.length) * 0.82);
  }

  // Build targeted 2× zoomed tiles (`fineness = 4`) around:
  // 1) Very small Pass-1 faces (< 12% of frame height, e.g. ID cards, bearded chins, sunglasses) for full-face refinement.
  // 2) Unconfirmed hotspots on the COVERED picture (with Pass-1 faces masked out so nearby small/shaded faces stand out).
  const pass1Dedup = deduplicateFaceCandidates(allCandidates);
  const scaleToWorkX = frame.width / Math.max(1, docWidth);
  const scaleToWorkY = frame.height / Math.max(1, docHeight);
  const zoomTargets: FaceHotspot[] = [];

  for (const face of pass1Dedup) {
    if (face.rect.h < docHeight * 0.12) {
      zoomTargets.push({
        cx: (face.rect.x + face.rect.w * 0.5) * scaleToWorkX,
        cy: (face.rect.y + face.rect.h * 0.5) * scaleToWorkY,
        w: face.rect.w * scaleToWorkX,
        h: face.rect.h * scaleToWorkY,
        peak: 1.0,
        hasContext: true,
        isRefinement: true,
      });
    }
  }

  rawHotspots.sort((a, b) => ((b.hasContext ? 0.25 : 0) + b.peak) - ((a.hasContext ? 0.25 : 0) + a.peak));
  const maxWork = Math.max(frame.width, frame.height);
  let unconfirmedAdded = 0;
  for (const spot of rawHotspots) {
    const coveredByPass1 = pass1Dedup.some((f) => {
      const fx = f.rect.x * scaleToWorkX;
      const fy = f.rect.y * scaleToWorkY;
      const fw = f.rect.w * scaleToWorkX;
      const fh = f.rect.h * scaleToWorkY;
      return spot.cx >= fx && spot.cx <= fx + fw && spot.cy >= fy && spot.cy <= fy + fh;
    });
    if (coveredByPass1) continue;
    const nearExisting = zoomTargets.some((z) => Math.hypot(z.cx - spot.cx, z.cy - spot.cy) < Math.max(z.w, z.h, spot.w, spot.h) * 0.85);
    if (!nearExisting) {
      zoomTargets.push(spot);
      unconfirmedAdded += 1;
    }
    if (unconfirmedAdded >= 6 || zoomTargets.length >= 8) break;
  }

  if (maxWork >= 480 && zoomTargets.length > 0) {
    // Cover Pass-1 faces before attacking unconfirmed hotspots so already-found faces are gone from the attack frame.
    const attackFrame = unconfirmedAdded > 0 && pass1Dedup.length > 0
      ? coverDetectedFacesInFrame(frame, pass1Dedup, scaleToWorkX, scaleToWorkY)
      : frame;
    let stubbornCount = 0;
    for (let i = 0; i < zoomTargets.length; i += 1) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const spot = zoomTargets[i]!;
      const srcFrame = spot.isRefinement ? frame : attackFrame;
      const sideW = Math.min(frame.width, Math.max(160, Math.round(Math.max(frame.width * 0.22, spot.w * 4.5, spot.h * 3.8))));
      const sideH = Math.min(frame.height, Math.max(160, Math.round(Math.max(frame.height * 0.22, spot.h * 4.5, spot.w * 3.8))));
      const x = Math.max(0, Math.min(frame.width - sideW, Math.round(spot.cx - sideW * 0.5)));
      const y = Math.max(0, Math.min(frame.height - sideH, Math.round(spot.cy - sideH * 0.5)));
      const zTile: FaceTileSpec = { x, y, w: sideW, h: sideH, fineness: 4 };
      const { rgba, preprocess } = letterboxFaceTileTo256(srcFrame, zTile);
      const logits = await scoreSquare(rgba, signal);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const zFound = extractFacesFromTileLogits(logits, preprocess, zTile, frame.width, frame.height, docWidth, docHeight);
      if (zFound.length > 0) {
        allCandidates.push(...zFound);
      } else if (!spot.isRefinement && stubbornCount < 2 && spot.peak >= 0.45 && maxFaceProbInLogits(logits, preprocess) >= 0.35) {
        // Retry stubborn tilted/shaded hotspots at ±15° with raised contrast only if the zoomed tile still shows face-skin.
        stubbornCount += 1;
        for (const deg of [-15, 15] as const) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const warped = warpSquare256(rgba, deg, 1.30);
          const wLogits = await scoreSquare(warped, signal);
          const unrot = unrotateLogits256(wLogits, deg);
          const rotFound = extractFacesFromTileLogits(unrot, preprocess, zTile, frame.width, frame.height, docWidth, docHeight);
          if (rotFound.length > 0) {
            allCandidates.push(...rotFound);
            break;
          }
        }
      }
      onProgress?.(0.82 + ((i + 1) / zoomTargets.length) * 0.18);
    }
  } else {
    onProgress?.(1);
  }

  return deduplicateFaceCandidates(allCandidates);
}
