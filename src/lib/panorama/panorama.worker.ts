/**
 * Web Worker for File ▸ Join into a Panorama…
 * - Decodes photos strictly ONE AT A TIME during both analysis and full-res build (at most 1 full-res ImageBitmap open).
 * - Extracts EXIF focal lengths (including preserved pre-transcode headers), MOPS features, global bundle adjustment,
 *   horizon leveling, exposure/WB gain, and exact 2D min-cut seams.
 * - Emits a fast preview immediately, sharpens asynchronously, supports real-time horizon tilt and full-rectangle crop.
 * - Streams 512x512 full-resolution tiles directly to the main thread with 1-tile backpressure so no monolithic output
 *   buffer is allocated and peak worker RAM stays below two full-size photos.
 */

import { parseExifFocalLength, readExifFocalLength } from './exifFocalLength';
import {
  computeGlobalColorGains,
  computePanoramaSeamMap,
  createPanoramaBlendScratch,
  renderPanoramaRegion,
  sourceBoundsForPanoramaTile,
  type RgbaSourceImage,
  type RgbGain,
  type SeamLabelGrid,
} from './panoramaBlend';
import {
  extractPanoramaFeatures,
  matchFeaturePair,
  rgbaToLuminance,
  type FeatureSet,
  type GrayFloatImage,
  type PairwiseMatchResult,
} from './panoramaFeatures';
import {
  computePanoramaBounds,
  solvePanoramaGeometry,
  type PanoramaCanvasBounds,
  type ShotDimensions,
  type SolvedPanoramaGeometry,
} from './panoramaGeometry';
import type {
  PanoramaOutputSizeInfo,
  PanoramaPhotoInput,
  PanoramaWorkerRequest,
  PanoramaWorkerResponse,
} from './panoramaProtocol';

const FEATURE_MAX_EDGE = 1280;
const ZNCC_GRAY_MAX_EDGE = 420;
const PREVIEW_SRC_MAX_EDGE = 640;
const FAST_PREVIEW_MAX_W = 560;
const SHARP_PREVIEW_MAX_W = 1280;
const FULL_TILE_W = 384;
const FULL_TILE_H = 384;
const FULL_TILE_PAD = 64;
const FULL_PYRAMID_LEVELS = 5;

interface StoredPanoramaShot {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly file: File;
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly previewRgba: Uint8Array;
  readonly previewWidth: number;
  readonly previewHeight: number;
}

interface PanoramaSession {
  readonly shots: readonly StoredPanoramaShot[];
  readonly geometry: SolvedPanoramaGeometry;
  readonly untiltedBounds: PanoramaCanvasBounds;
  readonly gains: readonly RgbGain[];
  readonly seamGrid: SeamLabelGrid;
  readonly previewsByCamera: readonly RgbaSourceImage[];
  readonly baseTitle: string;
}

let session: PanoramaSession | null = null;
const pendingAcks = new Map<number, (proceed: boolean) => void>();

const workerScope = self as unknown as {
  postMessage: (message: PanoramaWorkerResponse, transfer: Transferable[]) => void;
};

function post(message: PanoramaWorkerResponse, transfer: Transferable[] = []): void {
  workerScope.postMessage(message, transfer);
}

function reportProgress(requestId: number, fraction: number, step: string): void {
  post({ kind: 'progress', requestId, fraction: Math.max(0, Math.min(1, fraction)), step });
}

function waitForTileAck(requestId: number): Promise<boolean> {
  return new Promise((resolve) => {
    pendingAcks.set(requestId, resolve);
  });
}

function readWorkerJsHeapBytes(): number | null {
  const perf = performance as Performance & { readonly memory?: { readonly usedJSHeapSize?: number } };
  const used = perf.memory?.usedJSHeapSize;
  return typeof used === 'number' && Number.isFinite(used) ? used : null;
}

function fitEdge(w: number, h: number, maxEdge: number): { readonly w: number; readonly h: number } {
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w, h };
  const s = maxEdge / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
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

