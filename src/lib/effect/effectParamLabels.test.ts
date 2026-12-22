import { describe, expect, it } from 'vitest';
import { getOpDefinition, OP_DEFINITIONS, opDisplayLabel } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { filterOpCategories } from '@/lib/shell/opSearch';
import { effectStackResults } from '@/ui/panels/properties/effectStackBrowserModel';
import { effectParamApplies, effectParamDisplayLabel, effectParamDisplaySpec, readsAsPercent } from './effectParamLabels';

describe('effect parameter display labels', () => {
  it.each([
    ['gaussian-blur', 'stdDevX', 'Horizontal radius'],
    ['gaussian-blur', 'stdDevY', 'Vertical radius'],
    ['box-blur', 'radiusX', 'Horizontal radius'],
    ['box-blur', 'radiusY', 'Vertical radius'],
    ['pixelize', 'sizeX', 'Size X'],
    ['lens-correction', 'main', 'Curvature'],
    ['lens-distortion', 'main', 'Curvature'],
    ['glitch', 'blockSize', 'Block size'],
    ['emboss', 'azimuth', 'Light angle'],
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

  it('reads stored shares as percentages and leaves counts, lengths and coarse strengths as they are', () => {
    const reads = (type: Parameters<typeof getOpDefinition>[0], name: string) => readsAsPercent(getOpDefinition(type).params.find((p) => p.name === name)!);
    expect(reads('brightness-contrast', 'contrast')).toBe(true);
    expect(reads('vignette', 'feather')).toBe(true);
    expect(reads('color-balance', 'cyanRed')).toBe(true);
    expect(reads('gaussian-blur', 'stdDevX')).toBe(false);
    expect(reads('edge-detect', 'amount')).toBe(false);
    expect(reads('posterize', 'levels')).toBe(false);
    expect(reads('exposure', 'exposure')).toBe(false);
  });

  it('shows CRT Scanlines while the registered label, which ids and the Ask policy use, stays', () => {
    expect(opDisplayLabel('scanlines')).toBe('CRT Scanlines');
    expect(getOpDefinition('scanlines').label).toBe('Scanlines (CRT)');
    const node = { id: 'n', type: 'scanlines', params: {} } as unknown as AdjustmentNode;
    for (const query of ['', 'crt scanlines', 'scanlines (crt)']) expect(effectStackResults([node], query)[0]?.label, query).toBe('CRT Scanlines');
    const group = [{ category: 'Stylize' as const, ops: [getOpDefinition('scanlines')] }];
    expect(filterOpCategories(group, 'crt scanlines')[0]?.ops).toHaveLength(1);
    for (const op of OP_DEFINITIONS) if (op.type !== 'scanlines') expect(opDisplayLabel(op.type)).toBe(op.label);
  });

  it('leaves out the Chromatic Aberration angle in Radial mode only, where the shader never reads it', () => {
    const node = (type: AdjustmentNode['type'], mode: string) => ({ type, params: { mode } });
    expect(effectParamApplies(node('chromatic-aberration', 'radial'), 'angle')).toBe(false);
    expect(effectParamApplies(node('chromatic-aberration', 'linear'), 'angle')).toBe(true);
    expect(effectParamApplies(node('chromatic-aberration', 'radial'), 'amount')).toBe(true);
    expect(effectParamApplies(node('motion-blur', 'radial'), 'angle')).toBe(true);
  });

  it('ignores Object.prototype keys and falls back to the registry label', () => {
    expect(effectParamDisplayLabel('gaussian-blur', { name: 'toString', label: 'Fallback' })).toBe('Fallback');
    expect(effectParamDisplayLabel('constructor', { name: 'name', label: 'Fallback' })).toBe('Fallback');
  });

  it('effect stack and op search match both the display and the registry wording', () => {
    const nodes = ['gaussian-blur', 'box-blur'].map((type, i) => ({ id: `n${i}`, type, params: {} }) as unknown as AdjustmentNode);
    for (const q of ['horizontal radius', 'size x', 'radius x']) {
      expect(effectStackResults(nodes, q).length, q).toBeGreaterThan(0);
    }
    expect(effectStackResults(nodes, 'horizontal radius')).toHaveLength(2);
    const group = [{ category: getOpDefinition('gaussian-blur').category, ops: [getOpDefinition('gaussian-blur'), getOpDefinition('box-blur')] }];
    expect(filterOpCategories(group, 'horizontal radius')[0]?.ops).toHaveLength(2);
    expect(filterOpCategories(group, 'size x')[0]?.ops.length).toBeGreaterThan(0);
  });
});
