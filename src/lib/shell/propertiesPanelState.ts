import { FIRST_RUN_EMPTY_COPY as COPY } from './firstRunEmptyCopy';
import { pathEnclosesArea } from '@/lib/vector/vector';
import type { Layer } from '@/model/Layer';

export type PropertiesPanelEmptyStateKind = 'open-document' | 'create-selection-target';
export type LayerPositionTarget = 'canvas' | 'selection';
type PixelLayerBoundsAction = 'fit' | 'fill' | 'crop';

export interface PropertiesPanelEmptyAction {
  kind: 'open-file' | 'try-sample' | 'add-layer' | 'add-curves';
  label: string;
}

export interface PropertiesPanelEmptyState {
  actions: PropertiesPanelEmptyAction[];
  body: string;
  kind: PropertiesPanelEmptyStateKind;
  title: string;
}

export function propertiesPanelEmptyState(hasDocument: boolean): PropertiesPanelEmptyState {
  if (!hasDocument) {
    return {
      actions: [
        { kind: 'open-file', label: 'Open File…' },
        { kind: 'try-sample', label: 'Try a sample' },
      ],
      body: COPY.propertiesPhotoBody,
      kind: 'open-document',
      title: COPY.propertiesPhotoTitle,
    };
  }

  return {
    actions: [
      { kind: 'add-layer', label: 'Add layer' },
      { kind: 'add-curves', label: 'Add Curves' },
    ],
    body: COPY.propertiesLayerBody,
    kind: 'create-selection-target',
    title: COPY.propertiesLayerTitle,
  };
}

export function layerPositionDisabledReason(
  layer: Pick<Layer, 'locked' | 'type'> | null,
  target: LayerPositionTarget,
  hasSelection: boolean,
): string | null {
  if (!layer) {
    return 'Select a layer first';
  }

  if (layer.type !== 'raster') {
    return 'Select a pixel or text layer first';
  }

  if (layer.locked) {
    return 'Unlock the layer to move it';
  }

  if (target === 'selection' && !hasSelection) {
    return 'Make a selection first';
  }

  return null;
}

export function pixelLayerFitDisabledReason(
  layer: Pick<Layer, 'locked' | 'text' | 'type'> | null,
  target: LayerPositionTarget,
  hasSelection: boolean,
  action: PixelLayerBoundsAction = 'fit',
): string | null {
  if (!layer) {
    return 'Select a layer first';
  }

  if (layer.type !== 'raster') {
    return 'Select a pixel layer first';
  }

  if (layer.text) {
    return action === 'fit' ? 'Use the Text fit controls for editable text' : 'Select a pixel layer first';
  }

  if (layer.locked) {
    return 'Unlock the layer to ' + action + ' it';
  }

  if (target === 'selection' && !hasSelection) {
    return 'Make a selection first';
  }

  return null;
}

/**
 * Vector-layer gating, kept beside the text gates above so the two live-editable
 * layer kinds refuse for parallel reasons and with parallel copy. A locked vector
 * layer refuses edits exactly where a locked text layer does; converting to a
 * selection is read-only and stays available while locked, like Text to Selection.
 */
type VectorLayerGateTarget = Pick<Layer, 'locked' | 'vector'>;

export function vectorSectionDisabledReason(layer: VectorLayerGateTarget | null): string | null {
  if (!layer?.vector) {
    return 'Select a shape or path layer first';
  }

  if (layer.locked) {
    return 'Unlock the vector layer to edit its fill and stroke';
  }

  return null;
}

export function rasterizeVectorLayerDisabledReason(layer: VectorLayerGateTarget | null): string | null {
  if (!layer?.vector) {
    return 'Select a shape or path layer first';
  }

  if (layer.locked) {
    return 'Unlock the active vector layer first';
  }

  return null;
}

/**
 * Vector Path to Selection fills only closed subpaths that enclose area, so an
 * open Pen path or a Line shape would select nothing; refuse it up front.
 */
export function vectorPathToSelectionDisabledReason(layer: VectorLayerGateTarget | null): string | null {
  if (!layer?.vector) {
    return 'Select a shape or path layer first';
  }

  return layer.vector.shapes.some((shape) => pathEnclosesArea(shape.path))
    ? null
    : 'Close the path first. Open paths and lines have no inside to select';
}
