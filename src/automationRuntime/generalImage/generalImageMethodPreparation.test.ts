import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodSourceRegionPreparationReceipt, GeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { digestGeneralImageMethodRegionPreparationSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GeneralImageMethods } from './generalImageMethods';
import { generalImageMethodPreparationOverlay, isVerifiedGeneralImageMethodPreparation, prepareGeneralImageMethodRegion, verifyGeneralImageMethodPreparation } from './generalImageMethodPreparation';

type SourcePreparationResult = Omit<GeneralImageMethodRegionPreparationResult, 'receipt'> & Readonly<{ receipt: GeneralImageMethodSourceRegionPreparationReceipt }>;

async function fixture(handle = 'region-1', tint = 1, taskId = 'task-1', query = 'chair') {
  const sourceBytes = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
  const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, sourceBytes)! };
  const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
  const definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v3' }> = { schema: 'general-image-method-v3', name: 'Tint target', purpose: 'Tint target', appliesWhen: 'A target is visible', excludes: '', guidance: '', parameters: [{ name: 'tint', type: 'number', min: 0, max: 10, default: 1 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: query }], matches: 'exactly-one', target: 'inside' } };
  const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' as const } };
  const invocation = { parameters: [{ name: 'tint', value: tint }], referenceBindings: [] };
  const resolved = { ...invocation, targetRegionId: handle };
  const effectiveBytes = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
  const sourceSha256 = await sha256Bytes(sourceBytes);
  const receipt = { schema: 'general-image-method-region-preparation-v2' as const, proofRevision: 'sam-support-reuse-v1' as const, supportOrigin: 'computed' as const, originPreparationId: `prep-${handle}`, registryId: 'registry-1', supportKey: '0'.repeat(64), logicalOperations: 1, preparationId: `prep-${handle}`, taskId, intentEpoch: 0, methodContentDigest: method.contentDigest, originalInvocationDigest: await digestGeneralImageMethodInvocation(invocation), resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(effectiveBytes), model, targetRegionId: handle, completedOperations: 1 };
  const request: GeneralImageMethodRegionPreparationRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: receipt.originalInvocationDigest };
  receipt.supportKey = await digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId);
  const result: SourcePreparationResult = { receipt, invocation: resolved, region: { id: handle, taskId, intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255, 0])), width: 2, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255, 0)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, effectiveBytes)! } };
  const capability: GeneralImageMethodRegionPreparationCapability = { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [model] };
  return { request, result, capability };
}

