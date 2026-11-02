import { parseGeneralImageQualityEvidenceCapability } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from './generalImageQualityReviewCopy';
import { createGeneralImageHostQualityReview, retainGeneralImageHostQualityReview } from './generalImageQualityReview';
import { matchesGeneralImageFinitePreparedReference } from './generalImageFinitePreparationReference';
import { isVerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { sha256Text } from '@/lib/automation/core/digest';
import { issueGeneralImageCollectionRepairNegative, digestGeneralImageCollectionReviewReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { deriveGeneralImageCollectionRepairNegative } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import type { VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS, type CheckedGeneralImageFiniteNegative, type GeneralImageFiniteMethodInput, type GeneralImageFiniteMethodResult, type GeneralImageFiniteMethodWorker } from './generalImageFiniteTypes';
function reviewFinding(summary: string): string {
  const cleaned = summary.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 240).replace(/[\ud800-\udbff]$/, '').trimEnd() || 'The result did not receive complete visual acceptance.';
}

const checkedNegatives = new WeakSet<object>();
export function isCheckedGeneralImageFiniteNegative(value: unknown): value is CheckedGeneralImageFiniteNegative { return !!value && typeof value === 'object' && checkedNegatives.has(value); }

/** Fresh candidates receive the same local checks and independent review without replaying computation. */
export async function reviewGeneralImageFiniteCandidate(worker: GeneralImageFiniteMethodWorker, input: GeneralImageFiniteMethodInput, pixels: GeneralImagePixels, preparation?: VerifiedGeneralImageMethodPreparation, preparationOverlayPixels?: GeneralImagePixels): Promise<GeneralImageFiniteMethodResult> {
  const { task, requirementsDigest, taskId, source, signal, budget } = input;
  const artifact = task.method.definition.artifact;
  const effectiveMask = preparation?.result.effectiveMask ?? null;
  const counters = input.reviewCounters ?? { modelCalls: 0, inspections: 0, experiments: 0 };
  const maximumCalls = input.reviewCounters ? Math.min(GENERAL_IMAGE_LIMITS.maxModelCalls, GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls) : GENERAL_IMAGE_LIMITS.maxModelCalls;
  const preparedResult = () => preparation ? { preparation: preparation.summary, preparationOverlayPixels } : {};
  const fail = (reason: string, providerBlocked = false, settlementEligible = false): Extract<GeneralImageFiniteMethodResult, { status: 'needs-repair' | 'unresolved' }> => ({ status: 'needs-repair', taskId, reason, ...preparedResult(), ...(providerBlocked ? { providerBlocked: true } : {}), ...(settlementEligible ? { settlementEligible: true } : {}) });
  const unresolved = (): GeneralImageFiniteMethodResult => ({ status: 'unresolved', taskId, ...preparedResult(), reason: 'The item could not be completed.' });
  const alive = () => !signal.aborted;
  try {
    const reference = input.reference;
    if (reference && (input.kind !== 'collection' || !isVerifiedGeneralImageCollectionReference(reference))) return unresolved();
    const referenceSetDigest = reference?.referenceSetDigest;
    const sourceDigest = await digestGeneralImagePixels(source);
    if (!alive()) return unresolved();
    if (task.method.definition.schema === 'general-image-method-v4' && !matchesGeneralImageFinitePreparedReference(input, preparation, sourceDigest)) return unresolved();
    const sourceBytes = decodeGeneralImagePixels(source), candidateBytes = decodeGeneralImagePixels(pixels);
    if (!sourceBytes || !candidateBytes || pixels.width !== source.width || pixels.height !== source.height || candidateBytes.length !== sourceBytes.length) return fail('The result has invalid pixels.');
    if (artifact.kind === 'image-service' || preparation) for (let i = 3; i < sourceBytes.length; i += 4) if (sourceBytes[i] !== candidateBytes[i]) return fail(task.method.definition.schema === 'general-image-method-v4' ? COLLECTION_RUNTIME_COPY.preparedTransparencyChanged : 'The image service changed source transparency.');
    let visibleChange = false;
    for (let i = 0; i < sourceBytes.length; i += 4) {
      if (sourceBytes[i + 3] !== candidateBytes[i + 3] || (sourceBytes[i + 3] !== 0 && (sourceBytes[i] !== candidateBytes[i] || sourceBytes[i + 1] !== candidateBytes[i + 1] || sourceBytes[i + 2] !== candidateBytes[i + 2]))) { visibleChange = true; break; }
    }
    const measurement = measureGeneralImageCandidate(source, pixels, effectiveMask);
    if (!measurement || !visibleChange || measurement.changedPixels === 0 || (measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta !== 0)) return fail('The result did not pass local image checks.');
    const candidateDigest = await digestGeneralImagePixels(pixels);
    if (!alive()) return unresolved();
    if (input.rejectedCandidateDigest === candidateDigest) return fail(COLLECTION_RUNTIME_COPY.repeatRepair);
    const makePreview = input.preview ?? createGeneralImagePreview;
    const makeCrop = input.previewCrop ?? createGeneralImagePreviewCrop;
    const previews = await Promise.all([makePreview(source, source.id, 'source'), makePreview(pixels, 'candidate', 'candidate'), ...(reference ? [makePreview(reference.asset, reference.asset.id, 'reference')] : [])]);
    if (!alive()) return unresolved();
    const canary = input.isCanary;
    let expert = canary, expertInspected = false, expertCalls = 0, criticCalls = 0;
    let crops: readonly GeneralImagePreview[] = [];
    for (let turn = 0; turn < GENERAL_IMAGE_LIMITS.maxInspections + 2; turn += 1) {
      if (expert ? expertCalls >= GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS : criticCalls >= GENERAL_IMAGE_LIMITS.maxInspections + 1) return fail('The critic could not complete its review.');
      if (expert) expertCalls += 1; else criticCalls += 1;
      const route = expert ? 'expert-critic' : 'critic';
      const ceiling = task.routingPolicy[route].maxCostMicrosPerCall;
      const supportReference = preparation && crops.some(crop => crop.role === 'region') ? (() => { const { alpha8Base64: _alpha, ...reference } = preparation.result.region; return { ...reference, overlayPreviewId: reference.id }; })() : null;
      const request: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'critic', routingPolicyId: task.routingPolicy.policyId, routing: expert ? { route, reason: canary ? input.kind === 'cohort' ? 'cohort-canary' : 'collection-canary' : 'uncertain-review' } : { route, reason: 'critic' }, maxModelCostMicros: Math.min(task.budgets.modelMicros, 100_000_000), planAllowed: false, goal: task.goal, assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }, ...(reference ? [{ id: reference.asset.id, name: reference.asset.name, role: reference.asset.role, width: reference.asset.width, height: reference.asset.height }] : [])], journal: [], previews: [...previews, ...crops], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: expert && expertInspected ? 0 : GENERAL_IMAGE_LIMITS.maxInspections - counters.inspections, observations: [], userDirections: [], remainingExperiments: 0, imageServicesAllowed: false, maxImageCostMicros: Math.min(task.budgets.imageMicros, 100_000_000), requirements: task.visualRequirements, step: 1, browserMeasurement: measurement, ...(supportReference ? { regions: [supportReference] } : {}) };
      const qualityContext = await createGeneralImageHostQualityReview({ capability: input.qualityEvidenceCapability, taskId, intentEpoch: 0, reviewUnitId: 'candidate', source, candidate: pixels, previews: request.previews, isCurrent: alive });
      if (!alive()) return unresolved();
      if (parseGeneralImageQualityEvidenceCapability(input.qualityEvidenceCapability)?.ready === true && !qualityContext) return fail(QUALITY_COPY.unavailable);
      const reviewRequest: GeneralImageModelRequest = qualityContext ? { ...request, qualityEvidence: qualityContext } : request;
      if (counters.modelCalls >= maximumCalls) return unresolved();
      const reservation = await budget.reserve('model', ceiling);
      if (!reservation || !alive()) return unresolved();
      await reservation.dispatched();
      if (!alive()) return unresolved();
      counters.modelCalls += 1;
      const turnResult = await worker.propose(reviewRequest, signal, candidateDigest);
      if (!alive()) return unresolved();
      const modelReceipt = parseGeneralImageModelReceipt(turnResult.receipt);
      if (!modelReceipt || modelReceipt.taskId !== taskId || modelReceipt.intentEpoch !== 0 || modelReceipt.policyId !== task.routingPolicy.policyId || modelReceipt.route !== route || modelReceipt.model !== task.routingPolicy[route].model || modelReceipt.reservedMicros > ceiling || (modelReceipt.usage === null && modelReceipt.reservedMicros !== ceiling) || (modelReceipt.usage && (modelReceipt.usage.inputTokens > task.routingPolicy.maxInputTokens || modelReceipt.usage.outputTokens > task.routingPolicy.maxOutputTokens))) return fail('The critic returned an invalid receipt.');
      const proposal = turnResult.proposal;
      if (proposal.kind === 'inspect') {
        if ((expert && expertInspected) || counters.inspections >= GENERAL_IMAGE_LIMITS.maxInspections || !proposal.views.length || proposal.views.length > GENERAL_IMAGE_LIMITS.maxInspectionViews) return fail('The critic could not complete its inspection.');
        counters.inspections += 1;
        if (expert) expertInspected = true;
        crops = await Promise.all(proposal.views.map(({ assetId, rect }) => {
          const target = assetId === source.id ? source : assetId === 'candidate' ? pixels : reference && assetId === reference.asset.id ? reference.asset : preparation && preparationOverlayPixels && assetId === preparation.result.region.id ? preparationOverlayPixels : null;
          if (!target) throw new Error('Invalid inspection target.');
          if (!alive() || !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.width) || !Number.isInteger(rect.height) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.width > 512 || rect.height > 512 || rect.x + rect.width > target.width || rect.y + rect.height > target.height) throw new Error('Invalid inspection crop.');
          const role = assetId === source.id ? 'source' : assetId === 'candidate' ? 'candidate' : reference && assetId === reference.asset.id ? 'reference' : 'region';
          return makeCrop(target, assetId, role, rect);
        }));
        if (!alive()) return unresolved();
        continue;
      }
      if (proposal.kind !== 'critique') return fail('The critic returned an invalid review.');
      const quality = retainGeneralImageHostQualityReview(proposal, reviewRequest.qualityEvidence, task.visualRequirements);
      if ((reviewRequest.qualityEvidence || proposal.qualityEvidence) && !quality) return fail(QUALITY_COPY.invalid);
      if (proposal.verdict === 'uncertain' && proposal.uncertainReason === 'ambiguous-result' && !expert) { expert = true; crops = []; continue; }
      const ids = task.visualRequirements.map(requirement => requirement.id);
      const met = proposal.metRequirementIds ?? [], unmet = proposal.unmetRequirementIds ?? [];
      if ([...met, ...unmet].some(id => !ids.includes(id)) || new Set([...met, ...unmet]).size !== met.length + unmet.length) return fail('The critic returned an invalid review.');
      if (proposal.verdict === 'revise' || proposal.verdict === 'reject' || proposal.verdict === 'uncertain') {
        const rejected = { ...fail(reviewFinding(proposal.summary), false, true), ...(quality ?? {}) };
        if (input.kind === 'collection' && input.collectNegative && proposal.verdict !== 'uncertain') {
          const reviewDigest = await digestGeneralImageCollectionReviewReceipt(turnResult, { sourcePixelDigest: sourceDigest, candidatePixelDigest: candidateDigest, visualRequirementsDigest: requirementsDigest, ...(referenceSetDigest ? { referenceSetDigest } : {}) });
          if (!alive()) return unresolved();
          const rawNegative = deriveGeneralImageCollectionRepairNegative(turnResult, candidateDigest, reviewDigest, task.visualRequirements);
          const negative = rawNegative ? issueGeneralImageCollectionRepairNegative(rawNegative) : null;
          if (negative) { const checkedNegative = Object.freeze({ taskId, negative }); checkedNegatives.add(checkedNegative); return { ...rejected, checkedNegative }; }
        }
        return rejected;
      }
      if (proposal.verdict !== 'accept' || unmet.length || ids.some(id => !met.includes(id))) return { ...fail('The result did not receive complete visual acceptance.', false, true), ...(quality ?? {}) };
      const reviewReceiptId = input.kind === 'cohort'
        ? await sha256Text(JSON.stringify({ receipt: modelReceipt, sourceDigest, candidateDigest, requirementsDigest, ...(preparation ? { preparation: preparation.summary } : {}), review: proposal }), { domain: 'general-image-cohort-review-receipt-v1' })
        : await digestGeneralImageCollectionReviewReceipt(turnResult, { sourcePixelDigest: sourceDigest, candidatePixelDigest: candidateDigest, visualRequirementsDigest: requirementsDigest, ...(preparation ? { preparation: preparation.summary } : {}), ...(referenceSetDigest ? { referenceSetDigest } : {}) });
      if (!alive()) return unresolved();
      return { status: 'ready', taskId, ...preparedResult(), ...(quality ?? {}), pixels, candidateDigest, measurement, summary: proposal.summary, reviewReceiptId };
    }
    return fail('The critic could not complete its review.');
  } catch { return unresolved(); }
}
