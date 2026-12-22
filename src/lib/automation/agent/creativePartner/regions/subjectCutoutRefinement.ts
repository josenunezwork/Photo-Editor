import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { srgbToLinearChannel } from '@/lib/color/color';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { bracketDiamond } from '@/lib/automation/generalImage/perceptualBracket';
import { measureSubjectCutoutQuality, subjectCutoutNeedsEdgeCheck } from './subjectCutoutQuality';
import { subjectCutoutGrid, type SubjectCutoutGrid } from './subjectCutoutGrid';

export { subjectCutoutGrid, type SubjectCutoutGrid };

let cachedLinear: Float32Array | null = null;
let cachedRangeWeights: Float32Array | null = null;
let cachedSpatialWeights: Float32Array | null = null;

function ensureTables(): { linear: Float32Array; rangeWeights: Float32Array; spatialWeights: Float32Array } {
  if (!cachedLinear) {
    cachedLinear = new Float32Array(256);
    for (let i = 0; i < 256; i += 1) cachedLinear[i] = srgbToLinearChannel(i / 255);
  }
  if (!cachedRangeWeights) {
    cachedRangeWeights = new Float32Array(6100);
    for (let i = 0; i < 6100; i += 1) cachedRangeWeights[i] = Math.exp(-i * 32 / (2 * 40 * 40));
  }
  if (!cachedSpatialWeights) {
    cachedSpatialWeights = new Float32Array(33);
    for (let i = 0; i < 33; i += 1) cachedSpatialWeights[i] = Math.exp(-i / 3);
  }
  return { linear: cachedLinear, rangeWeights: cachedRangeWeights, spatialWeights: cachedSpatialWeights };
}

/** Photo-guided enlargement of the portrait grid; exact interiors keep blur sampling honest. */
export interface SubjectCutoutImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/**
 * Optional full-size coverage kept where the photo is flat (Refine Edge passes the selection itself).
 * Without colour variation the refiner can only blur its seed, so each pixel blends from this coverage
 * (stencil flat: every cell within 6 sRGB levels of the pixel) to the refined, feathered alpha (some cell
 * 20 levels away or more), by `heldEvidenceWeight`.
 *
 * On a coarse grid it also says which side each cell is on. The feathered seed alone cannot: at a wide radius
 * a solid subject's own cells read as part background, and the subject is cut out of its own selection. So
 * where the stencil touches the selection, its cells are labelled by this coverage and trusted by how far the
 * seed is from an even split, and a stencil wholly inside stays as selected. The labels fade out by 2 px cells
 * (`heldSideWeight`), where a stencil can lie wholly within a soft edge. A pixel whose colours name no line
 * keeps this coverage instead of the seed blur; on the fine cells only if its surroundings share its colour,
 * or a soft edge would harden.
 */
export type SubjectCutoutRefineGrid = SubjectCutoutGrid & { readonly hardCoverage?: Uint8Array };

/** Integer twin of the GPU pass: 0 at a squared sRGB distance of 36 or less, 255 at 400 or more. */
export function heldEvidenceWeight(maxDistance2: number): number {
  return Math.min(255, Math.max(0, Math.floor(((maxDistance2 - 36) * 255 + 182) / 364)));
}

/** How far held coverage labels the grid cells: 0 at 2 px cells, 1 from 3 px. */
function heldSideWeight(cellPx: number): number {
  return Math.max(0, Math.min(1, cellPx - 2));
}

/**
 * The model exposes a thresholded full-size mask; recover its cell centers before interpolation.
 * Keep `edgeBracket` false by default: enabling it broadly degrades partial-alpha composite rims,
 * so only native CPU batch exports opt in because they retain the exact matte.
 */
