import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { getBlendModeDefinition } from '@/engine/blendModes';
import {
  passThroughGroupEligibility,
  passThroughGroupIsolationReasons,
  type PassThroughGroupIsolationReason,
} from '@/engine/groupCompositing';
import { isSmartObjectLayer, type Layer, type LayerColorLabel } from '@/model/Layer';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { joinCopyList } from './layerCopyList';
import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { altKeyName, currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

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
const passThroughIsolationReasonText: Record<PassThroughGroupIsolationReason, string> = {
  'has-blend-if': 'Blend If',
  'has-effects': 'enabled effects',
  'has-mask': 'an enabled mask',
  'has-opacity': 'opacity below 100%',
  'has-styles': 'enabled layer styles',
  'has-transform': 'a group transform',
};

type LayerMeta = Pick<Layer, 'adjustmentScope' | 'blendIf' | 'blendMode' | 'clipToBelow' | 'colorLabel' | 'effects' | 'hasMask' | 'maskEnabled' | 'offset' | 'opacity' | 'rotation' | 'smartObject' | 'styles' | 'text' | 'type' | 'vector'>;
type LayerStatusMeta = Pick<
  Layer,
  'adjustmentScope' | 'blendMode' | 'clipToBelow' | 'colorLabel' | 'effects' | 'hasMask' | 'maskEnabled' | 'name' | 'offset' | 'opacity' | 'rotation' | 'size' | 'smartObject' | 'styles' | 'text' | 'type' | 'vector' | 'visible' | 'locked'
>;
type LayerTypeMeta = Pick<Layer, 'smartObject' | 'text' | 'type' | 'vector'>;
type LayerNewParentMeta = Pick<Layer, 'name' | 'type'>;
type LayerTargetMeta = Pick<Layer, 'name' | 'type'>;
type LayerVisibilityMeta = Pick<Layer, 'name' | 'visible'>;
type LayerMaskTargetMeta = Pick<Layer, 'maskEnabled' | 'name'>;
type LayerFooterTargetMeta = Pick<Layer, 'hasMask' | 'name'>;
type LayerHeaderControlTargetMeta = Pick<Layer, 'name' | 'type'>;
type LayerLockTargetMeta = Pick<Layer, 'locked' | 'name'>;

export type LayerListEmptyStateKind = 'create-stack' | 'clear-filters' | 'no-document';
export type LayerListColorFilter = LayerColorLabel | 'all';
export type LayerPanelFooterAction =
  | 'add-group'
  | 'add-layer'
  | 'add-mask'
  | 'delete'
  | 'duplicate'
  | 'move-down'
  | 'move-up';
export type LayerPanelHeaderControl = 'blend-mode' | 'opacity';
export type LayerGroupCompositingContextMode = 'normal' | 'pass-through';

export interface LayerContextMenuActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

export interface LayerListEmptyState {
  body: string;
  kind: LayerListEmptyStateKind;
  title: string;
}

export interface LayerRowActionMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface LayerFilterCountMeta {
  label: string;
  tooltip: string;
}

export interface LayerPanelFilterDisclosureMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export function layerColorLabelName(colorLabel: LayerColorLabel): string {
  return colorLabelNames[colorLabel];
}

function safeWholeCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export function layerColorFilterOptionMeta(
  colorLabel: LayerListColorFilter,
  count: number,
  active: boolean,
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
  totalLayerCount: number,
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
  colorLabel = 'all',
  hasDocument,
  query = '',
  workflowFiltersActive = false,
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
        ? 'No layers match the current search, label, type, and state filters. Clear filters to show the full stack.'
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

export function layerPanelClearFiltersMeta(hasDocument: boolean, filterActive: boolean): LayerRowActionMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to clear layer filters',
      tooltip: 'Open or create a document to clear layer filters',
    };
  }

  if (!filterActive) {
    return {
      ariaLabel: 'No active layer filters to clear',
      tooltip: 'No active layer filters to clear',
    };
  }

  return {
    ariaLabel: 'Clear layer search and label filters',
    tooltip: 'Clear layer search and label filters',
  };
}

