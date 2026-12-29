import type { BlendSpec } from './blendSpec';
import { applyLayerBlend } from './layerProgramRunner';
import { replayNativeRoi, type NativeRoiPatch } from './nativeRoiExecution';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { restoreCompositeProduct, type CompositeProductInterior } from './compositeProductProtection';
import { compositeDetailTransferPatch, sliceDestinationRoi } from './detailTransfer';
import { compressionRepairNativeWindow, repairCompressionNativeRegion } from './compressionRepair';
import { generalImageFramePreviewSize, mirrorGeneralImageFrameRgba, parseGeneralImageFrameTransform, sameFrameSize, validGeneralImageFrameMirror, type GeneralImageRetainedFrame } from './framing';
import { generalImageFrameExtensionMask, generalImageRetainedFrameMatte, planGeneralImageFrame, renderGeneralImageFrame, renderGeneralImageFrameExtension, renderSelectiveCrop, retainedFrameTransform, warpGeneralImageFrameMask } from './framingRaster';
import { applyAdjustmentNodeToRaster, carryLinearSteps, startFromBytes, type AdjustmentStepOptions, type WrittenPixels } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, DetailTransferMode, LayerEdgeReplay, PixelRect } from './layerProgramTypes';
import { refineSilhouette, replayNativeMatteEdge, replayNativeMatteEdgeTiles } from './matteEdge';
import { computeRing, DEFAULT_MATTE_BAND_PX } from './matteExpr';
import { confirmsSmoothSurface, renderSmoothSurface } from './sources/fillSource';
import { replayContainAssetCrop, replayLocalMarkReplaceCrop } from './sources/assetSource';
import { componentLocalFill, componentLocalMaxPx } from './sources/componentLocalFill';
import { guidedPatchFill } from './sources/guidedPatchFill';
import { renderGroundRatioReplay, renderNativeMatchRing } from './sources/layerSourceComposite';
import { SourceUnavailableError } from './sources/types';
import { renderBackgroundLayerSource } from './sources/opSource';
import { replayRailExtrusion } from './sources/railExtrusion';
import { renderSeamContinuation } from './sources/seamContinuation';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { LocalFrameRequest } from './localFrameRequest';
import { executeLocalPhotoFrame, readLocalPhotoFrameFacts, renderRetainedLocalPhotoFrame, type LocalPhotoFrameDraft } from './localFrameRunner';
import { applyOperationsPreviewRgba } from './methodLocalOperations';
import { localMethodWorkingSource } from './methodLocalSubject';
import { measureGeneralImageTilt, type GeneralImageOperationFacts } from './operationSceneFacts';
import { GENERAL_IMAGE_OPERATIONS, generalImageOperationPlanAllowed, type GeneralImageOperation, type GeneralImageOperationPlanReply } from './operationRegistry';
import { repairGeneralImageCorner, type GeneralImageCornerRepair } from './operationRaster';
import { applyGeneralImageRemovalPatch, type GeneralImageRemovalPatch, type GeneralImageRemovalReceipt } from './operationRemoval';
import type { GeneralImageNativeSkillPatch } from './operationSkillSupport';
import { encodeGeneralImagePixels } from './pixels';
import { memoizedPhotoPhysicsProfile } from './photoPhysicsProfile';
import { constrainMatteWrites, limitWriteAlpha } from './matteWriteScope';
import { renderPhysicalRecolor } from './recolorLayer';
import { renderStudioShadowPatch } from './studioShadowRaster';
import { canSnapRetainedMask, snapRetainedMaskToNative } from './nativeMaskReplay';
import { replayLayerUpscale, retainedLayerUpscale } from './upscaleRaster';
import { GENERAL_IMAGE_UPSCALE_COPY } from './upscale';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

export { resampleRetainedMask } from './nativeMaskReplay';

export interface GeneralImageMaskedPatchStep {
  readonly sourceSize: Size;
  readonly roi?: PixelRect;
  readonly patch: RgbaImage;
  readonly workingSource?: RgbaImage | null;
  readonly mask: Uint8Array | null;
  readonly band?: Uint8Array | null;
  readonly featherPx: number;
  readonly detail: DetailTransferMode;
  readonly nativeReplay?: LayerEdgeReplay;
  readonly nativeRoi?: NativeRoiPatch;
  readonly blend?: BlendSpec;
  readonly nativeWriteLimit?: (roi: PixelRect, raster: RgbaImage) => Uint8Array;
  readonly preserveAlpha?: true;
  readonly preserveCoverage?: true;
  readonly excludeDetailMask?: Uint8Array;
  readonly frameExteriorOnly?: true;
  readonly nativeProtection?: (roi: PixelRect, size: Size) => Uint8Array | null;
  /** A trained image model painted this patch, so the layer Keep writes it into says so (`Layer.aiMade`). */
  readonly aiMade?: true;
  /** The patch is a whole picture painted anew: where its edges are still the photo's, Keep takes the photo's own pixels (`replyAtFullSize.ts`). */
  readonly ownDetail?: true;
}

export interface GeneralImageRetainedMaskedAdjustment {
  readonly id: string;
  readonly name: string;
  readonly node: AdjustmentNodeValue;
  readonly curveSampling?: 'editor';
  readonly mask: Uint8Array | null;
  readonly maskSize: Size;
  readonly roi?: PixelRect;
  readonly nativeWriteLimit?: (roi: PixelRect, source: RgbaImage) => Uint8Array;
}

type RasterStep =
  | Readonly<{ kind: 'corner'; repair: GeneralImageCornerRepair }>
  | Readonly<{ kind: 'mark'; patch: GeneralImageRemovalPatch }>
  | Readonly<{ kind: 'local-skill'; patch: GeneralImageNativeSkillPatch }>
  | Readonly<{ kind: 'frame'; frame: GeneralImageRetainedFrame }>
  | Readonly<{ kind: 'masked-patch'; patch: GeneralImageMaskedPatchStep }>;

type Tone = Extract<CreativeAssignmentOperationValueV1, { kind: 'exposure' | 'temperature' | 'vibrance' }>;
export type GeneralImageRetainedLayerStep =
  | Extract<RasterStep, { kind: 'frame' | 'masked-patch' }>
  | Readonly<{ kind: 'adjust'; adjustment: GeneralImageRetainedMaskedAdjustment }>;
export interface GeneralImageRetainedOperationRaster {
  readonly steps: readonly RasterStep[];
  readonly tone: readonly Tone[];
  readonly maskedTone?: Readonly<{ mask: Uint8Array; size: Size; exposureMilliEv: number }>;
  readonly adjustments?: readonly GeneralImageRetainedMaskedAdjustment[];
  readonly programSteps?: readonly GeneralImageRetainedLayerStep[];
  readonly productInterior?: CompositeProductInterior;
}

const BACKGROUND_MATCH_TOLERANCE = 8;
const RESIDUAL_TILT_DEGREES = 1;

let retainedFrameMirrorReached = 0;
/** How often a retained frame replayed its mirror (test probe; 0 for every frame without one). */
export function retainedFrameMirrorCount(): number {
  return retainedFrameMirrorReached;
}

export function renderRetainedOperationFrame(source: RgbaImage, output: Size, frame: GeneralImageRetainedFrame): RgbaImage {
  if (frame.mirror) {
    if (!validGeneralImageFrameMirror(frame)) throw new Error('This framing cannot be mirrored.');
    retainedFrameMirrorReached += 1;
    // The same exact index flip as the draft, on whatever grid Keep reads, before the frame renders.
    const flipped = { width: source.width, height: source.height, data: mirrorGeneralImageFrameRgba(source, frame.mirror, frame.transform.source) };
    const { mirror: _mirror, ...unmirrored } = frame;
    return renderRetainedOperationFrame(flipped, output, unmirrored);
  }
  if (frame.resizeSource) {
    return { ...output, data: downsampleWholePhotoRgba(source.data, source.width, source.height, output.width, output.height) };
  }
  if (frame.crop) return { ...output, data: renderSelectiveCrop(source, output, frame.crop) };
  if (retainedLayerUpscale(frame)) {
    const replay = replayLayerUpscale(frame, source, output);
    if (!replay) throw new Error(GENERAL_IMAGE_UPSCALE_COPY.unavailable);
    return replay;
  }
  const data = frame.nativeExpansion
    ? renderGeneralImageFrameExtension(source, output, retainedFrameTransform(frame, source, output), frame.localRaster?.padding ?? null)
    : frame.localRaster
      ? renderRetainedLocalPhotoFrame(source, output, frame)
      : renderGeneralImageFrame(source, output, frame.transform, null);
  return { width: output.width, height: output.height, data };
}

/** Map left, photo and right segments independently so rounding never crosses the join. */
function expansionAxis(
  fromLength: number, fromStart: number, fromPhoto: number,
  toLength: number, toStart: number, toPhoto: number,
): (edge: number) => number {
  const fromEnd = fromStart + fromPhoto, toEnd = toStart + toPhoto;
  return edge => {
    if (edge < fromStart) return edge * toStart / fromStart;
    if (edge <= fromEnd) return toStart + (edge - fromStart) * toPhoto / fromPhoto;
    return toEnd + (edge - fromEnd) * (toLength - toEnd) / (fromLength - fromEnd);
  };
}

