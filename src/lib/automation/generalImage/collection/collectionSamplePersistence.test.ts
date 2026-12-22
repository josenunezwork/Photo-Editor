import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { digestGeneralImageCollectionManifest, issueGeneralImageCollectionReceipt, issueGeneralImageCollectionSelectionResult, isIssuedGeneralImageCollectionReceipt } from './collectionProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from './collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
  type GeneralImageCollectionSamplePolicy, type GeneralImageCollectionSelectionSettlement } from './collectionSelectionTypes';
import type { GeneralImageCollectionSelectionLocalReservation } from './collectionSampleStorage';
import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from './collectionTypes';
import type { GeneralImageCollectionLease } from './collectionStoreTypes';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';
import { collectionHeldBudget } from './collectionAccounting';
import { createCollectionExecutionPorts } from './collectionExecutionPorts';
import { createCollectionSamplePersistence } from './collectionSamplePersistence';
import { collectionSampleSelectionHold, collectionSelectionMetadataBytes, GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES, parseStoredCollectionSelection, selectionMetadataHold, validateStoredCollectionSelection, verifyStoredCollectionSelection, type GeneralImageCollectionStoredSelection } from './collectionSampleStorage';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN, digestGeneralImageCollectionSampleDecision, parseGeneralImageCollectionSampleSheet } from './collectionSampleSelectionProtocol';
import type { GeneralImageCollectionSampleDecision, GeneralImageCollectionSampleSheet } from './collectionSampleSelectionTypes';

const hash = (value: number): string => value.toString(16).padStart(64, '0');

async function fixture() {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present',
    excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const members = [0, 1].map(index => ({ memberId: `member-${index}`, index, kind: 'image' as const,
    invocation: { parameters: [], referenceBindings: [] }, invocationDigest,
    source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 3), width: 1, height: 1, encodedBytes: 4,
      decodeRevision: 'general-image-raster-decode-v1' as const } }));
  const sheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: hash(5),
    cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: 1, sourceHeight: 1,
      x: index * 384, y: 0, width: 384, height: 320 })) };
  const policy: GeneralImageCollectionSamplePolicy = { kind: 'sample-trial', version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
    recipeVersion: GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, memberIds: members.map(member => member.memberId), sheet,
    sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
    model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members,
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null,
      definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photos', visualRequirements: [{ id: 'tint', text: 'Visible tint' }],
    sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
    budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: policy };
  const pending: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest: await digestGeneralImageCollectionManifest(manifest),
    ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 },
    authorizedMemberIds: [], canaryMemberId: null, continued: false, stopped: false, selection: { state: 'pending' } };
  const reservation: GeneralImageCollectionSelectionLocalReservation = { admissionId: pending.admissionId, executionEpoch: pending.executionEpoch,
    ledgerRevisionFloor: pending.ledgerRevision, reservedMicros: policy.modelCeilingMicros, selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy),
    sheetDigest: policy.sheetDigest, inputDigest: await digestGeneralImageCollectionSelectionInput(manifest) };
  const settlement: GeneralImageCollectionSelectionSettlement = { schema: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
    collectionId: pending.collectionId, manifestDigest: pending.manifestDigest, ledgerId: pending.ledgerId, admissionId: pending.admissionId,
    executionEpoch: pending.executionEpoch, selectionId: 'selection', selectionPolicyDigest: reservation.selectionPolicyDigest,
    sheetDigest: policy.sheetDigest, inputDigest: reservation.inputDigest, routingPolicyId: policy.routingPolicyId, model: policy.model,
    reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex: 1, chosenMemberId: 'member-1',
    selectionKind: 'model-choice', fallbackReason: null, decisionDigest: hash(6), reason: 'The second sample is useful for the trial',
    modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine', model: policy.model,
      reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
  const selected: GeneralImageCollectionReceipt = { ...pending, ledgerRevision: 3, retained: { modelMicros: policy.modelCeilingMicros, imageMicros: 0,
    totalMicros: policy.modelCeilingMicros }, canaryMemberId: settlement.chosenMemberId, authorizedMemberIds: policy.memberIds,
  selection: { state: 'selected', settlement } };
  const blocked = (retainedMicros = policy.modelCeilingMicros, notDispatched = false): GeneralImageCollectionReceipt => ({ ...pending,
    ledgerRevision: 3, stopped: true, retained: { modelMicros: retainedMicros, imageMicros: 0, totalMicros: retainedMicros },
    selection: { state: 'blocked', reason: 'transport-uncertain', reservation: { selectionId: 'selection', selectionPolicyDigest: reservation.selectionPolicyDigest,
      sheetDigest: policy.sheetDigest, inputDigest: reservation.inputDigest, reservedMicros: notDispatched ? 0 : policy.modelCeilingMicros,
      retainedMicros, dispatch: notDispatched ? 'not-dispatched' : 'unknown', modelReceipt: null, decisionDigest: null } } });
  return { manifest, policy, pending, reservation, selected, settlement, blocked };
}

