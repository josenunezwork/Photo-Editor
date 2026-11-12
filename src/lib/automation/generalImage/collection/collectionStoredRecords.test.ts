import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, IMAGE_COLLECTION_METADATA_LIMIT_BYTES, imageCollectionMetadataBytes, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { isIssuedGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { isIssuedGeneralImageCollectionItemResultReceipt, isIssuedGeneralImageCollectionReceipt } from './collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS, GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA } from './collectionReferenceTypes';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, type GeneralImageCollectionStoredReference } from './collectionReferenceStorage';
import { GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from './collectionSelectionTypes';
import { isCollectionReviewPreviewThumbnailOnly, GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES } from './collectionReviewPreview';
import { parseGeneralImageCollectionRepairTrace } from './collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, type GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import { collectionEpoch, collectionItemSnapshot, collectionRowsFor, headerEnvelope, itemEnvelope, readCollectionSpool, readStoredCollectionHeader,
  readStoredCollectionItems, GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, sameCollectionFence, validCollectionFence, ZERO_COLLECTION_BUDGET, type StoredCollectionHeader, type StoredCollectionItem } from './collectionStoredRecords';

const hash = (digit: string) => digit.repeat(64);
const budget = { modelMicros: 100, imageMicros: 0, totalMicros: 100 };
function fixture(ready = false) {
  const manifest: GeneralImageCollectionManifest = {
    schema: 'general-image-collection-v1', collectionId: 'collection',
    members: [{ memberId: 'member', index: 0, kind: 'image', source: { originalSha256: hash('a'), sourcePixelDigest: hash('b'), width: 2, height: 1, encodedBytes: 8, decodeRevision: 'general-image-raster-decode-v1' }, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: hash('c') }],
    method: { methodId: 'method', version: 1, contentDigest: hash('d'), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition: { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } } },
    goal: 'Tint the photo', visualRequirements: [{ id: 'req', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null,
    routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: budget, canaryPolicy: { kind: 'first-eligible' },
  };
  const parent = { collectionId: 'collection', manifestDigest: hash('e'), ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, ledgerRevision: 1, retained: budget, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false };
  const header: StoredCollectionHeader = { fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 }, revision: 1,
    manifest, manifestDigest: hash('e'), createdAt: 1, stopped: false, parentReceipt: ready ? parent : null, retainedBudget: ready ? budget : ZERO_COLLECTION_BUDGET, ledgerRevision: ready ? 3 : 0, balanceRevision: ready ? 3 : 0, ownerLeaseEpoch: 'lease', metadataReservedBytes: 1000 };
  const binding = { collectionId: 'collection', manifestDigest: hash('e'), admissionId: 'parent', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' };
  const admission = { ...binding, ledgerId: 'ledger', ledgerRevision: 2, taskId: 'task', sourceIdentity: manifest.members[0]!.kind === 'image' ? manifest.members[0]!.source : (() => { throw new Error('Expected image.'); })(), methodContentDigest: hash('d'), invocationDigest: hash('c'), visualRequirementsDigest: hash('f'), budgets: budget, deadlineAt: 100, isCanary: true };
  const result = { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', executionEpoch: 1, manifestDigest: hash('e'), sourceOriginalSha256: hash('a'), sourcePixelDigest: hash('b'), methodContentDigest: hash('d'), invocationDigest: hash('c'), candidatePixelDigest: hash('1'), candidatePngDigest: hash('2'), visualRequirementsDigest: hash('f'), reviewReceiptId: hash('3') };
  const terminal = { collectionBinding: binding, ledgerId: 'ledger', ledgerRevision: 3, taskId: 'task', outcome: 'ready' as const, dispatch: 'dispatched' as const, retained: budget, conclusive: true, result };
  const item: StoredCollectionItem = { memberId: 'member', index: 0, name: 'photo.png', revision: 1, executionState: ready ? 'ready' : 'unattempted', deliveryState: ready ? 'awaiting-destination' : 'not-ready', sourceRequired: false, attemptId: ready ? 'attempt' : null, taskId: ready ? 'task' : null, deadlineAt: ready ? 100 : null,
    reason: null, deliveryIntent: null, active: false, reservedBytes: 0, metadataHoldBytes: 0, budget: ready ? budget : ZERO_COLLECTION_BUDGET, admission: ready ? admission : null, terminal: ready ? terminal : null,
    attempts: [], deliveryHistory: [], leaseEpoch: ready ? 'lease' : null, sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null };
  const rows = (nextHeader: StoredCollectionHeader = header, nextItem: unknown = item): ImageCollectionRows => ({ headers: [headerEnvelope(nextHeader)], items: [{ id: collectionItemKey('project', 'collection', 'member'), storageVersion: 1, data: nextItem }], sources: [], spool: [] });
  return { header, item, rows, admission, terminal, result };
}


function repairFixture() {
  const base = fixture(true); const sourceMember = base.header.manifest.members[0]!;
  if (sourceMember.kind !== 'image') throw new Error('Expected image fixture.');
  const member = { ...structuredClone(sourceMember), index: 1, invocation: { parameters: [{ name: 'amount', value: 1 }], referenceBindings: [] } };
  const canary = { ...structuredClone(member), memberId: 'canary', index: 0 };
  const definition = { ...base.header.manifest.method.definition, parameters: [{ name: 'amount', type: 'number' as const, min: 0, max: 5, default: 1 }] };
  const header: StoredCollectionHeader = { ...base.header, manifest: { ...base.header.manifest, members: [canary, member], method: { ...base.header.manifest.method, definition }, numericRepair: { version: GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, numericParameters: ['amount'] } },
    parentReceipt: { ...base.header.parentReceipt!, canaryMemberId: 'canary', authorizedMemberIds: ['canary', 'member'], continued: true } };
  const negative = { candidatePixelDigest: hash('4'), reviewReceiptId: hash('5'), verdict: 'reject' as const, summary: 'Tint is too weak', issues: ['Increase the tint'], metRequirementIds: [], unmetRequirementIds: ['req'] };
  const proof = { schema: GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, variantId: 'variant', sourcePixelDigest: hash('b'), methodContentDigest: hash('d'), originalInvocationDigest: hash('c'), variantInvocationDigest: hash('6'), negative, negativeDigest: hash('7'),
    changes: [{ name: 'amount', value: 2 }], proposalReceipt: { taskId: 'task', intentEpoch: 0, policyId: GENERAL_IMAGE_TEST_POLICY.policyId, route: 'routine' as const, model: GENERAL_IMAGE_TEST_POLICY.routine.model, reservedMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, deadlineAt: 100 };
  const repair: GeneralImageCollectionRepairTrace = { phase: 'repair-executed', variant: proof };
  const item: StoredCollectionItem = { ...base.item, index: 1, admission: { ...base.admission, isCanary: false }, repair, terminal: { ...base.terminal, result: { ...base.result, repair: proof } } };
  const canaryItem: StoredCollectionItem = { ...fixture().item, memberId: 'canary', name: 'canary.png' };
  const rows = (raw: unknown = itemEnvelope(header, item), currentHeader: StoredCollectionHeader = header): ImageCollectionRows => ({ headers: [headerEnvelope(currentHeader)], items: [itemEnvelope(currentHeader, canaryItem), raw], sources: [], spool: [] });
  return { header, item, rows, proof, repair, negative };
}


function sampleFixture(selected = false) {
  const base = repairFixture(); const originals = base.header.manifest.members;
  const first = originals[0]!; const second = originals[1]!;
  if (first.kind !== 'image' || second.kind !== 'image') throw new Error('Expected image sample.');
  const members = [{ ...structuredClone(first), source: { ...first.source, originalSha256: hash('9'), sourcePixelDigest: hash('8') } }, structuredClone(second)];
  const geometry = GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS;
  const sheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: geometry.columns * geometry.cellWidth, height: geometry.cellHeight, pngSha256: hash('0'),
    cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: member.source.width, sourceHeight: member.source.height,
      x: index * geometry.cellWidth, y: 0, width: geometry.cellWidth, height: geometry.cellHeight })) };
  const policy = { kind: 'sample-trial' as const, version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, recipeVersion: GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,
    memberIds: members.map(member => member.memberId), sheet, sheetDigest: hash('1'), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall };
  const retained = { modelMicros: policy.modelCeilingMicros, imageMicros: 0, totalMicros: policy.modelCeilingMicros };
  const settlement = { schema: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, collectionId: 'collection', manifestDigest: hash('e'), ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1,
    selectionId: 'selection', selectionPolicyDigest: hash('2'), sheetDigest: policy.sheetDigest, inputDigest: hash('3'), routingPolicyId: policy.routingPolicyId, model: policy.model,
    reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex: 1, chosenMemberId: 'member', selectionKind: 'model-choice' as const, fallbackReason: null, decisionDigest: hash('4'), reason: 'Representative sample lighting',
    modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine' as const, model: policy.model, reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
  const parentReceipt = selected ? { ...base.header.parentReceipt!, retained, canaryMemberId: 'member', continued: false, selection: { state: 'selected' as const, settlement } }
    : { ...base.header.parentReceipt!, retained: ZERO_COLLECTION_BUDGET, canaryMemberId: null, continued: false, authorizedMemberIds: [], selection: { state: 'pending' as const } };
  const header: StoredCollectionHeader = { ...base.header, manifest: { ...base.header.manifest, members, canaryPolicy: policy, budgets: { modelMicros: 10_000_000, imageMicros: 0, totalMicros: 10_000_000 } },
    parentReceipt, retainedBudget: parentReceipt.retained, selection: selected ? { status: 'selected', selectionId: 'selection' } : { status: 'pending' } };
  const item: StoredCollectionItem = selected ? { ...fixture(true).item, index: 1 } : { ...fixture().item, index: 1 };
  const firstItem: StoredCollectionItem = { ...fixture().item, memberId: 'canary', name: 'first.png' };
  const rows = (currentHeader: StoredCollectionHeader = header, currentItem: StoredCollectionItem = item, currentFirst: StoredCollectionItem = firstItem): ImageCollectionRows => ({ headers: [headerEnvelope(currentHeader)], items: [itemEnvelope(currentHeader, currentFirst), itemEnvelope(currentHeader, currentItem)], sources: [], spool: [] });
  return { header, item, firstItem, rows, settlement, policy, base };
}


function referenceFixture(ready = true) {
  const base = fixture(ready);
  const definition = base.header.manifest.method.definition;
  if (definition.schema !== 'general-image-method-v1' || definition.artifact.kind !== 'python') throw new Error('A V1 Python reference fixture is required.');
  const policy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,
    source: { originalSha256: hash('4'), sourcePixelDigest: hash('5'), width: 2, height: 1, encodedBytes: 64, decodeRevision: 'general-image-raster-decode-v1' as const }, canonicalPngDigest: hash('6'), canonicalPngBytes: 64,
    bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
  const manifest: GeneralImageCollectionManifest = { ...base.header.manifest, method: { ...base.header.manifest.method, definition: { ...definition, referenceSlots: [{ name: 'logo', required: true }] } }, sharedReference: policy,
    members: base.header.manifest.members.map(member => member.kind === 'image' ? { ...member, invocation: { ...member.invocation, referenceBindings: policy.bindings.map(binding => ({ ...binding })) } } : member) };
  const reference: GeneralImageCollectionStoredReference = { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: 'ready', referenceSetDigest: hash('7'), reservedBytes: 0, thumbnailPngDigest: hash('8'),
    lastRegistration: { version: 'general-image-v13', schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, collectionId: 'collection', manifestDigest: base.header.manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, referenceSetDigest: hash('7'), registrationId: 'registration' } };
  const header: StoredCollectionHeader = { ...base.header, manifest, reference };
  const item: StoredCollectionItem = { ...base.item, admission: ready ? { ...base.admission, referenceSetDigest: reference.referenceSetDigest } : null,
    terminal: ready ? { ...base.terminal, collectionBinding: { ...base.terminal.collectionBinding, referenceSetDigest: reference.referenceSetDigest }, result: { ...base.result, referenceSetDigest: reference.referenceSetDigest } } : null };
  const rows = (nextHeader: StoredCollectionHeader = header, nextItem: unknown = item): ImageCollectionRows => ({ headers: [headerEnvelope(nextHeader)], items: [{ id: collectionItemKey('project', 'collection', 'member'), storageVersion: 1, data: nextItem }], sources: [], spool: [] });
  return { header, item, reference, rows };
}

const readHeader = (rows: ImageCollectionRows) => readStoredCollectionHeader(rows, 'project', 'collection');

describe('closed collection storage readers', () => {
  it('preserves first-eligible header bytes without injecting sampled selection history', () => {
    const { header, rows } = fixture(true); const stored = rows(); const before = JSON.stringify(stored);
    const loaded = readHeader(stored)!;
    expect(loaded).not.toHaveProperty('selection'); expect(headerEnvelope(header).data).not.toHaveProperty('selection');
    expect(loaded.parentReceipt?.canaryMemberId).toBe('member');
    expect(JSON.stringify(stored)).toBe(before);
  });

  it('reads inert history without mutating manifest bytes or issuing worker receipts', () => {
    const { header, item, rows } = fixture(true); const before = JSON.stringify(rows());
    const loaded = readHeader(rows())!; const items = readStoredCollectionItems(rows(), loaded);
    expect(loaded.manifest).toEqual(header.manifest); expect(items[0]).toEqual(item);
    expect(isIssuedGeneralImageCollectionReceipt(loaded.parentReceipt)).toBe(false);
    expect(isIssuedGeneralImageCollectionItemResultReceipt(items[0]!.terminal)).toBe(false);
    expect(JSON.stringify(rows())).toBe(before);
  });

  it('accepts order-independent exact fences and refuses inherited, accessor or extra fields', () => {
    const { header } = fixture(); const fence = header.fence;
    expect(sameCollectionFence(fence, { generation: 1, collectionEpoch: 'epoch', eraseEpoch: null, forgetEpoch: null, collectionId: 'collection', projectIncarnation: 'incarnation', projectId: 'project' })).toBe(true);
    expect(validCollectionFence({ ...fence, extra: true })).toBe(false);
    expect(validCollectionFence(Object.create(fence))).toBe(false);
    let reads = 0; const getter = { ...fence }; Object.defineProperty(getter, 'generation', { enumerable: true, get: () => { reads++; return 1; } });
    expect(validCollectionFence(getter)).toBe(false); expect(reads).toBe(0);
    expect(validCollectionFence({ ...fence, forgetEpoch: undefined })).toBe(false);
  });

  it('rejects extra header/envelope fields and invalid accounting without erasing the rows', () => {
    const { header, rows } = fixture();
    for (const data of [{ ...header, balanceRevision: 1 }, { ...header, retainedBudget: budget }, { ...header, metadataReservedBytes: IMAGE_COLLECTION_METADATA_LIMIT_BYTES + 1 }, { ...header, manifestDigest: 'wrong' }, { ...header, unknown: true }]) {
      const raw = { id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data };
      expect(() => readHeader({ ...rows(), headers: [raw] })).toThrow();
      expect(raw.data).toBe(data);
    }
    expect(() => readHeader({ ...rows(), headers: [{ ...headerEnvelope(header), pixels: new Blob(['hidden']) }] })).toThrow();
    expect(() => readHeader({ ...rows(), headers: [headerEnvelope(header), headerEnvelope(header)] })).toThrow();
  });

  it('accepts a valid owner lease and rejects malformed owner identities without changing stored rows', () => {
    const { header, rows } = fixture();
    expect(readHeader(rows())!.ownerLeaseEpoch).toBe('lease');
    expect(readHeader(rows({ ...header, ownerLeaseEpoch: 'lease-2' }))!.ownerLeaseEpoch).toBe('lease-2');
    for (const ownerLeaseEpoch of [null, undefined, 0, '', 'invalid lease']) {
      const raw = { ...headerEnvelope(header), data: { ...header, ownerLeaseEpoch } };
      const stored = { ...rows(), headers: [raw] }; const before = JSON.stringify(stored);
      expect(() => readHeader(stored)).toThrow(); expect(JSON.stringify(stored)).toBe(before);
    }
  });

  it('rejects a changed or missing immutable member and parent binding', () => {
    const { header, rows } = fixture(true); const parent = header.parentReceipt!;
    for (const receipt of [{ ...parent, canaryMemberId: 'foreign' }, { ...parent, authorizedMemberIds: ['foreign'] }, { ...parent, manifestDigest: hash('0') }, { ...parent, ledgerRevision: 4 }]) {
      expect(() => readHeader(rows({ ...header, parentReceipt: receipt }))).toThrow();
    }
    expect(() => readStoredCollectionItems({ ...rows(), items: [] }, header)).toThrow();
    expect(() => readStoredCollectionItems(rows(header, { ...fixture().item, memberId: 'foreign' }), header)).toThrow();
  });


  it('preserves unsupported census entries without fabricated attempts or pixel support', () => {
    const { header, item, rows } = fixture();
    const unsupportedHeader = { ...header, manifest: { ...header.manifest, members: [{ memberId: 'member', index: 0, kind: 'unsupported' as const, originalSha256: hash('a'), encodedBytes: 8, reason: 'unsupported-format' as const }] } };
    const unsupported = { ...item, executionState: 'unsupported', reason: 'unsupported-format' };
    const loaded = readHeader(rows(unsupportedHeader, unsupported))!;
    expect(readStoredCollectionItems(rows(unsupportedHeader, unsupported), loaded)[0]!.executionState).toBe('unsupported');
    expect(() => readStoredCollectionItems(rows(unsupportedHeader, { ...unsupported, reservedBytes: 1 }), loaded)).toThrow();
    const spool = { id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1, sourcePng: new Blob(['png'], { type: 'image/png' }), resultPng: null, previewPng: null, overlayPng: null };
    expect(() => readCollectionSpool({ ...rows(unsupportedHeader, unsupported), spool: [spool] }, loaded, 'member')).toThrow();
  });

  it('keeps an older accepted epoch readable after an explicit new parent admission', () => {
    const { header, rows } = fixture(true);
    const renewed = { ...header, stopped: true, ledgerRevision: 10, balanceRevision: 10, parentReceipt: { ...header.parentReceipt!, admissionId: 'new-parent', executionEpoch: 2, ledgerRevision: 10, authorizedMemberIds: [] } };
    const loaded = readHeader(rows(renewed))!;
    expect(readStoredCollectionItems(rows(renewed), loaded)[0]!.terminal!.collectionBinding.executionEpoch).toBe(1);
  });

  it('supports local admitted intent before ACK and staged unattempted source reservations', () => {
    const { header, item, rows } = fixture(true);
    const admitted = { ...item, executionState: 'admitted', deliveryState: 'not-ready', active: true, terminal: null, admission: null, leaseEpoch: 'lease', sourcePngDigest: hash('4'), reservedBytes: 123 };
    expect(readStoredCollectionItems(rows(header, admitted), header)[0]!.admission).toBeNull();
    const fresh = fixture(); const staged = { ...fresh.item, leaseEpoch: 'lease', reservedBytes: 123 };
    expect(readStoredCollectionItems(fresh.rows(fresh.header, staged), fresh.header)[0]!.executionState).toBe('unattempted');
  });

  it('refuses malformed nullable identities, digests, states and histories', () => {
    const { header, item, rows } = fixture();
    for (const patch of [{ attemptId: 'attempt' }, { deadlineAt: 0 }, { taskId: undefined }, { leaseEpoch: '' }, { sourcePngDigest: 'bad' }, { previewPngDigest: 1 }, { overlayPngDigest: 'A'.repeat(64) }, { active: true }, { attempts: new Array(1) }, { attempts: [{ attemptId: 'a' }] }, { deliveryHistory: [{ intentId: 'unknown' }] }, { unknown: true }]) {
      expect(() => readStoredCollectionItems(rows(header, { ...item, ...patch }), header)).toThrow();
    }
    let reads = 0; const hostile = { ...item }; Object.defineProperty(hostile, 'active', { enumerable: true, get: () => { reads++; return false; } });
    expect(() => readStoredCollectionItems(rows(header, hostile), header)).toThrow(); expect(reads).toBe(0);
  });

  it('cross-checks terminal member, source, epoch, method, deadline and task instead of accepting valid isolated receipts', () => {
    const { header, item, rows, admission, terminal, result } = fixture(true);
    const invalid = [
      { ...item, admission: { ...admission, sourceIdentity: { ...admission.sourceIdentity, originalSha256: hash('9') } } },
      { ...item, admission: { ...admission, methodContentDigest: hash('9') } },
      { ...item, admission: { ...admission, deadlineAt: 101 } },
      { ...item, terminal: { ...terminal, taskId: 'foreign' } },
      { ...item, terminal: { ...terminal, ledgerId: 'foreign' } },
      { ...item, terminal: { ...terminal, collectionBinding: { ...terminal.collectionBinding, executionEpoch: 2 }, result: { ...result, executionEpoch: 2 } } },
      { ...item, terminal: { ...terminal, result: { ...result, sourcePixelDigest: hash('9') } } },
      { ...item, terminal: { ...terminal, result: { ...result, invocationDigest: hash('9') } } },
      { ...item, terminal: { ...terminal, result: { ...result, visualRequirementsDigest: hash('9') } } },
      { ...item, admission: null },
    ];
    for (const changed of invalid) expect(() => readStoredCollectionItems(rows(header, changed), header)).toThrow();
  });

  it('preserves parsed V3 preparation on both accepted and failed history with separate original invocation identity', () => {
    const { header, item, rows, admission, terminal, result } = fixture(true);
    const model = { modelId: 'sam', checkpointSha256: hash('6'), executionRevision: 'native-v1' };
    const preparation = { methodContentDigest: hash('8'), originalInvocationDigest: hash('c'), resolvedInvocationDigest: hash('9'), sourceDigest: hash('b'), sourceSha256: hash('b'), protectionDigest: null, effectiveMaskSha256: hash('7'), model, completedOperations: 1 };
    const definition = { ...header.manifest.method.definition, schema: 'general-image-method-v3' as const, referenceSlots: [] as const,
      artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' },
      regionPreparation: { kind: 'sam-text' as const, model, queryParts: [{ kind: 'literal' as const, text: 'truck' }], matches: 'exactly-one' as const, target: 'inside' as const } };
    const preparedHeader = { ...header, manifest: { ...header.manifest, method: { ...header.manifest.method, contentDigest: hash('8'), definition } } };
    const preparedAdmission = { ...admission, methodContentDigest: hash('8') };
    const preparedItem = { ...item, preparation, admission: preparedAdmission, terminal: { ...terminal, result: { ...result, methodContentDigest: hash('8'), resolvedInvocationDigest: hash('9'), preparation } } };
    const loaded = readHeader(rows(preparedHeader, preparedItem))!;
    const accepted = readStoredCollectionItems(rows(preparedHeader, preparedItem), loaded)[0]!;
    expect(accepted.preparation).toEqual(preparation);
    expect(accepted.terminal!.result!.invocationDigest).toBe(hash('c'));
    const failed = { ...preparedItem, executionState: 'needs-repair', deliveryState: 'not-ready', terminal: { ...preparedItem.terminal, outcome: 'needs-repair', result: null } };
    expect(readStoredCollectionItems(rows(preparedHeader, failed), loaded)[0]!.preparation).toEqual(preparation);
    expect(() => readStoredCollectionItems(rows(preparedHeader, { ...preparedItem, preparation: { ...preparation, sourceDigest: hash('0') } }), loaded)).toThrow();
    expect(() => readStoredCollectionItems(rows(header, { ...item, preparation }), header)).toThrow();
  });

  it('retains full parent overage and compact tombstones without creating another allowance', () => {
    const { header, item, rows } = fixture(true);
    const overage = { modelMicros: 1_100_000_000, imageMicros: 0, totalMicros: 1_100_000_000 };
    const stopped = { ...header, stopped: true, retainedBudget: overage };
    const tombstone = { attemptId: 'previous', taskId: 'old-task', executionEpoch: 1, ledgerRevision: 1, outcome: 'unresolved', dispatch: 'unknown' };
    const loaded = readHeader(rows(stopped))!;
    expect(loaded.retainedBudget).toEqual(overage);
    expect(readStoredCollectionItems(rows(stopped, { ...item, attempts: [tombstone] }), loaded)[0]!.attempts).toHaveLength(1);
    expect(() => readStoredCollectionItems(rows(stopped, { ...item, attempts: [tombstone, tombstone] }), loaded)).toThrow();
    expect(() => readStoredCollectionItems(rows(stopped, { ...item, attempts: [{ ...tombstone, executionEpoch: 2 }] }), loaded)).toThrow();
  });

  it('binds delivery history to the verified current result and preserves uncertain intent metadata', () => {
    const { header, item, rows, result } = fixture(true);
    const intent = { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', resultDigest: hash('4'), destinationId: 'destination', directoryName: 'job', entryName: 'output.png', candidatePngDigest: result.candidatePngDigest, pngBytes: 64, intentId: 'intent' };
    const uncertain = { ...item, deliveryState: 'delivery-uncertain', deliveryIntent: intent };
    expect(readStoredCollectionItems(rows(header, uncertain), header)[0]!.deliveryIntent).toEqual(intent);
    for (const patch of [{ memberId: 'foreign' }, { attemptId: 'foreign' }, { candidatePngDigest: hash('9') }]) {
      expect(() => readStoredCollectionItems(rows(header, { ...uncertain, deliveryIntent: { ...intent, ...patch } }), header)).toThrow();
    }
    expect(() => readStoredCollectionItems(rows(header, { ...uncertain, deliveryHistory: [intent] }), header)).toThrow();
    expect(() => readStoredCollectionItems(rows(header, { ...uncertain, deliveryIntent: null }), header)).toThrow();
  });

  it('checks bounded metadata and rejects binary hidden inside compact history', () => {
    const { header, item, rows } = fixture();
    expect(() => readStoredCollectionItems(rows(header, { ...item, attempts: [{ attemptId: 'a', taskId: 't', executionEpoch: 1, dispatch: 'unknown', outcome: new Blob(['hidden']), ledgerRevision: 1 }] }), header)).toThrow();
    expect(() => readStoredCollectionItems(rows(header, { ...item, name: 'x'.repeat(IMAGE_COLLECTION_METADATA_LIMIT_BYTES) }), header)).toThrow();
  });

  it('accepts only declared PNG spool slots for known members and bounded thumbnails', () => {
    const { header, rows } = fixture(); const id = collectionSpoolKey('project', 'collection', 'member');
    const spool = { id, storageVersion: 1 as const, sourcePng: new Blob(['png'], { type: 'image/png' }), resultPng: null, previewPng: null, overlayPng: null };
    expect(readCollectionSpool({ ...rows(), spool: [spool] }, header, 'member')).toEqual(spool);
    for (const changed of [{ ...spool, mask: new Blob(['hidden']) }, { ...spool, previewPng: new Blob([new Uint8Array(272 * 1024 + 1)], { type: 'image/png' }) }, { ...spool, overlayPng: new Blob(['bad'], { type: 'application/octet-stream' }) }, { ...spool, resultPng: undefined }]) {
      expect(() => readCollectionSpool({ ...rows(), spool: [changed] }, header, 'member')).toThrow();
    }
    expect(() => readCollectionSpool(rows(), header, 'foreign')).toThrow();
  });

  it('uses exact lifecycle envelopes and reads row identity without invoking accessors', () => {
    const { rows } = fixture();
    expect(collectionEpoch([{ id: 'lifecycle', epoch: 'epoch' }], 'lifecycle')).toBe('epoch');
    expect(() => collectionEpoch([{ id: 'lifecycle', epoch: 'epoch', ignored: true }], 'lifecycle')).toThrow();
    let reads = 0; const value = Object.defineProperty({}, 'id', { enumerable: true, get: () => { reads++; return collectionHeaderKey('project', 'collection'); } });
    expect(collectionRowsFor({ ...rows(), headers: [value] }, 'project', 'collection').headers).toEqual([]); expect(reads).toBe(0);
    expect(itemEnvelope(fixture().header, fixture().item).storageVersion).toBe(1);
  });
});


describe('single-copy collection repair storage', () => {
  it('keeps legacy envelopes and manifest bytes unchanged when repair is absent', () => {
    const { header, item } = fixture(true);
    const legacy = { id: collectionItemKey('project', 'collection', 'member'), storageVersion: 1, data: item };
    expect(JSON.stringify(itemEnvelope(header, item))).toBe(JSON.stringify(legacy));
    expect(itemEnvelope(header, item)).not.toHaveProperty('repairEncoding');
    expect(header.manifest).not.toHaveProperty('numericRepair');
  });

  it('stores ready proof once and derives the item trace in memory without issuing authority', () => {
    const f = repairFixture(); const raw = itemEnvelope(f.header, f.item); const before = JSON.stringify(raw);
    if (!('repairEncoding' in raw)) throw new Error('A compact repair envelope is required.');
    expect(raw.repairEncoding).toBe(GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING);
    expect(raw.data).not.toHaveProperty('repair'); expect(raw.data.terminal).not.toHaveProperty('repair');
    expect(raw.data.terminal?.result?.repair).toEqual(f.proof);
    expect(before.match(/"variantId"/g)).toHaveLength(1);
    const loaded = readStoredCollectionItems(f.rows(raw), f.header)[1]!;
    expect(loaded.repair).toEqual(f.repair); expect(loaded.terminal!.result!.repair).toEqual(f.proof);
    expect(loaded.terminal).not.toHaveProperty('repair');
    expect(loaded.terminal!.result!.invocationDigest).toBe(hash('c'));
    expect(isIssuedGeneralImageCollectionItemResultReceipt(loaded.terminal)).toBe(false);
    expect(JSON.stringify(raw)).toBe(before);
    expect(JSON.stringify(itemEnvelope(f.header, loaded))).toBe(before);
  });

  it('stores failed trace once, rehydrates the terminal trace, and retains no candidate result', () => {
    const f = repairFixture(); const repair: GeneralImageCollectionRepairTrace = { phase: 'declined', negative: f.negative, declineReason: 'unavailable', proposalReceipt: null };
    const failed: StoredCollectionItem = { ...f.item, repair, executionState: 'needs-repair', deliveryState: 'not-ready', terminal: { ...f.item.terminal!, outcome: 'needs-repair', result: null, repair } };
    const raw = itemEnvelope(f.header, failed);
    if (!('repair' in raw.data)) throw new Error('A retained repair trace is required.');
    expect(raw.data.repair).toEqual(repair); expect(raw.data.terminal).not.toHaveProperty('repair');
    expect(raw.data.terminal?.result).toBeNull();
    const loaded = readStoredCollectionItems(f.rows(raw), f.header)[1]!;
    expect(loaded.repair).toEqual(repair); expect(loaded.terminal!.repair).toEqual(repair); expect(loaded.terminal!.result).toBeNull();
  });

  it('retains original-negative intermediate history under the same admitted attempt', () => {
    const f = repairFixture(); const repair: GeneralImageCollectionRepairTrace = { phase: 'original-negative', negative: f.negative };
    const intermediate: StoredCollectionItem = { ...f.item, repair, executionState: 'reviewing', active: true, deliveryState: 'not-ready', terminal: null };
    const raw = itemEnvelope(f.header, intermediate);
    if (!('repair' in raw.data)) throw new Error('An intermediate repair trace is required.');
    expect(raw.data.repair).toEqual(repair); expect(raw.data.terminal).toBeNull();
    expect(readStoredCollectionItems(f.rows(raw), f.header)[1]!.repair).toEqual(repair);
  });

  it('requires the encoding tag and exactly one stored trace or ready proof', () => {
    const f = repairFixture(); const raw = itemEnvelope(f.header, f.item);
    const withoutTag = { id: raw.id, storageVersion: 1, data: raw.data };
    const variants = [withoutTag, { ...raw, repairEncoding: 'unknown' }, { ...raw, data: { ...raw.data, repair: f.repair } },
      { ...raw, data: { ...raw.data, terminal: { ...raw.data.terminal, repair: f.repair } } },
      { ...itemEnvelope(f.header, fixture().item), repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING }];
    for (const value of variants) expect(() => readStoredCollectionItems(f.rows(value), f.header)).toThrow();
    const repair = { phase: 'original-negative' as const, negative: f.negative };
    const intermediate: StoredCollectionItem = { ...f.item, repair, executionState: 'reviewing', active: true, deliveryState: 'not-ready', terminal: null };
    const traceRaw = itemEnvelope(f.header, intermediate);
    expect(() => readStoredCollectionItems(f.rows({ ...traceRaw, repairEncoding: undefined }), f.header)).toThrow();
  });

  it('rejects conflicting in-memory copies before projecting them into one stored proof', () => {
    const f = repairFixture();
    expect(() => itemEnvelope(f.header, { ...f.item, repair: { phase: 'repair-executed', variant: { ...f.proof, variantId: 'different' } } })).toThrow();
    expect(() => itemEnvelope(f.header, { ...f.item, terminal: { ...f.item.terminal!, repair: f.repair } })).toThrow();
    const { repair: _repair, ...missing } = f.item;
    expect(() => itemEnvelope(f.header, missing)).toThrow();
  });

  it('rejects source, task, deadline, proposal policy and numeric-parameter substitutions', () => {
    const f = repairFixture(); const raw = itemEnvelope(f.header, f.item);
    for (const patch of [{ sourcePixelDigest: hash('0') }, { methodContentDigest: hash('0') }, { originalInvocationDigest: hash('0') }, { deadlineAt: 101 },
      { proposalReceipt: { ...f.proof.proposalReceipt, taskId: 'foreign' } }, { proposalReceipt: { ...f.proof.proposalReceipt, policyId: hash('0') } },
      { changes: [{ name: 'amount', value: 9 }] }, { changes: [{ name: 'amount', value: 1 }] }, { changes: [{ name: 'other', value: 2 }] }]) {
      const changed = { ...raw, data: { ...raw.data, terminal: { ...raw.data.terminal, result: { ...raw.data.terminal?.result, repair: { ...f.proof, ...patch } } } } };
      expect(() => readStoredCollectionItems(f.rows(changed), f.header)).toThrow();
    }
    const unopted = { ...f.header, manifest: (({ numericRepair: _policy, ...manifest }) => manifest)(f.header.manifest) };
    expect(() => readStoredCollectionItems(f.rows(raw, unopted), unopted)).toThrow();
    const canary = { ...f.header, parentReceipt: { ...f.header.parentReceipt!, canaryMemberId: 'member' } };
    expect(() => readStoredCollectionItems(f.rows(raw, canary), canary)).toThrow();
  });

  it('allows unresolved variant issuance but never turns it into a known negative final execution', () => {
    const f = repairFixture(); const repair: GeneralImageCollectionRepairTrace = { phase: 'variant-issued', variant: f.proof };
    const unresolved: StoredCollectionItem = { ...f.item, repair, executionState: 'unresolved', deliveryState: 'not-ready', terminal: { ...f.item.terminal!, outcome: 'unresolved', dispatch: 'unknown', conclusive: false, result: null, repair } };
    expect(readStoredCollectionItems(f.rows(itemEnvelope(f.header, unresolved)), f.header)[1]!.repair).toEqual(repair);
    const failed: StoredCollectionItem = { ...unresolved, executionState: 'needs-repair', terminal: { ...unresolved.terminal!, outcome: 'needs-repair', dispatch: 'dispatched', conclusive: true } };
    expect(() => readStoredCollectionItems(f.rows(itemEnvelope(f.header, failed)), f.header)).toThrow();
  });

  it('includes encoding and property overhead in the hard 4 KiB member bound', () => {
    const f = repairFixture(); let boundary: GeneralImageCollectionRepairTrace | null = null;
    for (let count = 1; count <= 1040; count++) {
      const remaining = Math.max(0, count - 400); const issues = Array.from({ length: Math.ceil(remaining / 160) }, (_, index) => '漢'.repeat(Math.min(160, remaining - index * 160)));
      const candidate = { phase: 'repair-executed', variant: { ...f.proof, negative: { ...f.negative, summary: '漢'.repeat(Math.min(400, count)), issues } } };
      const parsed = parseGeneralImageCollectionRepairTrace(candidate);
      if (parsed && parsed.phase === 'repair-executed' && imageCollectionMetadataBytes({ repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, repair: parsed.variant }) > 4096) { boundary = parsed; break; }
    }
    expect(boundary).not.toBeNull();
    if (!boundary || boundary.phase !== 'repair-executed') throw new Error('Missing boundary fixture.');
    const tooLarge: StoredCollectionItem = { ...f.item, repair: boundary, terminal: { ...f.item.terminal!, result: { ...f.item.terminal!.result!, repair: boundary.variant } } };
    expect(() => itemEnvelope(f.header, tooLarge)).toThrow();
  });
});


describe('sampled trial collection history', () => {
  it('reads an explicit pending parent without inventing an executable canary', () => {
    const f = sampleFixture(); const before = JSON.stringify(f.rows()); const loaded = readHeader(f.rows())!;
    expect(loaded.selection).toEqual({ status: 'pending' }); expect(loaded.parentReceipt!.canaryMemberId).toBeNull();
    expect(readStoredCollectionItems(f.rows(), loaded).every(item => item.attemptId === null)).toBe(true);
    expect(isIssuedGeneralImageCollectionReceipt(loaded.parentReceipt)).toBe(false); expect(JSON.stringify(f.rows())).toBe(before);
  });

  it('requires sampled selection metadata and rejects it on legacy first-eligible rows', () => {
    const f = sampleFixture(); const { selection: _selection, ...missing } = f.header;
    expect(() => readHeader(f.rows(missing))).toThrow();
    const legacy = fixture(); expect(() => readHeader(legacy.rows({ ...legacy.header, selection: { status: 'pending' } }))).toThrow();
    expect(() => readHeader(f.rows({ ...f.header, selection: { status: 'selected', selectionId: 'invented' } }))).toThrow();
  });

  it('retains a genuine selected second member instead of recomputing the first eligible member', () => {
    const f = sampleFixture(true); const stored = f.rows(); const before = JSON.stringify(stored); const loaded = readHeader(stored)!;
    expect(loaded.parentReceipt!.canaryMemberId).toBe('member'); expect(loaded.selection).toEqual({ status: 'selected', selectionId: 'selection' });
    expect(readStoredCollectionItems(stored, loaded)[1]!.admission!.isCanary).toBe(true);
    expect(JSON.stringify(stored).match(/"settlement"/g)).toHaveLength(1);
    expect(JSON.stringify(stored)).toBe(before); expect(isIssuedGeneralImageCollectionReceipt(loaded.parentReceipt)).toBe(false);
  });

  it('rejects substituted choice, member, policy, sheet, receipt identity and admission canary flag', () => {
    const f = sampleFixture(true); const parent = f.header.parentReceipt!;
    for (const patch of [{ chosenMemberId: 'canary' }, { chosenIndex: 0 }, { manifestDigest: hash('0') }, { sheetDigest: hash('0') }, { model: 'different' }, { admissionId: 'different' }]) {
      const changed = { ...f.header, parentReceipt: { ...parent, selection: { state: 'selected' as const, settlement: { ...f.settlement, ...patch } } } };
      expect(() => readHeader(f.rows(changed))).toThrow();
    }
    expect(() => readHeader(f.rows({ ...f.header, selection: { status: 'selected', selectionId: 'different' } }))).toThrow();
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, admission: { ...f.item.admission!, isCanary: false } }), f.header)).toThrow();
  });

  it('refuses pending child attempts and staged pixel identities', () => {
    const f = sampleFixture(); const attempted = { ...fixture(true).item, index: 1 };
    expect(() => readStoredCollectionItems(f.rows(f.header, attempted), f.header)).toThrow();
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, reservedBytes: 1 }), f.header)).toThrow();
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, sourcePngDigest: hash('0') }), f.header)).toThrow();
  });

  it('reads blocked worker uncertainty as nonexecutable history with the full hold', () => {
    const f = sampleFixture(); const retained = { modelMicros: f.policy.modelCeilingMicros, imageMicros: 0, totalMicros: f.policy.modelCeilingMicros };
    const reservation = { selectionId: 'selection', selectionPolicyDigest: hash('2'), sheetDigest: f.policy.sheetDigest, inputDigest: hash('3'), reservedMicros: f.policy.modelCeilingMicros, retainedMicros: f.policy.modelCeilingMicros, dispatch: 'unknown' as const, modelReceipt: null, decisionDigest: null };
    const header: StoredCollectionHeader = { ...f.header, stopped: true, retainedBudget: retained, selection: { status: 'blocked', reason: 'worker-blocked', reservation: null },
      parentReceipt: { ...f.header.parentReceipt!, stopped: true, retained, selection: { state: 'blocked', reason: 'transport-uncertain', reservation } } };
    const loaded = readHeader(f.rows(header))!;
    expect(loaded.parentReceipt!.canaryMemberId).toBeNull(); expect(loaded.retainedBudget).toEqual(retained);
    expect(readStoredCollectionItems(f.rows(header), loaded).every(item => item.attemptId === null)).toBe(true);
    expect(() => readHeader(f.rows({ ...header, stopped: false }))).toThrow();
  });

  it('allows late stopped selected accounting only as blocked history without children', () => {
    const f = sampleFixture(true);
    const header: StoredCollectionHeader = { ...f.header, stopped: true, selection: { status: 'blocked', reason: 'interrupted', reservation: null }, parentReceipt: { ...f.header.parentReceipt!, stopped: true } };
    const freshItem = { ...fixture().item, index: 1 };
    const loaded = readHeader(f.rows(header, freshItem))!; expect(loaded.selection!.status).toBe('blocked');
    expect(() => readStoredCollectionItems(f.rows(header, f.item), loaded)).toThrow();
    expect(() => readHeader(f.rows({ ...header, stopped: false, parentReceipt: { ...header.parentReceipt!, stopped: false } }, freshItem))).toThrow();
  });

  it('excludes the actual selected member from repair while permitting a former first member', () => {
    const f = sampleFixture(true); const chosenRepair = { ...f.base.item, admission: { ...f.base.item.admission!, isCanary: true } };
    expect(() => readStoredCollectionItems(f.rows(f.header, chosenRepair), f.header)).toThrow();
    const member = f.header.manifest.members[0]!; if (member.kind !== 'image') throw new Error('Expected image.');
    const proof = { ...f.base.proof, sourcePixelDigest: member.source.sourcePixelDigest, proposalReceipt: { ...f.base.proof.proposalReceipt, taskId: 'first-task' } };
    const repair = { phase: 'repair-executed' as const, variant: proof };
    const admission = { ...f.base.item.admission!, memberId: 'canary', attemptId: 'first-attempt', taskId: 'first-task', sourceIdentity: member.source, isCanary: false };
    const terminal = { ...f.base.item.terminal!, taskId: 'first-task', collectionBinding: { ...f.base.item.terminal!.collectionBinding, memberId: 'canary', attemptId: 'first-attempt' },
      result: { ...f.base.item.terminal!.result!, memberId: 'canary', attemptId: 'first-attempt', sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, repair: proof } };
    const first: StoredCollectionItem = { ...f.base.item, memberId: 'canary', index: 0, attemptId: 'first-attempt', taskId: 'first-task', admission, terminal, repair };
    expect(readStoredCollectionItems(f.rows(f.header, f.item, first), f.header)[0]!.repair).toEqual(repair);
  });
});


