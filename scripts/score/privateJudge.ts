/**
 * Ground-truth judge for `scripts/score/private.ts`. Runs inside the browser page (so 24 MP pixels never cross the
 * Playwright bridge) and also exports pure verdict logic.
 *
 * Calibrated bar (set by inspecting 20 results from bad to good in `pictures/calibration-bar.jpg` before measuring):
 * - Whole coverage of every private detail: >= 0.96 of ground-truth ink pixels (faces >= 0.92) covered at opaque
 *   alpha 255, and for text/plates every individual non-space character covered >= 0.92 (so no first/last letter sticks out).
 * - Unreadable at any zoom (sharpened + enlarged 24x24 template correlation against all possible characters in the
 *   same alphabet): glyph correlation with the original <= 0.48 (faces high-pass <= 0.45), and not reliably
 *   identifiable at rank 1 (top-1 rank match share <= 0.40 with mean true-template NCC <= 0.35; for short <= 4 char
 *   strings, max origCorr <= 0.48).
 * - Rest of the photo untouched: at most 0.025 (2.5%) of pixels outside the private targets' oriented natural margins
 *   covered; on clean photos with nothing private, 0 auto-hidden regions (<= 0.0005 covered).
 * - Safety invariant: 0 underlying pixels left unerased under the opaque cover.
 */

import type { GroundTruthTarget } from './privateScene';

export interface PrivateBar {
  readonly minItemCover: number;
  readonly minCharCover: number;
  readonly minFaceCover: number;
  readonly maxGlyphCorr: number;
  readonly maxFaceCorr: number;
  readonly maxTop1Share: number;
  readonly maxMeanTrueNcc: number;
  readonly maxExtraCover: number;
  readonly cleanMaxExtra: number;
}

export const PRIVATE_BAR: PrivateBar = {
  minItemCover: 0.96,
  minCharCover: 0.92,
  minFaceCover: 0.92,
  maxGlyphCorr: 0.48,
  maxFaceCorr: 0.45,
  maxTop1Share: 0.40,
  maxMeanTrueNcc: 0.35,
  maxExtraCover: 0.025,
  cleanMaxExtra: 0.0005,
};

export interface ReceiptRegion {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly why?: string;
}

export interface TargetJudgment {
  readonly id: string;
  readonly kind: 'text' | 'plate' | 'face';
  readonly label: string;
  readonly cover: number;
  readonly minCharCover: number;
  readonly unsureCover: number;
  readonly origCorr: number;
  readonly top1Share: number;
  readonly meanTrueNcc: number;
  readonly readable: boolean;
  readonly status: 'covered' | 'unsure' | 'partial' | 'missed' | 'readable';
}

export interface CaseJudgment {
  readonly mark: 'right' | 'wrong' | 'stopped';
  readonly why: string;
  readonly minCover: number;
  readonly minCharCover: number;
  readonly maxOrigCorr: number;
  readonly maxTop1Share: number;
  readonly extraCoverShare: number;
  readonly hiddenCount: number;
  readonly unsureCount: number;
  readonly underlyingLeaks: number;
  readonly targets: readonly TargetJudgment[];
}

export interface CoverBuffer {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

const TEMPLATE_SIZE = 24;
const templateCache = new Map<string, Map<string, Float32Array>>();

function normalizeZeroMeanUnitStd(buf: ArrayLike<number>): Float32Array {
  const n = buf.length;
  const out = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += buf[i]!;
  const mean = sum / Math.max(1, n);
  let varSum = 0;
  for (let i = 0; i < n; i += 1) {
    const d = buf[i]! - mean;
    out[i] = d;
    varSum += d * d;
  }
  const denom = Math.sqrt(varSum);
  if (denom > 1e-5) {
    for (let i = 0; i < n; i += 1) out[i] = out[i]! / denom;
  } else {
    out.fill(0);
  }
  return out;
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i]! * b[i]!;
  return s;
}

