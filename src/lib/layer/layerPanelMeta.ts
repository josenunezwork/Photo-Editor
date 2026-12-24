import { joinCopyList } from '@/lib/layer/layerCopyList';
import { type PassThroughGroupIsolationReason, passThroughGroupIsolationReasons } from '@/engine/groupCompositing';
import { getBlendModeDefinition } from '@/engine/blendModes';
import {
  layerColorLabelName,
  type LayerContextMenuActionMeta,
  type LayerFilterCountMeta,
  type LayerGroupCompositingContextMode,
  type LayerListColorFilter,
  type LayerListEmptyState,
  type LayerMeta,
  type LayerPanelFooterAction,
  type LayerPanelHeaderControl,
  type LayerRowActionMeta,
  layerRowMetaText,
  type LayerRowMetaTextOptions,
  layerTypeLabel,
  type LayerVisibilityActionOptions,
  type LayerVisibilityAnnouncementOptions,
  safeWholeCount,
} from '@/lib/layer/layerMeta';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { altKeyName, currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';
import type { Layer } from '@/model/Layer';
import { countNoun } from '@/lib/shell/copyFormat';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';

/**
 * States the visibility a press produced, for a live region.
 *
 * Polarity, matching `layerVisibilityActionMeta` above: the caller passes the
 * layer as it stood BEFORE the press and this states the value after, so a
 * layer that was visible has just been hidden. The eye's own state stays the
 * caller's judgement here exactly as it does for the action name.
 *
 * A name change on a control the user is already focused on is not re-read
 * after activation, so the eye's `ariaLabel` cannot carry this: the result has
 * to be said somewhere that announces on change.
 */
export function layerVisibilityAnnouncement(
  layer: LayerVisibilityMeta,
  options?: LayerVisibilityAnnouncementOptions
): string {
  const nextVisible = !layer.visible;
  const selectedLayerCount = options?.selectedLayerCount ?? 1;

  if (selectedLayerCount > 1) {
    return selectedLayerCount.toString() + ' selected layers ' + (nextVisible ? 'shown' : 'hidden') + '.';
  }

  const result = layer.name + (nextVisible ? ' shown.' : ' hidden.');
  const blockedByGroupName = options?.blockedByGroupName;

  // Only a layer that is now on can be contradicted by its ancestor group. A
  // layer the press just hid is off for its own reason, and the clause would be
  // noise on top of an answer the user already has.
  return nextVisible && blockedByGroupName
    ? result + ' ' + blockedByGroupClause(layer.name, blockedByGroupName)
    : result;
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
    tooltip: (active ? 'Layer pixels selected: ' + layer.name : 'Select pixels for layer ' + layer.name)
      + (layer.text ? ' (double-click: edit the text)' : ''),
  };
}

/** The primary modifier as a Mac keyboard prints it (⌘), or Ctrl elsewhere. */
export function primaryKeyName(platform = currentPlatformLabel()): string {
  return shortcutPlatform(platform) === 'mac' ? '⌘' : 'Ctrl';
}

export function layerMaskActionMeta(layer: LayerMaskTargetMeta, active: boolean, platform = currentPlatformLabel()): LayerRowActionMeta {
  const shiftAction = layer.maskEnabled ? 'disable mask' : 'enable mask';
  const alt = altKeyName(platform);
  const primary = primaryKeyName(platform);

  return {
    ariaLabel: (active ? 'Layer mask selected for ' : 'Select layer mask for ') + layer.name + '. Shift-click to ' + shiftAction
      + ', ' + alt + '-click to view it alone, ' + primary + '-click to load it as a selection.',
    tooltip: (active ? 'Editing mask for ' : 'Edit mask for ') + layer.name + ' (Shift-click: ' + shiftAction
      + ' · ' + alt + '-click: view alone · ' + primary + '-click: select)',
  };
}