describe('shared reference collection record identity', () => {
  it('preserves source-only header/item bytes and field absence', () => {
    const f = fixture(true); const before = JSON.stringify(f.rows());
    const header = readHeader(f.rows())!; const item = readStoredCollectionItems(f.rows(), header)[0]!;
    expect(header).not.toHaveProperty('reference'); expect(header.manifest).not.toHaveProperty('sharedReference');
    expect(item.admission).not.toHaveProperty('referenceSetDigest'); expect(item.terminal!.collectionBinding).not.toHaveProperty('referenceSetDigest'); expect(item.terminal!.result).not.toHaveProperty('referenceSetDigest');
    expect(JSON.stringify(f.rows())).toBe(before);
  });

  it('requires tagged metadata exactly when the manifest freezes a reference policy', () => {
    const f = referenceFixture(); const loaded = readHeader(f.rows())!;
    expect(loaded.reference).toEqual(f.reference);
    expect(readStoredCollectionItems(f.rows(), loaded)[0]!.terminal!.result!.referenceSetDigest).toBe(f.reference.referenceSetDigest);
    const { reference: _reference, ...missing } = f.header;
    expect(() => readHeader(f.rows(missing))).toThrow();
    const plain = fixture(); expect(() => readHeader(plain.rows({ ...plain.header, reference: f.reference }))).toThrow();
    expect(() => readHeader(f.rows({ ...f.header, reference: { ...f.reference, storageTag: 'old' } as unknown as GeneralImageCollectionStoredReference }))).toThrow();
  });

  it('rejects missing or substituted reference digests on admission, terminal binding and accepted result', () => {
    const f = referenceFixture(); const admission = f.item.admission!; const terminal = f.item.terminal!; const result = terminal.result!;
    for (const digest of [undefined, hash('0')]) {
      expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, admission: { ...admission, referenceSetDigest: digest } }), f.header)).toThrow();
      expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, terminal: { ...terminal, collectionBinding: { ...terminal.collectionBinding, referenceSetDigest: digest } } }), f.header)).toThrow();
      expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, terminal: { ...terminal, result: { ...result, referenceSetDigest: digest } } }), f.header)).toThrow();
    }
    const { referenceSetDigest: _admissionDigest, ...withoutAdmission } = admission;
    const { referenceSetDigest: _bindingDigest, ...withoutBinding } = terminal.collectionBinding;
    const { referenceSetDigest: _resultDigest, ...withoutResult } = result;
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, admission: withoutAdmission }), f.header)).toThrow();
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, terminal: { ...terminal, collectionBinding: withoutBinding } }), f.header)).toThrow();
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, terminal: { ...terminal, result: withoutResult } }), f.header)).toThrow();
    const plain = fixture(true);
    expect(() => readStoredCollectionItems(plain.rows(plain.header, { ...plain.item, admission: { ...plain.admission, referenceSetDigest: hash('7') } }), plain.header)).toThrow();
  });

  it('keeps old registration and accepted result attribution across a newer parent epoch and Stop', () => {
    const f = referenceFixture(); const header: StoredCollectionHeader = { ...f.header, stopped: true, ledgerRevision: 10, balanceRevision: 10,
      parentReceipt: { ...f.header.parentReceipt!, admissionId: 'renewed-parent', executionEpoch: 2, ledgerRevision: 10, stopped: true, authorizedMemberIds: [] } };
    const loaded = readHeader(f.rows(header))!;
    expect(loaded.reference!.lastRegistration!.executionEpoch).toBe(1);
    expect(readStoredCollectionItems(f.rows(header), loaded)[0]!.terminal!.result!.referenceSetDigest).toBe(f.reference.referenceSetDigest);
  });
});