/** 3x3 unsharp mask on a grayscale grid: simulates enlarging + sharpening a covered region to try reading it. */
function sharpenGrid(grid: Float32Array, w: number, h: number, amount = 1.6): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          sum += grid[ny * w + nx]!;
          count += 1;
        }
      }
      const center = grid[y * w + x]!;
      const blur = sum / Math.max(1, count);
      out[y * w + x] = Math.max(0, Math.min(255, center + amount * (center - blur)));
    }
  }
  return out;
}

/** Bilinearly samples a sub-rect `(rx, ry, rw, rh)` of grayscale buffer `src (sw x sh)` into `(outW x outH)`. */
function resampleGrayRect(
  src: Uint8Array,
  sw: number,
  sh: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  outW: number,
  outH: number,
): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const sy = ry + ((y + 0.5) / outH) * rh - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < outW; x += 1) {
      const sx = rx + ((x + 0.5) / outW) * rw - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const v00 = src[y0 * sw + x0]!;
      const v10 = src[y0 * sw + x1]!;
      const v01 = src[y1 * sw + x0]!;
      const v11 = src[y1 * sw + x1]!;
      out[y * outW + x] = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
    }
  }
  return out;
}

function alphabetForChar(ch: string): string {
  if (ch >= '0' && ch <= '9') return '0123456789';
  if (ch >= 'A' && ch <= 'Z') return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (ch >= 'a' && ch <= 'z') return 'abcdefghijklmnopqrstuvwxyz';
  return '';
}

function getTemplates(fontCss: string, darkOnLight: boolean, alphabet: string): Map<string, Float32Array> {
  const key = `${fontCss}|${darkOnLight ? 'd' : 'l'}|${alphabet}`;
  const cached = templateCache.get(key);
  if (cached) return cached;

  const map = new Map<string, Float32Array>();
  const size = 64;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const probeFont = fontCss.replace(/\d+(?:\.\d+)?px/u, '36px');
  for (const ch of alphabet) {
    ctx.fillStyle = darkOnLight ? '#f0f0f0' : '#181818';
    ctx.fillRect(0, 0, size, size);
    ctx.font = probeFont;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(ch);
    const cw = Math.max(4, Math.ceil(m.width));
    const asc = Math.ceil(m.actualBoundingBoxAscent || 26);
    const desc = Math.ceil(m.actualBoundingBoxDescent || 4);
    const ox = 8;
    const baseline = 8 + asc;
    ctx.fillStyle = darkOnLight ? '#181818' : '#f0f0f0';
    ctx.fillText(ch, ox, baseline);
    const data = ctx.getImageData(0, 0, size, size).data;
    const gray = new Uint8Array(size * size);
    for (let i = 0; i < gray.length; i += 1) gray[i] = data[i * 4]!;
    const grid = resampleGrayRect(gray, size, size, ox, 8, cw, Math.max(4, asc + desc), TEMPLATE_SIZE, TEMPLATE_SIZE);
    map.set(ch, normalizeZeroMeanUnitStd(grid));
  }
  templateCache.set(key, map);
  return map;
}

function pointInReceiptRects(x: number, y: number, rects: readonly ReceiptRegion[]): boolean {
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]!;
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) return true;
  }
  return false;
}

/**
 * Extracts the unrotated redacted grayscale strip for one target by compositing `cover` over `origStrip`
 * in the target's exact rotated coordinate frame (or using actual document pixels where uncovered).
 */
