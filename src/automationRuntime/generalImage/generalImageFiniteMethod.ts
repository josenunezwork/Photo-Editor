import { generalImageSpendCopy } from '@/lib/automation/generalImage/imageSpend';
import { noteAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { matchesGeneralImageFinitePreparedReference } from './generalImageFinitePreparationReference';
import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { createGeneralImageMethodReferenceWitnessFromCollection, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { isVerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import { matchesGeneralImageCollectionReferenceInvocation } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { reviewGeneralImageFiniteCandidate } from './generalImageFiniteReview';
import type { GeneralImageFiniteMethodWorker, GeneralImageFiniteMethodInput, GeneralImageFiniteMethodResult } from './generalImageFiniteTypes';
export { GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS, generalImageFiniteItemBudget } from './generalImageFiniteTypes';
export type { GeneralImageFiniteCallBudget, GeneralImageFiniteMethodResult, GeneralImageFiniteMethodTask, GeneralImageFiniteMethodInput, GeneralImageFiniteMethodWorker, GeneralImageFiniteReviewCounters } from './generalImageFiniteTypes';
import { generalImageMethodPreparationOverlay, isVerifiedGeneralImageMethodPreparation, type VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodInvocation, renderGeneralImageMethodPrompt } from '@/lib/automation/generalImage/methodProtocol';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';

/** Executes an already admitted source-bound task; wrappers retain distinct parent authority. */
export async function runGeneralImageFiniteMethod(worker: GeneralImageFiniteMethodWorker, input: GeneralImageFiniteMethodInput): Promise<GeneralImageFiniteMethodResult> {
  const { task, invocation, invocationDigest, taskId, source, signal, budget } = input;
  const version = task.method;
  let preparation: VerifiedGeneralImageMethodPreparation | undefined;
  let preparationOverlayPixels: GeneralImagePixels | undefined;
  const preparedResult = () => preparation ? { preparation: preparation.summary, preparationOverlayPixels } : {};
  const fail = (reason: string, providerBlocked = false, settlementEligible = false): GeneralImageFiniteMethodResult => ({ status: 'needs-repair', taskId, reason, ...preparedResult(), ...(providerBlocked ? { providerBlocked: true } : {}), ...(settlementEligible ? { settlementEligible: true } : {}) });
  const unresolved = (): GeneralImageFiniteMethodResult => ({ status: 'unresolved', taskId, ...preparedResult(), reason: 'The item could not be completed.' });
  const alive = () => !signal.aborted;
  try {
    if (version.definition.schema === 'general-image-method-v5') return unresolved();
    const sourceDigest = await digestGeneralImagePixels(source);
    const actualInvocationDigest = await digestGeneralImageMethodInvocation(invocation);
    if (!alive() || actualInvocationDigest !== invocationDigest) return unresolved();
    const artifact = version.definition.artifact;
    const preparedReference = version.definition.schema === 'general-image-method-v4';
    if (preparedReference && (input.kind !== 'collection' || !input.reference || input.executeOriginalPython || input.collectNegative)) return unresolved();
    if (input.executeOriginalPython && (input.kind !== 'collection' || artifact.kind !== 'python')) return unresolved();
    const reference = input.reference;
    if (reference && (input.kind !== 'collection' || version.definition.schema !== 'general-image-method-v1' && !preparedReference || artifact.kind !== 'python' || !isVerifiedGeneralImageCollectionReference(reference) || !matchesGeneralImageCollectionReferenceInvocation(reference.policy, version.definition, invocation))) return unresolved();
    let referenceWitnessDigest: string | undefined;
    if (preparedReference && reference) {
      const slotName = version.definition.referenceSlots[0]?.name;
      if (!slotName) return unresolved();
      const { assetId, source: referenceSource, canonicalPngDigest, canonicalPngBytes } = reference.policy;
      const witness = await createGeneralImageMethodReferenceWitnessFromCollection(slotName, { assetId, source: referenceSource, canonicalPngDigest, canonicalPngBytes }, reference.asset);
      if (!witness || !alive()) return unresolved();
      referenceWitnessDigest = await digestGeneralImageMethodReferenceWitness(witness);
      if (!alive()) return unresolved();
    }
    if (artifact.kind === 'composition') return fail('This method needs unsupported inputs.');
    if (version.definition.regionPreparation) {
      const prepared = input.prepare ? await input.prepare() : null;
      if (!alive()) return unresolved();
      if (!isVerifiedGeneralImageMethodPreparation(prepared) || prepared.request.taskId !== taskId || prepared.request.intentEpoch !== 0 || prepared.request.method.methodId !== version.methodId || prepared.request.method.contentDigest !== version.contentDigest || prepared.request.protectionMask !== null || prepared.result.receipt.sourceDigest !== sourceDigest || prepared.result.receipt.originalInvocationDigest !== invocationDigest) return fail('The method target could not be prepared completely for this source.', false, true);
      if (preparedReference && (!matchesGeneralImageFinitePreparedReference(input, prepared, sourceDigest) || prepared.summary.proofRevision !== GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION || prepared.summary.referenceWitnessDigest !== referenceWitnessDigest)) return fail(COLLECTION_RUNTIME_COPY.referenceChanged, false, true);
      preparation = prepared;
      preparationOverlayPixels = generalImageMethodPreparationOverlay(source, prepared.result.effectiveMask) ?? undefined;
      if (!preparationOverlayPixels) return fail('The prepared support could not be inspected.');
    }
    const resolvedInvocation = preparation?.result.invocation ?? invocation;
    const resolvedInvocationDigest = preparation?.result.receipt.resolvedInvocationDigest ?? invocationDigest;
    const execution = { definition: version.definition, contentDigest: version.contentDigest, invocation: resolvedInvocation, invocationDigest: resolvedInvocationDigest, ...(preparation ? { preparation: preparation.result.receipt } : {}), ...(task.serviceContextDigest ? { serviceContextDigest: task.serviceContextDigest } : {}) };
    let imageReceipt: import('@/lib/automation/generalImage/types').GeneralImageImageReceipt | undefined;
    let pixels: GeneralImagePixels;
    if (artifact.kind === 'python') {
      if (input.reviewCounters && input.reviewCounters.experiments >= GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.experiments) return unresolved();
      if (input.reviewCounters) input.reviewCounters.experiments += 1;
      const result = input.executeOriginalPython ? await input.executeOriginalPython() : await worker.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program: artifact.program, assets: reference ? [source, reference.asset] : [source], ...(resolvedInvocation.targetRegionId ? { targetRegionId: resolvedInvocation.targetRegionId } : {}), method: execution }, signal);
      if (!alive()) return unresolved();
      if (result.kind !== 'candidate') return fail('The method did not produce an image.');
      pixels = result.pixels;
    } else {
      const prompt = renderGeneralImageMethodPrompt(version.definition, resolvedInvocation);
      if (!prompt || !task.imageService || !task.serviceContextDigest) return fail('The method prompt could not be prepared.');
      const reservation = await budget.reserve('image', task.imageService.maxCostMicrosPerCall);
      if (!reservation || !alive()) return unresolved();
      await reservation.dispatched();
      if (!alive()) return unresolved();
      let result;
      try { result = await worker.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt, source, mask: null, ...(resolvedInvocation.targetRegionId ? { targetRegionId: resolvedInvocation.targetRegionId, editScope: { kind: 'region' as const } } : {}), maxCostMicros: task.imageService.maxCostMicrosPerCall, imageService: task.imageService, method: execution }, signal); }
      catch (error) {
        if (error instanceof GeneralImageImageServiceError && error.dispatch === 'notSent') await reservation.releaseNotSent();
        if (!alive()) return unresolved();
        return fail('The image service could not complete this item.', error instanceof GeneralImageImageServiceError && ['billing', 'auth', 'model-unavailable'].includes(error.kind), error instanceof GeneralImageImageServiceError && error.dispatch !== 'unknown' && error.kind !== 'unknown' && error.kind !== 'invalid');
      }
      if (!alive()) return unresolved();
      if (!result.method || result.method.contentDigest !== version.contentDigest || result.method.invocationDigest !== resolvedInvocationDigest || result.method.serviceContextDigest !== task.serviceContextDigest || !Number.isSafeInteger(result.chargedMicros) || result.chargedMicros < 0 || result.chargedMicros > task.imageService.maxCostMicrosPerCall && result.costStatus !== 'actual') return fail('The image service returned an invalid receipt.');
      imageReceipt = {chargedMicros:result.chargedMicros,costStatus:result.costStatus,reservedMicros:task.imageService.maxCostMicrosPerCall,...(result.usage?{usage:result.usage}:{})};
      if (result.chargedMicros > task.imageService.maxCostMicrosPerCall) return {...fail(generalImageSpendCopy(imageReceipt),true),imageReceipt};
      pixels = result.pixels;
      noteAiMadePixels(pixels);
    }
    return {...await reviewGeneralImageFiniteCandidate(worker, input, pixels, preparation, preparationOverlayPixels),...(imageReceipt?{imageReceipt}:{})};
  } catch { return unresolved(); }
}