function readBitmapSubrectRgba(
  bitmap: ImageBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  dstW = w,
  dstH = h,
): Uint8Array {
  const canvas = new OffscreenCanvas(dstW, dstH);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare an image surface in this browser.');
  if (dstW !== w || dstH !== h) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }
  ctx.drawImage(bitmap, x, y, w, h, 0, 0, dstW, dstH);
  const data = ctx.getImageData(0, 0, dstW, dstH).data;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function computeSizeInfo(
  bounds: PanoramaCanvasBounds,
  cropToRectangle: boolean,
  maxTextureSize: number,
  maxOutputPixels: number,
): {
  readonly panOriginX: number;
  readonly panOriginY: number;
  readonly sizeInfo: PanoramaOutputSizeInfo;
} {
  const nativeW = cropToRectangle ? bounds.cropW : bounds.uncroppedFullW;
  const nativeH = cropToRectangle ? bounds.cropH : bounds.uncroppedFullH;
  const panOriginX = bounds.minX + (cropToRectangle ? bounds.cropX : 0);
  const panOriginY = bounds.minY + (cropToRectangle ? bounds.cropY : 0);

  const safeMaxEdge = Math.max(1024, Math.min(32768, Math.floor(maxTextureSize)));
  const safeMaxPixels = Math.max(1024 * 1024, Math.floor(maxOutputPixels));

  let scale = 1;
  if (nativeW > safeMaxEdge) scale = Math.min(scale, safeMaxEdge / nativeW);
  if (nativeH > safeMaxEdge) scale = Math.min(scale, safeMaxEdge / nativeH);
  if (nativeW * nativeH * scale * scale > safeMaxPixels) {
    scale = Math.min(scale, Math.sqrt(safeMaxPixels / (nativeW * nativeH)));
  }

  const finalWidth = Math.max(1, Math.floor(nativeW * scale));
  const finalHeight = Math.max(1, Math.floor(nativeH * scale));
  const wasReduced = finalWidth < nativeW || finalHeight < nativeH;

  return {
    panOriginX,
    panOriginY,
    sizeInfo: {
      nativeWidth: nativeW,
      nativeHeight: nativeH,
      finalWidth,
      finalHeight,
      wasReduced,
    },
  };
}

function renderPreviewBuffer(
  sess: PanoramaSession,
  cropToRectangle: boolean,
  horizonTiltDeg: number,
  quality: 'fast' | 'sharp',
  maxTextureSize: number,
  maxOutputPixels: number,
): { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly sizeInfo: PanoramaOutputSizeInfo } {
  const bounds = Math.abs(horizonTiltDeg) < 1e-4
    ? sess.untiltedBounds
    : computePanoramaBounds(sess.geometry, horizonTiltDeg);
  const { panOriginX, panOriginY, sizeInfo } = computeSizeInfo(bounds, cropToRectangle, maxTextureSize, maxOutputPixels);
  const maxLong = quality === 'fast' ? FAST_PREVIEW_MAX_W : SHARP_PREVIEW_MAX_W;
  const prevSize = fitEdge(sizeInfo.nativeWidth, sizeInfo.nativeHeight, maxLong);
  const fullUnitsPerOutPx = sizeInfo.nativeWidth / prevSize.w;
  const out = new Uint8Array(prevSize.w * prevSize.h * 4);

  renderPanoramaRegion(out, sess.geometry, sess.seamGrid, sess.gains, sess.previewsByCamera, {
    outWidth: prevSize.w,
    outHeight: prevSize.h,
    tileX: 0,
    tileY: 0,
    tileW: prevSize.w,
    tileH: prevSize.h,
    panOriginX,
    panOriginY,
    fullUnitsPerOutPx,
    horizonTiltDeg,
    pyramidLevels: quality === 'fast' ? 4 : 5,
    bicubic: quality === 'sharp',
  });

  return { width: prevSize.w, height: prevSize.h, rgba: out, sizeInfo };
}

