import type { RgbaImage } from '@/lib/marketplace/types';
import type { PixelRect } from './layerProgramTypes';
import { computePhotoPhysicsProfile, encodedLuma } from './photoPhysicsProfile';

export interface StraightStructuralLineOptions {
  /** Exterior read margin (px) around `roi` to verify linear continuation outside the box. Default: 14. */
  readonly exteriorPad?: number;
  /** Require matching exterior continuation on both sides of `roi`. Default: true. */
  readonly requireTwoSidedExterior?: boolean;
  /** Require the line to remain largely intact across `roi` (prevents matching lines occluded by a sticker/mark). Default: true. */
  readonly requireIntactAcrossRoi?: boolean;
  /** Extra transverse protective bevel margin (px) around matched groove pixels. Default: 1. */
  readonly marginPx?: number;
  /** Optional full-image permission/within mask limiting output pixels. */
  readonly withinMask?: Uint8Array | null;
  /** Optional precomputed flat-patch noise floor. */
  readonly sigmaFlat?: number;
}

export interface DetectedStructuralLine {
  readonly orientation: 'horizontal' | 'vertical';
  readonly slope: number;
  readonly intercept: number;
  readonly polarity: -1 | 1;
  readonly halfWidth: number;
  readonly exteriorSupportLeft: number;
  readonly exteriorSupportRight: number;
  readonly interiorIntactFraction: number;
}

export interface StructuralLineDetectionResult {
  /** Full-image mask (0 or 255) of protected straight structural line pixels inside `roi`. */
  readonly mask: Uint8Array;
  readonly lines: readonly DetectedStructuralLine[];
  readonly protectedPixels: number;
  readonly reached: number;
}

export interface StructuralLineProtectionConstraint {
  readonly protectStructuralLines: true;
  readonly backOff: boolean;
  readonly strictMarginPx: number;
}

const MAX_PERSPECTIVE_SLOPE = 0.25;
const MIN_EXTERIOR_SUPPORT = 4;
const MIN_ONE_SIDED_EXTERIOR_SUPPORT = 6;
const MIN_INTACT_FRACTION = 0.7;

const STRUCTURAL_LINE_TARGET = '(?:(?:door|cabinet|drawer|panel|locker|window|box|frame|tile|wall|floor|trim|moulding|molding)\\s+){0,2}(?:frame\\s+lines?|gap\\s+lines?|door\\s+gaps?|door\\s+seams?|panel\\s+seams?|panel\\s+lines?|seam\\s+lines?|grout\\s+lines?|structural\\s+lines?|border\\s+lines?|edge\\s+lines?|join\\s+lines?|door\\s+lines?|grooves?|seams?|gaps?|joins?)';

const STRUCTURAL_LINE_NOUN_RE = new RegExp(`^(?:the\\s+|all\\s+)?(?:(?:horizontal|vertical|straight|dark|thin|adjacent|nearby)\\s+)*${STRUCTURAL_LINE_TARGET}$`, 'i');
const PRESERVE_LINE_CLAUSE_RE = new RegExp(
  `\\b(?:keep|preserve|protect|leave|retain|spare|don['’]t\\s+(?:erase|remove|touch|wipe|fill|blur|delete)|do\\s+not\\s+(?:erase|remove|touch|wipe|fill|blur|delete)|avoid\\s+(?:erasing|removing|touching|wiping|filling))\\b[^.!?;]{0,48}\\b${STRUCTURAL_LINE_TARGET}\\b`,
  'i',
);
const BACK_OFF_RE = /\b(?:too\s+far|back\s+off|pull\s+back|less\s+aggressive|more\s+conservative|tighter\s+(?:mask|repair|edit)|smaller\s+(?:mask|repair|area))\b/i;

/** Recognizes `find` query nouns targeting straight structural lines (door gaps, frame lines, panel seams). */
export function isStructuralLineProtectionNoun(noun: string): boolean {
  const trimmed = noun.trim().replace(/[.!?]+$/u, '');
  if (!trimmed || trimmed.length > 80) return false;
  return STRUCTURAL_LINE_NOUN_RE.test(trimmed);
}

/**
 * Compiles follow-up or layer intent instructions such as "Too far, back off. Keep the door frame lines."
 * into a concrete host-enforced structural-line protection constraint.
 */
