/** Repair progress remains within one admitted member; persisted traces never recreate a worker variant. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { collectionItemSnapshot } from './collectionStoredRecords';
import { getGeneralImageCollectionCanaryMemberId, isIssuedGeneralImageCollectionRepairTrace, verifyGeneralImageCollectionReceipt } from './collectionProtocol';
import { parseGeneralImageCollectionRepairNegative, verifyGeneralImageCollectionRepairProof } from './collectionRepairProtocol';
import type { GeneralImageCollectionRepairContext, GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionItemWrite, GeneralImageCollectionLease, GeneralImageCollectionStorePort } from './collectionStoreTypes';

const BUDGET = { maxDepth: 16, maxNodes: 600, maxStringCodeUnits: 8000, maxUtf8Bytes: 8192 };
const same = (a: unknown, b: unknown) => canonicalStableJson(a, BUDGET) === canonicalStableJson(b, BUDGET);
function immutable<T>(value: T): T { const copy = structuredClone(value); const freeze = (entry: unknown): void => { if (entry && typeof entry === 'object') { for (const child of Object.values(entry)) freeze(child); Object.freeze(entry); } }; freeze(copy); return copy; }
const negative = (trace: GeneralImageCollectionRepairTrace) => 'negative' in trace ? trace.negative : trace.variant.negative;
function active(state: CollectionStoreState, input: GeneralImageCollectionItemWrite, owner: string) {
  const item = state.items.find(item => item.memberId === input.memberId); const parent = state.header.parentReceipt;
  if (state.header.manifest.canaryPolicy.kind === 'sample-trial'
    && (state.header.selection?.status !== 'selected' || parent?.selection?.state !== 'selected'
      || state.header.selection.selectionId !== parent.selection.settlement.selectionId)) throw new Error('Current selected collection trial required.');
  const canaryMemberId = getGeneralImageCollectionCanaryMemberId(state.header.manifest, parent ?? undefined);
  const member = item ? state.header.manifest.members[item.index] : null;
  if (!input.stillAuthorized() || state.header.stopped || !parent || parent.stopped || state.header.ownerLeaseEpoch !== owner
    || state.header.manifest.sharedReference || state.header.manifest.method.definition.schema === 'general-image-method-v3' || state.header.manifest.method.definition.schema === 'general-image-method-v4'
    || !item || item.revision !== input.expectedRevision || !item.active || item.terminal || !item.admission || item.leaseEpoch !== owner
    || !item.deadlineAt || Date.now() >= item.deadlineAt || member?.kind !== 'image' || !state.header.manifest.numericRepair
    || !canaryMemberId || canaryMemberId !== parent.canaryMemberId || canaryMemberId === member.memberId || !parent.continued || !parent.authorizedMemberIds.includes(member.memberId)) throw new Error('Current repair attempt required.');
  const admission = item.admission;
  const context: GeneralImageCollectionRepairContext = { collectionBinding: { collectionId: admission.collectionId, manifestDigest: admission.manifestDigest,
    admissionId: admission.admissionId, executionEpoch: admission.executionEpoch, memberId: admission.memberId, attemptId: admission.attemptId },
    taskId: admission.taskId, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: state.header.manifest.method.contentDigest,
    originalInvocationDigest: member.invocationDigest, deadlineAt: admission.deadlineAt };
  return { item, context, parent, canaryMemberId };
}
export function createCollectionRepairPersistence(ports: CollectionStoreInternals, assertLease: (lease: GeneralImageCollectionLease, collectionId: string) => string): Pick<GeneralImageCollectionStorePort, 'recordRepairTrace'> {
  return {
    async recordRepairTrace(value, lease) {
      const input = { ...value, fence: { ...value.fence } }; const trace = input.trace; const owner = assertLease(lease, input.fence.collectionId);
      const before = await ports.load(input.fence); const original = active(before, input, owner);
      if (!isIssuedGeneralImageCollectionRepairTrace(trace, original.context)
        || !parseGeneralImageCollectionRepairNegative(negative(trace), before.header.manifest.visualRequirements)) throw new Error('Bound issued repair trace required.');
      if (before.header.manifest.canaryPolicy.kind === 'sample-trial'
        && !await verifyGeneralImageCollectionReceipt(original.parent, before.header.manifest)) throw new Error('Checked selected collection trial required.');
      if ('variant' in trace && !await verifyGeneralImageCollectionRepairProof(trace.variant, before.header.manifest, input.memberId, original.parent)) throw new Error('Repair variant proof mismatch.');
      return ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId); const { item, context, canaryMemberId } = active(state, input, owner); const previous = item.repair;
        if (canaryMemberId !== original.canaryMemberId || !isIssuedGeneralImageCollectionRepairTrace(trace, context) || negative(trace).candidatePixelDigest === context.sourcePixelDigest
          || (!previous ? trace.phase !== 'original-negative'
            : previous.phase === 'original-negative' ? trace.phase !== 'declined' && trace.phase !== 'variant-issued' || !same(negative(previous), negative(trace))
              : previous.phase === 'variant-issued' ? trace.phase !== 'repair-executed' || !('variant' in trace) || !same(previous.variant, trace.variant) : true)) throw new Error('Repair phase cannot be repeated or replaced.');
        if (trace.phase === 'declined' && trace.proposalReceipt && (trace.proposalReceipt.taskId !== context.taskId || trace.proposalReceipt.intentEpoch !== 0
          || trace.proposalReceipt.policyId !== state.header.manifest.routingPolicy.policyId || trace.proposalReceipt.model !== state.header.manifest.routingPolicy.routine.model
          || trace.proposalReceipt.reservedMicros !== state.header.manifest.routingPolicy.routine.maxCostMicrosPerCall)) throw new Error('Repair decline receipt mismatch.');
        const updated = { ...item, revision: item.revision + 1, repair: trace };
        return { items: [updated], result: fresh => immutable(collectionItemSnapshot(fresh.header, fresh.items.find(entry => entry.memberId === item.memberId)!)) };
      });
    },
  };
}