async function harness() {
  const f = await fixture();
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest: f.manifest, manifestDigest: f.pending.manifestDigest, createdAt: 1, stopped: false, selection: { status: 'pending' }, parentReceipt: f.pending, retainedBudget: f.pending.retained, ledgerRevision: 1, balanceRevision: 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0 };
  const zero = { modelMicros: 0, imageMicros: 0, totalMicros: 0 };
  const items: StoredCollectionItem[] = f.manifest.members.map(member => ({ memberId: member.memberId, index: member.index, name: `${member.memberId}.png`, revision: 1, executionState: 'unattempted', deliveryState: 'not-ready', sourceRequired: true,
    attemptId: null, taskId: null, deadlineAt: null, reason: null, deliveryIntent: null, active: false, reservedBytes: 0, metadataHoldBytes: 0, budget: zero, admission: null, terminal: null, attempts: [], deliveryHistory: [], leaseEpoch: null, sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null }));
  const holder = { state: { header, items, rows: { headers: [], items: [], sources: [], spool: [] } } as CollectionStoreState, authorized: true, beforeMutation: null as (() => void) | null };
  const ports: CollectionStoreInternals = { load: async () => holder.state, isCurrent: async () => true, async mutate(_fence, work) { holder.beforeMutation?.(); const change = work(holder.state); holder.state = { ...holder.state, header: { ...(change.header ?? holder.state.header), revision: holder.state.header.revision + 1 }, items: holder.state.items.map(item => change.items?.find(next => next.memberId === item.memberId) ?? item) }; return change.result(holder.state); } };
  const lease = {} as GeneralImageCollectionLease; const sample = createCollectionSamplePersistence(ports, () => 'lease'); const execution = createCollectionExecutionPorts(ports, () => 'lease', async () => null);
  const write = () => ({ fence: holder.state.header.fence, expectedRevision: holder.state.header.revision, stillAuthorized: () => holder.authorized });
  const reserve = () => sample.reserveSampleSelection(write(), lease);
  const record = (result: GeneralImageCollectionReceipt) => sample.recordSampleSelection({ ...write(), result }, lease);
  return { ...f, holder, lease, sample, execution, write, reserve, record };
}

