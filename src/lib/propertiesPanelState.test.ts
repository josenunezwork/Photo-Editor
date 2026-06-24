import { describe, expect, it } from 'vitest';

import { propertiesPanelEmptyState } from './propertiesPanelState';

describe('propertiesPanelEmptyState', () => {
  it('offers document-start actions before anything is open', () => {
    expect(propertiesPanelEmptyState(false)).toEqual({
      actions: [
        { kind: 'open-file', label: 'Open image' },
        { kind: 'try-sample', label: 'Try sample' },
      ],
      body: 'Open an image or sample project to inspect layers, effects, masks, and text.',
      kind: 'open-document',
      title: 'No editable target yet',
    });
  });

  it('offers layer-target actions when a document has nothing selected', () => {
    expect(propertiesPanelEmptyState(true)).toEqual({
      actions: [
        { kind: 'add-layer', label: 'Add layer' },
        { kind: 'add-curves', label: 'Add Curves' },
      ],
      body: 'Select a layer, or create a new layer target to start editing properties.',
      kind: 'create-selection-target',
      title: 'Select a layer or adjustment',
    });
  });
});
