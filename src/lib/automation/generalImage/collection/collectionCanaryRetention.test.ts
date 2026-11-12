import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { collectionSpoolKey, imageCollectionUsage } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createCollectionDeliveryPersistence } from './collectionDeliveryPersistence';
import { releaseWrittenCanaryAfterContinue, shouldRetainUncontinuedCanary } from './collectionCanaryRetention';
import { createCollectionReadPorts } from './collectionReadPorts';
import { createCollectionReviewReadPorts } from './collectionReviewReadPorts';
import { createCollectionReviewPreview, isCollectionReviewPreviewThumbnailOnly } from './collectionReviewPreview';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity, digestGeneralImageCollectionVisualRequirements,
  issueGeneralImageCollectionDeliveryObservation, issueGeneralImageCollectionReceipt } from './collectionProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from './collectionSelectionProtocol';
import { sameCollectionFence, type StoredCollectionHeader, type StoredCollectionItem } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreMutation, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionFence } from './collectionStoreTypes';
import type { GeneralImageCollectionManifest, GeneralImageCollectionReceipt, GeneralImageCollectionResultIdentity } from './collectionTypes';

const hash = (value: number): string => value.toString(16).padStart(64, '0');
const sourcePixels = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const candidatePixels = new Uint8Array([80, 140, 250, 1, 44, 55, 66, 0]);
class TestHandle { readonly kind = 'directory' as const; }