export function refineSubjectCutout(
  source: SubjectCutoutImage, alpha: Uint8Array, grid: SubjectCutoutRefineGrid = subjectCutoutGrid(source.width, source.height), edgeBracket = false,
): Uint8Array {
  const { width, height, rgba } = source;
  const hard = grid.hardCoverage ?? null;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || rgba.length !== width * height * 4 || !Number.isSafeInteger(grid.width) || !Number.isSafeInteger(grid.height)
    || grid.width < 1 || grid.height < 1 || grid.width > width || grid.height > height
    || (alpha.length !== width * height && alpha.length !== grid.width * grid.height)
    || (hard !== null && hard.length !== width * height)) throw new Error('Invalid subject refinement input');
  if (grid.width === width && grid.height === height) return alpha.slice();

  const { linear, rangeWeights, spatialWeights } = ensureTables();
  const gw = grid.width, gh = grid.height;
  const coarse = new Uint8Array(gw * gh);
  const colors = new Uint8Array(coarse.length * 3);
  const coarseLinear = new Float32Array(coarse.length * 3);
  const sideWeight = hard ? heldSideWeight(width / gw) : 0;
  const hardCells = hard && sideWeight > 0 ? new Uint8Array(coarse.length) : null;
  const fromCoarse = alpha.length === coarse.length;
  const subStepX = width >= gw * 12 && height >= gh * 12 ? Math.max(1, Math.floor(width / (gw * 5))) : 0;
  const subStepY = subStepX > 0 ? Math.max(1, Math.floor(height / (gh * 5))) : 0;
  for (let y = 0; y < gh; y += 1) {
    const cyPx = Math.min(height - 1, Math.floor((y + 0.5) * height / gh));
    const py = cyPx * width;
    for (let x = 0; x < gw; x += 1) {
      const index = y * gw + x;
      const cxPx = Math.min(width - 1, Math.floor((x + 0.5) * width / gw));
      const pixel = py + cxPx;
      coarse[index] = alpha[fromCoarse ? index : pixel]!;
      if (hard && hardCells) hardCells[index] = hard[pixel]!;
      const c3 = index * 3;
      let r: number, g: number, b: number;
      if (subStepX > 0) {
        let sr = 0, sg = 0, sb = 0;
        for (let syOff = -1; syOff <= 1; syOff += 1) {
          const sy = Math.max(0, Math.min(height - 1, cyPx + syOff * subStepY)) * width;
          for (let sxOff = -1; sxOff <= 1; sxOff += 1) {
            const sx = Math.max(0, Math.min(width - 1, cxPx + sxOff * subStepX));
            const sp4 = (sy + sx) * 4;
            sr += rgba[sp4]!; sg += rgba[sp4 + 1]!; sb += rgba[sp4 + 2]!;
          }
        }
        r = Math.floor((sr + 4) / 9);
        g = Math.floor((sg + 4) / 9);
        b = Math.floor((sb + 4) / 9);
      } else {
        const p4 = pixel * 4;
        r = rgba[p4]!; g = rgba[p4 + 1]!; b = rgba[p4 + 2]!;
      }
      colors[c3] = r; colors[c3 + 1] = g; colors[c3 + 2] = b;
      coarseLinear[c3] = linear[r]!; coarseLinear[c3 + 1] = linear[g]!; coarseLinear[c3 + 2] = linear[b]!;
    }
  }

  // Precompute horizontal coordinate tables and group columns by coarse x0 so uniform interior runs skip per-pixel work.
  const scaleX = gw / width, scaleY = gh / height;
  const gxTable = new Float64Array(width);
  const fxTable = new Float64Array(width);
  const x0Table = new Int32Array(width);
  const x1Table = new Int32Array(width);
  const spanStarts: number[] = [];
  const spanEnds: number[] = [];
  const spanX0: number[] = [];
  const spanX1: number[] = [];
  for (let x = 0; x < width; x += 1) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) * scaleX - 0.5));
    const x0 = Math.floor(gx), x1 = Math.min(gw - 1, x0 + 1);
    gxTable[x] = gx; fxTable[x] = gx - x0; x0Table[x] = x0; x1Table[x] = x1;
    if (spanStarts.length === 0 || spanX0[spanX0.length - 1] !== x0 || spanX1[spanX1.length - 1] !== x1) {
      if (spanStarts.length > 0) spanEnds.push(x);
      spanStarts.push(x); spanX0.push(x0); spanX1.push(x1);
    }
  }
  if (spanStarts.length > 0) spanEnds.push(width);
  const spanCount = spanStarts.length;

  const output = new Uint8Array(width * height);
  // Per-pixel weight of the refined alpha against `hard` (0 = keep `hard`, 255 = refined); see heldEvidenceWeight.
  const held = hard ? new Uint8Array(width * height) : null;
  let edgeReference: Uint8Array | null = null;
  const minContrast = (20 / 255) ** 2;
  // Foreground fraction and trust of each cell in the colour model: from the seed, or from the held side.
  const seedLabels = new Float64Array(coarse.length), seedTrust = new Float64Array(coarse.length).fill(1);
  for (let i = 0; i < coarse.length; i += 1) seedLabels[i] = coarse[i]! / 255;
  const sideLabels = hardCells ? new Float64Array(coarse.length) : seedLabels;
  const sideTrust = hardCells ? new Float64Array(coarse.length) : seedTrust;
  if (hardCells) for (let i = 0; i < coarse.length; i += 1) {
    sideLabels[i] = seedLabels[i]! + (hardCells[i]! / 255 - seedLabels[i]!) * sideWeight;
    sideTrust[i] = 1 + (Math.max(0.05, Math.abs(coarse[i]! * 2 - 255) / 255) - 1) * sideWeight;
  }
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    const row0 = y0 * gw, row1 = y1 * gw;
    const yyMin = Math.max(0, y0 - 2), yyMax = Math.min(gh - 1, y0 + 2);
    const dstRow = y * width;

    for (let s = 0; s < spanCount; s += 1) {
      const startX = spanStarts[s]!, endX = spanEnds[s]!;
      const x0 = spanX0[s]!, x1 = spanX1[s]!;
      const c00 = coarse[row0 + x0]!, c01 = coarse[row0 + x1]!;
      const c10 = coarse[row1 + x0]!, c11 = coarse[row1 + x1]!;
      const xxMin = Math.max(0, x0 - 2), xxMax = Math.min(gw - 1, x0 + 2);
      let stencilAllZero = true;
      let stencilAllOpaque = true;
      for (let yy = yyMin; yy <= yyMax; yy += 1) {
        const sRow = yy * gw;
        for (let xx = xxMin; xx <= xxMax; xx += 1) {
          const cv = coarse[sRow + xx]!;
          if (cv !== 0) stencilAllZero = false;
          if (cv !== 255) stencilAllOpaque = false;
        }
        if (!stencilAllZero && !stencilAllOpaque) break;
      }
      if (stencilAllZero) continue;
      if (stencilAllOpaque) {
        output.fill(255, dstRow + startX, dstRow + endX);
        continue;
      }

      let labels = seedLabels, cellTrust = seedTrust, heldStencil = false, allInside = false;
      if (hard && hardCells) {
        allInside = true;
        for (let yy = yyMin; yy <= yyMax; yy += 1) {
          for (let xx = xxMin; xx <= xxMax; xx += 1) {
            const cell = hardCells[yy * gw + xx]!;
            if (cell !== 0) heldStencil = true;
            if (cell !== 255) allInside = false;
          }
        }
        if (allInside && sideWeight === 1) {
          output.set(hard.subarray(dstRow + startX, dstRow + endX), dstRow + startX);
          continue;
        }
        // Beyond the selection's reach the seed still labels the cells, so strands keep refining.
        if (heldStencil) { labels = sideLabels; cellTrust = sideTrust; }
      }

      for (let x = startX; x < endX; x += 1) {
        const fx = fxTable[x]!;
        const top = c00 * (1 - fx) + c01 * fx;
        const bottom = c10 * (1 - fx) + c11 * fx;
        const smooth = top * (1 - fy) + bottom * fy;
        const index = dstRow + x;
        const gx = gxTable[x]!;
        const pixel = index * 4, red = rgba[pixel]!, green = rgba[pixel + 1]!, blue = rgba[pixel + 2]!;
        let bSpaceW = 0, bSpaceR = 0, bSpaceG = 0, bSpaceB = 0;
        for (let yy = yyMin; yy <= yyMax; yy += 1) {
          const dy2 = (yy - gy) * (yy - gy);
          const sRow = yy * gw;
          for (let xx = xxMin; xx <= xxMax; xx += 1) {
            const sample = sRow + xx;
            const bgFrac = (1 - labels[sample]!) * cellTrust[sample]!;
            if (bgFrac <= 0) continue;
            const spatial = (xx - gx) * (xx - gx) + dy2;
            const sw = spatialWeights[Math.min(32, Math.round(spatial * 2))]! * bgFrac;
            const c3 = sample * 3;
            bSpaceW += sw;
            bSpaceR += sw * coarseLinear[c3]!;
            bSpaceG += sw * coarseLinear[c3 + 1]!;
            bSpaceB += sw * coarseLinear[c3 + 2]!;
          }
        }
        const hasBgRef = bSpaceW > 0.00001;
        const refBgR = hasBgRef ? bSpaceR / bSpaceW : 0;
        const refBgG = hasBgRef ? bSpaceG / bSpaceW : 0;
        const refBgB = hasBgRef ? bSpaceB / bSpaceW : 0;

        let spatialTotal = 0, weighted = 0, total = 0, fw = 0, bw = 0, fr = 0, fg = 0, fb = 0, br = 0, bg = 0, bb = 0;
        let fTrueW = 0, fTrueR = 0, fTrueG = 0, fTrueB = 0;
        let maxDistance2 = 0;
        for (let yy = yyMin; yy <= yyMax; yy += 1) {
          const dy2 = (yy - gy) * (yy - gy);
          const sRow = yy * gw;
          for (let xx = xxMin; xx <= xxMax; xx += 1) {
            const sample = sRow + xx, color = sample * 3;
            const dr = red - colors[color]!, dg = green - colors[color + 1]!, db = blue - colors[color + 2]!;
            const spatial = (xx - gx) * (xx - gx) + dy2;
            const spWeight = spatialWeights[Math.min(32, Math.round(spatial * 2))]!;
            const distance2 = dr * dr + dg * dg + db * db;
            if (distance2 > maxDistance2) maxDistance2 = distance2;
            const weight = rangeWeights[Math.min(6099, distance2 >>> 5)]! * spWeight;
            const sampleAlpha = coarse[sample]!;
            spatialTotal += spWeight; total += weight; weighted += weight * sampleAlpha;
            const lr = coarseLinear[color]!, lg = coarseLinear[color + 1]!, lb = coarseLinear[color + 2]!;
            const fraction = labels[sample]!, trusted = cellTrust[sample]!;
            const foreground = weight * fraction * trusted, background = weight * (1 - fraction) * trusted;
            fw += foreground; bw += background;
            fr += foreground * lr; fg += foreground * lg; fb += foreground * lb;
            br += background * lr; bg += background * lg; bb += background * lb;
            if (fraction > 0 && hasBgRef) {
              const cellBgDist = Math.hypot(lr - refBgR, lg - refBgG, lb - refBgB);
              const distinct = Math.max(0.02, Math.min(1, cellBgDist / 0.08));
              const tw = spWeight * fraction * distinct * trusted;
              fTrueW += tw;
              fTrueR += tw * lr; fTrueG += tw * lg; fTrueB += tw * lb;
            }
          }
        }
        let lineWeight = 0;
        let value = smooth === 0 || smooth === 255 ? smooth : (total > 0.00001 ? weighted / total : smooth);
        const useTrueEndpoints = hasBgRef && fTrueW > 0.00001;
        if ((fw > 0 && bw > 0) || useTrueEndpoints) {
          let bMeanR = bw > bSpaceW * 0.1 && bw > 0 ? br / bw : refBgR;
          let bMeanG = bw > bSpaceW * 0.1 && bw > 0 ? bg / bw : refBgG;
          let bMeanB = bw > bSpaceW * 0.1 && bw > 0 ? bb / bw : refBgB;
          let fMeanR = fw > 0 ? fr / fw : fTrueR / fTrueW;
          let fMeanG = fw > 0 ? fg / fw : fTrueG / fTrueW;
          let fMeanB = fw > 0 ? fb / fw : fTrueB / fTrueW;
          if (useTrueEndpoints) {
            const rawContrast = (fMeanR - bMeanR) ** 2 + (fMeanG - bMeanG) ** 2 + (fMeanB - bMeanB) ** 2;
            const trueR = fTrueR / fTrueW, trueG = fTrueG / fTrueW, trueB = fTrueB / fTrueW;
            const trueContrast = (trueR - refBgR) ** 2 + (trueG - refBgG) ** 2 + (trueB - refBgB) ** 2;
            if (rawContrast <= minContrast && trueContrast > minContrast) {
              fMeanR = trueR; fMeanG = trueG; fMeanB = trueB;
              // Paired with the other estimate's background the line can point the wrong way: subject reads as background.
              const reversed = (trueR - bMeanR) * (trueR - refBgR) + (trueG - bMeanG) * (trueG - refBgG) + (trueB - bMeanB) * (trueB - refBgB) < 0;
              if (hard && (reversed || sideWeight > 0)) { bMeanR = refBgR; bMeanG = refBgG; bMeanB = refBgB; }
            }
          }
          const rr = fMeanR - bMeanR, gg = fMeanG - bMeanG, bl = fMeanB - bMeanB;
          const contrast = rr * rr + gg * gg + bl * bl;
          // A colour line estimates partial coverage; spatial-colour bounds erode concave background pockets
          // and suppress exterior flecks while keeping collinear partial-coverage ramps unchanged.
          lineWeight = Math.max(0, Math.min(1, Math.sqrt(contrast / minContrast) - 1));
          if (heldStencil) lineWeight = allInside ? 0 : lineWeight * Math.min(1, bSpaceW / 0.03);
          if (contrast > minContrast) {
            const pr = linear[red]!, pg = linear[green]!, pb = linear[blue]!;
            const proj = Math.max(0, Math.min(1, ((pr - bMeanR) * rr + (pg - bMeanG) * gg + (pb - bMeanB) * bl) / contrast));
            const dBg = Math.hypot(pr - bMeanR, pg - bMeanG, pb - bMeanB);
            const dFg = Math.hypot(fMeanR - pr, fMeanG - pg, fMeanB - pb);
            const affinity = Math.max(0, Math.min(1, ((dBg - dFg) / Math.max(0.04, dBg + dFg)) * 0.5 + 0.5));
            const lineAlpha = 255 * proj;
            if (edgeBracket && smooth >= 72 && smooth <= 235 && lineAlpha > 32 && lineAlpha < 223 && contrast > minContrast * 4
              && (pr - bMeanR - proj * rr) ** 2 + (pg - bMeanG - proj * gg) ** 2 + (pb - bMeanB - proj * bl) ** 2 < contrast * 0.0025) {
              edgeReference ??= new Uint8Array(output.length);
              edgeReference[index] = Math.round(lineAlpha);
            }
            if (smooth <= 0.5) {
              const recover = Math.max(0, Math.min(1, (affinity - 0.74) / 0.18))
                * Math.max(0, Math.min(1, (dBg - 0.085) / 0.08));
              const spatialSupport = Math.max(0, Math.min(1, (weighted / Math.max(0.00001, total)) / 92));
              value = lineAlpha * recover * spatialSupport;
            } else if (smooth >= 254.5) {
              const pocket = Math.max(0, Math.min(1, (0.32 - affinity) / 0.22))
                * Math.max(0, Math.min(1, (Math.sqrt(contrast) - 0.09) / 0.09));
              value = 255 * (1 - pocket) + lineAlpha * pocket;
            } else {
              const sNorm = smooth / 255;
              if (sNorm < 0.28 && dBg < 0.032 && affinity < 0.30) {
                value = 0;
              } else if (sNorm < 0.28) {
                const fleckGuard = Math.max(sNorm * 0.55, Math.max(0, Math.min(1, (dBg - 0.024) / 0.045)));
                value = lineAlpha * fleckGuard;
              } else {
                value = lineAlpha;
              }
            }
          }
        }
        if (hard) {
          const evenColour = Math.max(0, Math.min(1, (total / spatialTotal - 0.88) / 0.1));
          value += (hard[index]! - value) * (1 - lineWeight) * Math.max(sideWeight, evenColour);
        }
        output[index] = Math.round(value);
        if (held) held[index] = heldEvidenceWeight(maxDistance2);
      }
    }
  }
  const feathered = featherSubjectCutout(output, width, height);
  const result = edgeReference ? selectSubjectCutoutEdge(output, feathered, width, height, edgeReference) : feathered;
  if (hard && held) {
    for (let index = 0; index < result.length; index += 1) {
      const weight = held[index]!;
      result[index] = Math.floor((weight * result[index]! + (255 - weight) * hard[index]! + 127) / 255);
    }
  }
  return result;
}

