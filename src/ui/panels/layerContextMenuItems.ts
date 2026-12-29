import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { groupCollapseActionMeta } from '@/lib/shell/groupCollapse';
import { croppedLayerRefusal, layerAlignTargetBounds, type LayerAlignTarget } from '@/lib/layer/layerAlign';
import { layerMaskApplyDisabledReason, layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { layerMergeDownActionMeta } from '@/lib/layer/layerMerge';
import { layerMergeKeyMergesSelection, layerMergeSetMeta } from '@/lib/layer/layerMergeSet';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerSetFixedReason } from '@/lib/shell/layerSetFixedReason';
import { stampVisibleActionMeta } from '@/lib/stampVisible';
import { layerGroupCompositingContextActionMeta } from '@/lib/layer/layerPanelMeta';
import {
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
} from '@/lib/shell/adjustPanelState';
import type { Document, LayerColorFilter } from '@/model/Document';
import { type Layer, type LayerColorLabel } from '@/model/Layer';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { normalizeLayerOperationIds, type LayerAnchor } from '@/state/editorStore';
import { countNoun } from '@/lib/shell/copyFormat';
import { commandKeyLabel } from '@/lib/shell/commandKeys';
import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import { addedLightEditRefusalReason, findAddedLightGroup } from '@/lib/shell/addLightState';
import { putBehindRefusal } from '@/lib/shell/putBehindRequest';
import { layerAdjustmentRows } from './layerAdjustmentRows';

export const LAYER_MASK_MENU_LABEL = 'Masks';
/**
 * Why reordering is refused while a layer filter is on. The drag path has always
 * said this; the arrange buttons now say the same thing rather than a second
 * sentence for the same fact, so the row title and all four buttons read from
 * one string.
 */
export const REORDER_UNDER_FILTER_REFUSAL = 'Clear filters to reorder layers';

export interface LayerContextMenuItem {
  action?: string;
  checked?: boolean;
  children?: LayerContextMenuItem[];
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  shortcut?: string;
  /** Drawn in the danger hue, as in the menu bar. */
  tone?: 'danger';
  /** A color label's row draws its color; null is the dashed "None" chip. */
  swatch?: string | null;
}

const layerColorOptions: Array<{ value: LayerColorLabel; label: string; color: string | null }> = [
  { value: 'none', label: 'None', color: null },
  { value: 'red', label: 'Red', color: '#ef4444' },
  { value: 'orange', label: 'Orange', color: '#f97316' },
  { value: 'yellow', label: 'Yellow', color: '#eab308' },
  { value: 'green', label: 'Green', color: '#22c55e' },
  { value: 'blue', label: 'Blue', color: '#3b82f6' },
  { value: 'purple', label: 'Purple', color: '#a855f7' },
  { value: 'gray', label: 'Gray', color: '#8b8b96' },
];
export const layerColorFilterOptions: Array<{ value: LayerColorFilter; label: string; color: string | null }> = [
  { value: 'all', label: 'All labels', color: null },
  ...layerColorOptions,
];
const layerAnchorOptions: Array<{ anchor: LayerAnchor; label: string }> = [
  { anchor: 'top-left', label: 'top left' },
  { anchor: 'top-center', label: 'top center' },
  { anchor: 'top-right', label: 'top right' },
  { anchor: 'center-left', label: 'center left' },
  { anchor: 'center', label: 'center' },
  { anchor: 'center-right', label: 'center right' },
  { anchor: 'bottom-left', label: 'bottom left' },
  { anchor: 'bottom-center', label: 'bottom center' },
  { anchor: 'bottom-right', label: 'bottom right' },
];

