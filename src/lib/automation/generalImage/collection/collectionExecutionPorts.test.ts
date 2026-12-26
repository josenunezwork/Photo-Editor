import { verifyStoredCollectionQuality } from './collectionQualityStorage';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { issueGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG } from './collectionReferenceStorage';
import { collectionStageReservationBytes, collectionAttemptReservationBytes } from './collectionPixelCodec';
import { digestGeneralImageCollectionReferenceSet, projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { parseCollectionReviewPreviewMetadata } from './collectionReviewPreview';
import { collectionAttemptBudget, collectionHeldBudget } from './collectionAccounting';
import { createCollectionExecutionPorts } from './collectionExecutionPorts';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionItemReceipt,
  issueGeneralImageCollectionItemResultReceipt, issueGeneralImageCollectionReceipt } from './collectionProtocol';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import type { GeneralImageCollectionLease } from './collectionStoreTypes';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

const zero = { modelMicros: 0, imageMicros: 0, totalMicros: 0 };
const hash = (n: number) => n.toString(16).padStart(64, '0');
async function fixture(preparedReference = false) {
  const baseDefinition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint photo', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const model = { modelId: 'sam', checkpointSha256: hash(90), executionRevision: 'native-v1' };
  const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [model] };
  const definition: GeneralImageMethodDefinition = preparedReference ? { ...baseDefinition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }],
    regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } } : baseDefinition;
  const invocation = { parameters: [], referenceBindings: preparedReference ? [{ name: 'logo', assetId: 'collection-reference' }] : [] }; const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const sourcePixels = new Uint8Array([10, 20, 30, 1]); const sourceBytes = encodeRgba8Png({ width: 1, height: 1, data: sourcePixels });
  const source = { originalSha256: await sha256Bytes(sourceBytes), sourcePixelDigest: await sha256Bytes(sourcePixels), width: 1, height: 1, encodedBytes: sourceBytes.length, decodeRevision: 'general-image-raster-decode-v1' as const };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: ['one', 'two'].map((memberId, index) => ({ memberId, index, kind: 'image' as const, source: { ...source }, invocation: structuredClone(invocation), invocationDigest })),
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition },
    goal: 'Tint photos', visualRequirements: [{ id: 'look', text: 'Color changes' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null,
    routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' }, ...(preparedReference ? { sharedReference: { version: 'general-image-collection-reference-v1' as const, executionRevision: 'fixed-png-reference-v1' as const, assetId: 'collection-reference' as const, source, canonicalPngDigest: source.originalSha256, canonicalPngBytes: sourceBytes.length, bindings: [{ name: 'logo', assetId: 'collection-reference' as const }] } } : {}) };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const referenceSetDigest = manifest.sharedReference ? await digestGeneralImageCollectionReferenceSet(manifest.sharedReference) : undefined;
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, ledgerRevision: 1, retained: zero, authorizedMemberIds: ['one', 'two'], canaryMemberId: 'one', continued: true, stopped: false })!;
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, parentReceipt: parent, retainedBudget: zero, ledgerRevision: 1, balanceRevision: 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0, ...(referenceSetDigest ? { reference: { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: 'ready' as const, referenceSetDigest, reservedBytes: 0, thumbnailPngDigest: hash(80), lastRegistration: { version: 'general-image-v13' as const, schema: 'general-image-collection-reference-registration-v1' as const, collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, referenceSetDigest, registrationId: 'registration' } } } : {}) };
  const items: StoredCollectionItem[] = manifest.members.map(member => ({ memberId: member.memberId, index: member.index, name: `${member.memberId}.png`, revision: 1, executionState: 'unattempted', deliveryState: 'not-ready', sourceRequired: false, attemptId: null, taskId: null, deadlineAt: null, reason: null, deliveryIntent: null,
    active: false, reservedBytes: 1234, metadataHoldBytes: 0, budget: zero, admission: null, terminal: null, attempts: [], deliveryHistory: [], leaseEpoch: 'lease', sourcePngDigest: source.originalSha256, previewPngDigest: null, overlayPngDigest: null }));
  const holder = { state: { header, items, rows: { headers: [], items: [], sources: [], spool: items.map(item => ({ id: collectionSpoolKey('project', 'collection', item.memberId), storageVersion: 1, sourcePng: new Blob([Uint8Array.from(sourceBytes).buffer], { type: 'image/png' }), resultPng: null, previewPng: null, overlayPng: null })) } } as CollectionStoreState };
  const ports: CollectionStoreInternals = { load: async () => holder.state, isCurrent: async () => true,
    async mutate(_fence, work) { const mutation = work(holder.state); const nextHeader = { ...(mutation.header ?? holder.state.header), revision: holder.state.header.revision + 1 };
      holder.state = { ...holder.state, header: nextHeader, items: holder.state.items.map(item => mutation.items?.find(next => next.memberId === item.memberId) ?? item),
        rows: { ...holder.state.rows, spool: mutation.spool ? [...holder.state.rows.spool.filter(row => !mutation.spool!.some(next => next.id === (row as { id: string }).id)), ...mutation.spool] : holder.state.rows.spool } }; return mutation.result(holder.state); } };
  let owner = 'lease'; const lease = {} as GeneralImageCollectionLease;
  const api = createCollectionExecutionPorts(ports, () => owner, async () => null);
  const write = (id = 'one') => ({ fence: holder.state.header.fence, memberId: id, expectedRevision: holder.state.items.find(item => item.memberId === id)!.revision, stillAuthorized: () => true });
  const reserve = async (id = 'one') => api.reserveAttempt({ ...write(id), attemptId: `attempt-${id}`, taskId: `task-${id}`, deadlineAt: Date.now() + 60_000, budget: collectionAttemptBudget(manifest, id === 'one') }, lease);
  const admit = async (id = 'one', revision = 2) => { const item = holder.state.items.find(item => item.memberId === id)!; const member = manifest.members[item.index]!; if (member.kind !== 'image') throw new Error('image');
    const receipt = issueGeneralImageCollectionItemReceipt({ collectionId: 'collection', manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: id, attemptId: item.attemptId!, ledgerId: 'ledger', ledgerRevision: revision, taskId: item.taskId!, sourceIdentity: member.source,
      methodContentDigest: manifest.method.contentDigest, invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), budgets: item.budget, deadlineAt: item.deadlineAt!, isCanary: id === 'one', ...(referenceSetDigest ? { referenceSetDigest } : {}) })!;
    await api.recordItemReceipt({ ...write(id), receipt }, lease); return receipt; };
  return { api, holder, lease, parent, manifest, capability, model, referenceSetDigest, sourceBytes, write, reserve, admit, setOwner: (value: string) => { owner = value; } };
}

