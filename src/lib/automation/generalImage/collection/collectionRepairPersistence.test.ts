import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { collectionAttemptBudget } from './collectionRepairBudget';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionRepairTrace } from './collectionProtocol';
import { digestGeneralImageCollectionRepairNegative } from './collectionRepairProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from './collectionSelectionProtocol';
import type { GeneralImageCollectionSamplePolicy, GeneralImageCollectionSelectionSettlement } from './collectionSelectionTypes';
import { createCollectionRepairPersistence } from './collectionRepairPersistence';
import type { GeneralImageCollectionRepairContext, GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from './collectionTypes';
import type { GeneralImageCollectionLease } from './collectionStoreTypes';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

const hash = (n: number) => n.toString(16).padStart(64, '0');
async function fixture(sampled = false, memberIndex = 1, chosenIndex = 0) {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint photo', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [{ name: 'strength', type: 'number' as const, min: 0, max: 1, default: 0.5 }], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [{ name: 'strength', value: 0.5 }], referenceBindings: [] }; const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  let manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [0, 1].map(index => ({ memberId: `member-${index}`, index, kind: 'image' as const, source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 10), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation: structuredClone(invocation), invocationDigest })),
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition }, goal: 'Tint photos', visualRequirements: [{ id: 'look', text: 'Color changes' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 10_000_000, imageMicros: 0, totalMicros: 10_000_000 }, canaryPolicy: { kind: 'first-eligible' }, numericRepair: { version: 'general-image-collection-numeric-repair-v1', numericParameters: ['strength'] } };
  if (sampled) {
    const members = manifest.members.flatMap(member => member.kind === 'image' ? [member] : []);
    const sheet = { version: 'general-image-cohort-contact-sheet-v1' as const, width: 1152, height: 320, pngSha256: hash(90),
      cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: member.source.width,
        sourceHeight: member.source.height, x: index * 384, y: 0, width: 384, height: 320 })) };
    const policy: GeneralImageCollectionSamplePolicy = { kind: 'sample-trial', version: 'general-image-collection-sample-trial-v1',
      recipeVersion: 'general-image-collection-metadata-strata-v1', memberIds: members.map(member => member.memberId), sheet,
      sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: manifest.routingPolicy.policyId,
      model: manifest.routingPolicy.routine.model, modelCeilingMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall };
    manifest = { ...manifest, canaryPolicy: policy };
  }
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest); const member = manifest.members[memberIndex]!; if (member.kind !== 'image') throw new Error('image');
  const deadlineAt = Date.now() + 60_000; const context: GeneralImageCollectionRepairContext = { collectionBinding: { collectionId: 'collection', manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: member.memberId, attemptId: 'attempt' }, taskId: 'task', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest, deadlineAt };
  let parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member-0', 'member-1'], canaryMemberId: 'member-0', continued: true, stopped: false };
  if (manifest.canaryPolicy.kind === 'sample-trial') {
    const policy = manifest.canaryPolicy;
    const settlement: GeneralImageCollectionSelectionSettlement = { schema: policy.version, collectionId: manifest.collectionId, manifestDigest,
      ledgerId: parent.ledgerId, admissionId: parent.admissionId, executionEpoch: parent.executionEpoch, selectionId: 'selection',
      selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy), sheetDigest: policy.sheetDigest,
      inputDigest: await digestGeneralImageCollectionSelectionInput(manifest), routingPolicyId: policy.routingPolicyId, model: policy.model,
      reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex,
      chosenMemberId: policy.memberIds[chosenIndex]!, selectionKind: 'model-choice', fallbackReason: null, decisionDigest: hash(91),
      reason: 'Selected from the bounded sample', modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId,
        route: 'routine', model: policy.model, reservedMicros: policy.modelCeilingMicros,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
    parent = { ...parent, canaryMemberId: settlement.chosenMemberId, selection: { state: 'selected', settlement },
      retained: { modelMicros: policy.modelCeilingMicros, imageMicros: 0, totalMicros: policy.modelCeilingMicros } };
  }
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, parentReceipt: parent,
    ...(parent.selection?.state === 'selected' ? { selection: { status: 'selected' as const, selectionId: parent.selection.settlement.selectionId } } : {}),
    retainedBudget: parent.retained, ledgerRevision: 2, balanceRevision: 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0 };
  const budget = collectionAttemptBudget(manifest, false);
  const item: StoredCollectionItem = { memberId: member.memberId, index: memberIndex, name: 'photo.png', revision: 1, executionState: 'executing', deliveryState: 'not-ready', sourceRequired: false, attemptId: 'attempt', taskId: 'task', deadlineAt, reason: null, deliveryIntent: null, active: true, reservedBytes: 1000, metadataHoldBytes: 65536, budget,
    admission: { ...context.collectionBinding, taskId: 'task', ledgerId: 'ledger', ledgerRevision: 2, sourceIdentity: member.source, methodContentDigest: manifest.method.contentDigest, invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), budgets: budget, deadlineAt, isCanary: false },
    terminal: null, attempts: [{ attemptId: 'attempt', taskId: 'task', executionEpoch: 1, dispatch: 'dispatched', outcome: 'executing', ledgerRevision: 2 }], deliveryHistory: [], leaseEpoch: 'lease', sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null };
  const holder = { state: { header, items: [item], rows: { headers: [], items: [], sources: [], spool: [] } } as CollectionStoreState, authorized: true, beforeMutation: null as (() => void) | null };
  const ports: CollectionStoreInternals = { load: async () => holder.state, isCurrent: async () => true, async mutate(_fence, work) { holder.beforeMutation?.(); const change = work(holder.state); holder.state = { ...holder.state, header: { ...(change.header ?? holder.state.header), revision: holder.state.header.revision + 1 }, items: change.items ?? holder.state.items }; return change.result(holder.state); } };
  const api = createCollectionRepairPersistence(ports, () => 'lease'); const lease = {} as GeneralImageCollectionLease;
  const negative = { candidatePixelDigest: hash(20), reviewReceiptId: hash(21), verdict: 'reject' as const, summary: 'Too cool', issues: ['Needs warmth'], metRequirementIds: [], unmetRequirementIds: ['look'] };
  const proof = { schema: 'general-image-collection-numeric-repair-v1' as const, variantId: 'variant', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest,
    variantInvocationDigest: await digestGeneralImageMethodInvocation({ parameters: [{ name: 'strength', value: 0.8 }], referenceBindings: [] }), negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(negative), changes: [{ name: 'strength', value: 0.8 }],
    proposalReceipt: { taskId: 'task', intentEpoch: 0, policyId: manifest.routingPolicy.policyId, route: 'routine' as const, model: manifest.routingPolicy.routine.model, reservedMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, deadlineAt };
  const append = (trace: GeneralImageCollectionRepairTrace) => api.recordRepairTrace({ fence, memberId: member.memberId, expectedRevision: holder.state.items[0]!.revision, trace, stillAuthorized: () => holder.authorized }, lease);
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

  it('allows the unchosen first member to repair and refuses the actual chosen second member', async () => {
    const unchosen = await fixture(true, 0, 1);
    const negative = unchosen.issue({ phase: 'original-negative', negative: unchosen.negative });
    await expect(unchosen.append({ ...negative })).rejects.toThrow();
    await unchosen.append(negative);
    await unchosen.append(unchosen.issue({ phase: 'variant-issued', variant: unchosen.proof }));
    await unchosen.append(unchosen.issue({ phase: 'repair-executed', variant: unchosen.proof }));
    expect(unchosen.holder.state.items[0]!.repair?.phase).toBe('repair-executed');
    const chosen = await fixture(true, 1, 1);
    await expect(chosen.append(chosen.issue({ phase: 'original-negative', negative: chosen.negative }))).rejects.toThrow();
  });

  it('cannot use pending or blocked sample history to enter a live repair phase', async () => {
    for (const phase of ['pending', 'blocked'] as const) {
      const f = await fixture(true, 0, 1); const parent = f.holder.state.header.parentReceipt!;
      if (parent.selection?.state !== 'selected') throw new Error('A selected fixture is required.');
      const settled = parent.selection.settlement;
      const selection = phase === 'pending' ? { state: 'pending' as const } : { state: 'blocked' as const, reason: 'transport-uncertain' as const,
        reservation: { selectionId: settled.selectionId, selectionPolicyDigest: settled.selectionPolicyDigest, sheetDigest: settled.sheetDigest,
          inputDigest: settled.inputDigest, reservedMicros: settled.reservedMicros, retainedMicros: settled.retainedMicros,
          dispatch: 'unknown' as const, modelReceipt: null, decisionDigest: null } };
      f.holder.state = { ...f.holder.state, header: { ...f.holder.state.header, parentReceipt: { ...parent,
        canaryMemberId: null, authorizedMemberIds: [], continued: false, selection } } };
      await expect(f.append(f.issue({ phase: 'original-negative', negative: f.negative }))).rejects.toThrow();
      expect(f.holder.state.items[0]).not.toHaveProperty('repair');
    }
  });

  it('rechecks local interruption after asynchronous proof verification', async () => {
    const f = await fixture(true, 0, 1);
    await f.append(f.issue({ phase: 'original-negative', negative: f.negative }));
    f.holder.beforeMutation = () => {
      f.holder.state = { ...f.holder.state, header: { ...f.holder.state.header,
        selection: { status: 'blocked', reason: 'interrupted', reservation: null } } };
    };
    await expect(f.append(f.issue({ phase: 'variant-issued', variant: f.proof }))).rejects.toThrow();
    expect(f.holder.state.items[0]!.repair?.phase).toBe('original-negative');
  });

  it('refuses a worker-selected history proof when the local selection remains interrupted', async () => {
    const f = await fixture(true, 0, 1);
    f.holder.state = { ...f.holder.state, header: { ...f.holder.state.header,
      selection: { status: 'blocked', reason: 'interrupted', reservation: null } } };
    await expect(f.append(f.issue({ phase: 'original-negative', negative: f.negative }))).rejects.toThrow();
    expect(f.holder.state.items[0]).not.toHaveProperty('repair');
  });
});
