import { getBlendModeDefinition } from '@/engine/blendModes';
import type { Layer, LayerColorLabel } from '@/model/Layer';

const colorLabelNames: Record<LayerColorLabel, string> = {
  none: 'None',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  gray: 'Gray',
};

type LayerMeta = Pick<Layer, 'blendMode' | 'colorLabel' | 'effects' | 'hasMask' | 'maskEnabled' | 'opacity' | 'type'>;
type NamedLayerMeta = Pick<Layer, 'name'> & LayerMeta;
type LayerTargetMeta = Pick<Layer, 'name' | 'type'>;
type LayerVisibilityMeta = Pick<Layer, 'name' | 'visible'>;
type LayerMaskTargetMeta = Pick<Layer, 'maskEnabled' | 'name'>;
type LayerFooterTargetMeta = Pick<Layer, 'hasMask' | 'name'>;
type LayerHeaderControlTargetMeta = Pick<Layer, 'name'>;
type LayerLockTargetMeta = Pick<Layer, 'locked' | 'name'>;

export type LayerListEmptyStateKind = 'create-stack' | 'clear-filters' | 'no-document';
export type LayerListColorFilter = LayerColorLabel | 'all';
export type NewLayerSetupFill = 'background' | 'foreground' | 'transparent' | 'white';
export type LayerPanelFooterAction =
  | 'add-group'
  | 'add-layer'
  | 'add-mask'
  | 'delete'
  | 'duplicate'
  | 'move-bottom'
  | 'move-down'
  | 'move-top'
  | 'move-up';
export type LayerPanelHeaderControl = 'blend-mode' | 'opacity';

export interface LayerListEmptyState {
  body: string;
  kind: LayerListEmptyStateKind;
  title: string;
}

export interface LayerRowActionMeta {
  ariaLabel: string;
  tooltip: string;
}

export function layerColorLabelName(colorLabel: LayerColorLabel): string {
  return colorLabelNames[colorLabel];
}

export function layerListEmptyState({
  colorLabel = 'all',
  hasDocument,
  query = '',
}: {
  colorLabel?: LayerListColorFilter;
  hasDocument: boolean;
  query?: string;
}): LayerListEmptyState {
  if (!hasDocument) {
    return {
      body: 'Create or open a document to build a layer stack.',
      kind: 'no-document',
      title: 'No document',
    };
  }

  const trimmedQuery = query.trim();
  const hasColorFilter = colorLabel !== 'all';

  if (trimmedQuery || hasColorFilter) {
    return {
      body: layerFilterEmptyBody(trimmedQuery, colorLabel),
      kind: 'clear-filters',
      title: 'No matching layers',
    };
  }

  return {
    body: 'Add a raster layer or group to start building the stack.',
    kind: 'create-stack',
    title: 'No layers yet',
  };
}

export function layerPanelSearchMeta(hasDocument: boolean): LayerRowActionMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to search layers',
      tooltip: 'Open or create a document to search layers',
    };
  }

  return {
    ariaLabel: 'Search layers',
    tooltip: 'Search the layer stack by name',
  };
}

function layerFilterEmptyBody(query: string, colorLabel: LayerListColorFilter): string {
  const labelText = colorLabel === 'all'
    ? ''
    : colorLabel === 'none'
      ? 'unlabeled layers'
      : layerColorLabelName(colorLabel) + ' labeled layers';

  if (query && labelText) {
    return 'No layers match "' + query + '" within ' + labelText + '. Clear search or label filters to show the full stack.';
  }

  if (query) {
    return 'No layers match "' + query + '". Clear search to show the full stack.';
  }

  return 'No ' + labelText + ' found. Clear label filters to show the full stack.';
}

function opacityPercent(opacity: number): string {
  return Math.round(opacity * 100).toString() + '%';
}

function roundedSizePart(width: number | null, height: number | null): string {
  if (!width || !height) {
    return 'Document size';
  }

  return Math.max(1, Math.round(width)).toString() + ' x ' + Math.max(1, Math.round(height)).toString() + ' px';
}

function fillPart(fill: NewLayerSetupFill): string {
  if (fill === 'white') {
    return 'White pixels';
  }

  if (fill === 'foreground') {
    return 'Foreground color';
  }

  if (fill === 'background') {
    return 'Background color';
  }

  return 'Transparent pixels';
}

function requiredName(name: string): string {
  return name.trim() || 'Name required';
}

export function newLayerSetupSummary(name: string, fill: NewLayerSetupFill, width: number | null, height: number | null): string {
  const displayName = name.trim() || 'Automatic name';

  return [
    displayName,
    'Raster layer',
    roundedSizePart(width, height),
    fillPart(fill),
  ].join(' · ');
}

