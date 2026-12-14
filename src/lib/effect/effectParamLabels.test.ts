import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { effectParamDisplayLabel, effectParamDisplaySpec } from './effectParamLabels';

describe('effect parameter display labels', () => {
  it.each([
    ['gaussian-blur', 'stdDevX', 'Horizontal radius'],
    ['gaussian-blur', 'stdDevY', 'Vertical radius'],
    ['box-blur', 'radiusX', 'Horizontal radius'],
    ['box-blur', 'radiusY', 'Vertical radius'],
    ['pixelize', 'sizeX', 'Size X'],
  ] as const)('%s %s reads %s', (type, name, label) => {
    const spec = getOpDefinition(type).params.find((p) => p.name === name)!;
    expect(effectParamDisplayLabel(type, spec)).toBe(label);
    expect(effectParamDisplaySpec(type, spec).label).toBe(label);
  });

  it('returns a stable object so memoised Inspector controls still skip renders', () => {
    const [x] = getOpDefinition('gaussian-blur').params;
    expect(effectParamDisplaySpec('gaussian-blur', x!)).toBe(effectParamDisplaySpec('gaussian-blur', x!));
    const [vibrance] = getOpDefinition('vibrance').params;
    expect(effectParamDisplaySpec('vibrance', vibrance!)).toBe(vibrance);
  });
});
