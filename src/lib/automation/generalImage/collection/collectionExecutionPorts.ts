import { prepareFiniteQualityRetention } from '@/lib/automation/generalImage/finiteQualityStorage';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { sha256Blob } from '@/lib/automation/core/digest';
import { assertCurrentCollectionPreparationReference, verifyIssuedCollectionPreparation } from './collectionPreparationAdmission';
import { collectionAttemptBudget, collectionBudgetWithin, collectionHeldBudget, collectionSnapshot, addCollectionBudgets } from './collectionAccounting';
import { checkCollectionPreviewPng, checkCollectionResultPng, checkCollectionSourcePng, collectionAttemptReservationBytes, collectionStageReservationBytes } from './collectionPixelCodec';
import { digestGeneralImageCollectionVisualRequirements, isIssuedGeneralImageCollectionReceipt, isIssuedGeneralImageCollectionItemReceipt,
  isIssuedGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionBudgets, verifyGeneralImageCollectionReceipt, verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { collectionSelectionForParentReceipt, interruptedCollectionSelection } from './collectionSamplePersistence';
import { createCollectionReviewPreview } from './collectionReviewPreview';
import { releaseWrittenCanaryAfterContinue } from './collectionCanaryRetention';
import { collectionId, collectionItemSnapshot, META_ATTEMPT_BYTES, readCollectionSpool, type StoredCollectionItem } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionItemWrite, GeneralImageCollectionLease, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';

type ExecutionPort = Pick<GeneralImageCollectionStorePort, 'recordParentReceipt' | 'reserveStage' | 'noteSourceIssue' | 'stageItem' | 'reserveAttempt' | 'recordItemReceipt' | 'markDispatched' | 'commitAttempt' | 'releaseStagedSource' | 'stop' | 'quarantineInflight'>;
function detached<T>(value: T): T { const copy = structuredClone(value); const freeze = (v: unknown): void => { if (v && typeof v === 'object') { for (const child of Object.values(v)) freeze(child); Object.freeze(v); } }; freeze(copy); return copy; }
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const reason = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 240 ? value : (() => { throw new Error('Invalid collection reason.'); })();
function checkedItem(state: CollectionStoreState, input: GeneralImageCollectionItemWrite, epoch: string, running = true): StoredCollectionItem {
  const item = state.items.find(item => item.memberId === input.memberId);
  if (!input.stillAuthorized() || !item || item.revision !== input.expectedRevision || state.header.ownerLeaseEpoch !== epoch || running && (state.header.stopped || !state.header.parentReceipt || state.header.parentReceipt.stopped)) throw new Error('Stale collection item mutation.');
  return item;
}
function authorized(state: CollectionStoreState, item: StoredCollectionItem): void {
  const parent = state.header.parentReceipt;
  if (state.header.manifest.sharedReference) {
    const reference = state.header.reference; const registration = reference?.lastRegistration;
    if (reference?.state !== 'ready' || !registration || !parent || registration.collectionId !== parent.collectionId || registration.manifestDigest !== parent.manifestDigest
      || registration.ledgerId !== parent.ledgerId || registration.admissionId !== parent.admissionId || registration.executionEpoch !== parent.executionEpoch || registration.referenceSetDigest !== reference.referenceSetDigest) throw new Error('Current epoch reference registration required.');
  }
  if (!parent || state.header.manifest.canaryPolicy.kind === 'sample-trial' && (state.header.selection?.status !== 'selected' || parent.selection?.state !== 'selected') || !parent.authorizedMemberIds.includes(item.memberId) || item.memberId !== parent.canaryMemberId && !parent.continued) throw new Error('Collection member is not authorized.');
}
function changed(state: CollectionStoreState, item: StoredCollectionItem) { return { items: [item], result: () => detached(collectionItemSnapshot(state.header, item)) }; }
function stoppedMutation(state: CollectionStoreState) {
  const header = { ...state.header, fence: { ...state.header.fence, generation: state.header.fence.generation + 1 }, stopped: true,
    ...(state.header.selection ? { selection: interruptedCollectionSelection(state.header.selection) } : {}),
    ...(state.header.reference?.state === 'reserved' ? { reference: { ...state.header.reference, revision: state.header.reference.revision + 1, state: 'missing' as const, reservedBytes: 0 } } : {}) };
  const items = state.items.map(item => ({ ...item, revision: item.revision + 1, active: false, reservedBytes: 0, metadataHoldBytes: 0,
    sourceRequired: item.executionState === 'unattempted' ? true : item.sourceRequired,
    executionState: item.active ? 'unresolved' as const : item.executionState,
    reason: item.active ? 'execution-interrupted' : item.reason,
    deliveryState: item.deliveryState === 'write-intent' ? 'delivery-uncertain' as const : item.deliveryState,
    attempts: item.attempts.map(attempt => attempt.attemptId === item.attemptId && item.active ? { ...attempt, dispatch: 'unknown' as const, outcome: 'unresolved' } : attempt) }));
  return { header, items, result: (fresh: CollectionStoreState) => detached(collectionSnapshot(fresh)) };
}

export function createCollectionExecutionPorts(ports: CollectionStoreInternals, assertLease: (lease: GeneralImageCollectionLease, collectionId: string) => string, read: (projectId: string, collectionId: string) => Promise<GeneralImageCollectionSnapshot | null>): ExecutionPort {
  return {
    async recordParentReceipt(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const receipt = input.receipt;
      const epoch = assertLease(lease, input.fence.collectionId);
      if (!isIssuedGeneralImageCollectionReceipt(receipt) || !input.stillAuthorized()) throw new Error('Issued current parent receipt required.');
      const before = await ports.load(input.fence);
      if (!await verifyGeneralImageCollectionReceipt(receipt, before.header.manifest)) throw new Error('Collection parent binding mismatch.');
      return ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId);
        const previous = state.header.parentReceipt; const nextEpoch = previous !== null && receipt.executionEpoch > previous.executionEpoch;
        if (!input.stillAuthorized() || state.header.revision !== input.expectedRevision || !isIssuedGeneralImageCollectionReceipt(receipt)
          || previous && (receipt.ledgerId !== previous.ledgerId || receipt.executionEpoch < previous.executionEpoch || receipt.ledgerRevision < state.header.ledgerRevision
            || receipt.executionEpoch === previous.executionEpoch && receipt.admissionId !== previous.admissionId)
          || !previous && receipt.executionEpoch !== 1
          || !nextEpoch && state.header.ownerLeaseEpoch !== epoch
          || nextEpoch && (!state.header.stopped || receipt.admissionId === previous!.admissionId || receipt.stopped)
          || state.header.stopped && !nextEpoch && !receipt.stopped) throw new Error('Stale collection parent receipt.');
        if (nextEpoch && receipt.authorizedMemberIds.some(id => state.items.find(item => item.memberId === id)?.executionState !== 'unattempted')) throw new Error('Resume cannot authorize attempted members.');
        if (receipt.ledgerRevision === state.header.balanceRevision && !equal(receipt.retained, state.header.retainedBudget)) throw new Error('Conflicting collection ledger revision.');
        if (!collectionBudgetWithin(state.header.retainedBudget, receipt.retained) && !receipt.stopped) throw new Error('Parent admission cannot discard retained accounting.');
        const selection = collectionSelectionForParentReceipt(state, receipt, nextEpoch);
        const over = !collectionBudgetWithin(receipt.retained, state.header.manifest.budgets);
        const header = { ...state.header, ...(selection ? { selection } : {}), parentReceipt: receipt, retainedBudget: receipt.retained, balanceRevision: receipt.ledgerRevision, ledgerRevision: Math.max(state.header.ledgerRevision, receipt.ledgerRevision),
          stopped: receipt.stopped || over || selection?.status === 'blocked', ownerLeaseEpoch: epoch, ...(nextEpoch ? { fence: { ...state.header.fence, generation: state.header.fence.generation + 1 } } : {}) };
        const release = releaseWrittenCanaryAfterContinue(state, receipt);
        const items = [...(nextEpoch ? state.items.filter(item => item.executionState === 'unattempted').map(item => ({ ...item, revision: item.revision + 1, leaseEpoch: null, reservedBytes: 0, sourceRequired: true })) : []), ...release.items];
        return { header, items, spool: release.spool, deleteSpool: release.deleteSpool, result: fresh => detached(collectionSnapshot(fresh)) };
      });
    },
    async reserveStage(value, lease) {
      const input = { ...value, fence: { ...value.fence }, sourceIdentity: { ...value.sourceIdentity } }; const epoch = assertLease(lease, input.fence.collectionId);
      return ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch); authorized(state, item);
        const member = state.header.manifest.members[item.index]!;
        if (member.kind !== 'image' || item.executionState !== 'unattempted' || item.attempts.length || !equal(member.source, input.sourceIdentity)) throw new Error('Collection source cannot be staged.');
        return changed(state, { ...item, revision: item.revision + 1, leaseEpoch: epoch, reservedBytes: collectionStageReservationBytes(member.source, (state.header.manifest.method.definition.schema === 'general-image-method-v3' || state.header.manifest.method.definition.schema === 'general-image-method-v4')) });
      });
    },
    async noteSourceIssue(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const epoch = assertLease(lease, input.fence.collectionId); const why = reason(input.reason);
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch);
        if (item.executionState !== 'unattempted' || item.attempts.length) throw new Error('Attempted source cannot be replaced.');
        return changed(state, { ...item, revision: item.revision + 1, sourceRequired: true, reservedBytes: 0, reason: why }); });
    },
    async stageItem(value, lease) {
      const input = { ...value, fence: { ...value.fence }, sourceIdentity: { ...value.sourceIdentity } }; const epoch = assertLease(lease, input.fence.collectionId);
      const before = await ports.load(input.fence); const item = checkedItem(before, input, epoch); const member = before.header.manifest.members[item.index]!;
      if (member.kind !== 'image' || !equal(member.source, input.sourceIdentity) || item.executionState !== 'unattempted'
        || item.leaseEpoch !== epoch || item.reservedBytes < collectionStageReservationBytes(member.source, (before.header.manifest.method.definition.schema === 'general-image-method-v3' || before.header.manifest.method.definition.schema === 'general-image-method-v4'))) throw new Error('Source staging reservation required.');
      const proof = await checkCollectionSourcePng(input.sourcePng, member.source); const preview = await checkCollectionPreviewPng(input.previewPng);
      const previewDigest = preview ? await sha256Blob(preview) : null;
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const current = checkedItem(state, input, epoch); authorized(state, current);
        if (current.executionState !== 'unattempted' || current.reservedBytes !== item.reservedBytes || current.leaseEpoch !== epoch) throw new Error('Source reservation changed.');
        const updated = { ...current, revision: current.revision + 1, sourceRequired: false, sourcePngDigest: proof.pngDigest, previewPngDigest: previewDigest, reason: null,
          reservedBytes: collectionAttemptReservationBytes(member.source, (state.header.manifest.method.definition.schema === 'general-image-method-v3' || state.header.manifest.method.definition.schema === 'general-image-method-v4')) };
        return { ...changed(state, updated), spool: [{ ...readCollectionSpool(state.rows, state.header, item.memberId), sourcePng: proof.png, previewPng: preview }] };
      });
    },
    async reserveAttempt(value, lease) {
      const input = { ...value, fence: { ...value.fence }, budget: { ...value.budget } }; const epoch = assertLease(lease, input.fence.collectionId);
      if (!collectionId(input.attemptId) || !collectionId(input.taskId) || !Number.isSafeInteger(input.deadlineAt) || input.deadlineAt <= Date.now() || input.deadlineAt > Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs || !parseGeneralImageCollectionBudgets(input.budget) || input.budget.modelMicros < 1) throw new Error('Invalid collection attempt reservation.');
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch); authorized(state, item);
        if (!equal(input.budget, collectionAttemptBudget(state.header.manifest, state.header.parentReceipt!.canaryMemberId === item.memberId))
          || item.executionState !== 'unattempted' || item.sourceRequired || item.leaseEpoch !== epoch || !readCollectionSpool(state.rows, state.header, item.memberId).sourcePng
          || state.items.some(row => row.attempts.some(attempt => attempt.attemptId === input.attemptId || attempt.taskId === input.taskId))
          || !collectionBudgetWithin(addCollectionBudgets(collectionHeldBudget(state), input.budget), state.header.manifest.budgets)) throw new Error('Collection attempt unavailable or over budget.');
        const parent = state.header.parentReceipt!;
        return changed(state, { ...item, revision: item.revision + 1, active: true, executionState: 'admitted', metadataHoldBytes: META_ATTEMPT_BYTES,
          attemptId: input.attemptId, taskId: input.taskId, deadlineAt: input.deadlineAt, budget: input.budget,
          attempts: [...item.attempts, { attemptId: input.attemptId, taskId: input.taskId, executionEpoch: parent.executionEpoch, dispatch: 'never-dispatched', outcome: 'admitted', ledgerRevision: parent.ledgerRevision }] });
      });
    },
    async recordItemReceipt(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const receipt = input.receipt; const epoch = assertLease(lease, input.fence.collectionId);
      if (!isIssuedGeneralImageCollectionItemReceipt(receipt)) throw new Error('Issued item admission required.');
      const before = await ports.load(input.fence); const requirementsDigest = await digestGeneralImageCollectionVisualRequirements(before.header.manifest.visualRequirements);
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch); const parent = state.header.parentReceipt!; authorized(state, item); const member = state.header.manifest.members[item.index]!;
        if (!item.active || item.admission || member.kind !== 'image' || item.leaseEpoch !== epoch || receipt.collectionId !== input.fence.collectionId || receipt.manifestDigest !== state.header.manifestDigest
          || receipt.admissionId !== parent.admissionId || receipt.executionEpoch !== parent.executionEpoch || receipt.ledgerId !== parent.ledgerId || receipt.memberId !== item.memberId
          || receipt.attemptId !== item.attemptId || receipt.taskId !== item.taskId || receipt.deadlineAt !== item.deadlineAt || receipt.deadlineAt <= Date.now()
          || !equal(receipt.sourceIdentity, member.source) || !equal(receipt.budgets, item.budget)
          || receipt.referenceSetDigest !== state.header.reference?.referenceSetDigest || receipt.methodContentDigest !== state.header.manifest.method.contentDigest || receipt.invocationDigest !== member.invocationDigest || receipt.visualRequirementsDigest !== requirementsDigest
          || receipt.isCanary !== (parent.canaryMemberId === item.memberId)) throw new Error('Collection item receipt mismatch.');
        const updated = { ...item, revision: item.revision + 1, admission: receipt, attempts: item.attempts.map(attempt => attempt.attemptId === item.attemptId ? { ...attempt, ledgerRevision: receipt.ledgerRevision } : attempt) };
        return { ...changed(state, updated), header: { ...state.header, ledgerRevision: Math.max(state.header.ledgerRevision, receipt.ledgerRevision) } };
      });
    },
    async markDispatched(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const epoch = assertLease(lease, input.fence.collectionId);
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch); authorized(state, item);
        if (!item.active || !item.admission || item.deadlineAt! <= Date.now() || item.executionState !== 'admitted') throw new Error('Admitted current collection attempt required.');
        return changed(state, { ...item, revision: item.revision + 1, executionState: 'executing', attempts: item.attempts.map(attempt => attempt.attemptId === item.attemptId ? { ...attempt, dispatch: 'dispatched' as const, outcome: 'executing' } : attempt) }); });
    },
    async commitAttempt(value, lease) {
      if (Object.hasOwn(value, 'reviewPreview')) throw new Error('Caller review provenance is not accepted.');
      const input = { ...value, fence: { ...value.fence } }; const receipt = input.receipt; const epoch = assertLease(lease, input.fence.collectionId);
      if (!isIssuedGeneralImageCollectionItemResultReceipt(receipt) || !input.stillAuthorized()) throw new Error('Issued terminal collection receipt required.');
      const before = await ports.load(input.fence); const item = checkedItem(before, input, epoch, false); const member = before.header.manifest.members[item.index]!;
      if (member.kind !== 'image' || !item.admission) throw new Error('Collection admission acknowledgement required.');
      const preparation = input.preparation; const ready = receipt.outcome === 'ready';
      if (ready ? receipt.repair !== undefined || (item.repair === undefined ? receipt.result?.repair !== undefined
        : item.repair.phase !== 'repair-executed' || !equal(receipt.result?.repair, item.repair.variant)
          || receipt.result?.candidatePixelDigest === item.repair.variant.negative.candidatePixelDigest)
        : !equal(receipt.repair, item.repair)) throw new Error('Final repair trace mismatch.');
      if (preparation && !await verifyIssuedCollectionPreparation(preparation, before, item)) throw new Error('Invalid current collection preparation.');
      if (ready && (!receipt.result || !input.resultPng || !await verifyGeneralImageCollectionResultIdentity(receipt.result, before.header.manifest, before.header.parentReceipt ?? undefined)
        || !equal(receipt.result.preparation, preparation))) throw new Error('Collection accepted result identity mismatch.');
      if (!ready && (input.resultPng || input.previewPng) || !preparation && input.preparationOverlayThumbnail) throw new Error('Unexpected collection result bytes.');
      const proof = ready ? await checkCollectionResultPng(input.resultPng!, receipt.result!, member.source) : null;
      const hasQuality = ['qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'].some(key => Object.hasOwn(value, key));
      if (hasQuality && !ready) throw new Error('Only ready collection diagnostics can be retained.');
      const quality = hasQuality ? await prepareFiniteQualityRetention(input, { taskId: receipt.taskId, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: receipt.result!.candidatePixelDigest, width: member.source.width, height: member.source.height, requirements: before.header.manifest.visualRequirements }, input.stillAuthorized) : {};
      const original = readCollectionSpool(before.rows, before.header, item.memberId).sourcePng;
      if (ready && !original) throw new Error('Checked original source is required for result review.');
      const review = ready ? await createCollectionReviewPreview(original!, proof!.png, { width: member.source.width, height: member.source.height, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: receipt.result!.candidatePixelDigest }) : null;
      const preview = review?.png ?? null; const overlay = await checkCollectionPreviewPng(input.preparationOverlayThumbnail);
      if (ready && (before.header.manifest.method.definition.schema === 'general-image-method-v3' || before.header.manifest.method.definition.schema === 'general-image-method-v4') && !overlay) throw new Error('Prepared canary support is missing.');
      const previewDigest = review?.metadata.previewPngDigest ?? null; const overlayDigest = overlay ? await sha256Blob(overlay) : null;
      const why = input.reason === undefined ? null : reason(input.reason);
      return ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const current = checkedItem(state, input, epoch, false); const admission = current.admission!; const binding = receipt.collectionBinding;
        if (!current.active || !admission || current.terminal || receipt.ledgerId !== admission.ledgerId || receipt.taskId !== current.taskId || binding.collectionId !== input.fence.collectionId
          || binding.manifestDigest !== state.header.manifestDigest || binding.admissionId !== admission.admissionId || binding.executionEpoch !== admission.executionEpoch
          || binding.memberId !== current.memberId || binding.attemptId !== current.attemptId || binding.referenceSetDigest !== admission.referenceSetDigest || receipt.ledgerRevision <= admission.ledgerRevision
          || !receipt.conclusive && receipt.dispatch === 'never-dispatched') throw new Error('Terminal collection binding changed.');
        if (receipt.ledgerRevision === state.header.balanceRevision && !equal(receipt.retained, state.header.retainedBudget)) throw new Error('Conflicting collection ledger revision.');
        if (preparation) {
          assertCurrentCollectionPreparationReference(state, current);
          if (!equal(before.header.reference, state.header.reference)) throw new Error('Collection preparation reference changed.');
        }
        if (!equal(item.repair, current.repair)) throw new Error('Repair trace changed during terminal settlement.');
        const advanceBalance = receipt.ledgerRevision > state.header.balanceRevision;
        if (advanceBalance && !receipt.conclusive && !collectionBudgetWithin(collectionHeldBudget(state, false, receipt.ledgerRevision), receipt.retained)) throw new Error('Uncertain receipt cannot release aggregate holds.');
        const header = { ...state.header, ledgerRevision: Math.max(state.header.ledgerRevision, receipt.ledgerRevision),
          ...(advanceBalance ? { retainedBudget: receipt.retained, balanceRevision: receipt.ledgerRevision } : {}), stopped: state.header.stopped || !receipt.conclusive || !collectionBudgetWithin(receipt.retained, state.header.manifest.budgets) };
        const updated: StoredCollectionItem = { ...current, revision: current.revision + 1, active: false, reservedBytes: 0, metadataHoldBytes: 0, terminal: receipt,
          ...quality, executionState: receipt.outcome, deliveryState: ready ? 'awaiting-destination' : 'not-ready', reason: why,
          ...(preparation ? { preparation } : {}), ...(review ? { reviewPreview: review.metadata } : {}), previewPngDigest: previewDigest, overlayPngDigest: overlayDigest,
          attempts: current.attempts.map(attempt => attempt.attemptId === current.attemptId ? { ...attempt, outcome: receipt.outcome, dispatch: receipt.dispatch, ledgerRevision: receipt.ledgerRevision } : attempt) };
        return { ...changed(state, updated), header, spool: [{ ...readCollectionSpool(state.rows, state.header, current.memberId), resultPng: proof?.png ?? null, previewPng: preview, overlayPng: overlay }] };
      });
    },
    async releaseStagedSource(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const epoch = assertLease(lease, input.fence.collectionId);
      await ports.mutate(input.fence, state => { assertLease(lease, input.fence.collectionId); const item = checkedItem(state, input, epoch, false);
        if (item.active || item.memberId === state.header.parentReceipt?.canaryMemberId && !state.header.parentReceipt.continued && !state.header.stopped) throw new Error('Canary source remains required.');
        return { items: [{ ...item, revision: item.revision + 1, sourceRequired: item.executionState === 'unattempted', sourcePngDigest: null,
          reservedBytes: 0 }], spool: [{ ...readCollectionSpool(state.rows, state.header, item.memberId), sourcePng: null }], result: () => undefined }; });
    },
    async stop(fence, lease) { assertLease(lease, fence.collectionId); return ports.mutate(fence, state => { assertLease(lease, fence.collectionId); return stoppedMutation(state); }); },
    async quarantineInflight(projectId, collectionId, lease) {
      const epoch = assertLease(lease, collectionId);
      const snapshot = await read(projectId, collectionId); if (!snapshot) return null;
      return ports.mutate(snapshot.fence, state => { assertLease(lease, collectionId); if (state.header.ownerLeaseEpoch === epoch) return { result: fresh => detached(collectionSnapshot(fresh)) }; return stoppedMutation(state); });
    },
  };
}