describe('collection execution persistence boundaries', () => {
  it('generates review provenance only from the checked original and accepted candidate at commit', async () => {
    const f = await fixture(); await f.reserve(); await f.admit(); const item = f.holder.state.items[0]!;
    const member = f.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
    const candidatePixels = new Uint8Array([90, 80, 70, 1]); const bytes = encodeRgba8Png({ width: 1, height: 1, data: candidatePixels });
    const identity = { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, memberId: 'one', attemptId: item.attemptId!, executionEpoch: 1,
      sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: f.manifest.method.contentDigest,
      invocationDigest: member.invocationDigest, candidatePixelDigest: await sha256Bytes(candidatePixels), candidatePngDigest: await sha256Bytes(bytes),
      visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(f.manifest.visualRequirements), reviewReceiptId: hash(90) };
    const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: item.attemptId! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: item.taskId!, outcome: 'ready', dispatch: 'dispatched', retained: zero, conclusive: true, result: identity })!;
    const resultPng = new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
    const previews = [await createGeneralImagePreview(encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 1]))!, 'source', 'source'), await createGeneralImagePreview(encodeGeneralImagePixels(1, 1, candidatePixels)!, 'candidate', 'candidate')];
    const qualityReviewContext = (await createGeneralImageQualityReviewContext({ taskId: item.taskId!, intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: member.source.sourcePixelDigest, candidateSha256: identity.candidatePixelDigest, sourceWidth: 1, sourceHeight: 1 }, previews, [{ viewId: 'source-view', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-view', previewIndex: 1, kind: 'individual-full' }]))!;
    const qualityEvidence = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: qualityReviewContext.viewSetDigest, findings: [] };
    await expect(f.api.commitAttempt({ ...f.write(), receipt, resultPng, qualityEvidence, qualityReviewContext: { ...qualityReviewContext, taskId: 'wrong-child' } }, f.lease)).rejects.toThrow('identity mismatch');

    await expect(f.api.commitAttempt({ ...f.write(), receipt, resultPng, reviewPreview: {} } as Parameters<typeof f.api.commitAttempt>[0], f.lease)).rejects.toThrow('Caller review provenance');
    await f.api.commitAttempt({ ...f.write(), receipt, resultPng, qualityEvidence, qualityReviewContext, previewPng: new Blob(['untrusted caller preview']) }, f.lease);
    const saved = f.holder.state.items[0]!; const metadata = parseCollectionReviewPreviewMetadata(saved.reviewPreview)!;
    expect(metadata).toMatchObject({ width: 192, height: 96, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: identity.candidatePixelDigest });
    expect(saved.previewPngDigest).toBe(metadata.previewPngDigest); expect(saved.terminal!.result).toEqual(identity);
    expect(saved.qualityEvidence).toEqual(qualityEvidence); expect(saved.qualityReviewContext).toEqual(qualityReviewContext);
    await expect(verifyStoredCollectionQuality(f.holder.state, saved)).resolves.toBeUndefined();
    await expect(verifyStoredCollectionQuality(f.holder.state, { ...saved, qualityEvidence: { ...qualityEvidence, viewSetDigest: hash(88) }, qualityReviewContext: { ...qualityReviewContext, viewSetDigest: hash(88) } })).rejects.toThrow('view digest');
    const row = f.holder.state.rows.spool.find(row => (row as { id: string }).id === collectionSpoolKey('project', 'collection', 'one')) as { previewPng: Blob };
    expect(row.previewPng.size).toBeLessThanOrEqual(80 * 1024); expect(await sha256Bytes(new Uint8Array(await row.previewPng.arrayBuffer()))).toBe(metadata.previewPngDigest);
  });

  it('commits AI-marked source and result PNGs and generates review preview without rejecting XMP chunks', async () => {
    const f = await fixture();
    const markedSource = embedPngExportMetadata(f.sourceBytes, fileMetadata(undefined, 'part'));
    const spoolId = collectionSpoolKey('project', 'collection', 'one');
    f.holder.state = {
      ...f.holder.state,
      rows: {
        ...f.holder.state.rows,
        spool: f.holder.state.rows.spool.map(row => (row as { id: string }).id === spoolId
          ? { ...(row as Record<string, unknown>), sourcePng: new Blob([Uint8Array.from(markedSource).buffer], { type: 'image/png' }) }
          : row),
      },
    };
    await f.reserve(); await f.admit(); const item = f.holder.state.items[0]!;
    const member = f.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
    const candidatePixels = new Uint8Array([90, 80, 70, 1]);
    const markedCandidate = embedPngExportMetadata(encodeRgba8Png({ width: 1, height: 1, data: candidatePixels }), fileMetadata(undefined, 'all'));
    const identity = { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, memberId: 'one', attemptId: item.attemptId!, executionEpoch: 1,
      sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: f.manifest.method.contentDigest,
      invocationDigest: member.invocationDigest, candidatePixelDigest: await sha256Bytes(candidatePixels), candidatePngDigest: await sha256Bytes(markedCandidate),
      visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(f.manifest.visualRequirements), reviewReceiptId: hash(90) };
    const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: item.attemptId! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: item.taskId!, outcome: 'ready', dispatch: 'dispatched', retained: zero, conclusive: true, result: identity })!;
    const resultPng = new Blob([Uint8Array.from(markedCandidate).buffer], { type: 'image/png' });
    await f.api.commitAttempt({ ...f.write(), receipt, resultPng }, f.lease);
    const saved = f.holder.state.items[0]!;
    expect(parseCollectionReviewPreviewMetadata(saved.reviewPreview)).toMatchObject({ width: 192, height: 96, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: identity.candidatePixelDigest });
    const row = f.holder.state.rows.spool.find(row => (row as { id: string }).id === spoolId) as { resultPng: Blob };
    expect(pngAiMark(new Uint8Array(await row.resultPng.arrayBuffer()))).toBe('all');
  });

  it('reserves exact worst-case allowance and requires durable original issued admission before dispatch', async () => {
    const f = await fixture(); const hold = collectionAttemptBudget(f.manifest, true);
    await expect(f.api.reserveAttempt({ ...f.write(), attemptId: 'attempt-one', taskId: 'task-one', deadlineAt: Date.now() + 60_000, budget: { ...hold, modelMicros: 1, totalMicros: 1 } }, f.lease)).rejects.toThrow();
    await f.reserve(); expect(collectionHeldBudget(f.holder.state)).toEqual(hold);
    await expect(f.api.markDispatched(f.write(), f.lease)).rejects.toThrow();
    const receipt = await f.admit(); await expect(f.api.recordItemReceipt({ ...f.write(), receipt: { ...receipt } }, f.lease)).rejects.toThrow();
    await f.api.markDispatched(f.write(), f.lease); expect(f.holder.state.items[0]!.executionState).toBe('executing');
  });

  it('replaces parent aggregate once and accounts for acknowledged concurrent holds without adding receipt totals twice', async () => {
    const f = await fixture(); await f.reserve('one'); await f.admit('one', 2); await f.reserve('two'); await f.admit('two', 3);
    const first = f.holder.state.items[0]!; const aggregate = { modelMicros: 123, imageMicros: 0, totalMicros: 123 };
    const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: first.attemptId! }, ledgerId: 'ledger', ledgerRevision: 4, taskId: first.taskId!, outcome: 'needs-repair', dispatch: 'dispatched', retained: aggregate, conclusive: true, result: null })!;
    await f.api.commitAttempt({ ...f.write(), receipt }, f.lease);
    expect(f.holder.state.header.retainedBudget).toEqual(aggregate); expect(collectionHeldBudget(f.holder.state)).toEqual(aggregate);
    await expect(f.api.commitAttempt({ ...f.write(), receipt }, f.lease)).rejects.toThrow();
  });

  it('accepts a delayed issued admission already covered by a newer aggregate without double holding it', async () => {
    const f = await fixture(); await f.reserve();
    const current = f.holder.state; const aggregate = collectionHeldBudget(current);
    f.holder.state = { ...current, header: { ...current.header, ledgerRevision: 5, balanceRevision: 5, retainedBudget: aggregate } };
    await f.admit('one', 2);
    expect(f.holder.state.header.ledgerRevision).toBe(5); expect(collectionHeldBudget(f.holder.state)).toEqual(aggregate);
  });

  it('never drops an unknown acknowledged hold and keeps pre-ACK concurrent holds separate', async () => {
    const f = await fixture(); await f.reserve('one'); await f.admit('one', 2); await f.reserve('two');
    const first = f.holder.state.items[0]!; const before = collectionHeldBudget(f.holder.state);
    const base = { collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: first.attemptId! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: first.taskId!, outcome: 'unresolved', dispatch: 'unknown', conclusive: false, result: null };
    const invalid = issueGeneralImageCollectionItemResultReceipt({ ...base, retained: zero })!;
    await expect(f.api.commitAttempt({ ...f.write(), receipt: invalid }, f.lease)).rejects.toThrow();
    expect(collectionHeldBudget(f.holder.state)).toEqual(before);
    const retained = collectionAttemptBudget(f.manifest, true);
    const valid = issueGeneralImageCollectionItemResultReceipt({ ...base, retained })!;
    await f.api.commitAttempt({ ...f.write(), receipt: valid }, f.lease);
    expect(f.holder.state.header.retainedBudget).toEqual(retained); expect(collectionHeldBudget(f.holder.state)).toEqual(before);
    expect(f.holder.state.header.stopped).toBe(true);
  });

  it('keeps acknowledgements newer than an incoming aggregate separately held until its ledger cutoff', async () => {
    const f = await fixture(); await f.reserve('one'); await f.admit('one', 2); await f.reserve('two'); await f.admit('two', 4);
    const first = f.holder.state.items[0]!; const before = collectionHeldBudget(f.holder.state);
    const retained = collectionAttemptBudget(f.manifest, true);
    const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: first.attemptId! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: first.taskId!, outcome: 'unresolved', dispatch: 'unknown', conclusive: false, retained, result: null })!;
    await f.api.commitAttempt({ ...f.write(), receipt }, f.lease);
    expect(f.holder.state.header.ledgerRevision).toBe(4); expect(f.holder.state.header.balanceRevision).toBe(3);
    expect(collectionHeldBudget(f.holder.state)).toEqual(before);
  });

  it('keeps observed overages in full and blocks every later child reservation', async () => {
    const f = await fixture(); await f.reserve(); await f.admit(); const item = f.holder.state.items[0]!;
    const over = { modelMicros: 100_000_001, imageMicros: 0, totalMicros: 100_000_001 };
    const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: item.attemptId! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: item.taskId!, outcome: 'unresolved', dispatch: 'unknown', retained: over, conclusive: false, result: null })!;
    await f.api.commitAttempt({ ...f.write(), receipt }, f.lease); expect(f.holder.state.header.retainedBudget).toEqual(over); expect(f.holder.state.header.stopped).toBe(true);
    await expect(f.reserve('two')).rejects.toThrow();
  });

  it('Stop advances revocation even when already stopped and keeps unknown admission money held', async () => {
    const f = await fixture(); await f.reserve(); const held = collectionHeldBudget(f.holder.state);
    const first = await f.api.stop(f.holder.state.header.fence, f.lease); const second = await f.api.stop(first.fence, f.lease);
    expect(second.fence.generation).toBe(first.fence.generation + 1); expect(collectionHeldBudget(f.holder.state)).toEqual(held);
    expect(f.holder.state.items[0]!.executionState).toBe('unresolved'); expect(f.holder.state.items[0]!.attempts[0]!.dispatch).toBe('unknown');
  });

  it('Resume records actual revision and authorization and refuses attempted members or old ledger floors', async () => {
    const f = await fixture(); await f.reserve(); await f.admit(); await f.api.stop(f.holder.state.header.fence, f.lease); f.setOwner('new-lease');
    const parent = issueGeneralImageCollectionReceipt({ ...f.parent, admissionId: 'parent-two', executionEpoch: 2, ledgerRevision: 8, retained: collectionHeldBudget(f.holder.state), authorizedMemberIds: ['two'], continued: true })!;
    const next = await f.api.recordParentReceipt({ fence: f.holder.state.header.fence, expectedRevision: f.holder.state.header.revision, receipt: parent, stillAuthorized: () => true }, f.lease);
    expect(next.ledgerRevision).toBe(8); expect(next.parentReceipt!.authorizedMemberIds).toEqual(['two']); expect(next.stopped).toBe(false);
    expect(f.holder.state.items[0]!.executionState).toBe('unresolved'); expect(f.holder.state.items[1]!.sourceRequired).toBe(true);
  });

  it('records worker-ledger exclusion without fabricating an execution attempt', async () => {
    const f = await fixture(); await expect(f.api.noteSourceIssue({ ...f.write('two'), reason: '' }, f.lease)).rejects.toThrow();
    await f.api.noteSourceIssue({ ...f.write('two'), reason: 'worker-ledger-not-authorized' }, f.lease);
    expect(f.holder.state.items[1]).toMatchObject({ executionState: 'unattempted', sourceRequired: true, reason: 'worker-ledger-not-authorized', attemptId: null, attempts: [] });
  });
});


