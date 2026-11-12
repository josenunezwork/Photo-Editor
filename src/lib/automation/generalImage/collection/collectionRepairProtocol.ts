import { getGeneralImageCollectionCanaryMemberId } from './collectionSelectionProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageExperimentOutcome, parseGeneralImageModelTurnResult } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { digestGeneralImageMethodInvocation, parseGeneralImageMethodDefinition, validateGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from './collectionTypes';
import { parseGeneralImageCollectionExecutionBinding, verifyGeneralImageCollectionReceipt } from './collectionReceiptProtocol';
import { collectionCount as count, collectionHash as hash, collectionId as id, collectionText as text } from './collectionGuards';
import { GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS as LIMIT, GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA as SCHEMA, type GeneralImageCollectionRepairPolicy, type GeneralImageCollectionRepairCapability, type GeneralImageCollectionRepairChange, type GeneralImageCollectionRepairProposal, type GeneralImageCollectionRepairModelParameter, type GeneralImageCollectionRepairNegative, type GeneralImageCollectionRepairProof, type GeneralImageCollectionRepairVariantReceipt, type GeneralImageCollectionRepairProposeRequest, type GeneralImageCollectionRepairProposeResult, type GeneralImageCollectionRepairExecuteRequest, type GeneralImageCollectionRepairExecutionResult, type GeneralImageCollectionRepairTrace, type GeneralImageCollectionRepairContext, type GeneralImageCollectionRepairModelResult, type GeneralImageCollectionRepairModelRequest } from './collectionRepairTypes';

