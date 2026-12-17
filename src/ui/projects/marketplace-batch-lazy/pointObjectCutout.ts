import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { segmentBusySceneSubject } from '@/lib/marketplace/busySceneCutout';
import { createSelectionFromNormalizedMask, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';
import { assessSubjectMatteConfidenceV1, subjectMatteInteriorHoleFraction } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { measureSubjectCutoutQuality, subjectCutoutNeedsEdgeCheck } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
// The local module, not './subjectCutout': this file also runs inside the subject-cutout worker, and the worker client
// that './subjectCutout' can load would import that worker into itself. With no retained runtime both are the same call.
import { computeSubjectCutout } from './subjectCutoutLocal';

export interface PointObjectCutoutResult {
  readonly alpha: Uint8Array;
  readonly method: SubjectCutoutMethod;
  readonly faceGrid?: FaceConfidenceGridV1 | null;
}

export interface IsolatePointedObjectOptions {
  readonly sample: PixelBuffer;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly signal: AbortSignal;
  readonly defaultFeatherRadiusPx: number;
  readonly preferWholeSubject?: boolean | undefined;
  /**
   * The request explicitly excludes a person from the confirmed subject.
   */
  readonly excludePeople?: boolean | undefined;
  readonly computeCutout?: (
    source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly documentId: string },
    signal: AbortSignal,
  ) => Promise<PointObjectCutoutResult | null>;
  readonly featherMask: (mask: Float32Array, width: number, height: number, featherRadiusPx: number) => Float32Array;
  readonly fallbackSpot: (wx: number, wy: number, radiusPx: number, width: number, height: number) => Float32Array;
}

const WORK_MAX_EDGE = 768;
const DIRECT_FEATHER_MAX_PIXELS = 4_000_000;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function downsamplePixelBuffer(source: PixelBuffer, maxEdge: number): {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
} {
  const { width, height, data } = source;
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return {
      width,
      height,
      rgba: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const dstW = Math.max(1, Math.round(width * scale));
  const dstH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / dstH));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / dstW));
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * dstW + x) * 4;
      out[dstIdx] = data[srcIdx]!;
      out[dstIdx + 1] = data[srcIdx + 1]!;
      out[dstIdx + 2] = data[srcIdx + 2]!;
      out[dstIdx + 3] = data[srcIdx + 3]!;
    }
  }
  return { width: dstW, height: dstH, rgba: out };
}

/** The pixels a pick's subject matte is computed from: the photo sample at most 768 px long, for one document. */
export function pointObjectCutoutSource(sample: PixelBuffer, documentId: string): Parameters<NonNullable<IsolatePointedObjectOptions['computeCutout']>>[0] {
  const work = downsamplePixelBuffer(sample, WORK_MAX_EDGE);
  return { width: work.width, height: work.height, rgba: work.rgba, documentId };
}

interface MaskStats {
  readonly area: number;
  readonly coverage: number;
  readonly borderTouches: number;
  readonly compactness: number;
}

function measureBinaryMask(mask: Float32Array, width: number, height: number): MaskStats {
  let area = 0;
  let perimeter = 0;
  let touchTop = false;
  let touchBottom = false;
  let touchLeft = false;
  let touchRight = false;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < 0.5) continue;
      area += 1;
      if (y === 0) touchTop = true;
      if (y === height - 1) touchBottom = true;
      if (x === 0) touchLeft = true;
      if (x === width - 1) touchRight = true;
      if (x === 0 || mask[row + x - 1]! < 0.5) perimeter += 1;
      if (x === width - 1 || mask[row + x + 1]! < 0.5) perimeter += 1;
      if (y === 0 || mask[row - width + x]! < 0.5) perimeter += 1;
      if (y === height - 1 || mask[row + width + x]! < 0.5) perimeter += 1;
    }
  }
  const borderTouches = Number(touchTop) + Number(touchBottom) + Number(touchLeft) + Number(touchRight);
  const compactness = area > 0 ? perimeter / Math.sqrt(area) : Infinity;
  return {
    area,
    coverage: area / (width * height),
    borderTouches,
    compactness,
  };
}

