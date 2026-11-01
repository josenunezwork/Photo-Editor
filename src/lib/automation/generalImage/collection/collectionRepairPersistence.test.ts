import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { collectionAttemptBudget } from './collectionRepairBudget';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionRepairTrace } from './collectionProtocol';
import { digestGeneralImageCollectionRepairNegative } from './collectionRepairProtocol';
import { createCollectionRepairPersistence } from './collectionRepairPersistence';
import type { GeneralImageCollectionRepairContext, GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import type { GeneralImageCollectionLease } from './collectionStoreTypes';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

const hash = (n: number) => n.toString(16).padStart(64, '0');
async function fixture() {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint photo', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [{ name: 'strength', type: 'number' as const, min: 0, max: 1, default: 0.5 }], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [{ name: 'strength', value: 0.5 }], referenceBindings: [] }; const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [0, 1].map(index => ({ memberId: `member-${index}`, index, kind: 'image' as const, source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 10), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation, invocationDigest })),
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition }, goal: 'Tint photos', visualRequirements: [{ id: 'look', text: 'Color changes' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 10_000_000, imageMicros: 0, totalMicros: 10_000_000 }, canaryPolicy: { kind: 'first-eligible' }, numericRepair: { version: 'general-image-collection-numeric-repair-v1', numericParameters: ['strength'] } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest); const member = manifest.members[1]!; if (member.kind !== 'image') throw new Error('image');
  const deadlineAt = Date.now() + 60_000; const context: GeneralImageCollectionRepairContext = { collectionBinding: { collectionId: 'collection', manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'member-1', attemptId: 'attempt' }, taskId: 'task', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest, deadlineAt };
  const parent = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member-0', 'member-1'], canaryMemberId: 'member-0', continued: true, stopped: false };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, parentReceipt: parent, retainedBudget: parent.retained, ledgerRevision: 2, balanceRevision: 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0 };
  const budget = collectionAttemptBudget(manifest, false);
  const item: StoredCollectionItem = { memberId: 'member-1', index: 1, name: 'photo.png', revision: 1, executionState: 'executing', deliveryState: 'not-ready', sourceRequired: false, attemptId: 'attempt', taskId: 'task', deadlineAt, reason: null, deliveryIntent: null, active: true, reservedBytes: 1000, metadataHoldBytes: 65536, budget,
    admission: { ...context.collectionBinding, taskId: 'task', ledgerId: 'ledger', ledgerRevision: 2, sourceIdentity: member.source, methodContentDigest: manifest.method.contentDigest, invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), budgets: budget, deadlineAt, isCanary: false },
    terminal: null, attempts: [{ attemptId: 'attempt', taskId: 'task', executionEpoch: 1, dispatch: 'dispatched', outcome: 'executing', ledgerRevision: 2 }], deliveryHistory: [], leaseEpoch: 'lease', sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null };
  const holder = { state: { header, items: [item], rows: { headers: [], items: [], sources: [], spool: [] } } as CollectionStoreState, authorized: true, beforeMutation: null as (() => void) | null };
  const ports: CollectionStoreInternals = { load: async () => holder.state, isCurrent: async () => true, async mutate(_fence, work) { holder.beforeMutation?.(); const change = work(holder.state); holder.state = { ...holder.state, header: { ...(change.header ?? holder.state.header), revision: holder.state.header.revision + 1 }, items: change.items ?? holder.state.items }; return change.result(holder.state); } };
  const api = createCollectionRepairPersistence(ports, () => 'lease'); const lease = {} as GeneralImageCollectionLease;
  const negative = { candidatePixelDigest: hash(20), reviewReceiptId: hash(21), verdict: 'reject' as const, summary: 'Too cool', issues: ['Needs warmth'], metRequirementIds: [], unmetRequirementIds: ['look'] };
  const proof = { schema: 'general-image-collection-numeric-repair-v1' as const, variantId: 'variant', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest,
    variantInvocationDigest: await digestGeneralImageMethodInvocation({ parameters: [{ name: 'strength', value: 0.8 }], referenceBindings: [] }), negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(negative), changes: [{ name: 'strength', value: 0.8 }],
    proposalReceipt: { taskId: 'task', intentEpoch: 0, policyId: manifest.routingPolicy.policyId, route: 'routine' as const, model: manifest.routingPolicy.routine.model, reservedMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, deadlineAt };
  const append = (trace: GeneralImageCollectionRepairTrace) => api.recordRepairTrace({ fence, memberId: 'member-1', expectedRevision: holder.state.items[0]!.revision, trace, stillAuthorized: () => holder.authorized }, lease);
  return { holder, context, negative, proof, append, issue: (trace: GeneralImageCollectionRepairTrace) => issueGeneralImageCollectionRepairTrace(trace, context)! };
}

describe('same-attempt collection repair persistence', () => {
  it('requires an original context-bound issued trace and persists ordered phases without pixels or new allowance', async () => {
    const f = await fixture(); const beforeBudget = f.holder.state.items[0]!.budget;
    const negative = f.issue({ phase: 'original-negative', negative: f.negative });
    await expect(f.append({ ...negative })).rejects.toThrow();
    const wrong = issueGeneralImageCollectionRepairTrace(negative, { ...f.context, collectionBinding: { ...f.context.collectionBinding, attemptId: 'other' } })!;
    await expect(f.append(wrong)).rejects.toThrow();
    await f.append(negative); await expect(f.append(negative)).rejects.toThrow();
    await f.append(f.issue({ phase: 'variant-issued', variant: f.proof })); await f.append(f.issue({ phase: 'repair-executed', variant: f.proof }));
    expect(f.holder.state.items[0]).toMatchObject({ attemptId: 'attempt', taskId: 'task', deadlineAt: f.context.deadlineAt, budget: beforeBudget, active: true, executionState: 'executing', repair: { phase: 'repair-executed' } });
    expect(f.holder.state.rows.spool).toHaveLength(0);
  });

  it('refuses reordered, repeated or substituted variants and out-of-policy numeric changes', async () => {
    const f = await fixture(); await expect(f.append(f.issue({ phase: 'variant-issued', variant: f.proof }))).rejects.toThrow();
    await f.append(f.issue({ phase: 'original-negative', negative: f.negative }));
    await expect(f.append(f.issue({ phase: 'variant-issued', variant: { ...f.proof, changes: [{ name: 'strength', value: 2 }] } }))).rejects.toThrow();
    await f.append(f.issue({ phase: 'variant-issued', variant: f.proof }));
    await expect(f.append(f.issue({ phase: 'repair-executed', variant: { ...f.proof, variantId: 'other' } }))).rejects.toThrow();
  });

  it('checks Stop and current revision inside the atomic mutation after verification awaits', async () => {
    const f = await fixture(); f.holder.beforeMutation = () => { f.holder.authorized = false; };
    await expect(f.append(f.issue({ phase: 'original-negative', negative: f.negative }))).rejects.toThrow();
    expect(f.holder.state.items[0]).not.toHaveProperty('repair');
  });

  it('records a decline once with original negative identity and no new deadline', async () => {
    const f = await fixture(); await f.append(f.issue({ phase: 'original-negative', negative: f.negative }));
    const declined = f.issue({ phase: 'declined', negative: f.negative, declineReason: 'unavailable', proposalReceipt: null });
    await f.append(declined); await expect(f.append(declined)).rejects.toThrow();
    expect(f.holder.state.items[0]!.deadlineAt).toBe(f.context.deadlineAt);
  });
});
