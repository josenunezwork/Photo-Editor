import { dimensionText } from '@/lib/shell/copyFormat';
import type { LayerProgram } from './layerProgramTypes';
import type { GeneralImagePixels, GeneralImageSourceBinding } from './types';
import { UPSCALE_MAX_SOURCE_PIXELS, UPSCALE_MAX_OUTPUT_PIXELS, UPSCALE_MAX_EDGE, UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
export { UPSCALE_MAX_SOURCE_PIXELS, UPSCALE_MAX_OUTPUT_PIXELS, UPSCALE_MAX_EDGE, UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';

const SHARPNESS_UNVERIFIED = 'Sharpness still needs your review.';

export const GENERAL_IMAGE_UPSCALE_COPY = Object.freeze({
  start: 'Upscale on This Device',
  preparing: 'Upscaling on this device…',
  layer: 'Upscaled Photo',
  keepHistory: 'Keep upscaled photo',
  ready: (width: number, height: number, sharpnessRequested = false) => `Upscaled to ${dimensionText(width, height)} on this device. ${sharpnessRequested ? SHARPNESS_UNVERIFIED : 'Review the estimated detail before keeping.'}`,
  sharpnessUnverified: SHARPNESS_UNVERIFIED,
  scope: 'Upscaling changes the whole photo. Clear the marked area, remove reference photos and deselect project methods to try it.',
  ratio: 'Use dimensions that keep the photo’s proportions and enlarge both sides, or ask for a scale such as 2×.',
  size: 'On-device upscaling supports source photos up to 1 megapixel and results up to 4 megapixels, 4096 pixels per side, and 4× the original size.',
  unavailable: 'On-device upscaling could not run on this device.',
  fidelity: 'The enlargement did not pass the source fidelity check.',
  first: 'Ask for another size, or keep the enlargement before requesting another edit.',
  atLimit: 'This is the closest supported size. The current enlargement is still ready to keep.',
  wholePhotoOnly: 'Upscaling changes the whole photo. You can still keep this enlargement.',
  repeatOnOtherPhotos: 'Open another photo to ask for the same enlargement there. You can still keep this one.',
});

interface Dimensions { readonly width: number; readonly height: number }
export type GeneralImageUpscaleRequest = Dimensions | Readonly<{ scale: number }>;

const PAIR = String.raw`(\d{1,9})\s*[×x]\s*(\d{1,9})(?:\s*(?:px|pixels))?`;
const PHOTO = String.raw`(?:it|this(?: (?:image|photo|picture|product photo))?|the (?:image|photo|picture|product photo))`;
const ENLARGE = String.raw`(?:upscale|enlarge|super[- ]?resolve|resize)`;
const PRESERVE = /\s*(?:,?\s+(?:without changing (?:it|the (?:product|photo|image|subject)(?:’s proportions)?|anything else)|while preserving (?:the )?(?:proportions|product|subject|aspect ratio)|(?:and )?keep (?:the )?(?:same )?(?:proportions|aspect ratio|product unchanged)))?[.!]?$/iu;
const TO_SIZE = new RegExp(String.raw`^${ENLARGE}(?: ${PHOTO})? to ${PAIR}(?: and sharpen(?: it)?)?$`, 'iu');
const MAKE_SIZE = new RegExp(String.raw`^make ${PHOTO} (?:a )?(?:sharp )?${PAIR}(?: (?:sharp )?(?:product )?(?:image|photo|picture))?$`, 'iu');
const BY_SCALE = new RegExp(String.raw`^(?:upscale|enlarge|super[- ]?resolve)(?: ${PHOTO})?(?: (?:by|to))? (\d+(?:\.\d+)?)\s*[×x](?: and sharpen(?: it)?)?$`, 'iu');
const DEFAULT_SCALE = new RegExp(String.raw`^(?:upscale|enlarge|super[- ]?resolve)(?: ${PHOTO})?$`, 'iu');

/** Admit standalone enlargements only. A size embedded in an edit or its preservation instructions is not authorization. */
export function parseGeneralImageUpscaleRequest(text: string): GeneralImageUpscaleRequest | null {
  const goal = text.trim().replace(/\s+/gu, ' ').replace(/^please /iu, '').replace(PRESERVE, '').trim();
  const dimensions = TO_SIZE.exec(goal) ?? MAKE_SIZE.exec(goal);
  if (dimensions) return { width: Number(dimensions[1]), height: Number(dimensions[2]) };
  const scale = BY_SCALE.exec(goal);
  if (scale) return { scale: Number(scale[1]) };
  return DEFAULT_SCALE.test(goal) ? { scale: 2 } : null;
}

export function generalImageUpscaleRequestForSource(text: string, source: Dimensions): GeneralImageUpscaleRequest | null {
  const request = parseGeneralImageUpscaleRequest(text);
  if (!request || 'scale' in request || /^(?:please )?(?:upscale|enlarge|super[- ]?resolve)\b/iu.test(text.trim())) return request;
  return request.width > source.width || request.height > source.height ? request : null;
}

export function generalImageUpscaleRefusal(source: Dimensions, target: Dimensions): string | null {
  const { width, height } = target;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < source.width || height < source.height
    || width === source.width && height === source.height
    || Math.abs(width * source.height - height * source.width) > Math.max(source.width, source.height) / 2) {
    return GENERAL_IMAGE_UPSCALE_COPY.ratio;
  }
  if (source.width * source.height > UPSCALE_MAX_SOURCE_PIXELS
    || Math.max(width, height) > UPSCALE_MAX_EDGE || width * height > UPSCALE_MAX_OUTPUT_PIXELS
    || width > source.width * UPSCALE_MODEL_SCALE || height > source.height * UPSCALE_MODEL_SCALE) {
    return GENERAL_IMAGE_UPSCALE_COPY.size;
  }
  return null;
}

export function generalImageUpscaleDimensions(source: Dimensions, request: GeneralImageUpscaleRequest): Dimensions {
  return 'scale' in request
    ? { width: Math.round(source.width * request.scale), height: Math.round(source.height * request.scale) }
    : request;
}

export function generalImageUpscaleParameterRequest(params: unknown): GeneralImageUpscaleRequest | null {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
  const { width, height, scale } = params as Readonly<Record<string, unknown>>;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 1 || scale > UPSCALE_MODEL_SCALE) return null;
  if (width === 0 && height === 0 && scale > 1) return { scale };
  return scale === 1 && typeof width === 'number' && width > 0 && Number.isSafeInteger(width)
    && typeof height === 'number' && height > 0 && Number.isSafeInteger(height) ? { width, height } : null;
}

