import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { readGeneralImageRetainedNativeFootprint, type GeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { generalImageWorkingPixelDigest, type GeneralImageWorkingContext } from './generalImageWorkingScope';

/** The extra retained mask consumes the same combined input capacity as every other pixel asset. */
export function fitsGeneralImageRepairInput(context: GeneralImageWorkingContext, output: GeneralImageWorkingOutputProof): boolean {
  const copies = 2 + (context.mask ? 1 : 0) + (output.effectiveMaskSha256 === output.protectionMaskSha256 ? 0 : 1);
  return context.source.width * context.source.height * copies <= GENERAL_IMAGE_LIMITS.maxTotalPixels;
}
function footprintWithinPermission(footprint: GeneralImageAsset | null, permission: GeneralImageAsset | null, pixels: GeneralImagePixels): boolean {
  if (footprint && (footprint.width !== pixels.width || footprint.height !== pixels.height)) return false;
  if (permission && (permission.width !== pixels.width || permission.height !== pixels.height)) return false;
  const edit = footprint ? decodeGeneralImagePixels(footprint) : null;
  const allowed = permission ? decodeGeneralImagePixels(permission) : null;
  try {
    if (footprint && !edit || permission && !allowed) return false;
    if (!allowed) return true;
    for (let index = 3; index < allowed.length; index += 4) if ((edit?.[index] ?? 255) > allowed[index]!) return false;
    return true;
  } finally { edit?.fill(0); allowed?.fill(0); }
}
export async function readGeneralImageRepairFootprint(input: Readonly<{
  context: GeneralImageWorkingContext; output: GeneralImageWorkingOutputProof; held: GeneralImageRetainedNativeFootprint; isCurrent: () => boolean;
}>): Promise<GeneralImageAsset | null | undefined> {
  if (!input.isCurrent() || !fitsGeneralImageRepairInput(input.context, input.output)) return undefined;
  const footprint = readGeneralImageRetainedNativeFootprint(input.held, input.context.mask);
  if (footprint === undefined || !footprintWithinPermission(footprint, input.context.mask, input.context.source)) return undefined;
  const digest = footprint ? await generalImageWorkingPixelDigest(footprint) : null;
  if (!input.isCurrent() || !input.held.isCurrent() || digest !== input.output.effectiveMaskSha256) return undefined;
  return footprint;
}
