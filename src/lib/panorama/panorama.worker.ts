/**
 * Web Worker for File ▸ Join into a Panorama…
 * - Decodes photos strictly ONE AT A TIME, both to compare them and to build the result (at most one full-size bitmap open).
 * - Reads the length of the lens, finds features, solves all cameras together, levels the horizon, evens out light and
 *   color, and places the seams.
 * - Sends the finished picture in tiles, one at a time, so that it is never in memory as a whole.
 */

import { createBitmapPixelReader } from './bitmapPixelReader';
import { parseExifFocalLength, readPhotoHeaderPrefix } from './exifFocalLength';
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
  matchPairDenseFallback,
  rgbaToLuminance,
  type FeatureSet,
  type GrayFloatImage,
  type PairwiseMatchResult,
} from './panoramaFeatures';
import {
  classifyExcludedPhoto,
  computePanoramaBounds,
  placeManualPanoramaShot,
  solvePanoramaGeometry,
  type PanoramaCanvasBounds,
  type ShotDimensions,
  type SolvedPanoramaGeometry,
} from './panoramaGeometry';
import { choosePanoramaProjection, preservePanoramaProjectionIfSafe } from './panoramaProjection';
import type {
  ExcludedPanoramaPhoto,
  ManualShotPlacement,
  PanoramaLimits,
  PanoramaOutputSizeInfo,
  PanoramaPhotoInput,
  PanoramaView,
  PanoramaWorkerReply,
  PanoramaWorkerRequest,
} from './panoramaProtocol';

const FEATURE_MAX_EDGE = 1120;
const ZNCC_GRAY_MAX_EDGE = 420;
const PREVIEW_SRC_MAX_EDGE = 640;
const FAST_PREVIEW_MAX_W = 560;
const SHARP_PREVIEW_MAX_W = 1280;
const FULL_TILE_W = 768;
const FULL_TILE_H = 768;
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
  readonly shotDims: readonly ShotDimensions[];
  readonly features: readonly FeatureSet[];
  readonly pairs: readonly PairwiseMatchResult[];
  readonly unreadableNames: readonly string[];
  /** Committed base geometry before any uncommitted live manual placement preview. */
  readonly baseGeometry: SolvedPanoramaGeometry;
  readonly geometry: SolvedPanoramaGeometry;
  readonly untiltedBounds: PanoramaCanvasBounds;
  readonly gains: readonly RgbGain[];
  readonly seamGrid: SeamLabelGrid;
  readonly previewsByCamera: readonly RgbaSourceImage[];
  readonly limits: PanoramaLimits;
}

/** What the last photos were found to be: the pictures below are all made from it. */
let session: PanoramaSession | null = null;
const MAX_TILES_IN_FLIGHT = 2;
const tileFlow = new Map<number, { inFlight: number; proceed: boolean; wake: (() => void) | null }>();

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