/** Extracts the 4-connected component containing `(seedX, seedY)` (or nearest active pixel within 3px). */
function connectedComponentAt(
  weights: ArrayLike<number>,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  threshold = 0.5,
): Float32Array | null {
  let start = -1;
  for (let r = 0; r <= 3 && start < 0; r += 1) {
    for (let dy = -r; dy <= r && start < 0; dy += 1) {
      for (let dx = -r; dx <= r && start < 0; dx += 1) {
        const nx = seedX + dx;
        const ny = seedY + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          const idx = ny * width + nx;
          if (weights[idx]! >= threshold) start = idx;
        }
      }
    }
  }
  if (start < 0) return null;

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  const out = new Float32Array(width * height);
  let head = 0;
  let tail = 0;
  visited[start] = 1;
  queue[tail++] = start;

  while (head < tail) {
    const idx = queue[head++]!;
    out[idx] = 1;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0 && !visited[idx - 1] && weights[idx - 1]! >= threshold) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (x + 1 < width && !visited[idx + 1] && weights[idx + 1]! >= threshold) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (y > 0 && !visited[idx - width] && weights[idx - width]! >= threshold) {
      visited[idx - width] = 1;
      queue[tail++] = idx - width;
    }
    if (y + 1 < height && !visited[idx + width] && weights[idx + width]! >= threshold) {
      visited[idx + width] = 1;
      queue[tail++] = idx + width;
    }
  }
  return out;
}

function closeBinaryMask(mask: Float32Array, width: number, height: number, radius = 2): Float32Array {
  const sel = createSelectionFromNormalizedMask(width, height, mask);
  return shrinkSelection(growSelection(sel, radius), radius).data;
}

/** Fills small weave, fold, and highlight pinholes inside an isolated object mask without closing large open loops. */
function fillSmallInteriorHoles(mask: Float32Array, width: number, height: number): Float32Array {
  const total = width * height;
  const maxHolePixels = Math.max(16, Math.round(total * 0.015));
  const out = new Float32Array(mask);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start += 1) {
    if (visited[start] || out[start]! >= 0.5) continue;
    let head = 0;
    let tail = 0;
    let touchesBorder = false;
    visited[start] = 1;
    queue[tail++] = start;

    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) touchesBorder = true;
      if (x > 0 && !visited[idx - 1] && out[idx - 1]! < 0.5) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < width && !visited[idx + 1] && out[idx + 1]! < 0.5) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && !visited[idx - width] && out[idx - width]! < 0.5) {
        visited[idx - width] = 1;
        queue[tail++] = idx - width;
      }
      if (y + 1 < height && !visited[idx + width] && out[idx + width]! < 0.5) {
        visited[idx + width] = 1;
        queue[tail++] = idx + width;
      }
    }

    if (!touchesBorder && tail <= maxHolePixels) {
      for (let i = 0; i < tail; i += 1) {
        out[queue[i]!] = 1;
      }
    }
  }
  return out;
}

/**
 * Measures colour contrast right across the perimeter of `insideMask` (inner 4px rim vs outer 5px collar
 * inside `domainMask`), so a distinct object (e.g. a red cap separated from a red coat by hair/face) is
 * judged by its real edge contrast rather than diluted by matching colours elsewhere on the subject.
 */
