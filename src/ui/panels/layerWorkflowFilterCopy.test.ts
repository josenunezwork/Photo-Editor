import { describe, expect, it } from 'vitest';
import {
  LAYER_WORKFLOW_FILTER_COPY,
  LAYER_WORKFLOW_LOCK_OPTIONS,
  LAYER_WORKFLOW_MASK_OPTIONS,
  LAYER_WORKFLOW_TYPE_OPTIONS,
  LAYER_WORKFLOW_VISIBILITY_OPTIONS,
} from './layerWorkflowFilterCopy';

const ALL_OPTIONS = [
  ...LAYER_WORKFLOW_TYPE_OPTIONS,
  ...LAYER_WORKFLOW_VISIBILITY_OPTIONS,
  ...LAYER_WORKFLOW_LOCK_OPTIONS,
  ...LAYER_WORKFLOW_MASK_OPTIONS,
];

describe('layerWorkflowFilterCopy', () => {
  it('keeps option labels short enough for the two-column filter selects', () => {
    // "Smart object" is the only 12-character type name; every other filter option stays within 10 characters.
    const overLimit = ALL_OPTIONS.filter(
      (option) => option.label.length > (option.value === 'smart-object' ? 12 : 10),
    );
    expect(overLimit).toEqual([]);
  });

  it('uses plain words without Eye or Raster in option labels', () => {
    const jargon = ALL_OPTIONS.filter((option) => /\b(eye|raster)\b/i.test(option.label));
    expect(jargon).toEqual([]);
  });

  it('preserves option value keys with sentence-case plain labels', () => {
    expect(LAYER_WORKFLOW_TYPE_OPTIONS).toEqual([
      { value: 'all', label: 'All' },
      { value: 'raster', label: 'Pixel' },
      { value: 'text', label: 'Text' },
      { value: 'vector', label: 'Vector' },
      { value: 'smart-object', label: 'Smart object' },
      { value: 'group', label: 'Group' },
      { value: 'adjustment', label: 'Adjustment' },
    ]);
    expect(LAYER_WORKFLOW_VISIBILITY_OPTIONS).toEqual([
      { value: 'all', label: 'All' },
      { value: 'eye-on', label: 'Visible' },
      { value: 'eye-off', label: 'Hidden' },
    ]);
    expect(LAYER_WORKFLOW_LOCK_OPTIONS).toEqual([
      { value: 'all', label: 'All' },
      { value: 'locked', label: 'Locked' },
      { value: 'unlocked', label: 'Unlocked' },
    ]);
    expect(LAYER_WORKFLOW_MASK_OPTIONS).toEqual([
      { value: 'all', label: 'All' },
      { value: 'has-mask', label: 'Has mask' },
      { value: 'no-mask', label: 'No mask' },
      { value: 'enabled-mask', label: 'Mask on' },
      { value: 'disabled-mask', label: 'Mask off' },
    ]);
  });

  it('uses plain sentence-case meaning and aria labels', () => {
    expect(LAYER_WORKFLOW_FILTER_COPY.meaning).toBe(
      'Filters combine with search. A layer in a hidden group still counts as visible here.',
    );
    expect(LAYER_WORKFLOW_FILTER_COPY.typeLabel).toBe('Filter layers by type');
    expect(LAYER_WORKFLOW_FILTER_COPY.visibilityLabel).toBe('Filter layers by visibility');
    expect(LAYER_WORKFLOW_FILTER_COPY.lockLabel).toBe('Filter layers by lock');
    expect(LAYER_WORKFLOW_FILTER_COPY.maskLabel).toBe('Filter layers by mask');
  });
});