async function preparedReferenceAttempt() {
  const f = await fixture(true); await f.reserve(); await f.admit(); const item = f.holder.state.items[0]!;
  const member = f.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
  const witness = projectGeneralImageCollectionReferenceWitness(f.manifest.sharedReference!, 'logo')!;
  const preparation = issueGeneralImageMethodRegionPreparationSummary({ methodContentDigest: f.manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest,
    resolvedInvocationDigest: hash(91), sourceDigest: member.source.sourcePixelDigest, sourceSha256: member.source.sourcePixelDigest, protectionDigest: null,
    effectiveMaskSha256: hash(92), model: f.model, completedOperations: 1, logicalOperations: 1, proofRevision: 'sam-source-reference-v1', supportOrigin: 'computed',
    originPreparationId: 'preparation', supportKey: hash(93), referenceWitness: witness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(witness) }, f.capability)!;
  const pixels = new Uint8Array([90, 80, 70, 1]); const bytes = encodeRgba8Png({ width: 1, height: 1, data: pixels });
  const identity = { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, memberId: 'one', attemptId: item.attemptId!, executionEpoch: 1,
    sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: f.manifest.method.contentDigest,
    invocationDigest: member.invocationDigest, candidatePixelDigest: await sha256Bytes(pixels), candidatePngDigest: await sha256Bytes(bytes),
    visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(f.manifest.visualRequirements), reviewReceiptId: hash(94), referenceSetDigest: f.referenceSetDigest!, preparation, resolvedInvocationDigest: preparation.resolvedInvocationDigest };
  const receipt = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: { collectionId: 'collection', manifestDigest: f.holder.state.header.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'one', attemptId: item.attemptId!, referenceSetDigest: f.referenceSetDigest! }, ledgerId: 'ledger', ledgerRevision: 3, taskId: item.taskId!, outcome: 'ready', dispatch: 'dispatched', retained: zero, conclusive: true, result: identity })!;
  const png = new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' }); const overlay = new Blob([Uint8Array.from(f.sourceBytes).buffer], { type: 'image/png' });
  return { ...f, member, preparation, receipt, png, overlay };
}