type CutoutEdgePoint = readonly [chokePx: number, extraFeatherPx: number];

function edgeAlphaAt(raw: Uint8Array, feathered: Uint8Array, width: number, index: number, [choke, feather]: CutoutEdgePoint): number {
  const center = feathered[index]!;
  const unfeathered = raw[index]!;
  if (!center || center === 255 || !unfeathered || unfeathered === 255 || (!choke && !feather)) return center;
  const x = index % width;
  if (x === 0 || x === width - 1 || index < width || index >= raw.length - width) return center;
  const left = feathered[index - 1]!, right = feathered[index + 1]!;
  const top = feathered[index - width]!, bottom = feathered[index + width]!;
  const slope = Math.hypot((right - left) / 2, (bottom - top) / 2);
  const blur = feather < 0 ? center - unfeathered : (left + right + top + bottom - 4 * center) / 8;
  const delta = Math.max(-32, Math.min(32, -choke * slope + feather * blur));
  // Keep the accepted silhouette and opaque core fixed for every candidate.
  return Math.max(1, Math.min(254, Math.round(center + delta)));
}

/** A single edge treatment is shared by preview and the retained native matte. */
export function selectSubjectCutoutEdge(
  raw: Uint8Array, feathered: Uint8Array, width: number, height: number, edgeReference: Uint8Array,
): Uint8Array {
  if (raw.length !== feathered.length || raw.length !== width * height || raw.length !== edgeReference.length) return feathered;
  const samples: number[] = [];
  const stride = Math.max(1, Math.floor(raw.length / 65_536));
  for (let index = 0; index < edgeReference.length && samples.length < 4096; index += stride) {
    if (edgeReference[index]) samples.push(index);
  }
  if (samples.length < 12) return feathered;
  const points = bracketDiamond(0.5, 1);
  const errors = points.map(point => {
    let even = 0, odd = 0;
    for (let i = 0; i < samples.length; i++) {
      const index = samples[i]!;
      const error = Math.abs(edgeAlphaAt(raw, feathered, width, index, point) - edgeReference[index]!);
      if (i % 2 === 0) even += error; else odd += error;
    }
    return { point, even, odd };
  });
  const baseline = errors[0]!;
  const ranked = errors.slice(1).filter(result => result.even < baseline.even * 0.8 && result.odd < baseline.odd * 0.8)
    .sort((a, b) => a.even + a.odd - b.even - b.odd);
  const best = ranked[0];
  if (!best) return feathered;
  const result = feathered.slice();
  for (let index = 0; index < result.length; index++) {
    const alpha = edgeReference[index]!;
    if (!alpha) continue;
    const candidate = edgeAlphaAt(raw, feathered, width, index, best.point);
    if (Math.abs(candidate - alpha) < Math.abs(feathered[index]! - alpha)) result[index] = candidate;
  }
  return result;
}

