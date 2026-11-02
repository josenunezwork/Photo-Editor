import { afterEach, describe, expect, it, vi } from 'vitest';
import * as digest from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from './types';
import { encodeGeneralImagePixels } from './pixels';
import { digestGeneralImageWorkingScope } from './workingInputProtocol';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION, type GeneralImageNativeAdjustmentBaseRequest, type GeneralImageNativeAdjustmentBaseAttestation, type GeneralImageNativeAdjustmentBaseConsumption, type GeneralImageNativeAdjustmentBaseAdmission } from './nativeAdjustmentStepTypes';
import { admitGeneralImageNativeAdjustmentBaseWitness, isGeneralImageNativeAdjustmentBaseWitness, consumeGeneralImageNativeAdjustmentBaseWitness } from './nativeAdjustmentStepClient';
import { generalImageWorkerFeatureReadiness } from './featureCapabilities';

async function fixture(registeredFootprint = false, currentOverride?: Uint8Array, supportOverride?: Uint8Array, unmasked = false) {
  const original = new Uint8Array([10, 20, 30, 1, 40, 50, 60, 255, 70, 80, 90, 255]);
  const current = currentOverride ?? new Uint8Array([10, 20, 30, 1, 80, 70, 60, 255, 70, 80, 90, 255]);
  const mask = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255]);
  const source: GeneralImageAsset = Object.freeze({ ...encodeGeneralImagePixels(3, 1, original)!, id: 'source', name: 'Source', role: 'source' });
  const protectionMask: GeneralImageAsset | null = unmasked ? null : Object.freeze({ ...encodeGeneralImagePixels(3, 1, mask)!, id: 'permission', name: 'Permission', role: 'mask' });
  const footprint: GeneralImageAsset | null = supportOverride ? Object.freeze({ ...encodeGeneralImagePixels(3, 1, supportOverride)!, id: 'footprint', name: 'Footprint', role: 'mask' }) : protectionMask;
  const pixels = encodeGeneralImagePixels(3, 1, current)!;
  const sourceSha256 = await digest.sha256Bytes(original), protectionMaskSha256 = unmasked ? null : await digest.sha256Bytes(mask);
  const scope = { taskId: 'task', intentEpoch: 0, width: 3, height: 1, sourceSha256, protectionMaskSha256, serviceContextDigest: null, goal: 'Adjust the accepted result', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve prior edits' }] };
  const request: GeneralImageNativeAdjustmentBaseRequest = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', outputId: 'output', acceptedReviewId: 'review', selectionRevision: 2, scopeDigest: await digestGeneralImageWorkingScope(scope), candidate: pixels, footprint: registeredFootprint ? { kind: 'registered-effective-mask', maskSha256: supportOverride ? await digest.sha256Bytes(supportOverride) : protectionMaskSha256! } : { kind: 'original-permission', maskSha256: null } };
  const { candidate: _candidate, ...base } = request;
  const attestation: GeneralImageNativeAdjustmentBaseAttestation = { ...base, attestationId: 'attestation', candidatePixelDigest: await digest.sha256Bytes(current), candidatePngDigest: await digest.sha256Bytes(encodeRgba8Png({ width: 3, height: 1, data: current })), expiresAt: Date.now() + 60_000 };
  const consume = { version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment' as const, taskId: 'task', intentEpoch: 0, attestationId: 'attestation', selectionRevision: 2, scopeDigest: request.scopeDigest };
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(url.endsWith('/attest-base') ? attestation : { ...JSON.parse(init!.body as string), consumed: true })));
  vi.stubGlobal('fetch', fetcher);
  const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
  const issued = await worker.attestNativeAdjustmentBase!(request, new AbortController().signal);
  const consumption: GeneralImageNativeAdjustmentBaseConsumption = await worker.consumeNativeAdjustmentBase!(consume, new AbortController().signal);
  const admission = { attestation: issued, consumption, source, protectionMask, pixels, footprint, isCurrent: () => true };
  return { admission, issued, consumption, request, fetcher, protectionMask, pixels };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('private browser native-base admission', () => {
  it('uses two closed local endpoints and mints one witness retaining the exact footprint reference', async () => {
    const fixtureValue = await fixture();
    const witness = await admitGeneralImageNativeAdjustmentBaseWitness(fixtureValue.admission);
    expect(witness).not.toBeNull(); expect(witness!.footprint).toBe(fixtureValue.protectionMask);
    expect(witness!.attestation.serviceContextDigest).toBeNull();
    expect(isGeneralImageNativeAdjustmentBaseWitness(witness!)).toBe(true);
    expect(consumeGeneralImageNativeAdjustmentBaseWitness(witness!)).toBe(true);
    expect(isGeneralImageNativeAdjustmentBaseWitness(witness!)).toBe(false);
    expect(consumeGeneralImageNativeAdjustmentBaseWitness(witness!)).toBe(false);
    expect(witness!.isCurrent()).toBe(true);
    expect(await admitGeneralImageNativeAdjustmentBaseWitness(fixtureValue.admission)).toBeNull();
    expect(fixtureValue.fetcher.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:48732/v1/native-adjustment/attest-base', 'http://127.0.0.1:48732/v1/native-adjustment/consume-base']);
  });
  it('requires explicit null for unmasked admissions and refuses omitted or undefined retained authority', async () => {
    const value = await fixture(false, undefined, undefined, true);
    expect(value.issued.protectionMaskSha256).toBeNull();
    expect(value.admission.protectionMask).toBeNull();
    expect(value.admission.footprint).toBeNull();
    const { protectionMask: _permission, footprint: _footprint, ...missingBoth } = value.admission;
    const { protectionMask: _missingPermission, ...missingPermission } = value.admission;
    const { footprint: _missingFootprint, ...missingFootprint } = value.admission;
    const malformed = [missingBoth, missingPermission, missingFootprint,
      { ...value.admission, protectionMask: undefined }, { ...value.admission, footprint: undefined },
      { ...value.admission, protectionMask: undefined, footprint: undefined }];
    for (const input of malformed) expect(await admitGeneralImageNativeAdjustmentBaseWitness(input as unknown as GeneralImageNativeAdjustmentBaseAdmission)).toBeNull();
    const witness = await admitGeneralImageNativeAdjustmentBaseWitness(value.admission);
    expect(witness).not.toBeNull(); expect(witness!.footprint).toBeNull();
  });
  it('refuses serialized receipts and substitute footprint/candidate pixels without a local authority factory', async () => {
    const value = await fixture();
    expect(await admitGeneralImageNativeAdjustmentBaseWitness({ ...value.admission, attestation: structuredClone(value.issued), consumption: structuredClone(value.consumption) })).toBeNull();
    const witness = await admitGeneralImageNativeAdjustmentBaseWitness(value.admission);
    expect(witness).not.toBeNull();
    const changed = await fixture(true);
    const altered = Object.freeze({ ...changed.protectionMask!, rgbaBase64: encodeGeneralImagePixels(3, 1, new Uint8Array(12))!.rgbaBase64 });
    expect(await admitGeneralImageNativeAdjustmentBaseWitness({ ...changed.admission, footprint: altered })).toBeNull();
    const candidate = await fixture();
    expect(await admitGeneralImageNativeAdjustmentBaseWitness({ ...candidate.admission, pixels: encodeGeneralImagePixels(3, 1, new Uint8Array(12))! })).toBeNull();
  });
  it('independently rejects altered original alpha, protected pixels and support beyond original permission', async () => {
    const alpha = await fixture(false, new Uint8Array([10, 20, 30, 2, 80, 70, 60, 255, 70, 80, 90, 255]));
    expect(await admitGeneralImageNativeAdjustmentBaseWitness(alpha.admission)).toBeNull();
    const outside = await fixture(false, new Uint8Array([11, 20, 30, 1, 80, 70, 60, 255, 70, 80, 90, 255]));
    expect(await admitGeneralImageNativeAdjustmentBaseWitness(outside.admission)).toBeNull();
    const broad = await fixture(true, undefined, new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]));
    expect(await admitGeneralImageNativeAdjustmentBaseWitness(broad.admission)).toBeNull();
  });
  it('checks Stop after awaited hashes and keeps consumed witnesses bound to host currentness for publication', async () => {
    const value = await fixture(); let alive = true;
    const hash = digest.sha256Bytes;
    vi.spyOn(digest, 'sha256Bytes').mockImplementation(async bytes => { const result = await hash(bytes); alive = false; return result; });
    expect(await admitGeneralImageNativeAdjustmentBaseWitness({ ...value.admission, isCurrent: () => alive })).toBeNull();
    vi.restoreAllMocks();
    const next = await fixture(); alive = true;
    const witness = await admitGeneralImageNativeAdjustmentBaseWitness({ ...next.admission, isCurrent: () => alive });
    expect(consumeGeneralImageNativeAdjustmentBaseWitness(witness!)).toBe(true);
    alive = false; expect(witness!.isCurrent()).toBe(false);
  });
  it('allows native capability without image consent, recipient or fresh provider availability', () => {
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'unavailable' as const, provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: false, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, nativeAdjustmentStep: { version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, executionRevision: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION, ready: true } };
    expect(generalImageWorkerFeatureReadiness(status, 'native-adjustment')).toEqual({ status: 'ready', feature: 'native-adjustment' });
    expect(generalImageWorkerFeatureReadiness(status, 'current').status).toBe('update-required');
  });
});
