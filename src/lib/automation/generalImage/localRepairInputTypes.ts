import type { GeneralImagePixels } from './types';
import type { GeneralImageRepairActivationRequest, GeneralImageRepairActivation, GeneralImageRepairServiceInput, GeneralImageRepairInputPlanningContext } from './repairInputTypes';

export const GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA = 'general-image-local-repair-input-v1' as const;
export const GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE = 'reviewed-local-integration' as const;
export const GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID = 'REPAIR_PARENT' as const;
export interface GeneralImageLocalRepairInputCapability { readonly version: typeof GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA; readonly ready: boolean }
export interface GeneralImageLocalRepairInputPlanningContext extends Omit<GeneralImageRepairInputPlanningContext, 'version'> {
  readonly version: typeof GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA;
  readonly parentAssetId: 'source' | typeof GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID;
}
export interface GeneralImageLocalRepairActivationRequest extends Omit<GeneralImageRepairActivationRequest, 'purpose'> {
  readonly purpose: typeof GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE;
}
export interface GeneralImageLocalRepairActivation extends Omit<GeneralImageRepairActivation, 'purpose'> {
  readonly purpose: typeof GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE;
}
/** Only private issued lineage associates this proposal with its actual starting image. */
export interface GeneralImageLocalRepairInput extends Omit<GeneralImageRepairServiceInput, 'purpose'> {
  readonly purpose: typeof GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE;
  readonly parent: Readonly<{ kind: 'original' }> | Readonly<{ kind: 'registered-parent'; outputId: string; pixels: GeneralImagePixels }>;
}