const FEATHER_BLOCK = 32;

/** A compact triangular kernel softens subpixel hair without a fixed-size halo. */
export function featherSubjectCutout(alpha: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) {
    throw new Error('Invalid subject feather input');
  }
  const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
  const denominator = (radius + 1) ** 2;
  const weights = new Int32Array(2 * radius + 1);
  for (let d = -radius; d <= radius; d += 1) weights[d + radius] = radius + 1 - Math.abs(d);

  const horizontal = new Uint8Array(alpha.length);
  const numBlocks = Math.ceil(width / FEATHER_BLOCK);
  // 0 = block horizontal output is uniformly 0; 255 = uniformly 255; 1 = mixed.
  const blockTags = new Uint8Array(height * numBlocks);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    const tagRow = y * numBlocks;
    for (let b = 0; b < numBlocks; b += 1) {
      const startX = b * FEATHER_BLOCK;
      const endX = Math.min(width, startX + FEATHER_BLOCK);
      const checkStart = Math.max(0, startX - radius);
      const checkEnd = Math.min(width, endX + radius);
      const first = alpha[rowOffset + checkStart]!;
      let uniform = first === 0 || first === 255;
      if (uniform) {
        for (let x = checkStart + 1; x < checkEnd; x += 1) {
          if (alpha[rowOffset + x] !== first) { uniform = false; break; }
        }
      }
      if (uniform) {
        blockTags[tagRow + b] = first;
        if (first === 255) horizontal.fill(255, rowOffset + startX, rowOffset + endX);
        continue;
      }
      blockTags[tagRow + b] = 1;
      for (let x = startX; x < endX; x += 1) {
        let sum = 0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += alpha[rowOffset + sx]! * weights[dx + radius]!;
        }
        horizontal[rowOffset + x] = Math.round(sum / denominator);
      }
    }
  }

  const output = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    for (let b = 0; b < numBlocks; b += 1) {
      const startX = b * FEATHER_BLOCK;
      const endX = Math.min(width, startX + FEATHER_BLOCK);
      const firstTag = blockTags[yMin * numBlocks + b]!;
      let uniform = firstTag === 0 || firstTag === 255;
      if (uniform) {
        for (let ny = yMin + 1; ny <= yMax; ny += 1) {
          if (blockTags[ny * numBlocks + b] !== firstTag) { uniform = false; break; }
        }
      }
      if (uniform) {
        if (firstTag === 255) output.fill(255, rowOffset + startX, rowOffset + endX);
        continue;
      }
      for (let x = startX; x < endX; x += 1) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += horizontal[sy * width + x]! * weights[dy + radius]!;
        }
        output[rowOffset + x] = Math.round(sum / denominator);
      }
    }
  }
  return output;
}