function expansionPatchMapping(current: Size, frame: GeneralImageRetainedFrame) {
  const expand = frame.nativeExpansion!;
  const preview = frame.transform;
  const startX = preview.output.width / 2 - preview.centerX * preview.scale;
  const startY = preview.output.height / 2 - preview.centerY * preview.scale;
  const left = Math.round(startX);
  const top = Math.round(startY);
  const right = Math.ceil(startX + preview.source.width * preview.scale - 0.5);
  const bottom = Math.ceil(startY + preview.source.height * preview.scale - 0.5);
  const nativeWidth = current.width - expand.left - expand.right;
  const nativeHeight = current.height - expand.top - expand.bottom;
  return {
    left, top, right, bottom,
    toNativeX: expansionAxis(preview.output.width, left, right - left, current.width, expand.left, nativeWidth),
    toNativeY: expansionAxis(preview.output.height, top, bottom - top, current.height, expand.top, nativeHeight),
    toPreviewX: expansionAxis(current.width, expand.left, nativeWidth, preview.output.width, left, right - left),
    toPreviewY: expansionAxis(current.height, expand.top, nativeHeight, preview.output.height, top, bottom - top),
  };
}

/** Clamp colour taps at the seam so generated pixels do not resample the unedited context in the crop. */
function expansionPatchSample(edge: number, low: number, high: number, start: number, length: number, samples: number) {
  const scale = samples / length;
  const first = edge < low ? 0 : Math.max(0, Math.floor(((edge < high ? low : high) - start) * scale));
  const last = edge >= high ? samples - 1 : Math.min(samples - 1, Math.ceil(((edge < low ? low : high) - start) * scale) - 1);
  return { center: (edge - start) * scale - 0.5, first: Math.min(first, last), last };
}

/**
 * Composites a retained masked patch step onto `current` at native resolution using linear-light
 * clamped Catmull-Rom resampling and detail transfer. Pixels outside the matte stay byte-exact.
 * `onWrite` hears which pixels it wrote, for `carryLinearSteps`; an edge fit may also change some past them.
 */
