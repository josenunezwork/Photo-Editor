import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { parseGeneralImageNativeAdjustmentStep, parseGeneralImageNativeAdjustmentStepProposal, parseGeneralImageNativeAdjustmentStepPlanningContext, parseGeneralImageNativeAdjustmentStepCapability, parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseAttestation, parseGeneralImageNativeAdjustmentBaseConsumeRequest, parseGeneralImageNativeAdjustmentBaseConsumption } from './nativeAdjustmentStepProtocol';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION } from './nativeAdjustmentStepTypes';

const original = { kind: 'masked-adjustment', regionId: 'real-region', adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: -0.2 }, name: 'Light' };
const current = { adjustment: 'color-balance', values: { cyanRed: [0.1, 0, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Color' };
const hash = 'a'.repeat(64);
const request = { version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: 'task', intentEpoch: 1, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: null, width: 1, height: 1, goal: 'Preserve the accepted edit', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve prior changes' }], outputId: 'output', acceptedReviewId: 'review', selectionRevision: 2, scopeDigest: hash, candidate: encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!, footprint: { kind: 'original-permission', maskSha256: null } };

describe('bounded native adjustment step contracts', () => {
  it('preserves one through four original operation order and rejects a fifth or non-adjustment authority', () => {
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations: [original] })).toEqual({ base: 'ORIGINAL', operations: [original] });
    const operations = [original, { ...original, name: 'Second', regionId: 'another-region' }, original, original];
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations })?.operations).toEqual(operations);
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations: [...operations, original] })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations: [] })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations: [{ kind: 'source-cutout', regionId: 'real-region', name: 'Cutout' }] })).toBeNull();
  });
  it('accepts only regionless current controls, exact finite bounds and detached dense immutable arrays', () => {
    const step = parseGeneralImageNativeAdjustmentStep({ base: 'CURRENT', operations: [current] });
    expect(step).toEqual({ base: 'CURRENT', operations: [current] });
    current.values.cyanRed[0] = 0.9;
    expect(step?.operations[0]?.values).toMatchObject({ cyanRed: [0.1, 0, 0] });
    expect(Object.isFrozen(step?.operations[0]?.values)).toBe(true);
    for (const extra of [{ regionId: 'old-region' }, { kind: 'masked-adjustment' }, { command: 'run' }]) expect(parseGeneralImageNativeAdjustmentStep({ base: 'CURRENT', operations: [{ ...current, ...extra }] })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'CURRENT', operations: [{ ...current, values: { ...current.values, preserveLuminosity: false } }] })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'ORIGINAL', operations: [{ ...original, values: { brightness: Infinity, contrast: 0 } }] })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStep({ base: 'CURRENT', operations: [{ adjustment: 'hue-saturation', name: 'Hue', values: { hue: Array(7), saturation: Array(7).fill(0), lightness: Array(7).fill(0), overlap: 0 } }] })).toBeNull();
  });
  it('keeps planner hints and private native attestation distinct with a nullable actual service context', () => {
    const capability = { version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, executionRevision: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION, ready: true };
    expect(parseGeneralImageNativeAdjustmentStepCapability(capability)).toEqual(capability);
    expect(parseGeneralImageNativeAdjustmentStepCapability({ ...capability, imageConsent: true })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStepPlanningContext({ version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, bases: ['ORIGINAL', 'CURRENT'], remainingOperations: 4 })).not.toBeNull();
    expect(parseGeneralImageNativeAdjustmentStepPlanningContext({ version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, bases: ['CURRENT', 'CURRENT'], remainingOperations: 4 })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentStepProposal({ kind: 'native-adjustment-step', base: 'CURRENT', operations: [current], explanation: 'Adjust color', requirementIds: ['req-1'] })).not.toBeNull();
    expect(parseGeneralImageNativeAdjustmentBaseRequest(request)).toEqual(request);
    for (const invalid of [{ ...request, purpose: 'image-service' }, { ...request, footprint: null }, { ...request, footprint: { kind: 'original-permission' } }, { ...request, footprint: { kind: 'registered-effective-mask', maskSha256: null } }, { ...request, activationId: 'wrong-purpose' }]) expect(parseGeneralImageNativeAdjustmentBaseRequest(invalid)).toBeNull();
  });
  it('requires exact purpose and identity for attestation and one-use consumption records', () => {
    const { candidate: _candidate, ...base } = request;
    const attestation = { ...base, attestationId: 'attestation', candidatePixelDigest: hash, candidatePngDigest: hash, expiresAt: 1000 };
    expect(parseGeneralImageNativeAdjustmentBaseAttestation(attestation)).toEqual(attestation);
    expect(parseGeneralImageNativeAdjustmentBaseAttestation({ ...attestation, candidate: request.candidate })).toBeNull();
    const consume = { version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: 'task', intentEpoch: 1, attestationId: 'attestation', selectionRevision: 2, scopeDigest: hash };
    expect(parseGeneralImageNativeAdjustmentBaseConsumeRequest(consume)).toEqual(consume);
    expect(parseGeneralImageNativeAdjustmentBaseConsumption({ ...consume, consumed: true })).not.toBeNull();
    expect(parseGeneralImageNativeAdjustmentBaseConsumption({ ...consume, consumed: false })).toBeNull();
    expect(parseGeneralImageNativeAdjustmentBaseConsumeRequest({ ...consume, activationId: 'image-activation' })).toBeNull();
  });
});