export function layerPanelFilterDisclosureMeta(
  hasDocument: boolean,
  activeFilterCount: number,
  expanded: boolean,
): LayerPanelFilterDisclosureMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to filter layer labels',
      label: 'Filters',
      tooltip: 'Open or create a document to filter layer labels',
    };
  }

  const count = safeWholeCount(activeFilterCount);
  const activeSuffix = count > 0
    ? ', ' + countNoun(count, 'active filter')
    : '';
  const label = count > 0 ? 'Filters · ' + count.toString() + ' active' : 'Filters';
  const action = expanded ? 'Hide' : 'Show';

  return {
    ariaLabel: action + ' layer label filters' + activeSuffix,
    label,
    tooltip: action + ' layer label filters' + activeSuffix,
  };
}

function layerFilterEmptyBody(query: string, colorLabel: LayerListColorFilter): string {
  const labelText = colorLabel === 'all'
    ? ''
    : colorLabel === 'none'
      ? 'unlabeled layers'
      : layerColorLabelName(colorLabel) + ' labeled layers';

  if (query && labelText) {
    return 'No layers match “' + query + '” within ' + labelText + '. Clear Search or label filters to show the full stack.';
  }

  if (query) {
    return 'No layers match “' + query + '”. Clear Search to show the full stack.';
  }

  return 'No ' + labelText + ' found. Clear label filters to show the full stack.';
}