export function applyRetainedMaskedPatch(
  current: RgbaImage, step: GeneralImageMaskedPatchStep, permission?: Uint8Array, tileEdge = false, expansion?: GeneralImageRetainedFrame,
  onWrite?: (written: WrittenPixels) => void,
): RgbaImage {
  if (step.nativeRoi) {
    const { roi, writes } = step.nativeRoi;
    onWrite?.({ roi, alpha: Uint8Array.from(writes, (value, i) =>
      value && (permission?.[(roi.y + Math.floor(i / roi.width)) * current.width + roi.x + i % roi.width] ?? 255) === 255 ? 255 : 0) });
    return replayNativeRoi(current, step.nativeRoi, permission);
  }
  const workingRoi: PixelRect = step.roi ?? { x: 0, y: 0, width: step.sourceSize.width, height: step.sourceSize.height };
  const sameGrid = sameFrameSize(current, step.sourceSize)
    && (!expansion?.nativeExpansion || expansion.transform.scale === 1
      && expansion.transform.centerX === current.width / 2 - expansion.nativeExpansion.left
      && expansion.transform.centerY === current.height / 2 - expansion.nativeExpansion.top
      && expansion.transform.source.width === current.width - expansion.nativeExpansion.left - expansion.nativeExpansion.right
      && expansion.transform.source.height === current.height - expansion.nativeExpansion.top - expansion.nativeExpansion.bottom);
  const mapping = expansion?.nativeExpansion && !sameGrid ? expansionPatchMapping(current, expansion) : null;
  let nativeRoi: PixelRect;
  if (sameGrid) {
    nativeRoi = workingRoi;
  } else if (mapping) {
    const x = Math.floor(mapping.toNativeX(workingRoi.x));
    const y = Math.floor(mapping.toNativeY(workingRoi.y));
    nativeRoi = {
      x, y,
      width: Math.ceil(mapping.toNativeX(workingRoi.x + workingRoi.width)) - x,
      height: Math.ceil(mapping.toNativeY(workingRoi.y + workingRoi.height)) - y,
    };
  } else {
    const x0 = Math.max(0, Math.floor((workingRoi.x * current.width) / step.sourceSize.width));
    const y0 = Math.max(0, Math.floor((workingRoi.y * current.height) / step.sourceSize.height));
    const x1 = Math.min(current.width, Math.ceil(((workingRoi.x + workingRoi.width) * current.width) / step.sourceSize.width));
    const y1 = Math.min(current.height, Math.ceil(((workingRoi.y + workingRoi.height) * current.height) / step.sourceSize.height));
    nativeRoi = {
      x: x0,
      y: y0,
      width: Math.max(1, x1 - x0),
      height: Math.max(1, y1 - y0),
    };
  }

  // Use the photo grid, as canonical permissions do. Resizing each rounded crop independently
  // can move an edge pixel outside the original mask on a large photo.
  const project = (mask: Uint8Array): Uint8Array => {
    if (sameGrid) return mask;
    const out = new Uint8Array(nativeRoi.width * nativeRoi.height);
    const xs = new Int32Array(nativeRoi.width);
    for (let x = 0; x < xs.length; x += 1) {
      const center = nativeRoi.x + x + 0.5;
      xs[x] = Math.floor(mapping ? mapping.toPreviewX(center) : center * step.sourceSize.width / current.width) - workingRoi.x;
    }
    for (let y = 0; y < nativeRoi.height; y += 1) {
      const center = nativeRoi.y + y + 0.5;
      const sy = Math.floor(mapping ? mapping.toPreviewY(center) : center * step.sourceSize.height / current.height) - workingRoi.y;
      if (sy < 0 || sy >= workingRoi.height) continue;
      for (let x = 0; x < xs.length; x += 1) {
        const sx = xs[x]!;
        if (sx >= 0 && sx < workingRoi.width) out[y * nativeRoi.width + x] = mask[sy * workingRoi.width + sx]!;
      }
    }
    return out;
  };
  const limit = step.nativeWriteLimit?.(nativeRoi, current);
  const wrote = (roi: PixelRect, alpha: Uint8Array | null, allowed?: Uint8Array) => onWrite?.({ roi,
    alpha: alpha && allowed ? limitWriteAlpha(alpha, allowed) : alpha ?? allowed ?? new Uint8Array(roi.width * roi.height).fill(255) });
  const constrain = (result: RgbaImage) =>
    constrainMatteWrites(current, result, nativeRoi, limit, step.preserveAlpha);
  const scale = Math.max(1, Math.min(current.width / step.sourceSize.width, current.height / step.sourceSize.height));
  const blend = (result: RgbaImage, roi: PixelRect, alpha: Uint8Array | null, allowed?: Uint8Array): RgbaImage =>
    step.blend && alpha ? applyLayerBlend(current, result, roi, alpha, step.blend, allowed, scale) : result;
  const studioShadow = step.nativeReplay?.kind === 'studio-shadow';
  const recolor = step.nativeReplay?.kind === 'recolor';
  const structural = step.nativeReplay?.kind === 'seam' || step.nativeReplay?.kind === 'rail';
  const stepReplay = sameGrid && !studioShadow ? undefined : step.nativeReplay;
  if (stepReplay?.kind === 'component-local' && stepReplay.donorRegion) {
    // A mixed patch: the donor's own replay answers for its region (without one it resamples); the specks heal natively
    // (or resample) elsewhere.
    // Donor writes outside its region are dropped, as in the preview. Both calls ask protection for the same native
    // rectangle, so a protection that cannot answer leaves the whole step unwritten.
    const { donorRegion, donorDetail, declined, seed, excluded } = stepReplay;
    const cells = workingRoi.width * workingRoi.height;
    if (mapping || step.mask?.length !== cells || donorRegion.length !== cells) {
      return applyRetainedMaskedPatch(current, { ...step, nativeReplay: undefined }, permission, tileEdge, expansion, onWrite);
    }
    const donor = applyRetainedMaskedPatch(current, { ...step, detail: donorDetail ?? step.detail, nativeReplay: declined },
      permission, tileEdge, expansion, onWrite);
    const healed = applyRetainedMaskedPatch(current, {
      ...step, mask: step.mask.map((value, i) => donorRegion[i] ? 0 : value), nativeReplay: { kind: 'component-local', seed, excluded },
    }, permission, tileEdge, expansion, onWrite);
    const inDonor = project(donorRegion);
    const data = healed.data.slice();
    for (let i = 0; i < inDonor.length; i += 1) {
      if (!inDonor[i]) continue;
      const o = ((nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width) * 4;
      data.set(donor.data.subarray(o, o + 4), o);
    }
    return { ...healed, data };
  }
  if (stepReplay?.kind === 'component-local') {
    // On an edge matte the heal writes only inside the matte; outer cells the edge fit grew keep the edge replay.
    const { declined } = stepReplay;
    const interior = declined?.kind === 'edge' ? declined.matte.alpha : step.mask;
    if (!mapping && step.mask?.length === workingRoi.width * workingRoi.height && interior?.length === step.mask.length
      && (!limit || limit.length === nativeRoi.width * nativeRoi.height)
      && (!permission || permission.length === current.width * current.height)) {
      const cover = step.nativeProtection?.(nativeRoi, current);
      if (step.nativeProtection && (!cover || cover.length !== nativeRoi.width * nativeRoi.height)) return current;
      const alpha = project(interior).slice();
      for (let i = 0; i < alpha.length; i += 1) {
        const p = (nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width;
        alpha[i] = cover?.[i] ? 0 : Math.min(alpha[i]!, limit?.[i] ?? 255, permission?.[p] ?? 255);
      }
      const healed = alpha.some(Boolean)
        ? healComponentLocalNative(current, step.sourceSize, nativeRoi, alpha, step.nativeProtection, stepReplay)
        : null;
      if (healed) {
        const composited = compositeDetailTransferPatch({
          destination: current, roi: nativeRoi, alpha, patch: healed, workingSource: null, detail: 'none', inwardFeatherPx: 0,
        }).raster;
        const healedKeep = blend(constrainMatteWrites(current, composited, nativeRoi, limit, step.preserveAlpha), nativeRoi, alpha, limit);
        wrote(nativeRoi, alpha, limit);
        const mask = step.mask;
        if (!interior.some((value, i) => value !== mask[i])) return healedKeep;
        // The fit grew the matte: the edge replay writes the whole step, then the native heal replaces the interior.
        const rim = applyRetainedMaskedPatch(current, { ...step, nativeReplay: declined }, permission, tileEdge, expansion, onWrite);
        const data = rim.data.slice();
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          const o = ((nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width) * 4;
          data.set(healedKeep.data.subarray(o, o + 4), o);
        }
        return { ...rim, data };
      }
    }
  }
  if (stepReplay?.kind === 'guided-patch') {
    return keepGuidedPatchNative(current, step, stepReplay, nativeRoi, workingRoi, project, limit, permission, mapping !== null,
      () => applyRetainedMaskedPatch(current, { ...step, nativeReplay: undefined }, permission, tileEdge, expansion, onWrite));
  }
  // A native mask that is no longer a set of specks, a cluster without clean native source, or protection that
  // cannot answer for the collar keeps the replay this step had before the component-local one existed.
  const replay = stepReplay?.kind === 'component-local' ? stepReplay.declined : stepReplay;
  if (replay?.kind === 'recolor') {
    const alpha = project(replay.allowed);
    if ((limit && limit.length !== alpha.length) || (permission && permission.length !== current.width * current.height)) return current;
    for (let y = 0; y < nativeRoi.height; y++) {
      for (let x = 0; x < nativeRoi.width; x++) {
        const i = y * nativeRoi.width + x;
        const p = (nativeRoi.y + y) * current.width + nativeRoi.x + x;
        alpha[i] = Math.min(alpha[i]!, limit?.[i] ?? 255, permission?.[p] ?? 255);
      }
    }
    const crop = { ...nativeRoi, roi: nativeRoi, data: sliceDestinationRoi(current, nativeRoi) };
    wrote(nativeRoi, alpha);
    return blend(renderPhysicalRecolor(current, crop, alpha, replay.settings).raster, nativeRoi, alpha);
  }
  if (replay?.kind === 'compression-repair') {
    if (mapping || (permission && permission.length !== current.width * current.height)) return current;
    const alpha = step.mask ? project(step.mask).slice() : new Uint8Array(nativeRoi.width * nativeRoi.height).fill(255);
    if (limit && limit.length !== alpha.length) return current;
    const cover = step.nativeProtection?.(nativeRoi, current);
    if (step.nativeProtection && (!cover || cover.length !== alpha.length)) return current;
    for (let i = 0; i < alpha.length; i += 1) {
      const p = (nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width;
      alpha[i] = cover?.[i] ? 0 : Math.min(alpha[i]!, limit?.[i] ?? 255, permission?.[p] ?? 255);
    }
    if (!alpha.some(Boolean)) return current;
    // The same native window and repair as the preview, so Keep writes the repair the preview showed.
    const window = compressionRepairNativeWindow(nativeRoi, current);
    const repaired = repairCompressionNativeRegion(
      { width: window.width, height: window.height, data: sliceDestinationRoi(current, window) }, window, nativeRoi);
    if (!repaired) return current;
    wrote(nativeRoi, alpha);
    const data = current.data.slice();
    for (let i = 0; i < alpha.length; i += 1) {
      const a = alpha[i]!;
      if (!a) continue;
      const o = ((nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width) * 4;
      if (current.data[o + 3] !== 255) continue;
      for (let c = 0; c < 3; c += 1) {
        const after = repaired[i * 4 + c]!;
        data[o + c] = a === 255 ? after
          : encodeLinear(SRGB8_TO_LINEAR[after]! * a / 255 + SRGB8_TO_LINEAR[current.data[o + c]!]! * (1 - a / 255));
      }
    }
    return { ...current, data };
  }
  const isAssetReplay = replay?.kind === 'surface-asset' || replay?.kind === 'flat-asset';
  const resolvedNative = (isAssetReplay || replay?.kind === 'match-ring' || replay?.kind === 'device-donor')
    ? replay.resolveNativeMatte?.(current) ?? null
    : null;
  if (isAssetReplay
    || ((replay?.kind === 'match-ring' || replay?.kind === 'device-donor') && resolvedNative)) {
    if (permission && permission.length !== current.width * current.height) return current;
    if (isAssetReplay && replay.resolveNativeMatte && !resolvedNative) return current;
    const roi = resolvedNative ? resolvedNative.roi : nativeRoi;
    if (roi.width === 0 || roi.height === 0) return current;
    const alpha = (resolvedNative
      ? resolvedNative.alpha
      : step.mask ? project(step.mask) : new Uint8Array(roi.width * roi.height).fill(255)).slice();
    const stepLimit = step.nativeWriteLimit?.(roi, current);
    const fillReplay = replay.kind === 'match-ring' || replay.kind === 'device-donor';
    const fillAlpha = fillReplay ? alpha.slice() : alpha;
    if (fillReplay && replay.limitAlphaByWriteLimit && stepLimit) {
      for (let i = 0; i < fillAlpha.length; i += 1) fillAlpha[i] = Math.min(fillAlpha[i]!, stepLimit[i]!);
    }
    let assetAlphaNarrowed = false;
    if (isAssetReplay && stepLimit) {
      for (let i = 0; i < alpha.length; i += 1) {
        const next = Math.min(alpha[i]!, stepLimit[i]!);
        if (next !== alpha[i]) assetAlphaNarrowed = true;
        alpha[i] = next;
      }
    }
    if (permission) {
      for (let y = 0; y < roi.height; y += 1) {
        const row = (roi.y + y) * current.width + roi.x;
        for (let x = 0; x < roi.width; x += 1) {
          const index = y * roi.width + x;
          const next = Math.min(alpha[index]!, permission[row + x]!);
          if (isAssetReplay && next !== alpha[index]) assetAlphaNarrowed = true;
          alpha[index] = next;
        }
      }
    }
    if (step.nativeProtection) {
      const cover = step.nativeProtection(roi, current);
      if (!cover || cover.length !== alpha.length) return current;
      for (let i = 0; i < alpha.length; i += 1) {
        if (cover[i]) {
          if (isAssetReplay && alpha[i]) assetAlphaNarrowed = true;
          alpha[i] = 0;
        }
      }
    }
    if (!alpha.some(Boolean)) return current;
    const crop = { ...roi, roi, data: sliceDestinationRoi(current, roi) };
    if (replay.kind === 'surface-asset' || replay.kind === 'flat-asset') {
      if (replay.kind === 'surface-asset' && replay.markReplace) {
        const oldMarkAlpha = replay.markReplace.resolveNativeOldMark(current, roi);
        if (!oldMarkAlpha || oldMarkAlpha.length !== alpha.length) return current;
        const personMask = replay.markReplace.resolveNativePersonMask?.(current, roi) ?? null;
        const ring = !assetAlphaNarrowed && resolvedNative?.band
          ? resolvedNative.band
          : computeRing(alpha, crop.width, crop.height, DEFAULT_MATTE_BAND_PX);
        const replaced = replayLocalMarkReplaceCrop({
          rgbCrop: crop,
          fullPhoto: current,
          asset: replay.asset,
          allowed: alpha,
          ring,
          oldMarkAlpha,
          personMask,
          localMethod: replay.markReplace.localMethod,
          finish: replay.markReplace.finish,
          gamma: replay.markReplace.gamma,
          shadeRange: replay.markReplace.shadeRange,
          insetPx: replay.markReplace.insetPx,
        });
        if (!replaced) return current;
        const composited = compositeDetailTransferPatch({
          destination: current, roi, alpha, patch: replaced,
          workingSource: null, detail: 'none', inwardFeatherPx: 0,
        }).raster;
        wrote(roi, alpha, stepLimit);
        return blend(constrainMatteWrites(current, composited, roi, stepLimit, step.preserveAlpha), roi, alpha, stepLimit);
      }
      const ring = !assetAlphaNarrowed && resolvedNative?.band
        ? resolvedNative.band
        : !assetAlphaNarrowed && step.band
          ? project(step.band)
          : computeRing(alpha, crop.width, crop.height, DEFAULT_MATTE_BAND_PX);
      const replayed = replayContainAssetCrop({
        rgbCrop: crop,
        alpha,
        ring,
        asset: replay.asset,
        fit: replay.kind === 'flat-asset' ? replay.fit : (replay.fit ?? 'contain'),
        finish: replay.finish,
        insetPx: replay.insetPx,
        ...(replay.box ? { box: replay.box } : {}),
        photoSize: { width: current.width, height: current.height },
      });
      if (!replayed) return current;
      const composited = compositeDetailTransferPatch({
        destination: current, roi, alpha, patch: replayed,
        workingSource: null, detail: 'none', inwardFeatherPx: 0,
      }).raster;
      wrote(roi, alpha, stepLimit);
      return blend(constrainMatteWrites(current, composited, roi, stepLimit, step.preserveAlpha), roi, alpha, stepLimit);
    }
    const band = resolvedNative!.band;
    let effectiveLimit = stepLimit ? stepLimit.slice() : undefined;
    if (permission) {
      effectiveLimit ??= new Uint8Array(roi.width * roi.height).fill(255);
      for (let y = 0; y < roi.height; y += 1) {
        const row = (roi.y + y) * current.width + roi.x;
        for (let x = 0; x < roi.width; x += 1) {
          const index = y * roi.width + x;
          effectiveLimit[index] = Math.min(effectiveLimit[index]!, permission[row + x]!);
        }
      }
    }
    if (step.nativeProtection) {
      const cover = step.nativeProtection(roi, current);
      if (!cover || cover.length !== alpha.length) return current;
      effectiveLimit ??= new Uint8Array(roi.width * roi.height).fill(255);
      for (let i = 0; i < alpha.length; i += 1) if (cover[i]) effectiveLimit[i] = 0;
    }
    let composited: RgbaImage;
    try {
      composited = renderNativeMatchRing(crop, { roi, alpha: fillAlpha, band, edge: resolvedNative!.edge }, current, step.detail, replay.kind);
    } catch (error) {
      if (error instanceof SourceUnavailableError) return current;
      throw error;
    }
    wrote(roi, fillAlpha, effectiveLimit);
    return blend(constrainMatteWrites(current, composited, roi, effectiveLimit, step.preserveAlpha), roi, alpha, effectiveLimit);
  }
  if (replay?.kind === 'silhouette') {
    const baseline = applyRetainedMaskedPatch(current, {
      ...step, patch: replay.fallback.patch, mask: replay.fallback.alpha, nativeReplay: replay.fallback.replay, nativeWriteLimit: undefined, blend: undefined,
    }, permission, true, expansion, onWrite && (({ roi, alpha }) => wrote(roi, alpha, limit)));
    const protection = replay.protection('native-roi', nativeRoi);
    if (protection || replay.coverage.some(value => value & 256)) {
      refineSilhouette(current, nativeRoi, project(replay.alpha), baseline, replay.backdrop, replay.softness, protection,
        { coverage: replay.coverage, roi: workingRoi, size: step.sourceSize }, permission);
    }
    const alpha = step.blend && step.mask ? project(step.mask).map((weight, i) => {
      const x = nativeRoi.x + i % nativeRoi.width, y = nativeRoi.y + Math.floor(i / nativeRoi.width);
      return protection?.[i] ? 0 : Math.min(weight, permission?.[y * current.width + x] ?? 255);
    }) : null;
    return blend(constrain(baseline), nativeRoi, alpha, limit);
  }
  const workingAlpha = replay?.kind === 'edge' ? replay.matte.alpha : step.mask;
  const workingBand = replay?.kind === 'edge' ? replay.matte.band : step.band;
  // A working-grid backdrop can hide mixed pixels that only the native matte resolves.
  const nativeBackdrop = !sameGrid && replay?.kind === 'studio-shadow' && replay.targetsBackdrop
    ? replay.atlas.getMask({ part: 'backdrop' }, 'native-roi', nativeRoi) : null;
  const fitAlpha = nativeBackdrop?.length === nativeRoi.width * nativeRoi.height
    ? nativeBackdrop : workingAlpha ? project(workingAlpha) : null;
  let nativeAlpha = fitAlpha;
  const scaleX = step.sourceSize.width / current.width;
  const scaleY = step.sourceSize.height / current.height;
  const mapX = (x: number) => {
    const center = nativeRoi.x + x + 0.5;
    return (mapping ? mapping.toPreviewX(center) : center * scaleX) - workingRoi.x - 0.5;
  };
  const mapY = (y: number) => {
    const center = nativeRoi.y + y + 0.5;
    return (mapping ? mapping.toPreviewY(center) : center * scaleY) - workingRoi.y - 0.5;
  };
  if (step.nativeReplay?.kind === 'smooth-surface') {
    if (mapping || !step.mask || !fitAlpha || !limit || step.mask.length !== workingRoi.width * workingRoi.height
      || limit.length !== fitAlpha.length || (permission && permission.length !== current.width * current.height)) return current;
    const crop = { ...nativeRoi, roi: nativeRoi, data: sliceDestinationRoi(current, nativeRoi) };
    const { witness } = step.nativeReplay;
    if (!confirmsSmoothSurface(crop, witness, mapX, mapY)) return current;
    const protection = step.nativeProtection?.(nativeRoi, current);
    if (step.nativeProtection && (!protection || protection.length !== limit.length)) return current;
    const allowed = limit.map((value, i) => {
      const x = nativeRoi.x + i % nativeRoi.width;
      const y = nativeRoi.y + Math.floor(i / nativeRoi.width);
      return protection?.[i] ? 0 : Math.min(value, permission?.[y * current.width + x] ?? 255);
    });
    const fill = renderSmoothSurface(crop, fitAlpha, allowed, witness, mapX, mapY);
    if (fill) wrote(nativeRoi, fill.alpha, allowed);
    return fill ? blend(compositeDetailTransferPatch({
      destination: current, roi: nativeRoi, alpha: fill.alpha, patch: fill.crop, detail: 'none',
    }).raster, nativeRoi, fill.alpha, allowed) : current;
  }
  const openEdge = replay?.kind === 'edge' && replay.matte.edge === 'open' && !permission;
  // Removal patches already carry the intended coverage. Softening it brings the removed pigment back.
  // A ground ratio is already smooth; softening its coverage would leave a light rim along the contact shadow.
  const smoothInside = !sameGrid && !mapping && !step.preserveCoverage
    && current.width >= step.sourceSize.width && current.height >= step.sourceSize.height
    && replay?.kind !== 'background' && replay?.kind !== 'ground-ratio' && !structural && !openEdge;
  if ((replay?.kind === 'background' || openEdge || smoothInside) && workingAlpha && fitAlpha) {
    nativeAlpha = fitAlpha.slice();
    const { width, height } = workingRoi;
    const bounded = Boolean(permission) || (replay?.kind === 'background' && replay.bounded) || smoothInside;
    const skipUnadmitted = bounded || replay?.kind === 'edge';
    const column = new Int32Array(nativeRoi.width);
    const subpixel = new Float64Array(nativeRoi.width);
    for (let x = 0; x < nativeRoi.width; x++) {
      const sx = Math.max(0, Math.min(width - 1, mapX(x)));
      column[x] = Math.floor(sx);
      subpixel[x] = sx - column[x]!;
    }
    for (let y = 0; y < nativeRoi.height; y += 1) {
      const sy = Math.max(0, Math.min(height - 1, mapY(y)));
      const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, height - 1), fy = sy - y0;
      for (let x = 0; x < nativeRoi.width; x += 1) {
        const i = y * nativeRoi.width + x;
        const prior = fitAlpha[i]!;
        if (!prior && skipUnadmitted) continue;
        const x0 = column[x]!, x1 = Math.min(x0 + 1, width - 1), fx = subpixel[x]!;
        const a0 = workingAlpha[y0 * width + x0]!, a1 = workingAlpha[y0 * width + x1]!;
        const b0 = workingAlpha[y1 * width + x0]!, b1 = workingAlpha[y1 * width + x1]!;
        if (a0 === prior && a1 === prior && b0 === prior && b1 === prior) continue;
        const a = a0 * (1 - fx) + a1 * fx;
        const b = b0 * (1 - fx) + b1 * fx;
        const weight = Math.round(a * (1 - fy) + b * fy);
        // Edge replay can extend only through its fitted and protected outer band.
        nativeAlpha[i] = bounded ? Math.min(weight, prior) : weight;
      }
    }
  }
  if (permission) {
    nativeAlpha = nativeAlpha?.slice() ?? new Uint8Array(nativeRoi.width * nativeRoi.height).fill(255);
    for (let y = 0; y < nativeRoi.height; y += 1) {
      const row = (nativeRoi.y + y) * current.width + nativeRoi.x;
      for (let x = 0; x < nativeRoi.width; x += 1) {
        const index = y * nativeRoi.width + x;
        nativeAlpha[index] = Math.min(nativeAlpha[index]!, permission[row + x]!);
      }
    }
  }
  if (!sameGrid && step.nativeProtection) {
    const cover = step.nativeProtection(nativeRoi, current);
    if (!cover || cover.length !== nativeRoi.width * nativeRoi.height) return current;
    nativeAlpha = Uint8Array.from(cover, (value, index) => value ? 0 : nativeAlpha?.[index] ?? 255);
  }
  if (studioShadow) {
    if (!nativeAlpha) return current;
    if (limit) nativeAlpha = limitWriteAlpha(nativeAlpha, limit);
  } else if (structural) {
    if (!nativeAlpha) return current;
    // Keep uses the same full-coverage rule as the structural preview after applying its own write limits.
    nativeAlpha = nativeAlpha.map((value, i) => value === 255 && (!limit || limit[i] === 255) ? 255 : 0);
  }
  const nativeBand = workingBand ? project(workingBand) : null;
  const nativeCrop = () => ({ ...nativeRoi, roi: nativeRoi, data: sliceDestinationRoi(current, nativeRoi) });
  const shadow = replay?.kind === 'studio-shadow' && nativeAlpha
    ? renderStudioShadowPatch(replay.source, nativeCrop(), nativeAlpha, current, replay.atlas, 'native-roi')
    : null;
  const rail = replay?.kind === 'rail' && nativeAlpha
    ? replayRailExtrusion(nativeCrop(), nativeAlpha, project(replay.excluded), replay.extrusion, mapX, mapY, !mapping) : null;
  // A ratio only maps through the plain photo scale; an expansion mapping keeps the upsampled patch.
  const groundRatio = replay?.kind === 'ground-ratio' && nativeAlpha && !mapping
    && replay.width === workingRoi.width && replay.height === workingRoi.height
    ? renderGroundRatioReplay(nativeCrop(), replay, mapX, mapY) : null;
  const patch = rail ?? shadow?.patch ?? groundRatio ?? (replay?.kind === 'background' && nativeAlpha
    ? renderBackgroundLayerSource(replay.source, nativeCrop(), nativeAlpha)
    : replay?.kind === 'seam' && nativeAlpha
      ? renderSeamContinuation(nativeCrop(), nativeAlpha, replay.continuation, mapX, mapY, mapX(1) - mapX(0), mapY(1) - mapY(0))
      : replay?.kind === 'edge' ? replay.fallback ?? replay.patch : step.patch);
  const result = compositeDetailTransferPatch({
    destination: current,
    roi: nativeRoi,
    alpha: shadow?.alpha ?? nativeAlpha,
    band: nativeBand,
    excludeDetailMask: step.excludeDetailMask ? project(step.excludeDetailMask) : undefined,
    patch,
    workingSource: step.workingSource ?? null,
    // The ratio replay already carries native texture: transferring detail again would double it.
    detail: studioShadow || recolor || groundRatio ? 'none' : step.detail,
    physics: !studioShadow && !recolor && !groundRatio && step.detail === 'match-grain' ? memoizedPhotoPhysicsProfile(current) : undefined,
    ...(mapping && !structural ? { patchCoordinates: {
      x: (x: number) => expansionPatchSample(mapping.toPreviewX(nativeRoi.x + x + 0.5),
        mapping.left, mapping.right, workingRoi.x, workingRoi.width, patch.width),
      y: (y: number) => expansionPatchSample(mapping.toPreviewY(nativeRoi.y + y + 0.5),
        mapping.top, mapping.bottom, workingRoi.y, workingRoi.height, patch.height),
    } } : {}),
    inwardFeatherPx: studioShadow || (sameGrid && (recolor || step.nativeReplay?.kind === 'silhouette')) ? 0 : step.featherPx,
  }).raster;
  if (openEdge && fitAlpha && nativeAlpha && nativeBand) {
    const renderEdge = tileEdge ? replayNativeMatteEdgeTiles : replayNativeMatteEdge;
    renderEdge(current, result, nativeRoi, nativeAlpha, fitAlpha, nativeBand, replay, mapX, mapY);
  }
  wrote(nativeRoi, shadow?.alpha ?? nativeAlpha, limit);
  return blend(constrain(result), nativeRoi, nativeAlpha, limit);
}

/**
 * Native Keep of a guided-patch winner. The resampled Keep (the step without a replay, as before this replay existed)
 * writes the whole step; inside the native hole ∩ step mask ∩ write limit ∩ permission, minus native protection, the
 * fill reruns on native pixels and replaces it. Any decline keeps the resampled Keep byte for byte and is reported with
 * its reason.
 */
function keepGuidedPatchNative(
  current: RgbaImage, step: GeneralImageMaskedPatchStep, replay: Extract<LayerEdgeReplay, { kind: 'guided-patch' }>,
  nativeRoi: PixelRect, workingRoi: PixelRect, project: (mask: Uint8Array) => Uint8Array, limit: Uint8Array | undefined,
  permission: Uint8Array | undefined, mapped: boolean, resampled: () => RgbaImage,
): RgbaImage {
  const started = performance.now();
  const scale = Math.min(current.width / step.sourceSize.width, current.height / step.sourceSize.height);
  let holePixels = 0;
  const finish = (result: RgbaImage, reason?: string): RgbaImage => {
    replay.report?.({ healed: !reason, ...(reason ? { reason } : {}), scale, holePixels, milliseconds: performance.now() - started });
    return result;
  };
  const base = resampled();
  if (mapped || step.blend || replay.hole.length !== workingRoi.width * workingRoi.height
    || step.mask?.length !== workingRoi.width * workingRoi.height
    || (limit && limit.length !== nativeRoi.width * nativeRoi.height)
    || (permission && permission.length !== current.width * current.height)) {
    return finish(base, 'The step cannot map its hole onto the native grid.');
  }
  const cover = step.nativeProtection?.(nativeRoi, current);
  if (step.nativeProtection && (!cover || cover.length !== nativeRoi.width * nativeRoi.height)) {
    return finish(base, 'Native protection is unavailable.');
  }
  // The heal writes only inside the step's own mask, as every other replay does.
  const alpha = project(replay.hole).slice();
  const inside = project(step.mask);
  for (let i = 0; i < alpha.length; i += 1) {
    const p = (nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width;
    alpha[i] = cover?.[i] || !alpha[i] ? 0 : Math.min(inside[i]!, limit?.[i] ?? 255, permission?.[p] ?? 255);
    if (alpha[i]) holePixels += 1;
  }
  if (!holePixels) return finish(base, 'No native hole pixel is writable.');
  const healed = healGuidedPatchNative(base, step.sourceSize, nativeRoi, alpha, step.nativeProtection, replay);
  if ('declined' in healed) return finish(base, healed.declined);
  const composited = compositeDetailTransferPatch({
    destination: current, roi: nativeRoi, alpha, patch: healed.patch, workingSource: null, detail: 'none', inwardFeatherPx: 0,
  }).raster;
  const constrained = constrainMatteWrites(current, composited, nativeRoi, limit, step.preserveAlpha);
  const data = base.data.slice();
  for (let i = 0; i < alpha.length; i += 1) {
    if (!alpha[i]) continue;
    const o = ((nativeRoi.y + Math.floor(i / nativeRoi.width)) * current.width + nativeRoi.x + i % nativeRoi.width) * 4;
    data.set(constrained.data.subarray(o, o + 4), o);
  }
  return finish({ ...base, data });
}

/**
 * Reruns `componentLocalFill` on native pixels under the native write alpha. Sources come from a native window
 * covering every collar; the working-grid exclusion is projected onto it (protected parts and people grown by half a
 * working pixel, so a rounded boundary never lends their colour) and native protection is added across the whole
 * window, since collars reach past the ROI. Protection that cannot answer for the window declines the heal.
 */
function healComponentLocalNative(
  current: RgbaImage, sourceSize: Size, nativeRoi: PixelRect, alpha: Uint8Array,
  protection: GeneralImageMaskedPatchStep['nativeProtection'],
  replay: Extract<LayerEdgeReplay, { kind: 'component-local' }>,
): RgbaImage | null {
  const sx = current.width / sourceSize.width, sy = current.height / sourceSize.height;
  const sources = projectNativeSourceExclusion(current, sx, sy, replay.excluded, nativeRoi, protection);
  if (!sources) return null;
  const { window, excluded } = sources;
  const fill = componentLocalFill({ width: window.width, height: window.height, data: sliceDestinationRoi(current, window) },
    { ...nativeRoi, x: nativeRoi.x - window.x, y: nativeRoi.y - window.y }, alpha,
    { excludedFrame: excluded, seed: replay.seed, scale: Math.min(sx, sy),
      // The speck limit the preview heal used. Compete measures the raster whose digest keys this step's cache entry,
      // and the step's `sourceSize` is that raster's size, so the two frames are the same.
      maxComponentPx: componentLocalMaxPx(sourceSize.width, sourceSize.height) });
  return fill ? { width: nativeRoi.width, height: nativeRoi.height, data: fill.crop.data } : null;
}

/**
 * Projects a working-grid source exclusion (2 = the mark, 1 = protected part or person) onto its native window. The
 * protected part and person are grown by half a working pixel, so a rounded boundary never lends their colour, and
 * native protection is added across the whole window, since collars reach past the ROI. Null when the window does not
 * hold `inside`, the scale is not above the working grid, or protection cannot answer for the window.
 */
function projectNativeSourceExclusion(
  current: RgbaImage, sx: number, sy: number, source: Readonly<{ rect: PixelRect; mask: Uint8Array }>, inside: PixelRect,
  protection: GeneralImageMaskedPatchStep['nativeProtection'],
): { window: PixelRect; excluded: Uint8Array } | null {
  const { rect, mask } = source;
  if (!(sx > 1 || sy > 1) || mask.length !== rect.width * rect.height) return null;
  const x0 = Math.max(0, Math.floor(rect.x * sx)), y0 = Math.max(0, Math.floor(rect.y * sy));
  const x1 = Math.min(current.width, Math.ceil((rect.x + rect.width) * sx));
  const y1 = Math.min(current.height, Math.ceil((rect.y + rect.height) * sy));
  const window = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  if (inside.x < x0 || inside.y < y0 || inside.x + inside.width > x1 || inside.y + inside.height > y1) return null;
  const { width, height } = window;
  const excluded = new Uint8Array(width * height);
  const other = new Uint8Array(width * height);
  const columns = new Int32Array(width);
  for (let x = 0; x < width; x++) columns[x] = Math.floor((x0 + x + 0.5) / sx) - rect.x;
  for (let y = 0; y < height; y++) {
    const py = Math.floor((y0 + y + 0.5) / sy) - rect.y;
    if (py < 0 || py >= rect.height) continue;
    for (let x = 0; x < width; x++) {
      const px = columns[x]!;
      if (px < 0 || px >= rect.width) continue;
      const value = mask[py * rect.width + px]!;
      if (value === 2) excluded[y * width + x] = 1;
      else if (value) other[y * width + x] = 1;
    }
  }
  const radius = Math.ceil(Math.max(sx, sy) / 2);
  const rows = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!other[y * width + x]) continue;
      for (let dx = Math.max(0, x - radius); dx <= Math.min(width - 1, x + radius); dx++) rows[y * width + dx] = 1;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!rows[y * width + x]) continue;
      for (let dy = Math.max(0, y - radius); dy <= Math.min(height - 1, y + radius); dy++) excluded[dy * width + x] = 1;
    }
  }
  if (protection) {
    const cover = protection(window, current);
    if (!cover || cover.length !== width * height) return null;
    for (let i = 0; i < cover.length; i++) if (cover[i]) excluded[i] = 1;
  }
  return { window, excluded };
}