export function layerPanelHeaderControlMeta(
  control: LayerPanelHeaderControl,
  activeLayer: LayerHeaderControlTargetMeta | null
): LayerRowActionMeta {
  const target = control === 'blend-mode' ? 'blend mode' : 'opacity';

  if (!activeLayer) {
    return {
      ariaLabel: 'Select a layer to edit ' + target,
      tooltip: 'Select a layer to edit ' + target,
    };
  }

  if (control === 'blend-mode') {
    if (activeLayer.type === 'adjustment') {
      return {
        ariaLabel: 'Blend mode unavailable for adjustment layer ' + activeLayer.name,
        tooltip: 'Adjustment layers use Normal blending. Use layer or effect opacity to control intensity.',
      };
    }

    return {
      ariaLabel: 'Blend mode for layer ' + activeLayer.name,
      tooltip: 'Blend mode for ' + activeLayer.name + '. Hover a mode to preview it.',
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

export function layerGroupCompositingContextActionMeta(
  targetMode: LayerGroupCompositingContextMode,
  layer: Pick<Layer, 'blendMode' | 'type'>
): LayerContextMenuActionMeta {
  const modeLabel = targetMode === 'pass-through' ? 'Pass-through' : 'Normal';

  if (layer.type !== 'group') {
    return {
      disabled: true,
      disabledReason: 'Select a group layer first',
      label: 'Set Group ' + modeLabel,
    };
  }

  if (layer.blendMode === targetMode) {
    return {
      disabled: true,
      disabledReason: 'Group already uses ' + modeLabel,
      label: 'Set Group ' + modeLabel,
    };
  }

  return {
    disabled: false,
    label: 'Set Group ' + modeLabel,
  };
}

export function layerPanelFooterActionMeta(
  action: LayerPanelFooterAction,
  {
    activeLayer, hasDocument, newLayerParent,
  }: {
    activeLayer: LayerFooterTargetMeta | null;
    hasDocument: boolean;
    /**
     * The group `parentForNewLayer` resolves to, when it resolves to one. A new
     * layer lands inside it rather than beside the active row, so the tooltip
     * names the destination instead of saying only “the document”.
     */
    newLayerParent?: LayerNewParentMeta | null;
  }
): LayerRowActionMeta {
  if (action === 'add-layer') {
    if (!hasDocument) {
      return { ariaLabel: 'Open or create a document to add a layer', tooltip: 'Open or create a document to add a layer' };
    }

    if (newLayerParent && newLayerParent.type === 'group') {
      return { ariaLabel: 'New layer in ' + newLayerParent.name, tooltip: 'New layer in ' + newLayerParent.name };
    }

    return { ariaLabel: 'New layer', tooltip: 'New layer' };
  }

  if (action === 'add-group') {
    return hasDocument
      ? { ariaLabel: 'New group', tooltip: 'New group' }
      : { ariaLabel: 'Open or create a document to add a group', tooltip: 'Open or create a document to add a group' };
  }

  if (action === 'add-mask') {
    if (!hasDocument) {
      return { ariaLabel: 'Open or create a document to add a layer mask', tooltip: 'Open or create a document to add a layer mask' };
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
      tooltip: 'Add layer mask to ' + activeLayer.name,
    };
  }

  if (!activeLayer) {
    const fallback: Record<Exclude<LayerPanelFooterAction, 'add-group' | 'add-layer' | 'add-mask'>, string> = {
      delete: 'delete',
      duplicate: 'duplicate',
      'move-down': 'move down',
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
      tooltip: 'Duplicate layer ' + activeLayer.name,
    };
  }

  if (action === 'delete') {
    return {
      ariaLabel: 'Delete layer ' + activeLayer.name,
      tooltip: 'Delete layer ' + activeLayer.name,
    };
  }

  if (action === 'move-down') {
    return {
      ariaLabel: 'Move layer ' + activeLayer.name + ' down',
      tooltip: 'Move layer ' + activeLayer.name + ' down',
    };
  }

  return {
    ariaLabel: 'Move layer ' + activeLayer.name + ' up',
    tooltip: 'Move layer ' + activeLayer.name + ' up',
  };
}

export function layerVisibilityActionMeta(
  layer: LayerVisibilityMeta,
  options?: LayerVisibilityActionOptions
): LayerRowActionMeta {
  const action = layer.visible ? 'Hide' : 'Show';
  const alt = altKeyName(options?.platform);
  const ariaLabel = action + ' layer ' + layer.name + '. ' + alt + '-click to show only this layer.';
  const tooltip = action + ' ' + layer.name + ' (' + alt + '-click: show only this layer)';
  const blockedByGroupName = options?.blockedByGroupName;

  if (!blockedByGroupName) {
    return { ariaLabel, tooltip };
  }

  const blockedClause = blockedByGroupClause(layer.name, blockedByGroupName);

  return {
    ariaLabel: ariaLabel + ' ' + blockedClause,
    tooltip: tooltip + '. ' + blockedClause,
  };
}

/** The styles by name, hidden ones marked, so the row's "2 styles" can be read without opening the panel. */
function styleListText(layer: Pick<LayerMeta, 'styles'>): string {
  if (layer.styles.length === 0) return '';
  return ' Styles: ' + layer.styles.map((style) => LAYER_STYLE_LABELS[style.type] + (style.enabled ? '' : ' (hidden)')).join(', ') + '.';
}

export function layerRowMetaTooltip(layer: LayerMeta, groupChildCount?: number, options?: LayerRowMetaTextOptions): string {
  const blockedByGroup = options?.blockedByGroup === true ? { blockedByGroup: true } : undefined;

  if (layer.type === 'group') {
    const prefix = (blockedByGroup ? 'Group off. ' : '') + groupChildCountTooltipPrefix(groupChildCount);

    if (layer.clipToBelow) {
      return prefix + 'Clipped group: children render as an isolated stack, then the result is limited to the clipping-base alpha.';
    }

    if (layer.blendMode !== 'pass-through') {
      return prefix + 'Group uses ' + getBlendModeDefinition(layer.blendMode).label + ' mode, so children render as an isolated stack before compositing.';
    }

    const isolationReasons = passThroughGroupIsolationReasons(layer);

    if (isolationReasons.length === 0) {
      return prefix + 'Pass-through group: child blend modes see the layers below the group.';
    }

    return [
      prefix + 'Pass-through group is isolated by ' + joinCopyList(isolationReasons.map((reason) => passThroughIsolationReasonText[reason])) + '.',
      isolationReasons.length === 1 ? 'Reset that modifier to let child blend modes see the backdrop.' : 'Reset those modifiers to let child blend modes see the backdrop.',
    ].join(' ');
  }

  if (layer.type === 'adjustment') {
    const scope = layer.adjustmentScope === 'group'
      ? 'It affects only content in its parent group.'
      : layer.adjustmentScope === 'clipping-base'
        ? 'It affects only the sibling clipping run anchored below it.'
        : 'It affects the composited backdrop below it.';

    return 'Adjustment layer: ' + layerRowMetaText(layer, undefined, blockedByGroup) + '. ' + scope;
  }

  return layerTypeLabel(layer) + ': ' + layerRowMetaText(layer, undefined, blockedByGroup) + (layer.clipToBelow ? '. Its pixels are clipped to the base sibling alpha.' : '.')
    + styleListText(layer);
}

/**
 * The eye is the only control on the row that claims the pixels are on the
 * canvas. When an ancestor group is off they are not, and the reason is one map
 * lookup away rather than something the user can deduce from the row. One home
 * for the sentence, because both the eye's name and the visibility announcement
 * state the same fact and must not drift apart.
 */
export function blockedByGroupClause(layerName: string, blockedByGroupName: string): string {
  return 'Group ' + blockedByGroupName + ' is off, so ' + layerName + ' is not on the canvas.';
}

export function groupChildCountTooltipPrefix(groupChildCount?: number): string {
  if (typeof groupChildCount !== 'number') {
    return '';
  }

  return 'Contains ' + countNoun(groupChildCount, 'direct child', 'direct children') + '. ';
}

export function layerFilterEmptyBody(query: string, colorLabel: LayerListColorFilter): string {
  const labelText = colorLabel === 'all'
    ? ''
    : colorLabel === 'none'
      ? 'without a label'
      : 'labeled ' + layerColorLabelName(colorLabel);

  // The Clear Filters button under this line is the way back, so the line only says what was looked for.
  if (query) {
    return 'No layer ' + (labelText ? labelText + ' ' : '') + 'matches “' + query + '”.';
  }

  return colorLabel === 'none' ? 'Every layer has a label.' : 'No layer is ' + labelText + '.';
}

export function layerColorFilterOptionMeta(
  colorLabel: LayerListColorFilter,
  count: number,
  active: boolean
): LayerRowActionMeta {
  const action = active ? 'Showing' : 'Filter';
  const countText = ', ' + countNoun(count, 'layer');

  if (colorLabel === 'all') {
    const label = active ? 'Showing all layer labels' : 'Show all layer labels';
    return {
      ariaLabel: label + countText,
      tooltip: label + countText,
    };
  }

  if (colorLabel === 'none') {
    const label = action + ' unlabeled layers';
    return {
      ariaLabel: label + countText,
      tooltip: label + countText,
    };
  }

  const label = action + ' ' + colorLabel.toLowerCase() + ' labeled layers';
  return {
    ariaLabel: label + countText,
    tooltip: label + countText,
  };
}

export function layerFilterCountMeta(
  matchingLayerCount: number,
  shownLayerCount: number,
  totalLayerCount: number
): LayerFilterCountMeta {
  const matches = safeWholeCount(matchingLayerCount);
  const shown = Math.max(matches, safeWholeCount(shownLayerCount));
  const total = Math.max(shown, safeWholeCount(totalLayerCount));
  const label = matches.toString() + '/' + total.toString();

  if (shown > matches) {
    return {
      label,
      tooltip: 'Showing ' + countNoun(shown, 'layer') + ' with context for ' + countNoun(matches, 'layer') + ' matching out of ' + countNoun(total, 'layer') + ' total.',
    };
  }

  return {
    label,
    tooltip: 'Showing ' + countNoun(matches, 'layer') + ' matching out of ' + countNoun(total, 'layer') + ' total.',
  };
}

export function layerListEmptyState({
  colorLabel = 'all', hasDocument, query = '', workflowFiltersActive = false,
}: {
  colorLabel?: LayerListColorFilter;
  hasDocument: boolean;
  query?: string;
  workflowFiltersActive?: boolean;
}): LayerListEmptyState {
  if (!hasDocument) {
    return {
      body: FIRST_RUN_EMPTY_COPY.layersPhotoBody,
      kind: 'no-document',
      title: 'No photo open',
    };
  }

  const trimmedQuery = query.trim();
  const hasColorFilter = colorLabel !== 'all';

  if (trimmedQuery || hasColorFilter || workflowFiltersActive) {
    return {
      body: workflowFiltersActive
        ? 'No layer matches all of these filters.'
        : layerFilterEmptyBody(trimmedQuery, colorLabel),
      kind: 'clear-filters',
      title: 'No matching layers',
    };
  }

  return {
    body: FIRST_RUN_EMPTY_COPY.layersEmptyBody,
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
    tooltip: 'Search the layer stack by name, masks, effects, styles, labels, or state',
  };
}

export type LayerNewParentMeta = Pick<Layer, 'name' | 'type'>;
export type LayerTargetMeta = Pick<Layer, 'name' | 'type'> & Partial<Pick<Layer, 'text'>>;
export type LayerVisibilityMeta = Pick<Layer, 'name' | 'visible'>;
export type LayerMaskTargetMeta = Pick<Layer, 'maskEnabled' | 'name'>;
export type LayerFooterTargetMeta = Pick<Layer, 'hasMask' | 'name'>;
export type LayerHeaderControlTargetMeta = Pick<Layer, 'name' | 'type'>;
export type LayerLockTargetMeta = Pick<Layer, 'locked' | 'name'>;
export const passThroughIsolationReasonText: Record<PassThroughGroupIsolationReason, string> = {
  'has-blend-if': 'Blend If',
  'has-effects': 'enabled effects',
  'has-mask': 'an enabled mask',
  'has-opacity': 'opacity below 100%',
  'has-styles': 'enabled layer styles',
  'has-transform': 'a group transform',
};