describe('one-shot collection sample persistence', () => {
  it('records a genuine routine parent hold before dispatch and bars every child while pending or reserved', async () => {
    const f = await harness(); expect(collectionHeldBudget(f.holder.state).modelMicros).toBe(0);
    const member = f.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
    const stage = () => f.execution.reserveStage({ fence: f.holder.state.header.fence, memberId: member.memberId, expectedRevision: 1, sourceIdentity: member.source, stillAuthorized: () => true }, f.lease);
    await expect(stage()).rejects.toThrow(); await f.reserve();
    expect(collectionHeldBudget(f.holder.state)).toEqual({ modelMicros: f.policy.modelCeilingMicros, imageMicros: 0, totalMicros: f.policy.modelCeilingMicros });
    await expect(stage()).rejects.toThrow(); await expect(f.reserve()).rejects.toThrow(); expect(f.holder.state.rows.spool).toHaveLength(0);
  });

  it('requires original issued settlement and persists the actual chosen member before child admission without double hold', async () => {
    const f = await harness(); await f.reserve(); await expect(f.record(f.selected)).rejects.toThrow();
    const issued = issueGeneralImageCollectionSelectionResult(f.selected)!; const saved = await f.record(issued);
    expect(saved.selection).toEqual({ status: 'selected', selectionId: 'selection' }); expect(saved.parentReceipt!.canaryMemberId).toBe('member-1');
    expect(saved.heldBudget).toEqual(f.selected.retained); await expect(f.record(issued)).rejects.toThrow();
  });

  it('refuses exact sheet, policy, input or parent substitutions and checks authorization inside the mutation', async () => {
    for (const field of ['sheetDigest', 'inputDigest', 'selectionPolicyDigest'] as const) {
      const f = await harness(); await f.reserve(); const changed = issueGeneralImageCollectionSelectionResult({ ...f.selected, selection: { state: 'selected', settlement: { ...f.settlement, [field]: hash(99) } } })!;
      await expect(f.record(changed)).rejects.toThrow(); expect(f.holder.state.header.selection!.status).toBe('reserved');
    }
    const f = await harness(); await f.reserve(); f.holder.beforeMutation = () => { f.holder.authorized = false; };
    await expect(f.record(issueGeneralImageCollectionSelectionResult(f.selected)!)).rejects.toThrow();
  });

  it('blocks uncertain decisions and retains observed overages in full without reopening selection', async () => {
    const f = await harness(); await f.reserve(); const over = f.manifest.budgets.modelMicros + 1;
    const result = issueGeneralImageCollectionSelectionResult(f.blocked(over))!; const saved = await f.record(result);
    expect(saved.stopped).toBe(true); expect(saved.selection).toMatchObject({ status: 'blocked', reason: 'worker-blocked', reservation: null });
    expect(saved.retainedBudget.modelMicros).toBe(over); expect(saved.heldBudget.modelMicros).toBe(over); await expect(f.reserve()).rejects.toThrow();
  });

  it('releases only conclusively never-dispatched selection capacity while keeping the job blocked', async () => {
    const f = await harness(); await f.reserve();
    const saved = await f.record(issueGeneralImageCollectionSelectionResult(f.blocked(0, true))!);
    expect(saved.heldBudget.modelMicros).toBe(0); expect(saved.selection!.status).toBe('blocked'); expect(saved.stopped).toBe(true);
    await expect(f.reserve()).rejects.toThrow();
  });

  it('revokes before reservation while preserving the real pending worker receipt', async () => {
    const f = await harness(); const before = JSON.stringify(f.holder.state.header.parentReceipt);
    const stopped = await f.execution.stop(f.holder.state.header.fence, f.lease);
    expect(stopped.fence.generation).toBe(2); expect(stopped.selection).toEqual({ status: 'blocked', reason: 'interrupted', reservation: null });
    expect(stopped.heldBudget.modelMicros).toBe(0); expect(JSON.stringify(stopped.parentReceipt)).toBe(before);
    expect(stopped.parentReceipt!.stopped).toBe(false); await expect(f.reserve()).rejects.toThrow();
  });

  it('never rewrites worker-issued blocked uncertainty as never-dispatched or reduces prior retention', async () => {
    const f = await harness(); await f.reserve();
    await f.record(issueGeneralImageCollectionSelectionResult(f.blocked())!);
    const unsent = issueGeneralImageCollectionReceipt({ ...f.blocked(0, true), ledgerRevision: 5 })!;
    await expect(f.execution.recordParentReceipt({ ...f.write(), receipt: unsent }, f.lease)).rejects.toThrow();
    expect(f.holder.state.header.retainedBudget.modelMicros).toBe(f.policy.modelCeilingMicros);
    const over = issueGeneralImageCollectionReceipt({ ...f.blocked(f.policy.modelCeilingMicros + 9), ledgerRevision: 5 })!;
    await f.execution.recordParentReceipt({ ...f.write(), receipt: over }, f.lease);
    const lower = issueGeneralImageCollectionReceipt({ ...f.blocked(), ledgerRevision: 6 })!;
    await expect(f.execution.recordParentReceipt({ ...f.write(), receipt: lower }, f.lease)).rejects.toThrow();
    expect(f.holder.state.header.retainedBudget.modelMicros).toBe(f.policy.modelCeilingMicros + 9);
  });

  it('preserves previously observed and model receipt costs on later stopped acknowledgements', async () => {
    const f = await harness(); await f.reserve(); const amount = f.policy.modelCeilingMicros + 9;
    const base = f.blocked(amount); if (base.selection?.state !== 'blocked') throw new Error('blocked');
    const overReceipt = { ...f.settlement.modelReceipt, usage: { ...f.settlement.modelReceipt.usage!, estimatedCostMicros: amount } };
    expect(issueGeneralImageCollectionSelectionResult({ ...base, selection: { ...base.selection, reservation: { ...base.selection.reservation, dispatch: 'dispatched', observedCostMicros: amount, modelReceipt: overReceipt } } })).toBeNull();
    const receipt = { ...f.settlement.modelReceipt, usage: { ...f.settlement.modelReceipt.usage!, estimatedCostMicros: f.policy.modelCeilingMicros } };
    const known = issueGeneralImageCollectionSelectionResult({ ...base, selection: { ...base.selection, reservation: { ...base.selection.reservation, dispatch: 'dispatched', observedCostMicros: amount, modelReceipt: receipt } } })!;
    await f.record(known);
    if (known.selection?.state !== 'blocked') throw new Error('blocked');
    const { observedCostMicros: _observed, ...withoutObserved } = known.selection.reservation;
    for (const reservation of [withoutObserved, { ...known.selection.reservation, modelReceipt: null }]) {
      const lost = issueGeneralImageCollectionReceipt({ ...known, ledgerRevision: 5, selection: { ...known.selection, reservation } })!;
      await expect(f.execution.recordParentReceipt({ ...f.write(), receipt: lost }, f.lease)).rejects.toThrow();
    }
    expect(f.holder.state.header.retainedBudget.modelMicros).toBe(amount);
  });

  it('keeps an interrupted routine hold across Stop and refuses Resume before a conclusive locally selected trial', async () => {
    const f = await harness(); await f.reserve(); await f.execution.stop(f.holder.state.header.fence, f.lease);
    expect(f.holder.state.header.selection).toMatchObject({ status: 'blocked', reason: 'interrupted' });
    expect(collectionHeldBudget(f.holder.state).modelMicros).toBe(f.policy.modelCeilingMicros);
    const resumed = issueGeneralImageCollectionReceipt({ ...f.selected, admissionId: 'renewed', executionEpoch: 2, ledgerRevision: 10 })!;
    await expect(f.execution.recordParentReceipt({ ...f.write(), receipt: resumed }, f.lease)).rejects.toThrow();
  });

  it('records late stopped worker choice only as history and actual accounting, clearing its local hold exactly once', async () => {
    const f = await harness(); await f.reserve(); await f.execution.stop(f.holder.state.header.fence, f.lease);
    const late = issueGeneralImageCollectionReceipt({ ...f.selected, stopped: true })!;
    const first = await f.execution.recordParentReceipt({ ...f.write(), receipt: late }, f.lease);
    expect(first.selection).toEqual({ status: 'blocked', reason: 'interrupted', reservation: null }); expect(first.stopped).toBe(true);
    expect(first.parentReceipt!.selection!.state).toBe('selected'); expect(first.heldBudget).toEqual(late.retained);
    const again = await f.execution.recordParentReceipt({ ...f.write(), receipt: late }, f.lease); expect(again.heldBudget).toEqual(late.retained);
    await expect(f.record(issueGeneralImageCollectionSelectionResult(f.selected)!)).rejects.toThrow();
  });

  it('preserves the exact chosen settlement through Resume and refuses a substituted choice', async () => {
    const f = await harness(); await f.reserve(); await f.record(issueGeneralImageCollectionSelectionResult(f.selected)!); await f.execution.stop(f.holder.state.header.fence, f.lease);
    const changed = issueGeneralImageCollectionReceipt({ ...f.selected, admissionId: 'renewed', executionEpoch: 2, ledgerRevision: 10, canaryMemberId: 'member-0', selection: { state: 'selected', settlement: { ...f.settlement, chosenIndex: 0, chosenMemberId: 'member-0' } } })!;
    await expect(f.execution.recordParentReceipt({ ...f.write(), receipt: changed }, f.lease)).rejects.toThrow();
    const renewed = issueGeneralImageCollectionReceipt({ ...f.selected, admissionId: 'renewed', executionEpoch: 2, ledgerRevision: 10 })!;
    const saved = await f.execution.recordParentReceipt({ ...f.write(), receipt: renewed }, f.lease); expect(saved.parentReceipt!.canaryMemberId).toBe('member-1');
  });
});

