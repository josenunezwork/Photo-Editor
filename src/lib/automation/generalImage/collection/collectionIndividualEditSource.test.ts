import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionManifest } from './collectionManifestProtocol';
import { CollectionSourceRegistry } from './collectionSourceRegistry';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import type { GeneralImageCollectionCheckedSource, GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot } from './collectionStoreTypes';
import { consumeCollectionIndividualSourceRequest, issueCollectionIndividualSourceRequest, releaseCollectionIndividualSourceRequest, type CollectionIndividualSourceStore } from './collectionIndividualEditSource';

async function fixture(retained = true) {
  const data = Uint8Array.from([222, 13, 4, 0, 8, 90, 150, 1]);
  const encoded = encodeRgba8Png({ width: 2, height: 1, data });
  const png = new Blob([Uint8Array.from(encoded).buffer], { type: 'image/png' });
  const original = new File([png], 'private-original.png', { type: 'image/png' });
  const source = { originalSha256: await sha256Bytes(encoded), sourcePixelDigest: await sha256Bytes(data), width: 2, height: 1, encodedBytes: encoded.length, decodeRevision: 'general-image-raster-decode-v1' as const };
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const member = { kind: 'image' as const, memberId: 'member', index: 0, source, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [member], method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the selected object', visualRequirements: [{ id: 'req-1', text: 'Visible blue tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const snapshot: GeneralImageCollectionSnapshot = { fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 }, revision: 1, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest), createdAt: 1, stopped: true, counts: { total: 1, images: 1, unsupported: 0, duplicates: 0, unattempted: 0, active: 0, ready: 0, needsRepair: 1, unresolved: 0, awaitingDelivery: 0, written: 0, deliveryUncertain: 0, handoffRequested: 0, sourceRequired: 0 }, parentReceipt: null, retainedBudget: { modelMicros: 10, imageMicros: 0, totalMicros: 10 }, ledgerRevision: 1, heldBudget: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, remainingBudget: { modelMicros: 90, imageMicros: 0, totalMicros: 90 }, committedBytes: png.size, reservedBytes: 0, metadataBytes: 100 };
  const item: GeneralImageCollectionItemSnapshot = { member, memberId: member.memberId, name: original.name, revision: 3, executionState: 'needs-repair', deliveryState: 'not-ready', sourceRequired: !retained, attemptId: 'attempt', taskId: 'task', deadlineAt: 100, result: null, reason: 'raw private provider error', deliveryIntent: null };
  let row: GeneralImageCollectionItemSnapshot = item, header: GeneralImageCollectionSnapshot | null = snapshot, hostCurrent = true, retainedCurrent = true;
  const checked: GeneralImageCollectionCheckedSource = { fence: snapshot.fence, memberId: member.memberId, revision: item.revision, sourceIdentity: source, png };
  const store: CollectionIndividualSourceStore = {
    read: vi.fn(async () => header), readPage: vi.fn(async () => [row]), readSource: vi.fn(async () => retained ? checked : null), isSourceCurrent: vi.fn(async () => retainedCurrent),
  };
  const signal = new AbortController();
  const input = { store, snapshot, item, signal: signal.signal, isCurrent: () => hostCurrent };
  return { data, png, original, source, snapshot, item, checked, store, signal, input,
    setHeader: (value: GeneralImageCollectionSnapshot | null) => { header = value; }, setRow: (value: GeneralImageCollectionItemSnapshot) => { row = value; },
    setHostCurrent: (value: boolean) => { hostCurrent = value; }, setRetainedCurrent: (value: boolean) => { retainedCurrent = value; } };
}

async function ready(f: Awaited<ReturnType<typeof fixture>>, extra: Partial<Parameters<typeof issueCollectionIndividualSourceRequest>[0]> = {}) {
  const issued = await issueCollectionIndividualSourceRequest({ ...f.input, ...extra });
  if (issued.status !== 'ready') throw new Error('Expected a checked original.');
  return issued.request;
}

