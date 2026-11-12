import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA as REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION as REFERENCE_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA as PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION as PREPARATION_REVISION } from './methodRegionPreparationTypes';
import { describe, expect, it } from 'vitest';
import { inspectGeneralImageMethodCompatibility } from './methodCompatibility';
import { hasKnownImageMethodStructuralIncompatibility } from './methodRetrieval';
import type { GeneralImageMethodVersion } from './methodTypes';

const method = { methodId: 'method', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition: {
  schema: 'general-image-method-v2', name: 'Target edit', purpose: '', appliesWhen: '', excludes: '', guidance: '', parameters: [],
  referenceSlots: [{ name: 'first', required: true }, { name: 'second', required: true }],
  artifact: { kind: 'image-service', target: 'region-required', promptParts: [] },
} } satisfies GeneralImageMethodVersion;
const model = { modelId: 'sam3', checkpointSha256: 'b'.repeat(64), executionRevision: 'sam-native-v1' };
const prepared: GeneralImageMethodVersion = { ...method, definition: { ...method.definition, schema: 'general-image-method-v3', referenceSlots: [], regionPreparation: {
  kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside',
} } };
const capability = { version: PREPARATION_SCHEMA, ready: true, executionRevision: PREPARATION_REVISION, models: [model] };