describe('collectionSampleStorage', () => {
  const hash = (value: number): string => value.toString(16).padStart(64, '0');

  async function fixture() {
    const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present',
      excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
    const invocation = { parameters: [], referenceBindings: [] };
    const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const members = [0, 1].map(index => ({ memberId: `member-${index}`, index, kind: 'image' as const,
      invocation: { parameters: [], referenceBindings: [] }, invocationDigest,
      source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 3), width: 1, height: 1, encodedBytes: 4,
        decodeRevision: 'general-image-raster-decode-v1' as const } }));
    const sheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: hash(5),
      cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: 1, sourceHeight: 1,
        x: index * 384, y: 0, width: 384, height: 320 })) };
    const policy: GeneralImageCollectionSamplePolicy = { kind: 'sample-trial', version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
      recipeVersion: GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, memberIds: members.map(member => member.memberId), sheet,
      sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall };
    const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members,
      method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null,
        definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photos', visualRequirements: [{ id: 'tint', text: 'Visible tint' }],
      sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
      budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: policy };
    const pending: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest: await digestGeneralImageCollectionManifest(manifest),
      ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 },
      authorizedMemberIds: [], canaryMemberId: null, continued: false, stopped: false, selection: { state: 'pending' } };
    const reservation: GeneralImageCollectionSelectionLocalReservation = { admissionId: pending.admissionId, executionEpoch: pending.executionEpoch,
      ledgerRevisionFloor: pending.ledgerRevision, reservedMicros: policy.modelCeilingMicros, selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy),
      sheetDigest: policy.sheetDigest, inputDigest: await digestGeneralImageCollectionSelectionInput(manifest) };
    const settlement: GeneralImageCollectionSelectionSettlement = { schema: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
      collectionId: pending.collectionId, manifestDigest: pending.manifestDigest, ledgerId: pending.ledgerId, admissionId: pending.admissionId,
      executionEpoch: pending.executionEpoch, selectionId: 'selection', selectionPolicyDigest: reservation.selectionPolicyDigest,
      sheetDigest: policy.sheetDigest, inputDigest: reservation.inputDigest, routingPolicyId: policy.routingPolicyId, model: policy.model,
      reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex: 1, chosenMemberId: 'member-1',
      selectionKind: 'model-choice', fallbackReason: null, decisionDigest: hash(6), reason: 'The second sample is useful for the trial',
      modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine', model: policy.model,
        reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
    const selected: GeneralImageCollectionReceipt = { ...pending, ledgerRevision: 3, retained: { modelMicros: policy.modelCeilingMicros, imageMicros: 0,
      totalMicros: policy.modelCeilingMicros }, canaryMemberId: settlement.chosenMemberId, authorizedMemberIds: policy.memberIds,
    selection: { state: 'selected', settlement } };
    const blocked = (retainedMicros = policy.modelCeilingMicros, notDispatched = false): GeneralImageCollectionReceipt => ({ ...pending,
      ledgerRevision: 3, stopped: true, retained: { modelMicros: retainedMicros, imageMicros: 0, totalMicros: retainedMicros },
      selection: { state: 'blocked', reason: 'transport-uncertain', reservation: { selectionId: 'selection', selectionPolicyDigest: reservation.selectionPolicyDigest,
        sheetDigest: policy.sheetDigest, inputDigest: reservation.inputDigest, reservedMicros: notDispatched ? 0 : policy.modelCeilingMicros,
        retainedMicros, dispatch: notDispatched ? 'not-dispatched' : 'unknown', modelReceipt: null, decisionDigest: null } } });
    return { manifest, policy, pending, reservation, selected, settlement, blocked };
  }

  describe('compact collection sample history and local holds', () => {
    it('retains only bounded inert markers and does not inject sample fields into first-eligible history', async () => {
      const f = await fixture();
      const original = JSON.stringify(f.manifest);
      expect(parseStoredCollectionSelection({ status: 'pending' }, f.manifest, null)).toEqual({ status: 'pending' });
      expect(selectionMetadataHold({ status: 'pending' })).toBe(8192);
      const marker = parseStoredCollectionSelection({ status: 'selected', selectionId: 'selection' }, f.manifest, f.selected)!;
      expect(Object.keys(marker)).toEqual(['status', 'selectionId']);
      expect(Object.isFrozen(marker)).toBe(true);
      expect(isIssuedGeneralImageCollectionReceipt(f.selected)).toBe(false);
      expect(JSON.stringify(f.manifest)).toBe(original);
      const legacy: GeneralImageCollectionManifest = { ...f.manifest, canaryPolicy: { kind: 'first-eligible' } };
      const legacyBytes = JSON.stringify(legacy);
      expect(await verifyStoredCollectionSelection(legacy, undefined, null)).toBe(true);
      expect(parseStoredCollectionSelection({ status: 'pending' }, legacy, null)).toBeNull();
      expect(JSON.stringify(legacy)).toBe(legacyBytes);
    });

    it('reserves the full routine model and combined ceiling once without manufacturing image charges', async () => {
      const f = await fixture();
      const record = parseStoredCollectionSelection({ status: 'reserved', reservation: f.reservation }, f.manifest, f.pending)!;
      expect(collectionSampleSelectionHold(record)).toEqual({ modelMicros: f.policy.modelCeilingMicros, imageMicros: 0, totalMicros: f.policy.modelCeilingMicros });
      expect(selectionMetadataHold(record)).toBe(8192);
      expect(await verifyStoredCollectionSelection(f.manifest, record, f.pending)).toBe(true);
      expect(parseStoredCollectionSelection({ status: 'reserved', reservation: { ...f.reservation, reservedMicros: 0 } }, f.manifest, f.pending)).toBeNull();
      expect(parseStoredCollectionSelection({ status: 'reserved', reservation: f.reservation }, f.manifest, null)).toBeNull();
    });

    it('retains an interrupted unknown hold across Stop, parent revision and execution-epoch changes', async () => {
      const f = await fixture();
      const unknown = { status: 'blocked' as const, reason: 'interrupted' as const, reservation: f.reservation };
      for (const parent of [{ ...f.pending, stopped: true }, { ...f.pending, stopped: true, ledgerRevision: 20 },
        { ...f.pending, stopped: true, ledgerRevision: 20, executionEpoch: 2, admissionId: 'renewed-admission' }]) {
        const record = parseStoredCollectionSelection(unknown, f.manifest, parent)!;
        expect(record).not.toBeNull();
        expect(collectionSampleSelectionHold(record).modelMicros).toBe(f.policy.modelCeilingMicros);
        expect(selectionMetadataHold(record)).toBe(GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES);
      }
    });

    it('accounts selected and worker-blocked proof through the parent aggregate without adding another local hold', async () => {
      const f = await fixture();
      const selected = parseStoredCollectionSelection({ status: 'selected', selectionId: 'selection' }, f.manifest, f.selected)!;
      const blocked = parseStoredCollectionSelection({ status: 'blocked', reason: 'worker-blocked', reservation: null }, f.manifest, f.blocked())!;
      expect(await verifyStoredCollectionSelection(f.manifest, selected, f.selected)).toBe(true);
      for (const record of [selected, blocked]) {
        expect(record).not.toBeNull(); expect(collectionSampleSelectionHold(record).totalMicros).toBe(0); expect(selectionMetadataHold(record)).toBe(0);
      }
      expect(f.selected.retained.modelMicros + collectionSampleSelectionHold(selected).modelMicros).toBe(f.policy.modelCeilingMicros);
      expect(parseStoredCollectionSelection({ status: 'blocked', reason: 'worker-blocked', reservation: null }, f.manifest, f.pending)).toBeNull();
      expect(parseStoredCollectionSelection({ status: 'selected', selectionId: 'selection' }, f.manifest, f.pending)).toBeNull();
      expect(parseStoredCollectionSelection({ status: 'reserved', reservation: f.reservation }, f.manifest, f.selected)).toBeNull();
    });

    it('preserves over-budget worker accounting and accepts proven zero not-dispatched history', async () => {
      const f = await fixture();
      const record: GeneralImageCollectionStoredSelection = { status: 'blocked', reason: 'worker-blocked', reservation: null };
      const overage = f.blocked(2_000_000_000);
      expect(parseStoredCollectionSelection(record, f.manifest, overage)).toEqual(record);
      expect(await verifyStoredCollectionSelection(f.manifest, record, overage)).toBe(true);
      expect(overage.retained.totalMicros).toBe(2_000_000_000);
      expect(collectionSampleSelectionHold(record).totalMicros).toBe(0);
      expect(parseStoredCollectionSelection(record, f.manifest, f.blocked(0, true))).toEqual(record);
      expect(await verifyStoredCollectionSelection(f.manifest, record, f.blocked(0, true))).toBe(true);
    });

    it('keeps the original chosen member across renewed epochs and retains a late selected acknowledgement as blocked stopped history', async () => {
      const f = await fixture();
      const renewed = { ...f.selected, executionEpoch: 2, admissionId: 'renewed-admission', ledgerRevision: 10 };
      expect(parseStoredCollectionSelection({ status: 'selected', selectionId: 'selection' }, f.manifest, renewed)).not.toBeNull();
      expect(await verifyStoredCollectionSelection(f.manifest, { status: 'selected', selectionId: 'selection' }, renewed)).toBe(true);
      const blocked: GeneralImageCollectionStoredSelection = { status: 'blocked', reason: 'interrupted', reservation: null };
      expect(parseStoredCollectionSelection(blocked, f.manifest, f.selected)).toBeNull();
      const stopped = { ...f.selected, stopped: true };
      expect(parseStoredCollectionSelection(blocked, f.manifest, stopped)).toEqual(blocked);
      expect(await verifyStoredCollectionSelection(f.manifest, blocked, stopped)).toBe(true);
      expect(collectionSampleSelectionHold(blocked).totalMicros).toBe(0);
      expect(blocked.status).toBe('blocked');
      expect(parseStoredCollectionSelection(blocked, f.manifest, null)).toEqual(blocked);
      expect(await verifyStoredCollectionSelection(f.manifest, blocked, null)).toBe(true);
      expect(parseStoredCollectionSelection(blocked, f.manifest, { ...f.pending, stopped: true })).toEqual(blocked);
      expect(await verifyStoredCollectionSelection(f.manifest, blocked, { ...f.pending, stopped: true })).toBe(true);
      expect(parseStoredCollectionSelection(blocked, f.manifest, f.blocked())).toEqual(blocked);
      expect(parseStoredCollectionSelection(blocked, f.manifest, f.pending)).toEqual(blocked);
    });

    it('retains a real unstopped pending receipt when local Stop precedes the selection reservation', async () => {
      const f = await fixture();
      const before = JSON.stringify(f.pending);
      const blocked: GeneralImageCollectionStoredSelection = { status: 'blocked', reason: 'interrupted', reservation: null };
      expect(validateStoredCollectionSelection(blocked, f.manifest, f.pending)).toBe(true);
      expect(parseStoredCollectionSelection(blocked, f.manifest, f.pending)).toEqual(blocked);
      expect(await verifyStoredCollectionSelection(f.manifest, blocked, f.pending)).toBe(true);
      expect(collectionSampleSelectionHold(blocked)).toEqual({ modelMicros: 0, imageMicros: 0, totalMicros: 0 });
      expect(selectionMetadataHold(blocked)).toBe(0);
      expect(f.pending.stopped).toBe(false);
      expect(JSON.stringify(f.pending)).toBe(before);
      expect(parseStoredCollectionSelection(blocked, f.manifest, f.selected)).toBeNull();
      expect(parseStoredCollectionSelection(blocked, f.manifest, { ...f.blocked(), stopped: false })).toBeNull();
    });

    it('rejects source, sheet, chosen-member, routing and local reservation substitution', async () => {
      const f = await fixture();
      for (const patch of [{ admissionId: 'other-admission' }, { executionEpoch: 2 }, { ledgerRevisionFloor: 2 }, { reservedMicros: 1 }, { sheetDigest: hash(99) }]) {
        expect(parseStoredCollectionSelection({ status: 'reserved', reservation: { ...f.reservation, ...patch } }, f.manifest, f.pending)).toBeNull();
      }
      for (const patch of [{ chosenMemberId: 'member-0' }, { sheetDigest: hash(99) }, { model: 'other-model' }, { routingPolicyId: hash(99) }]) {
        const parent = { ...f.selected, selection: { state: 'selected' as const, settlement: { ...f.settlement, ...patch } } };
        expect(parseStoredCollectionSelection({ status: 'selected', selectionId: 'selection' }, f.manifest, parent)).toBeNull();
      }
      for (const patch of [{ selectionPolicyDigest: hash(99) }, { inputDigest: hash(99) }]) {
        expect(await verifyStoredCollectionSelection(f.manifest, { status: 'reserved', reservation: { ...f.reservation, ...patch } }, f.pending)).toBe(false);
      }
      const changed = { ...f.manifest, members: f.manifest.members.map((member, index) => member.kind === 'image' && index === 1
        ? { ...member, source: { ...member.source, sourcePixelDigest: hash(99) } } : member) };
      expect(await verifyStoredCollectionSelection(changed, { status: 'reserved', reservation: f.reservation }, f.pending)).toBe(false);
    });

    it('rejects extra fields, accessors and pixel payloads without reading their getters', async () => {
      const f = await fixture(); let calls = 0;
      const accessor = Object.defineProperty({ status: 'reserved' }, 'reservation', { enumerable: true, get() { calls++; return f.reservation; } });
      expect(parseStoredCollectionSelection(accessor, f.manifest, f.pending)).toBeNull();
      expect(calls).toBe(0);
      for (const extra of [{ sheetPngBase64: 'AAAA' }, { png: new Uint8Array([1]) }, { receipt: f.selected }, { capability: {} }]) {
        expect(validateStoredCollectionSelection({ status: 'pending', ...extra }, f.manifest, f.pending)).toBe(false);
      }
      expect(parseStoredCollectionSelection({ status: 'reserved', reservation: { ...f.reservation, sheet: f.policy.sheet } }, f.manifest, f.pending)).toBeNull();
    });

    it('bounds the combined local marker and parent proof metadata and snapshots before digest awaits', async () => {
      const f = await fixture();
      const marker = { status: 'selected' as const, selectionId: 'selection' };
      expect(collectionSelectionMetadataBytes(marker, f.selected.selection)).toBeLessThanOrEqual(8192);
      expect(() => collectionSelectionMetadataBytes({ ...marker, selectionId: 'x'.repeat(8192) }, undefined)).toThrow();
      const reservation = { ...f.reservation };
      const pending = verifyStoredCollectionSelection(f.manifest, { status: 'reserved', reservation }, f.pending);
      reservation.inputDigest = hash(99); reservation.reservedMicros = 0;
      expect(await pending).toBe(true);
    });
  });
});