async function decodeBitmap(file: File, resize?: { readonly width: number; readonly height: number; readonly quality?: ResizeQuality }): Promise<ImageBitmap> {
  const base: ImageBitmapOptions = {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  };
  if (resize) {
    try {
      return await createImageBitmap(file, { ...base, resizeWidth: resize.width, resizeHeight: resize.height, resizeQuality: resize.quality ?? 'high' });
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

  // 1. Decode photos strictly ONE AT A TIME, pre-scaling large photos directly to feature size via probed display size.
  const featMaxEdge = inputs.length >= 5 ? 960 : FEATURE_MAX_EDGE;
  const maxFeatures = inputs.length >= 5 ? 600 : 880;
  for (const [i, input] of inputs.entries()) {
    report((i / inputs.length) * 0.42, 'Lining up the photos…');
    const headerBytes = input.exifHeader ? new Uint8Array(input.exifHeader) : await readPhotoHeaderPrefix(input.file);
    const probed = input.fullWidth && input.fullHeight ? { width: input.fullWidth, height: input.fullHeight } : null;
    const preResize = probed && Math.max(probed.width, probed.height) > featMaxEdge
      ? fitEdge(probed.width, probed.height, featMaxEdge)
      : undefined;
    const bitmap = await decodeBitmap(input.file, preResize ? { width: preResize.w, height: preResize.h, quality: 'low' } : undefined).catch(() => null);
    if (!bitmap) {
      unreadableNames.push(stripExtension(input.name));
      continue;
    }
    try {
      const fullW = preResize ? probed!.width : bitmap.width;
      const fullH = preResize ? probed!.height : bitmap.height;
      const exif = headerBytes ? parseExifFocalLength(headerBytes, fullW, fullH) : null;

      const featSize = fitEdge(fullW, fullH, featMaxEdge);
      const featRgba = readScaled(bitmap, featSize.w, featSize.h);
      features.push(extractPanoramaFeatures(rgbaToLuminance(featRgba, featSize.w, featSize.h), featRgba, maxFeatures));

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
  let geometry = solvePanoramaGeometry(shotDims, features, pairs);

  // Coarse-to-fine signed-gradient fallback ONLY for disconnected shots (low-texture walls / bokeh end frames).
  const disconnected = geometry.ok ? geometry.excludedIndices : shots.length === 2 ? [1] : [];
  const mainComp = geometry.ok ? geometry.orderedIndices : shots.length === 2 ? [0] : [];
  if (disconnected.length > 0 && mainComp.length > 0) {
    const normFOf = (idx: number, fallback: number) => (
      shotDims[idx]!.exifFocalFullPx !== null ? shotDims[idx]!.exifFocalFullPx! / Math.max(shotDims[idx]!.fullWidth, shotDims[idx]!.fullHeight) : fallback
    );
    const refNormF = geometry.ok
      ? geometry.outputFocalFullPx / Math.max(shots[mainComp[0]!]!.fullWidth, shots[mainComp[0]!]!.fullHeight)
      : normFOf(0, 1);
    let rescued = false;
    for (const disc of disconnected) {
      let best: PairwiseMatchResult | null = null;
      for (const anchor of mainComp) {
        const i = Math.min(disc, anchor), j = Math.max(disc, anchor);
        const cand = matchPairDenseFallback(i, j, features[i]!, features[j]!, matchGrays[i]!, matchGrays[j]!, normFOf(i, refNormF), normFOf(j, refNormF));
        if (cand.matched && (!best || (cand.fallbackScore ?? 0) > (best.fallbackScore ?? 0))) best = cand;
      }
      if (best) {
        const idx = pairs.findIndex((p) => p.i === best!.i && p.j === best!.j);
        if (idx >= 0) pairs[idx] = best; else pairs.push(best);
        rescued = true;
      }
    }
    if (rescued) geometry = solvePanoramaGeometry(shotDims, features, pairs);
  }
  if (!geometry.ok) throw new Error(geometry.message);
  geometry = choosePanoramaProjection(geometry, shots.map((s) => rgbaToLuminance(s.previewRgba, s.previewWidth, s.previewHeight)));

  const built = buildSessionFromGeometry(shots, shotDims, features, pairs, unreadableNames, geometry, geometry, limits, report);
  session = built;
  post({ kind: 'analyzed', requestId, ...describeFound(built) });
}

function buildSessionFromGeometry(
  shots: readonly StoredPanoramaShot[],
  shotDims: readonly ShotDimensions[],
  features: readonly FeatureSet[],
  pairs: readonly PairwiseMatchResult[],
  unreadableNames: readonly string[],
  baseGeometry: SolvedPanoramaGeometry,
  geometry: SolvedPanoramaGeometry,
  limits: PanoramaLimits,
  report?: (fraction: number, step: string) => void,
): PanoramaSession {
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
  report?.(0.82, 'Evening out light and color…');
  const gains = computeGlobalColorGains(geometry, untiltedBounds, previewsByCamera);
  report?.(0.88, 'Evening out light and color…');
  const seamGrid = computePanoramaSeamMap(geometry, untiltedBounds, previewsByCamera, gains);
  return { shots, shotDims, features, pairs, unreadableNames, baseGeometry, geometry, untiltedBounds, gains, seamGrid, previewsByCamera, limits };
}

function describeFound(made: PanoramaSession) {
  const firstName = stripExtension(made.shots[made.geometry.orderedIndices[0]!]!.name);
  const lastName = stripExtension(made.shots[made.geometry.orderedIndices[made.geometry.orderedIndices.length - 1]!]!.name);
  const excludedPhotos: ExcludedPanoramaPhoto[] = made.geometry.excludedIndices.map((shotIndex) => {
    const { reason, suggestedSide } = classifyExcludedPhoto(shotIndex, made.geometry, made.features, made.pairs);
    return {
      shotIndex,
      name: stripExtension(made.shots[shotIndex]!.name),
      reason,
      suggestedSide,
      neighborName: suggestedSide === 'left' ? firstName : lastName,
    };
  });
  return {
    matchedCount: made.geometry.orderedIndices.length,
    excludedNames: excludedPhotos.map((p) => p.name),
    excludedPhotos,
    unreadableNames: made.unreadableNames,
    firstName,
    lastName,
    needsHorizonRefine: Boolean(made.geometry.needsHorizonRefine),
    horizonRefineMode: made.geometry.horizonRefineMode ?? 'none',
    isVertical: Boolean(made.geometry.isVertical),
  };
}

function applyManualPlacement(requestId: number, made: PanoramaSession, placement: ManualShotPlacement | null): void {
  let nextGeometry = placement
    ? placeManualPanoramaShot(made.baseGeometry, placement.shotIndex, made.shotDims[placement.shotIndex]!, placement.side, placement.overlapFrac, placement.shiftYFrac)
    : made.baseGeometry;
  if (placement) {
    nextGeometry = placement.commit
      ? choosePanoramaProjection(nextGeometry, made.shots.map((s) => rgbaToLuminance(s.previewRgba, s.previewWidth, s.previewHeight)))
      : preservePanoramaProjectionIfSafe(made.baseGeometry, nextGeometry);
  }
  const nextBase = placement?.commit ? nextGeometry : made.baseGeometry;
  const updated = buildSessionFromGeometry(made.shots, made.shotDims, made.features, made.pairs, made.unreadableNames, nextBase, nextGeometry, made.limits);
  session = updated;
  post({ kind: 'analyzed', requestId, ...describeFound(updated) });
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

  const pyramidLevels = outW >= 3600 && geom.cameras.length <= 2 ? 6 : FULL_PYRAMID_LEVELS;
  const tilePad = Math.min(128, Math.max(24, (1 << pyramidLevels) * 2));
  const tiles: TilePlan[] = [];
  for (let tx = 0; tx < outW; tx += FULL_TILE_W) {
    const tw = Math.min(FULL_TILE_W, outW - tx);
    for (let ty = 0; ty < outH; ty += FULL_TILE_H) {
      const th = Math.min(FULL_TILE_H, outH - ty);
      const px0 = Math.max(0, tx - tilePad);
      const py0 = Math.max(0, ty - tilePad);
      const px1 = Math.min(outW, tx + tw + tilePad);
      const py1 = Math.min(outH, ty + th + tilePad);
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

  // Where the result has to be smaller than the photos, decode each photo once at ~1.08x output density: crisp
  // sampling with far less decode time and bitmap memory on 6 x 24 MP sets.
  const srcReadScale = fullUnitsPerOutPx > 1.15 ? Math.min(1, 1.08 / fullUnitsPerOutPx) : 1;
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
  const flow = { inFlight: 0, proceed: true, wake: null as (() => void) | null };
  tileFlow.set(requestId, flow);
  const scratch = createPanoramaBlendScratch();
  const strips = new Map<number, RgbaSourceImage>();
  let tileIndex = 0;
  try {
    // From the first photo to the last: each is decoded once, and only the strip that the next ones overlap is kept.
    for (let c = 0; c < geom.cameras.length; c += 1) {
      const readyTiles = tiles.filter((t) => t.maxCam === c);
      const futureTiles = tiles.filter((t) => t.maxCam > c && t.camBounds.has(c));
      if (readyTiles.length === 0 && futureTiles.length === 0) continue;

      const shot = made.shots[geom.cameras[c]!.shotIndex]!;
      const resize = srcReadScale < 0.95
        ? { width: Math.max(4, Math.round(shot.fullWidth * srcReadScale)), height: Math.max(4, Math.round(shot.fullHeight * srcReadScale)), quality: 'medium' as const }
        : undefined;
      const bitmap = await decodeBitmap(shot.file, resize);
      try {
        for (const tile of readyTiles) {
          while (flow.inFlight >= MAX_TILES_IN_FLIGHT && flow.proceed) {
            await new Promise<void>((resolve) => { flow.wake = resolve; });
          }
          if (!flow.proceed) return;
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
            pyramidLevels,
            bicubic: true,
            dstIsTileLocal: true,
            scratch,
          });
          flow.inFlight += 1;
          post({ kind: 'tile', requestId, tileIndex, tileCount: tiles.length, x, y, w, h, rgba: rgba.buffer }, [rgba.buffer]);
          tileIndex += 1;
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
    while (flow.inFlight > 0 && flow.proceed) {
      await new Promise<void>((resolve) => { flow.wake = resolve; });
    }
  } finally {
    tileFlow.delete(requestId);
  }
}

async function answer(request: PanoramaWorkerRequest): Promise<void> {
  if (request.kind === 'tile-done') {
    const flow = tileFlow.get(request.requestId);
    if (flow) {
      flow.inFlight = Math.max(0, flow.inFlight - 1);
      if (!request.proceed) flow.proceed = false;
      const wake = flow.wake;
      flow.wake = null;
      wake?.();
    }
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
    if (request.kind === 'place-manual') {
      applyManualPlacement(requestId, session, request.placement);
      return;
    }
    await build(requestId, session, request.view);
    post({ kind: 'built', requestId });
  } catch (error) {
    post({ kind: 'error', requestId, message: error instanceof Error ? error.message : 'Something went wrong. Try again.' });
  }
}

self.onmessage = (event: MessageEvent<PanoramaWorkerRequest>) => { void answer(event.data); };