/**
 * Measures whether blurring the background region would leave the photograph visually unchanged.
 * Both seamless studio backdrops and smooth gradient sweeps produce near-zero local variation
 * across background pixels once eroded away from the subject silhouette.
 */
export function isBackgroundFeaturelessV1(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array): boolean {
  if (width < 1 || height < 1 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) return false;
  const scale = Math.min(1, 200 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const gridRgba = new Uint8Array(w * h * 4);
  const gridAlpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x += 1) {
      // Divide by scale along both axes so smoothness is measured across the full background width, not a left-margin strip.
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / w));
      const si = sy * width + sx, di = y * w + x;
      gridAlpha[di] = subjectAlpha[si]!;
      gridRgba[di * 4] = rgba[si * 4]!;
      gridRgba[di * 4 + 1] = rgba[si * 4 + 1]!;
      gridRgba[di * 4 + 2] = rgba[si * 4 + 2]!;
      gridRgba[di * 4 + 3] = 255;
    }
  }
  const measureSmoothness = (bg: Uint8Array): boolean => {
    const erode = w >= 12 && h >= 12 ? Math.max(1, Math.round(Math.max(w, h) * 0.015)) : 0;
    const interior = new Uint8Array(w * h);
    let interiorCount = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!bg[y * w + x]) continue;
        let clear = true;
        for (let dy = -erode; dy <= erode && clear; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -erode; dx <= erode; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && !bg[ny * w + nx]) { clear = false; break; }
          }
        }
        if (clear) { interior[y * w + x] = 1; interiorCount += 1; }
      }
    }
    const domain = interiorCount >= Math.max(8, Math.floor(w * h * 0.04)) ? interior : bg;
    const radius = Math.max(1, Math.round(Math.max(w, h) * 0.025));
    const step = Math.max(1, Math.floor(radius / 2));
    const diffs: number[] = [];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!domain[y * w + x]) continue;
        let sr = 0, sg = 0, sb = 0, count = 0;
        const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let ny = y0; ny <= y1; ny += step) {
          for (let nx = x0; nx <= x1; nx += step) {
            const ni = ny * w + nx;
            if (!bg[ni]) continue;
            sr += gridRgba[ni * 4]!;
            sg += gridRgba[ni * 4 + 1]!;
            sb += gridRgba[ni * 4 + 2]!;
            count += 1;
          }
        }
        if (count < 2) continue;
        const o = (y * w + x) * 4;
        diffs.push((Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3);
      }
    }
    if (diffs.length < 4) return false;
    diffs.sort((a, b) => a - b);
    const median = diffs[Math.floor(diffs.length * 0.5)]!;
    const p85 = diffs[Math.floor(diffs.length * 0.85)]!;
    return median <= 1.2 && p85 <= 2.5;
  };
  if (w >= 8 && h >= 8) {
    const edge: number[] = [];
    for (let x = 0; x < w; x += 1) edge.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y += 1) edge.push(y * w, y * w + w - 1);
    let mr = 0, mg = 0, mb = 0;
    for (const i of edge) {
      mr += gridRgba[i * 4]! / edge.length;
      mg += gridRgba[i * 4 + 1]! / edge.length;
      mb += gridRgba[i * 4 + 2]! / edge.length;
    }
    let vr = 0, vg = 0, vb = 0, maxDev = 0;
    for (const i of edge) {
      const dr = Math.abs(gridRgba[i * 4]! - mr), dg = Math.abs(gridRgba[i * 4 + 1]! - mg), db = Math.abs(gridRgba[i * 4 + 2]! - mb);
      vr += (dr * dr) / edge.length; vg += (dg * dg) / edge.length; vb += (db * db) / edge.length;
      maxDev = Math.max(maxDev, dr, dg, db);
    }
    const sigma = Math.sqrt(Math.max(vr, vg, vb));
    if (sigma <= 8 && maxDev <= 24) {
      const thr = Math.min(48, Math.max(12, 6 * sigma));
      const flooded = new Uint8Array(w * h);
      const queue = [...edge];
      for (const i of edge) flooded[i] = 1;
      for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head]!;
        const cx = cur % w, cy = Math.floor(cur / w);
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (flooded[ni]) continue;
          if (Math.max(Math.abs(gridRgba[ni * 4]! - mr), Math.abs(gridRgba[ni * 4 + 1]! - mg), Math.abs(gridRgba[ni * 4 + 2]! - mb)) <= thr) {
            flooded[ni] = 1; queue.push(ni);
          }
        }
      }
      const share = queue.length / (w * h);
      if (share >= 0.2 && share <= 0.99 && measureSmoothness(flooded)) return true;
    }
  }
  const maskBg = new Uint8Array(gridAlpha.length);
  for (let i = 0; i < gridAlpha.length; i += 1) if (gridAlpha[i]! <= 15) maskBg[i] = 1;
  if (measureSmoothness(maskBg)) return true;
  // Shallow-depth-of-field portraits can have broad out-of-focus colour transitions whose macro drift
  // exceeds the eroded-window threshold even though another Gaussian blur pass changes pixels by < 1/255.
  const blurRadius = Math.max(1, Math.round(Math.max(w, h) * 0.008));
  let blurDeltaSum = 0;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - blurRadius), y1 = Math.min(h - 1, y + blurRadius);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const bgWeight = (255 - gridAlpha[i]!) / 255;
      if (bgWeight <= 0) continue;
      const x0 = Math.max(0, x - blurRadius), x1 = Math.min(w - 1, x + blurRadius);
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const no = (ny * w + nx) * 4;
          sr += gridRgba[no]!;
          sg += gridRgba[no + 1]!;
          sb += gridRgba[no + 2]!;
          count += 1;
        }
      }
      if (count < 2) continue;
      const o = i * 4;
      blurDeltaSum += bgWeight * (Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3;
    }
  }
  return blurDeltaSum / (w * h) <= 1.35;
}

