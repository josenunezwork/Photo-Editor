import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GeneralImageMethods } from './generalImageMethods';
import { generalImageMethodPreparationOverlay, isVerifiedGeneralImageMethodPreparation, prepareGeneralImageMethodRegion, verifyGeneralImageMethodPreparation } from './generalImageMethodPreparation';

async function fixture(handle = 'region-1') {
  const sourceBytes = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
  const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, sourceBytes)! };
  const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v3', name: 'Tint target', purpose: 'Tint target', appliesWhen: 'A target is visible', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } };
  const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' as const } };
  const invocation = { parameters: [], referenceBindings: [] };
  const resolved = { ...invocation, targetRegionId: handle };
  const effectiveBytes = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
  const sourceSha256 = await sha256Bytes(sourceBytes);
  const receipt = { schema: 'general-image-method-region-preparation-v1' as const, preparationId: `prep-${handle}`, taskId: 'task-1', intentEpoch: 0, methodContentDigest: method.contentDigest, originalInvocationDigest: await digestGeneralImageMethodInvocation(invocation), resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(effectiveBytes), model, targetRegionId: handle, completedOperations: 1 };
  const request: GeneralImageMethodRegionPreparationRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: receipt.originalInvocationDigest };
  const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation: resolved, region: { id: handle, taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255, 0])), width: 2, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255, 0)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, effectiveBytes)! } };
  const capability = { version: 'general-image-method-region-preparation-v1', ready: true, executionRevision: 'sam-text-region-preparation-v1', models: [model] };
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
