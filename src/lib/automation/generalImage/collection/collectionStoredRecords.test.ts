import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, IMAGE_COLLECTION_METADATA_LIMIT_BYTES, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { isIssuedGeneralImageCollectionItemResultReceipt, isIssuedGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import { collectionEpoch, collectionRowsFor, headerEnvelope, itemEnvelope, readCollectionSpool, readStoredCollectionHeader,
  readStoredCollectionItems, sameCollectionFence, validCollectionFence, ZERO_COLLECTION_BUDGET, type StoredCollectionHeader, type StoredCollectionItem } from './collectionStoredRecords';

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

const readHeader = (rows: ImageCollectionRows) => readStoredCollectionHeader(rows, 'project', 'collection');

describe('closed collection storage readers', () => {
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
