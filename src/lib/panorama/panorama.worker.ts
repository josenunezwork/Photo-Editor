/**
 * Web Worker for File ▸ Join into a Panorama…
 * - Decodes photos strictly ONE AT A TIME, both to compare them and to build the result (at most one full-size bitmap open).
 * - Reads the length of the lens, finds features, solves all cameras together, levels the horizon, evens out light and
 *   color, and places the seams.
 * - Sends the finished picture in tiles, one at a time, so that it is never in memory as a whole.
 */

import { createBitmapPixelReader } from './bitmapPixelReader';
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
  PanoramaLimits,
  PanoramaOutputSizeInfo,
  PanoramaPhotoInput,
  PanoramaView,
  PanoramaWorkerReply,
  PanoramaWorkerRequest,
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
  readonly limits: PanoramaLimits;
}

/** What the last photos were found to be: the pictures below are all made from it. */
let session: PanoramaSession | null = null;
const tileAnswers = new Map<number, (proceed: boolean) => void>();

const workerScope = self as unknown as {
  postMessage: (message: PanoramaWorkerReply, transfer: Transferable[]) => void;
};

function post(message: PanoramaWorkerReply, transfer: Transferable[] = []): void {
  workerScope.postMessage(message, transfer);
}

function fitEdge(w: number, h: number, maxEdge: number): { readonly w: number; readonly h: number } {
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w, h };
  const s = maxEdge / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

