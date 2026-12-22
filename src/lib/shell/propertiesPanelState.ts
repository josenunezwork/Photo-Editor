import { pathEnclosesArea } from '@/lib/vector/vector';
import type { Layer } from '@/model/Layer';

export type PropertiesPanelEmptyStateKind = 'open-document' | 'create-selection-target';
export type LayerPositionTarget = 'canvas' | 'selection';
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

/**
 * Vector-layer gating, kept beside the text gates above so the two live-editable
 * layer kinds refuse for parallel reasons and with parallel copy. A locked vector
 * layer refuses edits exactly where a locked text layer does; converting to a
 * selection is read-only and stays available while locked, like Text to Selection.
 */
export type VectorLayerGateTarget = Pick<Layer, 'locked' | 'vector'>;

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