function opacityPercent(opacity: number): string {
  return Math.round(opacity * 100).toString() + '%';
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

/**
 * The adjustment a row's one truncating line should name: the first enabled
 * node's label, "+ n" for further enabled nodes, or "<first> off" when every
 * node is off. Null when the layer has no nodes, or names an op this build does
 * not know, so the caller keeps the generic "Adjustment · n fx" wording.
 */
function adjustmentRowName(layer: Pick<LayerMeta, 'effects'>): string | null {
  const nodes = layer.effects;

  if (nodes.length === 0 || !nodes.every((node) => hasOp(node.type))) {
    return null;
  }

  const enabled = nodes.filter((node) => node.enabled);

  if (enabled.length === 0) {
    return getOpDefinition(nodes[0]!.type).label + ' off';
  }

  const label = getOpDefinition(enabled[0]!.type).label;
  return enabled.length === 1 ? label : label + ' + ' + (enabled.length - 1).toString();
}

function stylesText(layer: Pick<LayerMeta, 'styles'>): string | null {
  if (layer.styles.length === 0) {
    return null;
  }

  const enabledCount = layer.styles.filter((style) => style.enabled).length;

  if (enabledCount === 0) {
    return 'styles off';
  }

  return countNoun(enabledCount, 'style');
}

function groupChildCountTooltipPrefix(groupChildCount?: number): string {
  if (typeof groupChildCount !== 'number') {
    return '';
  }

  return 'Contains ' + countNoun(groupChildCount, 'direct child', 'direct children') + '. ';
}

export interface LayerRowMetaTextOptions {
  /**
   * Drop the `100%` and `Normal` tokens an ordinary layer carries, so the one
   * truncating line in a 288px row spends itself on what actually
   * distinguishes the layer. The tooltip, the status bar and the copyable
   * stack summary keep the full text.
   */
  omitDefaults?: boolean;
  /**
   * An ancestor group is hidden or at zero opacity, so the compositor never
   * draws this layer. Joins `Mask off`, `fx off` and `styles off` as a reason
   * the layer is contributing nothing; kept off the default path so an
   * ordinary row's one truncating line is byte-unchanged.
   */
  blockedByGroup?: boolean;
  /**
   * Drop the colour-label word. A labelled row already draws its colour as a
   * 4px full-height stripe named `Color label <name>`, so the word at the end
   * of the row's one 10px line repeats the only token a reader can take in
   * without reading text — on the line that truncates at 208px in 165. Kept
   * off the tooltip and the copyable stack summary, where nothing is truncated
   * and the stripe is not there to say it.
   */
  omitLabeledColor?: boolean;
  /**
   * With `omitDefaults`, drop "Group", "Clipped" and "Mask": the Layers row draws a folder, a clip arrow and a mask
   * thumbnail beside them. On by default under `omitDefaults`; the status bar, which draws no such icons, passes
   * `false` to keep the words.
   */
  omitIconWords?: boolean;
  /**
   * Return '' for a layer with nothing unusual to say, instead of naming its blend mode, so the Layers row can leave
   * the line out. The status bar always prints a value and does not pass this.
   */
  allowEmpty?: boolean;
}

export function layerRowMetaText(
  layer: LayerMeta,
  groupChildCount?: number,
  options?: LayerRowMetaTextOptions,
): string {
  const parts: string[] = [];
  const omitDefaults = options?.omitDefaults === true;
  const omitIconWords = omitDefaults && options?.omitIconWords !== false;

  if (options?.blockedByGroup === true) {
    // First, because it is the one token that says the row is not on the canvas
    // at all — everything after it describes pixels nobody can see.
    parts.push('Group off');
  }

  if (layer.type === 'group') {
    // The folder icon beside the row already says "Group", so the grey line leaves it out when it omits defaults.
    if (!omitIconWords) {
      parts.push('Group');
    }

    if (typeof groupChildCount === 'number') {
      parts.push(countNoun(groupChildCount, 'child', 'children'));
    }

    if (Math.round(layer.opacity * 100) !== 100) {
      parts.push(opacityPercent(layer.opacity));
    }

    if (layer.blendMode !== 'pass-through') {
      parts.push(getBlendModeDefinition(layer.blendMode).label);
    } else if (layer.clipToBelow || !passThroughGroupEligibility(layer).eligible) {
      parts.push('Isolated');
    }
  } else {
    if (readsAsSmartObject(layer)) {
      // The row prints no type label, so this token is the only place the row
      // itself says the layer is placed contents rather than paintable pixels.
      parts.push('Smart Object');
    }

    if (layer.type === 'adjustment') {
      // The row names which adjustment it is; dialogs, the tooltip and the
      // status bar's type label keep "Adjustment layer".
      parts.push((omitDefaults ? adjustmentRowName(layer) : null) ?? 'Adjustment');

      if (layer.adjustmentScope === 'group') {
        parts.push('Parent group');
      } else if (layer.adjustmentScope === 'clipping-base') {
        parts.push('Clipping base');
      }
    }

    if (omitDefaults) {
      // The group branch above already spends the row's one line only on what
      // is unusual; do the same for every other layer type when the caller asks.
      if (Math.round(layer.opacity * 100) !== 100) {
        parts.push(opacityPercent(layer.opacity));
      }

      if (layer.blendMode !== 'normal') {
        parts.push(getBlendModeDefinition(layer.blendMode).label);
      }
    } else {
      parts.push(opacityPercent(layer.opacity), getBlendModeDefinition(layer.blendMode).label);
    }
  }

  // The clip arrow and the mask thumbnail beside the name already say "Clipped" and "Mask"; "Mask off" is news.
  if (layer.clipToBelow && layer.type !== 'adjustment' && !omitIconWords) {
    parts.push('Clipped');
  }

  if (layer.hasMask && !(omitIconWords && layer.maskEnabled)) {
    parts.push(layer.maskEnabled ? 'Mask' : 'Mask off');
  }

  // A named adjustment row already says what its nodes are and how many.
  const namedAdjustment = omitDefaults && layer.type === 'adjustment' && adjustmentRowName(layer) !== null;
  const effectSummary = namedAdjustment ? null : effectsText(layer);
  if (effectSummary) {
    parts.push(effectSummary);
  }

  const styleSummary = stylesText(layer);
  if (styleSummary) {
    parts.push(styleSummary);
  }

  if (layer.colorLabel !== 'none' && options?.omitLabeledColor !== true) {
    parts.push(layerColorLabelName(layer.colorLabel));
  }

  if (parts.length === 0 && options?.allowEmpty !== true) {
    // Only reachable under `omitDefaults`, where an ordinary raster layer has
    // nothing unusual left to say; name the blend mode rather than draw a
    // blank 10px line.
    parts.push(getBlendModeDefinition(layer.blendMode).label);
  }

  return parts.join(' · ');
}

/**
 * A Smart Object is a `raster` layer carrying the placed-source marker, so it
 * only reads as one once the text and vector ladders above have declined it.
 * Deciding that here keeps `layerTypeLabel` and the row token from drifting.
 */
function readsAsSmartObject(layer: Pick<LayerTypeMeta, 'smartObject' | 'text' | 'type' | 'vector'>): boolean {
  return !layer.text && !layer.vector && isSmartObjectLayer(layer);
}

/**
 * The single type ladder for the Layers panel, the status bar and the copyable
 * stack summary. `layerStackSummary` kept a private second copy of this until
 * round 5; a Smart Object was mislabelled by both, which is what a duplicate
 * ladder is for.
 */
export function layerTypeLabel(layer: Pick<LayerTypeMeta, 'smartObject' | 'text' | 'type' | 'vector'>): string {
  if (layer.text) {
    return 'Text layer';
  }

  if (layer.vector) {
    return vectorLayerKindLabel(layer.vector);
  }

  if (layer.type === 'group') {
    return 'Group layer';
  }

  if (layer.type === 'adjustment') {
    return 'Adjustment layer';
  }

  if (readsAsSmartObject(layer)) {
    return 'Smart Object layer';
  }

  return 'Raster layer';
}

export function activeLayerStatusCopyText(layer: LayerStatusMeta | null, groupChildCount?: number): string {
  if (!layer) {
    return 'No active layer';
  }

  return [
    'Layer: ' + layer.name,
    'Type: ' + layerTypeLabel(layer),
    'State: ' + (layer.visible ? 'Visible' : 'Hidden') + ', ' + (layer.locked ? 'Locked' : 'Unlocked'),
    'Size: ' + dimensionText(layer.size.w, layer.size.h),
    'Position: x ' + Math.round(layer.offset.x).toString() + ', y ' + Math.round(layer.offset.y).toString(),
    'Rotation: ' + (Math.round((layer.rotation * 180) / Math.PI) || 0).toString() + '°',
    'Opacity: ' + opacityPercent(layer.opacity),
    'Blend: ' + getBlendModeDefinition(layer.blendMode).label,
    'Details: ' + layerRowMetaText(layer, groupChildCount),
  ].join('\n');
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

  return layerTypeLabel(layer) + ': ' + layerRowMetaText(layer, undefined, blockedByGroup) + (layer.clipToBelow ? '. Its pixels are clipped to the base sibling alpha.' : '.');
}

/**
 * The eye is the only control on the row that claims the pixels are on the
 * canvas. When an ancestor group is off they are not, and the reason is one map
 * lookup away rather than something the user can deduce from the row. One home
 * for the sentence, because both the eye's name and the visibility announcement
 * state the same fact and must not drift apart.
 */
function blockedByGroupClause(layerName: string, blockedByGroupName: string): string {
  return 'Group ' + blockedByGroupName + ' is off, so ' + layerName + ' is not on the canvas.';
}

export interface LayerVisibilityActionOptions {
  /**
   * Name of the nearest ancestor group the compositor skips whole, when there
   * is one. The caller decides when to supply it; this function only formats
   * the clause, so the eye's own state stays the caller's judgement.
   */
  blockedByGroupName?: string | null;
  /** Platform string for the modifier word; defaults to the running browser. */
  platform?: string;
}

export function layerVisibilityActionMeta(
  layer: LayerVisibilityMeta,
  options?: LayerVisibilityActionOptions,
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

export interface LayerVisibilityAnnouncementOptions extends LayerVisibilityActionOptions {
  /**
   * How many layers the press actually changes. The caller supplies the panel's
   * own batch condition — the layer is in the selection and the selection holds
   * more than one — so the sentence cannot claim a fan-out on a row the store
   * would treat singly.
   */
  selectedLayerCount?: number;
}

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
  options?: LayerVisibilityAnnouncementOptions,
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
    tooltip: active ? 'Layer pixels selected: ' + layer.name : 'Select pixels for layer ' + layer.name,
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
  layer: Pick<Layer, 'blendMode' | 'type'>,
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
    activeLayer,
    hasDocument,
    newLayerParent,
  }: {
    activeLayer: LayerFooterTargetMeta | null;
    hasDocument: boolean;
    /**
     * The group `parentForNewLayer` resolves to, when it resolves to one. A new
     * layer lands inside it rather than beside the active row, so the tooltip
     * names the destination instead of saying only “the document”.
     */
    newLayerParent?: LayerNewParentMeta | null;
  },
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
