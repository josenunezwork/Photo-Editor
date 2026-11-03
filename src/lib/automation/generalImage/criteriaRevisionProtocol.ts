import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_LIMITS, type GeneralImageRequirementInfo } from './types';
import { GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA, GENERAL_IMAGE_CRITERIA_BASE_DOMAIN, GENERAL_IMAGE_CRITERIA_DIRECTION_DOMAIN, type GeneralImageCriteriaRevisionContext, type GeneralImageCriteriaRevisionProposal } from './criteriaRevisionTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const text = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= maximum;
const epoch = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export function parseGeneralImageCriteriaRevisionContext(value: unknown): GeneralImageCriteriaRevisionContext | null {
  const v = readExactDataRecord(value, { required: ['version', 'intentEpoch', 'baseCriteriaDigest', 'directionDigest', 'direction'] });
  return v?.version === GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA && epoch(v.intentEpoch) && hash(v.baseCriteriaDigest) && hash(v.directionDigest) && text(v.direction, GENERAL_IMAGE_LIMITS.maxGoalCharacters)
    ? Object.freeze({ version: GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA, intentEpoch: v.intentEpoch, baseCriteriaDigest: v.baseCriteriaDigest, directionDigest: v.directionDigest, direction: v.direction }) : null;
}
export function parseGeneralImageCriteriaRevisionProposal(value: unknown): GeneralImageCriteriaRevisionProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'intentEpoch', 'baseCriteriaDigest', 'directionDigest', 'updates', 'summary'] });
  const values = v ? readDenseDataArray(v.updates, GENERAL_IMAGE_LIMITS.maxRequirements) : null;
  if (v?.kind !== 'reconcile-requirements' || !epoch(v.intentEpoch) || !hash(v.baseCriteriaDigest) || !hash(v.directionDigest) || !text(v.summary, 1000) || !values) return null;
  const updates: { readonly requirementId: string; readonly text: string }[] = [];
  for (const value of values) {
    const update = readExactDataRecord(value, { required: ['requirementId', 'text'] });
    if (!update || !id(update.requirementId) || !text(update.text, GENERAL_IMAGE_LIMITS.maxRequirementCharacters)
      || updates.some(item => item.requirementId === update.requirementId)) return null;
    updates.push(Object.freeze({ requirementId: update.requirementId, text: update.text }));
  }
  return Object.freeze({ kind: 'reconcile-requirements', intentEpoch: v.intentEpoch, baseCriteriaDigest: v.baseCriteriaDigest, directionDigest: v.directionDigest, updates: Object.freeze(updates), summary: v.summary });
}
/** Excludes transient satisfaction while retaining every original ID, text and method-proof link. */
export function snapshotGeneralImageCriteria(requirements: readonly GeneralImageRequirementInfo[]): readonly GeneralImageRequirementInfo[] {
  return Object.freeze(requirements.map(({ id, text, proof }) => Object.freeze({ id, text, ...(proof ? { proof: proof.kind === 'visual'
    ? Object.freeze({ kind: 'visual' as const }) : Object.freeze({ kind: proof.kind, visualRequirementIds: Object.freeze([...proof.visualRequirementIds]) }) } : {}) })));
}
export function generalImageCriteriaBaseText(requirements: readonly GeneralImageRequirementInfo[]): string {
  return canonicalStableJson(snapshotGeneralImageCriteria(requirements), { maxDepth: 8, maxNodes: 200, maxStringCodeUnits: 12000, maxUtf8Bytes: 50000 });
}
export function digestGeneralImageCriteria(requirements: readonly GeneralImageRequirementInfo[]): Promise<string> {
  return sha256Text(generalImageCriteriaBaseText(requirements), { domain: GENERAL_IMAGE_CRITERIA_BASE_DOMAIN });
}
export function digestGeneralImageCriteriaDirection(direction: string): Promise<string> {
  return sha256Text(direction, { domain: GENERAL_IMAGE_CRITERIA_DIRECTION_DOMAIN });
}
export function matchesGeneralImageCriteriaRevision(context: GeneralImageCriteriaRevisionContext, proposal: GeneralImageCriteriaRevisionProposal, requirements: readonly GeneralImageRequirementInfo[]): boolean {
  return proposal.intentEpoch === context.intentEpoch && proposal.baseCriteriaDigest === context.baseCriteriaDigest && proposal.directionDigest === context.directionDigest
    && proposal.updates.every(update => requirements.some(requirement => requirement.id === update.requirementId && (!requirement.proof || requirement.proof.kind === 'visual')));
}