describe('collectionSampleSelectionProtocol', () => {
  const sheet: GeneralImageCollectionSampleSheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: 'a'.repeat(64), cells: [0, 1].map(index => ({ index, sourcePixelDigest: String(index + 1).repeat(64), sourceWidth: 1000, sourceHeight: 800, x: index * 384, y: 0, width: 384, height: 320 })) };
  const decision: GeneralImageCollectionSampleDecision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view of the subject', groups: [{ label: 'All', indexes: [0, 1] }], hints: [{ index: 0, suitability: 'uncertain', reason: 'Small preview' }] };
  const budget = { maxDepth: 12, maxNodes: 2000, maxStringCodeUnits: 20000, maxUtf8Bytes: 60000 };

  // Saved collection records carry these literals and digests; a changed spelling stops stored collections verifying.
  describe('persisted collection sample literals', () => {
    it('keeps the contact-sheet schema literal that saved manifests store', () => {
      expect(GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA).toBe('general-image-cohort-contact-sheet-v1');
      expect(parseGeneralImageCollectionSampleSheet({ ...sheet, version: 'general-image-collection-contact-sheet-v1' })).toBeNull();
    });

    it('derives stored sheet digests under the contact-sheet domain', async () => {
      const digest = await digestGeneralImageCollectionSampleSheet(sheet);
      expect(digest).toBe('e875ca6d0294f5a3067223adfe296d7b5710f58d00f3ab04584a5f487c467af1');
      expect(digest).toBe(await sha256Text(canonicalStableJson(sheet, budget), { domain: 'general-image-cohort-contact-sheet-v1' }));
    });

    it('derives stored decision digests under the selection-decision domain', async () => {
      expect(GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN).toBe('general-image-cohort-selection-decision-v1');
      const digest = await digestGeneralImageCollectionSampleDecision(decision);
      expect(digest).toBe('c65a520927b82e1f45999c3e7b8a1ee7f876a9c087516bc7336413cba3ccbbd2');
      expect(digest).toBe(await sha256Text(canonicalStableJson(decision, budget), { domain: 'general-image-cohort-selection-decision-v1' }));
    });
  });
});