interface MatteColourDistribution {
  readonly mean: Float64Array;
  readonly variance: Float64Array;
}

function exteriorMatteColours(width: number, height: number, alpha: Uint8Array, rgba: Uint8Array, outside: Uint8Array): MatteColourDistribution | null {
  // Use the cutout's studio statistics only when the entire sampled frame is outside the subject.
  let clearFrame = true;
  for (let x = 0; x < width; x += 1) if (alpha[x]! > 24 || alpha[(height - 1) * width + x]! > 24) clearFrame = false;
  for (let y = 0; y < height; y += 1) if (alpha[y * width]! > 24 || alpha[y * width + width - 1]! > 24) clearFrame = false;
  const studio = clearFrame ? cutoutBorderStatistics({ width, height, data: rgba }) : null;
  if (studio) return studio;
  const mean = new Float64Array(3), variance = new Float64Array(3);
  let count = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (outside[i] !== 1 || alpha[i]! > 24 || rgba[i * 4 + 3] !== 255) continue;
    count += 1;
    for (let c = 0; c < 3; c += 1) {
      const value = rgba[i * 4 + c]!, delta = value - mean[c]!;
      mean[c] = mean[c]! + delta / count;
      variance[c] = variance[c]! + delta * (value - mean[c]!);
    }
  }
  if (count < 4) return null;
  for (let c = 0; c < 3; c += 1) variance[c] = variance[c]! / count;
  return { mean, variance };
}

/** Pixels a two-pixel matte closing can pinch off the frame-connected exterior. */
const PINCHED_GAP_RADIUS = 3;

function holeTouchesExterior(width: number, height: number, hole: Uint32Array, size: number, outside: Uint8Array): boolean {
  for (let n = 0; n < size; n += 1) {
    const i = hole[n]!, x = i % width, y = (i - x) / width;
    for (let dy = -PINCHED_GAP_RADIUS; dy <= PINCHED_GAP_RADIUS; dy += 1) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -PINCHED_GAP_RADIUS; dx <= PINCHED_GAP_RADIUS; dx += 1) {
        const nx = x + dx;
        if (nx >= 0 && nx < width && outside[ny * width + nx] === 1) return true;
      }
    }
  }
  return false;
}

function matteHoleLooksLikeBackground(width: number, height: number, alpha: Uint8Array, rgba: Uint8Array,
  hole: Uint32Array, size: number, background: MatteColourDistribution | null, outside?: Uint8Array): boolean {
  if (!background) return false;
  const foreground = new Float64Array(3);
  let count = 0;
  for (let n = 0; n < size; n += 1) {
    const i = hole[n]!, x = i % width, y = Math.floor(i / width);
    for (let d = 0; d < 4; d += 1) {
      const dx = d === 0 ? -1 : d === 1 ? 1 : 0, dy = d === 2 ? -1 : d === 3 ? 1 : 0;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || alpha[ny * width + nx]! < 128) continue;
      // Step past the antialiased fringe to compare against the surrounding skin, fabric or product.
      for (let step = 1; step <= 5; step += 1) {
        const sx = x + dx * step, sy = y + dy * step;
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
        const j = sy * width + sx;
        if (alpha[j]! < 220 || rgba[j * 4 + 3] !== 255) continue;
        for (let c = 0; c < 3; c += 1) foreground[c] = foreground[c]! + rgba[j * 4 + c]!;
        count += 1;
        break;
      }
    }
  }
  if (!count) return false;
  for (let c = 0; c < 3; c += 1) foreground[c] = foreground[c]! / count;
  // A busy exterior must not turn its broad variance into permission to erase the subject.
  const tolerance = [0, 1, 2].map(c => Math.max(8, Math.min(24, 3 * Math.sqrt(background.variance[c]!))));
  let matching = 0, closer = 0, total = 0;
  const channels: number[][] = [[], [], []];
  let opaque = true;
  for (let n = 0; n < size; n += 1) {
    const i = hole[n]!, weight = 1 - alpha[i]! / 255;
    let bgDistance = 0, fgDistance = 0, inDistribution = rgba[i * 4 + 3] === 255;
    if (rgba[i * 4 + 3] !== 255) opaque = false;
    for (let c = 0; c < 3; c += 1) {
      const value = rgba[i * 4 + c]!, delta = value - background.mean[c]!;
      if (Math.abs(delta) > tolerance[c]!) inDistribution = false;
      bgDistance += delta * delta;
      fgDistance += (value - foreground[c]!) ** 2;
      channels[c]!.push(value);
    }
    total += weight;
    const nearer = Math.sqrt(bgDistance) + 12 < Math.sqrt(fgDistance);
    if (nearer) closer += weight;
    if (inDistribution && nearer) matching += weight;
  }
  if (total <= 0) return false;
  // Individual holes are classified separately so a large handle cannot hide a small cheek defect.
  if (matching / total >= 0.85) return true;
  // JPEG ringing beside a dark edge pushes single pixels of a small backdrop gap past the per-pixel bound. A gap the
  // matte's closing pinched off the exterior (within a few pixels of it) still counts as backdrop when its median
  // colour is in the backdrop distribution and its pixels are nearer the backdrop than the product around it. White
  // labels and printed marks deep inside a product are not near the exterior and keep the strict test.
  if (!opaque || closer / total < 0.85 || !outside || !holeTouchesExterior(width, height, hole, size, outside)) return false;
  return channels.every((values, c) => {
    values.sort((a, b) => a - b);
    return Math.abs(values[values.length >> 1]! - background.mean[c]!) <= tolerance[c]!;
  });
}

interface InteriorHole {
  /** Pixel indices; only the first `size` belong to this hole, and the next hole overwrites them. */
  readonly pixels: Uint32Array;
  readonly size: number;
  readonly missingAlpha: number;
  readonly backdrop: boolean;
}