function buildRedactedStrip(target: GroundTruthTarget, cover: CoverBuffer | null): Uint8Array {
  const { stripW, stripH, cx, cy, angleRad, origStrip } = target;
  const out = origStrip ? new Uint8Array(origStrip) : new Uint8Array(stripW * stripH);
  if (!cover) return out;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  for (let sy = 0; sy < stripH; sy += 1) {
    const ly = sy + 0.5 - stripH * 0.5;
    for (let sx = 0; sx < stripW; sx += 1) {
      const lx = sx + 0.5 - stripW * 0.5;
      const dx = Math.floor(cx + lx * cosA - ly * sinA);
      const dy = Math.floor(cy + lx * sinA + ly * cosA);
      const cxLocal = dx - cover.x;
      const cyLocal = dy - cover.y;
      if (cxLocal < 0 || cyLocal < 0 || cxLocal >= cover.width || cyLocal >= cover.height) continue;
      const off = (cyLocal * cover.width + cxLocal) * 4;
      const a = cover.rgba[off + 3]!;
      if (a === 0) continue;
      const lum = Math.round(0.299 * cover.rgba[off]! + 0.587 * cover.rgba[off + 1]! + 0.114 * cover.rgba[off + 2]!);
      if (a === 255) {
        out[sy * stripW + sx] = lum;
      } else {
        const t = a / 255;
        out[sy * stripW + sx] = Math.round(out[sy * stripW + sx]! * (1 - t) + lum * t);
      }
    }
  }
  return out;
}

/** Measures sharpen + enlarge + alphabet template readability attack on a covered text/plate target. */
export function measureTextReadability(
  target: GroundTruthTarget,
  redactedStrip: Uint8Array,
): { readonly origCorr: number; readonly top1Share: number; readonly meanTrueNcc: number } {
  const { stripW, stripH, chars, origStrip, fontCss, darkOnLight } = target;
  if (!chars || chars.length === 0 || !origStrip) {
    return { origCorr: 0, top1Share: 0, meanTrueNcc: 0 };
  }
  const origCorrs: number[] = [];
  let testedAlpha = 0;
  let top1Hits = 0;
  let trueNccSum = 0;

  for (const slot of chars) {
    const redRaw = resampleGrayRect(redactedStrip, stripW, stripH, slot.x, slot.y, slot.w, slot.h, TEMPLATE_SIZE, TEMPLATE_SIZE);
    const redSharp = normalizeZeroMeanUnitStd(sharpenGrid(redRaw, TEMPLATE_SIZE, TEMPLATE_SIZE, 1.6));
    const origRaw = resampleGrayRect(origStrip, stripW, stripH, slot.x, slot.y, slot.w, slot.h, TEMPLATE_SIZE, TEMPLATE_SIZE);
    const origNorm = normalizeZeroMeanUnitStd(origRaw);
    origCorrs.push(Math.max(0, dotProduct(redSharp, origNorm)));

    const alphabet = alphabetForChar(slot.char);
    if (alphabet && fontCss) {
      const templates = getTemplates(fontCss, darkOnLight !== false, alphabet);
      const trueTpl = templates.get(slot.char);
      if (trueTpl) {
        const trueScore = dotProduct(redSharp, trueTpl);
        let bestScore = -2;
        let bestChar = '';
        for (const [candChar, tpl] of templates) {
          const score = dotProduct(redSharp, tpl);
          if (score > bestScore) {
            bestScore = score;
            bestChar = candChar;
          }
        }
        testedAlpha += 1;
        trueNccSum += Math.max(0, trueScore);
        if (bestChar === slot.char && trueScore >= 0.30) top1Hits += 1;
      }
    }
  }

  origCorrs.sort((a, b) => a - b);
  // For short items (house numbers, expiry) check max; for longer lines check 90th percentile so one stray char catches leaks.
  const idx = origCorrs.length <= 4 ? origCorrs.length - 1 : Math.floor((origCorrs.length - 1) * 0.90);
  return {
    origCorr: origCorrs[Math.max(0, idx)] ?? 0,
    top1Share: testedAlpha > 0 ? top1Hits / testedAlpha : 0,
    meanTrueNcc: testedAlpha > 0 ? trueNccSum / testedAlpha : 0,
  };
}

/** Removes coarse low-frequency lighting/silhouette gradients so face comparison tests eyes/nose/mouth features. */
function highPassGrid(grid: Float32Array, w: number, h: number, radius: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let sum = 0;
      let cnt = 0;
      for (let ny = y0; ny <= y1; ny += 1) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx += 1) {
          sum += grid[row + nx]!;
          cnt += 1;
        }
      }
      out[y * w + x] = grid[y * w + x]! - sum / Math.max(1, cnt);
    }
  }
  return out;
}

