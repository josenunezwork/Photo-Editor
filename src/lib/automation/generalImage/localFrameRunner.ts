import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { decontaminateSubjectForeground, frameSubjectOnBackground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { generalImageFramePreviewSize, parseGeneralImageFrameTransform, sameFrameSize, type GeneralImageRetainedFrame } from './framing';
import { generalImageRetainedFrameMatte, measureGeneralImageFramingMargins, renderGeneralImageFrame } from './framingRaster';
import { measureLocalMethodPlacement, planLocalMethodLayout } from './methodLocalFraming';
import { deriveClassicalSubject, estimateStudioSweepField, localMethodWorkingSource, STUDIO_GLASS_SUBJECT_ROUTE } from './methodLocalSubject';
import { bytesToBase64, decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { readLocalFrameRequest, type LocalFrameRequest } from './localFrameRequest';
import { separateFramingCastShadow } from './localFrameSubject';
import type { GeneralImagePixels } from './types';

export interface LocalPhotoFrameDraft {
  readonly pixels: GeneralImagePixels;
  readonly frame: GeneralImageRetainedFrame;
  readonly measured: readonly string[];
  readonly opaquePixels: number;
  readonly removal?: import('./operationRemoval').GeneralImageRemovalReceipt;
}

function renderLocalPhotoFrame(source: RgbaImage, output: Size, frame: GeneralImageRetainedFrame) {
  const local = frame.localRaster!;
  if (local.background === null) {
    return { rgba: renderGeneralImageFrame(source, output, frame.transform, null, undefined, local.padding ?? undefined), alpha: null };
  }
  const matte = generalImageRetainedFrameMatte(frame);
  if (!matte) throw new Error('A local background replacement needs its admitted subject matte.');
  const { width, height, data: rgba } = source;
  const subjectAlpha = sameFrameSize(source, matte.size) ? matte.alpha
    : upsampleAlpha8Bilinear(matte.alpha, matte.size.width, matte.size.height, width, height);
  const sweep = local.sourceAlphaCutout ? null : estimateStudioSweepField(localMethodWorkingSource({ width, height, rgba }));
  const input = { width, height, rgba, subjectAlpha, sweep, sourceAlphaCutout: local.sourceAlphaCutout, refractiveTrimap: local.refractiveTrimap };
  if (local.background === 'transparent') {
    const { foreground, alpha } = decontaminateSubjectForeground(input);
    for (let i = 0; i < alpha.length; i++) foreground[i * 4 + 3] = Math.round(alpha[i]! * 255);
    return { rgba: renderGeneralImageFrame({ width, height, data: foreground }, output, frame.transform, null), alpha: null };
  }
  const { transform } = frame;
  const scale = transform.scale * transform.source.width / width * output.width / transform.output.width;
  const translateX = output.width / 2 - transform.centerX * width / transform.source.width * scale;
  const translateY = output.height / 2 - transform.centerY * height / transform.source.height * scale;
  const box = wholeProductBounds(subjectAlpha, source);
  if (!box) throw new Error('The subject matte has no foreground.');
  const layout: LayoutTransform = { scale, translateX, translateY, canvas: output, mode: 'centre', placedBox: {
    left: box.x * scale + translateX, top: box.y * scale + translateY,
    right: (box.x + box.width) * scale + translateX, bottom: (box.y + box.height) * scale + translateY,
  } };
  const castShadow = local.castShadow;
  const castAlpha = castShadow && decodeGeneralImageBytes(castShadow.alpha8Base64, castShadow.width * castShadow.height);
  return frameSubjectOnBackground({ ...input, background: local.background, targetSize: output, transform: layout, shadow: 'keep',
    filterStudioShadowStrokes: true, castShadow: castShadow && castAlpha ? { ...castShadow, alpha: castAlpha } : undefined }, false);
}

/** Keep and the evaluator replay the admitted placement on native pixels. */
export function renderRetainedLocalPhotoFrame(source: RgbaImage, output: Size, frame: GeneralImageRetainedFrame): Uint8Array {
  return renderLocalPhotoFrame(source, output, frame).rgba;
}

const prepared = new WeakMap<GeneralImagePixels, { goal: string; native: Size; draft: LocalPhotoFrameDraft }>();

export function prepareLocalPhotoFrame(goal: string, source: GeneralImagePixels, native: Size = source): LocalPhotoFrameDraft | null {
  const existing = prepared.get(source);
  if (existing?.goal === goal && sameFrameSize(existing.native, native)) return existing.draft;
  const request = readLocalFrameRequest(goal);
  if (!request) return null;
  const data = decodeGeneralImagePixels(source);
  if (!data) return null;
  const sourceImage = { width: source.width, height: source.height, data };
  const { evidence, working, workingAlpha } = deriveClassicalSubject({ width: source.width, height: source.height, rgba: data });
  const matte = evidence.alpha;
  const refractiveTrimap = evidence.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const sourceAlphaCutout = evidence.route === 'source-alpha';
  if (!matte || (evidence.route !== 'plain-background' && !sourceAlphaCutout && !refractiveTrimap)) return null;
  const result = executeLocalPhotoFrame(request, sourceImage, native, { matte, refractiveTrimap, sourceAlphaCutout, working, workingAlpha });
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

export function executeLocalPhotoFrame(request: LocalFrameRequest, sourceImage: RgbaImage, native: Size, facts: LocalPhotoFrameFacts) {
  const { matte: originalMatte, working, workingAlpha, refractiveTrimap, sourceAlphaCutout } = facts;
  const sourceSize = { width: sourceImage.width, height: sourceImage.height };
  const aspect = request.ratio ?? (request.square ? { width: 1, height: 1 } : null);
  const units = aspect ? Math.floor(Math.min(native.width / aspect.width, native.height / aspect.height)) : 0;
  const requestedSize = request.size ?? (!aspect ? { width: native.width, height: native.height }
    : { width: units * aspect.width, height: units * aspect.height });
  const output = generalImageFramePreviewSize(requestedSize);
  const output = generalImageFramePreviewSize(requestedSize);
  if (!output) return null;
  const border = !sourceAlphaCutout ? cutoutBorderStatistics(working) : null;
  const sweep = !sourceAlphaCutout && !refractiveTrimap ? estimateStudioSweepField(working) : null;
  const backdrop = sweep?.borderRgb ?? (border ? [border.mean[0]!, border.mean[1]!, border.mean[2]!] as const : null);
  const separated = workingAlpha && !sourceAlphaCutout && !refractiveTrimap
    ? separateFramingCastShadow(working, workingAlpha, sweep, backdrop) : null;
  const matte = separated ? upsampleAlpha8Bilinear(separated.alpha, working.width, working.height, sourceSize.width, sourceSize.height) : originalMatte;
  const box = wholeProductBounds(matte, sourceSize);
  if (!box) return null;
  const limitingEdge = output.width / box.width <= output.height / box.height ? requestedSize.width : requestedSize.height;
  const margin = request.margin ?? (request.marginPixels === null ? 0.075 : request.marginPixels / limitingEdge);
  if (margin >= 0.5) return null;
  const placement = request.frame ? planLocalMethodLayout(box, sourceSize, output, margin) : null;
  if (request.frame && !placement) return null;
  const idealScale = placement?.scale ?? Math.min(output.width / sourceSize.width, output.height / sourceSize.height);
  const centerX = placement ? (output.width / 2 - placement.translateX) / idealScale : sourceSize.width / 2;
  const centerY = placement ? (output.height / 2 - placement.translateY) / idealScale : sourceSize.height / 2;
  const extent = separated && request.background?.kind !== 'transparent' ? wholeProductBounds(originalMatte, sourceSize) : null;
  // Leave room for the asymmetric shadow around the product's centre.
  const scale = placement && extent ? Math.min(idealScale,
    output.width / (2 * Math.max(centerX - extent.x, extent.x + extent.width - centerX)),
    output.height / (2 * Math.max(centerY - extent.y, extent.y + extent.height - centerY))) : idealScale;
  const transform = parseGeneralImageFrameTransform({ source: sourceSize, output, centerX, centerY, scale, rotation: 0 });
  if (!transform) return null;
  const padding = !request.background && border ? [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)] as const
    : !request.background && !sourceAlphaCutout ? (sweep ?? estimateStudioSweepField(working))?.borderRgb ?? null : null;
  if (!request.background && !sourceAlphaCutout && !padding) return null;
  const frame: GeneralImageRetainedFrame = Object.freeze({ transform, requestedSize: Object.freeze(requestedSize),
    subjectMask: request.background ? Object.freeze({ ...sourceSize, alpha8Base64: bytesToBase64(matte) }) : null,
    localRaster: Object.freeze({ background: request.background?.kind === 'transparent' ? 'transparent'
      : request.background ? Object.freeze([...request.background.rgb] as const) : null,
    padding: padding ? Object.freeze([...padding] as const) : null, sourceAlphaCutout, refractiveTrimap,
      ...(separated && backdrop && request.background?.kind === 'solid' ? { castShadow: Object.freeze({ width: working.width,
        height: working.height, alpha8Base64: bytesToBase64(separated.castShadow), backdrop: Object.freeze([...backdrop] as const) }) } : {}),
    }),
  });
  const { rgba, alpha } = renderLocalPhotoFrame(sourceImage, output, frame);
  if (request.frame) {
    const rendered = alpha ? alphaBoundingBox(alpha, output) : null;
    const margins = rendered ? { leftMargin: rendered.x, topMargin: rendered.y, rightMargin: output.width - rendered.x - rendered.width, bottomMargin: output.height - rendered.y - rendered.height }
      : measureGeneralImageFramingMargins(matte, transform);
    const { leftMargin, topMargin, rightMargin, bottomMargin } = margins;
    if (leftMargin === undefined || topMargin === undefined || rightMargin === undefined || bottomMargin === undefined) return null;
    const effectiveMargin = (1 - (1 - 2 * margin) * scale / idealScale) / 2;
    const verified = measureLocalMethodPlacement({ x: leftMargin, y: topMargin, width: output.width - leftMargin - rightMargin, height: output.height - topMargin - bottomMargin }, output, effectiveMargin);
    const tolerance = 3 / Math.min(output.width, output.height);
    if (verified.positionError > tolerance || verified.fillError > tolerance) return null;
  }
  return { frame, rgba, measured: Object.freeze(request.frame ? ['output-size', 'subject-position', 'subject-fill'] : ['output-size']) };
}
