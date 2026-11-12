/** Planner hints expose available bases and local slot costs; private base/footprint admission remains runtime-owned. */
import { isRecord } from '@/lib/guards';
import { parseGeneralImageNativeAdjustmentStepPlanningContext, parseGeneralImageNativeAdjustmentStepProposal } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_LIMIT, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

const ADJUSTMENTS = Object.freeze(['brightness-contrast', 'gaussian-blur', 'hue-saturation', 'color-balance']);
export interface NativeAdjustmentPlanning {
  readonly bases: readonly ('ORIGINAL' | 'CURRENT')[];
  readonly regionIds: readonly string[];
  readonly remainingOperations: number;
  readonly maxOperations: number;
}
export function nativeAdjustmentPlanning(request: GeneralImageModelRequest): NativeAdjustmentPlanning | null {
  if (request.role !== 'planner' || !request.shareEvidence || request.collectionBinding !== undefined) return null;
  const context = parseGeneralImageNativeAdjustmentStepPlanningContext(request.nativeAdjustmentStep);
  if (!context || !Number.isSafeInteger(request.remainingExperiments) || request.remainingExperiments < 1) return null;
  const remainingOperations = Math.min(context.remainingOperations, request.remainingExperiments);
  if (remainingOperations < 1) return null;
  const source = request.assets.find(asset => asset.role === 'source');
  const regionIds = source ? [...new Set((request.regions ?? []).filter(region => region.taskId === request.taskId && region.intentEpoch === request.intentEpoch
    && region.sourceAssetId === source.id && region.width === source.width && region.height === source.height && Number.isFinite(region.coverage) && region.coverage > 0
    && /^[A-Za-z0-9_-]{1,80}$/.test(region.id)).map(region => region.id))] : [];
  const bases = context.bases.filter(base => base === 'CURRENT' || regionIds.length > 0);
  return bases.length ? Object.freeze({ bases: Object.freeze(bases), regionIds: Object.freeze(regionIds), remainingOperations, maxOperations: Math.min(GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_LIMIT, remainingOperations) }) : null;
}
export function nativeAdjustmentProposalAllowed(request: GeneralImageModelRequest, value: unknown): boolean {
  const proposal = parseGeneralImageNativeAdjustmentStepProposal(value), planning = nativeAdjustmentPlanning(request);
  return !!proposal && !!planning && planning.bases.includes(proposal.base) && proposal.operations.length <= planning.maxOperations
    // The provider's strict schema format has no uniqueItems, so the host holds that rule.
    && new Set(proposal.requirementIds ?? []).size === (proposal.requirementIds ?? []).length
    && (proposal.requirementIds ?? []).every(id => request.requirements.some(requirement => requirement.id === id && (!requirement.proof || requirement.proof.kind === 'visual')))
    && (proposal.base !== 'ORIGINAL' || proposal.operations.every(operation => planning.regionIds.includes(operation.regionId)));
}
export function nativeAdjustmentSchemas(composition: Record<string, unknown>, planning: NativeAdjustmentPlanning | null, requirementIds: readonly string[]): readonly Record<string, unknown>[] {
  if (!planning) return [];
  const variants = composition.anyOf;
  if (!Array.isArray(variants)) throw new Error('Native adjustment schema requires existing composition variants.');
  const masked = variants.filter((variant: unknown) => {
    if (!isRecord(variant) || !isRecord(variant.properties) || !isRecord(variant.properties.kind)) return false;
    const kinds = variant.properties.kind.enum;
    const adjustment = variant.properties.adjustment;
    return Array.isArray(kinds) && kinds.length === 1 && kinds[0] === 'masked-adjustment' && isRecord(adjustment) && Array.isArray(adjustment.enum) && adjustment.enum.length === 1 && ADJUSTMENTS.includes(adjustment.enum[0]);
  });
  return planning.bases.map(base => {
    const operations = masked.map((variant: unknown) => {
      if (!isRecord(variant) || !isRecord(variant.properties)) throw new Error('Invalid native adjustment variant.');
      const properties = base === 'ORIGINAL' ? { ...variant.properties, regionId: { type: 'string', enum: planning.regionIds } }
        : Object.fromEntries(Object.entries(variant.properties).filter(([key]) => key !== 'kind' && key !== 'regionId'));
      return { ...variant, additionalProperties: false, properties, required: Object.keys(properties) };
    });
    const properties = { kind: { type: 'string', enum: ['native-adjustment-step'] }, base: { type: 'string', enum: [base] },
      operations: { type: 'array', minItems: 1, maxItems: planning.maxOperations, items: { anyOf: operations } },
      explanation: { type: 'string', minLength: 1, maxLength: 4000 }, requirementIds: { type: 'array', maxItems: 6, items: requirementIds.length ? { type: 'string', enum: requirementIds } : { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } } };
    return { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) };
  });
}
export function nativeAdjustmentMetadata(planning: NativeAdjustmentPlanning | null) {
  if (!planning) return null;
  return {
    version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, bases: planning.bases, remainingOperations: planning.remainingOperations,
    compute: 'local browser native renderer', inputs: planning.bases.map(base => base === 'ORIGINAL'
      ? { base, support: 'each operation uses a listed original-source region intersected with original permission' }
      : { base, support: 'all operations share the actual accepted parent edit footprint intersected with original permission', currentSegmentation: false }),
    adjustments: ADJUSTMENTS, order: 'binding', maximumOperationsPerProposal: planning.maxOperations,
    cost: { unit: 'local adjustment operation', slotsPerAdjustment: 1 },
    output: { kind: 'staged editable adjustment layers', finalIndependentReview: true, publication: 'explicit Keep', subsequentCurrentImageInput: false },
    additionalCalls: { sam: 0, imageService: 0 },
  };
}
export const NATIVE_ADJUSTMENT_PLANNER_GUIDANCE = 'Choose available tools for visible outcome milestones: identify the goal, admitted inputs and intended result; keep visual requirements outcome-only. Recipes are optional guidance, and ordered calls retain their own checks and allowances. native-adjustment-step stages one to four ordered existing browser adjustments as editable layers for one final independent review and explicit Keep. Each adjustment spends one local slot; no SAM or image-service call is added. ORIGINAL uses listed source regions. CURRENT has no kind or regionId and shares the accepted parent edit footprint, not SAM localization on CURRENT. Never invent a region or substitute a bounding box. The native final is not worker-issued CURRENT input for a later image-service edit.';