async function fixture(sampled = false, prepared = false, continued = false) {
  vi.stubGlobal('FileSystemHandle', TestHandle);
  const sourceBytes = encodeRgba8Png({ width: 2, height: 1, data: sourcePixels });
  const resultBytes = encodeRgba8Png({ width: 2, height: 1, data: candidatePixels });
  const blob = (bytes: Uint8Array) => new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
  const model = { modelId: 'sam', checkpointSha256: hash(20), executionRevision: 'native-v1' };
  const base = { name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present', excludes: '', guidance: '',
    parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const definition: GeneralImageMethodDefinition = prepared ? { ...base, schema: 'general-image-method-v3', referenceSlots: [] as const,
    regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } }
    : { ...base, schema: 'general-image-method-v1' };
  const invocation = { parameters: [], referenceBindings: [] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const source = { originalSha256: await sha256Bytes(sourceBytes), sourcePixelDigest: await sha256Bytes(sourcePixels), width: 2, height: 1,
    encodedBytes: sourceBytes.length, decodeRevision: 'general-image-raster-decode-v1' as const };
  const target = { memberId: 'member', index: sampled ? 1 : 0, kind: 'image' as const, source, invocation, invocationDigest };
  const members = sampled ? [structuredClone({ ...target, memberId: 'first', index: 0,
    source: { ...source, originalSha256: hash(21), sourcePixelDigest: hash(22) } }), target] : [target];
  const legacy: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members,
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null,
      definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photos', visualRequirements: [{ id: 'req', text: 'Visible tint' }],
    sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
    budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  let manifest = legacy;
  if (sampled) {
    const sheet = { version: 'general-image-cohort-contact-sheet-v1' as const, width: 1152, height: 320, pngSha256: hash(23),
      cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: 2, sourceHeight: 1,
        x: index * 384, y: 0, width: 384, height: 320 })) };
    manifest = { ...legacy, canaryPolicy: { kind: 'sample-trial', version: 'general-image-collection-sample-trial-v1',
      recipeVersion: 'general-image-collection-metadata-strata-v1', memberIds: members.map(member => member.memberId), sheet,
      sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall } };
  }
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const preparation = prepared ? { methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest,
    resolvedInvocationDigest: hash(24), sourceDigest: source.sourcePixelDigest, sourceSha256: source.sourcePixelDigest, protectionDigest: null,
    effectiveMaskSha256: hash(25), model, completedOperations: 2 } : undefined;
  const identity: GeneralImageCollectionResultIdentity = { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', executionEpoch: 1,
    manifestDigest, sourceOriginalSha256: source.originalSha256, sourcePixelDigest: source.sourcePixelDigest,
    methodContentDigest: manifest.method.contentDigest, invocationDigest, candidatePixelDigest: await sha256Bytes(candidatePixels),
    candidatePngDigest: await sha256Bytes(resultBytes), visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements),
    reviewReceiptId: hash(26), ...(preparation ? { resolvedInvocationDigest: preparation.resolvedInvocationDigest, preparation } : {}) };
  const retained = { modelMicros: 30_000, imageMicros: 0, totalMicros: 30_000 };
  let parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1,
    ledgerRevision: 4, retained, authorizedMemberIds: members.map(member => member.memberId), canaryMemberId: 'member', continued, stopped: false };
  if (manifest.canaryPolicy.kind === 'sample-trial') {
    const policy = manifest.canaryPolicy;
    parent = { ...parent, selection: { state: 'selected', settlement: { schema: policy.version, collectionId: 'collection', manifestDigest,
      ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, selectionId: 'selection', selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy),
      sheetDigest: policy.sheetDigest, inputDigest: await digestGeneralImageCollectionSelectionInput(manifest), routingPolicyId: policy.routingPolicyId,
      model: policy.model, reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex: 1, chosenMemberId: 'member',
      selectionKind: 'model-choice', fallbackReason: null, decisionDigest: hash(27), reason: 'The second sampled photo is the trial',
      modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine', model: policy.model,
        reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } } } };
  }
  const fence: GeneralImageCollectionFence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection',
    forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, parentReceipt: parent,
    retainedBudget: retained, ledgerRevision: 4, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0, balanceRevision: 4,
    ...(sampled ? { selection: { status: 'selected', selectionId: 'selection' } as const } : {}) };
  const item: StoredCollectionItem = { memberId: 'member', index: target.index, name: 'photo.png', revision: 3, executionState: 'ready',
    deliveryState: 'awaiting-destination', sourceRequired: false, attemptId: 'attempt', taskId: 'task', deadlineAt: 1000, reason: null, deliveryIntent: null,
    active: false, reservedBytes: 0, metadataHoldBytes: 0, budget: retained, admission: null,
    terminal: { collectionBinding: { collectionId: 'collection', manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' },
      ledgerId: 'ledger', ledgerRevision: 3, taskId: 'task', outcome: 'ready', dispatch: 'dispatched', retained, conclusive: true, result: identity },
    attempts: [], deliveryHistory: [], leaseEpoch: null, sourcePngDigest: await sha256Bytes(sourceBytes), previewPngDigest: await sha256Bytes(resultBytes),
    overlayPngDigest: prepared ? await sha256Bytes(sourceBytes) : null, ...(preparation ? { preparation } : {}) };
  const spool = { id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1 as const, sourcePng: blob(sourceBytes),
    resultPng: blob(resultBytes), previewPng: blob(resultBytes), overlayPng: prepared ? blob(sourceBytes) : null };
  const reference = { ...spool, id: collectionSpoolKey('project', 'collection', '$reference') };
  let state: CollectionStoreState = { header, items: [item], rows: { headers: [], items: [], sources: [], spool: [spool, reference] } };
  const upsert = (rows: readonly unknown[], changed: readonly unknown[]) => [
    ...rows.filter(row => !changed.some(value => isRecord(row) && isRecord(value) && row.id === value.id)), ...changed,
  ];
  const ports: CollectionStoreInternals = {
    async load(value) { if (!sameCollectionFence(value, state.header.fence)) throw new Error('collection-stale'); return state; },
    async isCurrent(value, memberId, revision) { return sameCollectionFence(value, state.header.fence) && state.items.some(item => item.memberId === memberId && item.revision === revision); },
    async mutate<T>(value: GeneralImageCollectionFence, work: (current: CollectionStoreState) => CollectionStoreMutation<T>): Promise<T> {
      if (!sameCollectionFence(value, state.header.fence)) throw new Error('collection-stale');
      const plan = work(state);
      state = { header: { ...(plan.header ?? state.header), revision: state.header.revision + 1 },
        items: state.items.map(item => plan.items?.find(changed => changed.memberId === item.memberId) ?? item),
        rows: { ...state.rows, sources: upsert(state.rows.sources, plan.sources ?? []),
          spool: upsert(state.rows.spool, plan.spool ?? []).filter(row => !isRecord(row) || !plan.deleteSpool?.includes(String(row.id))) } };
      return plan.result(state);
    },
  };
  const reads = createCollectionReadPorts(ports);
  const delivery = createCollectionDeliveryPersistence(ports, reads);
  return { reads, delivery, ports, identity, spool, reference, item, state: () => state,
    change(work: (current: CollectionStoreState) => CollectionStoreState) { state = work(state); },
    input: () => ({ fence: state.header.fence, memberId: 'member', expectedRevision: state.items[0]!.revision }),
    async deliver() {
      await delivery.saveDestination(state.header.fence, { destinationId: 'destination', directoryName: 'job-folder', handle: new TestHandle() as unknown as FileSystemDirectoryHandle });
      const result = (await reads.readResult({ fence: state.header.fence, memberId: 'member', expectedRevision: state.items[0]!.revision }))!;
      const permit = (await delivery.issueDeliveryPermit(result))!;
      const token = await delivery.beginWriteIntent(permit, { collectionId: 'collection', memberId: 'member', attemptId: 'attempt',
        resultDigest: await digestGeneralImageCollectionResultIdentity(identity), destinationId: 'destination', directoryName: 'job-folder', entryName: 'member.png',
        candidatePngDigest: identity.candidatePngDigest, pngBytes: result.png.size, intentId: 'intent' }, () => true);
      const proof = issueGeneralImageCollectionDeliveryObservation({ intent: token.intent, observedPngDigest: identity.candidatePngDigest, observedBytes: result.png.size })!;
      await delivery.verifyWritten(token, proof, () => true);
    },
    continuedReceipt() { return issueGeneralImageCollectionReceipt({ ...state.header.parentReceipt!, continued: true,
      stopped: false, ledgerRevision: state.header.ledgerRevision + 1 })!; },
  };
}