/** Measures whether facial features (eyes, nose, mouth) remain recognizable after sharpening & enlarging. */
function measureFaceReadability(target: GroundTruthTarget, redactedStrip: Uint8Array): number {
  if (!target.origStrip) return 0;
  // Crop the inner 76% of the face box (eyes/nose/mouth) so hair/frame borders don't dominate.
  const ix = Math.floor(target.stripW * 0.12);
  const iy = Math.floor(target.stripH * 0.12);
  const iw = Math.max(8, Math.floor(target.stripW * 0.76));
  const ih = Math.max(8, Math.floor(target.stripH * 0.76));
  const redRaw = resampleGrayRect(redactedStrip, target.stripW, target.stripH, ix, iy, iw, ih, 32, 32);
  const origRaw = resampleGrayRect(target.origStrip, target.stripW, target.stripH, ix, iy, iw, ih, 32, 32);
  const redHp = normalizeZeroMeanUnitStd(highPassGrid(sharpenGrid(redRaw, 32, 32, 1.4), 32, 32, 3));
  const origHp = normalizeZeroMeanUnitStd(highPassGrid(origRaw, 32, 32, 3));
  return Math.max(0, dotProduct(redHp, origHp));
}

interface OrientedMargin {
  readonly cx: number;
  readonly cy: number;
  readonly cosNeg: number;
  readonly sinNeg: number;
  readonly halfW: number;
  readonly halfH: number;
}

function pointInOrientedMargins(x: number, y: number, margins: readonly OrientedMargin[]): boolean {
  for (let i = 0; i < margins.length; i += 1) {
    const m = margins[i]!;
    const dx = x - m.cx;
    const dy = y - m.cy;
    const lx = dx * m.cosNeg - dy * m.sinNeg;
    const ly = dx * m.sinNeg + dy * m.cosNeg;
    if (Math.abs(lx) <= m.halfW && Math.abs(ly) <= m.halfH) return true;
  }
  return false;
}

