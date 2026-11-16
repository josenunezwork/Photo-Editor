import { describe, expect, it } from 'vitest';

import { duplicateLayerNameDraft, pastedImageName, PASTED_IMAGE_NAME, type LayerNameCandidate } from './layerNames';

const layer = (name: string, parentId: string | null = null): LayerNameCandidate => ({ name, parentId });

describe('duplicateLayerNameDraft', () => {
  it('adds a copy suffix for the first duplicate', () => {
    expect(duplicateLayerNameDraft([layer('Background')], layer('Background'))).toBe('Background copy');
  });

  it('increments duplicate copy names in the same sibling stack', () => {
    const layers = [layer('Background'), layer('Background copy'), layer('Background copy 2')];

    expect(duplicateLayerNameDraft(layers, layers[0])).toBe('Background copy 3');
  });

  it('continues the original copy series when duplicating an existing copy', () => {
    const layers = [layer('Background'), layer('Background copy')];

    expect(duplicateLayerNameDraft(layers, layers[1])).toBe('Background copy 2');
  });

  it('only considers sibling layers when avoiding duplicate names', () => {
    const layers = [layer('Dodge', 'group-a'), layer('Dodge copy', 'group-b')];

    expect(duplicateLayerNameDraft(layers, layers[0])).toBe('Dodge copy');
  });

  it('falls back to a generic layer name for blank source names', () => {
    expect(duplicateLayerNameDraft([layer('   ')], layer('   '))).toBe('Layer copy');
  });
});

it('numbers pasted images across the document without changing imported filenames', () => {
  expect(pastedImageName([])).toBe(PASTED_IMAGE_NAME);
  expect(pastedImageName([layer(PASTED_IMAGE_NAME), layer(PASTED_IMAGE_NAME + ' 2', 'group')])).toBe(PASTED_IMAGE_NAME + ' 3');
});