describe('individual edit source from inactive failed collection history', () => {
  it('prefers a checked retained original and transfers only goal, criteria and bounded recorded outcome', async () => {
    const f = await fixture(); const registry = new CollectionSourceRegistry(); const stage = vi.spyOn(registry, 'stage');
    const before = JSON.stringify({ snapshot: f.snapshot, item: f.item });
    const request = await ready(f, { registry });
    const lease = (await consumeCollectionIndividualSourceRequest(request, f.signal.signal))!;
    expect(stage).not.toHaveBeenCalled();
    expect((await decodeRgba8Png(new Uint8Array(await lease.pngBlob.arrayBuffer()))).data).toEqual(f.data);
    expect(lease.context).toEqual({ projectId: 'project', collectionId: 'collection', memberId: 'member', goal: f.snapshot.manifest.goal, visualRequirements: f.snapshot.manifest.visualRequirements, recordedFailure: { kind: 'recorded-collection-outcome', outcome: 'needs-repair' } });
    expect(JSON.stringify(lease.context)).not.toContain('private'); expect(lease.context).not.toHaveProperty('method'); expect(lease.context).not.toHaveProperty('references');
    expect(JSON.stringify({ snapshot: f.snapshot, item: f.item })).toBe(before);
    lease.release(); expect(await lease.validateCurrent()).toBe(true);
    releaseCollectionIndividualSourceRequest(request); expect(lease.isCurrent()).toBe(false);
  });
  it('consumes one private request before awaits and rejects copied tokens or another active handoff', async () => {
    const f = await fixture(); const request = await ready(f);
    expect(await consumeCollectionIndividualSourceRequest({ ...request }, f.signal.signal)).toBeNull();
    const pending = consumeCollectionIndividualSourceRequest(request, f.signal.signal);
    expect(await consumeCollectionIndividualSourceRequest(request, f.signal.signal)).toBeNull();
    expect(await issueCollectionIndividualSourceRequest(f.input)).toEqual({ status: 'refused' });
    (await pending)!.release(); releaseCollectionIndividualSourceRequest(request);
    const next = await ready(f); releaseCollectionIndividualSourceRequest(next);
  });
  it('stages only the exact attached census member without mutating saved rows', async () => {
    const f = await fixture(false); const registry = new CollectionSourceRegistry();
    await registry.census([{ memberId: 'member', ordinal: 0, file: f.original }], { isCurrent: () => true });
    const stage = vi.spyOn(registry, 'stage'); const request = await ready(f, { registry });
    const lease = (await consumeCollectionIndividualSourceRequest(request, f.signal.signal))!;
    expect(stage).toHaveBeenCalledTimes(1); expect(stage.mock.calls[0]?.[0]).toBe('member');
    lease.release(); expect(await lease.validateCurrent()).toBe(true);
    registry.remove('member'); expect(lease.isCurrent()).toBe(false); releaseCollectionIndividualSourceRequest(request);
  });
  it('requires just one explicit exact original when no retained or attached source remains', async () => {
    const f = await fixture(false);
    expect(await issueCollectionIndividualSourceRequest(f.input)).toEqual({ status: 'source-required' });
    const wrong = new File([Uint8Array.from([1, 2, 3])], f.original.name, { type: 'image/png' });
    expect(await issueCollectionIndividualSourceRequest({ ...f.input, original: wrong })).toEqual({ status: 'source-required' });
    const reencoded = encodeRgba8Png({ width: 2, height: 1, data: f.data }, { level: 0 });
    const differentOriginal = new File([Uint8Array.from(reencoded).buffer], f.original.name, { type: 'image/png' });
    expect(await issueCollectionIndividualSourceRequest({ ...f.input, original: differentOriginal })).toEqual({ status: 'source-required' });
    const request = await ready(f, { original: f.original });
    const lease = (await consumeCollectionIndividualSourceRequest(request, f.signal.signal))!;
    expect(lease.sourcePixelDigest).toBe(f.source.sourcePixelDigest); lease.release(); expect(await lease.validateCurrent()).toBe(true);
    releaseCollectionIndividualSourceRequest(request);
  });
  it('refuses active, ready and changed rows, project deletion, Forget and Erase throughout the handoff', async () => {
    for (const change of ['row', 'project', 'forget', 'erase', 'active', 'host', 'retained'] as const) {
      const f = await fixture(); const request = await ready(f); const lease = (await consumeCollectionIndividualSourceRequest(request, f.signal.signal))!;
      if (change === 'row') f.setRow({ ...f.item, revision: f.item.revision + 1 });
      if (change === 'project') f.setHeader(null);
      if (change === 'forget' || change === 'erase') f.setHeader({ ...f.snapshot, fence: { ...f.snapshot.fence, [change === 'forget' ? 'forgetEpoch' : 'eraseEpoch']: 'changed' } });
      if (change === 'active') f.setHeader({ ...f.snapshot, counts: { ...f.snapshot.counts, active: 1 } });
      if (change === 'host') f.setHostCurrent(false);
      if (change === 'retained') f.setRetainedCurrent(false);
      expect(await lease.validateCurrent()).toBe(false); lease.release(); releaseCollectionIndividualSourceRequest(request);
    }
    const f = await fixture();
    expect(await issueCollectionIndividualSourceRequest({ ...f.input, item: { ...f.item, executionState: 'ready' } })).toEqual({ status: 'refused' });
    expect(await issueCollectionIndividualSourceRequest({ ...f.input, snapshot: { ...f.snapshot, counts: { ...f.snapshot.counts, active: 1 } } })).toEqual({ status: 'refused' });
  });
  it('does not issue after host cancellation or a row change during retained-source reading', async () => {
    for (const change of ['stop', 'row'] as const) {
      const f = await fixture();
      vi.mocked(f.store.readSource).mockImplementation(async () => { if (change === 'stop') f.signal.abort(); else f.setRow({ ...f.item, revision: 4 }); return f.checked; });
      expect(await issueCollectionIndividualSourceRequest(f.input)).toEqual({ status: 'refused' });
    }
  });
});
