import type { GeneralImageModelRequest, GeneralImageProposal } from './types';

export const GENERAL_IMAGE_CONTINUATION_BASES = ['ORIGINAL', 'previous-candidate', 'CURRENT', 'REPAIR'] as const;
export type GeneralImageContinuationBase = typeof GENERAL_IMAGE_CONTINUATION_BASES[number];

export const GENERAL_IMAGE_CONTINUATION_ACTIONS = [
  'experiment', 'image-edit', 'image-edit-variants', 'compose', 'native-adjustment-step',
  'multi-plan', 'chain', 'region', 'inspect', 'method-use', 'method-create', 'method-load',
  'diagnostic-raster', 'diagnostic-candidate',
] as const;
export type GeneralImageContinuationAction = typeof GENERAL_IMAGE_CONTINUATION_ACTIONS[number];

export interface GeneralImageContinuationAdmission {
  readonly bases: readonly GeneralImageContinuationBase[];
  readonly refusals: readonly Readonly<{ base: GeneralImageContinuationBase; action: GeneralImageContinuationAction; reason: string }>[];
}

const includes = <const T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && values.some(item => item === value);

export const isGeneralImageContinuationBase = (value: unknown): value is GeneralImageContinuationBase =>
  includes(GENERAL_IMAGE_CONTINUATION_BASES, value);
export const isGeneralImageContinuationAction = (value: unknown): value is GeneralImageContinuationAction =>
  includes(GENERAL_IMAGE_CONTINUATION_ACTIONS, value);

/** Resolve the actual proposal input, independently of the planner's stated base. */
export function generalImageContinuationBase(proposal: GeneralImageProposal): GeneralImageContinuationBase {
  if (proposal.kind === 'experiment') {
    if (proposal.input === 'repair-integration') return 'REPAIR';
    if (proposal.input === 'CURRENT') return 'CURRENT';
    if (/\bimages\s*\[\s*["']previous-candidate["']/.test(proposal.program)) return 'previous-candidate';
  }
  if (proposal.kind === 'multi-plan' && proposal.plans.some(({ action }) => action.program.includes('previous-candidate'))) return 'previous-candidate';
  if (proposal.kind === 'image-edit') {
    const asset = proposal.sourceAssetId;
    if (asset === 'CURRENT' || asset === 'REPAIR') return asset;
  }
  if (proposal.kind === 'native-adjustment-step' && proposal.base === 'CURRENT') return 'CURRENT';
  return 'ORIGINAL';
}

export function generalImageContinuationRefusal(
  admission: GeneralImageContinuationAdmission | undefined,
  base: GeneralImageContinuationBase,
  action: GeneralImageProposal['kind'],
): string | undefined {
  if (!admission || !isGeneralImageContinuationAction(action)) return undefined;
  if (!admission.bases.includes(base)) return 'That base is unavailable for this turn.';
  return admission.refusals.find(item => item.action === action && item.base === base)?.reason;
}

export function generalImageNamedContinuationError(
  request: Pick<GeneralImageModelRequest, 'roundForecast'>,
  proposal: Extract<GeneralImageProposal, { kind: 'round-forecast'; decision: 'continue' }>,
): string | undefined {
  const admission = request.roundForecast?.admission;
  if (!admission) return undefined;
  const base = generalImageContinuationBase(proposal.action);
  if (!isGeneralImageContinuationAction(proposal.action.kind)) return 'Name an available repair action.';
  if (proposal.base !== base) return `The named base must match the action's actual input (${base}).`;
  return generalImageContinuationRefusal(admission, base, proposal.action.kind);
}

export function generalImageActionAdmissionOf(request: Pick<GeneralImageModelRequest, 'actionAdmission' | 'roundForecast'>): GeneralImageContinuationAdmission | undefined {
  return request.roundForecast?.admission ?? request.actionAdmission;
}
