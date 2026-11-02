import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION, type GeneralImageCollectionExecutionCapability } from '@/lib/automation/generalImage/collection/collectionExecuteTypes';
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

async function fixture(withReference = false, prepared = false, preparedReference = false) {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))! };
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: withReference ? [{ name: 'logo', required: true }] : [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  if (prepared || preparedReference) Object.assign(definition, { schema: preparedReference ? 'general-image-method-v4' : 'general-image-method-v3', regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } });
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

const compactCapability = Object.freeze({ version: GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION, ready: true, supportedSchemas: ['general-image-method-v1'] as const });
const executionStatus = (capability: GeneralImageCollectionExecutionCapability | null = compactCapability) => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, ...(capability ? { collectionExecution: capability } : {}) });

describe('genuine collection attempt wrapper', () => {
  beforeEach(() => { vi.mocked(runGeneralImageFiniteMethod).mockReset(); });
  it('requires dedicated V4 capability before child admission, without using compact execution', async () => {
    const f = await fixture(true, false, true); f.worker.executeItem = vi.fn();
    vi.mocked(f.worker.status).mockResolvedValue(executionStatus());
    expect(await runGeneralImageCollectionItem(f.worker, f.input)).toMatchObject({ outcome: 'unresolved', itemReceipt: null });
    expect(f.worker.admitItem).not.toHaveBeenCalled(); expect(runGeneralImageFiniteMethod).not.toHaveBeenCalled(); expect(f.worker.executeItem).not.toHaveBeenCalled();
    f.reference?.release();
  });
  it('binds V4 preparation to the current collection reference without resending reference pixels', async () => {
    const f = await fixture(true, false, true); if (!f.reference) throw new Error('Reference fixture required');
    const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }] };
    f.worker.executeItem = vi.fn(); f.worker.prepareMethodRegion = vi.fn().mockRejectedValue(new Error('Fixture stops at preparation'));
    vi.mocked(f.worker.status).mockResolvedValue({ ...executionStatus(), methodPreparedReference: capability });
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (_ports, input) => {
      expect(input.executeOriginalPython).toBeUndefined(); expect(input.reference).toBe(f.reference); expect(input.task.budgets).toEqual(f.item.budgets);
      expect(await input.prepare!()).toBeNull();
      throw new Error('Fixture ends before execution');
    });
    await runGeneralImageCollectionItem(f.worker, f.input);
    expect(f.worker.admitItem).toHaveBeenCalledOnce(); expect(f.input.onAdmitted).toHaveBeenCalledOnce();
    expect(f.worker.prepareMethodRegion).toHaveBeenCalledOnce();
    const [request, signal, parseCapability] = vi.mocked(f.worker.prepareMethodRegion).mock.calls[0]!;
    expect(request.referencePreparation).toEqual({ kind: 'collection-reference', referenceSetDigest: f.reference.referenceSetDigest });
    expect(request.referencePreparation).not.toHaveProperty('reference'); expect(request).not.toHaveProperty('reference');
    expect(request.collectionBinding?.referenceSetDigest).toBe(f.reference.referenceSetDigest); expect(signal).toBe(f.input.signal); expect(parseCapability).toEqual(capability);
    expect(f.worker.executeItem).not.toHaveBeenCalled(); expect(f.worker.experiment).not.toHaveBeenCalled(); expect(f.worker.propose).not.toHaveBeenCalled(); f.reference.release();
  });

  it('freezes one advertised compact route after durable admission and sends only the exact task binding', async () => {
    const f = await fixture(true); if (!f.reference) throw new Error('Reference fixture required');
    f.worker.executeItem = vi.fn().mockResolvedValue({ kind: 'candidate', pixels: f.input.source, report: { summary: 'Changed', measurements: {} } });
    vi.mocked(f.worker.status).mockResolvedValue(executionStatus());
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (_ports, input) => {
      expect(f.input.onAdmitted).toHaveBeenCalledOnce(); expect(input.reference).toBe(f.reference);
      expect(input.task.budgets).toEqual(f.item.budgets);
      vi.mocked(f.worker.status).mockResolvedValue(executionStatus(null));
      expect(input.executeOriginalPython).toBeTypeOf('function'); await input.executeOriginalPython!();
      throw new Error('Fixture ends before settlement');
    });
    await runGeneralImageCollectionItem(f.worker, f.input);
    expect(f.worker.executeItem).toHaveBeenCalledOnce(); expect(f.worker.status).toHaveBeenCalledOnce();
    const request = vi.mocked(f.worker.executeItem).mock.calls[0]![0];
    expect(Object.keys(request).sort()).toEqual(['collectionBinding', 'taskId', 'version']);
    expect(request).toEqual({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', collectionBinding: { collectionId: 'collection', manifestDigest: f.input.manifestDigest, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', referenceSetDigest: f.reference.referenceSetDigest } });
    expect(f.worker.experiment).not.toHaveBeenCalled(); expect(f.worker.imageEdit).not.toHaveBeenCalled();
    expect(f.input.budget.reserve).not.toHaveBeenCalled(); f.reference.release();
  });
  it('does not retry compact execution or fall back to the full experiment after uncertain completion', async () => {
    const f = await fixture(); f.worker.executeItem = vi.fn().mockRejectedValue(new Error('unknown completion'));
    vi.mocked(f.worker.status).mockResolvedValue(executionStatus());
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (_ports, input) => {
      await expect(input.executeOriginalPython!()).rejects.toThrow('unknown completion');
      await expect(input.executeOriginalPython!()).rejects.toThrow();
      throw new Error('Fixture remains unresolved');
    });
    expect(await runGeneralImageCollectionItem(f.worker, f.input)).toMatchObject({ outcome: 'unresolved' });
    expect(f.worker.executeItem).toHaveBeenCalledOnce(); expect(f.worker.experiment).not.toHaveBeenCalled(); expect(f.worker.propose).not.toHaveBeenCalled();
  });
  it('chooses legacy before dispatch when the dedicated capability is absent', async () => {
    const f = await fixture(); f.worker.executeItem = vi.fn();
    vi.mocked(f.worker.status).mockResolvedValue(executionStatus(null));
    vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (ports, input) => {
      expect(input.executeOriginalPython).toBeUndefined();
      vi.mocked(f.worker.status).mockResolvedValue(executionStatus());
      await ports.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'original', assets: [f.input.source] }, f.input.signal);
      throw new Error('Fixture ends before settlement');
    });
    await runGeneralImageCollectionItem(f.worker, f.input);
    expect(f.worker.executeItem).not.toHaveBeenCalled(); expect(f.worker.experiment).toHaveBeenCalledOnce(); expect(f.worker.status).toHaveBeenCalledOnce();
  });
  it('requires explicit V3 preparation parity in the frozen compact capability', async () => {
    for (const supportsV3 of [false, true]) {
      const f = await fixture(false, true); f.worker.executeItem = vi.fn();
      vi.mocked(f.worker.status).mockResolvedValue(executionStatus({ ...compactCapability, supportedSchemas: supportsV3 ? ['general-image-method-v1', 'general-image-method-v3'] : ['general-image-method-v1'] }));
      vi.mocked(runGeneralImageFiniteMethod).mockImplementationOnce(async (_ports, input) => {
        expect(input.prepare).toBeTypeOf('function');
        if (supportsV3) expect(input.executeOriginalPython).toBeTypeOf('function'); else expect(input.executeOriginalPython).toBeUndefined();
        throw new Error('Fixture ends before preparation');
      });
      await runGeneralImageCollectionItem(f.worker, f.input);
      expect(f.worker.executeItem).not.toHaveBeenCalled(); expect(f.worker.experiment).not.toHaveBeenCalled();
    }
  });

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
    const changedMember = { ...f.input.member, invocation: { ...f.input.member.invocation, referenceBindings: [{ name: 'logo', assetId: 'unregistered' }] } };
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, member: changedMember })).toMatchObject({ outcome: 'unresolved', itemReceipt: null });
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