async function handleAnalyze(
  requestId: number,
  inputs: readonly PanoramaPhotoInput[],
  maxTextureSize: number,
  maxOutputPixels: number,
): Promise<void> {
  if (inputs.length < 2 || inputs.length > 8) {
    post({ kind: 'error', requestId, message: 'Choose between two and eight photos.' });
    return;
  }

  session = null;
  const storedShots: StoredPanoramaShot[] = [];
  const shotDims: ShotDimensions[] = [];
  const features: FeatureSet[] = [];
  const matchGrays: GrayFloatImage[] = [];

  // 1. Decode photos strictly ONE AT A TIME, releasing each full-res ImageBitmap immediately.
  for (let i = 0; i < inputs.length; i += 1) {
    const input = inputs[i]!;
    reportProgress(requestId, (i / inputs.length) * 0.42, `Reading photo ${(i + 1).toString()} of ${inputs.length.toString()}…`);
    const bitmap = await decodeBitmap(input.file);
    try {
      const fullW = bitmap.width;
      const fullH = bitmap.height;
      const exif = input.exifHeader
        ? parseExifFocalLength(new Uint8Array(input.exifHeader), fullW, fullH)
        : await readExifFocalLength(input.file, fullW, fullH);

      const featSize = fitEdge(fullW, fullH, FEATURE_MAX_EDGE);
      const featRgba = readBitmapScaledRgba(bitmap, featSize.w, featSize.h);
      const featGray = rgbaToLuminance(featRgba, featSize.w, featSize.h);
      features.push(extractPanoramaFeatures(featGray, featRgba, 880));

      // Retain compact ZNCC gray (~420 px) and preview RGBA (~720 px) so analyze peak RAM stays well below 2 photos.
      const prevSize = fitEdge(fullW, fullH, PREVIEW_SRC_MAX_EDGE);
      const prevRgba = featSize.w === prevSize.w && featSize.h === prevSize.h
        ? featRgba
        : readBitmapScaledRgba(bitmap, prevSize.w, prevSize.h);
      const znccSize = fitEdge(fullW, fullH, ZNCC_GRAY_MAX_EDGE);
      const znccRgba = prevSize.w === znccSize.w && prevSize.h === znccSize.h
        ? prevRgba
        : readBitmapScaledRgba(bitmap, znccSize.w, znccSize.h);
      matchGrays.push(rgbaToLuminance(znccRgba, znccSize.w, znccSize.h));

      storedShots.push({
        index: i,
        id: input.id,
        name: input.name,
        file: input.file,
        fullWidth: fullW,
        fullHeight: fullH,
        previewRgba: prevRgba,
        previewWidth: prevSize.w,
        previewHeight: prevSize.h,
      });
      shotDims.push({
        index: i,
        name: input.name,
        fullWidth: fullW,
        fullHeight: fullH,
        workWidth: featSize.w,
        workHeight: featSize.h,
        exifFocalFullPx: exif?.focalPx ?? null,
      });
    } finally {
      bitmap.close();
    }
  }

  // 2. Match every photo pair to discover order automatically and find any non-matching photos.
  const totalPairs = (inputs.length * (inputs.length - 1)) / 2;
  const pairs: PairwiseMatchResult[] = [];
  let donePairs = 0;
  for (let i = 0; i < inputs.length; i += 1) {
    for (let j = i + 1; j < inputs.length; j += 1) {
      reportProgress(
        requestId,
        0.42 + (donePairs / Math.max(1, totalPairs)) * 0.28,
        'Finding how the photos line up…',
      );
      pairs.push(matchFeaturePair(i, j, features[i]!, features[j]!, matchGrays[i]!, matchGrays[j]!));
      donePairs += 1;
    }
  }

  // 3. Solve global camera geometry, focal length, lens bend, horizon leveling, and projection.
  reportProgress(requestId, 0.74, 'Straightening and fitting the view…');
  const outcome = solvePanoramaGeometry(shotDims, features, pairs);
  if (!outcome.ok) {
    post({ kind: 'error', requestId, message: outcome.message });
    return;
  }

  const untiltedBounds = computePanoramaBounds(outcome, 0);
  const previewsByCamera: RgbaSourceImage[] = outcome.cameras.map((cam) => {
    const shot = storedShots[cam.shotIndex]!;
    return {
      data: shot.previewRgba,
      width: shot.previewWidth,
      height: shot.previewHeight,
      originX: 0,
      originY: 0,
      scaleX: shot.previewWidth / shot.fullWidth,
      scaleY: shot.previewHeight / shot.fullHeight,
    };
  });

  // 4. Even out exposure & white balance in linear light, then find optimal moving-object-free seams.
  reportProgress(requestId, 0.82, 'Evening light and color…');
  const gains = computeGlobalColorGains(outcome, untiltedBounds, previewsByCamera);
  reportProgress(requestId, 0.88, 'Placing seams…');
  const seamGrid = computePanoramaSeamMap(outcome, untiltedBounds, previewsByCamera, gains);

  const firstShot = storedShots[outcome.orderedIndices[0]!]!;
  session = {
    shots: storedShots,
    geometry: outcome,
    untiltedBounds,
    gains,
    seamGrid,
    previewsByCamera,
    baseTitle: stripExtension(firstShot.name) || 'Panorama',
  };

  // 5. Render immediate small preview so the user sees the wide picture right away.
  reportProgress(requestId, 0.95, 'Preparing preview…');
  const quick = renderPreviewBuffer(session, true, 0, 'fast', maxTextureSize, maxOutputPixels);
  const excludedNames = outcome.excludedIndices.map((idx) => stripExtension(storedShots[idx]!.name));

  reportProgress(requestId, 1, 'Ready');
  post(
    {
      kind: 'analyzed',
      requestId,
      matchedCount: outcome.orderedIndices.length,
      excludedNames,
      projection: outcome.projection,
      previewWidth: quick.width,
      previewHeight: quick.height,
      previewRgba: quick.rgba.buffer as ArrayBuffer,
      sizeInfo: quick.sizeInfo,
    },
    [quick.rgba.buffer as ArrayBuffer],
  );
}

