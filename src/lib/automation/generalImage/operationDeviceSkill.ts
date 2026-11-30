import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { executeLocalPhotoFrame } from './localFrameRunner';
import { localMethodWorkingSource } from './methodLocalSubject';
import { parseGeneralImageFrameTransform, type GeneralImageRetainedFrame } from './framing';
import type { GeneralImageLocalSkillOperation, GeneralImageLocalSkillVariant } from './operationRegistry';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';

export type ExposureSkill = Extract<GeneralImageLocalSkillOperation, { kind: 'masked-tone' }>;
export type CutoutSkill = Extract<GeneralImageLocalSkillOperation, { kind: 'cutout-background' }>;

export function measureLocalTone(source: RgbaImage, mask: Uint8Array): number | null {
  let luma = 0, count = 0;
  for (let i = 0; i < mask.length; i++) {
    const p = i * 4;
    if (mask[i]! < 224 || source.data[p + 3] === 0) continue;
    luma += 0.2126 * source.data[p]! + 0.7152 * source.data[p + 1]! + 0.0722 * source.data[p + 2]!;
    count++;
  }
  return count ? luma / count : null;
}

export function renderLocalMaskedTone(source: RgbaImage, mask: Uint8Array, maskSize: Size, exposureMilliEv: number): RgbaImage {
  const { width, height } = source;
  if (mask.length !== maskSize.width * maskSize.height) throw new TypeError('Invalid retained exposure mask.');
  const data = source.data.slice();
  const gain = 2 ** (exposureMilliEv / 1000);
  // The exposure shader retains HDR until after the compositor blends the native layer mask.
  const exposed = Float32Array.from(SRGB8_TO_LINEAR, value => value * gain);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(maskSize.height - 1, Math.floor((y + 0.5) * maskSize.height / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(maskSize.width - 1, Math.floor((x + 0.5) * maskSize.width / width));
      const amount = mask[sy * maskSize.width + sx]! / 255;
      const p = (y * width + x) * 4;
      if (amount === 0 || data[p + 3] === 0) continue;
      for (let channel = 0; channel < 3; channel++) {
        const code = source.data[p + channel]!;
        data[p + channel] = encodeLinear(SRGB8_TO_LINEAR[code]! * (1 - amount) + exposed[code]! * amount);
      }
    }
  }
  return { width, height, data };
}

export function renderLocalCutout(source: RgbaImage, alpha: Uint8Array, native: Size, operation: CutoutSkill,
  variant: GeneralImageLocalSkillVariant<'cutout-background'>,
  options?: Readonly<{ sourceGrid?: boolean; catalogueRevision?: typeof ROLE_PROGRAM_SCHEMA }>): { image: RgbaImage; frame: GeneralImageRetainedFrame; loss: number } | null {
  const { width, height } = source;
  const { mode, red, green, blue } = operation.parameters;
  const { edgeSoftness } = variant;
  const hardThreshold = options?.catalogueRevision === ROLE_PROGRAM_SCHEMA ? 129 : 128;
  const matte = edgeSoftness === 0
    ? Uint8Array.from(alpha, value => value >= hardThreshold ? 255 : 0)
    : Uint8Array.from(alpha, value => value === 0 || value === 255 ? value :
      Math.round(Math.min(255, Math.max(0, 128 + (value - 128) / edgeSoftness))));
  const sourceAlphaCutout = source.data.some((value, index) => index % 4 === 3 && value < 255);
  const result = executeLocalPhotoFrame({
    frame: false, square: false, ratio: null, size: null, margin: null, marginPixels: null,
    background: mode === 'transparent' ? resolveBackgroundColourName('transparent') : { kind: 'solid', rgb: [red, green, blue], label: '', isWhiteStudio: false },
  }, source, native, { matte, working: localMethodWorkingSource({ width, height, rgba: source.data }), sourceAlphaCutout, refractiveTrimap: false }, options);
  if (!result) return null;
  // Edge entropy describes the amount of mixed matte, not whether the boundary follows the subject.
  let fringe = 0, perimeter = 0;
  for (const value of matte) {
    if (value === 0 || value === 255) continue;
    fringe += Math.min(value, 255 - value) / 127;
    perimeter++;
  }
  return { image: { ...result.frame.transform.output, data: result.rgba }, frame: result.frame, loss: perimeter ? fringe / perimeter : 0 };
}

export function localSkillIdentityFrame(source: Size, native: Size): GeneralImageRetainedFrame | null {
  const size = { width: source.width, height: source.height };
  const transform = parseGeneralImageFrameTransform({ source: size, output: size, centerX: size.width / 2, centerY: size.height / 2, scale: 1, rotation: 0 });
  return transform ? { transform, requestedSize: native, subjectMask: null } : null;
}

export type GeneralImageDeviceSkillRender = Readonly<{ source: RgbaImage; mask: Uint8Array; native: Size }> & (
  | Readonly<{ kind: 'tone'; exposureMilliEv: number }>
  | Readonly<{ kind: 'cutout'; operation: CutoutSkill; variant: GeneralImageLocalSkillVariant<'cutout-background'> }>
);
export interface GeneralImageDeviceSkillResult {
  readonly image: RgbaImage;
  readonly measure: number | null;
  readonly frame?: GeneralImageRetainedFrame;
}

export function renderGeneralImageDeviceSkill(input: GeneralImageDeviceSkillRender): GeneralImageDeviceSkillResult | null {
  if (input.kind === 'tone') {
    const image = renderLocalMaskedTone(input.source, input.mask, input.source, input.exposureMilliEv);
    return { image, measure: measureLocalTone(image, input.mask) };
  }
  const cutout = renderLocalCutout(input.source, input.mask, input.native, input.operation, input.variant);
  return cutout ? { image: cutout.image, measure: cutout.loss, frame: cutout.frame } : null;
}