describe('live prepared-reference collection persistence', () => {
  it('reserves V4 support overlay capacity before source staging and paid admission', async () => {
    const f = await fixture(true); const member = f.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
    const staged = await f.api.reserveStage({ ...f.write(), sourceIdentity: member.source }, f.lease);
    expect(f.holder.state.items[0]!.reservedBytes).toBe(collectionStageReservationBytes(member.source, true));
    await f.api.stageItem({ ...f.write(), sourceIdentity: member.source, sourcePng: new Blob([Uint8Array.from(f.sourceBytes).buffer], { type: 'image/png' }) }, f.lease);
    expect(f.holder.state.items[0]!.reservedBytes).toBe(collectionAttemptReservationBytes(member.source, true));
    expect(staged.executionState).toBe('unattempted');
  });

  it('requires original issued support, current reference registration and overlay without replacing original result identity', async () => {
    const f = await preparedReferenceAttempt();
    await expect(f.api.commitAttempt({ ...f.write(), receipt: f.receipt, preparation: structuredClone(f.preparation), resultPng: f.png, preparationOverlayThumbnail: f.overlay }, f.lease)).rejects.toThrow();
    await expect(f.api.commitAttempt({ ...f.write(), receipt: f.receipt, preparation: f.preparation, resultPng: f.png }, f.lease)).rejects.toThrow('support');
    const state = f.holder.state;
    f.holder.state = { ...state, header: { ...state.header, reference: { ...state.header.reference!, lastRegistration: { ...state.header.reference!.lastRegistration!, admissionId: 'other' } } } };
    await expect(f.api.commitAttempt({ ...f.write(), receipt: f.receipt, preparation: f.preparation, resultPng: f.png, preparationOverlayThumbnail: f.overlay }, f.lease)).rejects.toThrow('registration');
    f.holder.state = state;
    await f.api.commitAttempt({ ...f.write(), receipt: f.receipt, preparation: f.preparation, resultPng: f.png, preparationOverlayThumbnail: f.overlay }, f.lease);
    expect(f.holder.state.items[0]!.preparation).toBe(f.preparation);
    expect(f.holder.state.items[0]!.terminal!.result).toEqual(f.receipt.result);
    expect(f.holder.state.items[0]!.previewPngDigest).not.toBeNull(); expect(f.holder.state.items[0]!.overlayPngDigest).not.toBeNull();
  });

  it('rechecks reference revision and Stop authorization after asynchronous pixel reads', async () => {
    for (const stop of [false, true]) {
      const f = await preparedReferenceAttempt(); let release!: () => void, entered!: () => void;
      const gate = new Promise<void>(done => { release = done; }); const started = new Promise<void>(done => { entered = done; });
      class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered(); await gate; return super.arrayBuffer(); } }
      let authorized = true;
      const pending = f.api.commitAttempt({ ...f.write(), stillAuthorized: () => authorized, receipt: f.receipt, preparation: f.preparation,
        resultPng: new PendingBlob([await f.png.arrayBuffer()], { type: 'image/png' }), preparationOverlayThumbnail: f.overlay }, f.lease);
      await started;
      if (stop) { await f.api.stop(f.holder.state.header.fence, f.lease); authorized = false; }
      else f.holder.state = { ...f.holder.state, header: { ...f.holder.state.header, reference: { ...f.holder.state.header.reference!, revision: 2 } } };
      release(); await expect(pending).rejects.toThrow(); expect(f.holder.state.items[0]!.terminal).toBeNull();
    }
  });
});