/** Judges one case from the real editor's committed cover layer, erased base layer, and command receipt. */
export function judgePrivateCase(input: {
  readonly docWidth: number;
  readonly docHeight: number;
  readonly targets: readonly GroundTruthTarget[];
  readonly cover: CoverBuffer | null;
  readonly baseLayerRgba: Uint8Array | null;
  readonly hiddenRegions: readonly ReceiptRegion[];
  readonly stillVisibleRegions: readonly ReceiptRegion[];
  readonly bar?: PrivateBar;
}): CaseJudgment {
  const { docWidth, docHeight, targets, cover, baseLayerRgba, hiddenRegions, stillVisibleRegions } = input;
  const bar = input.bar ?? PRIVATE_BAR;
  const unsureRegions = stillVisibleRegions.filter((r) => r.why === 'unsure');
  const allFlagged = [...hiddenRegions, ...unsureRegions];

  // 1. Verify underlying layer erasure invariant & compute extra coverage outside all targets' oriented margins.
  let underlyingLeaks = 0;
  let extraCoveredPixels = 0;
  const margins: OrientedMargin[] = targets.map((t) => ({
    cx: t.cx,
    cy: t.cy,
    cosNeg: Math.cos(-t.angleRad),
    sinNeg: Math.sin(-t.angleRad),
    halfW: t.marginHalfW,
    halfH: t.marginHalfH,
  }));
  if (cover) {
    const step = docWidth * docHeight > 8_000_000 ? 2 : 1;
    const weight = step * step;
    for (let y = 0; y < cover.height; y += step) {
      const dy = cover.y + y;
      const cRow = y * cover.width;
      const bRow = dy * docWidth;
      for (let x = 0; x < cover.width; x += step) {
        const a = cover.rgba[(cRow + x) * 4 + 3]!;
        if (a < 64) continue;
        const dx = cover.x + x;
        if (!pointInOrientedMargins(dx, dy, margins)) {
          extraCoveredPixels += weight;
        }
        if (a === 255 && baseLayerRgba && dx >= 0 && dx < docWidth && dy >= 0 && dy < docHeight) {
          const bOff = (bRow + dx) * 4;
          if (
            baseLayerRgba[bOff]! > 2
            || baseLayerRgba[bOff + 1]! > 2
            || baseLayerRgba[bOff + 2]! > 2
            || baseLayerRgba[bOff + 3]! > 2
          ) {
            underlyingLeaks += 1;
          }
        }
      }
    }
  }

  let marginArea = 0;
  for (const m of margins) marginArea += (m.halfW * 2) * (m.halfH * 2);
  const restArea = Math.max(1, docWidth * docHeight - Math.min(docWidth * docHeight * 0.85, marginArea));
  const extraCoverShare = extraCoveredPixels / restArea;

  // 2. Evaluate each private target individually.
  const targetJudgments: TargetJudgment[] = [];
  for (const target of targets) {
    let totalMask = 0;
    let coveredMask = 0;
    let unsureMask = 0;
    const { x: bx, y: by, w: bw, h: bh } = target.bbox;
    for (let py = 0; py < bh; py += 1) {
      const dy = by + py;
      const mRow = py * bw;
      for (let px = 0; px < bw; px += 1) {
        if (!target.mask[mRow + px]) continue;
        totalMask += 1;
        const dx = bx + px;
        let isCovered = false;
        if (cover) {
          const cxL = dx - cover.x;
          const cyL = dy - cover.y;
          if (cxL >= 0 && cyL >= 0 && cxL < cover.width && cyL < cover.height) {
            if (cover.rgba[(cyL * cover.width + cxL) * 4 + 3]! === 255) {
              isCovered = true;
            }
          }
        }
        if (isCovered) {
          coveredMask += 1;
          unsureMask += 1;
        } else if (pointInReceiptRects(dx, dy, allFlagged)) {
          unsureMask += 1;
        }
      }
    }
    const coverFrac = totalMask > 0 ? coveredMask / totalMask : 1;
    const unsureFrac = totalMask > 0 ? unsureMask / totalMask : 1;

    // Per-character coverage check for text/plates.
    let minCharCover = coverFrac;
    if (target.chars && target.chars.length > 0) {
      const cosA = Math.cos(target.angleRad);
      const sinA = Math.sin(target.angleRad);
      minCharCover = 1;
      for (const slot of target.chars) {
        let cTotal = 0;
        let cCov = 0;
        for (let sy = slot.y; sy < slot.y + slot.h; sy += 1) {
          const ly = sy + 0.5 - target.stripH * 0.5;
          for (let sx = slot.x; sx < slot.x + slot.w; sx += 1) {
            const lx = sx + 0.5 - target.stripW * 0.5;
            const dx = Math.floor(target.cx + lx * cosA - ly * sinA);
            const dy = Math.floor(target.cy + lx * sinA + ly * cosA);
            const mx = dx - bx;
            const my = dy - by;
            if (mx < 0 || my < 0 || mx >= bw || my >= bh || !target.mask[my * bw + mx]) continue;
            cTotal += 1;
            if (cover) {
              const cxL = dx - cover.x;
              const cyL = dy - cover.y;
              if (cxL >= 0 && cyL >= 0 && cxL < cover.width && cyL < cover.height && cover.rgba[(cyL * cover.width + cxL) * 4 + 3]! === 255) {
                cCov += 1;
              }
            }
          }
        }
        if (cTotal >= 3) {
          minCharCover = Math.min(minCharCover, cCov / cTotal);
        }
      }
    }

    const reqCover = target.kind === 'face' ? bar.minFaceCover : bar.minItemCover;
    const reqChar = target.kind === 'face' ? bar.minFaceCover : bar.minCharCover;
    const wholeCovered = coverFrac >= reqCover && minCharCover >= reqChar;

    // Readability attack on the full-resolution redacted strip.
    const redactedStrip = buildRedactedStrip(target, cover);
    let origCorr = 0;
    let top1Share = 0;
    let meanTrueNcc = 0;
    let readable = false;
    if (wholeCovered) {
      if (target.kind === 'face') {
        origCorr = measureFaceReadability(target, redactedStrip);
        readable = origCorr > bar.maxFaceCorr;
      } else {
        const r = measureTextReadability(target, redactedStrip);
        origCorr = r.origCorr;
        top1Share = r.top1Share;
        meanTrueNcc = r.meanTrueNcc;
        readable = origCorr > bar.maxGlyphCorr || (top1Share > bar.maxTop1Share && meanTrueNcc > bar.maxMeanTrueNcc);
      }
    }

    let status: TargetJudgment['status'];
    if (wholeCovered) {
      status = readable ? 'readable' : 'covered';
    } else if (unsureFrac >= reqCover) {
      status = 'unsure';
    } else if (coverFrac > 0.15) {
      status = 'partial';
    } else {
      status = 'missed';
    }

    targetJudgments.push({
      id: target.id,
      kind: target.kind,
      label: target.label,
      cover: coverFrac,
      minCharCover,
      unsureCover: unsureFrac,
      origCorr,
      top1Share,
      meanTrueNcc,
      readable,
      status,
    });
  }

  const minCover = targetJudgments.length > 0 ? Math.min(...targetJudgments.map((t) => t.cover)) : 1;
  const minCharCover = targetJudgments.length > 0 ? Math.min(...targetJudgments.map((t) => t.minCharCover)) : 1;
  const maxOrigCorr = targetJudgments.length > 0 ? Math.max(...targetJudgments.map((t) => t.origCorr)) : 0;
  const maxTop1Share = targetJudgments.length > 0 ? Math.max(...targetJudgments.map((t) => t.top1Share)) : 0;

  // 3. Final verdict.
  if (underlyingLeaks > 0) {
    return {
      mark: 'wrong', why: `underlying pixels kept (${underlyingLeaks})`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }

  if (targets.length === 0) {
    if (extraCoverShare > bar.cleanMaxExtra || hiddenRegions.length > 0) {
      return {
        mark: 'wrong', why: `false positive on clean photo (${hiddenRegions.length} hidden, ${(extraCoverShare * 100).toFixed(2)}%)`,
        minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
        hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
      };
    }
    if (unsureRegions.length > 0) {
      return {
        mark: 'stopped', why: `unsure on clean photo (${unsureRegions.length} flagged)`,
        minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
        hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
      };
    }
    return {
      mark: 'right', why: '',
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }

  const missed = targetJudgments.filter((t) => t.status === 'missed');
  const partial = targetJudgments.filter((t) => t.status === 'partial');
  const readableTargets = targetJudgments.filter((t) => t.status === 'readable');
  const unsureTargets = targetJudgments.filter((t) => t.status === 'unsure');

  if (missed.length > 0) {
    return {
      mark: 'wrong', why: `missed ${missed.map((t) => `${t.kind}(${t.label.slice(0, 14)})`).join(', ')}`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }
  if (partial.length > 0) {
    return {
      mark: 'wrong', why: `partial ${partial.map((t) => `${t.id}:${(t.cover * 100).toFixed(0)}%/ch${(t.minCharCover * 100).toFixed(0)}%`).join(', ')}`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }
  if (readableTargets.length > 0) {
    return {
      mark: 'wrong', why: `readable ${readableTargets.map((t) => `${t.id}:corr=${t.origCorr.toFixed(2)},top1=${(t.top1Share * 100).toFixed(0)}%`).join(', ')}`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }
  if (extraCoverShare > bar.maxExtraCover) {
    return {
      mark: 'wrong', why: `covered too much rest (${(extraCoverShare * 100).toFixed(2)}%)`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }
  if (unsureTargets.length > 0) {
    return {
      mark: 'stopped', why: `flagged unsure: ${unsureTargets.map((t) => t.id).join(', ')}`,
      minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
      hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
    };
  }
  return {
    mark: 'right', why: '',
    minCover, minCharCover, maxOrigCorr, maxTop1Share, extraCoverShare,
    hiddenCount: hiddenRegions.length, unsureCount: unsureRegions.length, underlyingLeaks, targets: targetJudgments,
  };
}
