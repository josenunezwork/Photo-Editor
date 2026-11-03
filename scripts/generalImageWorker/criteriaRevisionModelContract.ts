import { createHash } from 'node:crypto';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageCriteriaBaseText, matchesGeneralImageCriteriaRevision, parseGeneralImageCriteriaRevisionContext } from '@/lib/automation/generalImage/criteriaRevisionProtocol';
import { GENERAL_IMAGE_CRITERIA_BASE_DOMAIN, GENERAL_IMAGE_CRITERIA_DIRECTION_DOMAIN } from '@/lib/automation/generalImage/criteriaRevisionTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';

export const CRITERIA_INTENT_GUIDANCE = ' Interpret the immutable original goal together with chronological userDirections. A later explicit direction supersedes only the desired outcome it contradicts; all unrelated original obligations and hard source, mask and permission constraints remain. Inferred criteria cannot add stronger obligations than those instructions. Independently assess the full goal and directions even if a criterion paraphrase omits a constraint.';
export const CRITERIA_REVISION_GUIDANCE = ' A criteriaRevision is a pending user correction, not an edit or proof. Before any further task action, return reconcile-requirements with the exact advertised intentEpoch, baseCriteriaDigest and directionDigest. Replace only the text of named existing visual criteria whose desired outcome is superseded by the correction and subsequent clarification in userDirections. Preserve every other obligation within each replacement and leave unaffected rows out. Never add or remove criteria, change IDs or method-proof links, certify satisfaction, or rewrite the original goal. An empty updates array confirms that existing wording already covers the corrected intent. Ask a focused question only when the corrected outcome is materially ambiguous, or finish unsupported if it cannot be supported. Reconciliation consumes this one-use opportunity; fresh execution and independent current-intent review are still required.';

/** Hash checks bind model metadata; only the controller's private correction state authorizes application. */
export function criteriaRevisionContext(request: GeneralImageModelRequest) {
  if (request.criteriaRevision === undefined) return null;
  const context = parseGeneralImageCriteriaRevisionContext(request.criteriaRevision);
  const hash = (domain: string, text: string) => createHash('sha256').update(`${domain}\0${text}`, 'utf8').digest('hex');
  if (!context || request.role !== 'planner' || request.planAllowed || request.planRequired === true || context.intentEpoch !== request.intentEpoch
    || !request.userDirections.includes(context.direction) || context.baseCriteriaDigest !== hash(GENERAL_IMAGE_CRITERIA_BASE_DOMAIN, generalImageCriteriaBaseText(request.requirements))
    || context.directionDigest !== hash(GENERAL_IMAGE_CRITERIA_DIRECTION_DOMAIN, context.direction)) throw new GeneralImageModelTurnError('invalid-proposal');
  return context;
}
export function criteriaRevisionSchemas(request: GeneralImageModelRequest): readonly Record<string, unknown>[] {
  const context = criteriaRevisionContext(request);
  if (!context) return [];
  const ids = request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id);
  return [{ type: 'object', additionalProperties: false, properties: {
    kind: { type: 'string', enum: ['reconcile-requirements'] }, intentEpoch: { type: 'integer', enum: [context.intentEpoch] },
    baseCriteriaDigest: { type: 'string', enum: [context.baseCriteriaDigest] }, directionDigest: { type: 'string', enum: [context.directionDigest] },
    updates: { type: 'array', maxItems: ids.length, items: { type: 'object', additionalProperties: false, properties: { requirementId: { type: 'string', enum: ids }, text: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_LIMITS.maxRequirementCharacters } }, required: ['requirementId', 'text'] } },
    summary: { type: 'string', minLength: 1, maxLength: 1000 },
  }, required: ['kind', 'intentEpoch', 'baseCriteriaDigest', 'directionDigest', 'updates', 'summary'] }];
}
export function criteriaRevisionProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageProposal): boolean {
  const context = criteriaRevisionContext(request);
  if (!context) return proposal.kind !== 'reconcile-requirements';
  return proposal.kind === 'reconcile-requirements' ? matchesGeneralImageCriteriaRevision(context, proposal, request.requirements)
    : proposal.kind === 'question' || proposal.kind === 'finish' && proposal.outcome === 'unsupported';
}