function localBoundaryRgbSeparation(
  rgba: Uint8Array,
  insideMask: Float32Array,
  domainMask: Uint8Array,
  width: number,
  height: number,
): number {
  const baseSel = createSelectionFromNormalizedMask(width, height, insideMask);
  const innerEroded = shrinkSelection(baseSel, 4).data;
  const outerDilated = growSelection(baseSel, 5).data;

  let inCount = 0;
  let outCount = 0;
  let inR = 0;
  let inG = 0;
  let inB = 0;
  let outR = 0;
  let outG = 0;
  let outB = 0;

  for (let i = 0; i < insideMask.length; i += 1) {
    if (domainMask[i]! < 48) continue;
    const p = i * 4;
    if (insideMask[i]! >= 0.5) {
      if (innerEroded[i]! < 0.5) {
        inCount += 1;
        inR += rgba[p]!;
        inG += rgba[p + 1]!;
        inB += rgba[p + 2]!;
      }
    } else if (outerDilated[i]! >= 0.5) {
      outCount += 1;
      outR += rgba[p]!;
      outG += rgba[p + 1]!;
      outB += rgba[p + 2]!;
    }
  }

  // Tiny objects eroded away completely fall back to their full interior against the outer collar.
  if (inCount === 0) {
    for (let i = 0; i < insideMask.length; i += 1) {
      if (insideMask[i]! < 0.5) continue;
      const p = i * 4;
      inCount += 1;
      inR += rgba[p]!;
      inG += rgba[p + 1]!;
      inB += rgba[p + 2]!;
    }
  }

  if (inCount === 0 || outCount === 0) return 0;
  const dr = inR / inCount - outR / outCount;
  const dg = inG / inCount - outG / outCount;
  const db = inB / inCount - outB / outCount;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function upsampleMaskBilinear(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  if (srcW === dstW && srcH === dstH) return new Float32Array(src);
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const gy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = gy - y0;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const gx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const v00 = src[row0 + x0]!;
      const v01 = src[row0 + x1]!;
      const v10 = src[row1 + x0]!;
      const v11 = src[row1 + x1]!;
      if (v00 === 0 && v01 === 0 && v10 === 0 && v11 === 0) continue;
      const fx = gx - x0;
      const top = v00 + (v01 - v00) * fx;
      const bottom = v10 + (v11 - v10) * fx;
      out[dstRow + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}

/**
 * A detail inside an object (a label, a badge, food in a bowl) is enclosed by the object; a stripe of light, a rim,
 * a flap or half a lamp shade reaches the object's own outline. Above this share of its outline on the silhouette,
 * a coloured part is a piece of the object's surface, and the click means the whole object.
 */
const DETAIL_MAX_SILHOUETTE_CONTACT = 0.12;
/**
 * An enclosed detail must also differ clearly in colour from the object around it (RGB distance across its edge):
 * a printed label or food in a bowl does, a band of shading or a reflection on glass does not.
 */
const DETAIL_MIN_SEPARATION = 60;

/** Share of `part`'s outline pixels that lie within 2 px of the object silhouette (`objectAlpha` < 48) or the frame. */
export function silhouetteContactFraction(part: Float32Array, objectAlpha: Uint8Array, width: number, height: number): number {
  let outline = 0;
  let contact = 0;
  const outside = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height || objectAlpha[y * width + x]! < 48;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (part[i]! < 0.5) continue;
      const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1
        || part[i - 1]! < 0.5 || part[i + 1]! < 0.5 || part[i - width]! < 0.5 || part[i + width]! < 0.5;
      if (!edge) continue;
      outline += 1;
      let touches = false;
      for (let dy = -2; dy <= 2 && !touches; dy += 1) {
        for (let dx = -2; dx <= 2 && !touches; dx += 1) touches = outside(x + dx, y + dy);
      }
      if (touches) contact += 1;
    }
  }
  return outline > 0 ? contact / outline : 1;
}

/** Keeps a point-prompted object outline only when it is object-sized: not a speck, and not most of the photo. */
function objectSizedMask(mask: Float32Array | null, width: number, height: number): Float32Array | null {
  if (!mask) return null;
  const stats = measureBinaryMask(mask, width, height);
  return stats.coverage >= 0.002 && stats.coverage <= 0.6 && stats.borderTouches <= 2 ? mask : null;
}

/**
 * Color grouping can connect a shirt to a product and treat the trousers as background. Separate
 * the clicked component from the portrait before deciding whether to include the person.
 */
