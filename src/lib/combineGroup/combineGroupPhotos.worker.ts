/**
 * Web Worker for Edit -> Combine Group Photos.
 * Decodes photos off the main thread, runs coarse-to-fine + full-res patch alignment, verifies same-scene honestly,
 * renders fast interactive spot thumbnails & seam-blended previews, and produces full-resolution layered patches.
 */

import {
  alignGrayImages,
  applySimilarity,
  composeSimilarity,
  IDENTITY_SIMILARITY,
  invertSimilarity,
  refineOnFullResPatches,
  rescaleSimilarity,
  rgbaToGrayFloat,
  scoreShotQuality,
  selectRefinementPatchCenters,
  sourceBoundsForDstRect,
  transformScaleAndAngle,
  warpRgbaRegionBicubic,
  type FullResPatchPair,
  type GrayImage,
  type RectBounds,
  type SceneVerification,
  type SimilarityTransform,
} from './alignGroupPhotos';
import type {
  AlignedShotInfo,
  CombineGroupWorkerRequest,
  CombineGroupWorkerResponse,
  FullResPatchLayer,
  GroupPhotoInput,
  GroupPhotoPick,
  PreviewSeamOutline,
  SpotThumbnail,
} from './combineGroupProtocol';
import { blendGroupPatch, compositePatchLinear } from './seamBlend';

const PREVIEW_MAX_EDGE = 1600;
const ALIGN_WORK_MAX_EDGE = 1000;
const BASE_THUMB_MAX_EDGE = 120;
const SPOT_THUMB_SIZE = 112;
const FULL_PATCH_SIZE = 96;
const STRIP_ROWS = 1024;
const MAX_TILE_EDGE = 1400;

interface StoredShot {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly file: File;
  readonly width: number;
  readonly height: number;
  readonly qualityScore: number;
  readonly sameScene: boolean;
  /** Backward similarity transform from `refIndex` full-res coordinates to this shot's full-res coordinates. */
  readonly transform: SimilarityTransform;
  readonly verification: SceneVerification;
  /** This shot's own unwarped preview RGBA (`previewWidth x previewHeight`, <= PREVIEW_MAX_EDGE), or null if not same scene. */
  readonly nativePreview: Uint8Array | null;
  readonly previewWidth: number;
  readonly previewHeight: number;
}

interface WorkerState {
  readonly refIndex: number;
  readonly refWidth: number;
  readonly refHeight: number;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly shots: readonly StoredShot[];
}

let session: WorkerState | null = null;

const workerScope = self as unknown as {
  postMessage: (message: CombineGroupWorkerResponse, transfer: Transferable[]) => void;
};

function post(message: CombineGroupWorkerResponse, transfer: Transferable[] = []): void {
  workerScope.postMessage(message, transfer);
}

function reportProgress(requestId: number, fraction: number, step: string): void {
  post({ kind: 'progress', requestId, fraction: Math.max(0, Math.min(1, fraction)), step });
}

async function decodeBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, {
      colorSpaceConversion: 'default',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
  } catch {
    throw new Error(`Could not read "${file.name}". Choose standard photo files such as JPEG, PNG, WebP, HEIC or TIFF.`);
  }
}

function readBitmapScaledRgba(bitmap: ImageBitmap, outW: number, outH: number): Uint8Array {
  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare an image surface in this browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, outW, outH);
  const data = ctx.getImageData(0, 0, outW, outH).data;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function readBitmapSubrectRgba(bitmap: ImageBitmap, rect: RectBounds): Uint8Array {
  const canvas = new OffscreenCanvas(rect.w, rect.h);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare an image surface in this browser.');
  ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  const data = ctx.getImageData(0, 0, rect.w, rect.h).data;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function readBitmapFullRgbaStripped(bitmap: ImageBitmap): Uint8Array {
  const w = bitmap.width;
  const h = bitmap.height;
  const out = new Uint8Array(w * h * 4);
  const bandH = Math.min(STRIP_ROWS, h);
  const canvas = new OffscreenCanvas(w, bandH);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare an image surface in this browser.');
  for (let y = 0; y < h; y += bandH) {
    const rows = Math.min(bandH, h - y);
    ctx.clearRect(0, 0, w, rows);
    ctx.drawImage(bitmap, 0, y, w, rows, 0, 0, w, rows);
    const data = ctx.getImageData(0, 0, w, rows).data;
    out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), y * w * 4);
  }
  return out;
}

function extractPatchGray(bitmap: ImageBitmap, rect: RectBounds): Float32Array {
  const rgba = readBitmapSubrectRgba(bitmap, rect);
  return rgbaToGrayFloat(rgba, rect.w, rect.h).data;
}

function fitEdge(w: number, h: number, maxEdge: number): { readonly w: number; readonly h: number } {
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w, h };
  const s = maxEdge / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

