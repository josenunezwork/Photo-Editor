import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA as PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION as PREPARATION_REVISION } from './methodRegionPreparationTypes';
import { describe, expect, it } from 'vitest';
import { hasKnownImageMethodStructuralIncompatibility, rankImageMethods } from './methodRetrieval';
import type { GeneralImageMethodVersion } from './methodTypes';

function method(id: string, purpose: string, options: { name?: string; appliesWhen?: string; excludes?: string; guidance?: string; references?: number; composition?: boolean } = {}) {
  return {
    methodId: id, version: 1, contentDigest: id, parentDigest: null, provenance: { model: 'test', route: 'repair' },
    definition: {
      schema: 'general-image-method-v1', name: options.name ?? 'Technique', purpose, appliesWhen: options.appliesWhen ?? '',
      excludes: options.excludes ?? '', guidance: options.guidance ?? '', parameters: [],
      referenceSlots: Array.from({ length: options.references ?? 0 }, (_, index) => ({ name: `ref${index}`, required: true })),
      artifact: options.composition ? { kind: 'composition', plan: {} as never, bindings: [] } : { kind: 'python', program: '' },
    },
  } satisfies GeneralImageMethodVersion;
}

describe('local image-method retrieval', () => {
  it('ranks matching names, purpose, applicability and guidance ahead of unrelated method IDs', () => {
    const unrelated = method('a', 'Background blur');
    for (const related of [
      method('z', '', { name: 'Truck recolor' }), method('z', 'Recolor a truck'),
      method('z', '', { appliesWhen: 'Truck recoloring' }), method('z', '', { guidance: 'Inspect truck paint' }),
    ]) {
      expect(rankImageMethods([unrelated, related], { goal: 'Make the truck blue' })[0]).toBe(related);
    }
  });

  it('does not treat words in a short negative clause as a desired topic', () => {
    const tone = method('z', 'Lift shadow tones');
    const recolor = method('a', 'Recolor the truck');
    expect(rankImageMethods([recolor, tone], { goal: 'Do not recolor the truck, lift shadows' })[0]).toBe(tone);
    expect(rankImageMethods([recolor, tone], { goal: "Don't recolor the truck; lift shadows" })[0]).toBe(tone);
  });

  it('uses exclusions as a mild ranking signal rather than a filter or proof', () => {
    const conflicting = method('a', 'Recolor a truck', { excludes: 'Curved surface' });
    const noConflict = method('b', 'Recolor a truck');
    const ranked = rankImageMethods([conflicting, noConflict], { goal: 'Recolor this curved truck' });
    expect(ranked).toEqual([noConflict, conflicting]);
    expect(rankImageMethods([conflicting], { goal: 'Recolor this curved truck' })).toEqual([conflicting]);
  });

  it('accounts only for known missing capabilities and leaves unknown capabilities unpenalized', () => {
    const refMethod = method('a', 'Replace logo', { references: 2 });
    const localMethod = method('b', 'Replace logo');
    expect(rankImageMethods([refMethod, localMethod], { goal: 'Replace logo' })[0]).toBe(refMethod);
    expect(rankImageMethods([refMethod, localMethod], { goal: 'Replace logo', referenceCount: 0 })[0]).toBe(localMethod);
    // Existing invocation rules allow the same admitted asset to bind multiple slots.
    expect(rankImageMethods([refMethod, localMethod], { goal: 'Replace logo', referenceCount: 1 })[0]).toBe(refMethod);
    const composition = method('a', 'Add title', { composition: true });
    const raster = method('b', 'Add title');
    expect(rankImageMethods([composition, raster], { goal: 'Add title', supportsRegions: false })[0]).toBe(raster);
    expect(rankImageMethods([composition, raster], { goal: 'Add title' })[0]).toBe(composition);
  });

  it('hard-filters only explicit missing structural inputs while ranking remains advisory', () => {
    const references = method('references', 'Replace logo', { references: 2 });
    expect(hasKnownImageMethodStructuralIncompatibility(references, { goal: '', referenceCount: 0 })).toBe(true);
    for (const referenceCount of [undefined, 1, 2]) {
      expect(hasKnownImageMethodStructuralIncompatibility(references, { goal: '', referenceCount })).toBe(false);
    }
    expect(rankImageMethods([references], { goal: '', referenceCount: 0 })).toEqual([references]);
    const composition = method('composition', '', { composition: true });
    const requiredRegion: GeneralImageMethodVersion = { ...composition, definition: { ...composition.definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [] } } };
    const allowedArea: GeneralImageMethodVersion = { ...composition, definition: { ...composition.definition, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [] } } };
    for (const structural of [composition, requiredRegion]) {
      expect(hasKnownImageMethodStructuralIncompatibility(structural, { goal: '', supportsRegions: false })).toBe(true);
      expect(hasKnownImageMethodStructuralIncompatibility(structural, { goal: '' })).toBe(false);
      expect(hasKnownImageMethodStructuralIncompatibility(structural, { goal: '', supportsRegions: true })).toBe(false);
    }
    expect(hasKnownImageMethodStructuralIncompatibility(allowedArea, { goal: '', supportsRegions: false })).toBe(false);
    const excluded = method('excluded', 'Recolor truck', { excludes: 'Recolor truck' });
    expect(hasKnownImageMethodStructuralIncompatibility(excluded, { goal: 'Recolor truck' })).toBe(false);
  });

  it('uses fresh V3 preparation instead of requiring an existing region, but rejects known incompatible preparation', () => {
    const model = { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' };
    const prepared: GeneralImageMethodVersion = { ...method('prepared', 'Recolor truck'), definition: {
      ...method('prepared', '').definition, schema: 'general-image-method-v3', referenceSlots: [],
      artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Recolor the truck.' }] },
      regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' },
    } };
    const capability = { version: PREPARATION_SCHEMA, ready: true, executionRevision: PREPARATION_REVISION, models: [model] };
    expect(hasKnownImageMethodStructuralIncompatibility(prepared, { goal: '', supportsRegions: false })).toBe(false);
    expect(hasKnownImageMethodStructuralIncompatibility(prepared, { goal: '', supportsRegions: false, methodRegionPreparation: capability })).toBe(false);
    for (const incompatible of [
      { ...capability, ready: false }, { ...capability, models: [] },
      { ...capability, models: [{ ...model, checkpointSha256: 'b'.repeat(64) }] },
      { ...capability, models: [{ ...model, executionRevision: 'different' }] },
    ]) {
      expect(hasKnownImageMethodStructuralIncompatibility(prepared, { goal: '', supportsRegions: true, methodRegionPreparation: incompatible })).toBe(true);
      // Direct ranking remains advisory; manual selection does not use the structural filter.
      expect(rankImageMethods([prepared], { goal: '', methodRegionPreparation: incompatible })).toEqual([prepared]);
    }
  });

  it('uses method IDs to break ties deterministically', () => {
    const a = method('a', 'Some method');
    const b = method('b', 'Another method');
    expect(rankImageMethods([b, a], { goal: '' })).toEqual([a, b]);
  });
});