describe('browser-verified method preparation', () => {
  it('renders the verified support with the same bounded alpha-weighted overlay as the worker', async () => {
    const f = await fixture();
    const overlay = generalImageMethodPreparationOverlay(f.request.source, f.result.effectiveMask)!;
    expect([...decodeGeneralImagePixels(overlay)!]).toEqual([35, 75, 138, 255, 40, 50, 60, 255]);
  });

  it('issues a local token only after binding actual source, support and resolved inputs', async () => {
    const f = await fixture();
    const prepared = await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => true);
    expect(prepared).not.toBeNull();
    expect(isVerifiedGeneralImageMethodPreparation(prepared)).toBe(true);
    expect(isVerifiedGeneralImageMethodPreparation(JSON.parse(JSON.stringify(prepared)))).toBe(false);
    expect(prepared?.summary).not.toHaveProperty('targetRegionId');
    expect(f.request.invocation).not.toHaveProperty('targetRegionId');
  });

  it('refuses substituted receipt identities and effective mask bytes', async () => {
    const f = await fixture();
    for (const receipt of [ { ...f.result.receipt, sourceDigest: 'b'.repeat(64) }, { ...f.result.receipt, originalInvocationDigest: 'b'.repeat(64) }, { ...f.result.receipt, protectionDigest: 'b'.repeat(64) }, { ...f.result.receipt, intentEpoch: 1 }, { ...f.result.receipt, model: { ...f.result.receipt.model, executionRevision: 'other' } } ]) {
      expect(await verifyGeneralImageMethodPreparation(f.request, { ...f.result, receipt }, f.capability, () => true)).toBeNull();
    }
    const expanded = { ...f.result.effectiveMask, ...encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]))! };
    expect(await verifyGeneralImageMethodPreparation(f.request, { ...f.result, effectiveMask: expanded, receipt: { ...f.result.receipt, effectiveMaskSha256: await sha256Bytes(new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255])) } }, f.capability, () => true)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(f.request, f.result, { ...f.capability, ready: false }, () => true)).toBeNull();
  });

  it('does not retain preparation after Stop during a worker await', async () => {
    const f = await fixture(); const abort = new AbortController();
    const worker = { prepareMethodRegion: vi.fn(async () => { abort.abort(); return f.result; }) };
    expect(await prepareGeneralImageMethodRegion(worker, f.request, f.capability, abort.signal, () => true)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => false)).toBeNull();
  });

  it('requires a privately observed same-worker computation before accepting zero-work reuse', async () => {
    const first = await fixture();
    const next = await fixture('region-1', 2);
    const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
    const abort = new AbortController();
    const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
    expect(await verifyGeneralImageMethodPreparation(next.request, reused, next.capability, () => true)).toBeNull();
    const computed = await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true);
    const prepared = await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true);
    expect(computed).not.toBeNull();
    expect(prepared).not.toBeNull();
    expect(prepared?.result.receipt.completedOperations).toBe(0);
    expect(prepared?.result.receipt.logicalOperations).toBe(1);
    expect(prepared?.summary).not.toHaveProperty('registryId');
    expect(prepared).not.toBe(computed);
  });

  it('refuses origin claims across workers, task identities, epochs, signals and changed support', async () => {
    for (const boundary of ['worker', 'task', 'epoch', 'signal', 'origin', 'registry', 'logical', 'source', 'support'] as const) {
      const first = await fixture(); const next = await fixture('region-1', 2);
      const abort = new AbortController();
      const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
      let request = next.request;
      let result = reused;
      if (boundary === 'task') { request = { ...request, taskId: 'other-task' }; result = { ...result, receipt: { ...result.receipt, taskId: request.taskId }, region: { ...result.region, taskId: request.taskId } }; }
      if (boundary === 'epoch') { request = { ...request, intentEpoch: 1 }; result = { ...result, receipt: { ...result.receipt, intentEpoch: 1 }, region: { ...result.region, intentEpoch: 1 } }; }
      if (boundary === 'source') request = { ...request, source: { ...request.source, id: 'other-source' } };
      if (boundary === 'origin') result = { ...result, receipt: { ...result.receipt, originPreparationId: 'unobserved' } };
      if (boundary === 'registry') result = { ...result, receipt: { ...result.receipt, registryId: 'other-registry' } };
      if (boundary === 'logical') result = { ...result, receipt: { ...result.receipt, logicalOperations: 2 } };
      if (boundary === 'support') result = { ...result, region: { ...result.region, version: 2 } };
      result = { ...result, receipt: { ...result.receipt, supportKey: await digestGeneralImageMethodRegionPreparationSupportKey(request, result.receipt.registryId) } };
      const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(result) };
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
      const targetWorker = boundary === 'worker' ? { prepareMethodRegion: vi.fn().mockResolvedValue(result) } : worker;
      expect(await prepareGeneralImageMethodRegion(targetWorker, request, next.capability, boundary === 'signal' ? new AbortController().signal : abort.signal, () => true)).toBeNull();
    }
  });

  it('refuses reuse of the original invocation and false actual-operation claims', async () => {
    for (const completedOperations of [0, 1]) {
      const first = await fixture(); const abort = new AbortController();
      const reused: SourcePreparationResult = { ...first.result, receipt: { ...first.result.receipt, preparationId: 'prep-reused', supportOrigin: 'same-task-reuse', completedOperations } };
      const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
    }
  });

  it('rejects repeated preparation IDs and keeps attempt history after clearing uncertain origins', async () => {
    const first = await fixture(); const next = await fixture('region-1', 2); const third = await fixture('region-1', 3);
    const abort = new AbortController();
    const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
    const replay: SourcePreparationResult = { ...third.result, receipt: { ...third.result.receipt, preparationId: reused.receipt.preparationId, originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
    const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused).mockResolvedValueOnce(replay).mockResolvedValueOnce(first.result) };
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true)).not.toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, third.request, third.capability, abort.signal, () => true)).toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
    expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(3);
  });


  it('allows a different query to compute after a localization refusal without retrying the failed invocation', async () => {
    const first = await fixture(); const next = await fixture('region-next', 2, 'task-1', 'table');
    const abort = new AbortController();
    const worker = { prepareMethodRegion: vi.fn().mockRejectedValueOnce(new Error('Preparation unavailable.')).mockResolvedValueOnce(next.result) };
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true)).not.toBeNull();
    expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(2);
  });

  it('does not let an old task rejection clear a newly observed task origin', async () => {
    const old = await fixture(); const first = await fixture('region-next', 1, 'task-next'); const next = await fixture('region-next', 2, 'task-next');
    const oldAbort = new AbortController(); const newAbort = new AbortController();
    let rejectOld: ((reason: Error) => void) | undefined;
    let signalStarted: (() => void) | undefined;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const pendingResult = new Promise<SourcePreparationResult>((_resolve, reject) => { rejectOld = reject; });
    const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
    const worker = { prepareMethodRegion: vi.fn().mockImplementationOnce(() => { signalStarted!(); return pendingResult; }).mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
    const oldPending = prepareGeneralImageMethodRegion(worker, old.request, old.capability, oldAbort.signal, () => true);
    await started;
    oldAbort.abort();
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, newAbort.signal, () => true)).not.toBeNull();
    rejectOld!(new Error('Preparation unavailable.'));
    expect(await oldPending).toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, newAbort.signal, () => true)).not.toBeNull();
  });

  it('bounds concurrent preparation callers before the first request digest awaits', async () => {
    const first = await fixture(); const abort = new AbortController();
    let finish: ((value: SourcePreparationResult) => void) | undefined;
    const response = new Promise<SourcePreparationResult>(resolve => { finish = resolve; });
    const worker = { prepareMethodRegion: vi.fn(() => response) };
    const pending = prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true);
    expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
    finish!(first.result);
    expect(await pending).not.toBeNull();
    expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(1);
  });

  it('requires fresh verified preparation for V3 trials and suppresses failed inputs across handle changes', async () => {
    const f = await fixture(); const next = await fixture('region-2');
    const methods = new GeneralImageMethods(() => 'trial');
    expect(await methods.addSelected([f.request.method])).toBe(true);
    expect(await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256)).toBeNull();
    const token = (await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => true))!;
    const trial = (await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256, undefined, token))!;
    expect(trial.execution.preparation).toEqual(f.result.receipt);
    expect(await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256, undefined, token)).toBeNull();
    methods.finish(trial.invocationId, 'failed-here');
    const nextToken = (await verifyGeneralImageMethodPreparation(next.request, next.result, next.capability, () => true))!;
    expect(await methods.begin(f.request.method, next.result.invocation, [f.request.source], 'task-1', 0, next.result.receipt.effectiveMaskSha256, undefined, nextToken)).toBeNull();
    expect(methods.proves('missing', 'task-1', 0, ['req-1'], 'method-tested')).toBe(false);
  });
});
