import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity, digestGeneralImageCollectionVisualRequirements } from './collectionProtocol';
import { createCollectionReadPorts } from './collectionReadPorts';
import { createCollectionReviewReadPorts } from './collectionReviewReadPorts';
import { createCollectionReviewPreview, GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES } from './collectionReviewPreview';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionCanaryPreviewToken, GeneralImageCollectionCheckedResult } from './collectionStoreTypes';
import type { GeneralImageCollectionManifest, GeneralImageCollectionResultIdentity } from './collectionTypes';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

const hash = (n: number) => n.toString(16).padStart(64, '0');
const sourcePixels = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const resultPixels = new Uint8Array([80, 140, 250, 1, 44, 55, 66, 0]);
const blob = (bytes: Uint8Array) => new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(count = 1, legacy = false, written = false) {
  const sourceBytes = encodeRgba8Png({ width: 2, height: 1, data: sourcePixels });
  const resultBytes = encodeRgba8Png({ width: 2, height: 1, data: resultPixels });
  const sourcePixelDigest = await sha256Bytes(sourcePixels), candidatePixelDigest = await sha256Bytes(resultPixels);
  const pair = await createCollectionReviewPreview(blob(sourceBytes), blob(resultBytes), { width: 2, height: 1, sourcePixelDigest, candidatePixelDigest });
  let preview = pair.png;
  if (legacy) {
    const data = new Uint8Array(256 * 128 * 4);
    for (let index = 0; index < data.length; index += 4) data.set(resultPixels.subarray(0, 4), index);
    preview = blob(encodeRgba8Png({ width: 256, height: 128, data }));
  }
  const previewBytes = new Uint8Array(await preview.arrayBuffer());
  const previewPngDigest = await sha256Bytes(previewBytes);
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present',
    excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] }; const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection',
    members: Array.from({ length: count }, (_, index) => ({ kind: 'image' as const, memberId: `member-${index}`, index,
      source: { originalSha256: hash(index + 1), sourcePixelDigest, width: 2, height: 1, encodedBytes: sourceBytes.length,
        decodeRevision: 'general-image-raster-decode-v1' as const }, invocation: structuredClone(invocation), invocationDigest })),
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null,
      definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photo', visualRequirements: [{ id: 'look', text: 'Visible tint' }],
    sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
    budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const visualRequirementsDigest = await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements);
  const candidatePngDigest = await sha256Bytes(resultBytes);
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch',
    forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const retained = { modelMicros: count * 10, imageMicros: 0, totalMicros: count * 10 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: true,
    parentReceipt: { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1,
      ledgerRevision: count + 1, retained, authorizedMemberIds: manifest.members.map(member => member.memberId), canaryMemberId: 'member-0', continued: true, stopped: true },
    retainedBudget: retained, ledgerRevision: count + 1, balanceRevision: count + 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0 };
  const items: StoredCollectionItem[] = await Promise.all(manifest.members.map(async (member): Promise<StoredCollectionItem> => {
    if (member.kind !== 'image') throw new Error('An image fixture is required.');
    const binding = { collectionId: 'collection', manifestDigest, admissionId: 'admission', executionEpoch: 1,
      memberId: member.memberId, attemptId: `attempt-${member.index}` };
    const result: GeneralImageCollectionResultIdentity = { collectionId: 'collection', memberId: member.memberId, attemptId: binding.attemptId,
      executionEpoch: 1, manifestDigest, sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest,
      methodContentDigest: manifest.method.contentDigest, invocationDigest, candidatePixelDigest, candidatePngDigest, visualRequirementsDigest, reviewReceiptId: hash(600 + member.index) };
    const budget = { modelMicros: 10, imageMicros: 0, totalMicros: 10 };
    return { memberId: member.memberId, index: member.index, name: `photo-${member.index}.png`, revision: 3, executionState: 'ready',
      deliveryState: written ? 'written' : 'awaiting-destination', sourceRequired: false, attemptId: binding.attemptId, taskId: `task-${member.index}`,
      deadlineAt: 100, reason: null, active: false, reservedBytes: 0, metadataHoldBytes: 0, budget, leaseEpoch: null,
      admission: { ...binding, ledgerId: 'ledger', ledgerRevision: 1, taskId: `task-${member.index}`, sourceIdentity: member.source,
        methodContentDigest: manifest.method.contentDigest, invocationDigest, visualRequirementsDigest, budgets: budget, deadlineAt: 100, isCanary: member.index === 0 },
      terminal: { collectionBinding: binding, ledgerId: 'ledger', ledgerRevision: member.index + 2, taskId: `task-${member.index}`, outcome: 'ready',
        dispatch: 'dispatched', retained: { modelMicros: (member.index + 1) * 10, imageMicros: 0, totalMicros: (member.index + 1) * 10 }, conclusive: true, result },
      attempts: [], deliveryHistory: [], deliveryIntent: written ? { collectionId: 'collection', memberId: member.memberId, attemptId: binding.attemptId,
        resultDigest: await digestGeneralImageCollectionResultIdentity(result), destinationId: 'destination', directoryName: 'job',
        entryName: `photo-${member.index}.png`, candidatePngDigest, pngBytes: resultBytes.length, intentId: `intent-${member.index}` } : null,
      sourcePngDigest: written ? null : await sha256Bytes(sourceBytes), previewPngDigest, overlayPngDigest: null,
      ...(legacy ? {} : { reviewPreview: pair.metadata }) };
  }));
  let fullReads = 0; const previewReads: string[] = [];
  class FullSizeBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { fullReads++; throw new Error('Full-size bytes must not be read.'); } }
  const spool = items.map(item => {
    class PreviewBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { previewReads.push(item.memberId); return super.arrayBuffer(); } }
    return { id: collectionSpoolKey('project', 'collection', item.memberId), storageVersion: 1 as const,
      sourcePng: written ? null : new FullSizeBlob([Uint8Array.from(sourceBytes).buffer], { type: 'image/png' }),
      resultPng: written ? null : new FullSizeBlob([Uint8Array.from(resultBytes).buffer], { type: 'image/png' }),
      previewPng: new PreviewBlob([Uint8Array.from(previewBytes).buffer], { type: 'image/png' }), overlayPng: null };
  });
  const holder = { value: { header, items, rows: { headers: [], items: [], sources: [], spool } } as CollectionStoreState, deleted: false };
  const ports: CollectionStoreInternals = { load: async () => { if (holder.deleted) throw new Error('Collection deleted.'); return holder.value; },
    isCurrent: async (expectedFence, memberId, revision) => !holder.deleted && JSON.stringify(expectedFence) === JSON.stringify(holder.value.header.fence)
      && holder.value.items.some(item => item.memberId === memberId && item.revision === revision),
    mutate: async () => { throw new Error('Review readers do not mutate storage.'); } };
  return { api: createCollectionReviewReadPorts(ports), accepted: createCollectionReadPorts(ports), holder, header, items, spool, pair,
    previewBytes, previewReads, fullReads: () => fullReads, input: { fence, offset: 0, limit: 25 } };
}