const budget = { maxDepth: 12, maxNodes: 300, maxStringCodeUnits: 4000, maxUtf8Bytes: LIMIT.metadataBytes };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9;
const strings = (value: unknown, maximum: number, characters: number): readonly string[] | null => {
  const entries = readDenseDataArray(value, maximum);
  return entries && entries.every(entry => text(entry, characters)) ? entries as string[] : null;
};
const decline = (value: unknown): value is 'not-numeric' | 'insufficient-evidence' | 'no-useful-adjustment' | 'invalid-proposal' | 'unavailable' => ['not-numeric', 'insufficient-evidence', 'no-useful-adjustment', 'invalid-proposal', 'unavailable'].includes(value as string);
export function createGeneralImageCollectionRepairPolicy(definition: GeneralImageMethodDefinition): GeneralImageCollectionRepairPolicy | null {
  const parsed = parseGeneralImageMethodDefinition(definition);
  if (!parsed || parsed.schema === 'general-image-method-v3' || parsed.artifact.kind !== 'python' || parsed.referenceSlots.length !== 0) return null;
  const names = parsed.parameters.filter(parameter => parameter.type === 'number' && parameter.min < parameter.max).map(parameter => parameter.name);
  return names.length > 0 && names.length <= LIMIT.parameters ? { version: SCHEMA, numericParameters: names } : null;
}
export function parseGeneralImageCollectionRepairPolicy(value: unknown, definition: GeneralImageMethodDefinition): GeneralImageCollectionRepairPolicy | null {
  const v = readExactDataRecord(value, { required: ['version', 'numericParameters'] });
  const available = createGeneralImageCollectionRepairPolicy(definition);
  const names = v ? strings(v.numericParameters, LIMIT.parameters, 80) : null;
  return v?.version === SCHEMA && available && names?.length && names.every(name => available.numericParameters.includes(name)) && new Set(names).size === names.length
    ? Object.freeze({ version: SCHEMA, numericParameters: Object.freeze([...names]) }) : null;
}
export function parseGeneralImageCollectionRepairCapability(value: unknown): GeneralImageCollectionRepairCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? { version: SCHEMA, ready: v.ready } : null;
}
export function parseGeneralImageCollectionRepairModelProposal(value: unknown, parameters: readonly GeneralImageCollectionRepairModelParameter[]): GeneralImageCollectionRepairProposal | null {
  if (parameters.length < 1 || parameters.length > LIMIT.parameters || new Set(parameters.map(parameter => parameter.name)).size !== parameters.length
    || parameters.some(parameter => !id(parameter.name) || !finite(parameter.min) || !finite(parameter.max) || parameter.min >= parameter.max || !finite(parameter.current) || parameter.current < parameter.min || parameter.current > parameter.max)) return null;
  const v = readExactDataRecord(value, { required: ['kind', 'changes', 'reason'] });
  const changes = v ? readDenseDataArray(v.changes, LIMIT.changes) : null;
  if (!v || !changes) return null;
  if (v.kind === 'decline') return changes.length === 0 && ['not-numeric', 'insufficient-evidence', 'no-useful-adjustment'].includes(v.reason as string) ? { kind: 'decline', changes: [], reason: v.reason } as GeneralImageCollectionRepairProposal : null;
  if (v.kind !== 'adjust' || v.reason !== null || changes.length < 1) return null;
  let previous = -1; let changed = false;
  const checked: GeneralImageCollectionRepairChange[] = [];
  for (const raw of changes) {
    const entry = readExactDataRecord(raw, { required: ['name', 'value'] });
    const index = entry ? parameters.findIndex(parameter => parameter.name === entry.name) : -1;
    const parameter = parameters[index];
    if (!entry || !parameter || index <= previous || !finite(entry.value) || entry.value < parameter.min || entry.value > parameter.max) return null;
    changed ||= entry.value !== parameter.current;
    previous = index; checked.push({ name: parameter.name, value: entry.value });
  }
  return changed ? { kind: 'adjust', changes: checked, reason: null } : null;
}
export function parseGeneralImageCollectionRepairProposal(value: unknown, policy: GeneralImageCollectionRepairPolicy, definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation): GeneralImageCollectionRepairProposal | null {
  const admitted = parseGeneralImageCollectionRepairPolicy(policy, definition);
  if (!admitted || invocation.targetRegionId !== undefined || invocation.referenceBindings.length !== 0 || !validateGeneralImageMethodInvocation(definition, invocation, [])) return null;
  const parameters = admitted.numericParameters.map(name => {
    const parameter = definition.parameters.find(parameter => parameter.name === name);
    const current = invocation.parameters.find(parameter => parameter.name === name)?.value;
    return parameter?.type === 'number' && typeof current === 'number' ? { name, min: parameter.min, max: parameter.max, current } : null;
  });
  return parameters.some(parameter => !parameter) ? null : parseGeneralImageCollectionRepairModelProposal(value, parameters as GeneralImageCollectionRepairModelParameter[]);
}
export function applyGeneralImageCollectionRepairProposal(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation, policy: GeneralImageCollectionRepairPolicy, value: unknown): GeneralImageMethodInvocation | null {
  const proposal = parseGeneralImageCollectionRepairProposal(value, policy, definition, invocation);
  if (proposal?.kind !== 'adjust') return null;
  return { parameters: invocation.parameters.map(parameter => ({ name: parameter.name, value: proposal.changes.find(change => change.name === parameter.name)?.value ?? parameter.value })), referenceBindings: [] };
}
export function parseGeneralImageCollectionRepairNegative(value: unknown, requirements?: readonly Readonly<{ id: string }>[]): GeneralImageCollectionRepairNegative | null {
  const v = readExactDataRecord(value, { required: ['candidatePixelDigest', 'reviewReceiptId', 'verdict', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds'] });
  const issues = v ? strings(v.issues, LIMIT.issues, LIMIT.issueCharacters) : null;
  const met = v ? strings(v.metRequirementIds, 6, 80) : null; const unmet = v ? strings(v.unmetRequirementIds, 6, 80) : null;
  if (!v || !hash(v.candidatePixelDigest) || !hash(v.reviewReceiptId) || (v.verdict !== 'revise' && v.verdict !== 'reject') || !text(v.summary, LIMIT.summary) || !issues || !met || !unmet?.length) return null;
  const combined = [...met, ...unmet];
  if (combined.length > 6 || combined.some(value => !id(value)) || new Set(combined).size !== combined.length || (requirements && (requirements.length !== combined.length || new Set(requirements.map(requirement => requirement.id)).size !== requirements.length || combined.some(value => !requirements.some(requirement => requirement.id === value))))) return null;
  return { candidatePixelDigest: v.candidatePixelDigest, reviewReceiptId: v.reviewReceiptId, verdict: v.verdict, summary: v.summary, issues, metRequirementIds: met, unmetRequirementIds: unmet };
}
export function deriveGeneralImageCollectionRepairNegative(turn: GeneralImageModelTurnResult, candidateDigest: string, reviewDigest: string, requirements: readonly Readonly<{ id: string }>[]): GeneralImageCollectionRepairNegative | null {
  const parsed = parseGeneralImageModelTurnResult(turn);
  if (!parsed || (parsed.receipt.route !== 'critic' && parsed.receipt.route !== 'expert-critic') || parsed.proposal.kind !== 'critique' || (parsed.proposal.verdict !== 'revise' && parsed.proposal.verdict !== 'reject')) return null;
  const clean = (value: string, maximum: number) => value.replace(/\s+/g, ' ').trim().slice(0, maximum);
  return parseGeneralImageCollectionRepairNegative({ candidatePixelDigest: candidateDigest, reviewReceiptId: reviewDigest, verdict: parsed.proposal.verdict,
    summary: clean(parsed.proposal.summary, LIMIT.summary), issues: parsed.proposal.issues.slice(0, LIMIT.issues).map(issue => clean(issue, LIMIT.issueCharacters)), metRequirementIds: parsed.proposal.metRequirementIds ?? [], unmetRequirementIds: parsed.proposal.unmetRequirementIds ?? [] }, requirements);
}
export function digestGeneralImageCollectionRepairNegative(value: GeneralImageCollectionRepairNegative): Promise<string> { return sha256Text(canonicalStableJson(value, budget), { domain: 'general-image-collection-repair-negative-v1' }); }
const proofKeys = ['schema', 'variantId', 'sourcePixelDigest', 'methodContentDigest', 'originalInvocationDigest', 'variantInvocationDigest', 'negative', 'negativeDigest', 'changes', 'proposalReceipt', 'deadlineAt'] as const;
export function parseGeneralImageCollectionRepairProof(value: unknown): GeneralImageCollectionRepairProof | null {
  try { canonicalStableJson(value, budget); } catch { return null; }
  const v = readExactDataRecord(value, { required: proofKeys });
  const negative = v ? parseGeneralImageCollectionRepairNegative(v.negative) : null;
  const receipt = v ? parseGeneralImageModelReceipt(v.proposalReceipt) : null;
  const raw = v ? readDenseDataArray(v.changes, LIMIT.changes) : null;
  const changes = raw?.map(value => { const c = readExactDataRecord(value, { required: ['name', 'value'] }); return c && id(c.name) && finite(c.value) ? { name: c.name, value: c.value } : null; });
  if (!v || v.schema !== SCHEMA || !id(v.variantId) || !hash(v.sourcePixelDigest) || !hash(v.methodContentDigest) || !hash(v.originalInvocationDigest) || !hash(v.variantInvocationDigest) || v.originalInvocationDigest === v.variantInvocationDigest || !negative || !hash(v.negativeDigest) || !changes?.length || changes.some(change => !change) || new Set(changes.map(change => change?.name)).size !== changes.length || receipt?.route !== 'routine' || receipt.intentEpoch !== 0 || !receipt.usage || !count(v.deadlineAt) || v.deadlineAt < 1) return null;
  return { schema: SCHEMA, variantId: v.variantId, sourcePixelDigest: v.sourcePixelDigest, methodContentDigest: v.methodContentDigest, originalInvocationDigest: v.originalInvocationDigest, variantInvocationDigest: v.variantInvocationDigest, negative, negativeDigest: v.negativeDigest, changes: changes as GeneralImageCollectionRepairChange[], proposalReceipt: receipt, deadlineAt: v.deadlineAt };
}
export function parseGeneralImageCollectionRepairVariantReceipt(value: unknown): GeneralImageCollectionRepairVariantReceipt | null {
  const v = readExactDataRecord(value, { required: [...proofKeys, 'collectionBinding', 'taskId'] });
  const proof = v ? parseGeneralImageCollectionRepairProof(Object.fromEntries(proofKeys.map(key => [key, v[key]]))) : null;
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v && proof && binding && id(v.taskId) && proof.proposalReceipt.taskId === v.taskId ? { ...proof, collectionBinding: binding, taskId: v.taskId } : null;
}
export function summarizeGeneralImageCollectionRepairVariant(value: GeneralImageCollectionRepairVariantReceipt): GeneralImageCollectionRepairProof {
  const parsed = parseGeneralImageCollectionRepairVariantReceipt(value);
  if (!parsed) throw new Error('Invalid collection repair variant.');
  return parseGeneralImageCollectionRepairProof(Object.fromEntries(proofKeys.map(key => [key, parsed[key]])))!;
}
export async function verifyGeneralImageCollectionRepairProof(proof: GeneralImageCollectionRepairProof, manifest: GeneralImageCollectionManifest, memberId: string, checkedParent?: GeneralImageCollectionReceipt): Promise<boolean> {
  const parsed = parseGeneralImageCollectionRepairProof(proof);
  const member = manifest.members.find(member => member.memberId === memberId);
  if (manifest.canaryPolicy.kind === 'sample-trial' && (!checkedParent || !await verifyGeneralImageCollectionReceipt(checkedParent, manifest))) return false;
  const canaryMemberId = getGeneralImageCollectionCanaryMemberId(manifest, checkedParent);
  if (canaryMemberId === null || !parsed || !manifest.numericRepair || member?.kind !== 'image' || canaryMemberId === memberId || parsed.sourcePixelDigest !== member.source.sourcePixelDigest || parsed.methodContentDigest !== manifest.method.contentDigest || parsed.originalInvocationDigest !== member.invocationDigest
    || !parseGeneralImageCollectionRepairNegative(parsed.negative, manifest.visualRequirements) || await digestGeneralImageCollectionRepairNegative(parsed.negative) !== parsed.negativeDigest || parsed.proposalReceipt.policyId !== manifest.routingPolicy.policyId || parsed.proposalReceipt.model !== manifest.routingPolicy.routine.model || parsed.proposalReceipt.reservedMicros !== manifest.routingPolicy.routine.maxCostMicrosPerCall) return false;
  const variant = applyGeneralImageCollectionRepairProposal(manifest.method.definition, member.invocation, manifest.numericRepair, { kind: 'adjust', changes: parsed.changes, reason: null });
  return !!variant && await digestGeneralImageMethodInvocation(member.invocation) === parsed.originalInvocationDigest && await digestGeneralImageMethodInvocation(variant) === parsed.variantInvocationDigest;
}
export function parseGeneralImageCollectionRepairProposeRequest(value: unknown): GeneralImageCollectionRepairProposeRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'collectionBinding', 'taskId', 'originalCandidateDigest', 'originalReviewReceiptId'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v?.version === 'general-image-v14' && binding && id(v.taskId) && hash(v.originalCandidateDigest) && hash(v.originalReviewReceiptId) ? { version: 'general-image-v14', collectionBinding: binding, taskId: v.taskId, originalCandidateDigest: v.originalCandidateDigest, originalReviewReceiptId: v.originalReviewReceiptId } : null;
}
export function parseGeneralImageCollectionRepairProposeResult(value: unknown): GeneralImageCollectionRepairProposeResult | null {
  const issued = readExactDataRecord(value, { required: ['status', 'variant'] });
  if (issued?.status === 'variant-issued') { const variant = parseGeneralImageCollectionRepairVariantReceipt(issued.variant); return variant ? { status: 'variant-issued', variant } : null; }
  const v = readExactDataRecord(value, { required: ['status', 'negative', 'reason', 'proposalReceipt'] });
  const negative = v ? parseGeneralImageCollectionRepairNegative(v.negative) : null;
  const receipt = v?.proposalReceipt === null ? null : parseGeneralImageModelReceipt(v?.proposalReceipt);
  return v?.status === 'declined' && negative && decline(v.reason) && (v.reason === 'unavailable' ? v.proposalReceipt === null : receipt?.route === 'routine' && receipt.intentEpoch === 0 && receipt.usage !== null)
    ? { status: 'declined', negative, reason: v.reason, proposalReceipt: receipt } : null;
}
export function parseGeneralImageCollectionRepairExecuteRequest(value: unknown): GeneralImageCollectionRepairExecuteRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'collectionBinding', 'taskId', 'variantId'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v?.version === 'general-image-v14' && binding && id(v.taskId) && id(v.variantId) ? { version: 'general-image-v14', collectionBinding: binding, taskId: v.taskId, variantId: v.variantId } : null;
}
export function parseGeneralImageCollectionRepairExecutionResult(value: unknown): GeneralImageCollectionRepairExecutionResult | null {
  const v = readExactDataRecord(value, { required: ['variant', 'outcome'] });
  const variant = v ? parseGeneralImageCollectionRepairVariantReceipt(v.variant) : null; const outcome = v ? parseGeneralImageExperimentOutcome(v.outcome) : null;
  return variant && outcome ? { variant, outcome } : null;
}
export function parseGeneralImageCollectionRepairTrace(value: unknown): GeneralImageCollectionRepairTrace | null {
  try { canonicalStableJson(value, budget); } catch { return null; }
  const original = readExactDataRecord(value, { required: ['phase', 'negative'] });
  if (original?.phase === 'original-negative') { const negative = parseGeneralImageCollectionRepairNegative(original.negative); return negative ? { phase: 'original-negative', negative } : null; }
  const variant = readExactDataRecord(value, { required: ['phase', 'variant'] });
  if (variant?.phase === 'variant-issued' || variant?.phase === 'repair-executed') { const proof = parseGeneralImageCollectionRepairProof(variant.variant); return proof ? { phase: variant.phase, variant: proof } : null; }
  const v = readExactDataRecord(value, { required: ['phase', 'negative', 'declineReason', 'proposalReceipt'] });
  const negative = v ? parseGeneralImageCollectionRepairNegative(v.negative) : null;
  const result = v && negative ? parseGeneralImageCollectionRepairProposeResult({ status: 'declined', negative, reason: v.declineReason, proposalReceipt: v.proposalReceipt }) : null;
  return v?.phase === 'declined' && result?.status === 'declined' ? { phase: 'declined', negative: result.negative, declineReason: result.reason, proposalReceipt: result.proposalReceipt } : null;
}

export function parseGeneralImageCollectionRepairModelResult(value: unknown, parameters: readonly GeneralImageCollectionRepairModelParameter[]): GeneralImageCollectionRepairModelResult | null {
  const v = readExactDataRecord(value, { required: ['proposal', 'receipt'] });
  const receipt = v ? parseGeneralImageModelReceipt(v.receipt) : null;
  const proposal = v?.proposal === null ? null : parseGeneralImageCollectionRepairModelProposal(v?.proposal, parameters);
  return v && receipt?.route === 'routine' && receipt.intentEpoch === 0 && receipt.usage !== null && (v.proposal === null || proposal !== null) ? { proposal, receipt } : null;
}
export function parseGeneralImageCollectionRepairContext(value: unknown): GeneralImageCollectionRepairContext | null {
  const v = readExactDataRecord(value, { required: ['collectionBinding', 'taskId', 'sourcePixelDigest', 'methodContentDigest', 'originalInvocationDigest', 'deadlineAt'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v && binding && id(v.taskId) && hash(v.sourcePixelDigest) && hash(v.methodContentDigest) && hash(v.originalInvocationDigest) && count(v.deadlineAt) && v.deadlineAt > 0
    ? { collectionBinding: binding, taskId: v.taskId, sourcePixelDigest: v.sourcePixelDigest, methodContentDigest: v.methodContentDigest, originalInvocationDigest: v.originalInvocationDigest, deadlineAt: v.deadlineAt } : null;
}

export function projectGeneralImageCollectionRepairModelRequest(manifest: GeneralImageCollectionManifest, memberId: string, taskId: string, value: GeneralImageCollectionRepairNegative, previews: GeneralImageCollectionRepairModelRequest['previews'], checkedParent?: GeneralImageCollectionReceipt): GeneralImageCollectionRepairModelRequest | null {
  const member = manifest.members.find(member => member.memberId === memberId);
  const policy = manifest.numericRepair ? parseGeneralImageCollectionRepairPolicy(manifest.numericRepair, manifest.method.definition) : null;
  const negative = parseGeneralImageCollectionRepairNegative(value, manifest.visualRequirements);
  const canaryMemberId = getGeneralImageCollectionCanaryMemberId(manifest, checkedParent);
  if (canaryMemberId === null || !policy || !negative || member?.kind !== 'image' || !id(taskId) || canaryMemberId === memberId || previews.source.role !== 'source' || previews.rejectedResult.role !== 'candidate') return null;
  const parameters = policy.numericParameters.map(name => {
    const parameter = manifest.method.definition.parameters.find(parameter => parameter.name === name);
    const current = member.invocation.parameters.find(parameter => parameter.name === name)?.value;
    return parameter?.type === 'number' && typeof current === 'number' ? { name, min: parameter.min, max: parameter.max, current } : null;
  });
  if (parameters.some(parameter => parameter === null)) return null;
  const preview = (value: GeneralImageCollectionRepairModelRequest['previews']['source']) => ({ assetId: value.role === 'source' ? 'source' : 'repair-rejected-candidate', role: value.role, dataUrl: value.dataUrl, width: value.width, height: value.height });
  const method = manifest.method.definition;
  return { taskId, intentEpoch: 0, routingPolicyId: manifest.routingPolicy.policyId, model: manifest.routingPolicy.routine.model, modelCeilingMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall,
    goal: manifest.goal, visualRequirements: manifest.visualRequirements.map(requirement => ({ id: requirement.id, text: requirement.text })), method: { name: method.name, purpose: method.purpose, appliesWhen: method.appliesWhen, excludes: method.excludes },
    parameters: parameters as GeneralImageCollectionRepairModelParameter[], negative: { verdict: negative.verdict, summary: negative.summary, issues: [...negative.issues] }, previews: { source: preview(previews.source), rejectedResult: preview(previews.rejectedResult) } };
}
