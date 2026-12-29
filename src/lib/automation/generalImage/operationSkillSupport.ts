import { type GeneralImageRemovalPatch } from './operationRemoval';

export const GENERAL_IMAGE_LOCAL_SKILL_HEADER = 'X-General-Image-Local-Skills';
export const GENERAL_IMAGE_LOCAL_SKILL_VERSION = 'general-image-local-skills-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_EVALUATION = 'general-image-local-skills-evaluation-v1';

export type GeneralImageNativeSkillPatch = Omit<GeneralImageRemovalPatch, 'receipt'>;