/**
 * Reruns `guidedPatchFill` on native pixels: `base` is the resampled Keep (the upsampled guided patch over the native
 * surround), so the fill keeps only the guide's shading, split at the preview's frequency scaled to the native grid,
 * and synthesizes the grain from the native surround. `alpha` is nativeRoi-sized; non-zero pixels are the hole.
 */
function healGuidedPatchNative(
  base: RgbaImage, sourceSize: Size, nativeRoi: PixelRect, alpha: Uint8Array,
  protection: GeneralImageMaskedPatchStep['nativeProtection'],
  replay: Extract<LayerEdgeReplay, { kind: 'guided-patch' }>,
): { readonly patch: RgbaImage } | { readonly declined: string } {
  const sx = base.width / sourceSize.width, sy = base.height / sourceSize.height;
  let left = nativeRoi.width, top = nativeRoi.height, right = -1, bottom = -1;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = i % nativeRoi.width, y = Math.floor(i / nativeRoi.width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const box = { x: nativeRoi.x + left, y: nativeRoi.y + top, width: right - left + 1, height: bottom - top + 1 };
  const sources = projectNativeSourceExclusion(base, sx, sy, replay.excluded, box, protection);
  if (!sources) return { declined: 'The native source window or protection is unavailable.' };
  const { window, excluded } = sources;
  const hole = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) hole[y * box.width + x] = alpha[(top + y) * nativeRoi.width + left + x] ? 255 : 0;
  }
  const frame = { width: window.width, height: window.height, data: sliceDestinationRoi(base, window) };
  const outcome = guidedPatchFill(frame, frame, { ...box, x: box.x - window.x, y: box.y - window.y }, hole,
    { excludedFrame: excluded, seed: replay.seed, ungated: true, scale: Math.min(sx, sy) });
  if (!outcome.ok) return { declined: outcome.declined };
  const patch = { width: nativeRoi.width, height: nativeRoi.height, data: sliceDestinationRoi(base, nativeRoi) };
  const filled = outcome.result.crop.data;
  for (let y = 0; y < box.height; y++) {
    const row = ((top + y) * nativeRoi.width + left) * 4;
    patch.data.set(filled.subarray(y * box.width * 4, (y + 1) * box.width * 4), row);
  }
  return { patch };
}