export function newGroupSetupSummary(name: string, width: number | null, height: number | null): string {
  return [
    requiredName(name),
    'Group layer',
    'Empty stack container',
    roundedSizePart(width, height),
  ].join(' · ');
}

export function duplicateLayerSetupSummary(sourceLayer: NamedLayerMeta | null, name: string): string {
  if (!sourceLayer) {
    return 'No active layer';
  }

  return [
    requiredName(name),
    'Duplicate layer',
    'From ' + sourceLayer.name,
    layerRowMetaText(sourceLayer),
  ].join(' · ');
}

export function renameLayerSetupSummary(sourceLayer: Pick<Layer, 'name' | 'type'> | null, name: string): string {
  if (!sourceLayer) {
    return 'No active layer';
  }

  const trimmed = name.trim();
  const action = !trimmed
    ? 'Name required'
    : trimmed === sourceLayer.name
      ? 'Name unchanged'
      : sourceLayer.name + ' -> ' + trimmed;

  return [
    action,
    sourceLayer.type === 'group' ? 'Group layer' : sourceLayer.type === 'adjustment' ? 'Adjustment layer' : 'Raster layer',
    'Rename only',
  ].join(' · ');
}

function effectsText(layer: Pick<LayerMeta, 'effects'>): string | null {
  if (layer.effects.length === 0) {
    return null;
  }

  const enabledCount = layer.effects.filter((effect) => effect.enabled).length;

  if (enabledCount === 0) {
    return 'fx off';
  }

  return enabledCount === 1 ? '1 fx' : enabledCount.toString() + ' fx';
}

export function layerRowMetaText(layer: LayerMeta): string {
  const parts: string[] = [];

  if (layer.type === 'group') {
    parts.push('Group');

    if (Math.round(layer.opacity * 100) !== 100) {
      parts.push(opacityPercent(layer.opacity));
    }

    if (layer.blendMode !== 'normal') {
      parts.push(getBlendModeDefinition(layer.blendMode).label);
    }
  } else {
    if (layer.type === 'adjustment') {
      parts.push('Adjustment');
    }

    parts.push(opacityPercent(layer.opacity), getBlendModeDefinition(layer.blendMode).label);
  }

  if (layer.hasMask) {
    parts.push(layer.maskEnabled ? 'Mask' : 'Mask off');
  }

  const effectSummary = effectsText(layer);
  if (effectSummary) {
    parts.push(effectSummary);
  }

  if (layer.colorLabel !== 'none') {
    parts.push(layerColorLabelName(layer.colorLabel));
  }

  return parts.join(' · ');
}

export function layerVisibilityActionMeta(layer: LayerVisibilityMeta): LayerRowActionMeta {
  const action = layer.visible ? 'Hide' : 'Show';

  return {
    ariaLabel: action + ' layer ' + layer.name + '. Option-click to show only this layer.',
    tooltip: action + ' ' + layer.name + ' (Option-click: show only this layer)',
  };
}

export function layerTargetActionMeta(layer: LayerTargetMeta, active: boolean): LayerRowActionMeta {
  if (layer.type === 'group') {
    return {
      ariaLabel: active ? 'Group selected: ' + layer.name : 'Select group ' + layer.name,
      tooltip: active ? 'Group selected: ' + layer.name : 'Select group ' + layer.name,
    };
  }

  if (layer.type === 'adjustment') {
    return {
      ariaLabel: active ? 'Adjustment layer selected: ' + layer.name : 'Select adjustment layer ' + layer.name,
      tooltip: active ? 'Adjustment layer selected: ' + layer.name : 'Select adjustment layer ' + layer.name,
    };
  }

  return {
    ariaLabel: active ? 'Layer pixels selected: ' + layer.name : 'Select pixels for layer ' + layer.name,
    tooltip: active ? 'Layer pixels selected: ' + layer.name : 'Select pixels for layer ' + layer.name,
  };
}

export function layerMaskActionMeta(layer: LayerMaskTargetMeta, active: boolean): LayerRowActionMeta {
  const shiftAction = layer.maskEnabled ? 'disable mask' : 'enable mask';

  return {
    ariaLabel: (active ? 'Layer mask selected for ' : 'Select layer mask for ') + layer.name + '. Shift-click to ' + shiftAction + '.',
    tooltip: (active ? 'Editing mask for ' : 'Edit mask for ') + layer.name + ' (Shift-click: ' + shiftAction + ')',
  };
}

