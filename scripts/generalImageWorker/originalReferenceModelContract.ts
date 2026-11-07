/** Planner eligibility is a projection of host admission, never consent inferred from preview sharing. */
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageOriginalReferenceCapability, parseGeneralImageOriginalReferenceSelection } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { GENERAL_IMAGE_CURRENT_ASSET_ID } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_ASSET_ID } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';

const refuse = (): never => { throw new GeneralImageModelTurnError('invalid-proposal'); };
export function originalReferencePlanning(request: GeneralImageModelRequest, currentAllowed: boolean, repairAllowed: boolean) {
  if (request.originalReferenceAdmission !== undefined) return refuse();
  if (request.originalReference === undefined) {
    if (request.originalReferenceEligible === true) return refuse();
    return null;
  }
  const capability = parseGeneralImageOriginalReferenceCapability(request.originalReference);
  if (!capability || request.role !== 'planner' || (request.originalReferenceEligible !== undefined && typeof request.originalReferenceEligible !== 'boolean')) return refuse();
  const sources = request.assets.filter(asset => asset.role === 'source');
  const source = sources.length === 1 ? sources[0] : null;
  const ordinary = request.loadedMethod === undefined && request.intermediateTask === undefined && request.cohortBinding === undefined && request.collectionBinding === undefined
    && !request.assets.some(asset => asset.role === 'reference');
  const eligible = capability.ready && request.originalReferenceEligible === true && request.imageServicesAllowed
    && request.imageService?.executionRevision === capability.executionRevision && ordinary && !!source
    && source.width <= capability.maxReferenceEdge && source.height <= capability.maxReferenceEdge && source.width * source.height <= capability.maxReferencePixels;
  const targets = eligible ? [ ...(currentAllowed ? [GENERAL_IMAGE_CURRENT_ASSET_ID] : []), ...(repairAllowed ? [GENERAL_IMAGE_REPAIR_ASSET_ID] : []) ] : [];
  const available = targets.length > 0 && Number.isSafeInteger(request.remainingExperiments) && request.remainingExperiments > 0;
  return { capability, source, targets, eligible, available, actionAvailableNow: available && !request.planRequired && request.criteriaRevision === undefined,
    availability: !available ? 'unavailable' : request.criteriaRevision ? 'available-after-reconciliation' : request.planRequired ? 'available-after-plan' : 'available-now' };
}
export function originalReferenceMetadata(request: GeneralImageModelRequest, currentAllowed: boolean, repairAllowed: boolean) {
  const planning = originalReferencePlanning(request, currentAllowed, repairAllowed);
  if (!planning) return {};
  return { originalReference: { version: planning.capability.version, capabilityReady: planning.capability.ready, executionRevision: planning.capability.executionRevision,
    eligible: planning.eligible, available: planning.available, availability: planning.availability, actionAvailableNow: planning.actionAvailableNow,
    targetSourceAssetIds: planning.targets, selector: { source: 'ORIGINAL' }, originalSourceAssetId: planning.source?.id ?? null,
    maxReferenceEdge: planning.capability.maxReferenceEdge, maxReferencePixels: planning.capability.maxReferencePixels, maxReferencePngBytes: planning.capability.maxReferencePngBytes,
    meaning: 'Optional read-only immutable task ORIGINAL for an independently admitted CURRENT or REPAIR image edit; no alignment, edit-support or restoration authority',
    cost: 'Additional reference bytes remain within the negotiated request and existing reservation limits; a supplied selector cannot silently become a no-reference call' } };
}
/** Keep the absent-selector schema unchanged; the separate closed variant requires the exact selector. */
export function originalReferenceSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return { ...schema, properties: { ...(schema.properties as Record<string, unknown>), reference: {
    type: 'object', additionalProperties: false, properties: { source: { type: 'string', enum: ['ORIGINAL'] } }, required: ['source'],
  } }, required: [...(schema.required as readonly string[]), 'reference'] };
}
export function originalReferenceProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageProposal, currentAllowed: boolean, repairAllowed: boolean): boolean {
  const planning = originalReferencePlanning(request, currentAllowed, repairAllowed);
  if (!('reference' in proposal)) return true;
  if (proposal.kind !== 'image-edit' || !parseGeneralImageOriginalReferenceSelection(proposal.reference)) return false;
  return !!planning?.actionAvailableNow && planning.targets.some(target => target === proposal.sourceAssetId) && proposal.targetRegionId == null;
}
export const ORIGINAL_REFERENCE_GUIDANCE = ' originalReference optionally permits reference:{source:"ORIGINAL"} on an already admitted one-off CURRENT or REPAIR image-edit, only for listed targetSourceAssetIds when actionAvailableNow is true. The host resolves the exact immutable task ORIGINAL under existing image-recipient sharing coverage; preview sharing alone is not that coverage. The selector has no asset ID, bytes, path, URL, purpose, array or candidate selector. It is unavailable for edits targeting ORIGINAL, method artifacts and other tools. Choose this additional evidence only when useful for the requested edit; no reference workflow is mandatory. Omit reference for the ordinary no-reference action. A supplied selector must be admitted as requested or refused, never silently ignored or replaced. The reference supplies visual context, not editable support, alignment, protected-pixel restoration or permission to undo intended changes. Equal dimensions do not prove corresponding contours after generation. Preserve existing target, mask, alpha, identity and fresh critique rules. available-after-plan or available-after-reconciliation names the existing prerequisite; recheck eligibility after it. Host admission rechecks original retention, sharing, recipient, target, intent, Stop, encoded bytes and existing spending limits before sending. Existing covering permission does not require a new approval merely because the selector is present.';