function nativeAdjustmentRoi(adjustment: GeneralImageRetainedMaskedAdjustment, { width, height }: Size): PixelRect {
  const { roi, maskSize } = adjustment;
  if (!roi) return { x: 0, y: 0, width, height };
  const x = Math.floor(roi.x * width / maskSize.width);
  const y = Math.floor(roi.y * height / maskSize.height);
  return { x, y, width: roi.width === 0 ? 0 : Math.ceil((roi.x + roi.width) * width / maskSize.width) - x,
    height: roi.height === 0 ? 0 : Math.ceil((roi.y + roi.height) * height / maskSize.height) - y };
}

/** Projects the adjustment once so the native replay and the editable node use the same mask. */
export function nativeRetainedAdjustmentMask(
  adjustment: GeneralImageRetainedMaskedAdjustment, source: RgbaImage, permission?: Uint8Array,
): Uint8Array {
  const { width, height } = source;
  const { mask: retained, maskSize } = adjustment;
  const mask = retained
    ? snapRetainedMaskToNative(retained, maskSize.width, maskSize.height, source)
    : new Uint8Array(width * height).fill(255);
  if (retained && adjustment.roi && canSnapRetainedMask(maskSize.width, maskSize.height, width, height)) {
    // The editable node uses the same projected ROI as the raster replay.
    const roi = nativeAdjustmentRoi(adjustment, source);
    mask.fill(0, 0, roi.y * width);
    mask.fill(0, (roi.y + roi.height) * width);
    for (let y = roi.y; y < roi.y + roi.height; y++) {
      mask.fill(0, y * width, y * width + roi.x);
      mask.fill(0, y * width + roi.x + roi.width, (y + 1) * width);
    }
  }
  const limit = adjustment.nativeWriteLimit?.({ x: 0, y: 0, width, height }, source);
  if (!permission && !limit) return mask;
  return Uint8Array.from(mask, (value, index) => Math.min(value, permission ? permission[index] ?? 0 : 255, limit ? limit[index] ?? 0 : 255));
}