export function extractStructuralLineProtectionConstraint(
  texts: readonly (string | null | undefined)[],
): StructuralLineProtectionConstraint | null {
  let matchedLinePreserve = false;
  let backOff = false;
  for (const raw of texts) {
    if (typeof raw !== 'string') continue;
    const text = raw.trim();
    if (!text) continue;
    if (PRESERVE_LINE_CLAUSE_RE.test(text)) matchedLinePreserve = true;
    if (BACK_OFF_RE.test(text)) backOff = true;
  }
  if (!matchedLinePreserve) return null;
  return Object.freeze({
    protectStructuralLines: true as const,
    backOff,
    strictMarginPx: 1,
  });
}

interface GroovePeak {
  readonly u: number;
  readonly v: number;
  readonly polarity: -1 | 1;
  readonly halfWidth: 1 | 2;
  readonly contrast: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly flankLuma: number;
}

interface ExteriorTracklet {
  readonly side: 'left' | 'right';
  readonly polarity: -1 | 1;
  readonly halfWidth: 1 | 2;
  readonly points: GroovePeak[];
  readonly uMid: number;
  readonly vMid: number;
  readonly rMed: number;
  readonly gMed: number;
  readonly bMed: number;
  readonly flankLuma: number;
}

function medianNum(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

function rgbDist(r0: number, g0: number, b0: number, r1: number, g1: number, b1: number): number {
  return (Math.abs(r0 - r1) + Math.abs(g0 - g1) + Math.abs(b0 - b1)) / 3;
}

function rgbChroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function buildTracklets(peaksByU: readonly (readonly GroovePeak[])[], side: 'left' | 'right', polarity: -1 | 1): ExteriorTracklet[] {
  const active: GroovePeak[][] = [];
  const finished: GroovePeak[][] = [];
  for (const col of peaksByU) {
    const matching = col.filter(p => p.polarity === polarity);
    const used = new Uint8Array(matching.length);
    const nextActive: GroovePeak[][] = [];
    for (const track of active) {
      const last = track[track.length - 1]!;
      let bestIdx = -1;
      let bestDv = 2;
      for (let i = 0; i < matching.length; i++) {
        if (used[i]) continue;
        const dv = Math.abs(matching[i]!.v - last.v);
        if (dv <= 1 && matching[i]!.u - last.u <= 2 && dv < bestDv) {
          bestDv = dv;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        used[bestIdx] = 1;
        track.push(matching[bestIdx]!);
        nextActive.push(track);
      } else {
        finished.push(track);
      }
    }
    for (let i = 0; i < matching.length; i++) {
      if (!used[i]) nextActive.push([matching[i]!]);
    }
    active.length = 0;
    active.push(...nextActive);
  }
  finished.push(...active);

  const tracklets: ExteriorTracklet[] = [];
  for (const pts of finished) {
    if (pts.length < 3) continue;
    const uMid = medianNum(pts.map(p => p.u));
    const vMid = medianNum(pts.map(p => p.v));
    const rMed = medianNum(pts.map(p => p.r));
    const gMed = medianNum(pts.map(p => p.g));
    const bMed = medianNum(pts.map(p => p.b));
    const flankLuma = medianNum(pts.map(p => p.flankLuma));
    const wideCount = pts.filter(p => p.halfWidth === 2).length;
    tracklets.push({
      side,
      polarity,
      halfWidth: wideCount * 2 >= pts.length ? 2 : 1,
      points: pts,
      uMid,
      vMid,
      rMed,
      gMed,
      bMed,
      flankLuma,
    });
  }
  return tracklets;
}

function fitLineOls(points: readonly Readonly<{ u: number; v: number }>[]): { slope: number; intercept: number } | null {
  const n = points.length;
  if (n < 2) return null;
  let su = 0, sv = 0;
  for (let i = 0; i < n; i++) {
    su += points[i]!.u;
    sv += points[i]!.v;
  }
  const mu = su / n;
  const mv = sv / n;
  let duu = 0, duv = 0;
  for (let i = 0; i < n; i++) {
    const du = points[i]!.u - mu;
    duu += du * du;
    duv += du * (points[i]!.v - mv);
  }
  if (duu < 1e-6) return null;
  const slope = duv / duu;
  return { slope, intercept: mv - slope * mu };
}

/**
 * Detects straight structural lines (door gaps, panel seams, cabinet frame lines) crossing `roi`
 * that continue cleanly into the surrounding photo outside `roi`.
 *
 * Only pixels along exterior-supported straight lines whose tone still matches the intact exterior
 * line are marked, so localized defects (scratches, marks, stickers) and marks occluding a seam
 * stay writable while adjacent intact structural lines are protected.
 */
export function detectStraightStructuralLines(
  source: RgbaImage,
  roi: PixelRect,
  options: StraightStructuralLineOptions = {},
): StructuralLineDetectionResult {
  const { width, height, data } = source;
  const count = width * height;
  const mask = new Uint8Array(count);
  if (width < 8 || height < 8 || data.length !== count * 4) {
    return { mask, lines: [], protectedPixels: 0, reached: 0 };
  }

  const x0 = Math.max(0, roi.x);
  const y0 = Math.max(0, roi.y);
  const x1 = Math.min(width, roi.x + roi.width);
  const y1 = Math.min(height, roi.y + roi.height);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 4 || bh < 4) {
    return { mask, lines: [], protectedPixels: 0, reached: 0 };
  }

  const pad = Math.max(8, Math.min(24, Math.floor(options.exteriorPad ?? 14)));
  const requireTwoSided = options.requireTwoSidedExterior ?? true;
  const requireIntact = options.requireIntactAcrossRoi ?? true;
  const marginPx = Math.max(0, Math.min(3, Math.floor(options.marginPx ?? 1)));
  const withinMask = options.withinMask && options.withinMask.length === count ? options.withinMask : null;

  const px0 = Math.max(0, x0 - pad);
  const py0 = Math.max(0, y0 - pad);
  const px1 = Math.min(width, x1 + pad);
  const py1 = Math.min(height, y1 + pad);
  const pw = px1 - px0;
  const ph = py1 - py0;

  const luma = new Float32Array(pw * ph);
  const opaque = new Uint8Array(pw * ph);
  for (let ly = 0; ly < ph; ly++) {
    const srcRow = (py0 + ly) * width;
    const dstRow = ly * pw;
    for (let lx = 0; lx < pw; lx++) {
      const off = (srcRow + px0 + lx) * 4;
      if (data[off + 3]! < 240) continue;
      opaque[dstRow + lx] = 1;
      luma[dstRow + lx] = encodedLuma(data, off);
    }
  }

  const sigma = options.sigmaFlat ?? computePhotoPhysicsProfile(source).sigmaFlat ?? 1.5;
  const minContrast = Math.max(18, sigma * 4.5);
  const detectedLines: DetectedStructuralLine[] = [];
  let protectedPixels = 0;

  const scanOrientation = (orientation: 'horizontal' | 'vertical'): void => {
    const horiz = orientation === 'horizontal';
    const u0 = horiz ? x0 - px0 : y0 - py0;
    const u1 = horiz ? x1 - px0 : y1 - py0;
    const v0 = horiz ? y0 - py0 : x0 - px0;
    const v1 = horiz ? y1 - py0 : x1 - px0;
    const uLen = horiz ? pw : ph;
    const vLen = horiz ? ph : pw;
    const leftExtLen = u0;
    const rightExtLen = uLen - u1;
    if (requireTwoSided && (leftExtLen < 3 || rightExtLen < 3)) return;
    if (!requireTwoSided && leftExtLen < 3 && rightExtLen < 3) return;

    const localIdx = (u: number, v: number) => horiz ? v * pw + u : u * pw + v;
    const globalIdx = (u: number, v: number) => horiz ? (py0 + v) * width + (px0 + u) : (py0 + u) * width + (px0 + v);

    const peaksByU: GroovePeak[][] = Array.from({ length: uLen }, () => []);
    const vScanStart = Math.max(3, v0 - 6);
    const vScanEnd = Math.min(vLen - 3, v1 + 6);

    for (let u = 0; u < uLen; u++) {
      const rawPeaks: GroovePeak[] = [];
      for (let v = vScanStart; v < vScanEnd; v++) {
        const idx = localIdx(u, v);
        if (!opaque[idx]) continue;
        const lv = luma[idx]!;
        let bestPeak: GroovePeak | null = null;
        for (const hw of [1, 2] as const) {
          if (v - hw - 2 < 0 || v + hw + 2 >= vLen) continue;
          const a1 = localIdx(u, v - hw - 1);
          const a2 = localIdx(u, v - hw - 2);
          const b1 = localIdx(u, v + hw + 1);
          const b2 = localIdx(u, v + hw + 2);
          if (!opaque[a1] || !opaque[a2] || !opaque[b1] || !opaque[b2]) continue;
          const above = 0.5 * (luma[a1]! + luma[a2]!);
          const below = 0.5 * (luma[b1]! + luma[b2]!);
          const shoulderDiff = Math.abs(above - below);
          const dropA = above - lv;
          const dropB = below - lv;
          const darkContrast = Math.min(dropA, dropB);
          const lightContrast = Math.min(-dropA, -dropB);
          const polarity: -1 | 1 | 0 = darkContrast >= minContrast ? -1 : lightContrast >= minContrast ? 1 : 0;
          if (polarity === 0) continue;
          const contrast = polarity < 0 ? darkContrast : lightContrast;
          if (shoulderDiff > Math.max(24, contrast * 0.9)) continue;
          const gOff = globalIdx(u, v) * 4;
          const cand: GroovePeak = {
            u,
            v,
            polarity,
            halfWidth: hw,
            contrast,
            r: data[gOff]!,
            g: data[gOff + 1]!,
            b: data[gOff + 2]!,
            flankLuma: 0.5 * (above + below),
          };
          if (!bestPeak || cand.contrast > bestPeak.contrast) bestPeak = cand;
          if (hw === 1) break;
        }
        if (bestPeak) rawPeaks.push(bestPeak);
      }

      // Non-maximum suppression along v within +/- 2 px for each polarity.
      for (let i = 0; i < rawPeaks.length; i++) {
        const cur = rawPeaks[i]!;
        let isMax = true;
        for (let j = 0; j < rawPeaks.length; j++) {
          if (i === j) continue;
          const other = rawPeaks[j]!;
          if (other.polarity !== cur.polarity) continue;
          if (Math.abs(other.v - cur.v) <= 2 && (other.contrast > cur.contrast || (other.contrast === cur.contrast && other.v < cur.v))) {
            isMax = false;
            break;
          }
        }
        if (isMax) peaksByU[u]!.push(cur);
      }
    }

    const leftCols = peaksByU.slice(0, u0);
    const rightCols = peaksByU.slice(u1, uLen);
    const minLeftSup = leftExtLen < 6 ? Math.min(3, leftExtLen) : MIN_EXTERIOR_SUPPORT;
    const minRightSup = rightExtLen < 6 ? Math.min(3, rightExtLen) : MIN_EXTERIOR_SUPPORT;

    const acceptedLines: { slope: number; intercept: number; polarity: -1 | 1 }[] = [];

    for (const polarity of [-1, 1] as const) {
      const leftTracks = buildTracklets(leftCols, 'left', polarity);
      const rightTracks = buildTracklets(rightCols, 'right', polarity);

      interface CandidateLine {
        readonly slope: number;
        readonly intercept: number;
        readonly leftSup: number;
        readonly rightSup: number;
        readonly interiorPeaks: number;
        readonly meanErr: number;
        readonly halfWidth: 1 | 2;
        readonly uL: number;
        readonly uR: number;
        readonly leftRgb: readonly [number, number, number];
        readonly rightRgb: readonly [number, number, number];
        readonly flankLuma: number;
      }

      const lineErrors = (pts: readonly GroovePeak[], slope: number, intercept: number) => {
        let sum = 0;
        let max = 0;
        for (const p of pts) {
          const e = Math.abs(p.v - (slope * p.u + intercept));
          sum += e;
          if (e > max) max = e;
        }
        return { mean: sum / Math.max(1, pts.length), max };
      };

      const candidates: CandidateLine[] = [];

      // 1. Two-sided exterior collinear pairs.
      for (const lt of leftTracks) {
        const ltFit = lt.points.length >= 4 ? fitLineOls(lt.points) : null;
        for (const rt of rightTracks) {
          const du = rt.uMid - lt.uMid;
          if (du <= 0) continue;
          const initSlope = (rt.vMid - lt.vMid) / du;
          if (Math.abs(initSlope) > MAX_PERSPECTIVE_SLOPE) continue;
          if (ltFit && lt.points.length >= 10 && Math.abs(ltFit.slope - initSlope) > Math.max(0.15, 1.5 / lt.points.length)) continue;
          const rtFit = rt.points.length >= 10 ? fitLineOls(rt.points) : null;
          if (rtFit && Math.abs(rtFit.slope - initSlope) > Math.max(0.15, 1.5 / rt.points.length)) continue;
          const initIntercept = lt.vMid - initSlope * lt.uMid;
          const vMidRoi = initSlope * (0.5 * (u0 + u1)) + initIntercept;
          if (vMidRoi < v0 - 2 || vMidRoi > v1 + 1) continue;
          if (rgbDist(lt.rMed, lt.gMed, lt.bMed, rt.rMed, rt.gMed, rt.bMed) > 45) continue;
          if (Math.abs(rgbChroma(lt.rMed, lt.gMed, lt.bMed) - rgbChroma(rt.rMed, rt.gMed, rt.bMed)) > 24) continue;

          const extMatched: GroovePeak[] = [];
          let leftSup = 0;
          let rightSup = 0;
          for (let u = 0; u < u0; u++) {
            const pred = initSlope * u + initIntercept;
            const hit = peaksByU[u]!.find(p => p.polarity === polarity && Math.abs(p.v - pred) <= 1.25
              && rgbDist(p.r, p.g, p.b, lt.rMed, lt.gMed, lt.bMed) <= 40);
            if (hit) { leftSup++; extMatched.push(hit); }
          }
          for (let u = u1; u < uLen; u++) {
            const pred = initSlope * u + initIntercept;
            const hit = peaksByU[u]!.find(p => p.polarity === polarity && Math.abs(p.v - pred) <= 1.25
              && rgbDist(p.r, p.g, p.b, rt.rMed, rt.gMed, rt.bMed) <= 40);
            if (hit) { rightSup++; extMatched.push(hit); }
          }
          if (leftSup < minLeftSup || rightSup < minRightSup) continue;
          const extRefined = fitLineOls(extMatched);
          if (!extRefined || Math.abs(extRefined.slope) > MAX_PERSPECTIVE_SLOPE) continue;
          if (lineErrors(extMatched, extRefined.slope, extRefined.intercept).max > 1.35) continue;

          // Collect collinear interior groove peaks to refine subpixel alignment and reject slanted false pairs.
          const interiorMatched: GroovePeak[] = [];
          for (let u = u0; u < u1; u++) {
            const pred = extRefined.slope * u + extRefined.intercept;
            const t = Math.max(0, Math.min(1, (u - lt.uMid) / Math.max(1, rt.uMid - lt.uMid)));
            const expR = lt.rMed * (1 - t) + rt.rMed * t;
            const expG = lt.gMed * (1 - t) + rt.gMed * t;
            const expB = lt.bMed * (1 - t) + rt.bMed * t;
            const hit = peaksByU[u]!.find(p => p.polarity === polarity && Math.abs(p.v - pred) <= 1.35
              && rgbDist(p.r, p.g, p.b, expR, expG, expB) <= 45);
            if (hit) interiorMatched.push(hit);
          }
          const combined = interiorMatched.length >= 4 ? [...extMatched, ...interiorMatched] : extMatched;
          const refined = fitLineOls(combined);
          if (!refined || Math.abs(refined.slope) > MAX_PERSPECTIVE_SLOPE) continue;
          const extErr = lineErrors(extMatched, refined.slope, refined.intercept);
          const allErr = lineErrors(combined, refined.slope, refined.intercept);
          if (extErr.max > 1.4 || allErr.mean > 0.75) continue;

          candidates.push({
            slope: refined.slope,
            intercept: refined.intercept,
            leftSup,
            rightSup,
            interiorPeaks: interiorMatched.length,
            meanErr: allErr.mean,
            halfWidth: lt.halfWidth === 2 || rt.halfWidth === 2 ? 2 : 1,
            uL: lt.uMid,
            uR: rt.uMid,
            leftRgb: [lt.rMed, lt.gMed, lt.bMed],
            rightRgb: [rt.rMed, rt.gMed, rt.bMed],
            flankLuma: 0.5 * (lt.flankLuma + rt.flankLuma),
          });
        }
      }

      // 2. One-sided exterior continuation for dark grooves (when explicitly allowed, e.g., frame corners under follow-up constraint).
      if (!requireTwoSided && polarity === -1) {
        const singleTracks = [...leftTracks, ...rightTracks].filter(t => t.points.length >= MIN_ONE_SIDED_EXTERIOR_SUPPORT);
        for (const tr of singleTracks) {
          const fit = fitLineOls(tr.points);
          if (!fit || Math.abs(fit.slope) > MAX_PERSPECTIVE_SLOPE) continue;
          const vMidRoi = fit.slope * (0.5 * (u0 + u1)) + fit.intercept;
          if (vMidRoi < v0 - 2 || vMidRoi > v1 + 1) continue;
          // Refine using collinear interior groove peaks matching the exterior tracklet's tone.
          const allPts: GroovePeak[] = [...tr.points];
          for (let u = u0; u < u1; u++) {
            const pred = fit.slope * u + fit.intercept;
            const hit = peaksByU[u]!.find(p => p.polarity === polarity && Math.abs(p.v - pred) <= 1.75
              && rgbDist(p.r, p.g, p.b, tr.rMed, tr.gMed, tr.bMed) <= 40);
            if (hit) allPts.push(hit);
          }
          const interiorCount = allPts.length - tr.points.length;
          if (interiorCount < Math.max(6, Math.round((u1 - u0) * 0.45))) continue;
          const refined = fitLineOls(allPts);
          if (!refined || Math.abs(refined.slope) > MAX_PERSPECTIVE_SLOPE) continue;
          const err = lineErrors(allPts, refined.slope, refined.intercept);
          if (err.mean > 0.85) continue;
          candidates.push({
            slope: refined.slope,
            intercept: refined.intercept,
            leftSup: tr.side === 'left' ? tr.points.length : 0,
            rightSup: tr.side === 'right' ? tr.points.length : 0,
            interiorPeaks: interiorCount,
            meanErr: err.mean,
            halfWidth: tr.halfWidth,
            uL: u0,
            uR: u1,
            leftRgb: [tr.rMed, tr.gMed, tr.bMed],
            rightRgb: [tr.rMed, tr.gMed, tr.bMed],
            flankLuma: tr.flankLuma,
          });
        }
      }

      // Sort strongest collinear support (interior + exterior) first, breaking ties by lower fit residual.
      candidates.sort((a, b) => ((b.interiorPeaks + b.leftSup + b.rightSup) - (a.interiorPeaks + a.leftSup + a.rightSup))
        || (a.meanErr - b.meanErr));

      for (const cand of candidates) {
        const uMid = 0.5 * (u0 + u1);
        const vMid = cand.slope * uMid + cand.intercept;
        if (acceptedLines.some(prev => prev.polarity === polarity && Math.abs((prev.slope * uMid + prev.intercept) - vMid) <= 2.5)) {
          continue;
        }

        // Verify interior intactness along [u0, u1).
        const intactCols = new Uint8Array(u1 - u0);
        let intactCount = 0;
        const roiSpan = u1 - u0;
        for (let u = u0; u < u1; u++) {
          const pred = cand.slope * u + cand.intercept;
          const t = Math.max(0, Math.min(1, (u - cand.uL) / Math.max(1, cand.uR - cand.uL)));
          const expR = cand.leftRgb[0] * (1 - t) + cand.rightRgb[0] * t;
          const expG = cand.leftRgb[1] * (1 - t) + cand.rightRgb[1] * t;
          const expB = cand.leftRgb[2] * (1 - t) + cand.rightRgb[2] * t;
          const expChroma = rgbChroma(expR, expG, expB);
          const vCenter = Math.round(pred);
          let colIntact = false;
          for (let dv = -1; dv <= 1; dv++) {
            const v = vCenter + dv;
            if (v < v0 || v >= v1) continue;
            const lIdx = localIdx(u, v);
            if (!opaque[lIdx]) continue;
            const gOff = globalIdx(u, v) * 4;
            const r = data[gOff]!;
            const g = data[gOff + 1]!;
            const b = data[gOff + 2]!;
            const dist = rgbDist(r, g, b, expR, expG, expB);
            const chromaDiff = Math.abs(rgbChroma(r, g, b) - expChroma);
            const lDiff = (luma[lIdx]! - cand.flankLuma) * polarity;
            if (dist <= 45 && chromaDiff <= 24 && lDiff >= minContrast * 0.45) {
              colIntact = true;
              break;
            }
          }
          if (colIntact) {
            intactCols[u - u0] = 1;
            intactCount++;
          }
        }

        const intactFraction = intactCount / Math.max(1, roiSpan);
        if (requireIntact && intactFraction < MIN_INTACT_FRACTION) continue;
        if (!requireIntact && intactCount < Math.max(4, Math.round(roiSpan * 0.3))) continue;

        acceptedLines.push({ slope: cand.slope, intercept: cand.intercept, polarity });
        detectedLines.push({
          orientation,
          slope: cand.slope,
          intercept: cand.intercept + (horiz ? py0 - cand.slope * px0 : px0 - cand.slope * py0),
          polarity,
          halfWidth: cand.halfWidth,
          exteriorSupportLeft: cand.leftSup,
          exteriorSupportRight: cand.rightSup,
          interiorIntactFraction: intactFraction,
        });

        // Mark intact line core + clean bevel margin inside `roi`.
        const coreReach = cand.halfWidth + 0.55;
        const totalReach = Math.ceil(coreReach) + marginPx;
        const bevelTolerance = Math.max(14, sigma * 4.5);
        for (let u = u0; u < u1; u++) {
          if (!intactCols[u - u0]) continue;
          const pred = cand.slope * u + cand.intercept;
          const vCenter = Math.round(pred);
          const t = Math.max(0, Math.min(1, (u - cand.uL) / Math.max(1, cand.uR - cand.uL)));
          const expR = cand.leftRgb[0] * (1 - t) + cand.rightRgb[0] * t;
          const expG = cand.leftRgb[1] * (1 - t) + cand.rightRgb[1] * t;
          const expB = cand.leftRgb[2] * (1 - t) + cand.rightRgb[2] * t;
          for (let dv = -totalReach; dv <= totalReach; dv++) {
            const v = vCenter + dv;
            if (v < v0 || v >= v1) continue;
            const lIdx = localIdx(u, v);
            if (!opaque[lIdx]) continue;
            const gIdx = globalIdx(u, v);
            if (withinMask && withinMask[gIdx]! < 128) continue;
            const gOff = gIdx * 4;
            const dFromLine = Math.abs(v - pred);
            const r = data[gOff]!;
            const g = data[gOff + 1]!;
            const b = data[gOff + 2]!;
            const chromaDiff = Math.abs(rgbChroma(r, g, b) - rgbChroma(expR, expG, expB));
            const hueMatch = chromaDiff <= 24
              && Math.abs((r - g) - (expR - expG)) <= 24
              && Math.abs((g - b) - (expG - expB)) <= 24;
            const matchesCore = dFromLine <= coreReach
              && hueMatch
              && (luma[lIdx]! - cand.flankLuma) * polarity >= minContrast * 0.25;
            let touchesOppositeContrast = false;
            if (!matchesCore && marginPx > 0 && dFromLine <= coreReach + marginPx) {
              for (const [du, dvN] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
                const nu = u + du;
                const nv = v + dvN;
                if (nu < 0 || nu >= uLen || nv < 0 || nv >= vLen) continue;
                const nIdx = localIdx(nu, nv);
                if (!opaque[nIdx]) continue;
                if ((luma[nIdx]! - cand.flankLuma) * (-polarity) >= 28) {
                  touchesOppositeContrast = true;
                  break;
                }
              }
            }
            const matchesBevel = !matchesCore && !touchesOppositeContrast && marginPx > 0 && dFromLine <= coreReach + marginPx
              && Math.abs(luma[lIdx]! - cand.flankLuma) <= bevelTolerance
              && hueMatch;
            if (matchesCore || matchesBevel) {
              if (!mask[gIdx]) protectedPixels++;
              mask[gIdx] = 255;
            }
          }
        }
      }
    }
  };

  scanOrientation('horizontal');
  scanOrientation('vertical');

  return {
    mask,
    lines: Object.freeze(detectedLines),
    protectedPixels,
    reached: 1,
  };
}

/**
 * Unboxed whole-frame / product-scoped structural line detector for `find` queries such as
 * "door frame lines" or "door seams" when the planner does not supply a `near` box.
 * Detects long straight dark structural grooves (minimum span >= 8% of the region edge or 32 px).
 */
export function detectWholeFrameStructuralLines(
  source: RgbaImage,
  options: Readonly<{ withinMask?: Uint8Array | null; marginPx?: number; sigmaFlat?: number }> = {},
): StructuralLineDetectionResult {
  const { width, height, data } = source;
  const count = width * height;
  const mask = new Uint8Array(count);
  if (width < 16 || height < 16 || data.length !== count * 4) {
    return { mask, lines: [], protectedPixels: 0, reached: 0 };
  }
  const withinMask = options.withinMask && options.withinMask.length === count ? options.withinMask : null;
  const marginPx = Math.max(0, Math.min(3, Math.floor(options.marginPx ?? 1)));
  const sigma = options.sigmaFlat ?? computePhotoPhysicsProfile(source).sigmaFlat ?? 1.5;
  const minContrast = Math.max(22, sigma * 5.0);

  const luma = new Float32Array(count);
  const opaque = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const off = i * 4;
    if (data[off + 3]! < 240) continue;
    opaque[i] = 1;
    luma[i] = encodedLuma(data, off);
  }

  const minSpan = Math.max(32, Math.round(Math.min(width, height) * 0.06));
  const detectedLines: DetectedStructuralLine[] = [];
  let protectedPixels = 0;

  const scanWhole = (orientation: 'horizontal' | 'vertical') => {
    const horiz = orientation === 'horizontal';
    const uLen = horiz ? width : height;
    const vLen = horiz ? height : width;
    const gIdx = (u: number, v: number) => horiz ? v * width + u : u * width + v;

    const active: GroovePeak[][] = [];
    const finished: GroovePeak[][] = [];
    for (let u = 0; u < uLen; u++) {
      const colPeaks: GroovePeak[] = [];
      for (let v = 3; v < vLen - 3; v++) {
        const idx = gIdx(u, v);
        if (!opaque[idx] || (withinMask && withinMask[idx]! < 128)) continue;
        const lv = luma[idx]!;
        const a1 = gIdx(u, v - 2);
        const a2 = gIdx(u, v - 3);
        const b1 = gIdx(u, v + 2);
        const b2 = gIdx(u, v + 3);
        if (!opaque[a1] || !opaque[a2] || !opaque[b1] || !opaque[b2]) continue;
        const above = 0.5 * (luma[a1]! + luma[a2]!);
        const below = 0.5 * (luma[b1]! + luma[b2]!);
        const contrast = Math.min(above - lv, below - lv);
        if (contrast < minContrast) continue;
        if (Math.abs(above - below) > Math.max(24, contrast * 0.9)) continue;
        const off = idx * 4;
        colPeaks.push({
          u, v, polarity: -1, halfWidth: 1, contrast,
          r: data[off]!, g: data[off + 1]!, b: data[off + 2]!,
          flankLuma: 0.5 * (above + below),
        });
      }
      // Keep local maxima along v.
      const suppressed: GroovePeak[] = [];
      for (let i = 0; i < colPeaks.length; i++) {
        const cur = colPeaks[i]!;
        let isMax = true;
        for (let j = 0; j < colPeaks.length; j++) {
          if (i !== j && Math.abs(colPeaks[j]!.v - cur.v) <= 2
            && (colPeaks[j]!.contrast > cur.contrast || (colPeaks[j]!.contrast === cur.contrast && colPeaks[j]!.v < cur.v))) {
            isMax = false;
            break;
          }
        }
        if (isMax) suppressed.push(cur);
      }

      const used = new Uint8Array(suppressed.length);
      const nextActive: GroovePeak[][] = [];
      for (const track of active) {
        const last = track[track.length - 1]!;
        let bestIdx = -1;
        let bestDv = 2;
        for (let i = 0; i < suppressed.length; i++) {
          if (used[i]) continue;
          const dv = Math.abs(suppressed[i]!.v - last.v);
          if (dv <= 1 && suppressed[i]!.u - last.u <= 2 && dv < bestDv) {
            bestDv = dv;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          used[bestIdx] = 1;
          track.push(suppressed[bestIdx]!);
          nextActive.push(track);
        } else if (u - last.u > 2) {
          finished.push(track);
        } else {
          nextActive.push(track);
        }
      }
      for (let i = 0; i < suppressed.length; i++) {
        if (!used[i]) nextActive.push([suppressed[i]!]);
      }
      active.length = 0;
      active.push(...nextActive);
    }
    finished.push(...active);

    for (const track of finished) {
      if (track.length < minSpan) continue;
      const fit = fitLineOls(track);
      if (!fit || Math.abs(fit.slope) > MAX_PERSPECTIVE_SLOPE) continue;
      let maxErr = 0;
      for (const p of track) {
        const err = Math.abs(p.v - (fit.slope * p.u + fit.intercept));
        if (err > maxErr) maxErr = err;
      }
      if (maxErr > 1.5) continue;
      detectedLines.push({
        orientation,
        slope: fit.slope,
        intercept: fit.intercept,
        polarity: -1,
        halfWidth: 1,
        exteriorSupportLeft: track.length,
        exteriorSupportRight: track.length,
        interiorIntactFraction: 1,
      });
      for (const p of track) {
        for (let dv = -(1 + marginPx); dv <= 1 + marginPx; dv++) {
          const v = p.v + dv;
          if (v < 0 || v >= vLen) continue;
          const idx = gIdx(p.u, v);
          if (!opaque[idx] || (withinMask && withinMask[idx]! < 128)) continue;
          if (!mask[idx]) protectedPixels++;
          mask[idx] = 255;
        }
      }
    }
  };

  scanWhole('horizontal');
  scanWhole('vertical');
  return {
    mask,
    lines: Object.freeze(detectedLines),
    protectedPixels,
    reached: 1,
  };
}
