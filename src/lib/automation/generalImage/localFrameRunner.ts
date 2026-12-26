import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import { resampleFramingRgba } from '@/lib/marketplace/resample';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { decontaminateSubjectForeground, frameSubjectOnBackground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { explicitGeneralImageFramePixelMargin, generalImageFramePreviewSize, parseGeneralImageFrameTransform, sameFrameSize, type GeneralImageRetainedFrame } from './framing';
import { generalImageRetainedFrameMatte, measureGeneralImageFramingMargins } from './framingRaster';
import { measureLocalMethodPlacement, planLocalMethodLayout } from './methodLocalFraming';
import { deriveClassicalSubject, estimateStudioSweepField, localMethodWorkingSource, STUDIO_GLASS_SUBJECT_ROUTE } from './methodLocalSubject';
import { bytesToBase64, decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { readLocalFrameRequest, type LocalFrameRequest } from './localFrameRequest';
import { framingProductMatte, separateFramingCastShadow } from './localFrameSubject';
import type { ResolvedMatte } from './layerProgramTypes';
import type { SceneModel, ScenePartName } from './sceneModelTypes';
import type { GeneralImagePixels } from './types';

export interface LocalPhotoFrameDraft {
  readonly pixels: GeneralImagePixels;
  readonly frame: GeneralImageRetainedFrame;
  readonly measured: readonly string[];
  readonly opaquePixels: number;
  readonly removal?: import('./operationRemoval').GeneralImageRemovalReceipt;
  /** Optional working-grid alpha8 mask identifying the edited subject for review crops and delivery-gate scoping. */
  readonly targetMask?: Uint8Array;
}

function renderLocalPhotoFrame(source: RgbaImage, output: Size, frame: GeneralImageRetainedFrame, sourceGridMatte?: Uint8Array): Uint8Array {
  const local = frame.localRaster!;
  const { width, height, data: rgba } = source;
  const { transform } = frame;
  const scale = transform.scale * transform.source.width / width * output.width / transform.output.width;
  const translateX = output.width / 2 - transform.centerX * width / transform.source.width * scale;
  const translateY = output.height / 2 - transform.centerY * height / transform.source.height * scale;
  const layout: LayoutTransform = { scale, translateX, translateY, canvas: output, mode: 'centre', placedBox: {
    left: translateX, top: translateY, right: width * scale + translateX, bottom: height * scale + translateY,
  } };
  if (local.background === null) return resampleFramingRgba(source, layout, local.padding ?? undefined);
  const matte = sourceGridMatte ? { alpha: sourceGridMatte, size: source } : generalImageRetainedFrameMatte(frame);
  if (!matte) throw new Error('A local background replacement needs its admitted subject matte.');
  const subjectAlpha = sameFrameSize(source, matte.size) ? matte.alpha
    : upsampleAlpha8Bilinear(matte.alpha, matte.size.width, matte.size.height, width, height);
  const sweep = local.sourceAlphaCutout ? null : estimateStudioSweepField(localMethodWorkingSource({ width, height, rgba }));
  const input = { width, height, rgba, subjectAlpha, sweep, sourceAlphaCutout: local.sourceAlphaCutout, refractiveTrimap: local.refractiveTrimap };
  if (local.background === 'transparent') {
    const { foreground, alpha } = decontaminateSubjectForeground({ ...input, preserveOpaqueInterior: true });
    for (let i = 0; i < alpha.length; i++) foreground[i * 4 + 3] = Math.round(alpha[i]! * 255);
    return resampleFramingRgba({ width, height, data: foreground }, layout);
  }
  const box = wholeProductBounds(subjectAlpha, source);
  if (!box) throw new Error('The subject matte has no foreground.');
  const placed: LayoutTransform = { ...layout, placedBox: {
    left: box.x * scale + translateX, top: box.y * scale + translateY,
    right: (box.x + box.width) * scale + translateX, bottom: (box.y + box.height) * scale + translateY,
  } };
  const castShadow = local.castShadow;
  const castAlpha = castShadow && decodeGeneralImageBytes(castShadow.alpha8Base64, castShadow.width * castShadow.height);
  return frameSubjectOnBackground({ ...input, background: local.background, targetSize: output, transform: placed, shadow: 'keep', preserveFramingDetail: true,
    filterStudioShadowStrokes: true, castShadow: castShadow && castAlpha ? { ...castShadow, alpha: castAlpha } : undefined }, false).rgba;
}

/** Keep and the evaluator replay the admitted placement on native pixels. */
export function renderRetainedLocalPhotoFrame(source: RgbaImage, output: Size, frame: GeneralImageRetainedFrame): Uint8Array {
  return renderLocalPhotoFrame(source, output, frame);
}

const prepared = new WeakMap<GeneralImagePixels, { goal: string; native: Size; draft: LocalPhotoFrameDraft }>();

export function prepareLocalPhotoFrame(
  goal: string,
  source: GeneralImagePixels,
  native: Size = source,
  sceneModel?: SceneModel,
): LocalPhotoFrameDraft | null {
  const existing = prepared.get(source);
  if (existing?.goal === goal && sameFrameSize(existing.native, native)) return existing.draft;
  const request = readLocalFrameRequest(goal);
  if (!request) return null;
  const data = decodeGeneralImagePixels(source);
  if (!data) return null;
  const sourceImage = { width: source.width, height: source.height, data };
  const facts = sceneModel?.getFrameFacts() ?? readLocalPhotoFrameFacts(sourceImage);
  if (!facts) return null;
  const result = executeLocalPhotoFrame(request, sourceImage, native, facts);
  if (!result) return null;
  const { frame, rgba, measured } = result;
  const pixels = encodeGeneralImagePixels(frame.transform.output.width, frame.transform.output.height, rgba);
  if (!pixels || sameFrameSize(pixels, source) && pixels.rgbaBase64 === source.rgbaBase64 && sameFrameSize(source, frame.requestedSize!)) return null;
  let opaquePixels = 0;
  for (let offset = 3; offset < rgba.length; offset += 4) if (rgba[offset] === 255) opaquePixels++;
  const draft = Object.freeze({ pixels: Object.freeze(pixels), frame, opaquePixels, measured });
  prepared.set(source, { goal, native: { width: native.width, height: native.height }, draft });
  return draft;
}

export interface LocalPhotoFrameFacts {
  readonly matte: Uint8Array;
  readonly working: RgbaImage;
  readonly workingAlpha?: Uint8Array | null;
  readonly sourceAlphaCutout: boolean;
  readonly refractiveTrimap: boolean;
}

export function readLocalPhotoFrameFacts(source: RgbaImage): LocalPhotoFrameFacts | null {
  const { evidence, working, workingAlpha } = deriveClassicalSubject({ width: source.width, height: source.height, rgba: source.data });
  // This frame can land on any background, so plates given back on their shape alone do not make an outline here.
  const matte = evidence.platesGivenBack ? null : evidence.alpha;
  const refractiveTrimap = evidence.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const sourceAlphaCutout = evidence.route === 'source-alpha';
  if (!matte || (evidence.route !== 'plain-background' && !sourceAlphaCutout && !refractiveTrimap)) return null;
  return { matte, working, workingAlpha, sourceAlphaCutout, refractiveTrimap };
}

export function localPhotoFrameFactsFromOutline(
  source: RgbaImage,
  outline: Uint8Array,
  sourceAlphaCutout = false,
): LocalPhotoFrameFacts {
  return {
    matte: outline,
    working: source,
    workingAlpha: outline,
    sourceAlphaCutout,
    refractiveTrimap: false,
  };
}

function measureLocalFrameSubject(facts: LocalPhotoFrameFacts, sourceSize: Size) {
  const { matte: originalMatte, working, workingAlpha, refractiveTrimap, sourceAlphaCutout } = facts;
  const border = !sourceAlphaCutout ? cutoutBorderStatistics(working) : null;
  const sweep = !sourceAlphaCutout && !refractiveTrimap ? estimateStudioSweepField(working) : null;
  const backdrop = sweep?.borderRgb ?? (border ? [border.mean[0]!, border.mean[1]!, border.mean[2]!] as const : null);
  const primary = workingAlpha && framingProductMatte(workingAlpha, working, !sourceAlphaCutout && !refractiveTrimap);
  const separated = primary && !sourceAlphaCutout && !refractiveTrimap
    ? separateFramingCastShadow(working, primary, sweep, backdrop) : null;
  const toSource = (alpha: Uint8Array) => sameFrameSize(working, sourceSize) ? alpha
    : upsampleAlpha8Bilinear(alpha, working.width, working.height, sourceSize.width, sourceSize.height);
  const matte = separated ? toSource(separated.alpha) : primary && primary !== workingAlpha ? toSource(primary) : originalMatte;
  // A detached mark does not define the frame. Keep it in the composite
  // whenever it is inside the chosen frame and removal was not requested.
  const renderedMatte = separated && primary && primary !== workingAlpha
    ? Uint8Array.from(toSource(primary), (value, i) => value ? matte[i]! : originalMatte[i]!)
    : separated ? matte : originalMatte;
  return { matte, renderedMatte, separated, primary, border, sweep, backdrop };
}

export function localFrameProductMatte(facts: LocalPhotoFrameFacts, sourceSize: Size): Uint8Array {
  return measureLocalFrameSubject(facts, sourceSize).matte;
}

const MAX_LOCAL_FRAME_ENLARGEMENT = 4;

/** Why `executeLocalPhotoFrame` returned null: one plain sentence per refusal return, in check order. */
export const LOCAL_FRAME_REFUSALS = Object.freeze({
  'output-size': 'the requested output size is outside the supported canvas limits.',
  'empty-matte': 'the subject matte is empty (no pixel reaches the 12% coverage needed to count as subject).',
  'margin-too-large': 'the requested margin leaves no room for the subject (half the frame or more).',
  'no-placement': 'the subject cannot be placed in the requested frame at the requested margin.',
  'transform-out-of-range': 'the frame placement falls outside the photo or the allowed scale range.',
  'no-padding-colour': 'there is no backdrop color to pad the reframed photo with.',
  'margins-unmeasured': 'the placed subject\'s margins could not be measured in the output.',
  'placement-off-target': 'the placed subject misses the requested position or fill by more than 3 pixels.',
} as const);
export type LocalFrameRefusalCode = keyof typeof LOCAL_FRAME_REFUSALS;
export type LocalFrameRefusalListener = (code: LocalFrameRefusalCode, detail: string) => void;

/** Given the photo and the main product's full-size matte: the most alpha each pixel may keep, or null to keep the matte. */
export type LocalFrameBackdropRelease = (width: number, height: number, rgba: Uint8Array, matte: Uint8Array) => Uint8Array | null;

export function executeLocalPhotoFrame(request: LocalFrameRequest, sourceImage: RgbaImage, native: Size, facts: LocalPhotoFrameFacts,
  options?: Readonly<{ sourceGrid?: boolean; exactOutput?: boolean; literalPixelMargins?: boolean; onRefusal?: LocalFrameRefusalListener;
    releaseBackdrop?: LocalFrameBackdropRelease; subjectOutline?: Uint8Array }>) {
  const refuse = (code: LocalFrameRefusalCode, detail = '') => { options?.onRefusal?.(code, detail); return null; };
  const { working, refractiveTrimap, sourceAlphaCutout } = facts;
  const sourceSize = { width: sourceImage.width, height: sourceImage.height };
  const aspect = request.ratio ?? (request.square ? { width: 1, height: 1 } : null);
  const units = aspect ? Math.floor(Math.min(native.width / aspect.width, native.height / aspect.height)) : 0;
  const requestedSize = request.size ?? (!aspect ? { width: native.width, height: native.height }
    : { width: units * aspect.width, height: units * aspect.height });
  const output = options?.sourceGrid ? sourceSize : options?.exactOutput ? requestedSize : generalImageFramePreviewSize(requestedSize);
  if (!output) return refuse('output-size', `width ${requestedSize.width}, height ${requestedSize.height}`);
  const hasExternalOutline = Boolean(options?.subjectOutline && options.subjectOutline.length === sourceSize.width * sourceSize.height);
  const measuredSubject = hasExternalOutline ? null : measureLocalFrameSubject(facts, sourceSize);
  const separated = measuredSubject?.separated ?? null;
  const primary = measuredSubject?.primary ?? null;
  const border = measuredSubject ? measuredSubject.border : (!sourceAlphaCutout ? cutoutBorderStatistics(working) : null);
  const sweep = measuredSubject ? measuredSubject.sweep : (!sourceAlphaCutout && !refractiveTrimap ? estimateStudioSweepField(working) : null);
  const backdrop = measuredSubject?.backdrop ?? sweep?.borderRgb ?? (border ? [border.mean[0]!, border.mean[1]!, border.mean[2]!] as const : null);
  let matte = hasExternalOutline ? options!.subjectOutline! : measuredSubject!.matte;
  let renderedMatte = hasExternalOutline ? options!.subjectOutline! : measuredSubject!.renderedMatte;
  // Only a person's new cut-out passes a release; stored frames, Looks and recipes keep their pixels.
  const most = options?.releaseBackdrop && !sourceAlphaCutout && !refractiveTrimap
    ? options.releaseBackdrop(sourceImage.width, sourceImage.height, sourceImage.data, matte) : null;
  if (most && most.length === matte.length) {
    // The release was read off the main product alone, so it says nothing about a detached part: those pixels stay.
    const main = matte;
    const lower = (alpha: Uint8Array) => Uint8Array.from(alpha, (value, i) => main[i] ? Math.min(value, most[i]!) : value);
    matte = lower(main);
    renderedMatte = renderedMatte === main ? matte : lower(renderedMatte);
  }
  const box = wholeProductBounds(matte, sourceSize);
  if (!box) return refuse('empty-matte', `width ${sourceSize.width}, height ${sourceSize.height}`);
  const limitingEdge = output.width / box.width <= output.height / box.height ? requestedSize.width : requestedSize.height;
  const pixelMargin = explicitGeneralImageFramePixelMargin(request);
  let margin = request.margin ?? (pixelMargin === null ? 0.075 : pixelMargin / limitingEdge);
  if (options?.literalPixelMargins && pixelMargin !== null) {
    const innerScale = Math.min(
      output.width * (1 - 2 * pixelMargin / requestedSize.width) / box.width,
      output.height * (1 - 2 * pixelMargin / requestedSize.height) / box.height,
    );
    const fullScale = Math.min(output.width / box.width, output.height / box.height);
    margin = (1 - innerScale / fullScale) / 2;
  }
  if (margin >= 0.5) return refuse('margin-too-large', `margin ${margin.toFixed(3)}`);
  const placement = request.frame ? planLocalMethodLayout(box, sourceSize, output, margin) : null;
  if (request.frame && !placement) return refuse('no-placement', `margin ${margin.toFixed(3)}`);
  const idealScale = placement?.scale ?? Math.min(output.width / sourceSize.width, output.height / sourceSize.height);
  const centerX = placement ? (output.width / 2 - placement.translateX) / idealScale : sourceSize.width / 2;
  const centerY = placement ? (output.height / 2 - placement.translateY) / idealScale : sourceSize.height / 2;
  const extent = separated && primary && request.background?.kind !== 'transparent' ? wholeProductBounds(primary, working) : null;
  const nativeScale = Math.min(native.width / sourceSize.width * output.width / requestedSize.width,
    native.height / sourceSize.height * output.height / requestedSize.height);
  // Honour explicit margin/padding targets up to 4x native scale so smaller product photos fill the
  // requested frame; requests without an explicit margin stay at 1:1 native scale.
  const explicitMargin = request.margin !== null || request.marginPixels !== null;
  const maxScale = explicitMargin ? nativeScale * MAX_LOCAL_FRAME_ENLARGEMENT : nativeScale;
  // Leave room for the asymmetric shadow around the product's centre.
  const shadowScale = placement && extent ? Math.min(
    output.width / (2 * Math.max(centerX - extent.x * sourceSize.width / working.width, (extent.x + extent.width) * sourceSize.width / working.width - centerX)),
    output.height / (2 * Math.max(centerY - extent.y * sourceSize.height / working.height, (extent.y + extent.height) * sourceSize.height / working.height - centerY))) : Infinity;
  const scale = Math.min(idealScale, maxScale, shadowScale);
  // At unit render scale, snap translation to integer pixels so resampleFramingRgba copies pixels byte-exact
  // instead of half-pixel softening fine metal grain and small lettering.
  let snappedCenterX = centerX;
  let snappedCenterY = centerY;
  if (Math.abs(scale / nativeScale - 1) < 1e-6) {
    if (Math.abs(scale - 1) < 1e-6) {
      snappedCenterX = Math.max(0, Math.min(sourceSize.width, output.width / 2 - Math.round(output.width / 2 - centerX)));
      snappedCenterY = Math.max(0, Math.min(sourceSize.height, output.height / 2 - Math.round(output.height / 2 - centerY)));
    } else {
      const ratioX = native.width / sourceSize.width;
      const ratioY = native.height / sourceSize.height;
      snappedCenterX = Math.max(0, Math.min(sourceSize.width, (requestedSize.width / 2 - Math.round(requestedSize.width / 2 - centerX * ratioX)) / ratioX));
      snappedCenterY = Math.max(0, Math.min(sourceSize.height, (requestedSize.height / 2 - Math.round(requestedSize.height / 2 - centerY * ratioY)) / ratioY));
    }
  }
  const transform = parseGeneralImageFrameTransform({ source: sourceSize, output, centerX: snappedCenterX, centerY: snappedCenterY, scale, rotation: 0 }, options?.sourceGrid);
  if (!transform) return refuse('transform-out-of-range', `scale ${scale}`);
  const padding = !request.background && border ? [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)] as const
    : !request.background && !sourceAlphaCutout ? (sweep ?? estimateStudioSweepField(working))?.borderRgb ?? null : null;
  if (!request.background && !sourceAlphaCutout && !padding) return refuse('no-padding-colour');
  const frame: GeneralImageRetainedFrame = Object.freeze({ transform, requestedSize: Object.freeze(requestedSize),
    // A typed background patch replays its Source on the native grid and needs no encoded frame mask.
    subjectMask: request.background && !options?.sourceGrid
      ? Object.freeze({ ...sourceSize, alpha8Base64: bytesToBase64(renderedMatte) }) : null,
    localRaster: Object.freeze({ background: request.background?.kind === 'transparent' ? 'transparent'
      : request.background ? Object.freeze([...request.background.rgb] as const) : null,
    padding: padding ? Object.freeze([...padding] as const) : null, sourceAlphaCutout, refractiveTrimap,
      ...(separated && backdrop && request.background?.kind === 'solid' ? { castShadow: Object.freeze({ width: working.width,
        height: working.height, alpha8Base64: bytesToBase64(separated.castShadow), backdrop: Object.freeze([...backdrop] as const) }) } : {}),
    }),
  });
  if (request.frame) {
    const margins = measureGeneralImageFramingMargins(matte, transform);
    const { leftMargin, topMargin, rightMargin, bottomMargin } = margins;
    if (leftMargin === undefined || topMargin === undefined || rightMargin === undefined || bottomMargin === undefined) return refuse('margins-unmeasured');
    const effectiveMargin = (1 - (1 - 2 * margin) * scale / idealScale) / 2;
    const verified = measureLocalMethodPlacement({ x: leftMargin, y: topMargin, width: output.width - leftMargin - rightMargin, height: output.height - topMargin - bottomMargin }, output, effectiveMargin);
    const tolerance = 3 / Math.min(output.width, output.height);
    if (verified.positionError > tolerance || verified.fillError > tolerance) {
      return refuse('placement-off-target', `position ${verified.positionError.toFixed(4)} fill ${verified.fillError.toFixed(4)} tolerance ${tolerance.toFixed(4)}`);
    }
  }
  const rgba = renderLocalPhotoFrame(sourceImage, output, frame, options?.sourceGrid ? renderedMatte : undefined);
  const measured = ['output-size'];
  if (request.frame) {
    measured.push('subject-position');
    if (Math.abs(scale - idealScale) < 1e-6) measured.push('subject-fill');
  }
  return { frame, rgba, productMatte: matte, measured: Object.freeze(measured) };
}

/**
 * Executes local framing or background replacement directly from a named `SceneModel` part
 * instead of re-deriving a classical subject matte from raw source pixels.
 */
export function executeLocalPhotoFrameForPart(
  request: LocalFrameRequest,
  sceneModel: SceneModel,
  partName: ScenePartName = 'product',
) {
  const existingFacts = partName === 'product' ? sceneModel.getFrameFacts() : null;
  if (existingFacts) {
    return executeLocalPhotoFrame(request, sceneModel.source, sceneModel.geometry.native, existingFacts);
  }
  const matte = sceneModel.resolvePartMask(partName, sceneModel.geometry.working);
  if (!matte) return null;
  const working = localMethodWorkingSource({
    width: sceneModel.source.width,
    height: sceneModel.source.height,
    rgba: sceneModel.source.data,
  });
  const sourceAlphaCutout = sceneModel.geometry.backdrop === 'transparent';
  return executeLocalPhotoFrame(request, sceneModel.source, sceneModel.geometry.native, {
    matte,
    working,
    workingAlpha: sameFrameSize(working, sceneModel.geometry.working) ? matte : null,
    sourceAlphaCutout,
    refractiveTrimap: false,
  });
}

/**
 * Executes local framing or background replacement directly from a resolved `MatteExpr` subject matte
 * so `ReframeSpec` can honor an arbitrary grounded subject matte.
 */
export function executeLocalPhotoFrameForMatte(
  request: LocalFrameRequest,
  sourceImage: RgbaImage,
  native: Size,
  subjectMatte: ResolvedMatte,
  options: { readonly sourceAlphaCutout?: boolean; readonly refractiveTrimap?: boolean } = {},
) {
  const fullLen = sourceImage.width * sourceImage.height;
  let matte: Uint8Array;
  if (subjectMatte.alpha.length === fullLen) {
    matte = subjectMatte.alpha;
  } else {
    matte = new Uint8Array(fullLen);
    const { roi, alpha } = subjectMatte;
    for (let y = 0; y < roi.height; y++) {
      const sy = roi.y + y;
      if (sy < 0 || sy >= sourceImage.height) continue;
      const dstRow = sy * sourceImage.width;
      const srcRow = y * roi.width;
      for (let x = 0; x < roi.width; x++) {
        const sx = roi.x + x;
        if (sx < 0 || sx >= sourceImage.width) continue;
        matte[dstRow + sx] = alpha[srcRow + x]!;
      }
    }
  }
  const working = localMethodWorkingSource({
    width: sourceImage.width,
    height: sourceImage.height,
    rgba: sourceImage.data,
  });
  const sourceAlphaCutout = options.sourceAlphaCutout
    ?? sourceImage.data.some((value, index) => index % 4 === 3 && value < 255);
  return executeLocalPhotoFrame(request, sourceImage, native, {
    matte,
    working,
    workingAlpha: sameFrameSize(working, sourceImage) ? matte : null,
    sourceAlphaCutout,
    refractiveTrimap: options.refractiveTrimap ?? false,
  });
}