export function applyNativeRetainedAdjustment(
  current: RgbaImage, step: GeneralImageRetainedMaskedAdjustment, mask: Uint8Array, options?: AdjustmentStepOptions,
): RgbaImage {
  const roi = nativeAdjustmentRoi(step, current);
  if (!step.roi) return applyAdjustmentNodeToRaster(current, roi, mask, step.node, step.curveSampling, 1, options);
  const { x, y, width: w, height: h } = roi;
  if (w === 0 || h === 0) return current;
  const alpha = new Uint8Array(w * h);
  for (let row = 0; row < h; row += 1) {
    const offset = (y + row) * current.width + x;
    alpha.set(mask.subarray(offset, offset + w), row * w);
  }
  return applyAdjustmentNodeToRaster(current, roi, alpha, step.node, step.curveSampling, 1, options);
}

/** Keep replays host-issued raster steps at native size. Its editable tone nodes are applied by the canvas. */
export function renderRetainedOperationRaster(source: RgbaImage, raster: GeneralImageRetainedOperationRaster): RgbaImage {
  let current = source;
  if (raster.programSteps) {
    current = startFromBytes(source);
    let exterior: Uint8Array | undefined;
    let expansion: GeneralImageRetainedFrame | undefined;
    const hasExteriorPatch = raster.programSteps.some(step => step.kind === 'masked-patch' && step.patch.frameExteriorOnly);
    for (const [index, step] of raster.programSteps.entries()) {
      if (step.kind === 'frame') {
        const output = step.frame.requestedSize ?? step.frame.transform.output;
        if (step.frame.nativeExpansion) expansion = step.frame;
        if (hasExteriorPatch && expansion) {
          exterior = generalImageFrameExtensionMask(retainedFrameTransform(step.frame, current, output), output);
        }
        current = renderRetainedOperationFrame(current, output, step.frame);
      } else if (step.kind === 'masked-patch') {
        const written: WrittenPixels[] = [];
        const patched = applyRetainedMaskedPatch(current, step.patch, step.patch.frameExteriorOnly ? exterior : undefined,
          false, expansion, region => written.push(region));
        carryLinearSteps(current, patched, written);
        current = patched;
      } else {
        current = applyNativeRetainedAdjustment(current, step.adjustment, nativeRetainedAdjustmentMask(step.adjustment, current),
          { reuseSource: true, last: !raster.programSteps.slice(index + 1).some(later => later.kind === 'adjust') });
      }
    }
    return raster.productInterior ? restoreCompositeProduct(source, current, raster.productInterior) : current;
  }
  for (const step of raster.steps) {
    if (step.kind === 'frame') {
      current = renderRetainedOperationFrame(current, step.frame.requestedSize ?? step.frame.transform.output, step.frame);
    } else if (step.kind === 'mark' || step.kind === 'local-skill') {
      if (!sameFrameSize(current, step.patch.native)) throw new Error('The native patch grid changed.');
      current = applyGeneralImageRemovalPatch(current, step.patch);
    } else if (step.kind === 'masked-patch') {
      current = applyRetainedMaskedPatch(current, step.patch);
    } else {
      const repaired = repairGeneralImageCorner(current, step.repair);
      if (!repaired) throw new Error('The native corner no longer matches its measured backdrop.');
      current = repaired;
    }
  }
  return current;
}

export function renderRetainedOperationPreviewTone(image: RgbaImage, tone: readonly Tone[]): RgbaImage {
  return { width: image.width, height: image.height, data: applyOperationsPreviewRgba(image.data, image.width, image.height, tone) };
}

function toneNodes(parameters: Extract<GeneralImageOperation, { kind: 'adjust-tone-colour' }>['parameters']): Tone[] {
  const { exposureMilliEv, temperaturePermille, tintPermille, saturationPermille } = parameters;
  const tone: Tone[] = [];
  if (exposureMilliEv) tone.push({ kind: 'exposure', exposureMilliEv });
  if (temperaturePermille || tintPermille) tone.push({ kind: 'temperature', temperaturePermille, tintPermille });
  if (saturationPermille) tone.push({ kind: 'vibrance', saturationPermille, vibrancePermille: 0 });
  return tone;
}

