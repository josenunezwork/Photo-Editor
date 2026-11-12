import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { digestGeneralImageCollectionManifest, isIssuedGeneralImageCollectionReceipt } from './collectionProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from './collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,
  type GeneralImageCollectionSamplePolicy, type GeneralImageCollectionSelectionSettlement } from './collectionSelectionTypes';
import { collectionSampleSelectionHold, collectionSelectionMetadataBytes, GENERAL_IMAGE_COLLECTION_SAMPLE_METADATA_BYTES,
  parseStoredCollectionSelection, selectionMetadataHold, validateStoredCollectionSelection, verifyStoredCollectionSelection,
  type GeneralImageCollectionSelectionLocalReservation, type GeneralImageCollectionStoredSelection } from './collectionSampleStorage';
import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt } from './collectionTypes';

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
