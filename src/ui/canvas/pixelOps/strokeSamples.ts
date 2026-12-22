/**
 * Clone, heal, Blur/Sharpen and coverage sampling for one raster gesture — the pure pixel
 * helpers of the canvas interaction coordinator, extracted under ADR 0068 §4.4
 * (module scope only; SHAPE2 lane B, 2026-09-16).
 *
 * Nothing here reads React state or the gesture closure: every function takes
 * the stroke, the buffers and the tool options it needs. `brushStampOptions`
 * is the one store reader, and it reads the decoded-tip cache the same way the
 * coordinator did. This module must never import `useCanvasInteraction.ts` —
 * a leaf that imports its coordinator is a boot-time cycle.
 */
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import { prepareSourceToDocumentPoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { PaintCoverageEffect } from '@/model/EditorValueTypes';
import { type Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import {
  readStrokeCoverageRegion,
  strokeCoverageSource,
  strokeDirtyRect,
  type BrushOptions,
  type BrushStroke,
  type StrokeDirtyRect,
} from '@/tools/paint/brush';
import { getStarterBrushTips } from '@/tools/paint/brushTip';
import {
  convolveRegion,
  convolveSourceRect,
  convolveStroke,
  type ConvolveSourceWindow,
} from '@/tools/paint/convolve';
import { healRegion } from '@/tools/paint/heal';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { CloneSession, ConvolveSession } from '@/ui/canvas/hooks/interactionTypes';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { createCloneSourceTileCache } from '@/ui/canvas/pixelOps/cloneSourceTileCache';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** `invertMode` (Alt held for the stroke) swaps Dodge with Burn and Saturate with Desaturate. */
export function coverageEffectForTool(tool: EditorState['activeTool'], options: EditorState['toolOptions'], invertMode = false): PaintCoverageEffect | undefined {
  if (tool === 'dodgeBurn') {
    const signedExposure = options.dodgeBurnExposure / 100 * ((options.dodgeBurnMode === 'burn') !== invertMode ? -1 : 1);
    return { type: 'dodge-burn', exposure: signedExposure, range: options.dodgeBurnRange };
  }
  if (tool === 'sponge') {
    const mode = invertMode ? (options.spongeMode === 'saturate' ? 'desaturate' : 'saturate') : options.spongeMode;
    return { type: 'sponge', mode, rate: options.spongeRate / 100 };
  }
  return undefined;
}
export function coverageFlushFingerprint(
  target: DrawableTarget,
  erase: boolean,
  blendMode: BlendMode,
  foreground: string,
  opacity: number,
  effect: PaintCoverageEffect | undefined,
  channelTarget: EditorState['channelTarget'],
): string {
  // A regional upload is correct only while it is replaying the same paint
  // operation against the pristine backup. Mid-gesture option changes retain
  // the live behaviour of restyling the complete accumulated coverage.
  return JSON.stringify({
    target: { id: target.layer.id, kind: target.kind, width: target.width, height: target.height },
    erase,
    blendMode,
    foreground,
    opacity,
    effect: effect ?? null,
    channelTarget,
  });
}
export function brushStampOptions(tool: EditorState['activeTool'], options: EditorState['toolOptions']): Pick<BrushOptions, 'tip' | 'tipAngle' | 'tipFollowDirection' | 'pressureMode'> {
  if (tool !== 'brush' && tool !== 'eraser') {
    return { tip: null, tipAngle: 0, tipFollowDirection: false, ...(tool === 'pencil' ? { pressureMode: options.brushPressure } : {}) };
  }
  const id = tool === 'eraser' ? options.eraserTipId : options.brushTipId;
  const decoded = id ? useEditorStore.getState().decodedBrushTips[id] : undefined;
  const tip = id ? getStarterBrushTips().find((entry) => entry.id === id) ?? decoded ?? null : null;
  return {
    tip,
    pressureMode: options.brushPressure,
    tipAngle: tool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle,
    tipFollowDirection: tool === 'eraser' ? options.eraserTipFollowDirection : options.brushTipFollowDirection,
  };
}
/**
 * Legacy per-pixel sample counter. Neither `cloneWalk` nor `buildHealPatch`
 * calls a per-pixel sample helper anymore; stays at 0 so tests can guard
 * against regressions back to per-pixel transform/allocation loops.
 */
export const strokeSourceSampleCalls = { count: 0 };
/** Region coverage reads performed by {@link cloneWalk}; proves clone sampling takes the hoisted path. */
export const cloneWalkRegionReads = { count: 0, pixels: 0 };
/**
 * Coverage-scaled source sample for a stroke.
 *
 * With no `rect` this visits and allocates the whole drawable — `stroke.width *
 * stroke.height * 4` bytes, 64 MiB on a 4096² layer.
 *
 * With a `rect` it visits only that rectangle and returns a tightly packed
 * `rect.w * rect.h * 4` buffer, ready to hand to `applyImageRegion` without a
 * second packing copy. `out`, when given, must be exactly that length; it is
 * zeroed first, because pixels the stroke does not cover must read as
 * transparent and a reused buffer still holds the previous frame's rect.
 */
export function clonePixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer' = 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize' | 'quad'> | null = null,
  rect: StrokeDirtyRect | null = null,
  out: Uint8Array | null = null,
  sourceOrigin: LocalPoint = { x: 0, y: 0 },
  coverageScratch?: Float32Array,
): Uint8Array {
  const originX = rect?.x ?? 0;
  const originY = rect?.y ?? 0;
  const width = rect?.w ?? stroke.width;
  const height = rect?.h ?? stroke.height;
  const data = out ?? new Uint8Array(width * height * 4);
  // A fresh allocation is already zero; a reused one still holds the previous
  // frame's rect, at a different origin and stride.
  out?.fill(0);
  cloneWalk(stroke, source, sampleOffset, sampleSpace, layerGeometry, { x: originX, y: originY, w: width, h: height }, data, width, originX, originY, sourceOrigin, coverageScratch);
  return data;
}
/**
 * Write the coverage-scaled source sample of every covered pixel in `walk` into
 * `data`, whose pixel (0, 0) is stroke pixel (`dataX`, `dataY`) and whose rows
 * are `stride` pixels wide. Uncovered pixels are left as they are.
 *
 * Reads coverage once per rect via `readStrokeCoverageRegion`, hoists
 * `prepareSourceToDocumentPoint` with one scratch point for Sample Merged, and
 * computes `layerSy` once per row in layer space — byte-identical to sampling
 * every pixel individually through `strokeCoverageAt` + `sourceToDocumentPoint`.
 */
function cloneWalk(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize' | 'quad'> | null,
  walk: StrokeDirtyRect,
  data: Uint8Array,
  stride: number,
  dataX: number,
  dataY: number,
  sourceOrigin: LocalPoint,
  coverageScratch?: Float32Array,
): void {
  const walkW = walk.w;
  const walkH = walk.h;
  const pixelCount = walkW * walkH;
  if (pixelCount <= 0) {
    return;
  }
  const coverage = readStrokeCoverageRegion(stroke, walk, coverageScratch);
  cloneWalkRegionReads.count += 1;
  cloneWalkRegionReads.pixels += pixelCount;
  const mapPoint = sampleSpace === 'document' && layerGeometry ? prepareSourceToDocumentPoint(layerGeometry) : null;
  const mapped = { x: 0, y: 0 };
  const offsetX = sampleOffset.x;
  const offsetY = sampleOffset.y;
  const originX = sourceOrigin.x;
  const originY = sourceOrigin.y;
  const sourceWidth = source.width;
  const sourceHeight = source.height;
  const sourceData = source.data;
  const walkX = walk.x;
  const walkY = walk.y;

  for (let row = 0; row < walkH; row += 1) {
    const y = walkY + row;
    const layerSy = mapPoint ? 0 : Math.floor(y + offsetY) - originY;
    if (!mapPoint && (layerSy < 0 || layerSy >= sourceHeight)) {
      continue;
    }
    const covRow = row * walkW;
    const targetRow = (y - dataY) * stride - dataX;

    for (let column = 0; column < walkW; column += 1) {
      const cov = coverage[covRow + column]!;
      if (cov <= 0) {
        continue;
      }

      const x = walkX + column;
      let sx: number;
      let sy: number;
      if (mapPoint) {
        if (!mapPoint(x + 0.5, y + 0.5, mapped)) {
          continue;
        }
        sx = Math.floor(mapped.x + offsetX) - originX;
        sy = Math.floor(mapped.y + offsetY) - originY;
        if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
          continue;
        }
      } else {
        sx = Math.floor(x + offsetX) - originX;
        if (sx < 0 || sx >= sourceWidth) {
          continue;
        }
        sy = layerSy;
      }

      const sourceOffset = (sy * sourceWidth + sx) * 4;
      const targetOffset = (targetRow + x) * 4;
      data[targetOffset] = sourceData[sourceOffset] ?? 0;
      data[targetOffset + 1] = sourceData[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = sourceData[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((sourceData[sourceOffset + 3] ?? 0) * cov);
    }
  }
}
/**
 * The smallest rect holding every pixel with coverage: the stroke's dirty rect
 * united with a scan of its coverage buffer. The scan matters for a symmetry
 * fork, which writes into the buffer it shares with its siblings but keeps only
 * its own bounds; the dirty rect matters for dabs still deferred, which extend
 * the bounds before they reach the buffer. A sparse buffer is scanned tile by
 * tile, so the cost follows the painted tiles, not the layer.
 */
function strokeCoverageExtent(stroke: BrushStroke): StrokeDirtyRect | null {
  const dirty = strokeDirtyRect(stroke);
  const coverage = strokeCoverageSource(stroke);
  let found = null as StrokeDirtyRect | null;
  if (coverage instanceof Float32Array) {
    let x0 = stroke.width;
    let y0 = stroke.height;
    let x1 = -1;
    let y1 = -1;
    const height = Math.min(stroke.height, Math.floor(coverage.length / Math.max(1, stroke.width)));
    for (let y = 0; y < height; y += 1) {
      const row = y * stroke.width;
      for (let x = 0; x < stroke.width; x += 1) {
        if ((coverage[row + x] ?? 0) > 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
    if (x1 >= 0) found = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  } else {
    // A reader that cannot bound its coverage is walked whole, as before.
    if (!coverage.rectCoverageBounds) return stroke.width > 0 && stroke.height > 0 ? { x: 0, y: 0, w: stroke.width, h: stroke.height } : null;
    const bounds = coverage.rectCoverageBounds(0, 0, stroke.width, stroke.height);
    if (bounds) found = { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
  }
  if (!dirty) return found;
  if (!found) return dirty;
  const x = Math.min(dirty.x, found.x);
  const y = Math.min(dirty.y, found.y);
  return {
    x,
    y,
    w: Math.max(dirty.x + dirty.w, found.x + found.w) - x,
    h: Math.max(dirty.y + dirty.h, found.y + found.h) - y,
  };
}
/**
 * One frame's rect-packed clone sample, reusing the session's output and
 * coverage buffers.
 *
 * Both buffers are grown and never shrunk; the returned view is exactly
 * `rect.w * rect.h * 4` bytes, which `applyImageRegionToDrawable` requires
 * exactly and silently refuses otherwise.
 */
export function cloneFramePixels(session: CloneSession, rect: StrokeDirtyRect): Uint8Array {
  const bytes = rect.w * rect.h * 4;
  const buffer = session.frameBuffer && session.frameBuffer.length >= bytes
    ? session.frameBuffer
    : new Uint8Array(bytes);
  session.frameBuffer = buffer;
  let source = session.sourcePixels;
  let origin = { x: 0, y: 0 };
  if (session.sourceSnapshot) {
    const sourceRect = cloneSourceRegion(rect, session.sampleOffset, session.sampleSpace, session.layerGeometry,
      session.sourceSnapshot.width, session.sourceSnapshot.height);
    if (!sourceRect) {
      const empty = buffer.length === bytes ? buffer : buffer.subarray(0, bytes);
      empty.fill(0);
      return empty;
    }
    session.sourceTileCache ??= createCloneSourceTileCache(session.sourceSnapshot);
    const pixels = session.sourceTileCache.readRegion(sourceRect);
    if (!pixels) throw new Error('Could not read the Clone source region.');
    source = pixels;
    origin = sourceRect;
  }
  const pixelCount = rect.w * rect.h;
  if (!session.coverageBuffer || session.coverageBuffer.length < pixelCount) {
    session.coverageBuffer = new Float32Array(pixelCount);
  }
  return clonePixelsFromStroke(
    session.stroke, source, session.sampleOffset, session.sampleSpace, session.layerGeometry, rect,
    buffer.length === bytes ? buffer : buffer.subarray(0, bytes), origin, session.coverageBuffer,
  );
}

/** Bounds the integer source samples, including rotated/scaled Sample Merged geometry and clipped edges. */
export function cloneSourceRegion(
  rect: StrokeDirtyRect,
  offset: LocalPoint,
  space: 'layer' | 'document',
  geometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'>,
  width: number,
  height: number,
): StrokeDirtyRect | null {
  const points = [
    { x: rect.x, y: rect.y }, { x: rect.x + rect.w - 1, y: rect.y },
    { x: rect.x, y: rect.y + rect.h - 1 }, { x: rect.x + rect.w - 1, y: rect.y + rect.h - 1 },
  ].map((p) => {
    const point = space === 'document' ? sourceToDocumentPoint(geometry, { x: p.x + 0.5, y: p.y + 0.5 }) : p;
    return { x: Math.floor(point.x + offset.x), y: Math.floor(point.y + offset.y) };
  });
  const x = Math.max(0, Math.min(...points.map((p) => p.x)));
  const y = Math.max(0, Math.min(...points.map((p) => p.y)));
  const right = Math.min(width, Math.max(...points.map((p) => p.x)) + 1);
  const bottom = Math.min(height, Math.max(...points.map((p) => p.y)) + 1);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

/**
 * One Blur/Sharpen frame over `rect` — the pixels whose coverage changed since
 * the previous frame — rect-packed in the session's reused buffer. Only `rect`
 * and its one-pixel kernel ring are read from the stroke-start source, through a
 * gesture-lifetime tile cache when the source is the backup, so neither the
 * photo's size nor the stroke's length enters a frame's cost.
 */
export function convolveFramePixels(session: ConvolveSession, rect: StrokeDirtyRect, opacity = 1): Uint8Array {
  const pixelCount = rect.w * rect.h;
  if (!session.coverageBuffer || session.coverageBuffer.length < pixelCount) session.coverageBuffer = new Float32Array(pixelCount);
  if (!session.frameBuffer || session.frameBuffer.length < pixelCount * 4) session.frameBuffer = new Uint8Array(pixelCount * 4);
  const coverage = readStrokeCoverageRegion(session.stroke, rect, session.coverageBuffer);
  let source: ConvolveSourceWindow;
  if (session.sourceSnapshot) {
    const sourceRect = convolveSourceRect(rect, session.width, session.height);
    session.sourceTileCache ??= createCloneSourceTileCache(session.sourceSnapshot);
    const pixels = session.sourceTileCache.readRegion(sourceRect);
    if (!pixels) throw new Error('Could not read the Blur/Sharpen source region.');
    source = { x: sourceRect.x, y: sourceRect.y, width: pixels.width, height: pixels.height, data: pixels.data };
  } else {
    source = { x: 0, y: 0, width: session.sourcePixels.width, height: session.sourcePixels.height, data: session.sourcePixels.data };
  }
  return convolveRegion(source, session.width, session.height, coverage, rect, session.mode, session.rate, session.frameBuffer, opacity);
}

/**
 * The whole-drawable Blur/Sharpen image for the stroke so far, for the fallback
 * when the region upload is refused. Reads the complete stroke-start source, so
 * it costs what every frame used to; null when that source cannot be read.
 */
export function convolveWholeDrawablePixels(session: ConvolveSession, opacity = 1): Uint8Array | null {
  const source = session.sourceSnapshot
    ? session.sourceSnapshot.readRegion({ x: 0, y: 0, w: session.width, h: session.height })
    : session.sourcePixels;
  if (!source || source.width !== session.width || source.height !== session.height) return null;
  return convolveStroke(source.data, session.width, session.height, strokeCoverageSource(session.stroke), strokeDirtyRect(session.stroke), session.mode, session.rate, opacity);
}
/** What `sourceToDocumentPoint` answers for a point a perspective quad cannot project. */
const UNPROJECTABLE_COORDINATE = -1e9;
/** Patch builds through {@link buildHealPatch}; proves the heal reaches the hoisted path. */
export const healPatchBuilds = { count: 0 };
/**
 * The heal membrane's inputs over `patch`: destination pixels, the source sampled
 * at every patch pixel (ignoring coverage, so the boundary ring has real source
 * values; destination where the sample is out of bounds, so the correction there
 * is neutral) and the covered-pixel hole mask.
 *
 * Byte-equal to sampling each pixel through {@link strokeToSourceSample}: the
 * document map is `prepareSourceToDocumentPoint`, which keeps the point helpers'
 * arithmetic order, and the per-pixel coordinate is still computed from the
 * pixel centre (never stepped), so floors at the source edge land the same way.
 * Only per-dab and per-row work is hoisted. `destination` lines up with the stroke.
 */
function buildHealPatch(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
  patch: StrokeDirtyRect,
): { srcPatch: Uint8ClampedArray; dstPatch: Uint8ClampedArray; holeMask: Uint8Array } {
  healPatchBuilds.count += 1;
  const { x: px0, y: py0, w: patchW, h: patchH } = patch;
  const srcPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const dstPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const holeMask = new Uint8Array(patchW * patchH);
  const coverage = readStrokeCoverageRegion(stroke, patch);
  const mapPoint = sampleSpace === 'document' && layerGeometry ? prepareSourceToDocumentPoint(layerGeometry) : null;
  const mapped = { x: 0, y: 0 };
  const offsetX = sampleOffset.x;
  const offsetY = sampleOffset.y;
  const sourceWidth = source.width;
  const sourceHeight = source.height;
  const sourceData = source.data;
  const destinationData = destination.data;

  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    const rowStart = y * patchW;
    // Destination row: a straight copy (`?? 0` past a short buffer = the zeros already there).
    const destinationRow = (ly * destination.width + px0) * 4;
    dstPatch.set(destinationData.subarray(destinationRow, destinationRow + patchW * 4), rowStart * 4);
    // Layer space: the sample row depends on y alone.
    const layerSy = Math.floor(ly + offsetY);

    for (let x = 0; x < patchW; x += 1) {
      const lx = px0 + x;
      const i = rowStart + x;
      const di = i * 4;
      let sx: number;
      let sy: number;
      if (mapPoint) {
        if (!mapPoint(lx + 0.5, ly + 0.5, mapped)) {
          mapped.x = UNPROJECTABLE_COORDINATE;
          mapped.y = UNPROJECTABLE_COORDINATE;
        }
        sx = Math.floor(mapped.x + offsetX);
        sy = Math.floor(mapped.y + offsetY);
      } else {
        sx = Math.floor(lx + offsetX);
        sy = layerSy;
      }
      if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
        srcPatch[di] = dstPatch[di]!;
        srcPatch[di + 1] = dstPatch[di + 1]!;
        srcPatch[di + 2] = dstPatch[di + 2]!;
        srcPatch[di + 3] = dstPatch[di + 3]!;
      } else {
        const sourceOffset = (sy * sourceWidth + sx) * 4;
        srcPatch[di] = sourceData[sourceOffset] ?? 0;
        srcPatch[di + 1] = sourceData[sourceOffset + 1] ?? 0;
        srcPatch[di + 2] = sourceData[sourceOffset + 2] ?? 0;
        srcPatch[di + 3] = sourceData[sourceOffset + 3] ?? 0;
      }
      if (coverage[i]! > 0) holeMask[i] = 1;
    }
  }

  return { srcPatch, dstPatch, holeMask };
}
/** Long-edge cap (px) for the per-continue heal membrane solve, bounding cost on long strokes. */
const HEAL_SOLVE_CAP = 320;
/** Extra ring (px) of destination boundary added around the stroke's covered rect for the solve. */
const HEAL_BOUNDARY_MARGIN = 6;
/**
 * Gradient-domain healing brush: like {@link clonePixelsFromStroke} but the RGB
 * of the covered pixels is reconstructed so that source *texture* is kept while
 * the *tone* blends into the destination (the pre-stroke layer content) at the
 * stroke boundary — a seamless repair. Alpha stays coverage-scaled source alpha,
 * so compositing matches the clone path exactly. The Poisson solve runs on the
 * covered bounding rect plus a small boundary margin, capped in resolution.
 */
export function healPixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
): Uint8Array {
  // Baseline: covered pixels carry raw source RGB + coverage-scaled source alpha,
  // laid out over the whole drawable (the caller uploads it at full size) but
  // walked only over the coverage extent: every other pixel stays transparent.
  const output = new Uint8Array(stroke.width * stroke.height * 4);
  const extent = strokeCoverageExtent(stroke);
  if (extent) {
    cloneWalk(stroke, source, sampleOffset, sampleSpace, layerGeometry, extent, output, stroke.width, 0, 0, { x: 0, y: 0 });
  }

  const covered = strokeDirtyRect(stroke);
  // Destination must line up with the stroke buffer (both are active-layer source space).
  if (!covered || destination.width !== stroke.width || destination.height !== stroke.height) {
    return output;
  }

  // Expand the covered rect by a boundary ring so the membrane has fixed
  // destination-tone pixels to blend toward.
  const px0 = Math.max(0, covered.x - HEAL_BOUNDARY_MARGIN);
  const py0 = Math.max(0, covered.y - HEAL_BOUNDARY_MARGIN);
  const px1 = Math.min(stroke.width, covered.x + covered.w + HEAL_BOUNDARY_MARGIN);
  const py1 = Math.min(stroke.height, covered.y + covered.h + HEAL_BOUNDARY_MARGIN);
  const patchW = px1 - px0;
  const patchH = py1 - py0;
  if (patchW < 3 || patchH < 3) {
    return output;
  }

  const { srcPatch, dstPatch, holeMask } = buildHealPatch(
    stroke, source, destination, sampleOffset, sampleSpace, layerGeometry, { x: px0, y: py0, w: patchW, h: patchH },
  );

  const healed = healRegion(srcPatch, dstPatch, holeMask, patchW, patchH, { cap: HEAL_SOLVE_CAP });

  // Write the healed RGB back into the covered output pixels; keep the
  // coverage-scaled alpha computed by the clone baseline.
  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      if (!holeMask[y * patchW + x]) {
        continue;
      }
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const oi = (ly * stroke.width + lx) * 4;
      // Only override where the clone baseline actually placed a source sample.
      if ((output[oi + 3] ?? 0) === 0) {
        continue;
      }
      output[oi] = healed[di] ?? output[oi];
      output[oi + 1] = healed[di + 1] ?? output[oi + 1];
      output[oi + 2] = healed[di + 2] ?? output[oi + 2];
    }
  }

  return output;
}
/** Spot Heal admits only translation-only rasters. A scaled, rotated, or
 * perspective layer needs a document-to-source resampling contract first. */
export function spotHealLayerIsEligible(layer: Layer): boolean {
  return layer.type === 'raster'
    && !layer.locked
    && !layer.quad
    && layer.rotation === 0
    && layer.size.w === layer.sourceSize.w
    && layer.size.h === layer.sourceSize.h;
}