async function decodeBitmap(file: File, resize?: { readonly width: number; readonly height: number }): Promise<ImageBitmap> {
  const base: ImageBitmapOptions = {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  };
  if (resize) {
    try {
      return await createImageBitmap(file, { ...base, resizeWidth: resize.width, resizeHeight: resize.height, resizeQuality: 'high' });
    } catch { /* Fall back to full-size decode when resize options are unsupported. */ }
  }
  try {
    return await createImageBitmap(file, base);
  } catch {
    throw new Error(`Could not open ${stripExtension(file.name)}.`);
  }
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Where a view starts in the joined picture, how large it is, and how large it may become. */
function placeView({ geometry, limits, untiltedBounds }: PanoramaSession, { cropToRectangle, horizonTiltDeg }: PanoramaView): {
  readonly panOriginX: number;
  readonly panOriginY: number;
  readonly sizeInfo: PanoramaOutputSizeInfo;
} {
  const bounds = Math.abs(horizonTiltDeg) < 1e-4 ? untiltedBounds : computePanoramaBounds(geometry, horizonTiltDeg);
  const nativeWidth = cropToRectangle ? bounds.cropW : bounds.uncroppedFullW;
  const nativeHeight = cropToRectangle ? bounds.cropH : bounds.uncroppedFullH;
  const scale = Math.min(
    1,
    limits.maxTextureSize / nativeWidth,
    limits.maxTextureSize / nativeHeight,
    Math.sqrt(limits.maxOutputPixels / (nativeWidth * nativeHeight)),
  );
  const finalWidth = Math.max(1, Math.floor(nativeWidth * scale));
  const finalHeight = Math.max(1, Math.floor(nativeHeight * scale));
  return {
    panOriginX: bounds.minX + (cropToRectangle ? bounds.cropX : 0),
    panOriginY: bounds.minY + (cropToRectangle ? bounds.cropY : 0),
    sizeInfo: { nativeWidth, nativeHeight, finalWidth, finalHeight, wasReduced: finalWidth < nativeWidth || finalHeight < nativeHeight },
  };
}

async function analyze(requestId: number, inputs: readonly PanoramaPhotoInput[], limits: PanoramaLimits): Promise<void> {
  session = null;
  const shots: StoredPanoramaShot[] = [];
  const shotDims: ShotDimensions[] = [];
  const features: FeatureSet[] = [];
  const matchGrays: GrayFloatImage[] = [];
  const unreadableNames: string[] = [];
  const readPixels = createBitmapPixelReader();
  const readScaled = (bitmap: ImageBitmap, outW: number, outH: number) => readPixels(bitmap, 0, 0, bitmap.width, bitmap.height, outW, outH);
  const report = (fraction: number, step: string) => post({ kind: 'progress', requestId, fraction, step });

  // 1. Decode photos strictly ONE AT A TIME, releasing each full-size bitmap at once.
  for (const [i, input] of inputs.entries()) {
    report((i / inputs.length) * 0.42, 'Lining up the photos…');
    const bitmap = await decodeBitmap(input.file).catch(() => null);
    if (!bitmap) {
      unreadableNames.push(stripExtension(input.name));
      continue;
    }
    try {
      const fullW = bitmap.width;
      const fullH = bitmap.height;
      const exif = input.exifHeader
        ? parseExifFocalLength(new Uint8Array(input.exifHeader), fullW, fullH)
        : await readExifFocalLength(input.file, fullW, fullH);

      const featSize = fitEdge(fullW, fullH, FEATURE_MAX_EDGE);
      const featRgba = readScaled(bitmap, featSize.w, featSize.h);
      features.push(extractPanoramaFeatures(rgbaToLuminance(featRgba, featSize.w, featSize.h), featRgba, 880));

      // Two small copies stay: one to compare the photos with each other, one to draw the preview from.
      const prevSize = fitEdge(fullW, fullH, PREVIEW_SRC_MAX_EDGE);
      const prevRgba = featSize.w === prevSize.w && featSize.h === prevSize.h
        ? featRgba
        : readScaled(bitmap, prevSize.w, prevSize.h);
      const znccSize = fitEdge(fullW, fullH, ZNCC_GRAY_MAX_EDGE);
      const znccRgba = prevSize.w === znccSize.w && prevSize.h === znccSize.h
        ? prevRgba
        : readScaled(bitmap, znccSize.w, znccSize.h);
      matchGrays.push(rgbaToLuminance(znccRgba, znccSize.w, znccSize.h));

      shotDims.push({
        fullWidth: fullW,
        fullHeight: fullH,
        workWidth: featSize.w,
        workHeight: featSize.h,
        exifFocalFullPx: exif?.focalPx ?? null,
      });
      shots.push({
        name: input.name,
        file: input.file,
        fullWidth: fullW,
        fullHeight: fullH,
        previewRgba: prevRgba,
        previewWidth: prevSize.w,
        previewHeight: prevSize.h,
      });
    } finally {
      bitmap.close();
    }
  }
  if (shots.length < 2) {
    post({ kind: 'analyzed', requestId, matchedCount: 0, excludedNames: [], unreadableNames, firstName: '' });
    return;
  }

  // 2. Compare every photo with every other: that gives their order, and shows which one does not belong.
  const totalPairs = (shots.length * (shots.length - 1)) / 2;
  const pairs: PairwiseMatchResult[] = [];
  for (let i = 0; i < shots.length; i += 1) {
    for (let j = i + 1; j < shots.length; j += 1) {
      report(0.42 + (pairs.length / totalPairs) * 0.28, 'Lining up the photos…');
      pairs.push(matchFeaturePair(i, j, features[i]!, features[j]!, matchGrays[i]!, matchGrays[j]!));
    }
  }

  // 3. All cameras together: direction, length and bend of the lens, a level horizon, curved or flat.
  report(0.74, 'Lining up the photos…');
  const geometry = solvePanoramaGeometry(shotDims, features, pairs);
  if (!geometry.ok) throw new Error(geometry.message);

  const untiltedBounds = computePanoramaBounds(geometry, 0);
  const previewsByCamera = geometry.cameras.map((cam): RgbaSourceImage => {
    const shot = shots[cam.shotIndex]!;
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

  // 4. Even out brightness and white balance in linear light, then lead the seams around whatever moved.
  report(0.82, 'Evening out light and color…');
  const gains = computeGlobalColorGains(geometry, untiltedBounds, previewsByCamera);
  report(0.88, 'Evening out light and color…');
  const seamGrid = computePanoramaSeamMap(geometry, untiltedBounds, previewsByCamera, gains);

  session = { shots, geometry, untiltedBounds, gains, seamGrid, previewsByCamera, limits };
  post({
    kind: 'analyzed',
    requestId,
    matchedCount: geometry.orderedIndices.length,
    excludedNames: geometry.excludedIndices.map((index) => stripExtension(shots[index]!.name)),
    unreadableNames,
    firstName: stripExtension(shots[geometry.orderedIndices[0]!]!.name),
  });
}

/** The whole picture in the size of the window: a quick one while the horizon is moved, a sharp one when it rests. */
function preview(requestId: number, made: PanoramaSession, view: PanoramaView, sharp: boolean): void {
  const { panOriginX, panOriginY, sizeInfo } = placeView(made, view);
  const { w, h } = fitEdge(sizeInfo.nativeWidth, sizeInfo.nativeHeight, sharp ? SHARP_PREVIEW_MAX_W : FAST_PREVIEW_MAX_W);
  const rgba = new Uint8Array(w * h * 4);
  renderPanoramaRegion(rgba, made.geometry, made.seamGrid, made.gains, made.previewsByCamera, {
    outWidth: w,
    outHeight: h,
    tileX: 0,
    tileY: 0,
    tileW: w,
    tileH: h,
    panOriginX,
    panOriginY,
    fullUnitsPerOutPx: sizeInfo.nativeWidth / w,
    horizonTiltDeg: view.horizonTiltDeg,
    pyramidLevels: sharp ? 5 : 4,
    bicubic: sharp,
  });
  post({ kind: 'previewed', requestId, width: w, height: h, rgba: rgba.buffer, sizeInfo }, [rgba.buffer]);
}

interface TilePlan {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly camBounds: ReadonlyMap<number, { readonly x: number; readonly y: number; readonly w: number; readonly h: number }>;
  readonly maxCam: number;
}

async function build(requestId: number, made: PanoramaSession, view: PanoramaView): Promise<void> {
  const geom = made.geometry;
  const { horizonTiltDeg } = view;
  const { panOriginX, panOriginY, sizeInfo } = placeView(made, view);
  const outW = sizeInfo.finalWidth;
  const outH = sizeInfo.finalHeight;
  const fullUnitsPerOutPx = sizeInfo.nativeWidth / outW;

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
      if (maxCam >= 0) tiles.push({ x: tx, y: ty, w: tw, h: th, camBounds, maxCam });
    }
  }

  // The last photo in the row that still needs a strip of each photo before it.
  const lastNeededCamStep = new Int32Array(geom.cameras.length).fill(-1);
  for (const tile of tiles) {
    for (const c of tile.camBounds.keys()) {
      if (tile.maxCam > lastNeededCamStep[c]!) lastNeededCamStep[c] = tile.maxCam;
    }
  }

  // Where the result has to be smaller than the photos, decode each photo once at ~1.25x output density: still crisp,
  // half the bitmap memory, and 1:1 tile reads without re-downscaling every overlapping tile strip.
  const srcReadScale = fullUnitsPerOutPx > 1.35 ? Math.min(1, 1.25 / fullUnitsPerOutPx) : 1;
  const readPixels = createBitmapPixelReader();
  const readSource = (bitmap: ImageBitmap, shot: StoredPanoramaShot, x: number, y: number, w: number, h: number): RgbaSourceImage => {
    const bmpScaleX = bitmap.width / shot.fullWidth;
    const bmpScaleY = bitmap.height / shot.fullHeight;
    if (bitmap.width !== shot.fullWidth || bitmap.height !== shot.fullHeight) {
      const sx = Math.max(0, Math.min(bitmap.width - 1, Math.floor(x * bmpScaleX)));
      const sy = Math.max(0, Math.min(bitmap.height - 1, Math.floor(y * bmpScaleY)));
      const sx1 = Math.max(sx + 1, Math.min(bitmap.width, Math.ceil((x + w) * bmpScaleX)));
      const sy1 = Math.max(sy + 1, Math.min(bitmap.height, Math.ceil((y + h) * bmpScaleY)));
      const sw = sx1 - sx;
      const sh = sy1 - sy;
      return { data: readPixels(bitmap, sx, sy, sw, sh, sw, sh), width: sw, height: sh, originX: sx, originY: sy, scaleX: bmpScaleX, scaleY: bmpScaleY };
    }
    const width = srcReadScale < 1 ? Math.max(4, Math.round(w * srcReadScale)) : w;
    const height = srcReadScale < 1 ? Math.max(4, Math.round(h * srcReadScale)) : h;
    const scaleX = width / w;
    const scaleY = height / h;
    return { data: readPixels(bitmap, x, y, w, h, width, height), width, height, originX: x * scaleX, originY: y * scaleY, scaleX, scaleY };
  };

  const scratch = createPanoramaBlendScratch();
  const strips = new Map<number, RgbaSourceImage>();
  let tileIndex = 0;
  // From the first photo to the last: each is decoded once, and only the strip that the next ones overlap is kept.
  for (let c = 0; c < geom.cameras.length; c += 1) {
    const readyTiles = tiles.filter((t) => t.maxCam === c);
    const futureTiles = tiles.filter((t) => t.maxCam > c && t.camBounds.has(c));
    if (readyTiles.length === 0 && futureTiles.length === 0) continue;

    const shot = made.shots[geom.cameras[c]!.shotIndex]!;
    const resize = srcReadScale < 0.95
      ? { width: Math.max(4, Math.round(shot.fullWidth * srcReadScale)), height: Math.max(4, Math.round(shot.fullHeight * srcReadScale)) }
      : undefined;
    const bitmap = await decodeBitmap(shot.file, resize);
    try {
      for (const tile of readyTiles) {
        const sources = geom.cameras.map((_, camIdx): RgbaSourceImage | null => {
          const sb = tile.camBounds.get(camIdx);
          if (!sb) return null;
          return camIdx === c ? readSource(bitmap, shot, sb.x, sb.y, sb.w, sb.h) : strips.get(camIdx) ?? null;
        });
        const { x, y, w, h } = tile;
        const rgba = new Uint8Array(w * h * 4);
        renderPanoramaRegion(rgba, geom, made.seamGrid, made.gains, sources, {
          outWidth: outW,
          outHeight: outH,
          tileX: x,
          tileY: y,
          tileW: w,
          tileH: h,
          panOriginX,
          panOriginY,
          fullUnitsPerOutPx,
          horizonTiltDeg,
          pyramidLevels: FULL_PYRAMID_LEVELS,
          bicubic: true,
          dstIsTileLocal: true,
          scratch,
        });
        const answered = new Promise<boolean>((resolve) => { tileAnswers.set(requestId, resolve); });
        post({ kind: 'tile', requestId, tileIndex, tileCount: tiles.length, x, y, w, h, rgba: rgba.buffer }, [rgba.buffer]);
        tileIndex += 1;
        if (!await answered) return;
      }

      // Strips no later photo needs go first, so that the memory for the next one is free.
      for (const before of strips.keys()) {
        if (lastNeededCamStep[before]! <= c) strips.delete(before);
      }
      if (futureTiles.length > 0) {
        const needed = futureTiles.map((tile) => tile.camBounds.get(c)!);
        const left = Math.min(...needed.map(({ x }) => x));
        const top = Math.min(...needed.map(({ y }) => y));
        const right = Math.max(...needed.map(({ x, w }) => x + w));
        const bottom = Math.max(...needed.map(({ y, h }) => y + h));
        if (right > left && bottom > top) strips.set(c, readSource(bitmap, shot, left, top, right - left, bottom - top));
      }
    } finally {
      bitmap.close();
    }
  }
}

async function answer(request: PanoramaWorkerRequest): Promise<void> {
  if (request.kind === 'tile-done') {
    tileAnswers.get(request.requestId)?.(request.proceed);
    tileAnswers.delete(request.requestId);
    return;
  }
  const { requestId } = request;
  try {
    if (request.kind === 'analyze') {
      await analyze(requestId, request.inputs, request.limits);
      return;
    }
    if (!session) throw new Error('Something went wrong. Try again.');
    if (request.kind === 'preview') {
      preview(requestId, session, request.view, request.sharp);
      return;
    }
    await build(requestId, session, request.view);
    post({ kind: 'built', requestId });
  } catch (error) {
    post({ kind: 'error', requestId, message: error instanceof Error ? error.message : 'Something went wrong. Try again.' });
  }
}

self.onmessage = (event: MessageEvent<PanoramaWorkerRequest>) => { void answer(event.data); };