/**
 * Visits every enclosed gap of the matte (a hole the frame-connected background cannot reach) of at least four missing
 * pixels. Returns the outline's area, the visited map (1 = frame-connected background) and the backdrop colours.
 */
function visitInteriorHoles(width: number, height: number, alpha: Uint8Array, photo: Uint8Array | null, onHole: (hole: InteriorHole) => void) {
  const area = width * height;
  const outside = new Uint8Array(area);
  const queue = new Uint32Array(area);
  let read = 0, write = 0, component = 1;
  const visit = (index: number) => {
    if (!outside[index] && alpha[index]! < 128) {
      outside[index] = component;
      queue[write++] = index;
    }
  };
  for (let x = 0; x < width; x += 1) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
  const drain = (): number => {
    let missingAlpha = 0;
    while (read < write) {
      const index = queue[read++]!;
      missingAlpha += 1 - alpha[index]! / 255;
      const x = index % width;
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (index >= width) visit(index - width);
      if (index + width < area) visit(index + width);
    }
    return missingAlpha;
  };
  drain();
  const outlineArea = area - write;
  component = 2;
  let background: MatteColourDistribution | null | undefined;
  for (let i = 0; i < area; i += 1) {
    if (outside[i] || alpha[i]! >= 128) continue;
    read = 0; write = 0;
    visit(i);
    const missingAlpha = drain();
    // A single sampling speck is not an interior defect; connected holes count by missing area.
    if (missingAlpha < 4) continue;
    if (photo && background === undefined) background = exteriorMatteColours(width, height, alpha, photo, outside);
    const backdrop = !!photo && matteHoleLooksLikeBackground(width, height, alpha, photo, queue, write, background ?? null, outside);
    onHole({ pixels: queue, size: write, missingAlpha, backdrop });
  }
  return { outlineArea, outside, background: background ?? null };
}

/** Frame-connected background is outside; optional photo colours exclude genuine enclosed backdrop gaps. */
export function subjectMatteInteriorHoleFraction(width: number, height: number, alpha: Uint8Array, rgba?: Uint8Array): number {
  const area = width * height;
  if (width < 1 || height < 1 || alpha.length !== area) return 0;
  let holeWeight = 0;
  const { outlineArea } = visitInteriorHoles(width, height, alpha, rgba?.length === area * 4 ? rgba : null,
    hole => { if (!hole.backdrop) holeWeight += hole.missingAlpha; });
  return outlineArea > 0 ? holeWeight / outlineArea : 0;
}

/** Working pixels around a hole in which its whole pale patch and the product round it are measured. */
const LABEL_PATCH_REACH = 5;
/** Least rectangularity of one patch, and of all of them by area. Round openings 4 px across measure up to 0.90. */
const LABEL_MIN_RECTANGULARITY = 0.85, LABEL_MEAN_RECTANGULARITY = 0.9;
/** Largest plate, as a share of the outline. */
const LABEL_MAX_SHARE = 0.01;

/**
 * Area of the backdrop-coloured patch over (its longest row x its longest column), each pixel counted by how far its
 * colour lies from the product towards the backdrop. Soft edges and perspective skew keep a flat plate near 1; a disc
 * measures 0.79. Pixel counts cannot tell the two apart at 4 px.
 */
function labelPatchRectangularity(width: number, height: number, rgba: Uint8Array, box: { x0: number; y0: number; x1: number; y1: number },
  background: MatteColourDistribution): number {
  const x0 = Math.max(0, box.x0 - LABEL_PATCH_REACH), x1 = Math.min(width - 1, box.x1 + LABEL_PATCH_REACH);
  const y0 = Math.max(0, box.y0 - LABEL_PATCH_REACH), y1 = Math.min(height - 1, box.y1 + LABEL_PATCH_REACH);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, rim: [number[], number[], number[]] = [[], [], []];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    if (x !== x0 && x !== x1 && y !== y0 && y !== y1) continue;
    for (let c = 0; c < 3; c += 1) rim[c]!.push(rgba[(y * width + x) * 4 + c]!);
  }
  const product = rim.map(values => values.sort((a, b) => a - b)[values.length >> 1]!);
  const step = product.map((value, c) => background.mean[c]! - value);
  const length = step.reduce((sum, value) => sum + value * value, 0);
  if (length <= 0) return 0;
  const cover = new Float64Array(w * h);
  for (let i = 0; i < cover.length; i += 1) {
    const p = ((y0 + Math.floor(i / w)) * width + x0 + i % w) * 4;
    cover[i] = Math.max(0, Math.min(1, step.reduce((sum, value, c) => sum + value * (rgba[p + c]! - product[c]!), 0) / length));
  }
  // Only the patch the hole lies in: a second plate beside it, or a keyhole glint, is not part of its shape.
  const patch = new Uint8Array(cover.length), queue: number[] = [];
  const visit = (i: number) => { if (!patch[i]) { patch[i] = 1; if (cover[i]! >= 0.5) queue.push(i); } };
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) {
    const i = (y - y0) * w + x - x0;
    if (cover[i]! >= 0.5) visit(i);
  }
  for (let n = 0; n < queue.length; n += 1) {
    const i = queue[n]!, x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  const rows = new Float64Array(h), columns = new Float64Array(w);
  let area = 0;
  for (let i = 0; i < cover.length; i += 1) if (patch[i]) {
    const value = cover[i]!, x = i % w, y = (i - x) / w;
    area += value; rows[y] = rows[y]! + value; columns[x] = columns[x]! + value;
  }
  return area > 0 ? area / (Math.max(...rows) * Math.max(...columns)) : 0;
}

/**
 * Gives back backdrop-coloured plates (name plates, number cards) that the cut-out punched out of a product, on every
 * background: a plate is part of the product. `removeEnclosedBackground` leaves rectangles opaque, but a plate a few
 * pixels high no longer fills its pixel box. Only small lone rectangles are given back; larger openings, round ones,
 * ones near the exterior and the cells of a rack stay open. The render still judges what is given back.
 * Null when there is no such plate, or when the candidates taken together are not clearly rectangles.
 */
