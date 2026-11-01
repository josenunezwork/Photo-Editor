/** The one parent selection hold precedes dispatch; stopped local selection never regains child authority. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { addCollectionBudgets, collectionBudgetWithin, collectionHeldBudget, collectionSnapshot } from './collectionAccounting';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy,
  isIssuedGeneralImageCollectionSelectionResult, verifyGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionReceipt } from './collectionTypes';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionLease, GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { GeneralImageCollectionStoredSelection } from './collectionSampleStorage';

const same = (left: unknown, right: unknown) => canonicalStableJson(left, { maxDepth: 16, maxNodes: 3000, maxStringCodeUnits: 30000, maxUtf8Bytes: 100000 }) === canonicalStableJson(right, { maxDepth: 16, maxNodes: 3000, maxStringCodeUnits: 30000, maxUtf8Bytes: 100000 });
function immutable<T>(value: T): T { const copy = structuredClone(value); const freeze = (entry: unknown): void => { if (entry && typeof entry === 'object') { for (const child of Object.values(entry)) freeze(child); Object.freeze(entry); } }; freeze(copy); return copy; }
/** Parent receipt renewal can acknowledge money after Stop, but only explicit selection recording chooses a live trial. */
export function collectionSelectionForParentReceipt(state: CollectionStoreState, receipt: GeneralImageCollectionReceipt, nextEpoch: boolean): GeneralImageCollectionStoredSelection | undefined {
  if (state.header.manifest.canaryPolicy.kind !== 'sample-trial') return undefined;
  const local = state.header.selection; const worker = receipt.selection; const previous = state.header.parentReceipt?.selection;
  if (!local || !worker || nextEpoch && local.status !== 'selected') throw new Error('Interrupted sample selection cannot resume.');
  if (previous?.state === 'selected' && (worker.state !== 'selected' || !same(previous.settlement, worker.settlement))) throw new Error('The chosen collection trial is immutable.');
  if (previous?.state === 'blocked' && (worker.state !== 'blocked' || previous.reservation.selectionId !== worker.reservation.selectionId)) throw new Error('Blocked sample selection cannot restart.');
  if (previous?.state === 'blocked' && worker.state === 'blocked') {
    const prior = previous.reservation; const next = worker.reservation;
    const strongerDispatch = prior.dispatch === 'unknown' && next.dispatch === 'dispatched';
    if (prior.dispatch !== next.dispatch && !strongerDispatch || next.retainedMicros < prior.retainedMicros
      || prior.observedCostMicros !== undefined && (next.observedCostMicros === undefined || next.observedCostMicros < prior.observedCostMicros)
      || prior.modelReceipt !== null && (next.modelReceipt === null || (next.modelReceipt.usage?.estimatedCostMicros ?? 0) < (prior.modelReceipt.usage?.estimatedCostMicros ?? 0))) throw new Error('Worker selection charges and dispatch evidence cannot decrease.');
  }
  if (local.status === 'selected') {
    if (worker.state !== 'selected' || worker.settlement.selectionId !== local.selectionId) throw new Error('Selected collection trial is missing.');
    return local;
  }
  if (worker.state === 'selected') {
    if (!state.header.stopped || !receipt.stopped || local.status !== 'blocked' || local.reason !== 'interrupted') throw new Error('Selection must be recorded before child admission.');
    return { status: 'blocked', reason: 'interrupted', reservation: null };
  }
  if (worker.state === 'blocked') return { status: 'blocked', reason: local.status === 'blocked' && local.reason === 'interrupted' ? 'interrupted' : 'worker-blocked', reservation: null };
  if (local.status === 'blocked' && local.reservation === null && !receipt.stopped) throw new Error('Stopped sample selection cannot reopen.');
  return local;
}
export function interruptedCollectionSelection(selection: GeneralImageCollectionStoredSelection | undefined): GeneralImageCollectionStoredSelection | undefined {
  if (!selection || selection.status === 'selected' || selection.status === 'blocked') return selection;
  return { status: 'blocked', reason: 'interrupted', reservation: selection.status === 'reserved' ? selection.reservation : null };
}
export function createCollectionSamplePersistence(ports: CollectionStoreInternals, assertLease: (lease: GeneralImageCollectionLease, collectionId: string) => string): Pick<GeneralImageCollectionStorePort, 'reserveSampleSelection' | 'recordSampleSelection'> {
  return {
    async reserveSampleSelection(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const owner = assertLease(lease, input.fence.collectionId);
      const before = await ports.load(input.fence); const policy = before.header.manifest.canaryPolicy;
      if (policy.kind !== 'sample-trial') throw new Error('Collection sample selection is not enabled.');
      const [selectionPolicyDigest, inputDigest] = await Promise.all([digestGeneralImageCollectionSelectionPolicy(policy), digestGeneralImageCollectionSelectionInput(before.header.manifest)]);
      return ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId); const parent = state.header.parentReceipt;
        if (!input.stillAuthorized() || state.header.revision !== input.expectedRevision || state.header.ownerLeaseEpoch !== owner || state.header.stopped
          || state.header.selection?.status !== 'pending' || !parent || parent.stopped || parent.selection?.state !== 'pending'
          || state.items.some(item => item.attemptId !== null || item.active)) throw new Error('Sample selection cannot be repeated.');
        const budget = { modelMicros: policy.modelCeilingMicros, imageMicros: 0, totalMicros: policy.modelCeilingMicros };
        if (!collectionBudgetWithin(addCollectionBudgets(collectionHeldBudget(state), budget), state.header.manifest.budgets)) throw new Error('Collection sample allowance unavailable.');
        const selection: GeneralImageCollectionStoredSelection = { status: 'reserved', reservation: { admissionId: parent.admissionId, executionEpoch: parent.executionEpoch,
          ledgerRevisionFloor: state.header.ledgerRevision, reservedMicros: policy.modelCeilingMicros, selectionPolicyDigest, sheetDigest: policy.sheetDigest, inputDigest } };
        return { header: { ...state.header, selection }, result: fresh => immutable(collectionSnapshot(fresh)) };
      });
    },
    async recordSampleSelection(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const result = input.result; const owner = assertLease(lease, input.fence.collectionId);
      if (!input.stillAuthorized() || !isIssuedGeneralImageCollectionSelectionResult(result)) throw new Error('Issued sample settlement required.');
      const before = await ports.load(input.fence);
      if (!await verifyGeneralImageCollectionReceipt(result, before.header.manifest)) throw new Error('Sample settlement identity mismatch.');
      return ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId); const parent = state.header.parentReceipt; const local = state.header.selection; const worker = result.selection;
        if (!input.stillAuthorized() || !isIssuedGeneralImageCollectionSelectionResult(result) || state.header.revision !== input.expectedRevision || state.header.ownerLeaseEpoch !== owner
          || state.header.stopped || !parent || parent.stopped || local?.status !== 'reserved' || parent.selection?.state !== 'pending' || !worker || worker.state === 'pending'
          || result.collectionId !== parent.collectionId || result.manifestDigest !== parent.manifestDigest || result.ledgerId !== parent.ledgerId || result.admissionId !== parent.admissionId || result.executionEpoch !== parent.executionEpoch
          || result.ledgerRevision <= local.reservation.ledgerRevisionFloor || result.ledgerRevision < state.header.ledgerRevision) throw new Error('Stale sample selection settlement.');
        const proof = worker.state === 'selected' ? worker.settlement : worker.reservation;
        const provenUnsent = worker.state === 'blocked' && worker.reservation.dispatch === 'not-dispatched' && proof.reservedMicros === 0 && proof.retainedMicros === 0;
        if (proof.selectionPolicyDigest !== local.reservation.selectionPolicyDigest || proof.sheetDigest !== local.reservation.sheetDigest || proof.inputDigest !== local.reservation.inputDigest
          || proof.reservedMicros !== local.reservation.reservedMicros && !provenUnsent || worker.state === 'selected' && (worker.settlement.admissionId !== parent.admissionId || worker.settlement.executionEpoch !== parent.executionEpoch)
          || !collectionBudgetWithin(state.header.retainedBudget, result.retained)) throw new Error('Sample reservation accounting mismatch.');
        const selection: GeneralImageCollectionStoredSelection = worker.state === 'selected' ? { status: 'selected', selectionId: worker.settlement.selectionId } : { status: 'blocked', reason: 'worker-blocked', reservation: null };
        const header = { ...state.header, selection, parentReceipt: result, retainedBudget: result.retained, balanceRevision: result.ledgerRevision, ledgerRevision: result.ledgerRevision,
          stopped: result.stopped || worker.state === 'blocked' || !collectionBudgetWithin(result.retained, state.header.manifest.budgets) };
        return { header, result: fresh => immutable(collectionSnapshot(fresh)) };
      });
    },
  };
}
