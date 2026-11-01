import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { registerGeneralImageCollectionReference } from './generalImageCollectionReference';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { runGeneralImageCollectionItem } from './generalImageCollectionItemRunner';
import { generalImageFiniteItemBudget, runGeneralImageFiniteMethod } from './generalImageFiniteMethod';
vi.mock('./generalImageFiniteMethod', async importOriginal => ({ ...(await importOriginal<typeof import('./generalImageFiniteMethod')>()), runGeneralImageFiniteMethod: vi.fn() }));

async function fixture(withReference = false) {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))! };
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: withReference ? [{ name: 'logo', required: true }] : [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: withReference ? [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] : [] };
  const member = { kind: 'image' as const, memberId: 'member', index: 0, source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: await digestGeneralImagePixels(source), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [member], method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 5_000_000, imageMicros: 0, totalMicros: 5_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const referencePng = new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([200, 100, 50, 1]) }));
  const referencePolicy: GeneralImageCollectionReferencePolicy | undefined = withReference ? { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(referencePng), sourcePixelDigest: await sha256Bytes(new Uint8Array([200, 100, 50, 1])), width: 1, height: 1, encodedBytes: referencePng.length, decodeRevision: 'general-image-raster-decode-v1' as const }, canonicalPngDigest: await sha256Bytes(referencePng), canonicalPngBytes: referencePng.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] } : undefined;
  if (referencePolicy) Object.assign(manifest, { sharedReference: referencePolicy });
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
  const reference = referencePolicy ? await registerGeneralImageCollectionReference({ registerReference: async (request: GeneralImageCollectionReferenceRegistrationRequest, _signal: AbortSignal) => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' }) }, parent, referencePolicy, referencePng, { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true }, new AbortController().signal, () => true) : undefined;
  const deadlineAt = Date.now() + 60_000;
  const item = { collectionId: 'collection', manifestDigest, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', ledgerId: 'ledger', ledgerRevision: 2, taskId: 'task', sourceIdentity: member.source, methodContentDigest: manifest.method.contentDigest, invocationDigest: member.invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), budgets: generalImageFiniteItemBudget(manifest, true), deadlineAt, isCanary: true, ...(reference ? { referenceSetDigest: reference.referenceSetDigest } : {}) };
  const worker: GeneralImageCollectionWorkerPort = { status: vi.fn(), admitCollection: vi.fn(), resumeCollection: vi.fn(), admitItem: vi.fn().mockResolvedValue(item), continueCollection: vi.fn(), stopCollection: vi.fn(), settleItem: vi.fn(), retireItem: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() };
  const input = { manifest, manifestDigest, parent, member, attemptId: 'attempt', taskId: 'task', source, ...(reference ? { reference } : {}), deadlineAt, signal: new AbortController().signal, budget: { reserve: vi.fn() }, onAdmitted: vi.fn().mockResolvedValue(undefined) };
  return { input, worker, item, reference };
}

describe('genuine collection attempt wrapper', () => {
  beforeEach(() => { vi.mocked(runGeneralImageFiniteMethod).mockReset(); });
  it('does not treat JSON parent history as a live grant', async () => {
    const f = await fixture();
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, parent: JSON.parse(JSON.stringify(f.input.parent)) })).toMatchObject({ outcome: 'unresolved', settlement: null });
    expect(f.worker.admitItem).not.toHaveBeenCalled();
  });
  it('refuses an issued pending parent with no executable canary before admitting a child', async () => {
    const f = await fixture();
    const pending = issueGeneralImageCollectionReceipt({ ...f.input.parent, canaryMemberId: null, authorizedMemberIds: [], selection: { state: 'pending' } })!;
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, parent: pending })).toMatchObject({ outcome: 'unresolved', settlement: null });
    expect(f.worker.admitItem).not.toHaveBeenCalled(); expect(runGeneralImageFiniteMethod).not.toHaveBeenCalled();
  });

  it('requires a private current reference and binds its exact digest into execution transports', async () => {
    const f = await fixture(true); if (!f.reference) throw new Error('Reference fixture required');
    const copied = JSON.parse(JSON.stringify(f.reference));
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, reference: copied })).toMatchObject({ outcome: 'unresolved', itemReceipt: null });
    expect(f.worker.admitItem).not.toHaveBeenCalled();
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (ports, input) => {
      expect(input.reference).toBe(f.reference);
      await ports.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'bounded program', assets: [f.input.source, f.reference!.asset] }, f.input.signal);
      throw new Error('Fixture ends before settlement');
    });
    await runGeneralImageCollectionItem(f.worker, f.input);
    expect(f.input.onAdmitted).toHaveBeenCalledOnce();
    expect(vi.mocked(f.worker.experiment).mock.calls[0]![0].collectionBinding?.referenceSetDigest).toBe(f.reference.referenceSetDigest);
    vi.mocked(f.worker.admitItem).mockClear(); f.reference.release();
    expect(await runGeneralImageCollectionItem(f.worker, f.input)).toMatchObject({ outcome: 'unresolved', itemReceipt: null });
    expect(f.worker.admitItem).not.toHaveBeenCalled();
  });

  it('awaits durable admission recording before any finite execution', async () => {
    const f = await fixture();
    f.input.onAdmitted.mockRejectedValue(new Error('stale project'));
    expect(await runGeneralImageCollectionItem(f.worker, f.input)).toMatchObject({ outcome: 'unresolved', itemReceipt: expect.objectContaining({ attemptId: 'attempt' }) });
    expect(f.input.onAdmitted).toHaveBeenCalledOnce();
    expect(runGeneralImageFiniteMethod).not.toHaveBeenCalled();
    expect(f.worker.propose).not.toHaveBeenCalled();
  });
  it('uses the issued per-attempt hold and adds the exact collection binding to both execution transports', async () => {
    const f = await fixture();
    const parentBudget = { ...f.input.manifest.budgets };
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (ports, input) => {
      expect(input.task.budgets).toEqual(f.item.budgets);
      expect(input.task.budgets.modelMicros).toBeLessThan(parentBudget.modelMicros);
      await ports.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'bounded program', assets: [f.input.source] }, f.input.signal);
      await ports.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Bounded prompt', source: f.input.source, mask: null, maxCostMicros: 1 }, f.input.signal);
      throw new Error('Fixture ends before settlement');
    });
    await runGeneralImageCollectionItem(f.worker, f.input);
    const binding = { collectionId: 'collection', manifestDigest: f.input.manifestDigest, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' };
    expect(vi.mocked(f.worker.experiment).mock.calls[0]![0].collectionBinding).toEqual(binding);
    expect(vi.mocked(f.worker.imageEdit).mock.calls[0]![0].collectionBinding).toEqual(binding);
    expect(f.input.manifest.budgets).toEqual(parentBudget);
  });
  it('refuses substituted original deadlines and source pixels before execution', async () => {
    const f = await fixture();
    vi.mocked(f.worker.admitItem).mockResolvedValue({ ...f.item, deadlineAt: f.item.deadlineAt + 1 });
    expect(await runGeneralImageCollectionItem(f.worker, f.input)).toMatchObject({ outcome: 'unresolved' });
    expect(f.input.onAdmitted).not.toHaveBeenCalled();
    const changed = { ...f.input.source, ...encodeGeneralImagePixels(1, 1, new Uint8Array([11, 20, 30, 255]))! };
    vi.mocked(f.worker.admitItem).mockClear();
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, source: changed })).toMatchObject({ outcome: 'unresolved' });
    expect(f.worker.admitItem).not.toHaveBeenCalled();
  });
});