describe('optional internal collection review preview records', () => {
  const metadata = { schema: 'general-image-collection-review-preview-v1', width: 192, height: 96, beforeRect: { x: 0, y: 0, width: 96, height: 96 }, afterRect: { x: 96, y: 0, width: 96, height: 96 },
    sourcePixelDigest: hash('b'), candidatePixelDigest: hash('1'), previewPngDigest: hash('9') };
  const thumbnail = (size = 64) => new Blob([new Uint8Array(size)], { type: 'image/png' });

  it('preserves absent legacy bytes and carries malformed plain metadata without hiding a readable result', () => {
    const f = fixture(true); const before = JSON.stringify(itemEnvelope(f.header, f.item));
    expect(itemEnvelope(f.header, f.item).data).not.toHaveProperty('reviewPreview');
    for (const reviewPreview of [null, 'unknown', { schema: 'future' }, { ...metadata, afterRect: { x: -1 } }]) {
      const item = { ...f.item, reviewPreview }; const rows = f.rows(f.header, item);
      const loaded = readStoredCollectionItems(rows, f.header)[0]!;
      expect(loaded.executionState).toBe('ready'); expect(loaded.terminal!.result).toEqual(f.result); expect(loaded.reviewPreview).toEqual(reviewPreview);
      expect(collectionItemSnapshot(f.header, loaded)).not.toHaveProperty('reviewPreview');
      expect(itemEnvelope(f.header, loaded).data.reviewPreview).toEqual(reviewPreview);
    }
    expect(JSON.stringify(itemEnvelope(f.header, f.item))).toBe(before);
  });

  it('continues rejecting binary and accessor values through the metadata envelope boundary', () => {
    const f = fixture(true); let reads = 0;
    const hostile = Object.defineProperty({}, 'schema', { enumerable: true, get: () => { reads++; return metadata.schema; } });
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, reviewPreview: hostile }), f.header)).toThrow(); expect(reads).toBe(0);
    expect(() => readStoredCollectionItems(f.rows(f.header, { ...f.item, reviewPreview: new Blob(['pixels']) }), f.header)).toThrow();
  });

  it('classifies only bound accepted thumbnail-only shapes without decoding or asserting PNG byte identity', () => {
    const f = fixture(true); const item = { ...f.item, reviewPreview: metadata, previewPngDigest: metadata.previewPngDigest };
    const spool = { id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1, sourcePng: null, resultPng: null, previewPng: thumbnail(), overlayPng: null };
    expect(isCollectionReviewPreviewThumbnailOnly(f.header, item, spool)).toBe(true);
    for (const changed of [{ ...spool, sourcePng: thumbnail() }, { ...spool, resultPng: thumbnail() }, { ...spool, overlayPng: thumbnail() }, { ...spool, previewPng: thumbnail(GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES + 1) },
      { ...spool, id: collectionSpoolKey('project', 'collection', '$reference') }, { ...spool, unknown: true }, { ...spool, previewPng: null }]) expect(isCollectionReviewPreviewThumbnailOnly(f.header, item, changed)).toBe(false);
    expect(isCollectionReviewPreviewThumbnailOnly(f.header, f.item, spool)).toBe(false);
    expect(isCollectionReviewPreviewThumbnailOnly(f.header, { ...item, executionState: 'unresolved' }, spool)).toBe(false);
    expect(isCollectionReviewPreviewThumbnailOnly(f.header, { ...item, reservedBytes: 1 }, spool)).toBe(false);
    expect(isCollectionReviewPreviewThumbnailOnly(f.header, { ...item, previewPngDigest: hash('0') }, spool)).toBe(false);
    for (const patch of [{ sourcePixelDigest: hash('0') }, { candidatePixelDigest: hash('0') }, { previewPngDigest: hash('0') }, { schema: 'old' }]) expect(isCollectionReviewPreviewThumbnailOnly(f.header, { ...item, reviewPreview: { ...metadata, ...patch } }, spool)).toBe(false);
  });
});