function handleRenderPreview(
  requestId: number,
  cropToRectangle: boolean,
  horizonTiltDeg: number,
  quality: 'fast' | 'sharp',
  maxTextureSize: number,
  maxOutputPixels: number,
): void {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No panorama is ready yet.' });
    return;
  }
  const rendered = renderPreviewBuffer(session, cropToRectangle, horizonTiltDeg, quality, maxTextureSize, maxOutputPixels);
  post(
    {
      kind: 'preview-rendered',
      requestId,
      quality,
      width: rendered.width,
      height: rendered.height,
      rgba: rendered.rgba.buffer as ArrayBuffer,
      sizeInfo: rendered.sizeInfo,
    },
    [rendered.rgba.buffer as ArrayBuffer],
  );
}

async function handleBuildFullRes(
  requestId: number,
  cropToRectangle: boolean,
  horizonTiltDeg: number,
  maxTextureSize: number,
  maxOutputPixels: number,
): Promise<void> {
  if (!session) {
    post({ kind: 'error', requestId, message: 'No panorama is ready yet.' });
    return;
  }

  const sess = session;
  const geom = sess.geometry;
  const bounds = Math.abs(horizonTiltDeg) < 1e-4
    ? sess.untiltedBounds
    : computePanoramaBounds(geom, horizonTiltDeg);
  const { panOriginX, panOriginY, sizeInfo } = computeSizeInfo(bounds, cropToRectangle, maxTextureSize, maxOutputPixels);

  const outW = sizeInfo.finalWidth;
  const outH = sizeInfo.finalHeight;
  const fullUnitsPerOutPx = sizeInfo.nativeWidth / outW;

  reportProgress(requestId, 0.02, 'Preparing full-size panorama…');

  interface TilePlan {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly camBounds: ReadonlyMap<number, { readonly x: number; readonly y: number; readonly w: number; readonly h: number }>;
    readonly maxCam: number;
  }

  const tiles: TilePlan[] = [];
  for (let tx = 0; tx < outW; tx += FULL_TILE_W) {
    const tw = Math.min(FULL_TILE_W, outW - tx);
    for (let ty = 0; ty < outH; ty += FULL_TILE_H) {
      const th = Math.min(FULL_TILE_H, outH - ty);
      const px0 = Math.max(0, tx - FULL_TILE_PAD);
      const py0 = Math.max(0, ty - FULL_TILE_PAD);
      const px1 = Math.min(outW, tx + tw + FULL_TILE_PAD);
      const py1 = Math.min(outH, ty + th + FULL_TILE_PAD);
      const camBounds = new Map<number, { readonly x: number; readonly y: number; readonly w: number; readonly h: number }>();
      let maxCam = -1;
      for (let c = 0; c < geom.cameras.length; c += 1) {
        const sb = sourceBoundsForPanoramaTile(
          geom.cameras[c]!,
          geom,
          px0,
          py0,
          px1 - px0,
          py1 - py0,
          panOriginX,
          panOriginY,
          fullUnitsPerOutPx,
          horizonTiltDeg,
        );
        if (sb) {
          camBounds.set(c, sb);
          if (c > maxCam) maxCam = c;
        }
      }
      if (maxCam >= 0) {
        tiles.push({ x: tx, y: ty, w: tw, h: th, camBounds, maxCam });
      }
    }
  }

  // Notify main thread of final dimensions so it can allocate the GPU layer texture BEFORE rendering any tiles.
  post({
    kind: 'full-res-start',
    requestId,
    width: outW,
    height: outH,
    sizeInfo,
    baseTitle: sess.baseTitle,
    tileCount: tiles.length,
  });
  const canStart = await waitForTileAck(requestId);
  if (!canStart) return;

  // Compute the last camera sweep step that still needs each camera's seam strip.
  const lastNeededCamStep = new Int32Array(geom.cameras.length).fill(-1);
  for (const tile of tiles) {
    for (const c of tile.camBounds.keys()) {
      if (tile.maxCam > lastNeededCamStep[c]!) lastNeededCamStep[c] = tile.maxCam;
    }
  }

  const previewBytes = sess.shots.reduce((sum, s) => sum + s.previewRgba.byteLength, 0);
  const scratch = createPanoramaBlendScratch();
  const pendingSeamStrips = new Map<number, RgbaSourceImage>();
  let liveBitmapBytes = 0;
  let liveStripBytes = 0;
  let peakTrackedBytes = previewBytes;
  let peakJsHeapBytes = readWorkerJsHeapBytes();

  const samplePeakMemory = (extraBytes = 0) => {
    let scratchBytes = scratch.camBits.byteLength
      + scratch.tileOwner.byteLength
      + scratch.unionValid.byteLength
      + scratch.camRgb.byteLength
      + scratch.camValid.byteLength
      + scratch.rawMask.byteLength;
    for (const arr of scratch.accRgb) scratchBytes += arr.byteLength;
    for (const arr of scratch.accW) scratchBytes += arr.byteLength;
    const total = previewBytes + liveBitmapBytes + liveStripBytes + scratchBytes + extraBytes;
    if (total > peakTrackedBytes) peakTrackedBytes = total;
    const heap = readWorkerJsHeapBytes();
    if (heap !== null && (peakJsHeapBytes === null || heap > peakJsHeapBytes)) peakJsHeapBytes = heap;
  };

  // When output is downscaled to fit GPU/memory limits, pre-scale source subrects to ~1.25x output density
  // so source strips never waste RAM at oversampled resolution while keeping Catmull-Rom crisp.
  const srcReadScale = fullUnitsPerOutPx > 1.35 ? Math.min(1, 1.25 / fullUnitsPerOutPx) : 1;

  let sentTiles = 0;
  // Single-bitmap left-to-right camera sweep: decodes each photo AT MOST ONCE, holds at most ONE ImageBitmap open,
  // streams 384x384 tiles (~0.56 MB each) straight to GPU, and retains only the narrow overlap strip for the next camera.
  for (let c = 0; c < geom.cameras.length; c += 1) {
    const readyTiles = tiles.filter((t) => t.maxCam === c);
    const futureTiles = tiles.filter((t) => t.maxCam > c && t.camBounds.has(c));
    if (readyTiles.length === 0 && futureTiles.length === 0) continue;

    const shot = sess.shots[geom.cameras[c]!.shotIndex]!;
    const bmp = await decodeBitmap(shot.file);
    liveBitmapBytes = bmp.width * bmp.height * 4;
    samplePeakMemory();

    try {
      for (const tile of readyTiles) {
        const sources: (RgbaSourceImage | null)[] = new Array<RgbaSourceImage | null>(geom.cameras.length).fill(null);
        let tileSubBytes = 0;
        for (const [camIdx, sb] of tile.camBounds) {
          if (camIdx === c) {
            const dstW = srcReadScale < 1 ? Math.max(4, Math.round(sb.w * srcReadScale)) : sb.w;
            const dstH = srcReadScale < 1 ? Math.max(4, Math.round(sb.h * srcReadScale)) : sb.h;
            const sx = dstW / sb.w;
            const sy = dstH / sb.h;
            const subRgba = readBitmapSubrectRgba(bmp, sb.x, sb.y, sb.w, sb.h, dstW, dstH);
            tileSubBytes += subRgba.byteLength;
            sources[camIdx] = {
              data: subRgba,
              width: dstW,
              height: dstH,
              originX: sb.x * sx,
              originY: sb.y * sy,
              scaleX: sx,
              scaleY: sy,
            };
          } else {
            sources[camIdx] = pendingSeamStrips.get(camIdx) ?? null;
          }
        }

        const tileOut = new Uint8Array(tile.w * tile.h * 4);
        renderPanoramaRegion(tileOut, geom, sess.seamGrid, sess.gains, sources, {
          outWidth: outW,
          outHeight: outH,
          tileX: tile.x,
          tileY: tile.y,
          tileW: tile.w,
          tileH: tile.h,
          panOriginX,
          panOriginY,
          fullUnitsPerOutPx,
          horizonTiltDeg,
          pyramidLevels: FULL_PYRAMID_LEVELS,
          bicubic: true,
          dstIsTileLocal: true,
          scratch,
        });
        samplePeakMemory(tileSubBytes + tileOut.byteLength);

        const tileIndex = sentTiles;
        sentTiles += 1;
        post(
          {
            kind: 'full-res-tile',
            requestId,
            tileIndex,
            tileCount: tiles.length,
            x: tile.x,
            y: tile.y,
            w: tile.w,
            h: tile.h,
            rgba: tileOut.buffer as ArrayBuffer,
          },
          [tileOut.buffer as ArrayBuffer],
        );
        const proceed = await waitForTileAck(requestId);
        if (!proceed) return;
      }

      // Evict earlier seam strips no later camera needs BEFORE extracting this camera's overlap strip.
      for (const [prevC, strip] of pendingSeamStrips) {
        if (lastNeededCamStep[prevC]! <= c) {
          liveStripBytes -= strip.data.byteLength;
          pendingSeamStrips.delete(prevC);
        }
      }

      // Extract ONE tight overlap strip for camera `c` needed by later cameras (zero tile-to-tile duplication).
      if (futureTiles.length > 0) {
        let minX = shot.fullWidth;
        let minY = shot.fullHeight;
        let maxX = 0;
        let maxY = 0;
        for (const t of futureTiles) {
          const sb = t.camBounds.get(c)!;
          if (sb.x < minX) minX = sb.x;
          if (sb.y < minY) minY = sb.y;
          if (sb.x + sb.w > maxX) maxX = sb.x + sb.w;
          if (sb.y + sb.h > maxY) maxY = sb.y + sb.h;
        }
        const uw = Math.max(0, maxX - minX);
        const uh = Math.max(0, maxY - minY);
        if (uw > 0 && uh > 0) {
          const dstW = srcReadScale < 1 ? Math.max(4, Math.round(uw * srcReadScale)) : uw;
          const dstH = srcReadScale < 1 ? Math.max(4, Math.round(uh * srcReadScale)) : uh;
          const sx = dstW / uw;
          const sy = dstH / uh;
          const stripData = readBitmapSubrectRgba(bmp, minX, minY, uw, uh, dstW, dstH);
          liveStripBytes += stripData.byteLength;
          pendingSeamStrips.set(c, {
            data: stripData,
            width: dstW,
            height: dstH,
            originX: minX * sx,
            originY: minY * sy,
            scaleX: sx,
            scaleY: sy,
          });
          samplePeakMemory();
        }
      }
    } finally {
      bmp.close();
      liveBitmapBytes = 0;
    }
  }

  pendingSeamStrips.clear();
  reportProgress(requestId, 1, 'Ready');
  post({
    kind: 'full-res-done',
    requestId,
    width: outW,
    height: outH,
    sizeInfo,
    baseTitle: sess.baseTitle,
    peakTrackedBytes,
    peakJsHeapBytes,
  });
}

self.onmessage = (event: MessageEvent<PanoramaWorkerRequest>) => {
  const req = event.data;
  if (req.kind === 'ack-tile') {
    const resume = pendingAcks.get(req.requestId);
    if (resume) {
      pendingAcks.delete(req.requestId);
      resume(req.proceed);
    }
    return;
  }
  const run = async () => {
    try {
      if (req.kind === 'analyze') {
        await handleAnalyze(req.requestId, req.inputs, req.maxTextureSize, req.maxOutputPixels);
      } else if (req.kind === 'render-preview') {
        handleRenderPreview(req.requestId, req.cropToRectangle, req.horizonTiltDeg, req.quality, req.maxTextureSize, req.maxOutputPixels);
      } else if (req.kind === 'build-full-res') {
        await handleBuildFullRes(req.requestId, req.cropToRectangle, req.horizonTiltDeg, req.maxTextureSize, req.maxOutputPixels);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Something went wrong while joining the panorama.';
      post({ kind: 'error', requestId: req.requestId, message });
    }
  };
  void run();
};