async function attachReviewTile(f: Awaited<ReturnType<typeof fixture>>) {
  const review = await createCollectionReviewPreview(f.spool.sourcePng, f.spool.resultPng, { width: 2, height: 1,
    sourcePixelDigest: f.identity.sourcePixelDigest, candidatePixelDigest: f.identity.candidatePixelDigest });
  f.change(state => ({ ...state, items: state.items.map(item => ({ ...item, reviewPreview: review.metadata, previewPngDigest: review.metadata.previewPngDigest })),
    rows: { ...state.rows, spool: state.rows.spool.map(row => isRecord(row) && row.id === f.spool.id ? { ...row, previewPng: review.png } : row) } }));
  return { review, reader: createCollectionReviewReadPorts(f.ports) };
}

afterEach(() => vi.unstubAllGlobals());

describe('written collection canary retention', () => {
  it('keeps bound review tiles quota-counted after ordinary delivery while releasing full-size authority', async () => {
    const f = await fixture(false, false, true); const { review, reader } = await attachReviewTile(f);
    const token = (await reader.readReviewPage({ fence: f.state().header.fence, offset: 0, limit: 25 }))[0]!.preview!;
    await f.deliver();
    const current = f.state(); const row = current.rows.spool.find(row => isRecord(row) && row.id === f.spool.id);
    expect(row).toMatchObject({ sourcePng: null, resultPng: null, overlayPng: null, previewPng: review.png });
    expect(isCollectionReviewPreviewThumbnailOnly(current.header, current.items[0]!, row)).toBe(true);
    expect(imageCollectionUsage(current.rows).committedBytes - imageCollectionUsage({ ...current.rows, spool: [f.reference] }).committedBytes).toBe(review.png.size);
    expect(await reader.isReviewPreviewCurrent(token)).toBe(false);
    const page = await reader.readReviewPage({ fence: current.header.fence, offset: 0, limit: 25 });
    expect(page[0]!.preview).toMatchObject({ kind: 'before-after', width: 192, height: 96 });
    expect(await reader.isReviewPreviewCurrent(page[0]!.preview!)).toBe(true);
    expect(await f.reads.readResult(f.input())).toBeNull();
    expect(await f.reads.readCanary(f.input())).toBeNull();
  });

  it('retains full canary proof until Continue then preserves only its checked display tile', async () => {
    const f = await fixture(true, true); const { review, reader } = await attachReviewTile(f);
    await f.deliver();
    expect(await f.reads.readCanary(f.input())).not.toBeNull();
    const before = (await reader.readReviewPage({ fence: f.state().header.fence, offset: 0, limit: 25 }))[0]!.preview!;
    const receipt = f.continuedReceipt();
    await f.ports.mutate(f.state().header.fence, state => ({ ...releaseWrittenCanaryAfterContinue(state, receipt),
      header: { ...state.header, parentReceipt: receipt, ledgerRevision: receipt.ledgerRevision, retainedBudget: receipt.retained, balanceRevision: receipt.ledgerRevision },
      result: () => undefined }));
    const current = f.state(); const row = current.rows.spool.find(row => isRecord(row) && row.id === f.spool.id);
    expect(row).toMatchObject({ sourcePng: null, resultPng: null, overlayPng: null, previewPng: review.png });
    expect(isCollectionReviewPreviewThumbnailOnly(current.header, current.items[0]!, row)).toBe(true);
    expect(current.rows.spool).toContain(f.reference);
    expect(await reader.isReviewPreviewCurrent(before)).toBe(false);
    expect((await reader.readReviewPage({ fence: current.header.fence, offset: 0, limit: 25 }))[0]!.preview).not.toBeNull();
    expect(await f.reads.readCanary(f.input())).toBeNull();
    expect(releaseWrittenCanaryAfterContinue(current, receipt)).toEqual({ items: [], deleteSpool: [] });
  });

  it('keeps a stopped delivered canary inspectable through Resume and releases only in the verified Continue transaction', async () => {
    for (const sampled of [false, true]) {
      const f = await fixture(sampled, true);
      const original = (await f.reads.readCanary(f.input()))!;
      f.change(state => ({ ...state, header: { ...state.header, stopped: true, fence: { ...state.header.fence, generation: 2 },
        parentReceipt: { ...state.header.parentReceipt!, stopped: true } }, items: state.items.map(item => ({ ...item, revision: item.revision + 1 })) }));
      expect(await f.reads.isCanaryCurrent(original)).toBe(false);
      const bytes = imageCollectionUsage(f.state().rows).committedBytes;
      await f.deliver();
      expect(f.state().items[0]).toMatchObject({ deliveryState: 'written', sourcePngDigest: f.item.sourcePngDigest,
        previewPngDigest: f.item.previewPngDigest, overlayPngDigest: f.item.overlayPngDigest });
      expect(imageCollectionUsage(f.state().rows).committedBytes).toBe(bytes);
      const written = (await f.reads.readCanary(f.input()))!;
      expect(written.overlay).not.toBeNull(); expect(written.identity).toEqual(f.identity);
      expect(await f.reads.isCanaryCurrent(written)).toBe(true);
      expect(await f.delivery.issueDeliveryPermit(written)).toBeNull();
      f.change(state => ({ ...state, header: { ...state.header, stopped: false, fence: { ...state.header.fence, generation: 3 },
        parentReceipt: { ...state.header.parentReceipt!, stopped: false, admissionId: 'resumed-parent', executionEpoch: 2 } } }));
      expect(await f.reads.isCanaryCurrent(written)).toBe(false);
      const resumed = (await f.reads.readCanary(f.input()))!;
      expect(await f.reads.isCanaryCurrent(resumed)).toBe(true);
      const receipt = f.continuedReceipt();
      await f.ports.mutate(f.state().header.fence, state => ({ ...releaseWrittenCanaryAfterContinue(state, receipt),
        header: { ...state.header, parentReceipt: receipt, ledgerRevision: receipt.ledgerRevision, retainedBudget: receipt.retained, balanceRevision: receipt.ledgerRevision },
        result: () => undefined }));
      expect(f.state().items[0]).toMatchObject({ deliveryState: 'written', sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null });
      expect(f.state().items[0]?.terminal?.result).toEqual(f.identity);
      expect(f.state().rows.spool).toEqual([f.reference]);
      expect(await f.reads.isCanaryCurrent(resumed)).toBe(false);
      expect(await f.reads.readResult(f.input())).toBeNull();
      expect(imageCollectionUsage(f.state().rows).committedBytes).toBeLessThan(bytes);
      expect(releaseWrittenCanaryAfterContinue(f.state(), receipt)).toEqual({ items: [], deleteSpool: [] });
    }
  });

  it('does not release on copied, stale or substituted continued receipts', async () => {
    const f = await fixture(); await f.deliver();
    const receipt = f.continuedReceipt();
    expect(() => releaseWrittenCanaryAfterContinue(f.state(), JSON.parse(JSON.stringify(receipt)) as GeneralImageCollectionReceipt)).toThrow('collection-canary-continuation-stale');
    for (const patch of [{ collectionId: 'other' }, { manifestDigest: hash(99) }, { ledgerId: 'other' }, { admissionId: 'other' },
      { canaryMemberId: 'other' }, { ledgerRevision: 1 }, { executionEpoch: 0 }]) {
      const changed = issueGeneralImageCollectionReceipt({ ...receipt, ...patch });
      if (changed) expect(() => releaseWrittenCanaryAfterContinue(f.state(), changed)).toThrow('collection-canary-continuation-stale');
    }
    expect(f.state().rows.spool).toEqual([f.spool, f.reference]);
    const pending = issueGeneralImageCollectionReceipt({ ...receipt, continued: false })!;
    expect(releaseWrittenCanaryAfterContinue(f.state(), pending)).toEqual({ items: [], deleteSpool: [] });
  });

  it('checks exact retained terminal, source, invocation and delivered candidate identities before release', async () => {
    const f = await fixture(); await f.deliver();
    const receipt = f.continuedReceipt();
    const state = f.state(); const item = state.items[0]!;
    for (const changed of [{ ...item, taskId: 'other' }, { ...item, attemptId: 'other' }, { ...item, revision: -1 },
      { ...item, terminal: { ...item.terminal!, result: { ...f.identity, sourcePixelDigest: hash(99) } } },
      { ...item, terminal: { ...item.terminal!, result: { ...f.identity, invocationDigest: hash(99) } } },
      { ...item, deliveryIntent: { ...item.deliveryIntent!, candidatePngDigest: hash(99) } }]) {
      expect(() => releaseWrittenCanaryAfterContinue({ ...state, items: [changed] }, receipt)).toThrow('collection-canary-retained-identity-invalid');
    }
    expect(state.rows.spool).toEqual([f.spool, f.reference]);
  });

  it('releases delivered bytes normally after continuation and never retains an unchosen first member', async () => {
    for (const chosenTarget of [true, false]) {
      const f = await fixture(true, false, true);
      if (!chosenTarget) f.change(state => {
        const parent = state.header.parentReceipt!; const selection = parent.selection;
        if (selection?.state !== 'selected') throw new Error('The fixture requires a selected trial.');
        return { ...state, header: { ...state.header, parentReceipt: { ...parent, canaryMemberId: 'first',
          selection: { state: 'selected', settlement: { ...selection.settlement, chosenIndex: 0, chosenMemberId: 'first' } } } } };
      });
      expect(shouldRetainUncontinuedCanary(f.state(), f.state().items[0]!)).toBe(false);
      await f.deliver();
      expect(f.state().rows.spool).toEqual([f.reference]);
      const first = { ...f.item, memberId: 'first', index: 0 };
      f.change(state => ({ ...state, header: { ...state.header, parentReceipt: { ...state.header.parentReceipt!, continued: false } } }));
      expect(shouldRetainUncontinuedCanary(f.state(), first)).toBe(!chosenTarget);
      expect(shouldRetainUncontinuedCanary(f.state(), f.state().items[0]!)).toBe(chosenTarget);
    }
  });
});