describe('method structural compatibility diagnostics', () => {
  it('keeps unknowns eligible and does not require distinct assets for multiple slots', () => {
    expect(inspectGeneralImageMethodCompatibility(method).state).toBe('unknown');
    expect(inspectGeneralImageMethodCompatibility(method, { goal: '', referenceCount: 1, supportsRegions: true }).state).toBe('available');
    expect(inspectGeneralImageMethodCompatibility(method, { goal: '', referenceCount: 0 }).checks).toContainEqual({ state: 'unavailable', reason: 'references-missing' });
    expect(inspectGeneralImageMethodCompatibility(method, { goal: '', referenceCount: -1 }).checks).toContainEqual({ state: 'unknown', reason: 'references-unknown' });
  });

  it('reports every missing structural input without turning semantic exclusions into gates', () => {
    const result = inspectGeneralImageMethodCompatibility({ ...method, definition: { ...method.definition, excludes: 'All trucks' } }, { goal: 'All trucks', referenceCount: 0, supportsRegions: false });
    expect(result.checks.map(item => item.reason)).toEqual(['references-missing', 'region-missing']);
    expect(result.state).toBe('unavailable');
  });

  it('treats a stored preparation that names the removed SAM 2.1 model as unavailable, not as a SAM 3.1 preparation', () => {
    const removed = { modelId: 'sam2.1-hiera-small', checkpointSha256: '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38', executionRevision: 'sam-native-v1' };
    const stored: GeneralImageMethodVersion = { ...prepared, definition: { ...prepared.definition, regionPreparation: { kind: 'sam-text', model: removed, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } } as GeneralImageMethodVersion['definition'] };
    const sam31 = { ...capability, models: [{ modelId: 'sam3.1-multiplex', checkpointSha256: '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6', executionRevision: 'sam-native-v1' }] };
    expect(inspectGeneralImageMethodCompatibility(stored, { goal: '', methodRegionPreparation: sam31 }).checks).toContainEqual({ state: 'unavailable', reason: 'preparation-model-missing' });
  });

  it('uses fresh preparation instead of demanding a carried region', () => {
    expect(inspectGeneralImageMethodCompatibility(prepared, { goal: '', supportsRegions: false }).state).toBe('unknown');
    expect(inspectGeneralImageMethodCompatibility(prepared, { goal: '', supportsRegions: false, methodRegionPreparation: capability }).checks).toContainEqual({ state: 'available', reason: 'preparation-ready' });
    for (const [advertised, reason] of [
      [{ ...capability, ready: false }, 'preparation-not-ready'],
      [{ ...capability, models: [{ ...model, modelId: 'another' }] }, 'preparation-model-missing'],
      [{ ...capability, models: [{ ...model, checkpointSha256: 'c'.repeat(64) }] }, 'preparation-checkpoint-mismatch'],
      [{ ...capability, models: [{ ...model, executionRevision: 'another' }] }, 'preparation-revision-mismatch'],
      [{ ...capability, models: [] }, 'preparation-invalid'],
    ] as const) {
      const context = { goal: '', methodRegionPreparation: advertised };
      expect(inspectGeneralImageMethodCompatibility(prepared, context).checks).toContainEqual({ state: 'unavailable', reason });
      expect(hasKnownImageMethodStructuralIncompatibility(prepared, context)).toBe(true);
    }
  });

  it('requires the separate V4 reference preparation capability without demanding a carried region', () => {
    const referencePrepared = { ...method, definition: { ...method.definition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck logo' }], matches: 'exactly-one', target: 'inside' } } } satisfies GeneralImageMethodVersion;
    const referenceCapability = { version: REFERENCE_SCHEMA, ready: true, executionRevision: REFERENCE_REVISION, models: [model] };
    const context = { goal: 'Replace the logo', referenceCount: 1, supportsRegions: false };
    expect(inspectGeneralImageMethodCompatibility(referencePrepared, { ...context, methodRegionPreparation: capability }).checks).toContainEqual({ state: 'unavailable', reason: 'preparation-unknown' });
    expect(hasKnownImageMethodStructuralIncompatibility(referencePrepared, context)).toBe(true);
    expect(inspectGeneralImageMethodCompatibility(referencePrepared, { ...context, methodPreparedReference: referenceCapability }).state).toBe('available');
    expect(hasKnownImageMethodStructuralIncompatibility(referencePrepared, { ...context, methodPreparedReference: referenceCapability })).toBe(false);
    expect(inspectGeneralImageMethodCompatibility(referencePrepared, { ...context, referenceCount: 0, methodPreparedReference: referenceCapability }).checks).toContainEqual({ state: 'unavailable', reason: 'references-missing' });
    for (const [advertised, reason] of [
      [{ ...referenceCapability, ready: false }, 'preparation-not-ready'],
      [{ ...referenceCapability, models: [{ ...model, modelId: 'another' }] }, 'preparation-model-missing'],
      [{ ...referenceCapability, models: [{ ...model, checkpointSha256: 'c'.repeat(64) }] }, 'preparation-checkpoint-mismatch'],
      [{ ...referenceCapability, models: [{ ...model, executionRevision: 'another' }] }, 'preparation-revision-mismatch'],
      [{ ...referenceCapability, models: [] }, 'preparation-invalid'],
    ] as const) {
      expect(inspectGeneralImageMethodCompatibility(referencePrepared, { ...context, methodPreparedReference: advertised }).checks).toContainEqual({ state: 'unavailable', reason });
      expect(hasKnownImageMethodStructuralIncompatibility(referencePrepared, { ...context, methodPreparedReference: advertised })).toBe(true);
    }
  });

  it('requires exact V5 support-set capability while preserving source-only grouping without a carried region', async () => {
    const fixture = await createGeneralImageSupportSetFixture();
    const context = { goal: '', referenceCount: 0, supportsRegions: false };
    expect(inspectGeneralImageMethodCompatibility(fixture.version, context).checks).toContainEqual({ state: 'unavailable', reason: 'preparation-unknown' });
    expect(inspectGeneralImageMethodCompatibility(fixture.version, { ...context, methodRegionPreparation: capability }).state).toBe('unavailable');
    expect(inspectGeneralImageMethodCompatibility(fixture.version, { ...context, methodSupportSet: fixture.capability }).state).toBe('available');
    expect(hasKnownImageMethodStructuralIncompatibility(fixture.version, { ...context, methodSupportSet: fixture.capability })).toBe(false);
    for (const advertised of [
      { ...fixture.capability, ready: false },
      { ...fixture.capability, models: [{ ...fixture.capability.models[0]!, modelId: 'another' }] },
      { ...fixture.capability, models: [{ ...fixture.capability.models[0]!, checkpointSha256: '4'.repeat(64) }] },
      { ...fixture.capability, models: [{ ...fixture.capability.models[0]!, executionRevision: 'another' }] },
    ]) expect(hasKnownImageMethodStructuralIncompatibility(fixture.version, { ...context, methodSupportSet: advertised })).toBe(true);
  });

  it('keeps the retrieval exclusion identical to diagnostic unavailability across known and unknown inputs', () => {
    for (const version of [method, prepared]) for (const referenceCount of [undefined, -1, 0, 1]) for (const supportsRegions of [undefined, false, true]) for (const methodRegionPreparation of [undefined, capability, { ...capability, ready: false }]) {
      const context = { goal: '', referenceCount, supportsRegions, methodRegionPreparation };
      expect(hasKnownImageMethodStructuralIncompatibility(version, context)).toBe(inspectGeneralImageMethodCompatibility(version, context).state === 'unavailable');
    }
  });
});