/** "top left" -> "Top Left"; the Snap to… submenu above these rows names the target. */
function anchorTitle(label: string): string {
  return label.replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

export const layerColorByValue = new Map(layerColorOptions.map((option) => [option.value, option]));
function layerColorAction(colorLabel: LayerColorLabel): string {
  return 'label:' + colorLabel;
}

export function layerColorFromAction(action: string): LayerColorLabel | null {
  if (!action.startsWith('label:')) {
    return null;
  }

  const value = action.slice('label:'.length);
  return layerColorOptions.some((option) => option.value === value) ? value as LayerColorLabel : null;
}

function layerAnchorAction(target: 'canvas' | 'selection', anchor: LayerAnchor): string {
  return 'snap-layer-' + target + ':' + anchor;
}

export function layerAnchorFromAction(action: string): { anchor: LayerAnchor; target: 'canvas' | 'selection' } | null {
  const canvasPrefix = 'snap-layer-canvas:';
  const selectionPrefix = 'snap-layer-selection:';
  const target = action.startsWith(canvasPrefix)
    ? 'canvas'
    : action.startsWith(selectionPrefix)
      ? 'selection'
      : null;

  if (!target) {
    return null;
  }

  const value = action.slice(target === 'canvas' ? canvasPrefix.length : selectionPrefix.length);
  const option = layerAnchorOptions.find((candidate) => candidate.anchor === value);
  return option ? { anchor: option.anchor, target } : null;
}

/**
 * Why a pixel-only edit (fit, fill, crop) is unavailable, naming the layer's kind.
 * Text is checked before type: a text layer is a raster layer too, so a type-first
 * chain told it to "Select a pixel layer first" while one was selected.
 */
function pixelEditKindReason(layer: Layer, verb: 'fit' | 'fill' | 'crop', textReason?: string): string | null {
  const past = verb === 'fit' ? 'fitted' : verb === 'fill' ? 'filled' : 'cropped';
  if (layer.text) return textReason ?? "Text layers can't be " + past + '; rasterize first';
  if (layer.type === 'adjustment') return 'Adjustment layers have no pixels to ' + verb;
  if (layer.type !== 'raster') return 'Select a pixel layer first';
  return null;
}

function cropDisabledReason(document: Document, layer: Layer, target: LayerAlignTarget): string | null {
  return pixelEditKindReason(layer, 'crop')
    ?? layerMaskEditLockedReason(document, layer) ?? croppedLayerRefusal(layer, layerAlignTargetBounds(document, target), target)?.reason ?? null;
}

/** Why a move, rotate, flip or reset is unavailable, naming an adjustment layer as one. */
function placementKindReason(layer: Layer, adjustmentReason = "Adjustment layers can't be moved"): string | null {
  if (layer.type === 'adjustment') return adjustmentReason;
  if (layer.type !== 'raster') return 'Select a pixel or text layer first';
  return null;
}

export function layerContextMenuItems(
  document: Document,
  layer: Layer,
  hasSelection: boolean,
  selected: boolean,
  selectedLayerCount: number,
  hasMaskClipboard: boolean,
  hasStyleClipboard = false,
  selectedLayerIds: ReadonlySet<string> = new Set(),
): LayerContextMenuItem[] {
  // A lock on the layer or a group it sits in refuses every edit of it, its mask's too;
  // view and read rows (Show Mask, Mask to Selection, Copy Mask) stay open.
  const lockedReason = layerMaskEditLockedReason(document, layer);
  const locked = lockedReason !== undefined;
  const maskCreateOptions = layerMaskCreateOptions(layer, hasSelection, document);
  const maskEditReason = !layer.hasMask ? MASK_COMMAND_COPY.noMask : lockedReason;
  const maskEditDisabled = !layer.hasMask || locked;
  const maskApplyDisabledReason = layerMaskApplyDisabledReason(layer) ?? lockedReason;
  const mergeDownMeta = layerMergeDownActionMeta(document, layer);
  const stampVisibleMeta = stampVisibleActionMeta(document);
  const setGroupPassThroughMeta = layerGroupCompositingContextActionMeta('pass-through', layer);
  const setGroupNormalMeta = layerGroupCompositingContextActionMeta('normal', layer);
  const collapseAllGroupsMeta = groupCollapseActionMeta(document, 'collapse');
  const expandAllGroupsMeta = groupCollapseActionMeta(document, 'expand');
  // A group, or this row among several selected ones, turns and flips as one.
  const turnTarget = layerSetTarget(document, layer.id, [...selectedLayerIds]);
  const turnRow = (adjustmentReason: string): Pick<LayerContextMenuItem, 'disabled' | 'disabledReason'> => {
    const reason = turnTarget ? layerSetFixedReason(turnTarget)
      : placementKindReason(layer, adjustmentReason) ?? lockedReason ?? null;
    return { disabled: reason !== null, disabledReason: reason ?? undefined };
  };
  const layerAnchorDisabledReason = placementKindReason(layer)
    ?? lockedReason;
  const selectionLayerAnchorDisabledReason = !hasSelection
    ? 'Make a selection first'
      : layerAnchorDisabledReason;
  const cropCanvasReason = cropDisabledReason(document, layer, 'canvas');
  // The crop's own reason comes first: a selection would not help a rotated layer.
  const cropSelectionReason = cropDisabledReason(document, layer, 'selection') ?? (hasSelection ? null : 'Make a selection first');
  const canClip = canLayerClipToBelow(document.layers, layer.id);
  const parentIsGroup = Boolean(
    layer.parentId
    && document.layers.some((candidate) => candidate.id === layer.parentId && candidate.type === 'group'),
  );
  const batchSelection = selected && selectedLayerCount > 1;
  // `countNoun`, not a bare plural: every caller below is behind `batchSelection`, which is
  // already `> 1`, but a raw `n + ' Selected Layers'` is one guard away from reading
  // "1 Selected Layers" and the copy rule counts it as the defect it is.
  const selectedLayerCountLabel = countNoun(selectedLayerCount, 'Selected Layer');
  const mergeRootIds = batchSelection ? normalizeLayerOperationIds(document, [...selectedLayerIds], 'structural') : [layer.id];
  const mergesSelection = layerMergeKeyMergesSelection(document, mergeRootIds);
  const mergeLayersMeta = layerMergeSetMeta(document, 'selected', mergeRootIds);
  const mergeVisibleMeta = layerMergeSetMeta(document, 'visible');

  const allItems: LayerContextMenuItem[] = [
    batchSelection
      ? { label: 'Rename ' + selectedLayerCountLabel + '…', action: 'rename-selected' }
      : { label: 'Rename', action: 'rename', shortcut: 'F2' },
    { label: batchSelection ? 'Duplicate ' + selectedLayerCountLabel : 'Duplicate', action: 'duplicate' },
    ...(batchSelection ? [] : [{
      label: 'Copy Pixels',
      action: 'copy-pixels',
      disabled: layer.type === 'adjustment',
      disabledReason: layer.type === 'adjustment' ? 'Adjustment layers have no pixels' : undefined,
    }]),
    mergesSelection ? {
      action: 'merge-layers',
      disabled: !mergeLayersMeta.plan,
      disabledReason: mergeLayersMeta.disabledReason,
      label: batchSelection && mergeRootIds.length > 1 ? 'Merge ' + selectedLayerCountLabel : mergeLayersMeta.label,
      shortcut: SHORTCUTS.mergeDown,
    } : {
      action: 'merge-down',
      disabled: mergeDownMeta.disabled,
      disabledReason: mergeDownMeta.disabledReason,
      label: mergeDownMeta.label,
      shortcut: SHORTCUTS.mergeDown,
    },
    {
      action: 'merge-visible',
      disabled: !mergeVisibleMeta.plan,
      disabledReason: mergeVisibleMeta.disabledReason,
      label: mergeVisibleMeta.label,
    },
    {
      action: 'stamp-visible',
      disabled: stampVisibleMeta.disabled,
      disabledReason: stampVisibleMeta.disabledReason,
      label: stampVisibleMeta.label,
      shortcut: commandKeyLabel('editor.layer.stamp-visible'),
    },
    { label: 'Flatten Image', action: 'flatten-image' },
    ...(batchSelection || layer.type !== 'raster' || layer.text || layer.vector ? [] : [{
      label: layer.smartObject ? 'Rasterize Smart Object' : 'Convert to Smart Object',
      action: layer.smartObject ? 'rasterize-smart-object' : 'convert-smart-object',
      disabled: locked,
      disabledReason: lockedReason,
    }]),
    { label: batchSelection ? 'Delete ' + selectedLayerCountLabel : 'Delete', action: 'delete', shortcut: 'Delete', tone: 'danger' },
    { label: '-' },
    {
      label: batchSelection
        ? (layer.locked ? 'Unlock ' : 'Lock ') + selectedLayerCountLabel
        : layer.locked ? 'Unlock' : 'Lock',
      action: 'lock',
    },
    {
      label: batchSelection
        ? (layer.visible ? 'Hide ' : 'Show ') + selectedLayerCountLabel
        : layer.visible ? 'Hide' : 'Show',
      action: 'visibility',
    },
    { label: 'Show Only This Layer', action: 'solo' },
    { label: 'Show All Layers', action: 'show-all' },
    { label: '-' },
    ...(layer.type === 'adjustment' ? [
      {
        action: 'adjustment-scope-backdrop',
        checked: layer.adjustmentScope === 'backdrop',
        label: 'Backdrop',
      },
      {
        action: 'adjustment-scope-group',
        disabled: !parentIsGroup,
        disabledReason: !parentIsGroup ? 'Move into a group first' : undefined,
        checked: layer.adjustmentScope === 'group',
        label: 'Parent Group',
      },
      {
        action: 'adjustment-scope-clipping-base',
        disabled: !canClip,
        disabledReason: !canClip ? 'Needs a pixel layer or group below' : undefined,
        checked: layer.adjustmentScope === 'clipping-base',
        label: 'Clipping Base',
      },
    ] : [{
      action: 'clipping-toggle',
      disabled: !layer.clipToBelow && !canClip,
      disabledReason: !layer.clipToBelow && !canClip ? 'Needs a pixel layer or group below' : undefined,
      label: layer.clipToBelow ? 'Release Clipping Mask' : 'Create Clipping Mask',
      shortcut: SHORTCUTS.toggleClippingMask,
    }]),
    { label: '-' },
    { label: batchSelection ? 'Group ' + selectedLayerCountLabel : 'Group Layer', action: 'group', shortcut: SHORTCUTS.groupLayer },
    {
      label: 'Ungroup Layer',
      action: 'ungroup',
      disabled: layer.type !== 'group',
      disabledReason: layer.type !== 'group' ? 'Select a group layer first' : undefined,
      shortcut: SHORTCUTS.ungroupLayer,
    },
    {
      action: 'collapse-all-groups',
      disabled: collapseAllGroupsMeta.disabled,
      disabledReason: collapseAllGroupsMeta.disabledReason,
      label: collapseAllGroupsMeta.label,
    },
    {
      action: 'expand-all-groups',
      disabled: expandAllGroupsMeta.disabled,
      disabledReason: expandAllGroupsMeta.disabledReason,
      label: expandAllGroupsMeta.label,
    },
    {
      action: 'group-pass-through',
      disabled: setGroupPassThroughMeta.disabled,
      disabledReason: setGroupPassThroughMeta.disabledReason,
      label: setGroupPassThroughMeta.label,
    },
    {
      action: 'group-normal',
      disabled: setGroupNormalMeta.disabled,
      disabledReason: setGroupNormalMeta.disabledReason,
      label: setGroupNormalMeta.label,
    },
    { label: '-' },
    {
      label: 'Rasterize Text Layer',
      action: 'rasterize-text',
      disabled: !layer.text || locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : lockedReason,
    },
    {
      label: 'Text to Selection',
      action: 'text-to-selection',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    {
      label: 'Add Text to Selection',
      action: 'text-to-selection-add',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    {
      label: 'Subtract Text from Selection',
      action: 'text-to-selection-subtract',
      disabled: !layer.text || !hasSelection,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : !hasSelection
          ? 'Make a selection first'
          : undefined,
    },
    {
      label: 'Intersect Text with Selection',
      action: 'text-to-selection-intersect',
      disabled: !layer.text || !hasSelection,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : !hasSelection
          ? 'Make a selection first'
          : undefined,
    },
    {
      label: 'Rasterize Vector Layer',
      action: 'rasterize-vector',
      disabled: rasterizeVectorLayerDisabledReason(layer) !== null,
      disabledReason: rasterizeVectorLayerDisabledReason(layer) ?? undefined,
    },
    {
      label: 'Vector Path to Selection',
      action: 'vector-to-selection',
      disabled: vectorPathToSelectionDisabledReason(layer) !== null,
      disabledReason: vectorPathToSelectionDisabledReason(layer) ?? undefined,
    },
    {
      label: 'Layer Bounds to Selection',
      action: 'layer-bounds-selection',
      disabled: layer.type === 'group',
      disabledReason: layer.type === 'group' ? 'Select a non-group layer first' : undefined,
    },
    {
      label: 'Add Layer Bounds to Selection',
      action: 'layer-bounds-selection-add',
      disabled: layer.type === 'group',
      disabledReason: layer.type === 'group' ? 'Select a non-group layer first' : undefined,
    },
    {
      label: 'Subtract Layer Bounds from Selection',
      action: 'layer-bounds-selection-subtract',
      disabled: layer.type === 'group' || !hasSelection,
      disabledReason: layer.type === 'group'
        ? 'Select a non-group layer first'
        : !hasSelection
          ? 'Make a selection first'
          : undefined,
    },
    {
      label: 'Intersect Layer Bounds with Selection',
      action: 'layer-bounds-selection-intersect',
      disabled: layer.type === 'group' || !hasSelection,
      disabledReason: layer.type === 'group'
        ? 'Select a non-group layer first'
        : !hasSelection
          ? 'Make a selection first'
          : undefined,
    },
    {
      label: 'Fit Layer in View',
      action: 'fit-layer-view',
      disabled: layer.type === 'group',
      disabledReason: layer.type === 'group' ? 'Select a non-group layer first' : undefined,
    },
    {
      label: 'Fit Layer to Canvas',
      action: 'fit-layer-canvas',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || locked,
      disabledReason: pixelEditKindReason(layer, 'fit', 'Use Fit text to canvas for editable text')
        ?? lockedReason,
    },
    {
      label: 'Fit Layer to Selection',
      action: 'fit-layer-selection',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || locked || !hasSelection,
      disabledReason: pixelEditKindReason(layer, 'fit', 'Use Fit text to selection for editable text')
        ?? lockedReason ?? (hasSelection ? undefined : 'Make a selection first'),
    },
    {
      label: 'Fill Layer to Canvas',
      action: 'fill-layer-canvas',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || locked,
      disabledReason: pixelEditKindReason(layer, 'fill')
        ?? lockedReason,
    },
    {
      label: 'Fill Layer to Selection',
      action: 'fill-layer-selection',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || locked || !hasSelection,
      disabledReason: pixelEditKindReason(layer, 'fill')
        ?? lockedReason ?? (hasSelection ? undefined : 'Make a selection first'),
    },
    {
      label: 'Crop Layer to Canvas',
      action: 'crop-layer-canvas',
      disabled: cropCanvasReason !== null,
      disabledReason: cropCanvasReason ?? undefined,
    },
    {
      label: 'Crop Layer to Selection',
      action: 'crop-layer-selection',
      disabled: cropSelectionReason !== null,
      disabledReason: cropSelectionReason ?? undefined,
    },
    {
      label: 'Copy Layer Position CSS',
      action: 'copy-layer-css',
    },
    {
      label: 'Copy Layer Position HTML',
      action: 'copy-layer-html',
    },
    {
      label: 'Copy Layer Position HTML and CSS',
      action: 'copy-layer-html-css',
    },
    {
      label: 'Center Layer in Canvas',
      action: 'center-layer-canvas',
      disabled: layer.type !== 'raster' || locked,
      disabledReason: placementKindReason(layer)
        ?? lockedReason,
    },
    ...layerAnchorOptions.map((option) => ({
      action: layerAnchorAction('canvas', option.anchor),
      disabled: Boolean(layerAnchorDisabledReason),
      disabledReason: layerAnchorDisabledReason,
      label: anchorTitle(option.label),
    })),
    {
      label: 'Reset Layer Transform',
      action: 'reset-layer-transform',
      disabled: layer.type !== 'raster' || locked,
      disabledReason: placementKindReason(layer, 'Adjustment layers have no transform to reset')
        ?? lockedReason,
    },
    {
      label: 'Rotate Layer 90° Left',
      action: 'rotate-layer-90-ccw',
      ...turnRow("Adjustment layers can't be rotated"),
    },
    {
      label: 'Rotate Layer 90° Right',
      action: 'rotate-layer-90-cw',
      ...turnRow("Adjustment layers can't be rotated"),
    },
    {
      label: 'Flip Layer Horizontal',
      action: 'flip-layer-horizontal',
      ...turnRow("Adjustment layers can't be flipped"),
    },
    {
      label: 'Flip Layer Vertical',
      action: 'flip-layer-vertical',
      ...turnRow("Adjustment layers can't be flipped"),
    },
    {
      label: 'Center Layer in Selection',
      action: 'center-layer-selection',
      disabled: layer.type !== 'raster' || locked || !hasSelection,
      disabledReason: !hasSelection
        ? 'Make a selection first'
        : placementKindReason(layer)
          ?? lockedReason,
    },
    ...layerAnchorOptions.map((option) => ({
      action: layerAnchorAction('selection', option.anchor),
      disabled: Boolean(selectionLayerAnchorDisabledReason),
      disabledReason: selectionLayerAnchorDisabledReason,
      label: anchorTitle(option.label),
    })),
    {
      label: 'Center Text in Canvas',
      action: 'center-text',
      disabled: !layer.text || locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : lockedReason,
    },
    {
      label: 'Fit Text to Canvas Width',
      action: 'fit-text-canvas',
      disabled: !layer.text || locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : lockedReason,
    },
    {
      label: 'Fit Text to Canvas',
      action: 'fit-text-bounds',
      disabled: !layer.text || locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : lockedReason,
    },
    {
      label: 'Copy Text Content',
      action: 'copy-text-content',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    {
      label: 'Copy Text CSS',
      action: 'copy-text-css',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    {
      label: 'Copy Text HTML',
      action: 'copy-text-html',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    {
      label: 'Copy Text HTML and CSS',
      action: 'copy-text-html-css',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    { label: batchSelection ? `Copy ${selectedLayerCountLabel} as SVG` : 'Copy as SVG', action: 'copy-svg' },
    {
      label: 'Copy Text SVG',
      action: 'copy-text-svg',
      disabled: !layer.text,
      disabledReason: !layer.text ? 'Select an editable text layer first' : undefined,
    },
    { label: '-' },
    ...layerColorOptions.map((option) => ({
      // The submenu's own name says how many layers a label reaches, so each row is just its color.
      // The tick is suppressed under a multi-selection on purpose: this
      // component is handed `selectedLayerCount` but not `selectedLayerIds`, so
      // "every selected layer already carries this label" cannot be computed
      // truthfully here, and a tick derived from the right-clicked row alone
      // would claim a state for five layers on the evidence of one.
      label: option.label,
      swatch: option.color,
      // A checkable item, not a text tick; absent under a multi-selection (see above).
      ...(batchSelection ? {} : { checked: layer.colorLabel === option.value }),
      action: layerColorAction(option.value),
    })),
    { label: '-' },
    {
      label: maskCreateOptions[0]!.label,
      action: 'mask-white',
      disabled: maskCreateOptions[0]?.disabled ?? true,
      disabledReason: maskCreateOptions[0]?.disabledReason,
    },
    {
      label: maskCreateOptions[1]!.label,
      action: 'mask-black',
      disabled: maskCreateOptions[1]?.disabled ?? true,
      disabledReason: maskCreateOptions[1]?.disabledReason,
    },
    {
      label: maskCreateOptions[2]!.label,
      action: 'mask-selection',
      disabled: maskCreateOptions[2]?.disabled ?? true,
      disabledReason: maskCreateOptions[2]?.disabledReason,
    },
    { label: maskCreateOptions[3]!.label, action: 'mask-selection-inverted', disabled: maskCreateOptions[3]!.disabled, disabledReason: maskCreateOptions[3]!.disabledReason },
    ...(['replace', 'add', 'subtract', 'intersect'] as const).map(mode => ({
      label: mode === 'replace' ? MASK_COMMAND_COPY.selection : MASK_COMMAND_COPY[mode], action: 'mask-select-' + mode,
      disabled: !layer.hasMask || (!hasSelection && (mode === 'subtract' || mode === 'intersect')),
      disabledReason: !layer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noSelection,
    })),
    { label: MASK_COMMAND_COPY.copy, action: 'mask-copy', disabled: !layer.hasMask, disabledReason: MASK_COMMAND_COPY.noMask },
    { label: MASK_COMMAND_COPY.paste, action: 'mask-paste', disabled: locked || !hasMaskClipboard,
      disabledReason: layer.locked ? MASK_COMMAND_COPY.locked : lockedReason ?? MASK_COMMAND_COPY.noClipboard },
    { label: MASK_COMMAND_COPY.copyTo, action: 'mask-copy-to', disabled: !layer.hasMask || !document.layers.some(candidate => candidate.id !== layer.id && !layerMaskEditLockedReason(document, candidate)),
      disabledReason: !layer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noDestination },
    ...(['feather', 'density'] as const).map(kind => ({ label: MASK_COMMAND_COPY[kind], action: 'mask-' + kind,
      disabled: maskEditDisabled, disabledReason: maskEditReason })),
    { label: MASK_COMMAND_COPY.refine, action: 'mask-refine', disabled: !hasSelection, disabledReason: MASK_COMMAND_COPY.noSelection },
    { label: 'Invert Mask', action: 'mask-invert', disabled: maskEditDisabled, disabledReason: maskEditReason },
    { label: layer.maskLinked ? 'Unlink Mask' : 'Link Mask', action: 'mask-link', disabled: maskEditDisabled, disabledReason: maskEditReason },
    { label: 'Show Mask Alone', action: 'mask-alone', disabled: !layer.hasMask, disabledReason: MASK_COMMAND_COPY.noMask },
    { label: 'Show Mask Overlay', action: 'mask-overlay', disabled: !layer.hasMask, disabledReason: MASK_COMMAND_COPY.noMask, shortcut: SHORTCUTS.peekBeforeEffects },
    {
      label: layer.maskEnabled ? 'Disable Layer Mask' : 'Enable Layer Mask',
      action: 'mask-toggle',
      disabled: maskEditDisabled,
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : lockedReason,
    },
    {
      label: 'Apply Layer Mask',
      action: 'mask-apply',
      disabled: maskApplyDisabledReason !== undefined,
      disabledReason: maskApplyDisabledReason,
    },
    {
      label: 'Delete Layer Mask',
      action: 'mask-delete',
      tone: 'danger',
      disabled: maskEditDisabled,
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : lockedReason,
    },
    { label: 'Put Behind…', action: 'put-behind', disabled: putBehindRefusal(document, layer) !== undefined, disabledReason: putBehindRefusal(document, layer) },
    {
      label: 'Edit Light…',
      action: 'edit-light',
      disabled: (() => {
        const group = !batchSelection ? findAddedLightGroup(document, layer.id) : null;
        return Boolean(group && addedLightEditRefusalReason(document, group) !== undefined);
      })(),
      disabledReason: (() => {
        const group = !batchSelection ? findAddedLightGroup(document, layer.id) : null;
        return group ? addedLightEditRefusalReason(document, group) : undefined;
      })(),
    },
    // One layer at a time: Style Selected Layers… adds to several.
    ...(batchSelection ? [] : [
      { label: 'Add Soft Shadow', action: 'style-add-soft-shadow' },
      { label: 'Add Stroke', action: 'style-add-stroke' },
      { label: 'Add Outer Glow', action: 'style-add-outer-glow' },
      { label: layer.styles.every((style) => style.enabled) ? 'Hide Layer Styles' : 'Show Layer Styles', action: 'style-visibility',
        disabled: layer.styles.length === 0, disabledReason: 'This layer has no layer styles' },
    ]),
    ...layerAdjustmentRows(document, layer.id, selectedLayerIds),
    { label: 'Copy Layer Style', action: 'style-copy', disabled: layer.styles.length === 0, disabledReason: 'This layer has no layer styles' },
    { label: batchSelection ? 'Paste Layer Style to ' + selectedLayerCountLabel : 'Paste Layer Style', action: 'style-paste',
      disabled: !hasStyleClipboard, disabledReason: 'Copy a layer style first' },
    batchSelection
      ? { label: 'Clear Layer Styles from ' + selectedLayerCountLabel, action: 'style-clear',
        disabled: !document.layers.some((candidate) => selectedLayerIds.has(candidate.id) && candidate.styles.length > 0),
        disabledReason: 'No selected layer has layer styles' }
      : { label: 'Clear Layer Styles', action: 'style-clear', disabled: layer.styles.length === 0, disabledReason: 'This layer has no layer styles' },
  ];
  const byAction = new Map(
    allItems
      .filter((item): item is LayerContextMenuItem & { action: string } => Boolean(item.action))
      .map((item) => [item.action, item]),
  );
  const take = (...actions: string[]): LayerContextMenuItem[] => actions
    .map((action) => byAction.get(action))
    .filter((item): item is LayerContextMenuItem & { action: string } => item !== undefined);
  const takePrefix = (prefix: string): LayerContextMenuItem[] => allItems.filter((item) => item.action?.startsWith(prefix));
  const layerEdits = take('rename', 'rename-selected', 'duplicate', 'copy-pixels', 'merge-down', 'merge-layers', 'merge-visible', 'stamp-visible', 'flatten-image', 'convert-smart-object', 'rasterize-smart-object', 'delete');
  const layerState = take('lock', 'visibility', 'solo', 'show-all');
  const clippingAndScope = layer.type === 'adjustment'
    ? takePrefix('adjustment-scope-')
    : take('clipping-toggle');
  const transform = layer.type === 'group' ? take(
    'rotate-layer-90-ccw',
    'rotate-layer-90-cw',
    'flip-layer-horizontal',
    'flip-layer-vertical',
  ) : take(
    'fit-layer-view',
    'fit-layer-canvas',
    'fit-layer-selection',
    'fill-layer-canvas',
    'fill-layer-selection',
    'crop-layer-canvas',
    'crop-layer-selection',
    'reset-layer-transform',
    'rotate-layer-90-ccw',
    'rotate-layer-90-cw',
    'flip-layer-horizontal',
    'flip-layer-vertical',
  );
  const alignAndSnap = layer.type === 'group'
    ? []
    : [
        ...take('center-layer-canvas', 'center-layer-selection'),
        { label: '-' },
        // Nine corners share one refusal, so it is said once on the submenu that holds them.
        { label: 'Snap to Canvas', children: takePrefix('snap-layer-canvas:'),
          disabled: Boolean(layerAnchorDisabledReason), disabledReason: layerAnchorDisabledReason },
        { label: 'Snap to Selection', children: takePrefix('snap-layer-selection:'),
          disabled: Boolean(selectionLayerAnchorDisabledReason), disabledReason: selectionLayerAnchorDisabledReason },
      ];
  const selection = layer.type === 'group'
    ? []
    : [
        ...take(
          'layer-bounds-selection',
          'layer-bounds-selection-add',
          'layer-bounds-selection-subtract',
          'layer-bounds-selection-intersect',
        ),
        ...(layer.text
          ? take(
              'text-to-selection',
              'text-to-selection-add',
              'text-to-selection-subtract',
              'text-to-selection-intersect',
            )
          : []),
        ...(layer.vector ? take('vector-to-selection') : []),
      ];
  const textItems = layer.text
    ? take('center-text', 'fit-text-canvas', 'fit-text-bounds', 'rasterize-text')
    : [];
  const vectorItems = layer.vector ? take('rasterize-vector') : [];
  const handoff = [
    ...(layer.vector || (batchSelection && layer.text) ? take('copy-svg') : []),
    ...take('copy-layer-css', 'copy-layer-html', 'copy-layer-html-css'),
    ...(layer.text
      ? take('copy-text-content', 'copy-text-css', 'copy-text-html', 'copy-text-html-css', 'copy-text-svg')
      : []),
  ];
  const groups = [
    ...(batchSelection ? take('group') : []),
    ...(layer.type === 'group' ? take('ungroup') : batchSelection ? [] : take('group')),
    ...take('collapse-all-groups', 'expand-all-groups'),
    ...(layer.type === 'group' ? take('group-pass-through', 'group-normal') : []),
  ];

  // The Masks submenu follows the layer's mask state: with no mask only what can start one (plus Paste Mask and
  // Feather Selection…) is listed, and with a mask the four create items go and the rest sit in five blocks.
  const maskItems: LayerContextMenuItem[] = layer.hasMask
    ? (() => {
        const blocks = [
          take('mask-toggle', 'mask-link', 'mask-invert'),
          take('mask-select-replace', 'mask-select-add', 'mask-select-subtract', 'mask-select-intersect'),
          take('mask-copy', 'mask-paste', 'mask-copy-to'),
          take('mask-feather', 'mask-density', 'mask-refine', 'mask-alone', 'mask-overlay'),
          take('mask-apply', 'mask-delete'),
        ];
        return blocks.flatMap((block, index) => (index === 0 ? block : [{ label: '-' }, ...block]));
      })()
    : [
        ...take('mask-white', 'mask-black', 'mask-selection', 'mask-selection-inverted'),
        { label: '-' },
        ...take('mask-paste', 'mask-refine'),
      ];

  // A submenu earns its arrow only with two or more children: one child is inlined, so a
  // pixel layer's lone clipping toggle sits in the menu itself, not one hop away.
  const submenu = (label: string, children: LayerContextMenuItem[], keepSingle = false): LayerContextMenuItem[] => (
    children.length === 0 ? [] : children.length === 1 && !keepSingle ? children : [{ label, children }]
  );

  const isAddedLightTarget = Boolean(!batchSelection && findAddedLightGroup(document, layer.id));

  return [
    ...(isAddedLightTarget ? [...take('edit-light'), { label: '-' }] : []),
    ...layerEdits,
    { label: '-' },
    ...layerState,
    ...submenu('Adjustment Scope', clippingAndScope),
    ...(batchSelection || layer.type === 'adjustment' ? [] : take('put-behind')),
    { label: '-' },
    ...submenu('Transform', transform),
    ...submenu('Align & Snap', alignAndSnap),
    ...submenu('Selection', selection),
    ...submenu('Text', textItems),
    // Held as a one-child submenu only because LayersPanel.test.tsx (another lane's file)
    // opens it by name; inline it once that test stops doing so.
    ...submenu('Vector', vectorItems, true),
    ...submenu('Copy as Code', handoff),
    ...submenu('Groups', groups),
    ...submenu(batchSelection ? 'Label ' + selectedLayerCountLabel : 'Labels', takePrefix('label:')),
    ...submenu(LAYER_MASK_MENU_LABEL, maskItems),
    ...submenu('Adjustments', layer.type === 'group' ? [] : takePrefix('adjustments-')),
    // Only pixel and text layers draw styles; the store refuses the rest with a reason.
    ...submenu('Layer Styles', layer.type === 'raster' ? takePrefix('style-') : []),
  ];
}