function checkedTone(source: RgbaImage, tone: readonly Tone[]): RgbaImage | null {
  let image = source;
  for (const effect of tone) {
    const next = renderRetainedOperationPreviewTone(image, [effect]);
    let brightness = 0, warmth = 0, tint = 0, saturation = 0;
    for (let i = 0; i < next.data.length; i += 4) {
      if (image.data[i + 3] !== next.data[i + 3]) return null;
      if (next.data[i + 3] === 0) continue;
      const r = next.data[i]! - image.data[i]!, g = next.data[i + 1]! - image.data[i + 1]!,
        b = next.data[i + 2]! - image.data[i + 2]!;
      brightness += r + g + b;
      warmth += r - b;
      tint += r + b - 2 * g;
      saturation += Math.max(next.data[i]!, next.data[i + 1]!, next.data[i + 2]!) - Math.min(next.data[i]!, next.data[i + 1]!, next.data[i + 2]!)
        - Math.max(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!) + Math.min(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!);
    }
    if (effect.kind === 'exposure' && brightness * effect.exposureMilliEv <= 0
      || effect.kind === 'temperature' && (effect.temperaturePermille !== 0 && warmth * effect.temperaturePermille <= 0
        || effect.tintPermille !== 0 && tint * effect.tintPermille <= 0)
      || effect.kind === 'vibrance' && saturation * effect.saturationPermille <= 0) return null;
    image = next;
  }
  return image;
}

function backgroundMatches(image: RgbaImage, mask: Uint8Array, color: readonly [number, number, number] | 'transparent') {
  let samples = 0, matches = 0;
  const stride = Math.max(1, Math.floor(Math.min(image.width, image.height) / 128));
  for (let y = 0; y < image.height; y += stride) {
    for (let x = 0; x < image.width; x += stride) {
      const index = y * image.width + x;
      if (mask[index] !== 0) continue;
      samples++;
      const p = index * 4;
      if (color === 'transparent' ? image.data[p + 3] === 0
        : image.data[p + 3] === 255 && color.every((value, channel) => Math.abs(image.data[p + channel]! - value) <= BACKGROUND_MATCH_TOLERANCE)) matches++;
    }
  }
  return samples > 0 && matches / samples >= 0.95;
}

function frameRequest(frame: Extract<GeneralImageOperation, { kind: 'frame' }> | undefined,
  background: Extract<GeneralImageOperation, { kind: 'replace-background' }> | undefined): LocalFrameRequest {
  const { width, height, square, margin, marginPixels } = frame?.parameters ?? { width: 0, height: 0, square: false, margin: 0, marginPixels: 0 };
  const color = background?.parameters;
  return { frame: !!frame, square, ratio: null, size: width ? { width, height } : null,
    margin: marginPixels ? null : margin, marginPixels: marginPixels || null,
    background: color?.mode === 'transparent' ? resolveBackgroundColourName('transparent')
      : color ? { kind: 'solid', rgb: [color.red, color.green, color.blue], label: '', isWhiteStudio: false } : null };
}

export function executeGeneralImageOperationPlan(plan: Extract<GeneralImageOperationPlanReply, { kind: 'operation-plan' }>,
  facts: GeneralImageOperationFacts,
  mark: GeneralImageRemovalPatch | readonly GeneralImageRemovalPatch[] | null = null): LocalPhotoFrameDraft | null {
  if (!generalImageOperationPlanAllowed(plan, facts.scene)) return null;
  const { operations } = plan;
  const markPatches = Array.isArray(mark) ? mark : mark ? [mark] : [];
  let markIndex = 0;
  // The planner's scene sees through recognized marks. The output still uses
  // the full matte whenever the request leaves any of those marks in place.
  const retainedMarks = [...facts.corners].filter(([corner]) => !operations.some(operation =>
    operation.kind === 'remove-corner-mark' && operation.parameters.corner === corner)).map(([, mark]) => mark);
  let retainOriginalMarks = retainedMarks.length > 0;
  let image = facts.source;
  let native = facts.scene.native;
  let framing = facts.frame;
  let tone: Tone[] = [];
  const steps: RasterStep[] = [];
  const measured = new Set<string>();
  let removal: GeneralImageRemovalReceipt | undefined;
  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index]!;
    switch (operation.kind) {
      case 'remove-corner-mark':
      case 'replace-logo': {
        const mark = facts.corners.get(operation.parameters.corner);
        if (!mark) return null;
        const repair = { ...mark, replacement: operation.kind === 'replace-logo' ? facts.replacement : null };
        if (operation.kind === 'replace-logo' && !repair.replacement) return null;
        const result = repairGeneralImageCorner(image, repair);
        if (!result) return null;
        steps.push({ kind: 'corner', repair });
        image = result;
        if (operation.kind === 'remove-corner-mark') removal = { method: 'clean-sample-fill', reason: 'uniform-surround' };
        break;
      }
      case 'remove-mark': {
        const patch = markPatches[markIndex++];
        if (!patch) return null;
        image = applyGeneralImageRemovalPatch(image, patch);
        steps.push({ kind: 'mark', patch });
        removal = patch.receipt;
        break;
      }
      case 'frame':
      case 'replace-background': {
        if (retainOriginalMarks) {
          framing = readLocalPhotoFrameFacts(image);
          retainOriginalMarks = false;
        }
        if (!framing) return null;
        let frame = operation.kind === 'frame' ? operation : undefined;
        let background = operation.kind === 'replace-background' ? operation : undefined;
        const following = operations[index + 1];
        // A solid or transparent backdrop and subject placement share a single resample.
        if (frame && following?.kind === 'replace-background') { background = following; index++; }
        else if (background && following?.kind === 'frame') { frame = following; index++; }
        const result = executeLocalPhotoFrame(frameRequest(frame, background), image, native, framing);
        if (!result) return null;
        const transform = result.frame.transform;
        const left = transform.centerX - transform.output.width / (2 * transform.scale);
        const top = transform.centerY - transform.output.height / (2 * transform.scale);
        if (retainedMarks.some(({ box }) => box.x < left || box.y < top
          || box.x + box.width > left + transform.output.width / transform.scale
          || box.y + box.height > top + transform.output.height / transform.scale)) return null;
        const warped = warpGeneralImageFrameMask(result.productMatte, transform);
        const output = { ...transform.output, data: result.rgba };
        const color = result.frame.localRaster?.background;
        const renderedMatte = background && generalImageRetainedFrameMatte(result.frame);
        if (warped.retained < 0.99 || background && (!color || !renderedMatte
          || !backgroundMatches(output, warpGeneralImageFrameMask(renderedMatte.alpha, transform).mask, color))) return null;
        steps.push({ kind: 'frame', frame: result.frame });
        native = result.frame.requestedSize!;
        image = output;
        framing = { matte: warped.mask, working: localMethodWorkingSource({ ...transform.output, rgba: image.data }),
          sourceAlphaCutout: color === 'transparent' || !color && framing.sourceAlphaCutout, refractiveTrimap: false };
        if (frame) result.measured.forEach(check => measured.add(check));
        if (background) GENERAL_IMAGE_OPERATIONS['replace-background'].measurements.forEach(check => measured.add(check));
        break;
      }
      case 'straighten': {
        const rotation = facts.scene.tilt;
        if (rotation === null) return null;
        const { width, height } = operation.parameters;
        const requestedSize = width ? { width, height } : native;
        const size = { width: image.width, height: image.height };
        const preview = width ? generalImageFramePreviewSize(requestedSize) : size;
        const transform = preview && planGeneralImageFrame(size, preview, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation }, null);
        if (!transform) return null;
        const frame = { transform, requestedSize, subjectMask: null };
        const output = renderRetainedOperationFrame(image, transform.output, frame);
        const residual = measureGeneralImageTilt(output, facts.tiltAxis ?? undefined);
        const maxResidual = Math.abs(rotation) < 0.25
          ? RESIDUAL_TILT_DEGREES
          : Math.min(RESIDUAL_TILT_DEGREES, Math.abs(rotation) / 2);
        if (residual === null || Math.abs(residual) > maxResidual) return null;
        steps.push({ kind: 'frame', frame });
        native = requestedSize;
        image = output;
        if (framing) {
          const warped = warpGeneralImageFrameMask(framing.matte, transform);
          framing = warped.retained < 0.99 ? null : { ...framing, matte: warped.mask,
            working: localMethodWorkingSource({ ...transform.output, rgba: image.data }), workingAlpha: null };
        }
        break;
      }
      case 'adjust-tone-colour': {
        tone = toneNodes(operation.parameters);
        const output = checkedTone(image, tone);
        if (!output) return null;
        image = output;
        break;
      }
      case 'recolor-surface':
      case 'ground-composite':
      case 'cutout-background':
      case 'masked-tone':
      case 'upscale':
        return null; // The controller uses the existing asynchronous on-device enlargement.
    }
    GENERAL_IMAGE_OPERATIONS[operation.kind].measurements.forEach(check => measured.add(check));
  }
  const pixels = encodeGeneralImagePixels(image.width, image.height, image.data);
  if (!pixels || sameFrameSize(image, facts.source) && image.data.every((value, index) => value === facts.source.data[index])
    && sameFrameSize(native, facts.scene.native)) return null;
  const rasterFrames = steps.flatMap(step => step.kind === 'frame' ? [step.frame] : []);
  const transform = (rasterFrames.length ? rasterFrames.map(frame => frame.transform).reduce((first, second) => {
    const angle = first.rotation * Math.PI / 180;
    const dx = second.centerX - first.output.width / 2, dy = second.centerY - first.output.height / 2;
    return { ...first, output: second.output, scale: first.scale * second.scale, rotation: first.rotation + second.rotation,
      centerX: first.centerX + (Math.cos(angle) * dx + Math.sin(angle) * dy) / first.scale,
      centerY: first.centerY + (-Math.sin(angle) * dx + Math.cos(angle) * dy) / first.scale };
  }) : null) ?? parseGeneralImageFrameTransform({ source: facts.scene.working, output: { width: image.width, height: image.height },
    centerX: facts.source.width / 2, centerY: facts.source.height / 2, scale: Math.min(image.width / facts.source.width, image.height / facts.source.height), rotation: 0 });
  if (!transform) return null;
  const frame: GeneralImageRetainedFrame = Object.freeze({ transform, requestedSize: native, subjectMask: null,
    operationRaster: Object.freeze({ steps: Object.freeze(steps), tone: Object.freeze(tone) }) });
  let opaquePixels = 0;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] === 255) opaquePixels++;
  return { pixels: Object.freeze(pixels), frame, measured: Object.freeze([...measured]), opaquePixels, ...(removal ? { removal } : {}) };
}

