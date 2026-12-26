import { getBlendModeDefinition } from '@/engine/blendModes';
import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { isSmartObjectLayer, type Layer, type LayerColorLabel } from '@/model/Layer';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { hasOp } from '@/engine/ops/registry';
import { effectName } from '@/lib/effect/effectName';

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
export type LayerMeta = Pick<Layer, 'adjustmentScope' | 'blendIf' | 'blendMode' | 'clipToBelow' | 'colorLabel' | 'effects' | 'hasMask' | 'maskEnabled' | 'offset' | 'opacity' | 'rotation' | 'smartObject' | 'styles' | 'text' | 'type' | 'vector'>;
type LayerStatusMeta = Pick<
  Layer,
  'adjustmentScope' | 'blendMode' | 'clipToBelow' | 'colorLabel' | 'effects' | 'hasMask' | 'maskEnabled' | 'name' | 'offset' | 'opacity' | 'rotation' | 'size' | 'smartObject' | 'styles' | 'text' | 'type' | 'vector' | 'visible' | 'locked'
>;
type LayerTypeMeta = Pick<Layer, 'smartObject' | 'text' | 'type' | 'vector'>;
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

function opacityPercent(opacity: number): string {
  return Math.round(opacity * 100).toString() + '%';
}

function effectsText(layer: Pick<LayerMeta, 'effects'>): string | null {
  if (layer.effects.length === 0) {
    return null;
  }

  const enabledCount = layer.effects.filter((effect) => effect.enabled).length;

  if (enabledCount === 0) {
    return 'adjustments off';
  }

  return enabledCount === 1 ? '1 adjustment' : enabledCount.toString() + ' adjustments';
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
    return effectName(nodes[0]!) + ' off';
  }

  const label = effectName(enabled[0]!);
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
  /** The name printed above the line: an adjustment's kind is left out when the name is that very word. */
  sayUnlessNamed?: string;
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
      parts.push(countNoun(groupChildCount, 'layer'));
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
      const adjustment = (omitDefaults ? adjustmentRowName(layer) : null) ?? 'Adjustment';
      // "Curves" or "Curves 2" says it already.
      if (options?.sayUnlessNamed?.replace(/ \d+$/, '') !== adjustment) parts.push(adjustment);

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
  if (styleSummary && !(omitIconWords && styleSummary !== 'styles off')) {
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

  return 'Pixel layer';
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

export interface LayerVisibilityAnnouncementOptions extends LayerVisibilityActionOptions {
  /**
   * How many layers the press actually changes. The caller supplies the panel's
   * own batch condition — the layer is in the selection and the selection holds
   * more than one — so the sentence cannot claim a fan-out on a row the store
   * would treat singly.
   */
  selectedLayerCount?: number;
}
export function safeWholeCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

