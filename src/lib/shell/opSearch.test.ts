import { describe, expect, it } from 'vitest';

import { OP_DEFINITIONS, opDefinitionsByCategory } from '@/engine/ops/registry';

import type { OpCategoryGroup } from './opSearch';
import { adjacentOp, countOps, filterOpCategories, firstOp, flattenOps, opDescription, opSearchEmptyState } from './opSearch';

const categories: OpCategoryGroup[] = [
  {
    category: 'Tone',
    ops: [
      { type: 'brightness-contrast', label: 'Brightness-Contrast', category: 'Tone', params: [] },
      { type: 'levels', label: 'Levels', category: 'Tone', params: [] },
    ],
  },
  {
    category: 'Blur',
    ops: [
      { type: 'gaussian-blur', label: 'Gaussian Blur', category: 'Blur', params: [] },
      { type: 'motion-blur', label: 'Motion Blur', category: 'Blur', params: [] },
    ],
  },
  {
    category: 'Stylize',
    ops: [
      { type: 'comic', label: 'Comic', category: 'Stylize', params: [] },
    ],
  },
];

describe('op search helpers', () => {
  it('returns a defensive copy when the search is blank', () => {
    const filtered = filterOpCategories(categories, '   ');

    expect(filtered).toEqual(categories);
    expect(filtered[0]?.ops).not.toBe(categories[0]?.ops);
  });

  it('filters operations case-insensitively and removes empty categories', () => {
    expect(filterOpCategories(categories, 'blur')).toEqual([
      {
        category: 'Blur',
        ops: [
          { type: 'gaussian-blur', label: 'Gaussian Blur', category: 'Blur', params: [] },
          { type: 'motion-blur', label: 'Motion Blur', category: 'Blur', params: [] },
        ],
      },
    ]);
  });

  it('matches operation category, description, and intent keywords', () => {
    expect(filterOpCategories(categories, 'tone').flatMap((category) => category.ops.map((op) => op.type))).toEqual([
      'brightness-contrast',
      'levels',
    ]);
    expect(filterOpCategories(categories, 'camera movement').flatMap((category) => category.ops.map((op) => op.type))).toEqual([
      'motion-blur',
    ]);
    expect(filterOpCategories(categories, 'soften').flatMap((category) => category.ops.map((op) => op.type))).toEqual([
      'gaussian-blur',
    ]);
  });

  it('exposes operation descriptions for richer picker rows', () => {
    expect(opDescription(categories[1]?.ops[0] ?? categories[0].ops[0])).toBe(
      'Soften detail with a smooth Gaussian radius on X and Y axes.',
    );
  });

  it('trims search text and counts visible operations', () => {
    const filtered = filterOpCategories(categories, '  motion ');

    expect(countOps(filtered)).toBe(1);
    expect(filtered[0]?.ops[0]?.label).toBe('Motion Blur');
  });

  it('returns the first visible operation across categories', () => {
    expect(firstOp(filterOpCategories(categories, 'blur'))?.type).toBe('gaussian-blur');
    expect(firstOp(filterOpCategories(categories, 'nope'))).toBeNull();
  });

  it('flattens visible operations while preserving category order', () => {
    expect(flattenOps(filterOpCategories(categories, '')).map((op) => op.type)).toEqual([
      'brightness-contrast',
      'levels',
      'gaussian-blur',
      'motion-blur',
      'comic',
    ]);
  });

  it('moves adjacent operation selection through the visible list', () => {
    expect(adjacentOp(categories, 'levels', 1)?.type).toBe('gaussian-blur');
    expect(adjacentOp(categories, 'brightness-contrast', -1)?.type).toBe('comic');
    expect(adjacentOp(categories, null, 1)?.type).toBe('brightness-contrast');
    expect(adjacentOp(categories, null, -1)?.type).toBe('comic');
    expect(adjacentOp(filterOpCategories(categories, 'nope'), 'levels', 1)).toBeNull();
  });

  it('returns an actionable empty state only for active searches', () => {
    expect(opSearchEmptyState('   ')).toBeNull();
    expect(opSearchEmptyState('posterize')).toEqual({
      actionLabel: 'Clear Search',
      body: 'No filters or adjustments match “posterize”. Clear Search to show the full operation catalog.',
      title: 'No matching operations',
    });
  });

  it('trims the operation query in empty-state copy', () => {
    expect(opSearchEmptyState('  neon glow  ')?.body).toBe(
      'No filters or adjustments match “neon glow”. Clear Search to show the full operation catalog.',
    );
  });

  it('puts the adjustment whose name was typed first, because Enter adds the first row', () => {
    const everything = opDefinitionsByCategory();
    for (const op of OP_DEFINITIONS) {
      expect(firstOp(filterOpCategories(everything, op.label))?.type, op.label).toBe(op.type);
    }
    expect(firstOp(filterOpCategories(everything, 'vib'))?.type).toBe('vibrance');
    expect(firstOp(filterOpCategories(everything, 'brightness contrast'))?.type).toBe('brightness-contrast');
    expect(firstOp(filterOpCategories(everything, 'black and white'))?.type).toBe('black-white');
  });
});
