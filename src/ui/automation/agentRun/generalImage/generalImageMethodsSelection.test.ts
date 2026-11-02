import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { latestProjectMethods } from './generalImageMethodsSelection';

function method(id: string, version: number, purpose: string, digest = `${id}-${version}`) {
  return {
    methodId: id, version, contentDigest: digest, parentDigest: null, provenance: { model: 'test', route: 'repair' },
    definition: { schema: 'general-image-method-v1', name: 'Technique', purpose, appliesWhen: '', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: '' } },
  } satisfies GeneralImageMethodVersion;
}

describe('automatic project method selection', () => {
  it('can admit a relevant method beyond the first eight IDs', () => {
    const others = Array.from({ length: 9 }, (_, index) => method(`a${index}`, 1, 'Lift shadows'));
    const relevant = method('z', 1, 'Recolor a truck');
    expect(latestProjectMethods([...others, relevant], { goal: 'Recolor the truck blue' })).toContain(relevant);
    expect(latestProjectMethods([...others, relevant], { goal: 'Recolor the truck blue' })).toHaveLength(8);
  });

  it('removes more than eight structurally unavailable matches before truncation', () => {
    const unavailable = Array.from({ length: 9 }, (_, index) => {
      const base = method(`a${index}`, 1, 'Recolor truck blue');
      return { ...base, definition: { ...base.definition, name: 'Recolor truck blue', referenceSlots: [{ name: 'logo', required: true }] } };
    });
    const usable = method('z', 1, 'Other technique');
    expect(latestProjectMethods([...unavailable, usable], { goal: 'Recolor truck blue', referenceCount: 0 })).toEqual([usable]);
    expect(latestProjectMethods([...unavailable, usable], { goal: 'Recolor truck blue', referenceCount: 1 })).toHaveLength(8);
    expect(latestProjectMethods([...unavailable, usable], { goal: 'Recolor truck blue' })).toHaveLength(8);
    expect(latestProjectMethods([...unavailable, usable])).toHaveLength(8);
  });

  it('keeps unknown regions, allowed-area targets and semantic exclusions eligible', () => {
    const base = method('a', 1, 'Truck');
    const composition: GeneralImageMethodVersion = { ...base, definition: { ...base.definition, artifact: { kind: 'composition', plan: {} as never, bindings: [] } } };
    const region: GeneralImageMethodVersion = { ...base, methodId: 'b', definition: { ...base.definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [] } } };
    const allowedArea: GeneralImageMethodVersion = { ...base, methodId: 'c', definition: { ...base.definition, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [] } } };
    const excluded: GeneralImageMethodVersion = { ...base, methodId: 'd', definition: { ...base.definition, excludes: 'Truck' } };
    const methods = [composition, region, allowedArea, excluded];
    expect(latestProjectMethods(methods, { goal: 'Truck', supportsRegions: false })).toEqual([allowedArea, excluded]);
    expect(latestProjectMethods(methods, { goal: 'Truck' })).toHaveLength(4);
  });

  it('does not fall back to an older compatible version of an unavailable latest method', () => {
    const old = method('a', 1, 'Truck');
    const base = method('a', 2, 'Truck');
    const latest = { ...base, definition: { ...base.definition, referenceSlots: [{ name: 'logo', required: true }] } };
    expect(latestProjectMethods([old, latest], { goal: 'Truck', referenceCount: 0 })).toEqual([]);
  });

  it('selects the latest version before ranking, with a stable digest tie break', () => {
    const old = method('a', 1, 'Recolor truck');
    const latest = method('a', 2, 'Lift shadows', 'b');
    const duplicate = method('a', 2, 'Lift shadows', 'a');
    const match = method('b', 1, 'Recolor truck');
    expect(latestProjectMethods([old, latest, duplicate, match], { goal: 'Recolor truck' })).toEqual([match, duplicate]);
  });

  it('includes a grouped V5 method only with its exact advertised source-support capability', async () => {
    const fixture = await createGeneralImageSupportSetFixture();
    expect(latestProjectMethods([fixture.version], { goal: 'Edit semantic groups', referenceCount: 0 })).toEqual([]);
    expect(latestProjectMethods([fixture.version], { goal: 'Edit semantic groups', referenceCount: 0, supportsRegions: false, methodSupportSet: fixture.capability })).toEqual([fixture.version]);
    expect(latestProjectMethods([fixture.version], { goal: 'Edit semantic groups', methodSupportSet: { ...fixture.capability, ready: false } })).toEqual([]);
  });

  it('preserves stable ID order when the caller has no task context', () => {
    const a = method('a', 1, 'Lift shadows');
    const b = method('b', 1, 'Recolor truck');
    expect(latestProjectMethods([b, a])).toEqual([a, b]);
  });
});