function settleDetectedPersonInPointedMask(
  mask: Float32Array, personAlpha: Uint8Array, work: { width: number; height: number; rgba: Uint8Array },
  clickX: number, clickY: number, excludePeople: boolean, hasPortraitEvidence: boolean,
): Float32Array | null {
  const { width, height, rgba } = work;
  const click = clickY * width + clickX;
  if (mask[click]! < 0.5) return null;
  const person = Uint8Array.from(personAlpha, alpha => alpha >= 128 ? 1 : 0);
  const band = Math.max(2, Math.round(Math.max(width, height) * 0.006));
  const nearPerson = dilate(person, width, height, band);
  const { labels: candidateLabels } = labelComponents(Uint8Array.from(mask, value => value >= 0.5 ? 1 : 0), width, height, 8);
  const root = candidateLabels[click]!;
  let joinsPerson = false;
  for (let i = 0; i < mask.length && !joinsPerson; i += 1) {
    joinsPerson = candidateLabels[i] === root && nearPerson[i] === 1;
  }
  const toAlpha = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 255);
  if (!joinsPerson) {
    return subjectCutoutNeedsEdgeCheck(measureSubjectCutoutQuality(width, height, rgba, Uint8Array.from(mask, toAlpha)))
      ? null : mask;
  }
  if (!hasPortraitEvidence || nearPerson[click]) return null;
  if (!excludePeople && subjectMatteInteriorHoleFraction(width, height, personAlpha, rgba) >= 0.0002) return null;
  const outsidePerson = Uint8Array.from(candidateLabels, (id, i) => id === root && !nearPerson[i] ? 1 : 0);
  const { labels } = labelComponents(outsidePerson, width, height, 8);
  const clickedPart = labels[click]!;
  const object = Uint8Array.from(labels, (label, i) => label === clickedPart ? toAlpha(mask[i]!) : 0);
  if (subjectCutoutNeedsEdgeCheck(measureSubjectCutoutQuality(width, height, rgba, object))) return null;

  const objectRim = excludePeople ? null : dilate(Uint8Array.from(object, value => value >= 128 ? 1 : 0), width, height, band + 1);
  return Float32Array.from(object, (value, i) => {
    if (value > 0) return mask[i]!;
    if (!objectRim) return 0;
    // Only bridge the gap right next to the clicked object. A piece of wall connected through
    // the person falls outside that seam.
    const seam = nearPerson[i] && objectRim[i] && candidateLabels[i] === root ? mask[i]! : 0;
    return Math.max(seam, personAlpha[i]! / 255);
  });
}

/**
 * Isolates the object or background under `(docX, docY)` using the on-device Subject/Background
 * segmenter combined with adaptive colour-connected component isolation. Co-located in the
 * marketplace-batch chunk alongside `computeSubjectCutout` so opening Ask downloads none of it
 * until a person actually clicks a point on the photo.
 */