const DEFAULT_MAX_INSPECTION_STEP_PIXELS = 2_000_000;

/**
 * Replays a retained asset-only operation plan directly onto a bounded native inspection crop
 * before Keep, using the same `replayContainAssetCrop` + matte constraints as Keep without
 * allocating or reading the full native photo. Returns `null` when any step requires another
 * replay mode or exceeds `maxStepPixels` so callers fall back to scaled-preview reconstruction.
 */
export async function renderNativeAssetInspectionRect(input: Readonly<{
  operationRaster: GeneralImageRetainedOperationRaster;
  nativeSize: Size;
  rect: PixelRect;
  originalRect: Uint8Array;
  readNativeRect: (roi: PixelRect) => Promise<Uint8Array | null>;
  maxStepPixels?: number;
}>): Promise<Uint8Array | null> {
  const { operationRaster, nativeSize, rect, originalRect, readNativeRect } = input;
  if (operationRaster.productInterior || operationRaster.maskedTone || operationRaster.tone.length > 0) return null;
  const steps = operationRaster.programSteps ?? operationRaster.steps;
  if (steps.length === 0) return null;
  for (const step of steps) {
    if (step.kind !== 'masked-patch') return null;
    const replay = step.patch.nativeReplay;
    if (!replay || (replay.kind !== 'surface-asset' && replay.kind !== 'flat-asset')) return null;
    if (replay.kind === 'surface-asset' && replay.markReplace) return null;
    if (step.patch.frameExteriorOnly || step.patch.nativeRoi) return null;
  }

  const maxStepPixels = input.maxStepPixels ?? DEFAULT_MAX_INSPECTION_STEP_PIXELS;
  const out = originalRect.slice();
  const sizeStub: RgbaImage = { width: nativeSize.width, height: nativeSize.height, data: new Uint8Array(0) };

  for (const step of steps) {
    if (step.kind !== 'masked-patch') return null;
    const patch = step.patch;
    const replay = patch.nativeReplay;
    if (!replay || (replay.kind !== 'surface-asset' && replay.kind !== 'flat-asset')) return null;

    const workingRoi = patch.roi ?? { x: 0, y: 0, width: patch.sourceSize.width, height: patch.sourceSize.height };
    const sameGrid = patch.sourceSize.width === nativeSize.width && patch.sourceSize.height === nativeSize.height;
    const resolvedNative = replay.resolveNativeMatte?.(nativeSize) ?? null;
    if (replay.resolveNativeMatte && !resolvedNative) continue;

    let roi: PixelRect;
    if (resolvedNative) {
      roi = resolvedNative.roi;
    } else if (sameGrid) {
      roi = workingRoi;
    } else {
      const x0 = Math.max(0, Math.floor((workingRoi.x * nativeSize.width) / patch.sourceSize.width));
      const y0 = Math.max(0, Math.floor((workingRoi.y * nativeSize.height) / patch.sourceSize.height));
      const x1 = Math.min(nativeSize.width, Math.ceil(((workingRoi.x + workingRoi.width) * nativeSize.width) / patch.sourceSize.width));
      const y1 = Math.min(nativeSize.height, Math.ceil(((workingRoi.y + workingRoi.height) * nativeSize.height) / patch.sourceSize.height));
      roi = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
    }
    if (roi.width <= 0 || roi.height <= 0) continue;

    const ix0 = Math.max(rect.x, roi.x);
    const iy0 = Math.max(rect.y, roi.y);
    const ix1 = Math.min(rect.x + rect.width, roi.x + roi.width);
    const iy1 = Math.min(rect.y + rect.height, roi.y + roi.height);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    if (roi.width * roi.height > maxStepPixels) return null;

    const project = (mask: Uint8Array): Uint8Array => {
      if (sameGrid) return mask.slice();
      const projected = new Uint8Array(roi.width * roi.height);
      const xs = new Int32Array(roi.width);
      for (let x = 0; x < xs.length; x += 1) {
        const center = roi.x + x + 0.5;
        xs[x] = Math.floor((center * patch.sourceSize.width) / nativeSize.width) - workingRoi.x;
      }
      for (let y = 0; y < roi.height; y += 1) {
        const center = roi.y + y + 0.5;
        const sy = Math.floor((center * patch.sourceSize.height) / nativeSize.height) - workingRoi.y;
        if (sy < 0 || sy >= workingRoi.height) continue;
        for (let x = 0; x < xs.length; x += 1) {
          const sx = xs[x]!;
          if (sx >= 0 && sx < workingRoi.width) projected[y * roi.width + x] = mask[sy * workingRoi.width + sx]!;
        }
      }
      return projected;
    };

    const alpha = (resolvedNative
      ? resolvedNative.alpha
      : patch.mask ? project(patch.mask) : new Uint8Array(roi.width * roi.height).fill(255)).slice();

    const stepLimit = patch.nativeWriteLimit?.(roi, sizeStub);
    let assetAlphaNarrowed = false;
    if (stepLimit) {
      for (let i = 0; i < alpha.length; i += 1) {
        const next = Math.min(alpha[i]!, stepLimit[i]!);
        if (next !== alpha[i]) assetAlphaNarrowed = true;
        alpha[i] = next;
      }
    }
    if (patch.nativeProtection) {
      const cover = patch.nativeProtection(roi, nativeSize);
      if (!cover || cover.length !== alpha.length) continue;
      for (let i = 0; i < alpha.length; i += 1) {
        if (cover[i]) {
          if (alpha[i]) assetAlphaNarrowed = true;
          alpha[i] = 0;
        }
      }
    }
    if (!alpha.some(Boolean)) continue;

    let roiData: Uint8Array;
    const roiInsideRect = roi.x >= rect.x && roi.y >= rect.y
      && roi.x + roi.width <= rect.x + rect.width && roi.y + roi.height <= rect.y + rect.height;
    if (roiInsideRect) {
      roiData = new Uint8Array(roi.width * roi.height * 4);
      for (let y = 0; y < roi.height; y += 1) {
        const srcOff = ((roi.y - rect.y + y) * rect.width + (roi.x - rect.x)) * 4;
        roiData.set(out.subarray(srcOff, srcOff + roi.width * 4), y * roi.width * 4);
      }
    } else {
      const fetched = await readNativeRect(roi);
      if (!fetched) return null;
      roiData = fetched.slice();
      for (let y = iy0; y < iy1; y += 1) {
        const srcOff = ((y - rect.y) * rect.width + (ix0 - rect.x)) * 4;
        const dstOff = ((y - roi.y) * roi.width + (ix0 - roi.x)) * 4;
        roiData.set(out.subarray(srcOff, srcOff + (ix1 - ix0) * 4), dstOff);
      }
    }

    const ring = !assetAlphaNarrowed && resolvedNative?.band
      ? resolvedNative.band
      : !assetAlphaNarrowed && patch.band
        ? project(patch.band)
        : computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX);
    const crop = { ...roi, roi, data: roiData };
    const replayed = replayContainAssetCrop({
      rgbCrop: crop,
      alpha,
      ring,
      asset: replay.asset,
      fit: replay.kind === 'flat-asset' ? replay.fit : (replay.fit ?? 'contain'),
      finish: replay.finish,
      insetPx: replay.insetPx,
      ...(replay.box ? { box: replay.box } : {}),
      photoSize: nativeSize,
    });
    if (!replayed) continue;

    const localRoi: PixelRect = { x: 0, y: 0, width: roi.width, height: roi.height };
    const baseCrop: RgbaImage = { width: roi.width, height: roi.height, data: roiData };
    const composited = compositeDetailTransferPatch({
      destination: baseCrop, roi: localRoi, alpha, patch: replayed,
      workingSource: null, detail: 'none', inwardFeatherPx: 0,
    }).raster;
    const constrained = constrainMatteWrites(baseCrop, composited, localRoi, stepLimit, patch.preserveAlpha);
    const scale = Math.max(1, Math.min(nativeSize.width / patch.sourceSize.width, nativeSize.height / patch.sourceSize.height));
    const finalCrop = patch.blend
      ? applyLayerBlend(baseCrop, constrained, localRoi, alpha, patch.blend, stepLimit, scale)
      : constrained;

    for (let y = iy0; y < iy1; y += 1) {
      const srcOff = ((y - roi.y) * roi.width + (ix0 - roi.x)) * 4;
      const dstOff = ((y - rect.y) * rect.width + (ix0 - rect.x)) * 4;
      out.set(finalCrop.data.subarray(srcOff, srcOff + (ix1 - ix0) * 4), dstOff);
    }
  }

  return out;
}