describe('bounded collection display review pages', () => {
  it('issues frozen before/after display tokens without full-size reads or execution/delivery authority', async () => {
    const f = await fixture(); const [entry] = await f.api.readReviewPage(f.input); const token = entry!.preview!;
    expect(entry!.item.memberId).toBe('member-0'); expect(entry!.item).not.toHaveProperty('reviewPreview');
    expect(Object.isFrozen(entry)).toBe(true); expect(Object.isFrozen(token.png)).toBe(true);
    expect(token).toMatchObject({ kind: 'before-after', width: 192, height: 96,
      beforeRect: { x: 0, y: 0, width: 96, height: 96 }, afterRect: { x: 96, y: 0, width: 96, height: 96 } });
    expect(await f.api.isReviewPreviewCurrent(token)).toBe(true); expect(await f.api.isReviewPreviewCurrent({ ...token })).toBe(false);
    expect(f.accepted.isIssuedResult(token as unknown as GeneralImageCollectionCheckedResult)).toBe(false);
    expect(await f.accepted.isCanaryCurrent(token as unknown as GeneralImageCollectionCanaryPreviewToken)).toBe(false);
    expect(token).not.toHaveProperty('identity'); expect(token).not.toHaveProperty('source'); expect(f.fullReads()).toBe(0);
    const decoded = await decodeRgba8Png(new Uint8Array(await token.png.arrayBuffer()));
    expect(decoded.data.subarray((24 * 192) * 4, (24 * 192) * 4 + 4)).toEqual(sourcePixels.subarray(0, 4));
    expect(decoded.data.subarray((24 * 192 + 60) * 4, (24 * 192 + 60) * 4 + 4)).toEqual(sourcePixels.subarray(4, 8));
  });

  it('decodes at most one page of a 500-member collection within the page PNG byte ceiling', async () => {
    const f = await fixture(500, false, true); const entries = await f.api.readReviewPage({ ...f.input, offset: 75, limit: 25 });
    expect(entries).toHaveLength(25); expect(entries[0]!.item.memberId).toBe('member-75'); expect(entries[24]!.item.memberId).toBe('member-99');
    expect(f.previewReads).toEqual(Array.from({ length: 25 }, (_, index) => `member-${75 + index}`));
    expect(entries.reduce((sum, entry) => sum + (entry.preview?.png.size ?? 0), 0)).toBeLessThanOrEqual(25 * GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES);
    expect(f.fullReads()).toBe(0); expect(await f.api.readReviewPage({ ...f.input, offset: 500 })).toEqual([]);
    for (const [offset, limit] of [[-1, 1], [0, 0], [0, 26], [0.5, 1], [0, Number.NaN]]) {
      await expect(f.api.readReviewPage({ fence: f.input.fence, offset: offset!, limit: limit! })).rejects.toThrow();
    }
  });

  it('retains written before/after review after full-size source and result bytes are released', async () => {
    const f = await fixture(1, false, true); const [entry] = await f.api.readReviewPage(f.input);
    expect(entry!.item.deliveryState).toBe('written'); expect(entry!.preview?.kind).toBe('before-after');
    expect(f.spool[0]!.sourcePng).toBeNull(); expect(f.spool[0]!.resultPng).toBeNull(); expect(f.fullReads()).toBe(0);
  });

  it('labels and resamples legacy previews as bounded result-only displays', async () => {
    const f = await fixture(1, true); const [entry] = await f.api.readReviewPage(f.input); const token = entry!.preview!;
    expect(token).toMatchObject({ kind: 'result-only', width: 96, height: 48, beforeRect: null,
      afterRect: { x: 0, y: 0, width: 96, height: 48 } });
    expect(token.png.size).toBeLessThanOrEqual(GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES);
    expect((await decodeRgba8Png(new Uint8Array(await token.png.arrayBuffer()))).data.subarray(0, 4)).toEqual(resultPixels.subarray(0, 4));
    expect(f.fullReads()).toBe(0);
  });

  it('keeps metadata readable when tiles are missing, corrupt or bound to another source/result', async () => {
    for (const change of ['missing', 'malformed', 'source', 'candidate', 'digest', 'bytes', 'dimensions'] as const) {
      const f = await fixture(); const item = f.items[0]!; const spool = f.spool[0]!;
      const wrongDimensions = blob(encodeRgba8Png({ width: 96, height: 96, data: new Uint8Array(96 * 96 * 4) }));
      const digest = await sha256Bytes(new Uint8Array(await wrongDimensions.arrayBuffer()));
      f.holder.value = { ...f.holder.value, items: [{ ...item, previewPngDigest: change === 'dimensions' ? digest : item.previewPngDigest,
        reviewPreview: change === 'malformed' ? {} : { ...f.pair.metadata,
          ...(change === 'source' ? { sourcePixelDigest: hash(90) } : {}), ...(change === 'candidate' ? { candidatePixelDigest: hash(91) } : {}),
          ...(change === 'digest' ? { previewPngDigest: hash(92) } : {}), ...(change === 'dimensions' ? { previewPngDigest: digest } : {}) } }],
        rows: { ...f.holder.value.rows, spool: [{ ...spool, previewPng: change === 'missing' ? null
          : change === 'bytes' || change === 'dimensions' ? wrongDimensions : spool.previewPng }] } };
      const [entry] = await f.api.readReviewPage(f.input);
      expect(entry!.item.memberId).toBe(item.memberId); expect(entry!.preview).toBeNull(); expect(f.fullReads()).toBe(0);
    }
  });

  it('does not treat malformed new metadata as a legacy preview or accept an altered result identity', async () => {
    const f = await fixture(1, true); const item = f.items[0]!;
    f.holder.value = { ...f.holder.value, items: [{ ...item, reviewPreview: undefined }] };
    expect((await f.api.readReviewPage(f.input))[0]!.preview).toBeNull();
    f.holder.value = { ...f.holder.value, items: [{ ...item, terminal: { ...item.terminal!,
      result: { ...item.terminal!.result!, methodContentDigest: hash(99) } } }] };
    expect((await f.api.readReviewPage(f.input))[0]!.preview).toBeNull();
  });

  it('revokes issued tokens on revision/deletion changes and refuses stale asynchronous page results', async () => {
    const f = await fixture(); const token = (await f.api.readReviewPage(f.input))[0]!.preview!;
    f.holder.value = { ...f.holder.value, items: [{ ...f.items[0]!, revision: f.items[0]!.revision + 1 }] };
    expect(await f.api.isReviewPreviewCurrent(token)).toBe(false);
    f.holder.value = { ...f.holder.value, items: f.items, header: { ...f.header, fence: { ...f.header.fence, generation: f.header.fence.generation + 1 } } };
    expect(await f.api.isReviewPreviewCurrent(token)).toBe(false);
    f.holder.value = { ...f.holder.value, header: f.header }; f.holder.deleted = true;
    expect(await f.api.isReviewPreviewCurrent(token)).toBe(false); f.holder.deleted = false;
    const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    f.holder.value = { ...f.holder.value, rows: { ...f.holder.value.rows, spool: [{ ...f.spool[0]!,
      previewPng: new PendingBlob([Uint8Array.from(f.previewBytes).buffer], { type: 'image/png' }) }] } };
    const pending = f.api.readReviewPage(f.input); await entered.promise;
    f.holder.value = { ...f.holder.value, items: [{ ...f.items[0]!, revision: f.items[0]!.revision + 1 }] };
    gate.resolve(); const [entry] = await pending;
    expect(entry!.item.revision).toBe(f.items[0]!.revision + 1); expect(entry!.preview).toBeNull();
  });

  it('discards a page when the collection is deleted while a preview read is pending', async () => {
    const f = await fixture(); const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    f.holder.value = { ...f.holder.value, rows: { ...f.holder.value.rows, spool: [{ ...f.spool[0]!,
      previewPng: new PendingBlob([Uint8Array.from(f.previewBytes).buffer], { type: 'image/png' }) }] } };
    const pending = f.api.readReviewPage(f.input); await entered.promise; f.holder.deleted = true; gate.resolve();
    expect(await pending).toEqual([]);
  });
});
