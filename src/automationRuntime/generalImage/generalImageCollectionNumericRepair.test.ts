import { describe, expect, it, vi } from 'vitest';
import { generalImageTestTurn, GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionRepairVariantReceipt, GeneralImageCollectionRepairTrace, GeneralImageCollectionRepairProposeRequest, GeneralImageCollectionRepairExecuteRequest } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { applyGeneralImageCollectionRepairProposal, collectionAttemptBudget, createGeneralImageCollectionRepairPolicy, digestGeneralImageCollectionRepairNegative, digestGeneralImageCollectionVisualRequirements, isIssuedGeneralImageCollectionRepairTrace } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { runGeneralImageFiniteMethod } from './generalImageFiniteMethod';
import type { GeneralImageFiniteMethodInput, GeneralImageFiniteMethodWorker, GeneralImageFiniteReviewCounters } from './generalImageFiniteTypes';
import { runGeneralImageCollectionNumericRepair } from './generalImageCollectionNumericRepair';

async function fixture() {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([30, 40, 50, 1]))! };
  const rejected = encodeGeneralImagePixels(1, 1, new Uint8Array([90, 40, 50, 1]))!;
  const repaired = encodeGeneralImagePixels(1, 1, new Uint8Array([150, 40, 50, 1]))!;
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [{ name: 'amount', type: 'number' as const, min: 0, max: 1, default: 0.2 }], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [{ name: 'amount', value: 0.2 }], referenceBindings: [] };
  const member = { kind: 'image' as const, memberId: 'member', index: 1, source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: await digestGeneralImagePixels(source), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [{ ...member, memberId: 'canary', index: 0 }, member], method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' }, numericRepair: createGeneralImageCollectionRepairPolicy(definition)! };
  const binding = { collectionId: 'collection', manifestDigest: 'b'.repeat(64), admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' };
  const counters: GeneralImageFiniteReviewCounters = { modelCalls: 0, inspections: 0, experiments: 0 };
  const budget = { reserve: vi.fn().mockImplementation(async () => ({ dispatched: vi.fn(), releaseNotSent: vi.fn() })) };
  const finiteWorker: GeneralImageFiniteMethodWorker = { experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels: rejected, report: { summary: 'Changed', measurements: {} } }), imageEdit: vi.fn(), propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: 'Insufficient tint.', issues: ['Tint is weak.'], metRequirementIds: [], unmetRequirementIds: ['req-1'] })) };
  const finiteInput: GeneralImageFiniteMethodInput = { kind: 'collection', task: { ...manifest, budgets: collectionAttemptBudget(manifest, false) }, invocation, invocationDigest: member.invocationDigest, requirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements), taskId: 'task', source, signal: new AbortController().signal, budget, isCanary: false, collectNegative: true, reviewCounters: counters, preview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) };
  const original = await runGeneralImageFiniteMethod(finiteWorker, finiteInput);
  if (original.status === 'ready' || !original.checkedNegative) throw new Error('Fixture requires a checked negative.');
  const changes = [{ name: 'amount', value: 0.7 }];
  const variantInvocation = applyGeneralImageCollectionRepairProposal(definition, invocation, manifest.numericRepair!, { kind: 'adjust', changes, reason: null })!;
  const deadlineAt = Date.now() + 60_000;
  const variant: GeneralImageCollectionRepairVariantReceipt = { schema: 'general-image-collection-numeric-repair-v1', collectionBinding: binding, taskId: 'task', variantId: 'variant', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, variantInvocationDigest: await digestGeneralImageMethodInvocation(variantInvocation), negative: original.checkedNegative.negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(original.checkedNegative.negative), changes, proposalReceipt: { taskId: 'task', intentEpoch: 0, policyId: manifest.routingPolicy.policyId, route: 'routine', model: manifest.routingPolicy.routine.model, reservedMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, deadlineAt };
  const events: string[] = [];
  const worker = { proposeRepair: vi.fn(async (_request: GeneralImageCollectionRepairProposeRequest, _signal: AbortSignal) => { events.push('propose'); return { status: 'variant-issued' as const, variant }; }), executeRepair: vi.fn(async (_request: GeneralImageCollectionRepairExecuteRequest, _signal: AbortSignal) => { events.push('execute'); return { variant, outcome: { kind: 'candidate' as const, pixels: repaired, report: { summary: 'Changed', measurements: {} } } }; }) };
  let current = true;
  const context = { collectionBinding: binding, taskId: 'task', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, deadlineAt };
  const onTrace = vi.fn(async (trace: GeneralImageCollectionRepairTrace) => { expect(isIssuedGeneralImageCollectionRepairTrace(trace, context)).toBe(true); events.push(trace.phase); expect(JSON.stringify(trace)).not.toContain('rgbaBase64'); });
  return { manifest, member, binding, deadlineAt, original, finiteInput, finiteWorker, counters, worker, events, variant, onTrace, repaired, rejected, input: { manifest, member, binding, deadlineAt, original, finiteInput, finiteWorker, counters, isCurrent: () => current, onTrace }, stop: () => { current = false; } };
}