export async function isolatePointedObjectMask(options: IsolatePointedObjectOptions): Promise<Float32Array | null> {
  const { sample, docWidth, docHeight, docX, docY, documentId, signal, defaultFeatherRadiusPx } = options;
  if (signal.aborted) return null;

  const work = downsamplePixelBuffer(sample, WORK_MAX_EDGE);
  const wx = clampInt((docX / docWidth) * work.width, 0, work.width - 1);
  const wy = clampInt((docY / docHeight) * work.height, 0, work.height - 1);
  const workBuffer: PixelBuffer = { width: work.width, height: work.height, data: work.rgba };

  let cutout: PointObjectCutoutResult | null = null;
  try {
    const runner = options.computeCutout ?? ((source, sig) => computeSubjectCutout(source, sig));
    cutout = await runner(
      { width: work.width, height: work.height, rgba: work.rgba, documentId },
      signal,
    );
  } catch {
    if (signal.aborted) return null;
    cutout = null;
  }
  if (signal.aborted) return null;

  const fuzzyCandidates = [14, 21, 28, 38].map((threshold) => {
    const selected = fuzzySelect(workBuffer, wx, wy, {
      threshold,
      criterion: 'composite',
      antialias: true,
      diagonal: true,
    });
    const rawComp = connectedComponentAt(selected.data, work.width, work.height, wx, wy, 0.35) ?? selected.data;
    const closed = closeBinaryMask(rawComp, work.width, work.height, 1);
    const filled = fillSmallInteriorHoles(closed, work.width, work.height);
    return { threshold, mask: filled, stats: measureBinaryMask(filled, work.width, work.height) };
  });

  const readBusyPointMask = (regionMask?: Uint8Array): Float32Array | null => {
    const pointed = segmentBusySceneSubject(workBuffer, null, {
      point: { x: (wx + 0.5) / work.width, y: (wy + 0.5) / work.height },
      ...(regionMask ? { regionMask } : {}),
    });
    return pointed?.status === 'cutout' && pointed.alpha[wy * work.width + wx]! >= 96
      ? Float32Array.from(pointed.alpha, v => v / 255) : null;
  };

  let chosenWorkMask: Float32Array | null = null;
  // Only the person model's own matte outlines the person; a contrast recovery beside a face does not.
  const detectedPerson = cutout && cutout.alpha.length === work.width * work.height && cutout.faceGrid && cutout.method === 'portrait'
    ? cutout.alpha : null;

  if (cutout && cutout.alpha.length === work.width * work.height) {
    const cutoutLowConfidence = assessSubjectMatteConfidenceV1({
      width: work.width,
      height: work.height,
      rgba: work.rgba,
      subjectAlpha: cutout.alpha,
      method: cutout.method,
      hasFace: Boolean(cutout.faceGrid),
    }) === 'low';
    const clickedSubjectAlpha = cutout.alpha[wy * work.width + wx]!;
    if (clickedSubjectAlpha < 96) {
      if (cutoutLowConfidence || (options.preferWholeSubject && detectedPerson)) chosenWorkMask = readBusyPointMask();
      if (!chosenWorkMask) {
        const boundedProp = fuzzyCandidates.find(
          (cand) =>
            cand.stats.coverage >= 0.002
            && cand.stats.coverage <= (cutoutLowConfidence ? 0.45 : 0.22)
            && cand.stats.borderTouches <= (cutoutLowConfidence ? 2 : 1)
            && cand.stats.compactness <= (cutoutLowConfidence ? 24 : 16),
        );
        if (boundedProp) {
          chosenWorkMask = boundedProp.mask;
        } else if (!cutoutLowConfidence && !(options.preferWholeSubject && detectedPerson)) {
          const bgMask = new Float32Array(work.width * work.height);
          for (let i = 0; i < cutout.alpha.length; i += 1) {
            bgMask[i] = (255 - cutout.alpha[i]!) / 255;
          }
          chosenWorkMask = bgMask;
        }
      }
    } else {
      let bestSubMask: Float32Array | null = null;
      // Subject-confirmation clicks keep the whole matte; ordinary marks may still target an interior detail.
      if (!options.preferWholeSubject) {
        let subjectPixels = 0;
        for (let i = 0; i < cutout.alpha.length; i += 1) {
          if (cutout.alpha[i]! >= 96) subjectPixels += 1;
        }
        let bestSubScore = -Infinity;
        for (const cand of fuzzyCandidates) {
          const selected = fuzzySelect(workBuffer, wx, wy, {
            threshold: cand.threshold,
            criterion: 'composite',
            antialias: true,
            diagonal: false,
          });
          const clipped = new Float32Array(work.width * work.height);
          for (let i = 0; i < clipped.length; i += 1) {
            if (selected.data[i]! >= 0.5 && cutout.alpha[i]! >= 48) clipped[i] = 1;
          }
          const comp = connectedComponentAt(clipped, work.width, work.height, wx, wy, 0.5);
          if (!comp) continue;
          const closedComp = fillSmallInteriorHoles(
            closeBinaryMask(comp, work.width, work.height, 1),
            work.width,
            work.height,
          );
          const stats = measureBinaryMask(closedComp, work.width, work.height);
          const subjectShare = subjectPixels > 0 ? stats.area / subjectPixels : 1;
          const sep = localBoundaryRgbSeparation(
            work.rgba,
            closedComp,
            cutout.alpha,
            work.width,
            work.height,
          );
          if (
            stats.coverage >= 0.002
            && subjectShare >= 0.008
            && subjectShare <= 0.65
            && stats.compactness <= 26
            && sep >= Math.max(DETAIL_MIN_SEPARATION, cand.threshold * 1.15)
            && silhouetteContactFraction(closedComp, cutout.alpha, work.width, work.height) <= DETAIL_MAX_SILHOUETTE_CONTACT
          ) {
            const score = sep * 1.15 - stats.compactness * 1.3;
            if (score > bestSubScore) {
              bestSubScore = score;
              bestSubMask = closedComp;
            }
          }
        }
      }
      if (bestSubMask) {
        chosenWorkMask = bestSubMask;
      }
      if (!chosenWorkMask) {
        const normalizedSubject = Float32Array.from(cutout.alpha, (v) => v / 255);
        const subjectComp = connectedComponentAt(normalizedSubject, work.width, work.height, wx, wy, 0.35);
        chosenWorkMask = subjectComp
          ? Float32Array.from(subjectComp, (v, i) => (v > 0 ? normalizedSubject[i]! : 0))
          : normalizedSubject;
      }
    }
  }

  if (!chosenWorkMask && options.preferWholeSubject) chosenWorkMask = readBusyPointMask();
  // No subject matte (a busy table, several things in view): the point-prompted segmenter outlines the object under
  // the click. A colour flood is only the fallback, because on a shaded or textured object it stops at the first
  // change of light and returns a stripe of it.
  if (!chosenWorkMask && !cutout) chosenWorkMask = objectSizedMask(readBusyPointMask(), work.width, work.height);

  if (!chosenWorkMask) {
    let best: (typeof fuzzyCandidates)[number] | null = null;
    let bestScore = -Infinity;
    for (const cand of fuzzyCandidates) {
      const { coverage, compactness, borderTouches } = cand.stats;
      if (coverage < 0.001 || coverage > 0.94) continue;
      const score = -compactness - borderTouches * 2.5 - Math.abs(Math.log10(Math.max(0.001, coverage) / 0.08)) * 4;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    if (best) {
      chosenWorkMask = best.mask;
    }
  }

  if (!chosenWorkMask && !options.preferWholeSubject) chosenWorkMask = readBusyPointMask();

  if (options.preferWholeSubject && chosenWorkMask) {
    if (options.excludePeople && cutout?.faceGrid && (!detectedPerson || detectedPerson[wy * work.width + wx]! >= 96)) {
      chosenWorkMask = null;
    } else if (detectedPerson && detectedPerson[wy * work.width + wx]! < 96) {
      const hasPortraitEvidence = cutout?.faceGrid?.portraitEvidence === true;
      const settle = (candidate: Float32Array) => settleDetectedPersonInPointedMask(
        candidate, detectedPerson, work, wx, wy, options.excludePeople === true, hasPortraitEvidence,
      );
      chosenWorkMask = settle(chosenWorkMask);
      if (!chosenWorkMask && hasPortraitEvidence) {
        // A second solve starts with the visible product separated from the person, so similar
        // colors on either side of their outline cannot connect through their clothes.
        const outsidePerson = Uint8Array.from(detectedPerson, value => value < 96 ? 255 : 0);
        const pointed = readBusyPointMask(outsidePerson);
        if (pointed) chosenWorkMask = settle(pointed);
      }
    }
  }

  if (!chosenWorkMask) {
    const spotRadius = Math.max(4, Math.round(Math.min(work.width, work.height) * 0.08));
    chosenWorkMask = options.fallbackSpot(wx, wy, spotRadius, work.width, work.height);
  }

  const totalDocPixels = docWidth * docHeight;
  if (totalDocPixels > DIRECT_FEATHER_MAX_PIXELS) {
    const workFeather = Math.max(2, Math.round((defaultFeatherRadiusPx * work.width) / docWidth));
    const featheredWork = options.featherMask(chosenWorkMask, work.width, work.height, workFeather);
    return upsampleMaskBilinear(featheredWork, work.width, work.height, docWidth, docHeight);
  }

  const fullRaw = upsampleMaskBilinear(chosenWorkMask, work.width, work.height, docWidth, docHeight);
  return options.featherMask(fullRaw, docWidth, docHeight, defaultFeatherRadiusPx);
}