function clampRect(x: number, y: number, w: number, h: number, maxW: number, maxH: number): RectBounds | null {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(maxW, Math.ceil(x + w));
  const y1 = Math.min(maxH, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function extractSubrect(rgba: Uint8Array, fullW: number, rect: RectBounds): Uint8Array {
  const out = new Uint8Array(rect.w * rect.h * 4);
  const rowBytes = rect.w * 4;
  for (let py = 0; py < rect.h; py += 1) {
    const srcStart = ((rect.y + py) * fullW + rect.x) * 4;
    out.set(rgba.subarray(srcStart, srcStart + rowBytes), py * rowBytes);
  }
  return out;
}

function rectsIntersect(a: RectBounds, b: RectBounds): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Composites the intersecting portion of `srcPatch`/`srcMask` (in `srcBounds`) onto `dstRgba` (in `dstBounds`). */
function compositeRectOverlapLinear(
  dstRgba: Uint8Array,
  dstBounds: RectBounds,
  srcPatch: Uint8Array,
  srcMask: Uint8Array,
  srcBounds: RectBounds,
): void {
  const x0 = Math.max(dstBounds.x, srcBounds.x);
  const y0 = Math.max(dstBounds.y, srcBounds.y);
  const x1 = Math.min(dstBounds.x + dstBounds.w, srcBounds.x + srcBounds.w);
  const y1 = Math.min(dstBounds.y + dstBounds.h, srcBounds.y + srcBounds.h);
  if (x1 <= x0 || y1 <= y0) return;
  const iw = x1 - x0;
  const ih = y1 - y0;
  const subPatch = extractSubrect(srcPatch, srcBounds.w, { x: x0 - srcBounds.x, y: y0 - srcBounds.y, w: iw, h: ih });
  const subMask = new Uint8Array(iw * ih);
  for (let py = 0; py < ih; py += 1) {
    const srcOff = (y0 - srcBounds.y + py) * srcBounds.w + (x0 - srcBounds.x);
    subMask.set(srcMask.subarray(srcOff, srcOff + iw), py * iw);
  }
  compositePatchLinear(dstRgba, dstBounds.w, dstBounds.h, x0 - dstBounds.x, y0 - dstBounds.y, iw, ih, subPatch, subMask);
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

async function handleAlign(requestId: number, inputs: readonly GroupPhotoInput[]): Promise<void> {
  if (inputs.length < 2 || inputs.length > 5) {
    post({ kind: 'error', requestId, message: 'Choose between two and five photos.' });
    return;
  }

  const bitmaps: ImageBitmap[] = [];
  const workGrays: GrayImage[] = [];
  const qualityScores: number[] = [];
  const thumbs: { w: number; h: number; rgba: Uint8Array }[] = [];

  try {
    // 1. Decode every shot and score sharpness + exposure to pick the best untouched base shot.
    for (let i = 0; i < inputs.length; i += 1) {
      const input = inputs[i]!;
      reportProgress(requestId, (i / inputs.length) * 0.25, `Reading photo ${(i + 1).toString()} of ${inputs.length.toString()}…`);
      const bitmap = await decodeBitmap(input.file);
      bitmaps.push(bitmap);
      const workSize = fitEdge(bitmap.width, bitmap.height, ALIGN_WORK_MAX_EDGE);
      const workRgba = readBitmapScaledRgba(bitmap, workSize.w, workSize.h);
      const gray = rgbaToGrayFloat(workRgba, workSize.w, workSize.h);
      workGrays.push(gray);
      qualityScores.push(scoreShotQuality(gray));
      const thumbSize = fitEdge(bitmap.width, bitmap.height, BASE_THUMB_MAX_EDGE);
      const thumbRgba = readBitmapScaledRgba(bitmap, thumbSize.w, thumbSize.h);
      thumbs.push({ w: thumbSize.w, h: thumbSize.h, rgba: thumbRgba });
    }

    // Order candidates sharpest/best-exposed first; if the top shot is an unrelated outlier among 3-5 photos,
    // fall back to the next candidate so the matching group still combines cleanly.
    const rankedIndices = inputs.map((_, i) => i).sort((a, b) => qualityScores[b]! - qualityScores[a]!);
    let refIndex = rankedIndices[0]!;
    let alignedMap = new Map<number, ReturnType<typeof alignGrayImages>>();
    for (let attempt = 0; attempt < rankedIndices.length - 1; attempt += 1) {
      const candidateRef = rankedIndices[attempt]!;
      const candidateGray = workGrays[candidateRef]!;
      const trialMap = new Map<number, ReturnType<typeof alignGrayImages>>();
      let matches = 1;
      for (let i = 0; i < inputs.length; i += 1) {
        if (i === candidateRef) continue;
        reportProgress(
          requestId,
          0.25 + ((i + 1) / (inputs.length * 2)) * 0.35,
          `Lining up photo ${(i + 1).toString()} of ${inputs.length.toString()}…`,
        );
        const res = alignGrayImages(candidateGray, workGrays[i]!);
        trialMap.set(i, res);
        if (res.verification.sameScene) matches += 1;
      }
      refIndex = candidateRef;
      alignedMap = trialMap;
      if (matches >= 2) break;
    }

    const refBitmap = bitmaps[refIndex]!;
    const refW = refBitmap.width;
    const refH = refBitmap.height;
    const refGray = workGrays[refIndex]!;
    const previewSize = fitEdge(refW, refH, PREVIEW_MAX_EDGE);
    const previewW = previewSize.w;
    const previewH = previewSize.h;

    const storedShots: StoredShot[] = new Array<StoredShot>(inputs.length);
    const refPreviewRgba = readBitmapScaledRgba(refBitmap, previewW, previewH);
    const refVerification: SceneVerification = {
      sameScene: true,
      overlapFraction: 1,
      globalZncc: 1,
      medianBlockZncc: 1,
      agreeingBlockFraction: 1,
      gradientAgreement: 1,
      scale: 1,
      rotationDeg: 0,
    };

    storedShots[refIndex] = {
      index: refIndex,
      id: inputs[refIndex]!.id,
      name: inputs[refIndex]!.name,
      file: inputs[refIndex]!.file,
      width: refW,
      height: refH,
      qualityScore: qualityScores[refIndex]!,
      sameScene: true,
      transform: IDENTITY_SIMILARITY,
      verification: refVerification,
      nativePreview: refPreviewRgba,
      previewWidth: previewW,
      previewHeight: previewH,
    };

    // 2. Refine every matching shot on native full-res patches and keep its unwarped preview copy.
    const otherIndices = inputs.map((_, i) => i).filter((i) => i !== refIndex);
    for (let stepIdx = 0; stepIdx < otherIndices.length; stepIdx += 1) {
      const idx = otherIndices[stepIdx]!;
      const shot = inputs[idx]!;
      const srcBitmap = bitmaps[idx]!;
      const srcW = srcBitmap.width;
      const srcH = srcBitmap.height;
      const srcGray = workGrays[idx]!;
      const baseFrac = 0.6 + (stepIdx / otherIndices.length) * 0.35;
      reportProgress(
        requestId,
        baseFrac,
        `Refining photo ${(stepIdx + 2).toString()} of ${inputs.length.toString()}…`,
      );

      const aligned = alignedMap.get(idx) ?? alignGrayImages(refGray, srcGray);
      let fullTransform = rescaleSimilarity(aligned.transform, refGray.width, srcGray.width, refW, srcW, srcGray.height, srcH);
      const verification = aligned.verification;

      if (verification.sameScene) {
        // Stage 3: refine directly on native full-resolution patches for < 0.2 px edge accuracy at 24 MP.
        const centers = selectRefinementPatchCenters(
          refGray,
          srcGray,
          aligned.transform,
          aligned.gain,
          aligned.bias,
          refW,
          refH,
        );
        const halfP = Math.floor(FULL_PATCH_SIZE * 0.5);
        const srcPad = 20;
        const patches: FullResPatchPair[] = [];
        for (const center of centers) {
          const refRect = clampRect(center.x - halfP, center.y - halfP, FULL_PATCH_SIZE, FULL_PATCH_SIZE, refW, refH);
          if (!refRect || refRect.w < 32 || refRect.h < 32) continue;
          const mapped = applySimilarity(fullTransform, center.x, center.y, refW, refH, srcW, srcH);
          const { scale } = transformScaleAndAngle(fullTransform);
          const srcHalf = Math.ceil(halfP * Math.max(1, scale)) + srcPad;
          const srcRect = clampRect(mapped.u - srcHalf, mapped.v - srcHalf, srcHalf * 2, srcHalf * 2, srcW, srcH);
          if (!srcRect || srcRect.w < 40 || srcRect.h < 40) continue;
          patches.push({
            refPatch: extractPatchGray(refBitmap, refRect),
            refPatchW: refRect.w,
            refPatchH: refRect.h,
            refOriginX: refRect.x,
            refOriginY: refRect.y,
            srcPatch: extractPatchGray(srcBitmap, srcRect),
            srcPatchW: srcRect.w,
            srcPatchH: srcRect.h,
            srcOriginX: srcRect.x,
            srcOriginY: srcRect.y,
          });
        }
        if (patches.length >= 4) {
          const refined = refineOnFullResPatches(
            patches,
            fullTransform,
            aligned.gain,
            aligned.bias,
            refW,
            refH,
            srcW,
            srcH,
            8,
          );
          const checkScale = transformScaleAndAngle(refined.transform);
          const expectedFullScale = Math.hypot(srcW, srcH) / Math.max(1, Math.hypot(refW, refH));
          const relFullScale = checkScale.scale / expectedFullScale;
          if (relFullScale >= 0.78 && relFullScale <= 1.28 && Math.abs(checkScale.rotationDeg) <= 18) {
            fullTransform = refined.transform;
          }
        }
      }

      // Keep this shot's own unwarped preview so switching Base photo never adds foreign borders or crops edges.
      let nativePreview: Uint8Array | null = null;
      let shotPrevW = 0;
      let shotPrevH = 0;
      if (verification.sameScene) {
        reportProgress(requestId, baseFrac + (0.45 / otherIndices.length), 'Preparing preview…');
        const shotPrevSize = fitEdge(srcW, srcH, PREVIEW_MAX_EDGE);
        shotPrevW = shotPrevSize.w;
        shotPrevH = shotPrevSize.h;
        nativePreview = readBitmapScaledRgba(srcBitmap, shotPrevW, shotPrevH);
      }

      storedShots[idx] = {
        index: idx,
        id: shot.id,
        name: shot.name,
        file: shot.file,
        width: srcW,
        height: srcH,
        qualityScore: qualityScores[idx]!,
        sameScene: verification.sameScene,
        transform: fullTransform,
        verification,
        nativePreview,
        previewWidth: shotPrevW,
        previewHeight: shotPrevH,
      };
    }

    session = {
      refIndex,
      refWidth: refW,
      refHeight: refH,
      previewWidth: previewW,
      previewHeight: previewH,
      shots: storedShots,
    };

    const matchedCount = storedShots.filter((s) => s.sameScene).length;
    const transfer: Transferable[] = [];
    const shotsInfo: AlignedShotInfo[] = storedShots.map((s, i) => {
      const thumbCopy = thumbs[i]!.rgba.slice();
      transfer.push(thumbCopy.buffer);
      return {
        index: s.index,
        id: s.id,
        name: s.name,
        width: s.width,
        height: s.height,
        previewWidth: s.previewWidth,
        previewHeight: s.previewHeight,
        qualityScore: s.qualityScore,
        sameScene: s.sameScene,
        transform: s.transform,
        verification: s.verification,
        thumbWidth: thumbs[i]!.w,
        thumbHeight: thumbs[i]!.h,
        thumbRgba: thumbCopy.buffer,
      };
    });

    const previewCopy = refPreviewRgba.slice();
    transfer.push(previewCopy.buffer);
    reportProgress(requestId, 1, 'Ready');
    post(
      {
        kind: 'aligned',
        requestId,
        refWidth: refW,
        refHeight: refH,
        previewWidth: previewW,
        previewHeight: previewH,
        bestBaseIndex: refIndex,
        shots: shotsInfo,
        previewRgba: previewCopy.buffer,
        matchedCount,
      },
      transfer,
    );
  } finally {
    // Release full-resolution bitmaps immediately so interactive editing stays under ~30 MB.
    for (const bmp of bitmaps) bmp.close();
  }
}

function handleSampleSpot(requestId: number, baseIndex: number, cx: number, cy: number, radius: number): void {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No photos are aligned yet.' });
    return;
  }
  const { refIndex, refWidth: rw, refHeight: rh, shots } = session;
  const baseShot = shots[baseIndex];
  if (!baseShot?.nativePreview) {
    post({ kind: 'error', requestId, message: 'The chosen base shot is unavailable.' });
    return;
  }

  const bw = baseShot.width;
  const bh = baseShot.height;
  const bpw = baseShot.previewWidth;
  const bph = baseShot.previewHeight;
  const refToBase = baseIndex === refIndex ? IDENTITY_SIMILARITY : baseShot.transform;
  const baseToRef = invertSimilarity(refToBase);
  const { scale: baseScale } = transformScaleAndAngle(refToBase);

  const centerBase = baseIndex === refIndex
    ? { u: cx, v: cy }
    : applySimilarity(refToBase, cx, cy, rw, rh, bw, bh);
  const scaleX = bpw / bw;
  const scaleY = bph / bh;
  const pcx = centerBase.u * scaleX;
  const pcy = centerBase.v * scaleY;
  const pr = Math.max(14, radius * baseScale * Math.min(scaleX, scaleY) * 1.35);
  // Keep spot crops strictly square in the base shot's native frame so thumbnails never stretch faces.
  const cropSide = Math.min(bpw, bph, Math.max(16, Math.round(pr * 2)));
  const x0 = Math.max(0, Math.min(bpw - cropSide, Math.round(pcx - cropSide * 0.5)));
  const y0 = Math.max(0, Math.min(bph - cropSide, Math.round(pcy - cropSide * 0.5)));
  const outSize = SPOT_THUMB_SIZE;

  const samples: SpotThumbnail[] = [];
  const transfer: Transferable[] = [];

  for (const shot of shots) {
    if (!shot.sameScene || !shot.nativePreview) continue;
    const src = shot.nativePreview;
    const spw = shot.previewWidth;
    const sph = shot.previewHeight;
    const isBase = shot.index === baseIndex;
    const baseToSrcFull = isBase
      ? IDENTITY_SIMILARITY
      : baseIndex === refIndex
        ? shot.transform
        : composeSimilarity(shot.transform, baseToRef);
    const basePrevToSrcPrev = isBase
      ? IDENTITY_SIMILARITY
      : rescaleSimilarity(baseToSrcFull, bw, shot.width, bpw, spw, shot.height, sph);

    const out = new Uint8Array(outSize * outSize * 4);
    let opaqueCount = 0;
    for (let oy = 0; oy < outSize; oy += 1) {
      const by = y0 + ((oy + 0.5) * cropSide) / outSize - 0.5;
      const oRow = oy * outSize * 4;
      for (let ox = 0; ox < outSize; ox += 1) {
        const bx = x0 + ((ox + 0.5) * cropSide) / outSize - 0.5;
        let sx = bx;
        let sy = by;
        if (!isBase) {
          const mapped = applySimilarity(basePrevToSrcPrev, bx, by, bpw, bph, spw, sph);
          sx = mapped.u;
          sy = mapped.v;
        }
        if (sx < 0 || sy < 0 || sx > spw - 1 || sy > sph - 1) continue;
        const ix0 = Math.floor(sx);
        const iy0 = Math.floor(sy);
        const ix1 = Math.min(spw - 1, ix0 + 1);
        const iy1 = Math.min(sph - 1, iy0 + 1);
        const fx = sx - ix0;
        const fy = sy - iy0;
        const i00 = (iy0 * spw + ix0) * 4;
        const i10 = (iy0 * spw + ix1) * 4;
        const i01 = (iy1 * spw + ix0) * 4;
        const i11 = (iy1 * spw + ix1) * 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        const oIdx = oRow + ox * 4;
        out[oIdx] = Math.round(src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11);
        out[oIdx + 1] = Math.round(src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11);
        out[oIdx + 2] = Math.round(src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11);
        const alpha = Math.round(src[i00 + 3]! * w00 + src[i10 + 3]! * w10 + src[i01 + 3]! * w01 + src[i11 + 3]! * w11);
        out[oIdx + 3] = alpha;
        if (alpha >= 245) opaqueCount += 1;
      }
    }

    const mappedCenter = isBase
      ? { u: pcx, v: pcy }
      : applySimilarity(basePrevToSrcPrev, pcx, pcy, bpw, bph, spw, sph);
    let centerOpaque = false;
    if (mappedCenter.u >= 0 && mappedCenter.v >= 0 && mappedCenter.u <= spw - 1 && mappedCenter.v <= sph - 1) {
      const cIdx = (Math.round(mappedCenter.v) * spw + Math.round(mappedCenter.u)) * 4;
      centerOpaque = src[cIdx + 3]! >= 245;
    }
    const covered = centerOpaque && opaqueCount >= outSize * outSize * 0.45;
    transfer.push(out.buffer);
    samples.push({
      shotIndex: shot.index,
      name: shot.name,
      covered,
      width: outSize,
      height: outSize,
      rgba: out.buffer,
    });
  }

  post({ kind: 'spot-samples', requestId, samples }, transfer);
}

function handleRenderPreview(requestId: number, baseIndex: number, picks: readonly GroupPhotoPick[]): void {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No photos are aligned yet.' });
    return;
  }
  const { refIndex, refWidth: rw, refHeight: rh, shots } = session;
  const baseShot = shots[baseIndex];
  if (!baseShot?.nativePreview) {
    post({ kind: 'error', requestId, message: 'The chosen base shot is unavailable.' });
    return;
  }

  const bw = baseShot.width;
  const bh = baseShot.height;
  const bpw = baseShot.previewWidth;
  const bph = baseShot.previewHeight;
  const refToBase = baseIndex === refIndex ? IDENTITY_SIMILARITY : baseShot.transform;
  const baseToRef = invertSimilarity(refToBase);
  const { scale: baseScale } = transformScaleAndAngle(refToBase);

  // Start directly from the chosen base shot's clean native preview frame — no foreign border backfill.
  const composite = baseShot.nativePreview.slice();
  const scaleX = bpw / bw;
  const scaleY = bph / bh;
  const scaleAvg = Math.min(scaleX, scaleY);
  const outlines: PreviewSeamOutline[] = [];

  for (const pick of picks) {
    const srcShot = shots[pick.shotIndex];
    if (!srcShot?.nativePreview || pick.shotIndex === baseIndex) continue;
    const centerBase = baseIndex === refIndex
      ? { u: pick.cx, v: pick.cy }
      : applySimilarity(refToBase, pick.cx, pick.cy, rw, rh, bw, bh);
    const pcx = centerBase.u * scaleX;
    const pcy = centerBase.v * scaleY;
    const pr = Math.max(8, pick.radius * baseScale * scaleAvg);
    const pad = Math.ceil(pr * 1.65) + 8;
    const rect = clampRect(pcx - pad, pcy - pad, pad * 2, pad * 2, bpw, bph);
    if (!rect || rect.w < 8 || rect.h < 8) continue;

    const baseToSrcFull = baseIndex === refIndex
      ? srcShot.transform
      : composeSimilarity(srcShot.transform, baseToRef);
    const basePrevToSrcPrev = rescaleSimilarity(
      baseToSrcFull,
      bw,
      srcShot.width,
      bpw,
      srcShot.previewWidth,
      srcShot.height,
      srcShot.previewHeight,
    );
    const srcSub = warpRgbaRegionBicubic(
      srcShot.nativePreview,
      srcShot.previewWidth,
      srcShot.previewHeight,
      0,
      0,
      srcShot.previewWidth,
      srcShot.previewHeight,
      bpw,
      bph,
      rect,
      basePrevToSrcPrev,
    );
    const baseSub = extractSubrect(composite, bpw, rect);
    const localCx = pcx - rect.x;
    const localCy = pcy - rect.y;
    const blended = blendGroupPatch(baseSub, srcSub, rect.w, rect.h, localCx, localCy, pr, {
      left: rect.x === 0,
      top: rect.y === 0,
      right: rect.x + rect.w >= bpw,
      bottom: rect.y + rect.h >= bph,
    });
    compositePatchLinear(composite, bpw, bph, rect.x, rect.y, rect.w, rect.h, blended.patchRgba, blended.maskAlpha8);

    const nAngles = blended.seamRadii.length;
    const points: { x: number; y: number }[] = [];
    for (let a = 0; a < nAngles; a += 3) {
      const phi = (a * 2 * Math.PI) / nAngles;
      const r = blended.seamRadii[a]!;
      points.push({
        x: Math.max(0, Math.min(1, (pcx + r * Math.cos(phi)) / bpw)),
        y: Math.max(0, Math.min(1, (pcy + r * Math.sin(phi)) / bph)),
      });
    }
    outlines.push({ pickId: pick.id, points });
  }

  post(
    {
      kind: 'preview-rendered',
      requestId,
      width: bpw,
      height: bph,
      rgba: composite.buffer,
      outlines,
    },
    [composite.buffer],
  );
}

/**
 * Renders a true 1:1 full-resolution viewport tile in the chosen base shot's native frame for `100%` zoom,
 * using the exact same patch bounds, bicubic warp, and seam blend as `handleBuildFullRes` while keeping
 * peak memory strictly bounded to the visible tile and intersecting patches.
 */
async function handleRenderTile(
  requestId: number,
  baseIndex: number,
  picks: readonly GroupPhotoPick[],
  reqX: number,
  reqY: number,
  reqW: number,
  reqH: number,
): Promise<void> {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No photos are aligned yet.' });
    return;
  }
  const { shots, refIndex, refWidth, refHeight } = session;
  const baseShot = shots[baseIndex];
  if (!baseShot || !baseShot.sameScene) {
    post({ kind: 'error', requestId, message: 'The chosen base shot is unavailable.' });
    return;
  }

  const outW = baseShot.width;
  const outH = baseShot.height;
  const clampedW = Math.min(MAX_TILE_EDGE, Math.max(1, Math.round(reqW)));
  const clampedH = Math.min(MAX_TILE_EDGE, Math.max(1, Math.round(reqH)));
  const tileRect = clampRect(reqX, reqY, clampedW, clampedH, outW, outH);
  if (!tileRect) {
    post({ kind: 'error', requestId, message: 'The requested 100% tile is outside the photo.' });
    return;
  }

  const refToBase = baseIndex === refIndex ? IDENTITY_SIMILARITY : baseShot.transform;
  const baseToRef = invertSimilarity(refToBase);
  const { scale: baseScale } = transformScaleAndAngle(refToBase);
  const activePicks = picks.filter((p) => p.shotIndex !== baseIndex && shots[p.shotIndex]?.sameScene);

  const decodedCache = new Map<number, ImageBitmap>();
  const baseBitmap = await decodeBitmap(baseShot.file);
  try {
    const tileOriginal = readBitmapSubrectRgba(baseBitmap, tileRect);
    if (activePicks.length === 0) {
      const buf = tileOriginal.buffer as ArrayBuffer;
      post(
        {
          kind: 'tile-rendered',
          requestId,
          x: tileRect.x,
          y: tileRect.y,
          width: tileRect.w,
          height: tileRect.h,
          rgba: buf,
          originalRgba: null,
        },
        [buf],
      );
      return;
    }

    const planned = activePicks.map((pick) => {
      const centerInBase = baseIndex === refIndex
        ? { u: pick.cx, v: pick.cy }
        : applySimilarity(refToBase, pick.cx, pick.cy, refWidth, refHeight, outW, outH);
      const radiusInBase = Math.max(16, pick.radius * baseScale);
      const pad = Math.ceil(radiusInBase * 1.7) + 16;
      const dstRect = clampRect(centerInBase.u - pad, centerInBase.v - pad, pad * 2, pad * 2, outW, outH);
      return { pick, centerInBase, radiusInBase, dstRect };
    });

    // Include picks intersecting the tile plus any earlier pick that overlaps one of them so seam order matches full-res build.
    const needed = new Array<boolean>(planned.length).fill(false);
    for (let i = 0; i < planned.length; i += 1) {
      const rect = planned[i]!.dstRect;
      if (rect && rect.w >= 16 && rect.h >= 16 && rectsIntersect(rect, tileRect)) needed[i] = true;
    }
    for (let i = planned.length - 1; i >= 0; i -= 1) {
      if (!needed[i]) continue;
      const rectI = planned[i]!.dstRect;
      if (!rectI) continue;
      for (let j = 0; j < i; j += 1) {
        if (needed[j]) continue;
        const rectJ = planned[j]!.dstRect;
        if (rectJ && rectJ.w >= 16 && rectJ.h >= 16 && rectsIntersect(rectJ, rectI)) needed[j] = true;
      }
    }

    const tileComposite = tileOriginal.slice();
    const computed: { readonly rect: RectBounds; readonly patchRgba: Uint8Array; readonly maskAlpha8: Uint8Array }[] = [];

    for (let i = 0; i < planned.length; i += 1) {
      if (!needed[i]) continue;
      const { pick, centerInBase, radiusInBase, dstRect } = planned[i]!;
      if (!dstRect) continue;
      const srcShot = shots[pick.shotIndex]!;
      const baseToSrc = baseIndex === refIndex
        ? srcShot.transform
        : composeSimilarity(srcShot.transform, baseToRef);
      const srcRect = sourceBoundsForDstRect(dstRect, outW, outH, srcShot.width, srcShot.height, baseToSrc);
      if (!srcRect) continue;

      let srcBitmap = decodedCache.get(srcShot.index);
      if (!srcBitmap) {
        srcBitmap = await decodeBitmap(srcShot.file);
        decodedCache.set(srcShot.index, srcBitmap);
      }

      const srcSubRgba = readBitmapSubrectRgba(srcBitmap, srcRect);
      const warpedSrc = warpRgbaRegionBicubic(
        srcSubRgba,
        srcRect.w,
        srcRect.h,
        srcRect.x,
        srcRect.y,
        srcShot.width,
        srcShot.height,
        outW,
        outH,
        dstRect,
        baseToSrc,
      );

      const baseSubRgba = readBitmapSubrectRgba(baseBitmap, dstRect);
      for (const prev of computed) {
        if (rectsIntersect(prev.rect, dstRect)) {
          compositeRectOverlapLinear(baseSubRgba, dstRect, prev.patchRgba, prev.maskAlpha8, prev.rect);
        }
      }

      const localCx = centerInBase.u - dstRect.x;
      const localCy = centerInBase.v - dstRect.y;
      const blended = blendGroupPatch(baseSubRgba, warpedSrc, dstRect.w, dstRect.h, localCx, localCy, radiusInBase, {
        left: dstRect.x === 0,
        top: dstRect.y === 0,
        right: dstRect.x + dstRect.w >= outW,
        bottom: dstRect.y + dstRect.h >= outH,
      });

      computed.push({ rect: dstRect, patchRgba: blended.patchRgba, maskAlpha8: blended.maskAlpha8 });
      if (rectsIntersect(dstRect, tileRect)) {
        compositeRectOverlapLinear(tileComposite, tileRect, blended.patchRgba, blended.maskAlpha8, dstRect);
      }
    }

    const compBuf = tileComposite.buffer as ArrayBuffer;
    const origBuf = tileOriginal.buffer as ArrayBuffer;
    post(
      {
        kind: 'tile-rendered',
        requestId,
        x: tileRect.x,
        y: tileRect.y,
        width: tileRect.w,
        height: tileRect.h,
        rgba: compBuf,
        originalRgba: origBuf,
      },
      [compBuf, origBuf],
    );
  } finally {
    baseBitmap.close();
    for (const bmp of decodedCache.values()) bmp.close();
  }
}