describe('one numeric collection repair', () => {
  it('persists before proposal and private execution, then checks a fresh result without replaying the program', async () => {
    const f = await fixture();
    vi.mocked(f.finiteWorker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Tint visible.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }));
    const result = await runGeneralImageCollectionNumericRepair(f.worker, f.input);
    expect(result.finite.status).toBe('ready');
    expect(f.events).toEqual(['original-negative', 'propose', 'variant-issued', 'execute', 'repair-executed']);
    expect(f.finiteWorker.experiment).toHaveBeenCalledOnce(); expect(f.finiteWorker.propose).toHaveBeenCalledTimes(2); expect(f.worker.executeRepair).toHaveBeenCalledOnce();
    expect(Object.keys(f.worker.executeRepair.mock.calls[0]![0]).sort()).toEqual(['collectionBinding', 'taskId', 'variantId', 'version']);
    expect(f.member.invocation.parameters[0]?.value).toBe(0.2);
    expect(f.counters).toEqual({ modelCalls: 3, inspections: 0, experiments: 2 });
  });

  it('does not promote serialized negative metadata or repair a canary', async () => {
    const f = await fixture();
    const copied = { ...f.original, checkedNegative: JSON.parse(JSON.stringify(f.original.checkedNegative)) };
    expect((await runGeneralImageCollectionNumericRepair(f.worker, { ...f.input, original: copied })).finite).toBe(copied);
    expect((await runGeneralImageCollectionNumericRepair(f.worker, { ...f.input, finiteInput: { ...f.finiteInput, isCanary: true } })).finite).toBe(f.original);
    expect(f.worker.proposeRepair).not.toHaveBeenCalled(); expect(f.onTrace).not.toHaveBeenCalled();
  });

  it('does not execute a private variant when its persistence fails', async () => {
    const f = await fixture();
    f.onTrace.mockImplementation(async trace => { if (trace.phase === 'variant-issued') throw new Error('storage unavailable'); });
    await expect(runGeneralImageCollectionNumericRepair(f.worker, f.input)).rejects.toThrow('storage unavailable');
    expect(f.worker.executeRepair).not.toHaveBeenCalled(); expect(f.finiteWorker.experiment).toHaveBeenCalledOnce();
  });

  it('does not propose after Stop while recording the original negative', async () => {
    const f = await fixture(); f.onTrace.mockImplementation(async () => { f.stop(); });
    await expect(runGeneralImageCollectionNumericRepair(f.worker, f.input)).rejects.toThrow();
    expect(f.worker.proposeRepair).not.toHaveBeenCalled();
  });

  it('rejects repeated failed pixels before another critic and retains the original inspection count', async () => {
    const f = await fixture(); f.counters.inspections = GENERAL_IMAGE_LIMITS.maxInspections;
    f.worker.executeRepair.mockResolvedValue({ variant: f.variant, outcome: { kind: 'candidate', pixels: f.rejected, report: { summary: 'Same output', measurements: {} } } });
    const result = await runGeneralImageCollectionNumericRepair(f.worker, f.input);
    expect(result.finite.status).toBe('needs-repair'); expect(f.finiteWorker.propose).toHaveBeenCalledOnce();
    expect(f.counters.inspections).toBe(GENERAL_IMAGE_LIMITS.maxInspections);
    expect(f.worker.proposeRepair).toHaveBeenCalledOnce();
  });
});
