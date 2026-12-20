import { FIRST_RUN_EMPTY_COPY as COPY } from './firstRunEmptyCopy';
import { describe, expect, it } from 'vitest';

import {
  layerPositionDisabledReason,
  layerStyleSliderRange,
  pixelLayerFitDisabledReason,
  propertiesPanelEmptyState,
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
  vectorSectionDisabledReason,
} from './propertiesPanelState';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent, type VectorPath } from '@/model/VectorContent';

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

describe('vector path to selection gating', () => {
  const NO_INSIDE_REASON = 'Close the path first. Open paths and lines have no inside to select';
  const contentOf = (...paths: VectorPath[]): VectorContent => ({
    shapes: paths.map((path, index) => ({
      id: `shape-${index}`,
      path,
      fill: createVectorFill(),
      stroke: createVectorStroke(),
    })),
  });
  const openPenPath: VectorPath = {
    subpaths: [{
      closed: false,
      anchors: [
        { x: 0, y: 0 },
        { x: 20, y: 5 },
        { x: 40, y: 30 },
      ],
    }],
  };
  const flatClosedPath: VectorPath = {
    subpaths: [{
      closed: true,
      anchors: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 20, y: 0 },
      ],
    }],
  };

  it('refuses open Pen paths and Line shapes, which have nothing to select', () => {
    expect(vectorPathToSelectionDisabledReason({ locked: false, vector: contentOf(openPenPath) })).toBe(NO_INSIDE_REASON);
    expect(vectorPathToSelectionDisabledReason({
      locked: false,
      vector: contentOf(shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 0 })),
    })).toBe(NO_INSIDE_REASON);
    expect(vectorPathToSelectionDisabledReason({ locked: true, vector: contentOf(openPenPath) })).toBe(NO_INSIDE_REASON);
  });

  it('refuses a closed path that lies flat on a line', () => {
    expect(vectorPathToSelectionDisabledReason({ locked: false, vector: contentOf(flatClosedPath) })).toBe(NO_INSIDE_REASON);
  });

  it('allows closed shapes, and layers where any one shape is closed', () => {
    expect(vectorPathToSelectionDisabledReason({
      locked: false,
      vector: contentOf(shapePathFromRect('ellipse', { x: 0, y: 0, w: 30, h: 20 })),
    })).toBeNull();
    expect(vectorPathToSelectionDisabledReason({
      locked: false,
      vector: contentOf(openPenPath, shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 })),
    })).toBeNull();
  });
});

describe('propertiesPanelEmptyState', () => {
  it('offers document-start actions before anything is open', () => {
    expect(propertiesPanelEmptyState(false)).toEqual({
      actions: [
        { kind: 'open-file', label: 'Open File…' },
        { kind: 'try-sample', label: 'Try a sample' },
      ],
      body: COPY.propertiesPhotoBody,
      kind: 'open-document',
      title: COPY.propertiesPhotoTitle,
    });
  });

  it('offers layer-target actions when a document has nothing selected', () => {
    expect(propertiesPanelEmptyState(true)).toEqual({
      actions: [
        { kind: 'add-layer', label: 'Add layer' },
        { kind: 'add-curves', label: 'Add Curves' },
      ],
      body: COPY.propertiesLayerBody,
      kind: 'create-selection-target',
      title: COPY.propertiesLayerTitle,
    });
  });
});

describe('layerPositionDisabledReason', () => {
  it('explains unavailable layer positioning states', () => {
    expect(layerPositionDisabledReason(null, 'canvas', false)).toBe('Select a layer first');
    const nonPixelReason = layerPositionDisabledReason({ locked: false, type: 'group' }, 'canvas', false);
    expect(nonPixelReason).toBe('Select a pixel or text layer first');
    expect(nonPixelReason).not.toMatch(/raster/i);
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

describe('layerStyleSliderRange', () => {
  it('keeps the control range when the value is inside it', () => {
    expect(layerStyleSliderRange(0, 100, 40)).toEqual({ min: 0, max: 100 });
    expect(layerStyleSliderRange(0, 100, 100)).toEqual({ min: 0, max: 100 });
  });

  it('widens the range to the true value after Image Size scaled a style past it', () => {
    // Distance 100 px doubled by Image Size: the slider and field must show 200, not 100.
    expect(layerStyleSliderRange(0, 100, 200)).toEqual({ min: 0, max: 200 });
    // A crop can shrink a 1 px minimum size below the slider floor.
    expect(layerStyleSliderRange(1, 60, 0.5)).toEqual({ min: 0.5, max: 60 });
  });

  it('holds a widened range while the value is lowered back into the usual one', () => {
    const widened = layerStyleSliderRange(0, 100, 200);
    expect(layerStyleSliderRange(0, 100, 150, widened)).toEqual({ min: 0, max: 200 });
    expect(layerStyleSliderRange(0, 100, 20, widened)).toEqual({ min: 0, max: 200 });
  });
});
