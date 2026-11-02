import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { validStoredCohortPreparation, sameStoredCohortPreparation } from './cohortPreparationStorage';
import type { GeneralImageStoredCohortManifest } from './cohortTypes';
import type { GeneralImageMethodDefinition } from './methodTypes';

const hash = (value: number) => value.toString(16).padStart(64, '0');
const model = { modelId: 'sam3', checkpointSha256: hash(1), executionRevision: 'native-v1' };
const base = { name: 'Tint', purpose: 'Tint a visible object', appliesWhen: 'An object is visible', excludes: '', guidance: '', parameters: [], referenceSlots: [] as const, artifact: { kind: 'python' as const, program: 'def edit(images, context): return images[0]' } };
const prepared: GeneralImageMethodDefinition = { ...base, schema: 'general-image-method-v3', regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'object' }], matches: 'exactly-one', target: 'inside' } };
const summary = { methodContentDigest: hash(2), originalInvocationDigest: hash(3), resolvedInvocationDigest: hash(4), sourceDigest: hash(5), sourceSha256: hash(5), protectionDigest: null,
  effectiveMaskSha256: hash(6), model, completedOperations: 1, proofRevision: 'sam-support-reuse-v1' as const, logicalOperations: 1, supportOrigin: 'computed' as const, originPreparationId: 'preparation', supportKey: hash(7) };
function manifest(definition: GeneralImageMethodDefinition): GeneralImageStoredCohortManifest {
  return { cohortId: 'cohort', items: [{ itemId: 'item', width: 1, height: 1, sourcePixelDigest: hash(5), invocation: { parameters: [], referenceBindings: [] }, invocationDigest: hash(3) }],
    method: { methodId: 'method', version: 1, contentDigest: hash(2), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the object', visualRequirements: [{ id: 'look', text: 'Visible tint' }],
    sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 } };
}

describe('stored cohort preparation schema boundary', () => {
  it('preserves valid V3 source provenance and unprepared legacy behavior without changing bytes', () => {
    const record = manifest(prepared), before = JSON.stringify(record);
    expect(validStoredCohortPreparation(record, 'item', summary)).toBe(true);
    expect(sameStoredCohortPreparation(summary, { ...summary })).toBe(true); expect(sameStoredCohortPreparation(undefined, undefined)).toBe(true);
    expect(validStoredCohortPreparation(manifest({ ...base, schema: 'general-image-method-v1' }), 'item', undefined)).toBe(true);
    expect(validStoredCohortPreparation(record, 'item', { ...summary, protectionDigest: hash(8) })).toBe(false);
    expect(JSON.stringify(record)).toBe(before);
  });

  it('refuses unsupported V5 and reference-prepared schemas instead of treating their recipes as single-query V3', () => {
    const supportSet: GeneralImageMethodDefinition = { ...base, schema: 'general-image-method-v5', regionPreparation: { kind: 'sam-support-set', model, target: 'inside', groups: [{ name: 'object', queryParts: [{ kind: 'literal', text: 'object' }], matches: 'exactly-one' }] } };
    const reference: GeneralImageMethodDefinition = { ...base, schema: 'general-image-method-v4', referenceSlots: [{ name: 'ref', required: true }], regionPreparation: prepared.regionPreparation };
    for (const definition of [supportSet, reference]) {
      const record = manifest(definition), before = JSON.stringify(record);
      expect(validStoredCohortPreparation(record, 'item', summary)).toBe(false); expect(validStoredCohortPreparation(record, 'item', undefined)).toBe(false);
      expect(JSON.stringify(record)).toBe(before);
    }
  });
});
