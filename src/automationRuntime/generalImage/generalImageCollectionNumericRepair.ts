import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { COLLECTION_JSON_BUDGET } from '@/lib/automation/generalImage/collection/collectionGuards';
import { isIssuedGeneralImageCollectionReceipt, applyGeneralImageCollectionRepairProposal, digestGeneralImageCollectionRepairNegative, issueGeneralImageCollectionRepairProof, issueGeneralImageCollectionRepairTrace, parseGeneralImageCollectionRepairExecutionResult, parseGeneralImageCollectionRepairProposeResult, summarizeGeneralImageCollectionRepairVariant, verifyGeneralImageCollectionRepairProof } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS, type GeneralImageCollectionRepairContext, type GeneralImageCollectionRepairProof, type GeneralImageCollectionRepairTrace } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import type { GeneralImageCollectionExecutionBinding, GeneralImageCollectionImageMember, GeneralImageCollectionManifest, GeneralImageCollectionReceipt, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelReceipt } from '@/lib/automation/generalImage/types';
import type { GeneralImageFiniteMethodInput, GeneralImageFiniteMethodResult, GeneralImageFiniteMethodWorker, GeneralImageFiniteReviewCounters } from './generalImageFiniteTypes';
import { isCheckedGeneralImageFiniteNegative, reviewGeneralImageFiniteCandidate } from './generalImageFiniteReview';

export type GeneralImageCollectionRepairActivity = 'original-negative' | 'proposing-repair' | 'variant-issued' | 'repair-executing' | 'repair-reviewing';
export interface GeneralImageCollectionNumericRepairInput {
  readonly manifest: GeneralImageCollectionManifest;
  readonly parent?: GeneralImageCollectionReceipt;
  readonly member: GeneralImageCollectionImageMember;
  readonly binding: GeneralImageCollectionExecutionBinding;
  readonly deadlineAt: number;
  readonly original: Extract<GeneralImageFiniteMethodResult, { status: 'needs-repair' | 'unresolved' }>;
  readonly finiteInput: GeneralImageFiniteMethodInput;
  readonly finiteWorker: GeneralImageFiniteMethodWorker;
  readonly counters: GeneralImageFiniteReviewCounters;
  readonly isCurrent: () => boolean;
  readonly onTrace: (trace: GeneralImageCollectionRepairTrace) => Promise<void>;
  readonly onActivity?: (phase: GeneralImageCollectionRepairActivity) => void;
}
export interface GeneralImageCollectionNumericRepairResult { readonly finite: GeneralImageFiniteMethodResult; readonly proof?: GeneralImageCollectionRepairProof; readonly trace?: GeneralImageCollectionRepairTrace }
const same = (a: unknown, b: unknown) => canonicalStableJson(a, COLLECTION_JSON_BUDGET) === canonicalStableJson(b, COLLECTION_JSON_BUDGET);