export function restorePunchedLabels(width: number, height: number, alpha: Uint8Array, rgba: Uint8Array): Uint8Array | null {
  const area = width * height;
  if (width < 1 || height < 1 || alpha.length !== area || rgba.length !== area * 4) return null;
  const found: { pixels: Uint32Array; weight: number }[] = [];
  const { outlineArea, outside, background } = visitInteriorHoles(width, height, alpha, rgba,
    hole => { found.push({ pixels: hole.pixels.slice(0, hole.size), weight: hole.missingAlpha }); });
  if (!background) return null;
  const holes: Uint32Array[] = [];
  let shape = 0, missing = 0;
  const boxes = found.map(({ pixels }) => {
    const box = { x0: width, y0: height, x1: 0, y1: 0 };
    for (const i of pixels) {
      const x = i % width, y = (i - x) / width;
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
    }
    return box;
  });
  // Two or more openings of its own size within its own thickness make a hole one of a rack's or a mesh's.
  const inRack = (n: number) => {
    const box = boxes[n]!, near = Math.min(box.x1 - box.x0, box.y1 - box.y0) + 1, { weight } = found[n]!;
    let count = 0;
    for (let m = 0; m < boxes.length && count < 2; m += 1) {
      const other = boxes[m]!, size = found[m]!.weight;
      if (m !== n && size <= weight * 2 && size >= weight / 2
        && Math.max(other.x0 - box.x1, box.x0 - other.x1) - 1 <= near && Math.max(other.y0 - box.y1, box.y0 - other.y1) - 1 <= near) count += 1;
    }
    return count >= 2;
  };
  for (const [n, { pixels, weight }] of found.entries()) {
    const box = boxes[n]!;
    if (weight >= outlineArea * LABEL_MAX_SHARE || holeTouchesExterior(width, height, pixels, pixels.length, outside) || inRack(n)) continue;
    const rectangularity = labelPatchRectangularity(width, height, rgba, box, background);
    if (rectangularity < LABEL_MIN_RECTANGULARITY) continue;
    shape += rectangularity * weight; missing += weight;
    holes.push(pixels);
  }
  if (!holes.length || shape / missing < LABEL_MEAN_RECTANGULARITY) return null;
  const restored = alpha.slice();
  // The feather round a hole reaches two pixels; none of the exterior is that near (checked above).
  for (const pixels of holes) for (const i of pixels) {
    const x = i % width, y = (i - x) / width;
    for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny += 1) {
      restored.fill(255, ny * width + Math.max(0, x - 2), ny * width + Math.min(width - 1, x + 2) + 1);
    }
  }
  return restored;
}

export type SubjectMatteConfidenceV1 = 'high' | 'low';

/** Source-supported contours and intact interiors are required even for a plain backdrop or a face. */
export function assessSubjectMatteConfidenceV1(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly method?: SubjectCutoutMethod;
  readonly hasFace: boolean;
}): SubjectMatteConfidenceV1 {
  if (assessSubjectMattePlacementV1(input) === 'low') return 'low';
  const { width, height, rgba, subjectAlpha } = input;
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) return 'high';
  return subjectCutoutNeedsEdgeCheck(measureSubjectCutoutQuality(width, height, rgba, subjectAlpha)) ? 'low' : 'high';
}

/** Inference fallback uses placement alone so advisory edge grading never changes an existing matte. */
export function assessSubjectMattePlacementV1(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly method?: SubjectCutoutMethod;
  readonly hasFace: boolean;
}): SubjectMatteConfidenceV1 {
  const { width, height, rgba, subjectAlpha, method, hasFace } = input;
  if (method === 'contrast') return 'low';
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) {
    return 'high';
  }

  if (subjectMatteInteriorHoleFraction(width, height, subjectAlpha, rgba) >= 0.0002) return 'low';
  if (method !== 'portrait' || hasFace) return 'high';

  const cx0 = Math.floor(width * 0.28), cx1 = Math.ceil(width * 0.72);
  const cy0 = Math.floor(height * 0.22), cy1 = Math.ceil(height * 0.78);
  const centerArea = Math.max(1, (cx1 - cx0) * (cy1 - cy0));

  let subjectCount = 0;
  let sumX = 0;
  let centerHit = 0;
  let leftBorder = 0;
  let rightBorder = 0;
  let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
  let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
  const collar = Math.max(2, Math.min(8, Math.round(Math.min(width, height) * 0.008)));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    if (subjectAlpha[row]! >= 128) leftBorder += 1;
    if (subjectAlpha[row + width - 1]! >= 128) rightBorder += 1;
    const inCenterY = y >= cy0 && y < cy1;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const a = subjectAlpha[idx]!;
      if (a >= 128) {
        subjectCount += 1;
        sumX += x;
        if (inCenterY && x >= cx0 && x < cx1) centerHit += 1;
      }
      if (x >= collar && x < width - collar && y >= collar && y < height - collar && ((x + y) & 1) === 0) {
        if (a >= 220) {
          const nearOut = subjectAlpha[idx - collar]! <= 32 || subjectAlpha[idx + collar]! <= 32
            || subjectAlpha[idx - collar * width]! <= 32 || subjectAlpha[idx + collar * width]! <= 32;
          if (nearOut) {
            const o = idx * 4;
            fgR += rgba[o]!; fgG += rgba[o + 1]!; fgB += rgba[o + 2]!; fgN += 1;
          }
        } else if (a <= 24) {
          const nearIn = subjectAlpha[idx - collar]! >= 200 || subjectAlpha[idx + collar]! >= 200
            || subjectAlpha[idx - collar * width]! >= 200 || subjectAlpha[idx + collar * width]! >= 200;
          if (nearIn) {
            const o = idx * 4;
            bgR += rgba[o]!; bgG += rgba[o + 1]!; bgB += rgba[o + 2]!; bgN += 1;
          }
        }
      }
    }
  }

  const total = width * height;
  const coverage = subjectCount / total;
  if (coverage < 0.025 || coverage > 0.80) return 'low';

  const centerCoverage = centerHit / centerArea;
  const centroidX = subjectCount > 0 ? sumX / subjectCount / width : 0.5;
  const leftFrac = leftBorder / height;
  const rightFrac = rightBorder / height;

  if (centerCoverage < 0.12) return 'low';
  if ((leftFrac > 0.22 && centroidX < 0.30) || (rightFrac > 0.22 && centroidX > 0.70)) return 'low';

  if (fgN >= 12 && bgN >= 12) {
    const sep = Math.hypot(fgR / fgN - bgR / bgN, fgG / fgN - bgG / bgN, fgB / fgN - bgB / bgN);
    if (sep < 18) return 'low';
  }

  return 'high';
}