export function layerPanelHeaderControlMeta(
  control: LayerPanelHeaderControl,
  activeLayer: LayerHeaderControlTargetMeta | null,
): LayerRowActionMeta {
  const target = control === 'blend-mode' ? 'blend mode' : 'opacity';

  if (!activeLayer) {
    return {
      ariaLabel: 'Select a layer to edit ' + target,
      tooltip: 'Select a layer to edit ' + target,
    };
  }

  if (control === 'blend-mode') {
    return {
      ariaLabel: 'Blend mode for layer ' + activeLayer.name,
      tooltip: 'Set blend mode for ' + activeLayer.name,
    };
  }

  return {
    ariaLabel: 'Opacity for layer ' + activeLayer.name,
    tooltip: 'Adjust opacity for ' + activeLayer.name,
  };
}

export function layerPanelLockActionMeta(activeLayer: LayerLockTargetMeta | null): LayerRowActionMeta {
  if (!activeLayer) {
    return {
      ariaLabel: 'Select a layer to lock or unlock',
      tooltip: 'Select a layer to lock or unlock',
    };
  }

  const action = activeLayer.locked ? 'Unlock' : 'Lock';

  return {
    ariaLabel: action + ' layer ' + activeLayer.name,
    tooltip: action + ' ' + activeLayer.name,
  };
}

export function layerPanelFooterActionMeta(
  action: LayerPanelFooterAction,
  {
    activeLayer,
    hasDocument,
  }: {
    activeLayer: LayerFooterTargetMeta | null;
    hasDocument: boolean;
  },
): LayerRowActionMeta {
  if (action === 'add-layer') {
    return hasDocument
      ? { ariaLabel: 'Add raster layer', tooltip: 'Add a new raster layer to the document' }
      : { ariaLabel: 'Create or open a document to add a layer', tooltip: 'Create or open a document to add a layer' };
  }

  if (action === 'add-group') {
    return hasDocument
      ? { ariaLabel: 'Add layer group', tooltip: 'Add a new group to organize layers' }
      : { ariaLabel: 'Create or open a document to add a group', tooltip: 'Create or open a document to add a group' };
  }

  if (action === 'add-mask') {
    if (!hasDocument) {
      return { ariaLabel: 'Create or open a document to add a layer mask', tooltip: 'Create or open a document to add a layer mask' };
    }

    if (!activeLayer) {
      return { ariaLabel: 'Select a layer to add a mask', tooltip: 'Select a layer to add a mask' };
    }

    if (activeLayer.hasMask) {
      return {
        ariaLabel: 'Layer ' + activeLayer.name + ' already has a mask',
        tooltip: activeLayer.name + ' already has a mask',
      };
    }

    return {
      ariaLabel: 'Add layer mask to ' + activeLayer.name,
      tooltip: 'Add a white, black, or selection mask to ' + activeLayer.name,
    };
  }

  if (!activeLayer) {
    const fallback: Record<Exclude<LayerPanelFooterAction, 'add-group' | 'add-layer' | 'add-mask'>, string> = {
      delete: 'delete',
      duplicate: 'duplicate',
      'move-bottom': 'move to bottom',
      'move-down': 'move down',
      'move-top': 'move to top',
      'move-up': 'move up',
    };

    return {
      ariaLabel: 'Select a layer to ' + fallback[action],
      tooltip: 'Select a layer to ' + fallback[action],
    };
  }

  if (action === 'duplicate') {
    return {
      ariaLabel: 'Duplicate layer ' + activeLayer.name,
      tooltip: 'Duplicate ' + activeLayer.name,
    };
  }

  if (action === 'delete') {
    return {
      ariaLabel: 'Delete layer ' + activeLayer.name,
      tooltip: 'Delete ' + activeLayer.name,
    };
  }

  if (action === 'move-bottom') {
    return {
      ariaLabel: 'Move layer ' + activeLayer.name + ' to bottom',
      tooltip: 'Move ' + activeLayer.name + ' to the bottom of its stack',
    };
  }

  if (action === 'move-down') {
    return {
      ariaLabel: 'Move layer ' + activeLayer.name + ' down',
      tooltip: 'Move ' + activeLayer.name + ' one step down',
    };
  }

  if (action === 'move-up') {
    return {
      ariaLabel: 'Move layer ' + activeLayer.name + ' up',
      tooltip: 'Move ' + activeLayer.name + ' one step up',
    };
  }

  return {
    ariaLabel: 'Move layer ' + activeLayer.name + ' to top',
    tooltip: 'Move ' + activeLayer.name + ' to the top of its stack',
  };
}
