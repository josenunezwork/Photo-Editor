import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { AreaEditRect } from './areaEdit';
import { sameFrameSize } from './framing';
import { GENERAL_IMAGE_REMOVAL_GRID, generalImageRemovalContains, type GeneralImageRemovalLocation, type GeneralImageRemovalPatch } from './operationRemoval';
import type { GeneralImageLocalSkillOperation } from './operationRegistry';

export const GENERAL_IMAGE_LOCAL_SKILL_HEADER = 'X-General-Image-Local-Skills';
export const GENERAL_IMAGE_LOCAL_SKILL_VERSION = 'general-image-local-skills-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_EVALUATION = 'general-image-local-skills-evaluation-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID = '# gimpshop:local-skill-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_MAX_CROP_PIXELS = 1_048_576;

export type WorkerLocalSkillOperation = Extract<GeneralImageLocalSkillOperation, { kind: 'recolor-surface' | 'ground-composite' }>;
export type GeneralImageNativeSkillPatch = Omit<GeneralImageRemovalPatch, 'receipt'>;

export function generalImageSkillBox(location: GeneralImageRemovalLocation, size: Size): AreaEditRect {
  const x = Math.floor(location.left * size.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y = Math.floor(location.top * size.height / GENERAL_IMAGE_REMOVAL_GRID);
  return { x, y, width: Math.ceil(location.right * size.width / GENERAL_IMAGE_REMOVAL_GRID) - x,
    height: Math.ceil(location.bottom * size.height / GENERAL_IMAGE_REMOVAL_GRID) - y };
}

export function generalImageSkillLocations(operation: GeneralImageLocalSkillOperation): readonly GeneralImageRemovalLocation[] {
  if (operation.kind !== 'ground-composite') return [operation.parameters];
  return [operation.parameters, { left: operation.parameters.floorLeft, top: operation.parameters.floorTop,
    right: operation.parameters.floorRight, bottom: operation.parameters.floorBottom }];
}

export function generalImageSkillCrop(operation: WorkerLocalSkillOperation, size: Size): AreaEditRect | null {
  const boxes = generalImageSkillLocations(operation).map(box => generalImageSkillBox(box, size));
  if (boxes.some(box => box.width < 3 || box.height < 3)) return null;
  const padding = 24;
  const x = Math.max(0, Math.min(...boxes.map(box => box.x)) - padding);
  const y = Math.max(0, Math.min(...boxes.map(box => box.y)) - padding);
  const right = Math.min(size.width, Math.max(...boxes.map(box => box.x + box.width)) + padding);
  const bottom = Math.min(size.height, Math.max(...boxes.map(box => box.y + box.height)) + padding);
  const crop = { x, y, width: right - x, height: bottom - y };
  return crop.width * crop.height <= GENERAL_IMAGE_LOCAL_SKILL_MAX_CROP_PIXELS ? crop : null;
}

/** Transfer source-bound segmentation into the native crop without expanding the admitted edit box. */
export function projectGeneralImageSkillMask(mask: Uint8Array, working: Size, native: Size, crop: AreaEditRect,
  location: GeneralImageRemovalLocation): Uint8Array | null {
  if (mask.length !== working.width * working.height) return null;
  const scope = generalImageSkillBox(location, native);
  const alpha = new Uint8Array(crop.width * crop.height);
  let count = 0;
  for (let y = 0; y < crop.height; y++) {
    const ny = y + crop.y;
    const sy = Math.min(working.height - 1, Math.floor((ny + 0.5) * working.height / native.height));
    for (let x = 0; x < crop.width; x++) {
      const nx = x + crop.x;
      if (!generalImageRemovalContains(scope, nx, ny)) continue;
      const sx = Math.min(working.width - 1, Math.floor((nx + 0.5) * working.width / native.width));
      const value = mask[sy * working.width + sx]!;
      alpha[y * crop.width + x] = value;
      count += Number(value >= 128);
    }
  }
  return count >= 9 ? alpha : null;
}

export function checkedGeneralImageSkillPatch(source: RgbaImage, output: RgbaImage, native: Size,
  box: AreaEditRect, masks: readonly Uint8Array[]): GeneralImageNativeSkillPatch | null {
  const pixels = box.width * box.height;
  if (!sameFrameSize(source, box) || !sameFrameSize(output, box) || source.data.length !== pixels * 4
    || output.data.length !== source.data.length || masks.length < 1 || masks.length > 2
    || masks.some(mask => mask.length !== pixels)) return null;
  const subject = masks[0]!, floor = masks[1];
  let changed = false;
  for (let index = 0; index < pixels; index++) {
    const p = index * 4;
    if (source.data[p + 3] !== output.data[p + 3]) return null;
    for (let channel = 0; channel < 3; channel++) {
      const delta = output.data[p + channel]! - source.data[p + channel]!;
      if (delta === 0) continue;
      if (subject[index] === 0 && (!floor?.[index] || delta > 0)) return null;
      changed = true;
    }
  }
  return changed ? { native, box, before: source.data, rgba: output.data } : null;
}
