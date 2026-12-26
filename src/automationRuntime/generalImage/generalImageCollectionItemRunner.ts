import type { GeneralImageQualityEvidenceCapability } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { supportsGeneralImageCollectionCompactExecution } from '@/lib/automation/generalImage/collection/collectionExecuteProtocol';
import { isVerifiedGeneralImageCollectionReference, type VerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import { matchesGeneralImageCollectionReferenceInvocation } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { runGeneralImageCollectionNumericRepair, type GeneralImageCollectionRepairActivity } from './generalImageCollectionNumericRepair';
import type { GeneralImageCollectionRepairProof, GeneralImageCollectionRepairTrace } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { collectionAttemptBudget } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { COLLECTION_JSON_BUDGET } from '@/lib/automation/generalImage/collection/collectionGuards';
import { prepareGeneralImageMethodRegion } from './generalImageMethodPreparation';
import { runGeneralImageFiniteMethod, type GeneralImageFiniteCallBudget, type GeneralImageFiniteMethodResult, type GeneralImageFiniteMethodInput, type GeneralImageFiniteMethodWorker, type GeneralImageFiniteReviewCounters } from './generalImageFiniteMethod';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionImageMember, GeneralImageCollectionManifest, GeneralImageCollectionReceipt, GeneralImageCollectionItemReceipt, GeneralImageCollectionItemResultReceipt, GeneralImageCollectionResultIdentity, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, isIssuedGeneralImageCollectionReceipt, issueGeneralImageCollectionItemReceipt, issueGeneralImageCollectionItemResultReceipt, issueGeneralImageCollectionResultIdentity, parseGeneralImageCollectionManifest, parseGeneralImageCollectionMember, verifyGeneralImageCollectionResultIdentity } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodInvocation, verifyGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { AiMade } from '@/lib/aiMadeType';
import { hasAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { aiMarkChoice } from '@/lib/layer/aiMark';

const sameCollectionData = (left: unknown, right: unknown) => canonicalStableJson(left, COLLECTION_JSON_BUDGET) === canonicalStableJson(right, COLLECTION_JSON_BUDGET);

export interface GeneralImageCollectionItemInput {
  readonly qualityEvidenceCapability?: GeneralImageQualityEvidenceCapability;
  readonly manifest: GeneralImageCollectionManifest;
  readonly manifestDigest: string;
  readonly parent: GeneralImageCollectionReceipt;
  readonly member: GeneralImageCollectionImageMember;
  readonly attemptId: string;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly sourceAiMade?: AiMade;
  readonly reference?: VerifiedGeneralImageCollectionReference;
  readonly deadlineAt: number;
  readonly signal: AbortSignal;
  readonly budget: GeneralImageFiniteCallBudget;
  readonly now?: () => number;
  readonly onRepairTrace?: (trace: GeneralImageCollectionRepairTrace) => Promise<void>;
  readonly onRepairActivity?: (phase: GeneralImageCollectionRepairActivity) => void;
  readonly onAdmitted: (receipt: GeneralImageCollectionItemReceipt) => Promise<void>;
}
export interface GeneralImageCollectionItemRun {
  readonly outcome: 'ready' | 'needs-repair' | 'unresolved';
  readonly reason: string | null;
  readonly itemReceipt: GeneralImageCollectionItemReceipt | null;
  readonly settlement: GeneralImageCollectionItemResultReceipt | null;
  readonly result: GeneralImageCollectionResultIdentity | null;
  readonly png: Blob | null;
  readonly finite: GeneralImageFiniteMethodResult | null;
}

/** One collection attempt uses its genuine parent binding and never creates a document. */
export async function runGeneralImageCollectionItem(worker: GeneralImageCollectionWorkerPort, input: GeneralImageCollectionItemInput): Promise<GeneralImageCollectionItemRun> {
  const { signal, parent, member: memberValue, taskId, attemptId, source: sourceValue, deadlineAt, manifestDigest: expectedManifestDigest } = input;
  const source = Object.freeze({ ...sourceValue });
  const manifest = parseGeneralImageCollectionManifest(input.manifest);
  const member = manifest?.members.find(value => value.memberId === memberValue.memberId);
  let itemReceipt: GeneralImageCollectionItemReceipt | null = null;
  let finite: GeneralImageFiniteMethodResult | null = null;
  let observedSettlement: GeneralImageCollectionItemResultReceipt | null = null;
  const failed = (reason: string): GeneralImageCollectionItemRun => ({ outcome: 'unresolved', reason, itemReceipt, settlement: observedSettlement, result: null, png: null, finite });
  let qualityEvidenceCapability = input.qualityEvidenceCapability;
  const current = () => !signal.aborted && (input.now ?? Date.now)() < deadlineAt;
  try {
    if (!manifest || member?.kind !== 'image' || !sameCollectionData(member, parseGeneralImageCollectionMember(memberValue, manifest.sharedReference)) || !isIssuedGeneralImageCollectionReceipt(parent) || !parent.canaryMemberId || manifest.canaryPolicy.kind === 'sample-trial' && parent.selection?.state !== 'selected' || parent.stopped || parent.collectionId !== manifest.collectionId || parent.manifestDigest !== expectedManifestDigest || !parent.authorizedMemberIds.includes(member.memberId) || member.memberId !== parent.canaryMemberId && !parent.continued || source.id !== 'source' || source.role !== 'source') return failed(COLLECTION_RUNTIME_COPY.notAdmitted);
    if (manifest.sharedReference ? !isVerifiedGeneralImageCollectionReference(input.reference, parent, manifest.sharedReference) || !matchesGeneralImageCollectionReferenceInvocation(manifest.sharedReference, manifest.method.definition, member.invocation) : input.reference !== undefined) return failed(COLLECTION_RUNTIME_COPY.referenceChanged);
    const referenceSetDigest = input.reference?.referenceSetDigest;
    const preparedReference = manifest.method.definition.schema === 'general-image-method-v4';
    let preparedReferenceCapability: unknown;
    if (preparedReference) {
      if (!input.reference || manifest.numericRepair) return failed(COLLECTION_RUNTIME_COPY.notAdmitted);
      const status = await worker.status(signal); qualityEvidenceCapability = status.qualityEvidence;
      if (!current() || !matchesGeneralImageMethodPreparedReferenceCapability(manifest.method.definition, status.methodPreparedReference)) return failed(COLLECTION_RUNTIME_COPY.preparedReferenceUnavailable);
      preparedReferenceCapability = status.methodPreparedReference;
    }
    const freeze = (value: unknown): void => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); } };
    freeze(manifest);
    const [manifestDigest, sourcePixelDigest, invocationDigest, requirementsDigest, checkedMethod] = await Promise.all([digestGeneralImageCollectionManifest(manifest), digestGeneralImagePixels(source), digestGeneralImageMethodInvocation(member.invocation), digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), verifyGeneralImageMethodVersion(manifest.method, preparedReferenceCapability)]);
    if (!current() || !checkedMethod || manifestDigest !== expectedManifestDigest || sourcePixelDigest !== member.source.sourcePixelDigest || source.width !== member.source.width || source.height !== member.source.height || invocationDigest !== member.invocationDigest) return failed(COLLECTION_RUNTIME_COPY.sourceMismatch);
    if (manifest.method.definition.artifact.kind === 'image-service' && (!manifest.imageService || !manifest.shareImageService || !manifest.serviceContextDigest || await digestGeneralImageImageServiceContext(manifest.imageService) !== manifest.serviceContextDigest)) return failed(COLLECTION_RUNTIME_COPY.serviceChanged);
    if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
    const repairEnabled = manifest.numericRepair !== undefined && member.memberId !== parent.canaryMemberId;
    if (repairEnabled && !input.onRepairTrace) return failed(COLLECTION_RUNTIME_COPY.notAdmitted);
    const parentBinding = { version: GENERAL_IMAGE_PROTOCOL, collectionId: parent.collectionId, manifestDigest: parent.manifestDigest, ledgerId: parent.ledgerId, admissionId: parent.admissionId, executionEpoch: parent.executionEpoch };
    const raw = await worker.admitItem({ ...parentBinding, memberId: member.memberId, attemptId, taskId, source, sourceIdentity: member.source, deadlineAt }, signal);
    if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
    const receipt = issueGeneralImageCollectionItemReceipt(raw);
    const expectedHold = collectionAttemptBudget(manifest, member.memberId === parent.canaryMemberId);
    if (!receipt || receipt.collectionId !== parent.collectionId || receipt.manifestDigest !== parent.manifestDigest || receipt.admissionId !== parent.admissionId || receipt.executionEpoch !== parent.executionEpoch || receipt.ledgerId !== parent.ledgerId || receipt.memberId !== member.memberId || receipt.attemptId !== attemptId || receipt.taskId !== taskId || receipt.methodContentDigest !== manifest.method.contentDigest || receipt.invocationDigest !== invocationDigest || receipt.visualRequirementsDigest !== requirementsDigest || !sameCollectionData(receipt.sourceIdentity, member.source) || receipt.referenceSetDigest !== referenceSetDigest || receipt.deadlineAt !== deadlineAt || receipt.isCanary !== (member.memberId === parent.canaryMemberId) || !sameCollectionData(receipt.budgets, expectedHold) || receipt.budgets.modelMicros > manifest.budgets.modelMicros || receipt.budgets.imageMicros > manifest.budgets.imageMicros || receipt.budgets.totalMicros > manifest.budgets.totalMicros) return failed(COLLECTION_RUNTIME_COPY.invalidAttempt);
    itemReceipt = receipt;
    await input.onAdmitted(receipt);
    if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
    const binding = { collectionId: receipt.collectionId, manifestDigest: receipt.manifestDigest, admissionId: receipt.admissionId, executionEpoch: receipt.executionEpoch, memberId: receipt.memberId, attemptId: receipt.attemptId, ...(referenceSetDigest ? { referenceSetDigest } : {}) };
    let executeOriginalPython: GeneralImageFiniteMethodInput['executeOriginalPython'];
    const executeItem = worker.executeItem;
    if (!preparedReference && manifest.method.definition.artifact.kind === 'python' && executeItem) {
      let compact = false;
      try { const status = await worker.status(signal); qualityEvidenceCapability = status.qualityEvidence; compact = supportsGeneralImageCollectionCompactExecution(status?.collectionExecution, manifest.method.definition); }
      catch { /* An unadvertised route stays legacy before original execution starts. */ }
      if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
      if (compact) {
        let attempted = false;
        executeOriginalPython = async () => {
          if (attempted || !current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
          attempted = true;
          return executeItem.call(worker, { version: GENERAL_IMAGE_PROTOCOL, taskId, collectionBinding: binding }, signal);
        };
      }
    }
    const counters: GeneralImageFiniteReviewCounters = { modelCalls: 0, inspections: 0, experiments: 0 };
    let repairProof: GeneralImageCollectionRepairProof | undefined;
    let repairTrace: GeneralImageCollectionRepairTrace | undefined;
    const finiteWorker: GeneralImageFiniteMethodWorker = { experiment: (request, requestSignal) => worker.experiment({ ...request, collectionBinding: binding }, requestSignal), imageEdit: (request, requestSignal) => worker.imageEdit({ ...request, collectionBinding: binding }, requestSignal), propose: (request, requestSignal, candidatePixelDigest) => worker.propose({ ...request, collectionBinding: { ...binding, candidatePixelDigest } }, requestSignal) };
    const finiteInput: GeneralImageFiniteMethodInput = {
      get qualityEvidenceCapability() { return qualityEvidenceCapability; }, kind: 'collection', ...(executeOriginalPython ? { executeOriginalPython } : {}), task: { ...manifest, budgets: receipt.budgets }, invocation: member.invocation, invocationDigest, requirementsDigest, source, ...(input.reference ? { reference: input.reference } : {}), taskId, signal, budget: input.budget, isCanary: receipt.isCanary, ...(repairEnabled ? { collectNegative: true, reviewCounters: counters } : {}),
      prepare: async () => {
        const status = await worker.status(signal); qualityEvidenceCapability = status.qualityEvidence;
        if (!current() || preparedReference && !isVerifiedGeneralImageCollectionReference(input.reference, parent, manifest.sharedReference)) return null;
        return prepareGeneralImageMethodRegion({ prepareMethodRegion: worker.prepareMethodRegion ? (request, requestSignal) => preparedReference ? worker.prepareMethodRegion!({ ...request, collectionBinding: binding }, requestSignal, status.methodPreparedReference) : worker.prepareMethodRegion!({ ...request, collectionBinding: binding }, requestSignal) : undefined }, { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, source, protectionMask: null, method: manifest.method, invocation: member.invocation, invocationDigest, collectionBinding: binding, ...(preparedReference && referenceSetDigest ? { referencePreparation: { kind: 'collection-reference' as const, referenceSetDigest } } : {}) }, preparedReference ? status.methodPreparedReference : status.methodRegionPreparation, signal, current, preparedReference ? input.reference!.asset : undefined);
      },
    };
    finite = await runGeneralImageFiniteMethod(finiteWorker, finiteInput);
    if (repairEnabled && finite.status !== 'ready' && finite.checkedNegative && input.onRepairTrace) {
      const repaired = await runGeneralImageCollectionNumericRepair(worker, { manifest, parent, member, binding, deadlineAt, original: finite, finiteInput, finiteWorker, counters, isCurrent: current, onTrace: input.onRepairTrace, ...(input.onRepairActivity ? { onActivity: input.onRepairActivity } : {}) });
      finite = repaired.finite; repairProof = repaired.proof; repairTrace = repaired.trace;
    }
    if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
    let result: GeneralImageCollectionResultIdentity | null = null;
    let png: Blob | null = null;
    if (finite.status === 'ready') {
      const rgba = decodeGeneralImagePixels(finite.pixels);
      if (!rgba) return failed(COLLECTION_RUNTIME_COPY.missingPixels);
      const rawEncoded = encodeRgba8Png({ width: source.width, height: source.height, data: rgba });
      const aiMade = aiMarkChoice.getState().on
        ? (manifest.method.definition.artifact.kind === 'image-service' || hasAiMadePixels(finite.pixels)
          ? 'part' as const : input.sourceAiMade)
        : undefined;
      const encoded = aiMade ? embedPngExportMetadata(rawEncoded, fileMetadata(undefined, aiMade)) : rawEncoded;
      const candidatePngDigest = await sha256Bytes(encoded);
      if (!current()) return failed(COLLECTION_RUNTIME_COPY.stopped);
      result = issueGeneralImageCollectionResultIdentity({ collectionId: parent.collectionId, memberId: member.memberId, attemptId, executionEpoch: parent.executionEpoch, manifestDigest: parent.manifestDigest, sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, invocationDigest, ...(referenceSetDigest ? { referenceSetDigest } : {}), ...(manifest.serviceContextDigest ? { serviceContextDigest: manifest.serviceContextDigest } : {}), ...(repairProof ? { repair: repairProof } : {}), ...(finite.preparation ? { preparation: finite.preparation, resolvedInvocationDigest: finite.preparation.resolvedInvocationDigest } : {}), candidatePixelDigest: finite.candidateDigest, candidatePngDigest, visualRequirementsDigest: requirementsDigest, reviewReceiptId: finite.reviewReceiptId });
      if (!result || !await verifyGeneralImageCollectionResultIdentity(result, manifest, parent) || !current()) return failed(COLLECTION_RUNTIME_COPY.invalidProof);
      png = new Blob([new Uint8Array(encoded)], { type: 'image/png' });
    }
    const settlement = issueGeneralImageCollectionItemResultReceipt(await worker.settleItem({ version: GENERAL_IMAGE_PROTOCOL, collectionBinding: binding, taskId, outcome: finite.status, result, ...(finite.status !== 'ready' && repairTrace ? { repair: repairTrace } : {}), reason: finite.status === 'ready' ? null : finite.reason }, signal));
    if (!settlement || !sameCollectionData(settlement.collectionBinding, binding) || settlement.ledgerId !== parent.ledgerId || settlement.taskId !== taskId || !sameCollectionData(settlement.repair ?? null, finite.status === 'ready' ? null : repairTrace ?? null)) return failed(COLLECTION_RUNTIME_COPY.unsettled);
    observedSettlement = settlement;
    if (!current() || settlement.outcome !== finite.status || finite.status === 'ready' && (!settlement.conclusive || settlement.dispatch === 'unknown') || !sameCollectionData(settlement.result, result)) return failed(COLLECTION_RUNTIME_COPY.unsettled);
    return { outcome: finite.status, reason: finite.status === 'ready' ? null : finite.reason, itemReceipt, settlement, result, png, finite };
  } catch { return failed(COLLECTION_RUNTIME_COPY.unresolved); }
}