/** Older planners can spell a standalone enlargement as a whole-photo operation. */
export function normalizeLayerProgramUpscale(program: LayerProgram): LayerProgram {
  const layer = program.pre[0];
  if (program.reframe || program.pre.length !== 1 || program.post.length || layer?.kind !== 'patch'
    || layer.protect || layer.over || !('op' in layer.source) || layer.source.op !== 'upscale'
    || !('part' in layer.where) || !['whole-photo', 'full-frame'].includes(layer.where.part)) return program;
  const request = generalImageUpscaleParameterRequest(layer.source.params);
  if (!request) return program;
  const reframe = 'scale' in request ? { scale: request.scale, width: 0, height: 0 } : { ...request, scale: 1 };
  return Object.freeze({
    ...program,
    pre: Object.freeze([]),
    reframe: Object.freeze({ kind: 'upscale' as const, ...reframe }),
    intent: Object.freeze(program.intent.map(intent => intent.layerId === layer.id
      ? Object.freeze({ ...intent, layerId: 'reframe' }) : intent)),
  });
}

/** Relative strength changes the enlargement above the source size, preserving its aspect ratio. */
export function steerGeneralImageUpscale(
  source: Dimensions, current: Dimensions, reference: Dimensions, factor: number, absolute: boolean,
): Dimensions | null {
  const horizontal = source.width >= source.height;
  const length = (size: Dimensions) => horizontal ? size.width : size.height;
  const base = length(source);
  const other = horizontal ? source.height : source.width;
  const amount = length(reference) - base;
  const target = absolute ? base + factor * amount : length(current) + factor * amount;
  const limit = Math.floor(Math.min(base * UPSCALE_MODEL_SCALE, UPSCALE_MAX_EDGE, Math.sqrt(UPSCALE_MAX_OUTPUT_PIXELS * base / other)));
  const edge = Math.max(base + 1, Math.min(limit, Math.round(target)));
  const cross = Math.round(other * edge / base);
  const next = horizontal ? { width: edge, height: cross } : { width: cross, height: edge };
  return generalImageUpscaleRefusal(source, next) === null && edge !== length(current) ? next : null;
}

export interface GeneralImageUpscaleKeep {
  readonly binding: GeneralImageSourceBinding;
  readonly source: GeneralImagePixels;
  readonly pixels: GeneralImagePixels;
}

const issuedKeeps = new WeakSet<GeneralImageUpscaleKeep>();

/** The controller issues this only after delivery passes. Binding and frozen pixel identity survive into the canvas transaction. */
export function issueGeneralImageUpscaleKeep(binding: GeneralImageSourceBinding, source: GeneralImagePixels, pixels: GeneralImagePixels): GeneralImageUpscaleKeep {
  const keep = Object.freeze({ binding, source: Object.freeze({ width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }), pixels });
  issuedKeeps.add(keep);
  return keep;
}

export function verifyGeneralImageUpscaleKeep(keep: GeneralImageUpscaleKeep, binding: GeneralImageSourceBinding, source: GeneralImagePixels, pixels: GeneralImagePixels): boolean {
  return issuedKeeps.has(keep) && keep.binding === binding && keep.source.width === source.width
    && keep.source.height === source.height && keep.source.rgbaBase64 === source.rgbaBase64
    && keep.pixels === pixels && generalImageUpscaleRefusal(source, pixels) === null;
}