async function handleBuildFullRes(requestId: number, baseIndex: number, picks: readonly GroupPhotoPick[]): Promise<void> {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No photos are aligned yet.' });
    return;
  }
  const { shots, refIndex, refWidth, refHeight } = session;
  const baseShot = shots[baseIndex];
  if (!baseShot || !baseShot.sameScene) {
    post({ kind: 'error', requestId, message: 'The chosen base shot is unavailable.' });
    return;
  }

  reportProgress(requestId, 0.08, `Reading ${baseShot.name} at full size…`);
  const baseBitmap = await decodeBitmap(baseShot.file);
  const outW = baseBitmap.width;
  const outH = baseBitmap.height;
  let baseRgba: Uint8Array;
  try {
    baseRgba = readBitmapFullRgbaStripped(baseBitmap);
  } finally {
    baseBitmap.close();
  }

  // Keep a running composite only when multiple picks exist so single-pick 24 MP builds avoid an extra 96 MB copy.
  const activePicks = picks.filter((p) => p.shotIndex !== baseIndex && shots[p.shotIndex]?.sameScene);
  const runningComposite = activePicks.length > 1 ? baseRgba.slice() : baseRgba;

  // Map transforms into the chosen base shot's native full-res frame so the base layer stays 100% untouched pixels.
  const refToBase = baseIndex === refIndex ? IDENTITY_SIMILARITY : baseShot.transform;
  const baseToRef = invertSimilarity(refToBase);
  const { scale: baseScale } = transformScaleAndAngle(refToBase);

  const layers: FullResPatchLayer[] = [];
  const baseBuffer = baseRgba.buffer as ArrayBuffer;
  const transfer: Transferable[] = [baseBuffer];
  const decodedCache = new Map<number, ImageBitmap>();

  try {
    for (let i = 0; i < activePicks.length; i += 1) {
      const pick = activePicks[i]!;
      const srcShot = shots[pick.shotIndex]!;
      const progress = 0.25 + (i / Math.max(1, activePicks.length)) * 0.7;
      reportProgress(
        requestId,
        progress,
        `Blending part ${(i + 1).toString()} of ${activePicks.length.toString()} at full size…`,
      );

      let srcBitmap = decodedCache.get(srcShot.index);
      if (!srcBitmap) {
        srcBitmap = await decodeBitmap(srcShot.file);
        decodedCache.set(srcShot.index, srcBitmap);
      }

      // Convert click center & radius from reference coordinates to the chosen base shot's coordinates.
      const centerInBase = baseIndex === refIndex
        ? { u: pick.cx, v: pick.cy }
        : applySimilarity(refToBase, pick.cx, pick.cy, refWidth, refHeight, outW, outH);
      const radiusInBase = Math.max(16, pick.radius * baseScale);
      // Pad slightly beyond the seam search max (1.45 * R) so the mask has room if the person refines it in Layers.
      const pad = Math.ceil(radiusInBase * 1.7) + 16;
      const dstRect = clampRect(centerInBase.u - pad, centerInBase.v - pad, pad * 2, pad * 2, outW, outH);
      if (!dstRect || dstRect.w < 16 || dstRect.h < 16) continue;

      const baseToSrc = baseIndex === refIndex
        ? srcShot.transform
        : composeSimilarity(srcShot.transform, baseToRef);

      const srcRect = sourceBoundsForDstRect(dstRect, outW, outH, srcShot.width, srcShot.height, baseToSrc);
      if (!srcRect) continue;

      const srcSubRgba = readBitmapSubrectRgba(srcBitmap, srcRect);
      const warpedSrc = warpRgbaRegionBicubic(
        srcSubRgba,
        srcRect.w,
        srcRect.h,
        srcRect.x,
        srcRect.y,
        srcShot.width,
        srcShot.height,
        outW,
        outH,
        dstRect,
        baseToSrc,
      );

      const baseSubRgba = extractSubrect(runningComposite, outW, dstRect);
      const localCx = centerInBase.u - dstRect.x;
      const localCy = centerInBase.v - dstRect.y;
      const blended = blendGroupPatch(baseSubRgba, warpedSrc, dstRect.w, dstRect.h, localCx, localCy, radiusInBase, {
        left: dstRect.x === 0,
        top: dstRect.y === 0,
        right: dstRect.x + dstRect.w >= outW,
        bottom: dstRect.y + dstRect.h >= outH,
      });

      // Update running composite in case a subsequent pick overlaps this one.
      if (i + 1 < activePicks.length) {
        compositePatchLinear(
          runningComposite,
          outW,
          outH,
          dstRect.x,
          dstRect.y,
          dstRect.w,
          dstRect.h,
          blended.patchRgba,
          blended.maskAlpha8,
        );
      }

      const patchBuf = blended.patchRgba.buffer as ArrayBuffer;
      const maskBuf = blended.maskAlpha8.buffer as ArrayBuffer;
      transfer.push(patchBuf, maskBuf);
      layers.push({
        pickId: pick.id,
        shotIndex: srcShot.index,
        name: stripExtension(srcShot.name),
        x: dstRect.x,
        y: dstRect.y,
        width: dstRect.w,
        height: dstRect.h,
        pixels: patchBuf,
        maskAlpha8: maskBuf,
      });
    }
  } finally {
    for (const bmp of decodedCache.values()) bmp.close();
  }

  reportProgress(requestId, 1, 'Finishing…');
  post(
    {
      kind: 'full-res-built',
      requestId,
      width: outW,
      height: outH,
      baseName: stripExtension(baseShot.name),
      baseRgba: baseBuffer,
      layers,
    },
    transfer,
  );
}

self.addEventListener('message', (event: MessageEvent<CombineGroupWorkerRequest>) => {
  const req = event.data;
  const run = async () => {
    try {
      if (req.kind === 'align') await handleAlign(req.requestId, req.inputs);
      else if (req.kind === 'sample-spot') handleSampleSpot(req.requestId, req.baseIndex, req.cx, req.cy, req.radius);
      else if (req.kind === 'render-preview') handleRenderPreview(req.requestId, req.baseIndex, req.picks);
      else if (req.kind === 'render-tile') {
        await handleRenderTile(req.requestId, req.baseIndex, req.picks, req.x, req.y, req.width, req.height);
      } else if (req.kind === 'build-full-res') await handleBuildFullRes(req.requestId, req.baseIndex, req.picks);
    } catch (error) {
      post({
        kind: 'error',
        requestId: req.requestId,
        message: error instanceof Error ? error.message : 'Something went wrong while combining these photos.',
      });
    }
  };
  void run();
});
