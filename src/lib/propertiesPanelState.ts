import type { Layer } from '@/model/Layer';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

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
        { kind: 'open-file', label: 'Open image' },
        { kind: 'try-sample', label: 'Try sample' },
      ],
      body: 'Open an image or sample project to inspect layers, effects, masks, and text.',
      kind: 'open-document',
      title: 'No editable target yet',
    };
  }

  return {
    actions: [
      { kind: 'add-layer', label: 'Add layer' },
      { kind: 'add-curves', label: 'Add Curves' },
    ],
    body: 'Select a layer, or create a new layer target to start editing properties.',
    kind: 'create-selection-target',
    title: 'Select a layer or adjustment',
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
    return 'Select a raster or text layer first';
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

export function layerRotationDegrees(rotation: number): number {
  if (!Number.isFinite(rotation)) {
    return 0;
  }

  return Math.round(rotation * RAD_TO_DEG * 10) / 10;
}

export function layerRotationRadians(degrees: number): number {
  return degrees * DEG_TO_RAD;
}
