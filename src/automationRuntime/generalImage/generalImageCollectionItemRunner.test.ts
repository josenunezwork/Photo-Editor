import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { runGeneralImageCollectionItem } from './generalImageCollectionItemRunner';
import { runGeneralImageFiniteMethod } from './generalImageFiniteMethod';
vi.mock('./generalImageFiniteMethod', () => ({ runGeneralImageFiniteMethod: vi.fn() }));

async function fixture() {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))! };
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const member = { kind: 'image' as const, memberId: 'member', index: 0, source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: await digestGeneralImagePixels(source), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [member], method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 5_000_000, imageMicros: 0, totalMicros: 5_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
  const deadlineAt = Date.now() + 60_000;
  const item = { collectionId: 'collection', manifestDigest, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', ledgerId: 'ledger', ledgerRevision: 2, taskId: 'task', sourceIdentity: member.source, methodContentDigest: manifest.method.contentDigest, invocationDigest: member.invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), budgets: manifest.budgets, deadlineAt, isCanary: true };
  const worker: GeneralImageCollectionWorkerPort = { status: vi.fn(), admitCollection: vi.fn(), resumeCollection: vi.fn(), admitItem: vi.fn().mockResolvedValue(item), continueCollection: vi.fn(), stopCollection: vi.fn(), settleItem: vi.fn(), retireItem: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() };
  const input = { manifest, manifestDigest, parent, member, attemptId: 'attempt', taskId: 'task', source, deadlineAt, signal: new AbortController().signal, budget: { reserve: vi.fn() }, onAdmitted: vi.fn().mockResolvedValue(undefined) };
  return { input, worker, item };
}

describe('genuine collection attempt wrapper', () => {
  it('does not treat JSON parent history as a live grant', async () => {
    const f = await fixture();
    expect(await runGeneralImageCollectionItem(f.worker, { ...f.input, parent: JSON.parse(JSON.stringify(f.input.parent)) })).toMatchObject({ outcome: 'unresolved', settlement: null });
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
