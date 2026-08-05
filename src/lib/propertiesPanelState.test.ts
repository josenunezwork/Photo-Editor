import { describe, expect, it } from 'vitest';

import {
  layerPositionDisabledReason,
  layerRotationDegrees,
  layerRotationRadians,
  pixelLayerFitDisabledReason,
  propertiesPanelEmptyState,
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
  vectorSectionDisabledReason,
} from './propertiesPanelState';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent } from '@/model/VectorContent';

const VECTOR_CONTENT: VectorContent = {
  shapes: [{
    id: 'shape-1',
    path: shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }),
    fill: createVectorFill(),
    stroke: createVectorStroke(),
  }],
};

describe('vector layer gating', () => {
  it('asks for a vector layer when there is none', () => {
    expect(vectorSectionDisabledReason(null)).toBe('Select a shape or path layer first');
    expect(vectorSectionDisabledReason({ locked: false })).toBe('Select a shape or path layer first');
    expect(rasterizeVectorLayerDisabledReason({ locked: false })).toBe('Select a shape or path layer first');
    expect(vectorPathToSelectionDisabledReason({ locked: false })).toBe('Select a shape or path layer first');
  });

  it('refuses geometry and style edits on a locked vector layer', () => {
    const locked = { locked: true, vector: VECTOR_CONTENT };

    expect(vectorSectionDisabledReason(locked)).toBe('Unlock the vector layer to edit its fill and stroke');
    expect(rasterizeVectorLayerDisabledReason(locked)).toBe('Unlock the active vector layer first');
  });

  it('still converts a locked vector layer to a selection, like Text to Selection', () => {
    expect(vectorPathToSelectionDisabledReason({ locked: true, vector: VECTOR_CONTENT })).toBeNull();
  });

  it('allows everything on an unlocked vector layer', () => {
    const unlocked = { locked: false, vector: VECTOR_CONTENT };

    expect(vectorSectionDisabledReason(unlocked)).toBeNull();
    expect(rasterizeVectorLayerDisabledReason(unlocked)).toBeNull();
    expect(vectorPathToSelectionDisabledReason(unlocked)).toBeNull();
  });
});

describe('propertiesPanelEmptyState', () => {
  it('offers document-start actions before anything is open', () => {
    expect(propertiesPanelEmptyState(false)).toEqual({
      actions: [
        { kind: 'open-file', label: 'Open File' },
        { kind: 'try-sample', label: 'Try Sample' },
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

describe('layerPositionDisabledReason', () => {
  it('explains unavailable layer positioning states', () => {
    expect(layerPositionDisabledReason(null, 'canvas', false)).toBe('Select a layer first');
    expect(layerPositionDisabledReason({ locked: false, type: 'group' }, 'canvas', false)).toBe('Select a raster or text layer first');
    expect(layerPositionDisabledReason({ locked: true, type: 'raster' }, 'canvas', false)).toBe('Unlock the layer to move it');
    expect(layerPositionDisabledReason({ locked: false, type: 'raster' }, 'selection', false)).toBe('Make a selection first');
  });

  it('keeps canvas and selection positioning enabled for unlocked raster layers', () => {
    const layer = { locked: false, type: 'raster' } as const;

    expect(layerPositionDisabledReason(layer, 'canvas', false)).toBeNull();
    expect(layerPositionDisabledReason(layer, 'selection', true)).toBeNull();
  });
});

describe('pixelLayerFitDisabledReason', () => {
  it('explains unavailable pixel-layer fit states', () => {
    expect(pixelLayerFitDisabledReason(null, 'canvas', false)).toBe('Select a layer first');
    expect(pixelLayerFitDisabledReason({ locked: false, text: undefined, type: 'group' }, 'canvas', false)).toBe('Select a pixel layer first');
    expect(pixelLayerFitDisabledReason({ locked: false, text: { content: 'Text' } as never, type: 'raster' }, 'canvas', false)).toBe('Use the Text fit controls for editable text');
    expect(pixelLayerFitDisabledReason({ locked: true, text: undefined, type: 'raster' }, 'canvas', false)).toBe('Unlock the layer to fit it');
    expect(pixelLayerFitDisabledReason({ locked: false, text: { content: 'Text' } as never, type: 'raster' }, 'canvas', false, 'fill')).toBe('Select a pixel layer first');
    expect(pixelLayerFitDisabledReason({ locked: true, text: undefined, type: 'raster' }, 'canvas', false, 'crop')).toBe('Unlock the layer to crop it');
    expect(pixelLayerFitDisabledReason({ locked: false, text: undefined, type: 'raster' }, 'selection', false)).toBe('Make a selection first');
  });

  it('keeps canvas and selection fitting enabled for unlocked pixel layers', () => {
    const layer = { locked: false, text: undefined, type: 'raster' } as const;

    expect(pixelLayerFitDisabledReason(layer, 'canvas', false)).toBeNull();
    expect(pixelLayerFitDisabledReason(layer, 'selection', true)).toBeNull();
  });
});

describe('layer rotation helpers', () => {
  it('formats radians as one-decimal degrees for Properties input', () => {
    expect(layerRotationDegrees(Math.PI / 6)).toBe(30);
    expect(layerRotationDegrees(Math.PI / 7)).toBe(25.7);
    expect(layerRotationDegrees(Number.NaN)).toBe(0);
  });

  it('converts degree input back to radians for the layer model', () => {
    expect(layerRotationRadians(45)).toBeCloseTo(Math.PI / 4);
    expect(layerRotationRadians(-90)).toBeCloseTo(-Math.PI / 2);
  });
});
