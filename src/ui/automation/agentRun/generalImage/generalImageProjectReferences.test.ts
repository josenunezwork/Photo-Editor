import { afterEach, describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { generalImageProjectReferences } from './generalImageProjectReferences';

function makeRef(id: string, name: string): GeneralImageAsset {
  const bytes = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);
  return { id, name, role: 'reference', ...encodeGeneralImagePixels(2, 2, bytes)! };
}

afterEach(() => {
  generalImageProjectReferences.clearAll();
});

describe('generalImageProjectReferences', () => {
  it('remembers nothing by default and isolates remembered references per project', () => {
    expect(generalImageProjectReferences.get('proj-a')).toEqual([]);
    expect(generalImageProjectReferences.has('proj-a')).toBe(false);

    const refA = makeRef('ref-a', 'locker-ref.png');
    generalImageProjectReferences.set('proj-a', [refA]);
    expect(generalImageProjectReferences.has('proj-a')).toBe(true);
    expect(generalImageProjectReferences.get('proj-a')).toEqual([refA]);
    expect(generalImageProjectReferences.get('proj-b')).toEqual([]);

    generalImageProjectReferences.clear('proj-a');
    expect(generalImageProjectReferences.has('proj-a')).toBe(false);
    expect(generalImageProjectReferences.get('proj-a')).toEqual([]);
  });
});