/** One private worker variant is reviewed without reopening the original execution or its allowance. */
export async function runGeneralImageCollectionNumericRepair(worker: Pick<GeneralImageCollectionWorkerPort, 'proposeRepair' | 'executeRepair'>, input: GeneralImageCollectionNumericRepairInput): Promise<GeneralImageCollectionNumericRepairResult> {
  const { manifest, member, binding, deadlineAt, original, finiteInput, counters, isCurrent } = input;
  if (manifest.canaryPolicy.kind === 'sample-trial' && (!input.parent || !isIssuedGeneralImageCollectionReceipt(input.parent) || input.parent.selection?.state !== 'selected' || input.parent.stopped || !input.parent.canaryMemberId || input.parent.canaryMemberId === member.memberId || input.parent.collectionId !== binding.collectionId || input.parent.manifestDigest !== binding.manifestDigest || input.parent.admissionId !== binding.admissionId || input.parent.executionEpoch !== binding.executionEpoch)) return { finite: original };
  const checked = original.checkedNegative;
  if (!manifest.numericRepair || finiteInput.isCanary || !isCheckedGeneralImageFiniteNegative(checked) || checked.taskId !== finiteInput.taskId || !isCurrent()) return { finite: original };
  const negative = checked.negative;
  const context: GeneralImageCollectionRepairContext = { collectionBinding: binding, taskId: finiteInput.taskId, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, deadlineAt };
  let trace: GeneralImageCollectionRepairTrace | undefined;
  const persist = async (value: GeneralImageCollectionRepairTrace) => {
    const issued = issueGeneralImageCollectionRepairTrace(value, context);
    if (!issued || !isCurrent()) throw new Error('Repair trace is stale.');
    await input.onTrace(issued);
    if (!isCurrent()) throw new Error('Repair stopped.');
    trace = issued;
  };
  const validProposalReceipt = (receipt: GeneralImageModelReceipt | null) => receipt !== null && receipt.taskId === finiteInput.taskId && receipt.intentEpoch === 0 && receipt.route === 'routine' && receipt.policyId === manifest.routingPolicy.policyId && receipt.model === manifest.routingPolicy.routine.model && receipt.reservedMicros === manifest.routingPolicy.routine.maxCostMicrosPerCall && receipt.usage !== null && receipt.usage.inputTokens <= manifest.routingPolicy.maxInputTokens && receipt.usage.outputTokens <= manifest.routingPolicy.maxOutputTokens && receipt.usage.estimatedCostMicros <= receipt.reservedMicros;
  await persist({ phase: 'original-negative', negative });
  input.onActivity?.('original-negative');
  if (!worker.proposeRepair || !worker.executeRepair || counters.modelCalls >= GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls) return { finite: original, trace };
  const reservation = await finiteInput.budget.reserve('model', manifest.routingPolicy.routine.maxCostMicrosPerCall);
  if (!reservation || !isCurrent()) return { finite: original, trace };
  await reservation.dispatched();
  if (!isCurrent()) throw new Error('Repair stopped.');
  counters.modelCalls += 1;
  input.onActivity?.('proposing-repair');
  const proposal = parseGeneralImageCollectionRepairProposeResult(await worker.proposeRepair({ version: GENERAL_IMAGE_PROTOCOL, collectionBinding: binding, taskId: finiteInput.taskId, originalCandidateDigest: negative.candidatePixelDigest, originalReviewReceiptId: negative.reviewReceiptId }, finiteInput.signal));
  if (!proposal || !isCurrent()) throw new Error('Repair proposal is unresolved.');
  if (proposal.status === 'declined') {
    if (!same(proposal.negative, negative) || (proposal.proposalReceipt === null ? proposal.reason !== 'unavailable' : !validProposalReceipt(proposal.proposalReceipt))) throw new Error('Repair decline is invalid.');
    if (proposal.proposalReceipt === null) await reservation.releaseNotSent();
    if (!isCurrent()) throw new Error('Repair stopped.');
    await persist({ phase: 'declined', negative, declineReason: proposal.reason, proposalReceipt: proposal.proposalReceipt });
    return { finite: original, trace };
  }
  const variant = proposal.variant;
  const proof = issueGeneralImageCollectionRepairProof(summarizeGeneralImageCollectionRepairVariant(variant));
  if (!proof || !same(variant.collectionBinding, binding) || variant.taskId !== finiteInput.taskId || variant.deadlineAt !== deadlineAt || !validProposalReceipt(variant.proposalReceipt) || !same(variant.negative, negative) || variant.negativeDigest !== await digestGeneralImageCollectionRepairNegative(negative) || !await verifyGeneralImageCollectionRepairProof(proof, manifest, member.memberId, input.parent) || !isCurrent()) throw new Error('Repair variant is invalid.');
  const invocation = applyGeneralImageCollectionRepairProposal(manifest.method.definition, member.invocation, manifest.numericRepair, { kind: 'adjust', changes: variant.changes, reason: null });
  if (!invocation) throw new Error('Repair parameters are invalid.');
  await persist({ phase: 'variant-issued', variant: proof });
  input.onActivity?.('variant-issued');
  if (counters.experiments >= GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.experiments || !isCurrent()) throw new Error('Repair execution allowance is exhausted.');
  counters.experiments += 1;
  input.onActivity?.('repair-executing');
  const executed = parseGeneralImageCollectionRepairExecutionResult(await worker.executeRepair({ version: GENERAL_IMAGE_PROTOCOL, collectionBinding: binding, taskId: finiteInput.taskId, variantId: variant.variantId }, finiteInput.signal));
  if (!executed || !same(executed.variant, variant) || !isCurrent()) throw new Error('Repair execution is unresolved.');
  await persist({ phase: 'repair-executed', variant: proof });
  if (executed.outcome.kind !== 'candidate') return { finite: { status: 'needs-repair', taskId: finiteInput.taskId, reason: COLLECTION_RUNTIME_COPY.noRepairImage }, proof, trace };
  input.onActivity?.('repair-reviewing');
  const finite = await reviewGeneralImageFiniteCandidate(input.finiteWorker, { ...finiteInput, invocation, invocationDigest: variant.variantInvocationDigest, collectNegative: false, reviewCounters: counters, rejectedCandidateDigest: negative.candidatePixelDigest }, executed.outcome.pixels);
  if (!isCurrent()) throw new Error('Repair stopped.');
  return { finite, proof, trace };
}