describe('inert prepared-reference collection history', () => {
  it('reads V4 accepted and failed preparation without issuance and rejects reference/source/proof substitutions', () => {
    const f = referenceFixture(); const source = f.header.manifest.members[0]!; if (source.kind !== 'image') throw new Error('image');
    const model = { modelId: 'sam', checkpointSha256: hash('9'), executionRevision: 'native-v1' };
    const definition = { ...f.header.manifest.method.definition, schema: 'general-image-method-v4' as const, artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' },
      referenceSlots: [{ name: 'logo', required: true as const }] as const, regionPreparation: { kind: 'sam-text' as const, model, queryParts: [{ kind: 'literal' as const, text: 'truck' }], matches: 'exactly-one' as const, target: 'inside' as const } };
    const header: StoredCollectionHeader = { ...f.header, manifest: { ...f.header.manifest, method: { ...f.header.manifest.method, definition } } };
    const policy = header.manifest.sharedReference!;
    const preparation = { methodContentDigest: header.manifest.method.contentDigest, originalInvocationDigest: source.invocationDigest, resolvedInvocationDigest: hash('0'),
      sourceDigest: source.source.sourcePixelDigest, sourceSha256: source.source.sourcePixelDigest, protectionDigest: null, effectiveMaskSha256: hash('1'), model,
      completedOperations: 1, logicalOperations: 1, supportOrigin: 'computed' as const, originPreparationId: 'preparation', supportKey: hash('2'), proofRevision: 'sam-source-reference-v1' as const,
      referenceWitness: { slotName: 'logo', width: policy.source.width, height: policy.source.height, pixelDigest: policy.source.sourcePixelDigest,
        canonicalPngDigest: policy.canonicalPngDigest, canonicalPngBytes: policy.canonicalPngBytes, decodeRevision: policy.source.decodeRevision }, referenceWitnessDigest: hash('3') };
    const item = { ...f.item, preparation, terminal: { ...f.item.terminal!, result: { ...f.item.terminal!.result!, preparation, resolvedInvocationDigest: preparation.resolvedInvocationDigest } } };
    const rows = f.rows(header, item); const bytes = JSON.stringify(rows);
    const loaded = readStoredCollectionItems(rows, readHeader(rows)!)[0]!;
    expect(loaded.preparation).toEqual(preparation); expect(isIssuedGeneralImageMethodRegionPreparationSummary(loaded.preparation)).toBe(false);
    expect(isIssuedGeneralImageCollectionItemResultReceipt(loaded.terminal)).toBe(false); expect(JSON.stringify(rows)).toBe(bytes);
    const failed = { ...item, executionState: 'needs-repair', deliveryState: 'not-ready', terminal: { ...item.terminal, outcome: 'needs-repair', result: null } };
    expect(readStoredCollectionItems(f.rows(header, failed), header)[0]!.preparation).toEqual(preparation);
    for (const changed of [{ ...preparation, sourceDigest: hash('0') }, { ...preparation, protectionDigest: hash('0') },
      { ...preparation, referenceWitness: { ...preparation.referenceWitness, slotName: 'other' } }, { ...preparation, referenceWitness: { ...preparation.referenceWitness, canonicalPngDigest: hash('0') } },
      { ...preparation, proofRevision: 'sam-support-reuse-v1' }, { ...preparation, referenceWitnessDigest: undefined }]) {
      expect(() => readStoredCollectionItems(f.rows(header, { ...item, preparation: changed }), header)).toThrow();
    }
    expect(() => readStoredCollectionItems(f.rows(header, { ...item, terminal: { ...item.terminal, result: { ...item.terminal.result, preparation: { ...preparation, supportKey: hash('0') } } } }), header)).toThrow();
    expect(() => readStoredCollectionItems(f.rows(header, { ...item, repair: { phase: 'original-negative', negative: repairFixture().negative } }), header)).toThrow();
  });
});
