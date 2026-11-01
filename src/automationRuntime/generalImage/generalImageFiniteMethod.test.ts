import { sha256Text } from '@/lib/automation/core/digest';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { describe, expect, it, vi } from 'vitest';
import { generalImageTestTurn, GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { runGeneralImageFiniteMethod, type GeneralImageFiniteMethodInput, type GeneralImageFiniteMethodWorker } from './generalImageFiniteMethod';

async function fixture(kind: 'cohort' | 'collection') {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([30, 40, 50, 1]))! };
  const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([90, 40, 50, 1]))!;
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const input: GeneralImageFiniteMethodInput = { kind, task: { method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], routingPolicy: GENERAL_IMAGE_TEST_POLICY, imageService: null, serviceContextDigest: null, budgets: { modelMicros: 5_000_000, imageMicros: 0, totalMicros: 5_000_000 } }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), requirementsDigest: 'a'.repeat(64), source, taskId: 'task', signal: new AbortController().signal, isCanary: true, budget: { reserve: vi.fn().mockResolvedValue({ dispatched: vi.fn(), releaseNotSent: vi.fn() }) }, preview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) };
  const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels, report: { summary: 'Changed', measurements: {} } }), imageEdit: vi.fn(), propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Tint visible.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] })) };
  return { input, worker, pixels };
}

describe('source-neutral finite method executor', () => {
  it.each(['cohort', 'collection'] as const)('keeps %s identity in its wrapper and gives it the actual candidate digest', async kind => {
    const f = await fixture(kind);
    const result = await runGeneralImageFiniteMethod(f.worker, f.input);
    expect(result).toMatchObject({ status: 'ready', candidateDigest: await digestGeneralImagePixels(f.pixels) });
    if (kind === 'cohort' && result.status === 'ready') {
      const turn = await vi.mocked(f.worker.propose).mock.results[0]!.value;
      expect(result.reviewReceiptId).toBe(await sha256Text(JSON.stringify({ receipt: parseGeneralImageModelReceipt(turn.receipt), sourceDigest: await digestGeneralImagePixels(f.input.source), candidateDigest: result.candidateDigest, requirementsDigest: f.input.requirementsDigest, review: turn.proposal }), { domain: 'general-image-cohort-review-receipt-v1' }));
    }
    const [request, _signal, candidateDigest] = vi.mocked(f.worker.propose).mock.calls[0]!;
    expect(request).not.toHaveProperty('cohortBinding');
    expect(request).not.toHaveProperty('collectionBinding');
    expect(request).toMatchObject({ journal: [], observations: [], feedback: '', previousProgram: null, routing: { route: 'expert-critic', reason: kind === 'cohort' ? 'cohort-canary' : 'collection-canary' } });
    expect(candidateDigest).toBe(await digestGeneralImagePixels(f.pixels));
  });

  it('does not dispatch computation after Stop', async () => {
    const f = await fixture('collection'); const abort = new AbortController(); abort.abort();
    expect(await runGeneralImageFiniteMethod(f.worker, { ...f.input, signal: abort.signal })).toMatchObject({ status: 'unresolved' });
    expect(f.worker.experiment).not.toHaveBeenCalled();
    expect(f.worker.propose).not.toHaveBeenCalled();
  });
});
