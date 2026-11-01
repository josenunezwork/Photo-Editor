import { describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { latestProjectMethods } from './generalImageMethodsSelection';

function method(id: string, version: number, purpose: string, digest = `${id}-${version}`): GeneralImageMethodVersion {
  return {
    methodId: id, version, contentDigest: digest, parentDigest: null, provenance: { model: 'test', route: 'repair' },
    definition: { schema: 'general-image-method-v1', name: 'Technique', purpose, appliesWhen: '', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: '' } },
  };
}

describe('automatic project method selection', () => {
  it('can admit a relevant method beyond the first eight IDs', () => {
    const others = Array.from({ length: 9 }, (_, index) => method(`a${index}`, 1, 'Lift shadows'));
    const relevant = method('z', 1, 'Recolor a truck');
    expect(latestProjectMethods([...others, relevant], { goal: 'Recolor the truck blue' })).toContain(relevant);
    expect(latestProjectMethods([...others, relevant], { goal: 'Recolor the truck blue' })).toHaveLength(8);
  });

  it('selects the latest version before ranking, with a stable digest tie break', () => {
    const old = method('a', 1, 'Recolor truck');
    const latest = method('a', 2, 'Lift shadows', 'b');
    const duplicate = method('a', 2, 'Lift shadows', 'a');
    const match = method('b', 1, 'Recolor truck');
    expect(latestProjectMethods([old, latest, duplicate, match], { goal: 'Recolor truck' })).toEqual([match, duplicate]);
  });

  it('preserves stable ID order when the caller has no task context', () => {
    const a = method('a', 1, 'Lift shadows');
    const b = method('b', 1, 'Recolor truck');
    expect(latestProjectMethods([b, a])).toEqual([a, b]);
  });
});
