import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { openMaskCommand } from '@/ui/dialogs/maskCommandStore';
import { createPortal } from 'react-dom';
import { MaskProperties } from './MaskProperties';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { requestLayerDuplicate } from '@/lib/layer/layerDuplicateRequest';
import {
  FILE_DROP_OVERLAY_LABELS,
} from '@/lib/shell/emptyCanvas';
import {
  layersPanelExtraDroppedFilesMessage
} from '@/lib/shell/layersPanelDropCopy';
import { wholeLayerListHeight } from '@/lib/shell/panelDock';

import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

import * as ContextMenu from '@radix-ui/react-context-menu';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as ScrollArea from '@radix-ui/react-scroll-area';
import { clsx } from 'clsx';
import {
  AlignHorizontalJustifyStart,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Link2,
  Link2Off,
  Lock,
  MoveVertical,
  Plus,
  ScanEye,
  Search,
  SquareDashed,
  TriangleAlert,
  Type,
  Unlock,
  X,
  type LucideIcon,
} from 'lucide-react';
import { SlidersHorizontal, Trash2 } from '@/ui/icons/startupIcons';
import { Contrast } from '@/ui/icons/moreIcons';
import { Brush, Pencil, Shapes } from '@/ui/icons/toolIcons';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { isSupportedImageFile } from '@/lib/image/imageFileSupport';
import { nothingOpenableMessage } from '@/ui/canvas/hooks/openImportCopy';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { isGimpshopProjectFile, isOpenRasterFile } from '@/lib/project/projectFileKinds';
import { groupCollapseActionMeta } from '@/lib/shell/groupCollapse';
import { layerClipboardPayload, type LayerClipboardFormat } from '@/lib/layer/layerCss';
import { croppedLayerRefusal, layerAlignTargetBounds, type LayerAlignTarget } from '@/lib/layer/layerAlign';
import { canCreateLayerMask, hasVisibleLayerBelowMask, LAYER_MASK_TARGET_COPY, layerMaskApplyDisabledReason, layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { activeLayerWorkflowFilterCount, DEFAULT_LAYER_WORKFLOW_FILTERS, layerWorkflowFilterKey, type LayerWorkflowFilters as WorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { layerMergeDownActionMeta, layerMergeDownSummary } from '@/lib/layer/layerMerge';
import { layerMergeKeyMergesSelection, layerMergeSetMeta } from '@/lib/layer/layerMergeSet';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerSetFixedReason } from '@/lib/shell/layerSetFixedReason';
import { flipLayerOrSet, rotateLayerOrSet } from '@/state/layerSetTransform';
import { layerStackSummaryPayload, type LayerStackStatusChipId } from '@/lib/layer/layerStackSummary';
import { layerStackSummaryCopyMeta, layerStackStatusMeta } from '@/lib/layer/layerStackStatus';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { opDisplayLabel } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { stampVisibleActionMeta } from '@/lib/stampVisible';
import { layerRowMetaText } from '@/lib/layer/layerMeta';
import {
  layerColorFilterOptionMeta,
  layerFilterCountMeta,
  layerGroupCompositingContextActionMeta,
  layerListEmptyState,
  layerMaskActionMeta,
  layerPanelFooterActionMeta,
  layerPanelHeaderControlMeta,
  layerPanelLockActionMeta,
  layerPanelSearchMeta,
  layerRowMetaTooltip,
  layerTargetActionMeta,
  layerVisibilityActionMeta,
  layerVisibilityAnnouncement,
} from '@/lib/layer/layerPanelMeta';
import {
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
} from '@/lib/shell/propertiesPanelState';
import type { Document, LayerColorFilter } from '@/model/Document';
import { filterLayerTreeTopDown } from '@/lib/layer/layerSearch';
import { findLayerById, type AdjustmentScope, type Layer, type LayerColorLabel } from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import { canLayerClipToBelow, clippingBaseForLayer } from '@/model/LayerClipping';
import { textLayerClipboardPayload, type TextLayerClipboardFormat } from '@/lib/text/textCss';
import { commandPublishedForDocument, normalizeLayerOperationIds, useEditorStore, type ActiveEditTarget, type LayerAnchor } from '@/state/editorStore';
import { useDocumentExceptEffectPreview, useLiveLayerOpacity } from '@/state/effectPreviewDocument';
import { isolateLayerVisibilityInDocument, parentForNewLayer } from '@/state/layerStateHelpers';
import type { LayerDropPosition } from '@/model/EditorValueTypes';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MENU_BAR_SELECTION_COPY } from '@/ui/layout/menuBarSelectionCopy';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { hiddenTextLayerEditRefusalMessage, lockedTextLayerEditRefusalMessage, textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { ConfirmDialog, Dropdown, IconButton, SearchInput, Select, type SelectOption, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ListMotion } from '@/ui/primitives/layoutMotion';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { LayerName } from '@/ui/primitives/LayerName';
import { dropdownItemDisabledMeta } from '@/ui/primitives/dropdownMeta';
import { MenuCheck, MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_STACKED_CLASS,
  MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS, SUBMENU_PLACEMENT,
} from '@/ui/primitives/menuStyles';
import { useSubmenu } from '@/ui/primitives/useSubmenu';
import { LayerBlendModeControl } from './LayerBlendModeControl';
import { focusFirstLayerRowCell, moveFromLayerRowCell, openRowMenu, type LayerRowCell } from './layerRowKeys';
import { LayerBlendModeExplanation } from './LayerBlendModeExplanation';
import { LayerInfoMark } from './LayerInfoMark';
import { LayerOpacityControl } from './LayerOpacityControl';
import { LayerOpacityRecovery } from './LayerOpacityRecovery';
import { layerDropLineRowId, layerRowBlockingAncestorName, layerRowChildCount, layerRowDepth, layerTreeRowIndex } from './layerTreeIndex';
import { countNoun } from '@/lib/shell/copyFormat';
import { altKeyName, SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { selectedLayersOutsideFilteredViewNotice } from './layerSelectionFilterCopy';
import { useLayerRowActionFocus } from './useLayerRowActionFocus';
import { useLayerRowFocusFollow } from './useLayerRowFocusFollow';
import { useStableHandlers } from '@/ui/hooks/useStableHandlers';
import { requestLayerUngroupReview } from '@/ui/dialogs/layerUngroupReviewStore';
import { closeLayerMaskReview, ownsLayerMaskReviewMenuClose, requestLayerMaskReview, retireLayerMaskReviewFromPanel } from '@/ui/dialogs/layerMaskReviewStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { LayerMoveDialog } from './LayerMoveDialog';
import { LAYER_MOVE_COPY, layerMovedByKeyText, layerMoveTitle } from './layerMoveCopy';
import { captureLayerMoveNoticeWitness, captureLayerMoveOwner, layerMoveNoticeIsCurrent, layerMoveOwnerIsCurrent, performLayerMove, type LayerMoveNoticeWitness, type LayerMoveOwner } from './layerMoveWorkflow';
import { useSpringOpenGroups } from './useSpringOpenGroups';
import { useLayerDragWorkflow, type LayerDropAction } from './useLayerDragWorkflow';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { LAYER_DRAG_COPY, layerClipLineText, layerClipPlateText, layerDropPlateText, layersDeletedText } from './layerDragCopy';
import { useLayerEyeSwipe } from './useLayerEyeSwipe';
import { LayerSelectionWorkspace } from './LayerSelectionWorkspace';
import { useMaskReuseWorkflow } from './useMaskReuseWorkflow';
import { MASK_REUSE_LAUNCH_COPY } from './maskReuseCopy';
import { useLayerClippingWorkflow } from './useLayerClippingWorkflow';
import { LAYER_CLIPPING_WORKFLOW_COPY } from './layerClippingWorkflowCopy';
import { useLayerGroupingWorkflow } from './useLayerGroupingWorkflow';
import { LAYER_GROUPING_WORKFLOW_COPY } from './layerGroupingWorkflowCopy';
import { useLayerNamingWorkflow } from './useLayerNamingWorkflow';
import { LAYER_NAMING_WORKFLOW_COPY } from './layerNamingWorkflowCopy';
import { useLayerAlignmentWorkflow } from './useLayerAlignmentWorkflow';
import { LAYER_ALIGNMENT_WORKFLOW_COPY } from './layerAlignmentWorkflowCopy';
import { revealLayerStyles } from './layerStyleReveal';
import { useLayerStyleSelectionWorkflow } from './useLayerStyleSelectionWorkflow';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY } from './layerStyleSelectionWorkflowCopy';
import { useLayerPhotographicMergeWorkflow } from './useLayerPhotographicMergeWorkflow';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY } from './layerPhotographicMergeWorkflowCopy';
import { LayerWorkflowFilters } from './LayerWorkflowFilters';
import { LAYER_FIND_TOOLS_COPY, LAYER_FIND_TOOLS_SHORTCUT, layerFindToolsShown, loadLayerFindToolsOpen, persistLayerFindToolsOpen } from './layerFindTools';
import { LAYER_WORKFLOW_FILTER_COPY, layerWorkflowDisclosureMeta } from './layerWorkflowFilterCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_ICON, BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { DockPanelEmpty } from './DockPanelEmpty';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Drop Admission and Static Options — File/layer drag codecs and option tables share the panel's structural vocabulary.
//   2. Context Menu Catalog              — Checked layer actions and disabled reasons form one deterministic command surface.
//   3. Layers Panel Closure              — Selection, clipping, drag/drop, stack controls, and list JSX share store state.
//   4. Context Menu Surfaces             — Menu rendering consumes the same catalog and selected-layer closure.
//   5. Layer Row Contracts and Rendering — Tree depth, targeting, labels, transforms, groups, and masks stay row-correlated.
//   6. Shared Panel Button               — The panel's final compact action primitive keeps its local interaction styling.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Drop Admission and Static Options ──────────────────────────────────────

interface LayerConfirmationOwner {
  document: Document;
  activeLayerId: string;
  activeEditTarget: ActiveEditTarget | null;
  selectedLayerIds: readonly string[];
}

// A second press within this window and slop of a press on a layer name is
// the same double-click (see `namePressRef`); 500 ms is the common OS default.
const NAME_DOUBLE_PRESS_MS = 500;
const NAME_DOUBLE_PRESS_SLOP_PX = 4;

interface RenameExitFocusClaim {
  readonly input: HTMLInputElement;
  readonly row: HTMLElement;
  readonly panel: HTMLDivElement;
  readonly list: HTMLDivElement;
  readonly layerId: string;
  readonly domDocument: HTMLInputElement['ownerDocument'];
  readonly document: Document;
  readonly documentReplacementEpoch: number;
  readonly filterKey: string;
}

function renameExitFocusVisible(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || element.getClientRects().length === 0) return false;
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
    const style = view.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

function layerConfirmationOwnerFor(layerId: string): LayerConfirmationOwner | null {
  const state = useEditorStore.getState();
  if (!state.document || state.activeLayerId !== layerId) return null;
  return {
    document: state.document,
    activeLayerId: layerId,
    activeEditTarget: state.activeEditTarget,
    selectedLayerIds: [...state.selectedLayerIds],
  };
}

function layerConfirmationIsCurrent(
  owner: LayerConfirmationOwner | null,
  state: {
    document: Document | null;
    activeLayerId: string | null;
    activeEditTarget: ActiveEditTarget | null;
    selectedLayerIds: readonly string[];
  },
): boolean {
  return owner !== null
    // Document identity binds the reviewed stack, including the merge neighbor and group descendants.
    && owner.document === state.document
    && owner.activeLayerId === state.activeLayerId
    && owner.activeEditTarget?.kind === state.activeEditTarget?.kind
    && owner.activeEditTarget?.layerId === state.activeEditTarget?.layerId
    && owner.selectedLayerIds.length === state.selectedLayerIds.length
    && owner.selectedLayerIds.every((id, index) => id === state.selectedLayerIds[index]);
}

const PHOTOSHOP_MIME_TYPE = 'image/vnd.adobe.photoshop';
/**
 * Why reordering is refused while a layer filter is on. The drag path has always
 * said this; the arrange buttons now say the same thing rather than a second
 * sentence for the same fact, so the row title and all four buttons read from
 * one string.
 */
const REORDER_UNDER_FILTER_REFUSAL = 'Clear filters to reorder layers';

function isPhotoshopDropCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.psd') || name.endsWith('.psb') || file.type.toLowerCase() === PHOTOSHOP_MIME_TYPE;
}

/** Files the editor knows how to open (image, .gimpshop, .ora, or .psd/.psb), mirroring CanvasView's drop path. */
function openableDroppedFiles(fileList: FileList | File[]): File[] {
  return Array.from(fileList).filter((file) => (
    isGimpshopProjectFile(file)
    || isOpenRasterFile(file)
    || isPhotoshopDropCandidate(file)
    || isSupportedImageFile(file)
  ));
}

function dataTransferHasFiles(dataTransfer: DataTransfer | null): boolean {
  return Boolean(dataTransfer) && Array.from(dataTransfer?.types ?? []).includes('Files');
}

interface LayerContextMenuItem {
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
const layerColorFilterOptions: Array<{ value: LayerColorFilter; label: string; color: string | null }> = [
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

const layerColorByValue = new Map(layerColorOptions.map((option) => [option.value, option]));
const layerStackStatusIcons: Record<LayerStackStatusChipId, typeof Eye> = {
  groups: Folder,
  hidden: EyeOff,
  text: Type,
  visible: Eye,
};

function layerColorAction(colorLabel: LayerColorLabel): string {
  return 'label:' + colorLabel;
}

function layerColorFromAction(action: string): LayerColorLabel | null {
  if (!action.startsWith('label:')) {
    return null;
  }

  const value = action.slice('label:'.length);
  return layerColorOptions.some((option) => option.value === value) ? value as LayerColorLabel : null;
}

function layerAnchorAction(target: 'canvas' | 'selection', anchor: LayerAnchor): string {
  return 'snap-layer-' + target + ':' + anchor;
}

function layerAnchorFromAction(action: string): { anchor: LayerAnchor; target: 'canvas' | 'selection' } | null {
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

function opacityPercent(layer: Layer | null): number {
  return layer ? Math.round(layer.opacity * 100) : 0;
}

// ── 2. Context Menu Catalog ───────────────────────────────────────────────────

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
    ?? (layer.locked ? 'Unlock the layer first' : croppedLayerRefusal(layer, layerAlignTargetBounds(document, target), target)?.reason ?? null);
}

/** Why a move, rotate, flip or reset is unavailable, naming an adjustment layer as one. */
function placementKindReason(layer: Layer, adjustmentReason = "Adjustment layers can't be moved"): string | null {
  if (layer.type === 'adjustment') return adjustmentReason;
  if (layer.type !== 'raster') return 'Select a raster or text layer first';
  return null;
}

function contextMenuItems(
  document: Document,
  layer: Layer,
  hasSelection: boolean,
  selected: boolean,
  selectedLayerCount: number,
  hasMaskClipboard: boolean,
  hasStyleClipboard = false,
  selectedLayerIds: ReadonlySet<string> = new Set(),
): LayerContextMenuItem[] {
  const maskCreateOptions = layerMaskCreateOptions(layer, hasSelection, document);
  // A lock on the layer or a group it sits in refuses every mask edit, as Layer > Mask says;
  // view and read rows (Show Mask, Mask to Selection, Copy Mask) stay open.
  const maskLockedReason = layerMaskEditLockedReason(document, layer);
  const maskEditReason = !layer.hasMask ? MASK_COMMAND_COPY.noMask : maskLockedReason;
  const maskEditDisabled = !layer.hasMask || maskLockedReason !== undefined;
  const maskApplyDisabledReason = layerMaskApplyDisabledReason(layer) ?? maskLockedReason;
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
      : placementKindReason(layer, adjustmentReason) ?? (layer.locked ? 'Unlock the layer first' : null);
    return { disabled: reason !== null, disabledReason: reason ?? undefined };
  };
  const layerAnchorDisabledReason = placementKindReason(layer)
    ?? (layer.locked
      ? 'Unlock the layer first'
      : undefined);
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
    { label: 'Rename', action: 'rename', shortcut: 'F2' },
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
    },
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
        disabledReason: !canClip ? 'Needs a raster or group below' : undefined,
        checked: layer.adjustmentScope === 'clipping-base',
        label: 'Clipping Base',
      },
    ] : [{
      action: 'clipping-toggle',
      disabled: !layer.clipToBelow && !canClip,
      disabledReason: !layer.clipToBelow && !canClip ? 'Needs a raster or group below' : undefined,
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
      disabled: !layer.text || layer.locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : layer.locked
          ? 'Unlock the text layer first'
          : undefined,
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
      disabled: layer.type !== 'raster' || Boolean(layer.text) || layer.locked,
      disabledReason: pixelEditKindReason(layer, 'fit', 'Use Fit text to canvas for editable text')
        ?? (layer.locked
          ? 'Unlock the layer first'
          : undefined),
    },
    {
      label: 'Fit Layer to Selection',
      action: 'fit-layer-selection',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || layer.locked || !hasSelection,
      disabledReason: pixelEditKindReason(layer, 'fit', 'Use Fit text to selection for editable text')
        ?? (layer.locked
          ? 'Unlock the layer first'
          : !hasSelection
            ? 'Make a selection first'
            : undefined),
    },
    {
      label: 'Fill Layer to Canvas',
      action: 'fill-layer-canvas',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || layer.locked,
      disabledReason: pixelEditKindReason(layer, 'fill')
        ?? (layer.locked
          ? 'Unlock the layer first'
          : undefined),
    },
    {
      label: 'Fill Layer to Selection',
      action: 'fill-layer-selection',
      disabled: layer.type !== 'raster' || Boolean(layer.text) || layer.locked || !hasSelection,
      disabledReason: pixelEditKindReason(layer, 'fill')
        ?? (layer.locked
          ? 'Unlock the layer first'
          : !hasSelection
            ? 'Make a selection first'
            : undefined),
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
      disabled: layer.type !== 'raster' || layer.locked,
      disabledReason: placementKindReason(layer)
        ?? (layer.locked
          ? 'Unlock the layer first'
          : undefined),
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
      disabled: layer.type !== 'raster' || layer.locked,
      disabledReason: placementKindReason(layer, 'Adjustment layers have no transform to reset')
        ?? (layer.locked
          ? 'Unlock the layer first'
          : undefined),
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
      disabled: layer.type !== 'raster' || layer.locked || !hasSelection,
      disabledReason: !hasSelection
        ? 'Make a selection first'
        : placementKindReason(layer)
          ?? (layer.locked
            ? 'Unlock the layer first'
            : undefined),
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
      disabled: !layer.text || layer.locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : layer.locked
          ? 'Unlock the text layer first'
          : undefined,
    },
    {
      label: 'Fit Text to Canvas Width',
      action: 'fit-text-canvas',
      disabled: !layer.text || layer.locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : layer.locked
          ? 'Unlock the text layer first'
          : undefined,
    },
    {
      label: 'Fit Text to Canvas',
      action: 'fit-text-bounds',
      disabled: !layer.text || layer.locked,
      disabledReason: !layer.text
        ? 'Select an editable text layer first'
        : layer.locked
          ? 'Unlock the text layer first'
          : undefined,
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
      disabled: !layer.hasMask, disabledReason: MASK_COMMAND_COPY.noMask,
    })),
    { label: MASK_COMMAND_COPY.copy, action: 'mask-copy', disabled: !layer.hasMask, disabledReason: MASK_COMMAND_COPY.noMask },
    { label: MASK_COMMAND_COPY.paste, action: 'mask-paste', disabled: maskLockedReason !== undefined || !hasMaskClipboard,
      disabledReason: layer.locked ? MASK_COMMAND_COPY.locked : maskLockedReason ?? MASK_COMMAND_COPY.noClipboard },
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
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : maskLockedReason,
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
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : maskLockedReason,
    },
    // One layer at a time: Style Selected Layers… adds to several.
    ...(batchSelection ? [] : [
      { label: 'Add Soft Shadow', action: 'style-add-soft-shadow' },
      { label: 'Add Stroke', action: 'style-add-stroke' },
      { label: layer.styles.every((style) => style.enabled) ? 'Hide Layer Styles' : 'Show Layer Styles', action: 'style-visibility',
        disabled: layer.styles.length === 0, disabledReason: 'This layer has no layer styles' },
    ]),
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
  const layerEdits = take('rename', 'duplicate', 'copy-pixels', 'merge-down', 'merge-layers', 'merge-visible', 'stamp-visible', 'delete');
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

  return [
    ...layerEdits,
    { label: '-' },
    ...layerState,
    ...submenu('Adjustment Scope', clippingAndScope),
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
    // Only pixel and text layers draw styles; the store refuses the rest with a reason.
    ...submenu('Layer Styles', layer.type === 'raster' ? takePrefix('style-') : []),
  ];
}

/** The row context menu, exported so its words and shape are tested without mounting the panel. */
export const layerContextMenuItems = contextMenuItems;

/** The layers a Layer Styles row acts on: the whole multi-selection when the clicked row is in it, else that row. */
export function layerStyleMenuTargets(layerId: string, selectedLayerIds: readonly string[]): readonly string[] {
  return selectedLayerIds.length > 1 && selectedLayerIds.includes(layerId) ? selectedLayerIds : [layerId];
}

// ── 3. Layers Panel Closure ───────────────────────────────────────────────────

const CONTEXT_PLACEMENT_AND_TEXT_EDITS = new Set([
  'rasterize-text', 'text-to-selection', 'text-to-selection-add', 'text-to-selection-subtract',
  'text-to-selection-intersect', 'fit-layer-canvas', 'fit-layer-selection', 'fill-layer-canvas',
  'fill-layer-selection', 'crop-layer-canvas', 'crop-layer-selection', 'center-layer-canvas',
  'center-layer-selection', 'reset-layer-transform', 'rotate-layer-90-ccw', 'rotate-layer-90-cw',
  'flip-layer-horizontal', 'flip-layer-vertical', 'center-text', 'fit-text-canvas', 'fit-text-bounds',
  'style-add-soft-shadow', 'style-add-stroke', 'style-visibility',
]);

const LAYER_TOOLS_LABEL = 'Layer tools';
/** History labels of the four arrange commands; a drag or the Move dialog says its own result under the list. */
const LAYER_KEY_MOVE_LABELS = new Set(['Move layer up', 'Move layer down', 'Move layer to top', 'Move layer to bottom']);
const NO_LAYER_SELECTED_REASON = 'Select a layer first';

/** Where a top-level row's thumbnail starts: the row's `px-2`, the 22px eye track and a 6px gutter. */
const ROW_TILE_START_PX = 36;
/** One tree level. The eye stays in its column; the thumbnail and name step in. */
const ROW_INDENT_PX = 12;
const ROW_INDENT_LEVELS = 3;
const rowIndent = (depth: number): number => Math.min(depth, ROW_INDENT_LEVELS) * ROW_INDENT_PX;
/** Half the height of the line between two rows, for Alt-click clipping; clears the eye and the 32px thumbnails. */
const CLIP_LINE_REACH_PX = 4;
const LAYER_MASK_MENU_LABEL = 'Masks';
/** The everyday ones; Layer ▸ New Adjustment Layer lists them all. */
const LAYER_ADJUSTMENT_TYPES: readonly AdjustmentOpType[] = [
  'brightness-contrast', 'exposure', 'levels', 'curves', 'vibrance', 'hue-saturation', 'color-balance', 'black-white', 'photo-filter', 'gradient-map',
];
const LAYER_ADJUSTMENT_COPY = {
  label: 'New adjustment layer',
  tooltip: 'New adjustment layer',
  invite: 'Work above your photo and leave it untouched.',
} as const;
const INVITE_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
/** How long a finished or canceled drag keeps its sentence on screen; it stays readable to a screen reader. */
const MOVE_NOTICE_MS = 3500;
const MASK_HINT_MS = 5000;
/** The plate that says what a drop or press will do, drawn where the pointer is. */
const DROP_WORDS_CLASS = 'pointer-events-none absolute z-20 w-max truncate rounded bg-action px-1.5 text-[11px] font-medium leading-[18px] text-on-action';
/** Where a group's name and gray line start, past the chevron that hangs in the gutter: level with its children's names. */
const GROUP_META_INSET_PX = 14;
/** The whole picture in its own proportions: a cropped one hides the edges, where a cut-out or a caption often is. */
const ROW_PICTURE_CLASS = 'block max-h-full max-w-full rounded-sm outline outline-1 -outline-offset-1 outline-[var(--tile-edge)]';
/** Mid-gray squares behind the picture alone, so both a white card and dark dots show against them, and only real transparency is checkered. */
const ROW_CHECKER_CLASS = '[background:repeating-conic-gradient(color-mix(in_srgb,var(--text-primary)_24%,var(--bg-canvas))_0_25%,color-mix(in_srgb,var(--text-primary)_31%,var(--bg-canvas))_0_50%)_0_0/8px_8px]';
/** A row's quick action: there under the pointer or the keyboard, and never where a finger could press it unseen. */
const ROW_ACTION_HIDDEN_CLASS = 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:hidden';
const ROW_ACTION_PX = 24;
/** The edge is painted over the picture; a ring on the button itself sits under an opaque thumbnail. */
const ROW_TILE_CLASS = 'focus-ring relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded transition-shadow duration-150 ease-pro after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--tile-edge)] after:content-[\'\'] hover:after:shadow-[inset_0_0_0_1px_var(--accent)] motion-reduce:transition-none';
/** Which of a masked layer's two pictures strokes land on. Outside the picture with a gap, so a white mask shows it too. */
const ROW_TILE_TARGET_CLASS = 'shadow-[0_0_0_1.5px_var(--bg-panel),0_0_0_3px_var(--accent)]';

/** A footer button's registry shortcut, shown as the tooltip's key chip; a refusal reason stays bare. */
function tooltipShortcut(shortcut: string, available: boolean): string | undefined {
  return available ? shortcutGlyphLabel(shortcut) : undefined;
}

export function LayersPanel() {
  const actions = useCanvasActions();
  const { canvasDraftIsOpen, admitEdit } = inlineTextDraftAdmission(actions);
  const document = useDocumentExceptEffectPreview();
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const setLayerSelection = useEditorStore((state) => state.setLayerSelection);
  const setActiveEditTarget = useEditorStore((state) => state.setActiveEditTarget);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addGroup = useEditorStore((state) => state.addGroup);
  // Whole layers, as Layer ▸ Duplicate Layer: Cmd+J is Layer via Copy, so neither control shows that key.
  const duplicateActiveLayer = useCallback(() => requestLayerDuplicate(true, true), []);
  const deleteActiveLayer = useEditorStore((state) => state.deleteActiveLayer);
  const reorderLayer = useEditorStore((state) => state.reorderLayer);
  const setLayerVisibility = useEditorStore((state) => state.setLayerVisibility);
  const isolateLayerVisibility = useEditorStore((state) => state.isolateLayerVisibility);
  const showAllLayers = useEditorStore((state) => state.showAllLayers);
  const setLayerLocked = useEditorStore((state) => state.setLayerLocked);
  const setLayerName = useEditorStore((state) => state.setLayerName);
  const setLayerColorLabel = useEditorStore((state) => state.setLayerColorLabel);
  const setLayerBlendMode = useEditorStore((state) => state.setLayerBlendMode);
  const setLayerClipToBelow = useEditorStore((state) => state.setLayerClipToBelow);
  const setAdjustmentScope = useEditorStore((state) => state.setAdjustmentScope);
  const toggleGroupCollapsed = useEditorStore((state) => state.toggleGroupCollapsed);
  const setAllGroupsCollapsed = useEditorStore((state) => state.setAllGroupsCollapsed);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const rasterizeTextLayer = useEditorStore((state) => state.rasterizeTextLayer);
  const textLayerToSelection = useEditorStore((state) => state.textLayerToSelection);
  const rasterizeVectorLayer = useEditorStore((state) => state.rasterizeVectorLayer);
  const vectorLayerToSelection = useEditorStore((state) => state.vectorLayerToSelection);
  const layerBoundsToSelection = useEditorStore((state) => state.layerBoundsToSelection);
  const centerTextLayer = useEditorStore((state) => state.centerTextLayer);
  const fitTextLayerToWidth = useEditorStore((state) => state.fitTextLayerToWidth);
  const fitTextLayerToBounds = useEditorStore((state) => state.fitTextLayerToBounds);
  const fitLayerToBounds = useEditorStore((state) => state.fitLayerToBounds);
  const fillLayerToBounds = useEditorStore((state) => state.fillLayerToBounds);
  const cropLayerToBounds = useEditorStore((state) => state.cropLayerToBounds);
  const snapLayerToAnchor = useEditorStore((state) => state.snapLayerToAnchor);
  const centerLayer = useEditorStore((state) => state.centerLayer);
  const resetLayerTransform = useEditorStore((state) => state.resetLayerTransform);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  // The draft lives in the rename field, not in panel state, so a keystroke
  // re-renders the field alone; commit reads the latest draft from here.
  const renameValueRef = useRef('');
  const renameCancelledRef = useRef(false);
  const renameExitFocusRef = useRef<RenameExitFocusClaim | null>(null);
  const [mergeDownLayerId, setMergeDownLayerId] = useState<string | null>(null);
  const mergeConfirmationOwnerRef = useRef<LayerConfirmationOwner | null>(null);
  const moveOwnerRef = useRef<LayerMoveOwner | null>(null);
  const moveNoticeWitnessRef = useRef<LayerMoveNoticeWitness | null>(null);
  const moveLauncherRef = useRef<HTMLButtonElement | null>(null);
  const moveDialogOpenRef = useRef(false);
  // Kept quiet across close so focus restoration to the launcher does not immediately reopen its tooltip.
  const moveLauncherTooltipQuietRef = useRef(false);
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [moveLauncherTooltipOpen, setMoveLauncherTooltipOpen] = useState(false);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [moveNoticeFaded, setMoveNoticeFaded] = useState(false);
  useEffect(() => {
    setMoveNoticeFaded(false);
    if (moveNotice === null) return;
    const timer = window.setTimeout(() => setMoveNoticeFaded(true), MOVE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [moveNotice]);
  useLayoutEffect(() => {
    moveDialogOpenRef.current = moveDialogOpen;
    if (moveDialogOpen) {
      moveLauncherTooltipQuietRef.current = true;
      setMoveLauncherTooltipOpen(false);
    }
  }, [moveDialogOpen]);
  useEffect(() => {
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (mergeConfirmationOwnerRef.current && !layerConfirmationIsCurrent(mergeConfirmationOwnerRef.current, state)) {
        mergeConfirmationOwnerRef.current = null;
        setMergeDownLayerId(null);
      }
      if (moveNoticeWitnessRef.current && !layerMoveNoticeIsCurrent(moveNoticeWitnessRef.current, state)) {
        moveNoticeWitnessRef.current = null;
        setMoveNotice(null);
      }
      if (moveOwnerRef.current && !layerMoveOwnerIsCurrent(moveOwnerRef.current, state)) {
        moveOwnerRef.current = null;
        setMoveDialogOpen(false);
        moveNoticeWitnessRef.current = captureLayerMoveNoticeWitness(state);
        setMoveNotice(LAYER_MOVE_COPY.retired);
      }
    });

    return () => {
      unsubscribe();
      mergeConfirmationOwnerRef.current = null;
      moveOwnerRef.current = null;
      moveNoticeWitnessRef.current = null;
    };
  }, []);
  // The eye's whole state lives in its accessible name, and a name change on the
  // control the user is already focused on is not re-read after activation. The
  // sequence number is what makes two presses that produce the SAME sentence —
  // hiding one selected pair, then another pair of the same size — two content
  // changes rather than one silent repeat.
  const [visibilityAnnouncement, setVisibilityAnnouncement] = useState<{ seq: number; text: string }>({ seq: 0, text: '' });
  const [fileDragActive, setFileDragActive] = useState(false);
  const [layerSearch, setLayerSearch] = useState('');
  const [layerColorFilter, setLayerColorFilter] = useState<LayerColorFilter>('all');
  const [layerWorkflowFilters, setLayerWorkflowFilters] = useState<WorkflowFilters>(DEFAULT_LAYER_WORKFLOW_FILTERS);
  const layerFilterKey = layerWorkflowFilterKey(layerSearch, layerColorFilter, layerWorkflowFilters);
  const [layerToolsOpen, setLayerToolsOpen] = useState(false);
  const [layerFiltersExpanded, setLayerFiltersExpanded] = useState(false);
  const [findLayersRevealed, setFindLayersRevealed] = useState(loadLayerFindToolsOpen);
  const [headerActions, setHeaderActions] = useState<HTMLElement | null>(null);
  useEffect(() => { persistLayerFindToolsOpen(findLayersRevealed); }, [findLayersRevealed]);
  const [focusLayerSearch, setFocusLayerSearch] = useState(false);
  const layerSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [restoreFilterDisclosureFocus, setRestoreFilterDisclosureFocus] = useState(false);
  const selectionAnchorRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const section = panelRef.current?.closest('section');
    setHeaderActions(section?.querySelector<HTMLElement>('[data-layer-header-actions]') ?? null);
    const find = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        setFindLayersRevealed(true);
        setFocusLayerSearch(true);
      }
    };
    const host = section ?? panelRef.current;
    host?.addEventListener('keydown', find);
    return () => host?.removeEventListener('keydown', find);
  }, []);
  const layerListRef = useRef<HTMLDivElement | null>(null);
  const layerScrollRef = useRef<HTMLDivElement | null>(null);
  const settledListRef = useRef<{ documentId: string | undefined; listHeight: number } | null>(null);
  const boxMotionRef = useRef<Animation | null>(null);
  const initialRevealRef = useRef({ documentId: document?.id, pending: true });
  const activeLayerHasMask = Boolean(findLayerById(document?.layers, activeLayerId)?.hasMask);
  const hasDocumentSelection = Boolean(document?.selection?.bounds);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const list = layerListRef.current;
    const scroll = layerScrollRef.current;
    const box = scroll?.parentElement;
    const viewport = panel?.closest<HTMLElement>('[data-pro-dock-scroll], [data-essential-panel-scroll]');
    const footer = panel?.querySelector<HTMLElement>('.sticky.bottom-0');
    if (!panel || !list || !scroll || !box || !viewport || !footer) return;
    if (initialRevealRef.current.documentId !== document?.id) {
      initialRevealRef.current = { documentId: document?.id, pending: true };
    }
    let revealFrame = 0;
    const measure = () => {
      const row = list.querySelector<HTMLElement>('[data-layer-id]');
      if (!row || viewport.clientHeight === 0) return;
      // The Pro panel body scrolls on its own, so the panel's bottom padding is part of the tail.
      const panelStyle = getComputedStyle(panel);
      // The closed Layer tools row counts too, or the sticky footer covers it; opened, its contents scroll.
      const rowGap = parseFloat(panelStyle.rowGap) || 0;
      const tools = panel.querySelector<HTMLElement>('[data-layer-tools] > summary')?.getBoundingClientRect().height ?? 0;
      const maskSlot = panel.querySelector<HTMLElement>('[data-layer-mask-slot]')?.getBoundingClientRect().height ?? 0;
      const tail = viewport.hasAttribute('data-pro-dock-scroll')
        ? footer.getBoundingClientRect().height + rowGap + (maskSlot ? maskSlot + rowGap : 0) + (tools ? tools + 1 + 2 * rowGap : 0) + (parseFloat(panelStyle.paddingBottom) || 0)
        // The Essentials panel fills its viewport, so its own bottom edge includes slack that is not chrome:
        // count what follows the list (the footer, the status line, any review) plus its gaps and padding.
        : (() => {
          let following = parseFloat(panelStyle.paddingBottom) || 0;
          for (let node = box.nextElementSibling; node; node = node.nextElementSibling) {
            following += node.getBoundingClientRect().height + rowGap;
          }
          return following;
        })();
      const available = viewport.clientHeight - (box.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop)
        - tail - 2;
      const rowHeight = row.getBoundingClientRect().height;
      const snappedHeight = Math.max(rowHeight, wholeLayerListHeight(available, rowHeight));
      box.style.maxHeight = `${2 + snappedHeight}px`;
      const listHeight = list.getBoundingClientRect().height;
      const drawn = box.getBoundingClientRect().height;
      const next = 2 + Math.min(listHeight, snappedHeight);
      box.style.height = `${next}px`;
      const settled = settledListRef.current;
      settledListRef.current = { documentId: document?.id, listHeight };
      // Rows came or went: the edge travels with the rows ListMotion is sliding, or it would cut the last one off.
      if (settled && settled.documentId === document?.id && settled.listHeight !== listHeight
        && Math.abs(next - drawn) >= 1 && !motionStill() && typeof box.animate === 'function') {
        boxMotionRef.current?.cancel();
        const motion = box.animate([{ height: `${drawn}px` }, { height: `${next}px` }], { duration: MOTION_MS.move, easing: MOTION_EASE.out });
        boxMotionRef.current = motion;
        // A box that grows held every row before, so it was at the top; snapping in the short box scrolled the first rows out.
        const picked = list.querySelector<HTMLElement>('[aria-selected="true"]');
        if (next > drawn && (!picked || picked.offsetTop + picked.offsetHeight <= snappedHeight + 1)) scroll.scrollTop = 0;
        const rest = () => { if (boxMotionRef.current === motion) { boxMotionRef.current = null; scroll.style.scrollSnapType = 'y mandatory'; } };
        motion.addEventListener('finish', rest);
        motion.addEventListener('cancel', rest);
      }
      box.style.flex = '0 0 auto';
      // Radix measures overflow while rows are still sliding into place and keeps that answer, so a list that fits
      // could wear a scrollbar over its rows.
      box.dataset.listOverflows = String(listHeight > snappedHeight + 1);
      scroll.style.scrollSnapType = boxMotionRef.current ? 'none' : 'y mandatory';
      // The default split and this list settle in separate resize observations.
      // Reveal once after both have laid out, without following later manual scrolling.
      if (initialRevealRef.current.pending) {
        cancelAnimationFrame(revealFrame);
        revealFrame = requestAnimationFrame(() => {
          revealFrame = requestAnimationFrame(() => {
            if (!initialRevealRef.current.pending) return;
            initialRevealRef.current.pending = false;
            const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
            selected?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            if (selected) {
              scroll.scrollTop = Math.min(
                Math.max(0, selected.getBoundingClientRect().top - list.getBoundingClientRect().top),
                Math.max(0, scroll.scrollHeight - scroll.clientHeight),
              );
            }
          });
        });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(panel);
    observer.observe(list);
    return () => { observer.disconnect(); cancelAnimationFrame(revealFrame); };
  }, [document?.id, layerFilterKey, activeLayerId, findLayersRevealed, layerToolsOpen, layerFiltersExpanded, activeLayerHasMask, activeEditTarget?.kind, hasDocumentSelection]);
  const maskReuseWorkflow = useMaskReuseWorkflow(panelRef, layerListRef);
  const MaskReuseWorkspace = maskReuseWorkflow.presentation?.workspace;
  const clippingWorkflow = useLayerClippingWorkflow(panelRef);
  const ClippingWorkspace = clippingWorkflow.presentation?.workspace;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    return () => { if (panel) retireLayerMaskReviewFromPanel(panel); };
  }, [layerFilterKey]);
  const observedActiveLayerRef = useRef<{ documentId: string | null; layerId: string | null } | null>(null);
  const keyboardSelectionRef = useRef<string | null>(null);
  const filterDisclosureRef = useRef<HTMLButtonElement | null>(null);
  const activeLayer = findLayerById(document?.layers, activeLayerId) ?? null;
  const blendTargetLayers = useMemo(() => {
    if (!document || !activeLayer) {
      return [];
    }

    const targetIds = normalizeLayerOperationIds(document, selectedLayerIds, 'property');
    return document.layers.filter((layer) => targetIds.includes(layer.id));
  }, [activeLayer, document, selectedLayerIds]);
  const selectedOpacityMixed = blendTargetLayers.some((layer) => (
    layer.opacity !== blendTargetLayers[0]?.opacity
  ));
  const selectedLockMixed = blendTargetLayers.some((layer) => (
    layer.locked !== blendTargetLayers[0]?.locked
  ));
  const adjustmentScopeOptions = useMemo(() => {
    if (!document || activeLayer?.type !== 'adjustment') {
      return [];
    }

    const parentIsGroup = Boolean(
      activeLayer.parentId
      && document.layers.some((layer) => layer.id === activeLayer.parentId && layer.type === 'group'),
    );
    // Every scope stays listed so a person can see what exists; one that does not apply
    // carries the Layer menu's reason instead of vanishing.
    const option = (value: AdjustmentScope, label: string, unavailable: string | null) => (
      unavailable ? { disabled: true, label: label + ': ' + unavailable, value } : { label, value }
    );
    const options: SelectOption[] = [
      option('backdrop', 'Everything below', null),
      option('group', 'This group only', parentIsGroup ? null : 'Move the adjustment into a group first'),
      option('clipping-base', 'Clipped layer only', canLayerClipToBelow(document.layers, activeLayer.id)
        ? null
        : 'Place the adjustment above a raster layer or group first'),
    ];

    return options;
  }, [activeLayer, document]);
  const hasSelection = Boolean(document?.selection?.bounds);
  const springOpen = useSpringOpenGroups();
  const layerSearchResult = useMemo(
    () => (
      document
        ? filterLayerTreeTopDown(document, { colorLabel: layerColorFilter, openIds: springOpen.openIds, query: layerSearch, ...layerWorkflowFilters })
        : { layers: [], matchingLayerIds: new Set<string>(), query: '', colorLabel: 'all' as const }
    ),
    [document, layerColorFilter, layerSearch, layerWorkflowFilters, springOpen.openIds],
  );
  const layers = layerSearchResult.layers;
  // One pass over the stack instead of a `find`-per-ancestor walk and an
  // O(n) `filter` inside every row: `getLayerDepth` and `getLayerChildren`
  // together made panel render O(n²) in the layer count.
  const layerTreeIndex = useMemo(() => layerTreeRowIndex(document), [document]);
  const visibleLayerIds = layers.map((layer) => layer.id);
  const workflowFilterCount = activeLayerWorkflowFilterCount(layerWorkflowFilters);
  const layerFilterActive = layerSearchResult.query.length > 0 || layerSearchResult.colorLabel !== 'all' || workflowFilterCount > 0;
  const findToolsShown = layerFindToolsShown({
    filterActive: layerFilterActive || layerSearch.length > 0, revealed: findLayersRevealed,
  });
  const { runLayerRowAction, retireLayerRowActionFocus } = useLayerRowActionFocus(
    document, layerFilterKey, visibleLayerIds, panelRef, layerListRef, filterDisclosureRef,
  );
  // The layers that just landed are the selection: a drop selects what it moved, or the copies it made.
  const [landedIds, setLandedIds] = useState<readonly string[]>([]);
  useEffect(() => {
    if (landedIds.length === 0) return;
    const timer = window.setTimeout(() => setLandedIds([]), MOTION_MS.glow);
    return () => window.clearTimeout(timer);
  }, [landedIds]);
  // A layer that was not in this document a moment ago, whoever made it: the button, a paste, Undo of a delete.
  const knownLayersRef = useRef<{ documentId: string | undefined; ids: ReadonlySet<string> } | null>(null);
  useLayoutEffect(() => {
    const known = knownLayersRef.current;
    const ids = document?.layers.map((layer) => layer.id) ?? [];
    knownLayersRef.current = { documentId: document?.id, ids: new Set(ids) };
    if (!known || known.documentId !== document?.id || known.ids.size === 0) return;
    const arrived = ids.filter((id) => !known.ids.has(id));
    if (arrived.length > 0) setLandedIds(arrived);
  }, [document?.id, document?.layers]);
  // Lit only for a solo pressed here: hiding the other layers by hand is not one.
  const [soloPressedId, setSoloPressedId] = useState<string | null>(null);
  const soloedLayerId = document && soloPressedId !== null && document.layers.length > 1 && findLayerById(document.layers, soloPressedId)?.visible
    && isolateLayerVisibilityInDocument(document, soloPressedId) === document ? soloPressedId : null;
  const publishLayerDragNotice = useCallback((notice: string | null) => {
    moveNoticeWitnessRef.current = notice === null ? null : captureLayerMoveNoticeWitness(useEditorStore.getState());
    setMoveNotice(notice);
    if (notice === LAYER_MOVE_COPY.applied || notice === LAYER_DRAG_COPY.duplicated) setLandedIds(useEditorStore.getState().selectedLayerIds);
  }, []);
  const { draggingLayerIds, dropIndicator, dropCopies, dropRefusedLayerId, dragFeedback, dropAction, startLayerDrag, overLayerDrag, dropLayerDrag,
    overLayerListEnd, dropLayerListEnd, overLayerDropAction, dropOnLayerAction, retireLayerDrag, clearLayerDragHover } = useLayerDragWorkflow(
    document, layerFilterKey, layerFilterActive || layerSearch.trim().length > 0, panelRef, layerListRef, selectionAnchorRef,
    publishLayerDragNotice, reorderLayer, (targetId, position) => useEditorStore.getState().duplicateActiveLayer({ dropAt: { targetId, position } }),
    springOpen,
  );
  const dropLineRowId = dropIndicator
    ? layerDropLineRowId(layers, layerTreeIndex, dropIndicator.layerId, dropIndicator.position) : null;
  const dropPlate = dropIndicator
    ? layerDropPlateText(findLayerById(document?.layers, dropIndicator.layerId)?.name ?? '', dropIndicator.position, dropCopies) : '';
  // The group the layers would end up in: the one dropped on, or the one the line is inside.
  const dropGroupId = dropIndicator?.position === 'inside' ? dropIndicator.layerId
    : dropIndicator ? findLayerById(document?.layers, dropIndicator.layerId)?.parentId ?? null : null;
  const { eyeSwipe, startEyeSwipe, eyeSwipeHolding } = useLayerEyeSwipe(layerListRef, ({ ids, visible }) => {
    setLayerVisibility(ids[0]!, visible, ids);
    announceVisibilityResult(countNoun(ids.length, 'layer') + (visible ? ' shown.' : ' hidden.'));
  });
  const eyeSwipeIds = useMemo(() => new Set(eyeSwipe?.ids), [eyeSwipe]);
  // Alt on the line between two rows clips the upper layer to the lower one, or releases it.
  const [clipLine, setClipLine] = useState<{ layerId: string; plate: string; text: string } | null>(null);
  const clipLineAt = (event: MouseEvent<HTMLElement>): { baseName: string; layer: Layer } | null => {
    const rowElement = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-layer-id]') : null;
    if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || layerFilterActive || !document || !rowElement) return null;
    const { bottom, height, top } = rowElement.getBoundingClientRect();
    if (height === 0) return null;
    const index = visibleLayerIds.indexOf(rowElement.dataset.layerId ?? '');
    const upper = event.clientY - top <= CLIP_LINE_REACH_PX ? index - 1 : bottom - event.clientY <= CLIP_LINE_REACH_PX ? index : -1;
    const layer = layers[upper], below = layers[upper + 1];
    if (!layer || !below || layer.parentId !== below.parentId) return null;
    if (!layer.clipToBelow && !canLayerClipToBelow(document.layers, layer.id)) return null;
    return { baseName: clippingBaseForLayer(document.layers, layer.id)?.name ?? below.name, layer };
  };
  const hoverClipLine = (event: MouseEvent<HTMLElement>) => {
    const hit = clipLineAt(event);
    const text = hit ? layerClipLineText(hit.layer.name, hit.baseName, hit.layer.clipToBelow) : '';
    setClipLine((current) => (current?.layerId === hit?.layer.id && (current?.text ?? '') === text ? current
      : hit ? { layerId: hit.layer.id, plate: layerClipPlateText(hit.baseName, hit.layer.clipToBelow), text } : null));
  };
  const clickClipLine = (event: MouseEvent<HTMLElement>) => {
    const hit = clipLineAt(event);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    setClipLine(null);
    setLayerClipToBelow(hit.layer.id, !hit.layer.clipToBelow, false);
  };
  const clipLineShown = clipLine !== null;
  useEffect(() => {
    if (!clipLineShown) return;
    const clear = () => setClipLine(null);
    window.addEventListener('keyup', clear);
    window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keyup', clear); window.removeEventListener('blur', clear); };
  }, [clipLineShown]);
  useLayoutEffect(() => {
    const claim = renameExitFocusRef.current;
    renameExitFocusRef.current = null;
    if (!claim) return;
    const state = useEditorStore.getState();
    const domDocument = claim.domDocument;
    if (renamingLayerId !== null || claim.input.isConnected
      || panelRef.current !== claim.panel || layerListRef.current !== claim.list
      || document !== claim.document || state.document !== claim.document
      || layerFilterKey !== claim.filterKey || claim.panel.dataset.layerFilterKey !== claim.filterKey
      || state.documentReplacementEpoch !== claim.documentReplacementEpoch
      || domDocument !== globalThis.document || claim.input.ownerDocument !== domDocument
      || claim.panel.ownerDocument !== domDocument || claim.list.ownerDocument !== domDocument
      || claim.row.ownerDocument !== domDocument || !claim.panel.contains(claim.list)
      || !claim.list.contains(claim.row) || claim.row.dataset.layerId !== claim.layerId
      || !visibleLayerIds.includes(claim.layerId)
      || domDocument.visibilityState !== 'visible' || !domDocument.hasFocus()
      || !renameExitFocusVisible(claim.panel) || !renameExitFocusVisible(claim.row)
      || domDocument.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
    const focused = domDocument.activeElement;
    if (focused !== null && focused !== domDocument.body) return;
    claim.row.focus();
  });
  useLayerRowFocusFollow(document, activeLayerId, layerListRef);
  const selectedLayerIdSet = useMemo(() => new Set(selectedLayerIds), [selectedLayerIds]);
  const focusableLayerId = activeLayerId && visibleLayerIds.includes(activeLayerId)
    ? activeLayerId
    : visibleLayerIds.find((layerId) => selectedLayerIdSet.has(layerId))
      ?? visibleLayerIds[0]
      ?? null;
  const groupingWorkflow = useLayerGroupingWorkflow(panelRef, layerFilterKey, layerFilterActive);
  const groupSelectionReasonId = useId();
  const GroupingDialog = groupingWorkflow.presentation?.workspace;
  const namingWorkflow = useLayerNamingWorkflow(panelRef, layerFilterKey);
  const NamingWorkspace = namingWorkflow.presentation?.workspace;
  const alignmentWorkflow = useLayerAlignmentWorkflow(panelRef, layerFilterKey);
  const AlignmentWorkspace = alignmentWorkflow.presentation?.workspace;
  const styleSelectionWorkflow = useLayerStyleSelectionWorkflow(panelRef, layerFilterKey);
  const StyleSelectionWorkspace = styleSelectionWorkflow.presentation?.workspace;
  // Filtered rows include descendants even when their groups are collapsed, so
  // an absent selected ID is outside the filter rather than hidden by collapse.
  const filteredLayerIdSet = useMemo(() => new Set(layers.map((layer) => layer.id)), [layers]);
  const photographicMergeWorkflow = useLayerPhotographicMergeWorkflow(panelRef, layerFilterKey, actions, filteredLayerIdSet);
  const layerToolActive = Boolean(photographicMergeWorkflow.presentation || namingWorkflow.presentation || alignmentWorkflow.presentation
    || styleSelectionWorkflow.presentation || clippingWorkflow.presentation || maskReuseWorkflow.presentation);
  // A running tool keeps its launcher visible for focus restoration.
  useEffect(() => { if (layerToolActive) setLayerToolsOpen(true); }, [layerToolActive]);
  const PhotographicMergeWorkspace = photographicMergeWorkflow.presentation?.workspace;
  const selectedOutsideFilteredViewCount = layerFilterActive
    ? selectedLayerIds.filter((layerId) => !filteredLayerIdSet.has(layerId)).length
    : 0;
  const activeLayerHiddenByFilters = Boolean(
    activeLayer
    && layerFilterActive
    && !filteredLayerIdSet.has(activeLayer.id),
  );
  const filteredViewNotice = selectedOutsideFilteredViewCount > 0
    ? selectedLayersOutsideFilteredViewNotice(selectedOutsideFilteredViewCount)
    : activeLayerHiddenByFilters && activeLayer
      ? { message: 'Hidden by filters: ' + activeLayer.name, actionLabel: 'Reveal Active Layer' }
      : null;
  useEffect(() => {
    const documentId = document?.id ?? null;
    const previous = observedActiveLayerRef.current;

    if (previous?.documentId === documentId && previous.layerId === activeLayerId) {
      return;
    }

    observedActiveLayerRef.current = { documentId, layerId: activeLayerId };
    const keyboardSelection = keyboardSelectionRef.current === activeLayerId;
    keyboardSelectionRef.current = null;
    if (keyboardSelection) return;

    // The Move tool prevents pointerdown's default focus change, so a canvas
    // selection can leave an old row focused. Only an editable field owns its
    // viewport while the person types; filters and collapsed groups stay put.
    const focused = globalThis.document.activeElement;
    const editingInPanel = focused instanceof HTMLElement
      && panelRef.current?.contains(focused)
      && Boolean(focused.closest('input, textarea, [contenteditable="true"]'));
    if (!activeLayerId || layerFilterActive || editingInPanel) {
      return;
    }

    const row = [...(layerListRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
      .find((candidate) => candidate.dataset.layerId === activeLayerId);
    row?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (previous?.documentId !== documentId) return;
    // Selecting an adjustment shrinks the list after this effect; reveal again once its whole-row size settles.
    let frame = 0;
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (row?.isConnected && useEditorStore.getState().activeLayerId === activeLayerId) {
          row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeLayerId, document?.id, layerFilterActive]);
  // Cmd/Ctrl+[ and ] move the layer without moving focus, so the new place is said, and the row kept in sight.
  // Starts at the document on mount: a panel that opens after a move has nothing new to say.
  const announcedMoveRef = useRef<Document | null>(document);
  useEffect(() => {
    if (!document || !activeLayer || announcedMoveRef.current === document) return;
    if (!LAYER_KEY_MOVE_LABELS.has(commandPublishedForDocument(document)?.label ?? '')) return;
    announcedMoveRef.current = document;
    const siblings = document.layers.filter((layer) => layer.parentId === activeLayer.parentId);
    const text = layerMovedByKeyText({
      count: useEditorStore.getState().selectedLayerIds.length,
      groupName: findLayerById(document.layers, activeLayer.parentId)?.name ?? null,
      name: activeLayer.name,
      place: siblings.length - siblings.indexOf(activeLayer),
      total: siblings.length,
    });
    setVisibilityAnnouncement((previous) => ({ seq: previous.seq + 1, text }));
    layerListRef.current?.querySelector('.layer-row-active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeLayer, document]);
  const activeFacetFilterCount = (layerSearchResult.colorLabel === 'all' ? 0 : 1) + workflowFilterCount;
  const matchedLayerCount = layerSearchResult.matchingLayerIds.size;
  const layerFilterCount = layerFilterActive
    ? layerFilterCountMeta(matchedLayerCount, layers.length, document?.layers.length ?? 0)
    : null;
  const layerStackStatus = useMemo(
    () => document ? layerStackStatusMeta(document.layers) : null,
    [document],
  );
  const layerColorFilterCounts = useMemo((): Record<LayerColorFilter, number> => {
    const counts: Record<LayerColorFilter, number> = {
      all: document?.layers.length ?? 0,
      blue: 0,
      gray: 0,
      green: 0,
      none: 0,
      orange: 0,
      purple: 0,
      red: 0,
      yellow: 0,
    };

    for (const layer of document?.layers ?? []) {
      counts[layer.colorLabel] += 1;
    }

    return counts;
  }, [document]);
  const emptyState = layerListEmptyState({
    colorLabel: layerSearchResult.colorLabel,
    hasDocument: Boolean(document),
    query: layerSearchResult.query,
    workflowFiltersActive: workflowFilterCount > 0,
  });
  const maskCreateOptions = useMemo(
    () => layerMaskCreateOptions(activeLayer, hasSelection, document),
    [activeLayer, document, hasSelection],
  );
  const canCreateMask = maskCreateOptions.some((option) => !option.disabled);
  // Offered only when it would work: a lock on the layer or its group refuses the mask.
  const showSelectionMaskAction = activeLayer && filteredLayerIdSet.has(activeLayer.id)
    && hasSelection && canCreateLayerMask(activeLayer) && !layerMaskEditLockedReason(document, activeLayer);
  // Said while the mask is being painted, the moment it answers a question; a masked layer at rest needs no standing note.
  const paintingActiveMask = activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === activeLayer?.id;
  const showMaskBackdropHint = useMemo(
    () => Boolean(paintingActiveMask && document && activeLayer && hasVisibleLayerBelowMask(document.layers, activeLayer)),
    [activeLayer, document, paintingActiveMask],
  );
  // Why a typed opacity became another number: a quiet line, like the results of a drag.
  const [opacityNotice, setOpacityNotice] = useState<string | null>(null);
  const [maskHintFaded, setMaskHintFaded] = useState(false);
  useEffect(() => {
    setMaskHintFaded(false);
    if (!showMaskBackdropHint) return;
    const timer = window.setTimeout(() => setMaskHintFaded(true), MASK_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [showMaskBackdropHint]);
  const opacity = opacityPercent(activeLayer);
  const activeLayerCanClip = Boolean(
    document
    && activeLayer
    && (activeLayer.clipToBelow || canLayerClipToBelow(document.layers, activeLayer.id)),
  );
  const noSelectionReason = selectedLayerIds.length === 0 ? NO_LAYER_SELECTED_REASON : undefined;
  const clippingControlTooltip = !activeLayer
    ? 'Select a layer before changing clipping'
    : activeLayer.clipToBelow
      ? 'Release ' + activeLayer.name + ' from its clipping base'
      : activeLayerCanClip
      ? 'Clip ' + activeLayer.name + ' to the nearest raster or group below'
      : 'Move this layer above a raster or group in the same parent first';
  const confirmationState = { document, activeLayerId, activeEditTarget, selectedLayerIds };
  const mergeConfirmationCurrent = mergeDownLayerId !== null && layerConfirmationIsCurrent(mergeConfirmationOwnerRef.current, confirmationState);
  const pendingMergeDown = useMemo(
    () => mergeConfirmationCurrent ? layerMergeDownSummary(document, mergeDownLayerId) : null,
    [document, mergeConfirmationCurrent, mergeDownLayerId],
  );
  // The same resolution Add Layer actually uses, so the footer tooltip cannot
  // drift from where the layer lands.
  const newLayerParent = document
    ? findLayerById(document.layers, parentForNewLayer(document)) ?? null
    : null;
  const footerActionContext = { activeLayer, hasDocument: Boolean(document), newLayerParent };
  const opacityControlMeta = layerPanelHeaderControlMeta('opacity', activeLayer);
  const lockActionMeta = layerPanelLockActionMeta(activeLayer);
  const selectionCount = selectedLayerIds.length;
  const opacityControlLabel = selectionCount > 1
    ? 'Opacity for ' + selectionCount.toString() + ' selected layers'
    : opacityControlMeta.ariaLabel;
  const opacityControlTooltip = selectionCount > 1
    ? 'Set opacity for ' + selectionCount.toString() + ' selected layers'
    : opacityControlMeta.tooltip;
  const lockControlMixedText = selectionCount > 1 && activeLayer && selectedLockMixed
    ? (activeLayer.locked ? 'Unlock ' : 'Lock ') + 'all ' + selectionCount.toString() + ' selected layers (some are locked)'
    : null;
  const lockControlLabel = lockControlMixedText
    ?? (selectionCount > 1 && activeLayer
      ? (activeLayer.locked ? 'Unlock ' : 'Lock ') + selectionCount.toString() + ' selected layers'
      : lockActionMeta.ariaLabel);
  const lockControlTooltip = lockControlMixedText
    ?? (selectionCount > 1
      ? (activeLayer?.locked ? 'Unlock ' : 'Lock ') + selectionCount.toString() + ' selected layers'
      : lockActionMeta.tooltip);
  const layerSearchMeta = layerPanelSearchMeta(Boolean(document));
  const filterDisclosureMeta = layerWorkflowDisclosureMeta(
    Boolean(document),
    activeFacetFilterCount,
    layerFiltersExpanded,
  );
  const layerStackCopyMeta = layerStackSummaryCopyMeta(Boolean(document), layerFilterActive);
  const addLayerMeta = layerPanelFooterActionMeta('add-layer', footerActionContext);
  const addGroupMeta = layerPanelFooterActionMeta('add-group', footerActionContext);
  const groupSelectionRefusal = layerFilterActive ? LAYER_GROUPING_WORKFLOW_COPY.filters : activeLayer ? null : LAYER_GROUPING_WORKFLOW_COPY.noLayer;
  const addMaskFooterMeta = layerPanelFooterActionMeta('add-mask', footerActionContext);
  // A lock refuses the mask, so the button says which lock instead of offering one it cannot add.
  const addMaskLockedReason = activeLayer && !activeLayer.hasMask ? layerMaskEditLockedReason(document, activeLayer) : undefined;
  const addMaskMeta = addMaskLockedReason
    ? { ariaLabel: addMaskFooterMeta.ariaLabel + ', unavailable: ' + addMaskLockedReason, tooltip: addMaskLockedReason }
    : addMaskFooterMeta;
  const duplicateLayerMeta = selectionCount > 1
    ? {
        ariaLabel: 'Duplicate ' + selectionCount.toString() + ' selected layers',
        tooltip: 'Duplicate ' + selectionCount.toString() + ' selected layers',
      }
    : layerPanelFooterActionMeta('duplicate', footerActionContext);
  const deleteLayerMeta = selectionCount > 1
    ? {
        ariaLabel: 'Delete ' + selectionCount.toString() + ' selected layers',
        tooltip: 'Delete ' + selectionCount.toString() + ' selected layers',
      }
    : layerPanelFooterActionMeta('delete', footerActionContext);
  const adjustmentLayerItems = LAYER_ADJUSTMENT_TYPES.map((type) => ({
    label: opDisplayLabel(type),
    // The Adjust panel opens on the new adjustment and takes the keyboard.
    managesFocusOnClose: true,
    onSelect: () => { if (admitEdit()) openNewAdjustmentLayer(() => useEditorStore.getState().addAdjustmentLayer(type)); },
  }));
  // The Move… launcher appears only where there is somewhere to move.
  const showMoveControls = Boolean(activeLayer) && ((document?.layers.length ?? 0) > 1 || layerFilterActive);

  const visibleRange = (anchorId: string, endpointId: string): string[] => {
    const anchorIndex = visibleLayerIds.indexOf(anchorId);
    const endpointIndex = visibleLayerIds.indexOf(endpointId);

    if (anchorIndex < 0 || endpointIndex < 0) {
      return [endpointId];
    }

    const start = Math.min(anchorIndex, endpointIndex);
    const end = Math.max(anchorIndex, endpointIndex);
    return visibleLayerIds.slice(start, end + 1);
  };

  const promotedActiveLayerId = (removedLayerId: string, remainingIds: readonly string[]): string | undefined => {
    if (activeLayerId && activeLayerId !== removedLayerId && remainingIds.includes(activeLayerId)) {
      return activeLayerId;
    }

    const removedIndex = visibleLayerIds.indexOf(removedLayerId);
    return [...remainingIds].sort((left, right) => {
      const leftIndex = visibleLayerIds.indexOf(left);
      const rightIndex = visibleLayerIds.indexOf(right);
      const leftDistance = leftIndex < 0 || removedIndex < 0 ? Number.POSITIVE_INFINITY : Math.abs(leftIndex - removedIndex);
      const rightDistance = rightIndex < 0 || removedIndex < 0 ? Number.POSITIVE_INFINITY : Math.abs(rightIndex - removedIndex);
      return leftDistance - rightDistance || leftIndex - rightIndex;
    })[0];
  };

  const toggleLayerSelection = (layerId: string) => {
    if (!selectedLayerIdSet.has(layerId)) {
      setLayerSelection([...selectedLayerIds, layerId], layerId);
      selectionAnchorRef.current = layerId;
      focusLayerRow(layerId);
      return;
    }

    if (selectedLayerIds.length <= 1) {
      focusLayerRow(layerId);
      return;
    }

    const remainingIds = selectedLayerIds.filter((selectedId) => selectedId !== layerId);
    setLayerSelection(remainingIds, promotedActiveLayerId(layerId, remainingIds));
    selectionAnchorRef.current = layerId;
    focusLayerRow(promotedActiveLayerId(layerId, remainingIds) ?? layerId);
  };

  const selectLayerFromPointer = (layerId: string, event: MouseEvent<HTMLElement>) => {
    const toggle = event.metaKey || event.ctrlKey;

    if (event.shiftKey) {
      const anchorId = selectionAnchorRef.current && visibleLayerIds.includes(selectionAnchorRef.current)
        ? selectionAnchorRef.current
        : activeLayerId && visibleLayerIds.includes(activeLayerId)
          ? activeLayerId
          : layerId;
      const rangeIds = visibleRange(anchorId, layerId);
      const nextIds = toggle ? [...selectedLayerIds, ...rangeIds] : rangeIds;
      setLayerSelection(nextIds, layerId);
      focusLayerRow(layerId);
      return;
    }

    if (toggle) {
      toggleLayerSelection(layerId);
      return;
    }

    selectionAnchorRef.current = layerId;
    setActiveLayer(layerId);
    focusLayerRow(layerId);
  };

  const focusLayerRow = (layerId: string) => {
    window.requestAnimationFrame(() => {
      // A double-click's first press schedules this; by the frame, the second
      // press may have opened the rename field. Taking focus then would close
      // the rename and send the typed name to tool shortcuts.
      const focused = globalThis.document.activeElement;
      if (focused instanceof HTMLInputElement && focused.closest('[data-layer-id]') && layerListRef.current?.contains(focused)) return;
      const row = [...(layerListRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
        .find((candidate) => candidate.dataset.layerId === layerId);
      row?.focus();
    });
  };

  const handleLayerKeyDown = (layerId: string, event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      moveFromLayerRowCell(event);
      return;
    }

    // Plain Space too: macOS takes both Cmd+Space and Ctrl+Space before the page sees them.
    if (event.key === ' ' && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) toggleLayerSelection(layerId);
      return;
    }

    // Enter renames, as in Finder and in Photoshop's Layers panel. A held key must not commit the name it just opened.
    if (event.key === 'F2' || (event.key === 'Enter'
      && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey)) {
      const renameTarget = document?.layers.find((candidate) => candidate.id === layerId);
      if (!renameTarget) return;
      event.preventDefault();
      startRename(renameTarget);
      return;
    }

    if (
      (event.key === 'Delete' || event.key === 'Backspace')
      && !event.metaKey
      && !event.ctrlKey
      && !event.altKey
      && !event.shiftKey
    ) {
      const target = document?.layers.find((candidate) => candidate.id === layerId);
      if (!target) return;
      event.preventDefault();
      // A held key would take the next row, and the next: focus follows the stack.
      if (!event.repeat) requestDeleteLayer(target);
      return;
    }

    if (event.key === 'F10' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // macOS has no menu key and never turns this chord into a contextmenu event. Preventing the default keeps
      // Windows and Linux, which do, from opening the menu a second time.
      event.preventDefault();
      openRowMenu(event.currentTarget);
      return;
    }

    const currentIndex = visibleLayerIds.indexOf(layerId);
    const currentLayer = layers[currentIndex];
    let nextLayerId: string | undefined;

    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      nextLayerId = visibleLayerIds[Math.min(
        visibleLayerIds.length - 1,
        Math.max(0, currentIndex + direction),
      )];
    } else if (event.key === 'Home') {
      nextLayerId = visibleLayerIds[0];
    } else if (event.key === 'End') {
      nextLayerId = visibleLayerIds[visibleLayerIds.length - 1];
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (currentLayer?.type === 'group' && layerRowChildCount(layerTreeIndex, layerId) > 0
        && currentLayer.collapsed && !layerFilterActive) {
        toggleGroupCollapsed(layerId);
        return;
      }
      // The treegrid pattern: Right opens a group, then enters the row's controls. Down reaches the first child.
      focusFirstLayerRowCell(event.currentTarget);
      return;
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (
        currentLayer?.type === 'group'
        && layerRowChildCount(layerTreeIndex, layerId) > 0
        && !currentLayer.collapsed
        && !layerFilterActive
      ) {
        toggleGroupCollapsed(layerId);
        return;
      }
      nextLayerId = currentLayer?.parentId && visibleLayerIds.includes(currentLayer.parentId)
        ? currentLayer.parentId
        : undefined;
    } else {
      return;
    }

    event.preventDefault();

    if (!nextLayerId || (nextLayerId === layerId && activeLayerId === layerId)) {
      return;
    }

    initialRevealRef.current.pending = false;
    // Cmd/Ctrl moves focus alone, so Space can add layers that are not next to each other.
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key !== 'ArrowLeft') {
      focusLayerRow(nextLayerId);
      return;
    }
    keyboardSelectionRef.current = nextLayerId;
    if (event.shiftKey && (
      event.key === 'ArrowUp'
      || event.key === 'ArrowDown'
      || event.key === 'Home'
      || event.key === 'End'
    )) {
      const anchorId = selectionAnchorRef.current && visibleLayerIds.includes(selectionAnchorRef.current)
        ? selectionAnchorRef.current
        : layerId;
      selectionAnchorRef.current = anchorId;
      setLayerSelection(visibleRange(anchorId, nextLayerId), nextLayerId);
    } else {
      selectionAnchorRef.current = nextLayerId;
      setActiveLayer(nextLayerId);
    }

    focusLayerRow(nextLayerId);
  };

  const activateLayerForAction = (layerId: string, keepMaskTarget = false) => {
    // The layer menu must not move painting off the mask the person is editing.
    const before = useEditorStore.getState().activeEditTarget;
    if (selectedLayerIdSet.has(layerId)) {
      setLayerSelection(selectedLayerIds, layerId);
    } else {
      selectionAnchorRef.current = layerId;
      setActiveLayer(layerId);
    }
    if (keepMaskTarget && before?.kind === 'mask' && before.layerId === layerId) setActiveEditTarget(before);
  };

  // The empty-stack buttons unmount with the empty state; focus the row they created.
  const addFromEmptyStack = (add: () => void) => {
    const before = useEditorStore.getState().activeLayerId;
    add();
    const created = useEditorStore.getState().activeLayerId;
    if (created && created !== before) focusLayerRow(created);
  };

  const closeLayerMove = () => {
    moveOwnerRef.current = null;
    setMoveDialogOpen(false);
  };
  const changeLayerSearch = (query: string) => {
    retireLayerDrag();
    closeLayerMove();
    retireLayerRowActionFocus();
    setLayerSearch(query);
    if (!query && layerSearch) { setFindLayersRevealed(false); setRestoreFilterDisclosureFocus(true); }
  };
  const changeLayerColorFilter = (color: LayerColorFilter) => {
    retireLayerDrag();
    closeLayerMove();
    retireLayerRowActionFocus();
    setLayerColorFilter(color);
  };
  const changeLayerWorkflowFilters = (filters: WorkflowFilters) => {
    retireLayerDrag();
    closeLayerMove();
    retireLayerRowActionFocus();
    setLayerWorkflowFilters(filters);
  };
  const clearLayerFilters = () => {
    retireLayerDrag();
    closeLayerMove();
    retireLayerRowActionFocus();
    setLayerSearch('');
    setFindLayersRevealed(false);
    setLayerColorFilter('all');
    setLayerWorkflowFilters(DEFAULT_LAYER_WORKFLOW_FILTERS);
    setRestoreFilterDisclosureFocus(true);
  };

  const layerSelectionWorkspaceContext = {
    document,
    documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch,
    activeLayerId,
    activeEditTarget,
    selectedLayerIds,
  };

  useEffect(() => {
    if (!restoreFilterDisclosureFocus) {
      return;
    }

    filterDisclosureRef.current?.focus();
    setRestoreFilterDisclosureFocus(false);
  }, [restoreFilterDisclosureFocus]);

  useEffect(() => {
    if (!focusLayerSearch) return;
    layerSearchInputRef.current?.focus();
    setFocusLayerSearch(false);
  }, [focusLayerSearch]);
  const revealFindLayers = () => {
    setFindLayersRevealed(true);
    setFocusLayerSearch(true);
  };
  // Hiding clears what the tools were filtering, so nothing stays filtered out of sight; focus returns to Find Layers.
  const hideFindLayers = () => {
    clearLayerFilters();
    setFindLayersRevealed(false);
  };

  // Down goes from the search box to the list; Enter also picks the first match.
  const handleLayerSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key !== 'ArrowDown' && event.key !== 'Enter') || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const firstMatch = layerSearchResult.query ? visibleLayerIds.find((id) => layerSearchResult.matchingLayerIds.has(id)) : undefined;
    const target = event.key === 'Enter' ? firstMatch : firstMatch ?? focusableLayerId;
    if (!target) return;
    event.preventDefault();
    if (event.key === 'Enter') {
      selectionAnchorRef.current = target;
      setActiveLayer(target);
    }
    [...(layerListRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
      .find((candidate) => candidate.dataset.layerId === target)?.focus();
  };

  const handleFileListDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) {
      // Internal layer-row reorder drag: the rows and `handlePanelDragOver` own it.
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setFileDragActive(true);
  };
  const belowTheRows = (event: DragEvent<HTMLElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    const rowsEnd = layerListRef.current?.getBoundingClientRect().bottom;
    return rowsEnd !== undefined && !target?.closest('[data-layer-id]') && event.clientY >= rowsEnd;
  };
  const handlePanelDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (dataTransferHasFiles(event.dataTransfer)) return;
    if (belowTheRows(event)) overLayerListEnd(event);
    else if (!(event.target instanceof Element) || !event.target.closest('[data-layer-id]')) clearLayerDragHover();
  };
  const handlePanelDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) clearLayerDragHover();
  };
  const handlePanelDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer) && belowTheRows(event)) dropLayerListEnd(event);
  };
  // Over the button, where the pointer is; no tooltip opens during a drag.
  const dropActionWords = (action: LayerDropAction) => (dropAction === action && dragFeedback
    ? <span aria-hidden="true" className={clsx(DROP_WORDS_CLASS, 'bottom-full mb-1 max-w-[220px]', action === 'delete' ? 'right-0' : 'left-0')}>{dragFeedback}</span> : null);
  const layerDropActionProps = (action: LayerDropAction, run: (layer: Layer) => void) => ({
    className: clsx('relative inline-flex rounded transition-shadow duration-150 ease-pro motion-reduce:transition-none',
      dropAction === action && 'bg-accent-surface ring-2 ring-inset ring-accent'),
    'data-layer-drop-action': action,
    onDragOver: (event: DragEvent<HTMLElement>) => overLayerDropAction(event, action),
    onDrop: (event: DragEvent<HTMLElement>) => dropOnLayerAction(event, (sourceId) => {
      const layer = findLayerById(useEditorStore.getState().document?.layers, sourceId);
      if (layer) run(layer);
    }),
  });
  const handleFileListDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget === event.target) {
      setFileDragActive(false);
    }
  };
  const handleFileListDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) {
      // Internal layer-row reorder drop bubbles up here — the row already handled it.
      return;
    }

    event.preventDefault();
    setFileDragActive(false);

    const openableFiles = openableDroppedFiles(event.dataTransfer.files);
    const firstFile = openableFiles[0] ?? null;

    if (firstFile) {
      const opensAsDocument = isGimpshopProjectFile(firstFile) || isOpenRasterFile(firstFile) || isPhotoshopDropCandidate(firstFile);
      const mode = document && !opensAsDocument ? 'place' : 'open';
      // Ask for the handle now: drop items are emptied once this handler returns. A handle from another file
      // would make Save overwrite that file, so it is used only when items and files line up one to one.
      const files = Array.from(event.dataTransfer.files);
      const items = Array.from(event.dataTransfer.items ?? []).filter((item) => item.kind === 'file');
      const item = items.length === files.length ? items[files.indexOf(firstFile)] : undefined;
      if (item) {
        void getHandleFromDataTransferItem(item).then((handle) => (
          actions?.openFileByMode(firstFile, mode, { goToOpenTab: true }, handle?.kind === 'file' ? handle : undefined)
        ));
      } else {
        void actions?.openFileByMode(firstFile, mode);
      }
      if (openableFiles.length > 1) {
        actions?.showToast(layersPanelExtraDroppedFilesMessage(openableFiles.length, mode), 'info');
      }
    } else if (event.dataTransfer.files.length > 0) {
      actions?.showToast(nothingOpenableMessage(Array.from(event.dataTransfer.files)), 'error');
    }
  };

  const copyLayerStackSummary = () => {
    if (!document) {
      actions?.showToast('Open or create a document before copying layer stack summary.', 'error');
      return;
    }

    const summaryOptions = layerFilterActive ? {
      scope: {
        label: 'Filtered layers (' + layers.length.toString() + '/' + document.layers.length.toString() + ' rows)',
        layers,
      },
    } : undefined;
    const payload = layerStackSummaryPayload(document, summaryOptions);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy layer stack summary.'), 'error');
      });
  };

  const captureRenameExitFocus = (layerId: string | null, input?: HTMLInputElement): RenameExitFocusClaim | null => {
    retireLayerRowActionFocus();
    renameExitFocusRef.current = null;
    if (!input || !layerId || renamingLayerId !== layerId || !document) return null;
    const state = useEditorStore.getState();
    const domDocument = input.ownerDocument;
    const panel = panelRef.current;
    const list = layerListRef.current;
    const row = input.closest<HTMLElement>('[data-layer-id]');
    if (state.document !== document || domDocument.activeElement !== input
      || !input.isConnected || !panel || !list || !row
      || !panel.isConnected || !list.isConnected || !row.isConnected
      || panel.ownerDocument !== domDocument || list.ownerDocument !== domDocument
      || row.ownerDocument !== domDocument || !panel.contains(list) || !list.contains(row)
      || row.dataset.layerId !== layerId) return null;
    const claim: RenameExitFocusClaim = {
      input, row, panel, list, layerId, domDocument, document,
      documentReplacementEpoch: state.documentReplacementEpoch, filterKey: layerFilterKey,
    };
    renameExitFocusRef.current = claim;
    return claim;
  };
  const armRenameExitFocus = (claim: RenameExitFocusClaim | null) => {
    if (!claim || renameExitFocusRef.current !== claim) return;
    renameExitFocusRef.current = null;
    const state = useEditorStore.getState();
    if (!state.document || state.documentReplacementEpoch !== claim.documentReplacementEpoch
      || layerFilterKey !== claim.filterKey || claim.panel.dataset.layerFilterKey !== claim.filterKey
      || claim.input.ownerDocument !== claim.domDocument
      || claim.domDocument.activeElement !== claim.input || !claim.input.isConnected
      || panelRef.current !== claim.panel || layerListRef.current !== claim.list
      || !claim.panel.contains(claim.list) || !claim.list.contains(claim.row)
      || !claim.row.contains(claim.input) || claim.row.dataset.layerId !== claim.layerId) return;
    renameExitFocusRef.current = { ...claim, document: state.document };
  };
  const startRename = (layer: Layer) => {
    retireLayerRowActionFocus();
    renameExitFocusRef.current = null;
    renameCancelledRef.current = false;
    setRenamingLayerId(layer.id);
    renameValueRef.current = layer.name;
  };
  const cancelRename = (input?: HTMLInputElement) => {
    const claim = captureRenameExitFocus(renamingLayerId, input);
    renameCancelledRef.current = true;
    armRenameExitFocus(claim);
    setRenamingLayerId(null);
    renameValueRef.current = '';
  };
  const commitRename = (layerId: string, input?: HTMLInputElement) => {
    const claim = captureRenameExitFocus(layerId, input);
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      if (renameExitFocusRef.current === claim) renameExitFocusRef.current = null;
      return;
    }

    const layer = findLayerById(document?.layers, layerId);
    const trimmed = renameValueRef.current.trim();

    try {
      if (trimmed && trimmed !== layer?.name) {
        setLayerName(layerId, trimmed);
      }
    } catch (error) {
      if (renameExitFocusRef.current === claim) renameExitFocusRef.current = null;
      throw error;
    }

    armRenameExitFocus(claim);
    setRenamingLayerId(null);
    renameValueRef.current = '';
  };
  // A double-click on a layer name belongs to the name it started on. The first
  // press selects that layer, and selecting can reflow the dock under a still
  // pointer (a taller Inspector, the active row
  // scrolled into view), so the second press may land on another row or on the
  // footer's Delete button, and the native dblclick never reaches the name.
  // The name records its press; a second press at the same spot within the
  // double-click window starts rename on that layer instead and swallows the
  // rest of the gesture. Rows that do not reflow still get `onDoubleClick`.
  // A live text layer's T thumbnail does the same, and opens the text instead.
  const namePressRef = useRef<{ at: number; layerId: string; opens: 'rename' | 'text'; x: number; y: number } | null>(null);
  const editTextLayer = (layerId: string) => {
    const state = useEditorStore.getState();
    if (!findLayerById(state.document?.layers, layerId)?.text || !admitEdit()) return;
    // The first press schedules focus for the row; it must not leave the text editor.
    retireLayerRowActionFocus();
    if (state.activeLayerId !== layerId) activateLayerForAction(layerId);
    const current = useEditorStore.getState().document;
    const layer = findLayerById(current?.layers, layerId);
    if (!current || !layer) return;
    if (layerHasLockedAncestry(current, layer)) actions?.showToast(lockedTextLayerEditRefusalMessage(layer.name, !layer.locked), 'info');
    else if (!layerHasVisibleAncestry(current, layer)) actions?.showToast(hiddenTextLayerEditRefusalMessage(layer.name), 'info');
    else if (!actions?.editActiveTextOnCanvas?.(current.id, layerId)) actions?.showToast(textPlacementCopy.finishCurrentEdit, 'info');
  };
  const editTextLayerRef = useRef(editTextLayer);
  editTextLayerRef.current = editTextLayer;
  const startRenameByIdRef = useRef<(layerId: string) => void>(() => undefined);
  startRenameByIdRef.current = (layerId: string) => {
    const layer = findLayerById(useEditorStore.getState().document?.layers, layerId);
    if (layer) startRename(layer);
  };
  useEffect(() => {
    let swallowUntil = 0;
    const onPointerDown = (event: PointerEvent) => {
      const press = namePressRef.current;
      namePressRef.current = null;
      if (!press || event.button !== 0 || performance.now() - press.at > NAME_DOUBLE_PRESS_MS
        || Math.abs((event.clientX || 0) - press.x) > NAME_DOUBLE_PRESS_SLOP_PX
        || Math.abs((event.clientY || 0) - press.y) > NAME_DOUBLE_PRESS_SLOP_PX) return;
      event.preventDefault();
      event.stopPropagation();
      swallowUntil = performance.now() + NAME_DOUBLE_PRESS_MS;
      if (press.opens === 'text') editTextLayerRef.current(press.layerId);
      else startRenameByIdRef.current(press.layerId);
    };
    const swallow = (event: Event) => {
      if (swallowUntil === 0) return;
      if (performance.now() > swallowUntil) { swallowUntil = 0; return; }
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'dblclick') swallowUntil = 0;
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick'] as const) window.addEventListener(type, swallow, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      for (const type of ['mousedown', 'mouseup', 'click', 'dblclick'] as const) window.removeEventListener(type, swallow, true);
    };
  }, []);
  // The row a confirmation was opened from may be gone when it closes; the keyboard then stays in the panel.
  const layerListSeat = () => layerListRef.current?.querySelector<HTMLElement>('[data-layer-id][tabindex="0"]')
    ?? panelRef.current?.querySelector<HTMLElement>('[data-layer-empty-action]') ?? null;
  const closeMergeConfirmation = () => {
    mergeConfirmationOwnerRef.current = null;
    setMergeDownLayerId(null);
  };
  const requestLayerMove = () => {
    if (layerFilterActive) return;
    closeMergeConfirmation();
    closeLayerMaskReview();
    moveOwnerRef.current = captureLayerMoveOwner();
    moveNoticeWitnessRef.current = null;
    setMoveNotice(null);
    const shouldOpen = moveOwnerRef.current !== null;
    if (shouldOpen) {
      rememberDialogOpener(moveLauncherRef.current);
      moveDialogOpenRef.current = true;
      moveLauncherTooltipQuietRef.current = true;
      setMoveLauncherTooltipOpen(false);
    }
    setMoveDialogOpen(shouldOpen);
  };
  const confirmLayerMove = (targetId: string, position: LayerDropPosition) => {
    const owner = moveOwnerRef.current;
    closeLayerMove();
    const notice = !owner || layerFilterActive ? LAYER_MOVE_COPY.retired
      : performLayerMove(owner, targetId, position, reorderLayer);
    moveNoticeWitnessRef.current = captureLayerMoveNoticeWitness(useEditorStore.getState());
    setMoveNotice(notice);
  };
  // Asks nothing: a delete is always the newest History step, which trimming never drops, so one Undo brings it back.
  const requestDeleteLayer = (layer: Layer) => {
    if (!admitEdit()) return;
    activateLayerForAction(layer.id);
    closeLayerMaskReview();
    closeMergeConfirmation();
    const before = useEditorStore.getState();
    if (before.document?.activeLayerId !== layer.id) return;
    const picked = normalizeLayerOperationIds(before.document, before.selectedLayerIds, 'structural').length;
    deleteActiveLayer();
    const left = useEditorStore.getState().document?.layers.length ?? 0;
    showDocumentEditSuccess(actions?.showToast, layersDeletedText(layer.name, picked, before.document.layers.length - left), before);
  };
  const requestMaskReview = (layer: Layer, operation: 'apply' | 'delete') => {
    activateLayerForAction(layer.id);
    closeMergeConfirmation();
    const panel = panelRef.current;
    const row = [...(layerListRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
      .find((entry) => entry.dataset.layerId === layer.id && entry.isConnected);
    requestLayerMaskReview(operation, layer.id, {
      opener: row ? new WeakRef(row) : null, panel: panel ? new WeakRef(panel) : null,
      query: panel?.getAttribute('data-layer-search-query') ?? null,
      color: panel?.getAttribute('data-layer-color-filter') ?? null,
      filterKey: panel?.getAttribute('data-layer-filter-key') ?? null,
    }, actions?.showToast);
  };
  const requestMergeDown = (layer: Layer) => {
    activateLayerForAction(layer.id);
    closeLayerMaskReview();

    if (!layerMergeDownSummary(document, layer.id)) {
      closeMergeConfirmation();
      actions?.mergeDown();
      return;
    }

    mergeConfirmationOwnerRef.current = layerConfirmationOwnerFor(layer.id);
    setMergeDownLayerId(mergeConfirmationOwnerRef.current ? layer.id : null);
  };
  const confirmMergeDown = () => {
    if (!pendingMergeDown || !layerConfirmationIsCurrent(mergeConfirmationOwnerRef.current, useEditorStore.getState())) {
      closeMergeConfirmation();
      return;
    }

    actions?.mergeDown();
    closeMergeConfirmation();
  };

  const copyTextLayer = (layer: Layer, format: TextLayerClipboardFormat) => {
    if (!layer.text) {
      actions?.showToast('Select an editable text layer first.', 'error');
      return;
    }

    const payload = textLayerClipboardPayload(format, layer.text, layer.name, layer.size.w, layer.size.h);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  };

  const copyLayerHandoff = (layer: Layer, format: LayerClipboardFormat) => {
    const payload = layerClipboardPayload(format, layer);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  };

  const fitLayerInView = (layer: Layer) => {
    if (layer.type === 'group') {
      return;
    }

    const state = useEditorStore.getState();
    const currentDocument = state.document;
    if (!currentDocument) {
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      layerContentBounds(layer),
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
    );
    if (nextViewport) {
      state.setViewport(nextViewport);
    }
  };

  /**
   * Says what a visibility press produced, from the press itself.
   *
   * Deliberately not an effect over `layer.visible`: an Option-click solo flips
   * many layers and a batch toggle flips the whole selection, so an effect would
   * fire once per changed row and the region would carry a pile-up instead of an
   * answer. `layer` is the row as it stood before the press.
   */
  const announceVisibility = (layer: Layer) => {
    const text = layerVisibilityAnnouncement(layer, {
      blockedByGroupName: layerRowBlockingAncestorName(layerTreeIndex, layer.id),
      // The eye's own label batches on exactly this condition, and the store
      // fans out on exactly this condition, so the sentence cannot claim a
      // fan-out on a row that sits outside the selection.
      selectedLayerCount: selectedLayerIdSet.has(layer.id) ? selectionCount : 1,
    });

    setVisibilityAnnouncement((previous) => ({ seq: previous.seq + 1, text }));
  };

  const announceVisibilityResult = (text: string) => {
    setVisibilityAnnouncement((previous) => ({ seq: previous.seq + 1, text }));
  };

  const runContextAction = (layer: Layer, action: string) => {
    const layerAnchorTarget = layerAnchorFromAction(action);
    const changesLayer = layer.id !== useEditorStore.getState().activeLayerId;
    if ((changesLayer || layerAnchorTarget || CONTEXT_PLACEMENT_AND_TEXT_EDITS.has(action)) && !admitEdit()) return;

    retireLayerRowActionFocus();
    activateLayerForAction(layer.id, true);

    if (action === 'rename') startRename(layer);
    if (action === 'duplicate') duplicateActiveLayer();
    if (action === 'copy-pixels') void actions?.copyCompositeToClipboard(undefined, 'active-layer');
    if (action === 'merge-down') requestMergeDown(layer);
    if (action === 'merge-layers') actions?.mergeLayers('selected');
    if (action === 'merge-visible') actions?.mergeLayers('visible');
    if (action === 'stamp-visible') actions?.stampVisible();
    if (action === 'delete') {
      requestDeleteLayer(layer);
      // The menu belonged to the row that just went, so nothing else hands the keyboard back.
      const next = useEditorStore.getState().activeLayerId;
      if (next && next !== layer.id) focusLayerRow(next);
    }
    if (action === 'lock') setLayerLocked(layer.id, !layer.locked);
    if (action === 'visibility') {
      setLayerVisibility(layer.id, !layer.visible);
      announceVisibility(layer);
    }
    if (action === 'solo') {
      isolateLayerVisibility(layer.id);
      setSoloPressedId(layer.id);
      announceVisibilityResult(layer.name + ' shown alone.');
    }
    if (action === 'show-all') {
      showAllLayers();
      announceVisibilityResult('All layers shown.');
    }
    if (action === 'clipping-toggle') setLayerClipToBelow(layer.id, !layer.clipToBelow);
    if (action === 'adjustment-scope-backdrop') setAdjustmentScope(layer.id, 'backdrop');
    if (action === 'adjustment-scope-group') setAdjustmentScope(layer.id, 'group');
    if (action === 'adjustment-scope-clipping-base') setAdjustmentScope(layer.id, 'clipping-base');
    if (action === 'rasterize-text') rasterizeTextLayer(layer.id);
    if (action === 'rasterize-vector') rasterizeVectorLayer(layer.id);
    if (action === 'vector-to-selection') vectorLayerToSelection(layer.id);
    if (action === 'text-to-selection') textLayerToSelection(layer.id);
    if (action === 'text-to-selection-add') textLayerToSelection(layer.id, 'add');
    if (action === 'text-to-selection-subtract') textLayerToSelection(layer.id, 'subtract');
    if (action === 'text-to-selection-intersect') textLayerToSelection(layer.id, 'intersect');
    if (action === 'layer-bounds-selection') layerBoundsToSelection(layer.id);
    if (action === 'layer-bounds-selection-add') layerBoundsToSelection(layer.id, 'add');
    if (action === 'layer-bounds-selection-subtract') layerBoundsToSelection(layer.id, 'subtract');
    if (action === 'layer-bounds-selection-intersect') layerBoundsToSelection(layer.id, 'intersect');
    if (action === 'fit-layer-view') fitLayerInView(layer);
    if (action === 'fit-layer-canvas') fitLayerToBounds(layer.id);
    if (action === 'fit-layer-selection') fitLayerToBounds(layer.id, 'selection');
    if (action === 'fill-layer-canvas') fillLayerToBounds(layer.id);
    if (action === 'fill-layer-selection') fillLayerToBounds(layer.id, 'selection');
    if (action === 'crop-layer-canvas') cropLayerToBounds(layer.id);
    if (action === 'crop-layer-selection') cropLayerToBounds(layer.id, 'selection');
    if (action === 'copy-layer-css') copyLayerHandoff(layer, 'css');
    if (action === 'copy-layer-html') copyLayerHandoff(layer, 'html');
    if (action === 'copy-layer-html-css') copyLayerHandoff(layer, 'html-css');
    if (action === 'center-layer-canvas') centerLayer(layer.id);
    if (layerAnchorTarget) snapLayerToAnchor(layer.id, layerAnchorTarget.anchor, layerAnchorTarget.target);
    if (action === 'reset-layer-transform') resetLayerTransform(layer.id);
    if (action === 'rotate-layer-90-ccw') rotateLayerOrSet(layer.id, -90);
    if (action === 'rotate-layer-90-cw') rotateLayerOrSet(layer.id, 90);
    if (action === 'flip-layer-horizontal') flipLayerOrSet(layer.id, 'horizontal');
    if (action === 'flip-layer-vertical') flipLayerOrSet(layer.id, 'vertical');
    if (action === 'center-layer-selection') centerLayer(layer.id, 'selection');
    if (action === 'center-text') centerTextLayer(layer.id);
    if (action === 'fit-text-canvas') fitTextLayerToWidth(layer.id);
    if (action === 'fit-text-bounds') fitTextLayerToBounds(layer.id);
    if (action === 'copy-text-content') copyTextLayer(layer, 'text');
    if (action === 'copy-text-css') copyTextLayer(layer, 'css');
    if (action === 'copy-text-html') copyTextLayer(layer, 'html');
    if (action === 'copy-text-html-css') copyTextLayer(layer, 'html-css');
    if (action === 'copy-text-svg') copyTextLayer(layer, 'svg');
    const colorLabel = layerColorFromAction(action);
    if (colorLabel) setLayerColorLabel(layer.id, colorLabel);
    if (action === 'mask-white') addLayerMask('white');
    if (action === 'mask-black') addLayerMask('black');
    if (action === 'mask-selection') addLayerMask('selection');
    if (action === 'mask-selection-inverted') addLayerMask('selection-inverted');
    const maskState = useEditorStore.getState();
    const reportMaskSelectionResult = (result: Awaited<ReturnType<typeof maskState.selectFromActiveLayerMask>>) => {
      if (result === 'empty') {
        actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
      } else if (result !== 'applied' && result !== 'superseded') {
        actions?.showToast(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error');
      }
    };
    if (action === 'mask-select-replace') void maskState.selectFromActiveLayerMask(undefined, undefined, layer.id).then(reportMaskSelectionResult);
    if (action === 'mask-select-add') void maskState.selectFromActiveLayerMask('add', undefined, layer.id).then(reportMaskSelectionResult);
    if (action === 'mask-select-subtract') void maskState.selectFromActiveLayerMask('subtract', undefined, layer.id).then(reportMaskSelectionResult);
    if (action === 'mask-select-intersect') void maskState.selectFromActiveLayerMask('intersect', undefined, layer.id).then(reportMaskSelectionResult);
    if (action === 'mask-copy') maskState.copyLayerMaskToClipboard(layer.id);
    if (action === 'mask-paste') maskState.pasteLayerMask(layer.id);
    if (action === 'mask-copy-to') openMaskCommand('copyTo', layer.id);
    if (action === 'mask-feather' || action === 'mask-density') openMaskCommand(action === 'mask-feather' ? 'feather' : 'density', layer.id);
    if (action === 'mask-refine') actions?.openSelectionRefinement('feather');
    if (action === 'mask-invert') maskState.setLayerMaskProperties(layer.id, { inverted: !layer.maskProperties?.inverted });
    if (action === 'mask-link') maskState.toggleLayerMaskLinked(layer.id);
    if ((action === 'mask-alone' || action === 'mask-overlay') && maskState.document) useMaskViewStore.getState().toggle(maskState.document.id, layer.id, action === 'mask-alone' ? 'alone' : 'overlay');
    if (action === 'mask-toggle') toggleLayerMaskEnabled(layer.id);
    if (action === 'mask-apply') requestMaskReview(layer, 'apply');
    if (action === 'mask-delete') requestMaskReview(layer, 'delete');
    if (action === 'style-add-soft-shadow') { maskState.applyLayerStylePreset('soft-shadow'); revealLayerStyles(layer.id); }
    if (action === 'style-add-stroke') { maskState.addLayerStyle('stroke'); revealLayerStyles(layer.id); }
    if (action === 'style-visibility') maskState.setLayerStylesEnabled(layer.id, !layer.styles.every((style) => style.enabled));
    if (action === 'style-copy') maskState.copyLayerStyles(layer.id);
    // Paste and Clear follow the batch the row belongs to, like the menu labels say.
    if (action === 'style-paste') maskState.pasteLayerStyles(layerStyleMenuTargets(layer.id, maskState.selectedLayerIds));
    if (action === 'style-clear') maskState.clearLayerStyles(layerStyleMenuTargets(layer.id, maskState.selectedLayerIds));
    if (action === 'group') groupActiveLayer();
    if (action === 'ungroup') {
      const panel = panelRef.current, filters = filterDisclosureRef.current;
      const row = [...(layerListRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
        .find((entry) => entry.dataset.layerId === layer.id && entry.isConnected);
      rememberDialogOpener(row ?? null);
      requestLayerUngroupReview(layer.id, panel && filters ? { panel: new WeakRef(panel), filters: new WeakRef(filters),
        query: panel.getAttribute('data-layer-search-query'), color: panel.getAttribute('data-layer-color-filter'),
        filterKey: panel.getAttribute('data-layer-filter-key') } : null);
    }
    if (action === 'collapse-all-groups') setAllGroupsCollapsed(true);
    if (action === 'expand-all-groups') setAllGroupsCollapsed(false);
    if (action === 'group-pass-through') setLayerBlendMode(layer.id, 'pass-through', false);
    if (action === 'group-normal') setLayerBlendMode(layer.id, 'normal', false);
  };

  const findButton = (
    <Tooltip content={findToolsShown ? LAYER_FIND_TOOLS_COPY.hideTooltip : LAYER_FIND_TOOLS_COPY.revealTooltip}
      shortcut={tooltipShortcut(LAYER_FIND_TOOLS_SHORTCUT, !findToolsShown)} side="bottom">
      <button
        aria-expanded={findToolsShown}
        aria-label={findToolsShown ? LAYER_FIND_TOOLS_COPY.hide : LAYER_FIND_TOOLS_COPY.reveal}
        className={BUTTON_ICON}
        data-layer-find-tools={findToolsShown ? 'hide' : 'reveal'}
        onClick={() => { if (findToolsShown) hideFindLayers(); else revealFindLayers(); }}
        ref={findToolsShown ? undefined : filterDisclosureRef}
        type="button"
      >
        <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      </button>
    </Tooltip>
  );

  const headerButtons = <>{findButton}</>;

  // One identity for the panel's life, so a memoised row skips every layer
  // action that does not change its own props (see LayerRow).
  const rowHandlers = useStableHandlers({
    onContextAction: runContextAction,
    onContextOpen: (layer: Layer) => {
      retireLayerRowActionFocus();
      if (layer.id !== useEditorStore.getState().activeLayerId && canvasDraftIsOpen()) return;
      activateLayerForAction(layer.id, true);
    },
    onDragEnd: () => retireLayerDrag(),
    onDragOver: (layer: Layer, event: DragEvent<HTMLElement>) => {
      if (event.dataTransfer.types.includes('application/x-gimpshop-mask')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; return; }
      overLayerDrag(event, layer);
    },
    onDragStart: (layer: Layer, event: DragEvent<HTMLElement>) => {
      if (eyeSwipeHolding()) { event.preventDefault(); return; }
      setClipLine(null);
      retireLayerRowActionFocus();
      startLayerDrag(event, layer.id);
    },
    onDrop: (layer: Layer, event: DragEvent<HTMLElement>) => {
      const sourceId = event.dataTransfer.getData('application/x-gimpshop-mask');
      if (sourceId) { event.preventDefault(); event.stopPropagation(); useEditorStore.getState().copyLayerMask(sourceId, layer.id); return; }
      dropLayerDrag(event, layer);
    },
    onKeyDown: (layer: Layer, event: KeyboardEvent<HTMLDivElement>) => handleLayerKeyDown(layer.id, event),
    onRenameCommit: (layerId: string) => commitRename(layerId),
    onRenameKeyDown: (layer: Layer, event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        commitRename(layer.id, event.currentTarget);
      }

      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const next = layers[visibleLayerIds.indexOf(layer.id) + (event.shiftKey ? -1 : 1)];
        commitRename(layer.id, next ? undefined : event.currentTarget);
        if (next) startRename(next);
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelRename(event.currentTarget);
      }
    },
    onDeleteRequest: (layer: Layer) => {
      if (!admitEdit()) return;
      requestDeleteLayer(layer);
    },
    onRenameStart: (layer: Layer) => startRename(layer),
    onNamePointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => {
      // Shift/Cmd/Ctrl presses extend the selection; they never start a rename.
      namePressRef.current = event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey ? null
        : { at: performance.now(), layerId: layer.id, opens: 'rename', x: event.clientX || 0, y: event.clientY || 0 };
    },
    onThumbnailPointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => {
      // Cmd/Ctrl presses load the layer as a selection; they never open the text.
      namePressRef.current = !layer.text || event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey ? null
        : { at: performance.now(), layerId: layer.id, opens: 'text', x: event.clientX || 0, y: event.clientY || 0 };
    },
    onThumbnailDoubleClick: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => {
      if (layer.text && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) editTextLayer(layer.id);
    },
    onRenameValueChange: (value: string) => { renameValueRef.current = value; },
    onSelect: (layer: Layer, event: MouseEvent<HTMLElement>) => { useMaskViewStore.getState().clear(); selectLayerFromPointer(layer.id, event); },
    onSelectPixels: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => {
      if (event.ctrlKey || event.metaKey) {
        // A non-raster row resolves to 'no-layer' and says so rather than doing nothing.
        const combineMode: SelectionCombineMode = event.shiftKey && event.altKey ? 'intersect' : event.altKey ? 'subtract' : event.shiftKey ? 'add' : 'replace';
        void useEditorStore.getState().alphaToSelection(layer.id, combineMode).then((result) => {
          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.alphaEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.alphaUnavailable, 'error');
          }
        });
        return;
      }
      useMaskViewStore.getState().clear();
      activateLayerForAction(layer.id);
    },
    onSelectMask: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => {
      if (event.ctrlKey || event.metaKey) {
        const combineMode: SelectionCombineMode = event.shiftKey && event.altKey ? 'intersect' : event.altKey ? 'subtract' : event.shiftKey ? 'add' : 'replace';
        void useEditorStore.getState().selectFromActiveLayerMask(combineMode, undefined, layer.id).then((result) => {
          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error');
          }
        });
        return;
      }
      activateLayerForAction(layer.id);
      const maskView = useMaskViewStore.getState();
      if (event.altKey && document) maskView.toggle(document.id, layer.id, 'alone');
      // Strokes now go to this mask, so another layer's mask must not stay on the canvas.
      else if (maskView.layerId !== layer.id) maskView.clear();
      setActiveEditTarget({ kind: 'mask', layerId: layer.id });
    },
    onToggleMaskEnabled: (layer: Layer, button: HTMLButtonElement) => runLayerRowAction(button, layer.id, 'mask-toggle', () => toggleLayerMaskEnabled(layer.id)),
    onToggleLock: (layer: Layer, button: HTMLButtonElement) => runLayerRowAction(button, layer.id, layer.locked ? 'unlock' : 'lock', () => setLayerLocked(layer.id, !layer.locked, false)),
    onToggleMaskLinked: (layer: Layer) => { if (admitEdit()) useEditorStore.getState().toggleLayerMaskLinked(layer.id); },
    onToggleCollapse: (layer: Layer, all: boolean) => { if (all) setAllGroupsCollapsed(!layer.collapsed); else toggleGroupCollapsed(layer.id); },
    onEyePointerDown: (layer: Layer, event: ReactPointerEvent<HTMLButtonElement>) => startEyeSwipe(layer.id, !layer.visible, event),
    onToggleVisibility: (layer: Layer, solo: boolean, button: HTMLButtonElement) => {
      if (solo) {
        runLayerRowAction(button, layer.id, 'visibility-solo', () => isolateLayerVisibility(layer.id));
        setSoloPressedId(layer.id);
        announceVisibilityResult(layer.id === soloedLayerId ? 'Other layers shown again.' : layer.name + ' shown alone.');
        return;
      }

      runLayerRowAction(button, layer.id, layer.visible ? 'visibility-hide' : 'visibility-show', () => setLayerVisibility(layer.id, !layer.visible));
      announceVisibility(layer);
    },
  });
  // What only an open context menu reads. Rows do not subscribe to it, so a
  // document or selection change reaches the menus that are open, not every row.
  const rowMenuContext = useMemo<LayerRowMenuContextValue | null>(() => (document ? {
    document, hasSelection, onContextAction: rowHandlers.onContextAction, selectedLayerCount: selectionCount, selectedLayerIds: selectedLayerIdSet,
  } : null), [document, hasSelection, rowHandlers, selectionCount, selectedLayerIdSet]);

  const hoverText = dragFeedback || clipLine?.text || '';
  // Said, not drawn: the plate at the line, or the row itself, already shows it.
  const spokenOnly = Boolean(hoverText) || moveNotice === LAYER_MOVE_COPY.applied || moveNotice === LAYER_DRAG_COPY.cancelled || moveNotice === LAYER_DRAG_COPY.duplicated;
  const quietNotice = !spokenOnly && moveNotice !== null && moveNotice === opacityNotice;
  const maskHint = !hoverText && showMaskBackdropHint && (!moveNotice || ((quietNotice || spokenOnly) && moveNoticeFaded));
  const showTopStripAdjustmentScope = activeLayer?.type === 'adjustment' && selectedLayerIds.length === 1;

  return (
    <div className={clsx('relative flex h-full min-h-0 flex-col gap-1 p-2', (findToolsShown || layerToolsOpen || layerToolActive) && 'overflow-y-auto overscroll-contain')} data-testid="drive-layers-panel" data-layer-search-query={layerSearch} data-layer-color-filter={layerColorFilter} data-layer-filter-key={layerFilterKey}
      onDragLeave={handlePanelDragLeave} onDragOver={handlePanelDragOver} onDrop={handlePanelDrop} ref={panelRef}>
      {/* `shrink-0`: a short panel body scrolls to this strip; the column must not crush it to a rule. */}
      <div className="relative shrink-0" data-selected-layer-strip="true">
        <div className={clsx('grid items-center gap-2', headerActions ? 'grid-cols-[minmax(0,1fr)_104px]' : 'grid-cols-[minmax(0,1fr)_auto_auto]')}>
          {showTopStripAdjustmentScope ? (
            <div className="min-w-0" data-layer-adjustment-scope-control="true">
              <Select
                className="w-full"
                label={'Adjustment scope for ' + activeLayer.name}
                onChange={(value) => setAdjustmentScope(activeLayer.id, value as AdjustmentScope)}
                options={adjustmentScopeOptions}
                tooltip="Choose which layers this adjustment changes"
                value={activeLayer.adjustmentScope}
              />
            </div>
          ) : (
            // The note sits beside the menu it explains; pinned to the strip's corner it covered the opacity value.
            <div className="flex min-w-0 items-center gap-1">
              <div className="min-w-0 flex-1">
                <LayerBlendModeControl document={document} activeLayer={activeLayer}
                  selectedLayerIds={selectedLayerIds} filterKey={layerFilterKey} />
              </div>
              <LayerBlendModeExplanation layer={activeLayer} />
            </div>
          )}
          {/* Own row without headerActions: explicit row keeps DOM (focus) order while Find and More share row one. */}
          <div className={headerActions ? 'contents' : 'col-span-full row-start-2 min-w-0'}>
            <LayerOpacityControl onNotice={(text) => { setOpacityNotice(text); publishLayerDragNotice(text); }} layerId={activeLayer?.id ?? null} value={opacity} mixed={selectedOpacityMixed}
              label={opacityControlLabel} tooltip={opacityControlTooltip} />
          </div>
          {headerActions ? null : headerButtons}
        </div>

        <LayerOpacityRecovery />
      </div>

      {headerActions ? createPortal(headerButtons, headerActions) : null}
      <div className={clsx('shrink-0 flex-col gap-1 rounded bg-panel-raised p-2', !findToolsShown ? 'hidden' : 'flex')}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); hideFindLayers(); } }}
        data-layer-find-surface="true" hidden={!findToolsShown}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <SearchInput clearLabel="Clear layer search" countLabel={layerFilterCount?.label} countTooltip={layerFilterCount?.tooltip}
          disabled={!document} disabledLabel={layerSearchMeta.ariaLabel} disabledTooltip={layerSearchMeta.tooltip}
          inputRef={layerSearchInputRef} label={layerSearchMeta.ariaLabel} onChange={changeLayerSearch}
          onClear={() => changeLayerSearch('')} onKeyDown={handleLayerSearchKeyDown} placeholder="Search layers" value={layerSearch} />
      </div>
      {findToolsShown ? <div className="flex h-7 items-center gap-1 rounded bg-control-fill px-1">
        {layerStackStatus ? (
          <Tooltip content={layerStackStatus.tooltip} side="bottom">
            {/* Every chip below is aria-hidden, so without a role that permits naming
                this Tab stop announced nothing: a roleless div is role=generic, where
                ARIA 1.2 prohibits aria-label and the browser discards it. */}
            <div
              aria-label={layerStackStatus.ariaLabel}
              // `h-6`, because this row is `h-7 items-center`: without a height of
              // its own the group collapsed to its 15px content and measured
              // 118x15 on a fine pointer, under the 24px WCAG 2.2 SC 2.5.8 floor,
              // with a 13px dead band above and below where the press lands on the
              // container instead. It already declares `items-center`, so the
              // chips do not move. Same fix as Panel.tsx's section header.
              className="focus-ring flex h-6 min-w-0 items-center gap-1 px-0.5 text-[11px] text-secondary"
              role="group"
              tabIndex={0}
            >
              {layerStackStatus.chips.map((chip) => {
                const Icon = layerStackStatusIcons[chip.id];

                return (
                  <div
                    aria-hidden="true"
                    className="flex min-w-0 items-center gap-1 rounded"
                    key={chip.id}
                  >
                    <Icon aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
                    <span className="numeric text-primary">{chip.value}</span>
                  </div>
                );
              })}
            </div>
          </Tooltip>
        ) : null}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
        <button
          aria-controls={layerFiltersExpanded ? 'layer-label-filters' : undefined}
          aria-expanded={layerFiltersExpanded}
          aria-label={filterDisclosureMeta.ariaLabel}
          className={clsx(
            // 102x15 on a fine pointer before `h-6` (round 7, G14): see the
            // stack-status group above for why the `h-7 items-center` row alone
            // does not give either control a target height.
            'btn btn-ghost focus-ring mo-press inline-flex h-6 min-w-0 flex-1 items-center gap-1 rounded px-1 text-[11px] text-secondary font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary',
            activeFacetFilterCount > 0 && 'bg-accent-surface-strong text-primary',
          )}
          disabled={!document}
          onClick={() => setLayerFiltersExpanded((expanded) => !expanded)}
          ref={filterDisclosureRef}
          type="button"
        >
          <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{filterDisclosureMeta.label}</span>
          <ChevronDown aria-hidden="true" className={clsx('ml-auto h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-pro', layerFiltersExpanded && 'rotate-180')} />
        </button>
        {layerFilterActive ? <TooltipIconButton
          className="h-6 w-6"
          label={LAYER_WORKFLOW_FILTER_COPY.clear}
          onClick={clearLayerFilters}
          side="bottom"
          size="sm"
          tooltip={LAYER_WORKFLOW_FILTER_COPY.clear}
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton> : null}
      </div> : null}

      {filteredViewNotice ? (
        <div
          className="flex items-center justify-between gap-2 rounded bg-warn-surface px-2 py-1 text-[11px] text-secondary"
          role="status"
        >
          <span className="min-w-0 leading-4">{filteredViewNotice.message}</span>
          <button
            className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 shrink-0 rounded px-2.5 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            onClick={clearLayerFilters}
            type="button"
          >
            {filteredViewNotice.actionLabel}
          </button>
        </div>
      ) : null}

      {/*
        Gated on the document the disclosure at the top of this block is already
        gated on. The chips used to render disabled with their reason in a
        tooltip a disabled button can never show; there is now no disabled child
        and no dead tooltip, and the block is simply absent when it would have
        nothing to filter.
      */}
      {findToolsShown && layerFiltersExpanded && document ? (
        <div aria-label={LAYER_WORKFLOW_FILTER_COPY.group} className="space-y-2 rounded bg-control-fill p-2" id="layer-label-filters" role="group">
          <LayerWorkflowFilters value={layerWorkflowFilters} onChange={changeLayerWorkflowFilters} />
          <div
            aria-label="Layer label filters"
            className="flex min-h-8 flex-wrap items-center gap-1 rounded p-1"
            role="group"
          >
            {layerColorFilterOptions.map((option) => {
              const active = layerColorFilter === option.value;
              const meta = layerColorFilterOptionMeta(option.value, layerColorFilterCounts[option.value], active);

              return (
                <Tooltip content={meta.tooltip} key={option.value} side="bottom">
                  <button
                    aria-label={meta.ariaLabel}
                    aria-pressed={active}
                    className={clsx(
                      'btn focus-ring mo-press grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro',
                      active ? 'bg-active ring-1 ring-inset ring-accent' : 'btn-quiet bg-button-fill hover:bg-button-fill-hover',
                    )}
                    onClick={() => {
                      changeLayerColorFilter(option.value);
                      setLayerFiltersExpanded(true);
                    }}
                    type="button"
                  >
                    {option.value === 'all' ? (
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-3.5 rounded-sm"
                        style={{ background: 'conic-gradient(#ef4444, #f97316, #eab308, #22c55e, #3b82f6, #a855f7, #ef4444)' }}
                      />
                    ) : option.color ? (
                      <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: option.color }} />
                    ) : (
                      <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm border border-dashed border-muted" />
                    )}
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>
      ) : null}

      {document ? (
        <LayerSelectionWorkspace
          context={{ ...layerSelectionWorkspaceContext, document }}
          displayedLayerIds={filteredLayerIdSet}
          filterActive={layerFilterActive}
          filterKey={layerFilterKey}
          key={document.id + ':' + layerSelectionWorkspaceContext.documentReplacementEpoch.toString()}
          matchingLayerIds={layerSearchResult.matchingLayerIds}
          setLayerSelection={setLayerSelection}
          showMatches={findToolsShown}
          onReviewControlRemoved={() => setRestoreFilterDisclosureFocus(true)}
        />
      ) : null}
      </div>

      <ScrollArea.Root
        className={clsx(
          'relative min-h-10 flex-1 overflow-hidden rounded border transition-colors duration-150 ease-pro',
          fileDragActive ? 'border-accent bg-accent-surface' : 'border-transparent',
        )}
        onDragLeave={handleFileListDragLeave}
        onDragOver={handleFileListDragOver}
        onDrop={handleFileListDrop}
        type="auto"
      >
        <ScrollArea.Viewport
          className="h-full w-full overscroll-contain [&>div]:!block [&>div]:w-full"
          data-layer-list-scroll="true"
          ref={layerScrollRef}
        >
        {fileDragActive ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded border border-dashed border-accent bg-accent-veil text-center text-[11px] font-medium text-primary"
          >
            {document ? FILE_DROP_OVERLAY_LABELS.place : FILE_DROP_OVERLAY_LABELS.open}
          </div>
        ) : null}
        {/*
          The panel's only live region, and it carries transitions only: it holds
          '' at rest and never a standing figure such as the stack count. It is
          mounted outside the empty-state branch so a press that empties the list
          still has somewhere to land. The trailing zero-width marker alternates
          with the press count so that two presses producing the same sentence
          are two content changes; a synchronous clear-then-set is not an option,
          because React batches it away before the region ever sees the empty
          value.
        */}
        <div aria-atomic="true" aria-live="polite" className="sr-only">
          {visibilityAnnouncement.text + (visibilityAnnouncement.seq % 2 === 1 ? '\u200B' : '')}
        </div>
        {layers.length === 0 || !document ? (
          <DockPanelEmpty
            body={emptyState.body}
            compact
            spot={emptyState.kind === 'clear-filters' ? 'searchMiss' : 'layers'}
            title={emptyState.title}
            action={
              emptyState.kind === 'create-stack' ? (
                <>
                  <button
                    className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded px-2.5 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                    data-layer-empty-action="true"
                    onClick={() => addFromEmptyStack(() => addLayer())}
                    type="button"
                  >
                    <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                    New Layer
                  </button>
                  <button
                    className="btn btn-ghost focus-ring mo-press inline-flex min-h-7 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                    onClick={() => addFromEmptyStack(() => addGroup())}
                    type="button"
                  >
                    <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
                    New Group
                  </button>
                </>
              // The notice above the list already carries this same action when the selection is filtered out.
              ) : emptyState.kind === 'clear-filters' && !filteredViewNotice ? (
                <button
                  className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 rounded px-2.5 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                  onClick={clearLayerFilters}
                  type="button"
                >
                  Clear Filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div
            aria-colcount={5}
            aria-label="Layers"
            aria-multiselectable="true"
            aria-rowcount={layers.length}
            className="relative isolate min-h-0"
            onClickCapture={clickClipLine}
            onPointerLeave={() => setClipLine(null)}
            onPointerMove={hoverClipLine}
            ref={layerListRef}
            role="treegrid"
          >
            <ListMotion of={layerListRef} order={visibleLayerIds} />
            <LayerRowMenuContext.Provider value={rowMenuContext}>
            {layers.map((layer, rowIndex) => {
              const blockingGroupName = layerRowBlockingAncestorName(layerTreeIndex, layer.id);
              const selected = selectedLayerIdSet.has(layer.id);
              const thumbnail = thumbnails[layer.id];
              return (
                <LayerRow
                  active={layer.id === activeLayerId}
                  batchVisibilityCount={selected && selectionCount > 1 ? selectionCount : 0}
                  blockingGroupName={layer.visible ? blockingGroupName : null}
                  canDrag={!layerFilterActive}
                  clippingBaseName={layer.clipToBelow && document ? clippingBaseForLayer(document.layers, layer.id)?.name ?? null : null}
                  depth={layerRowDepth(layerTreeIndex, layer.id)}
                  dragging={draggingLayerIds.includes(layer.id)}
                  dropCopies={dropLineRowId === layer.id && dropCopies}
                  dropDepth={dropLineRowId === layer.id && dropIndicator ? layerRowDepth(layerTreeIndex, dropIndicator.layerId) : 0}
                  dropEdge={rowIndex === 0 ? 'first' : rowIndex === layers.length - 1 ? 'last' : null}
                  dropGroup={dropGroupId === layer.id}
                  dropRefused={dropRefusedLayerId === layer.id}
                  dropWords={dropRefusedLayerId === layer.id ? dragFeedback : dropLineRowId === layer.id ? dropPlate : clipLine?.layerId === layer.id ? clipLine.plate : ''}
                  dropIndicator={dropLineRowId === layer.id && dropIndicator ? dropIndicator.position : clipLine?.layerId === layer.id ? 'below' : null}
                  focusable={layer.id === focusableLayerId}
                  forceExpanded={layerFilterActive}
                  groupChildCount={layer.type === 'group' ? layerRowChildCount(layerTreeIndex, layer.id) : undefined}
                  eyePreview={eyeSwipe && eyeSwipeIds.has(layer.id) ? eyeSwipe.visible : null}
                  handlers={rowHandlers}
                  key={layer.id}
                  joinsAbove={selected && rowIndex > 0 && selectedLayerIdSet.has(layers[rowIndex - 1]!.id)}
                  joinsBelow={selected && rowIndex < layers.length - 1 && selectedLayerIdSet.has(layers[rowIndex + 1]!.id)}
                  landed={landedIds.includes(layer.id)}
                  layer={layer}
                  maskActive={activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id}
                  matchedSearch={layerSearchResult.matchingLayerIds.has(layer.id)}
                  pixelActive={activeEditTarget?.kind === 'layer' && activeEditTarget.layerId === layer.id}
                  renaming={renamingLayerId === layer.id}
                  selected={selected}
                  soloed={soloedLayerId === layer.id}
                  springOpen={springOpen.openIds.has(layer.id)}
                  thumbnailLayer={thumbnail?.layer}
                  thumbnailMask={thumbnail?.mask}
                />
              );
            })}
            </LayerRowMenuContext.Provider>
          </div>
        )}
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none p-0.5 [[data-list-overflows='false']_&]:hidden" orientation="vertical">
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>

      {/* One layer is where every photo starts: the space under it offers the two usual next steps. */}
      {document?.layers.length === 1 && !layerFilterActive ? (
        <div className="mo-reveal mt-1 shrink-0 rounded bg-panel-raised px-3 py-2.5" data-layer-invite="" data-layer-mask-slot="">
          <p className="text-[12px] leading-4 text-secondary">{LAYER_ADJUSTMENT_COPY.invite}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button className={INVITE_BUTTON_CLASS} onClick={() => addFromEmptyStack(() => addLayer())} type="button">
              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
              New layer
            </button>
            <Dropdown
              align="start"
              items={adjustmentLayerItems}
              trigger={(
                <button className={INVITE_BUTTON_CLASS} type="button">
                  <Contrast aria-hidden="true" className="h-3.5 w-3.5" />
                  Adjustment
                  <ChevronDown aria-hidden="true" className="h-3 w-3 text-secondary" />
                </button>
              )}
            />
          </div>
        </div>
      ) : null}

      {/* Below the list, so making a selection or a mask never moves the rows. Its button and Mask Properties are one height. */}
      {showSelectionMaskAction || (activeLayer?.hasMask && document) ? (
        <div className="flex shrink-0 flex-col items-start gap-1.5" data-layer-mask-slot="">
          {showSelectionMaskAction ? (
            <button
              className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 self-start rounded px-2.5 text-[12px] font-medium bg-button-fill text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={() => {
                const state = useEditorStore.getState();
                if (state.document !== document || !activeLayer || state.activeLayerId !== activeLayer.id) return;
                addLayerMask('selection');
                if (useEditorStore.getState().activeEditTarget?.kind === 'mask') focusLayerRow(activeLayer.id);
              }}
              type="button"
            >
              {LAYER_MASK_TARGET_COPY.fromSelection}
            </button>
          ) : null}
          {activeLayer?.hasMask && document ? (
            <div className="flex max-w-full shrink-0 items-center" data-layer-mask-properties-slot="true">
              <MaskProperties layer={activeLayer} documentId={document.id}
                maskActive={activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === activeLayer.id} />
              {showMaskBackdropHint ? <LayerInfoMark words={LAYER_MASK_TARGET_COPY.backdrop} /> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="relative">
        <p
          aria-atomic="true"
          className={clsx(
            spokenOnly && !maskHint ? 'sr-only' : 'break-words px-1 text-[12px] text-secondary',
            // Over the tools below the list, so it never shifts the panel or covers the last row.
            // A result that needs a look (a refusal, a failure) keeps its place in the flow and stays.
            (quietNotice || maskHint) && 'pointer-events-none absolute left-0 right-0 top-0 z-20 line-clamp-2 rounded border px-2 py-1.5 shadow-sm shadow-black/20',
            (quietNotice || maskHint) && 'border-border bg-panel transition-opacity duration-150 ease-pro motion-reduce:transition-none',
            (maskHint ? maskHintFaded : quietNotice && moveNoticeFaded) && 'opacity-0',
          )}
          role="status"
        >
          {hoverText || (maskHint ? LAYER_MASK_TARGET_COPY.backdrop : moveNotice) || ''}
        </p>
      </div>

      {/* A running tool keeps its disclosure open so its launcher can receive focus when the review closes. */}
      <details className="shrink-0 border-t border-border" data-layer-tools="true" open={layerToolsOpen || layerToolActive}
        onToggle={(event) => { const open = event.currentTarget.open; if (open !== layerToolsOpen && !(layerToolActive && !open)) setLayerToolsOpen(open); }}>
        <summary className="focus-ring flex min-h-7 cursor-pointer list-none items-center gap-1 rounded px-1 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-3">
          <ChevronDown aria-hidden="true" className={clsx('h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-pro', !(layerToolsOpen || layerToolActive) && '-rotate-90')} />
          {LAYER_TOOLS_LABEL}
        </summary>
        <div className="grid max-h-[45%] gap-1.5 overflow-y-auto pb-1.5">
        <div className="flex min-h-8 items-center gap-1" data-selected-layer-controls="true">
          <TooltipIconButton
            active={activeLayer?.locked ?? false}
            aria-pressed={selectedLockMixed ? 'mixed' : activeLayer?.locked ?? false}
            className="pointer-events-auto"
            disabled={!activeLayer}
            label={lockControlLabel}
            onClick={() => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked)}
            side="bottom"
            size="sm"
            tooltip={lockControlTooltip}
          >
            {activeLayer?.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlock aria-hidden="true" className="h-3.5 w-3.5" />}
          </TooltipIconButton>
          {activeLayer?.type === 'adjustment' ? (
            showTopStripAdjustmentScope ? null : (
              <div className="pointer-events-auto w-[160px] min-w-0 shrink">
                <Select
                  className="w-full"
                  label={'Adjustment scope for ' + activeLayer.name}
                  onChange={(value) => setAdjustmentScope(activeLayer.id, value as AdjustmentScope)}
                  options={adjustmentScopeOptions}
                  tooltip="Choose which layers this adjustment changes"
                  value={activeLayer.adjustmentScope}
                />
              </div>
            )
          ) : (
            <Tooltip content={clippingControlTooltip} side="bottom">
              {/*
                The wrapper was focusable when disabled but role=generic and
                unnamed, so a keyboard user got a Tab stop that announced
                nothing while the refusal sentence lived only in the tooltip —
                which a disabled button can receive by neither pointer nor
                focus. Naming the wrapper (and hiding the button it wraps, so
                the refusal is announced once) puts the reason where the user
                actually lands. Same lesson as the comment further down: a
                roleless div is role=generic, where ARIA 1.2 prohibits
                aria-label and the browser discards it — hence the explicit
                role here.
              */}
              <span
                aria-disabled={!activeLayerCanClip || undefined}
                aria-label={!activeLayerCanClip ? clippingControlTooltip : undefined}
                className={clsx('pointer-events-auto inline-flex shrink-0 rounded', !activeLayerCanClip && 'cursor-not-allowed')}
                role={!activeLayerCanClip ? 'button' : undefined}
                tabIndex={!activeLayerCanClip ? 0 : undefined}
              >
                <button
                  aria-hidden={!activeLayerCanClip || undefined}
                  aria-label={activeLayer?.clipToBelow ? 'Release Clip' : 'Clip to Layer Below'}
                  aria-pressed={activeLayer?.clipToBelow ?? false}
                  className={clsx(
                    'btn btn-ghost focus-ring mo-press inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors duration-150 ease-pro',
                    activeLayer?.clipToBelow
                      ? 'bg-accent-muted text-primary'
                      : 'bg-button-fill text-primary hover:bg-button-fill-hover',
                    !activeLayerCanClip && 'pointer-events-none opacity-dim',
                  )}
                  disabled={!activeLayerCanClip}
                  onClick={() => activeLayer && setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow)}
                  type="button"
                >
                  <CornerDownRight aria-hidden="true" className="h-3.5 w-3.5" />
                  {activeLayer?.clipToBelow ? 'Release' : 'Clip'}
                </button>
              </span>
            </Tooltip>
          )}
          {showMoveControls ? (
            // The Move Layer dialog's launcher: aria-disabled, not disabled, so its refusal stays a focusable name.
            <Tooltip
              content={layerFilterActive ? REORDER_UNDER_FILTER_REFUSAL : activeLayer ? LAYER_MOVE_COPY.openTooltip : LAYER_MOVE_COPY.unavailable}
              onOpenChange={(next) => {
                setMoveLauncherTooltipOpen(next && !moveDialogOpenRef.current && !moveLauncherTooltipQuietRef.current);
              }}
              open={!moveDialogOpen && moveLauncherTooltipOpen}
              side="bottom"
            >
              <IconButton
                aria-disabled={!activeLayer || layerFilterActive}
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-transparent"
                label={layerFilterActive ? REORDER_UNDER_FILTER_REFUSAL : activeLayer ? layerMoveTitle(selectionCount) : LAYER_MOVE_COPY.unavailable}
                onBlur={() => {
                  if (!moveDialogOpenRef.current) moveLauncherTooltipQuietRef.current = false;
                }}
                onClick={() => { if (activeLayer && !layerFilterActive) requestLayerMove(); }}
                onPointerMove={() => {
                  if (!moveDialogOpenRef.current) moveLauncherTooltipQuietRef.current = false;
                }}
                ref={moveLauncherRef}
                size="sm"
              >
                <MoveVertical aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          ) : null}
        </div>
          <div className="flex flex-col gap-1" data-layer-workflow-launchers="true">
            <LayerWorkflowLauncher
              disabled={!document || selectedLayerIds.length === 0 || !photographicMergeWorkflow.available || Boolean(photographicMergeWorkflow.presentation)}
              icon={Layers}
              label={LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.launcher}
              launcherRef={photographicMergeWorkflow.launcherRef}
              onOpen={photographicMergeWorkflow.open}
              tooltip={document ? noSelectionReason ?? LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.tooltip : LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.unavailable}
            />
            {photographicMergeWorkflow.presentation && !PhotographicMergeWorkspace ? (
              <LayerWorkflowFallback
                bindContent={photographicMergeWorkflow.bindContent}
                closeLabel={LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.close}
                loadFailed={photographicMergeWorkflow.presentation.loadFailed}
                message={photographicMergeWorkflow.presentation.loadFailed
                  ? LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.loadFailed
                  : photographicMergeWorkflow.presentation.message || LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.loading}
                onClose={photographicMergeWorkflow.close}
              />
            ) : null}
            {PhotographicMergeWorkspace && photographicMergeWorkflow.presentation?.review ? (
              <PhotographicMergeWorkspace bindContent={photographicMergeWorkflow.bindContent} documentName={photographicMergeWorkflow.presentation.documentName}
                key={photographicMergeWorkflow.presentation.id}
                message={photographicMergeWorkflow.presentation.message} onApply={photographicMergeWorkflow.apply} onClose={photographicMergeWorkflow.close}
                onPresent={photographicMergeWorkflow.onPresent} onRefresh={photographicMergeWorkflow.refresh}
                phase={photographicMergeWorkflow.presentation.phase} review={photographicMergeWorkflow.presentation.review} />
            ) : null}

            <LayerWorkflowLauncher
              disabled={!document || selectedLayerIds.length === 0 || Boolean(namingWorkflow.presentation)}
              icon={Pencil}
              label={LAYER_NAMING_WORKFLOW_COPY.launcher}
              launcherRef={namingWorkflow.launcherRef}
              onOpen={namingWorkflow.open}
              tooltip={document ? noSelectionReason ?? LAYER_NAMING_WORKFLOW_COPY.tooltip : LAYER_NAMING_WORKFLOW_COPY.unavailable}
            />
            {namingWorkflow.presentation && !NamingWorkspace ? (
              <LayerWorkflowFallback
                bindContent={namingWorkflow.bindContent}
                closeLabel={LAYER_NAMING_WORKFLOW_COPY.close}
                loadFailed={namingWorkflow.presentation.loadFailed}
                message={namingWorkflow.presentation.loadFailed
                  ? LAYER_NAMING_WORKFLOW_COPY.loadFailed
                  : namingWorkflow.presentation.message || LAYER_NAMING_WORKFLOW_COPY.loading}
                onClose={namingWorkflow.close}
              />
            ) : null}
            {NamingWorkspace && namingWorkflow.presentation?.review ? (
              <NamingWorkspace bindContent={namingWorkflow.bindContent} documentName={namingWorkflow.presentation.documentName}
                message={namingWorkflow.presentation.message} onApply={namingWorkflow.apply} onClose={namingWorkflow.close}
                onPresent={namingWorkflow.onPresent} phase={namingWorkflow.presentation.phase} review={namingWorkflow.presentation.review} />
            ) : null}

            <LayerWorkflowLauncher
              disabled={!document || selectedLayerIds.length === 0 || Boolean(alignmentWorkflow.presentation)}
              icon={AlignHorizontalJustifyStart}
              label={LAYER_ALIGNMENT_WORKFLOW_COPY.launcher}
              launcherRef={alignmentWorkflow.launcherRef}
              onOpen={alignmentWorkflow.open}
              tooltip={document ? noSelectionReason ?? LAYER_ALIGNMENT_WORKFLOW_COPY.tooltip : LAYER_ALIGNMENT_WORKFLOW_COPY.unavailable}
            />
            {alignmentWorkflow.presentation && !AlignmentWorkspace ? (
              <LayerWorkflowFallback
                bindContent={alignmentWorkflow.bindContent}
                closeLabel={LAYER_ALIGNMENT_WORKFLOW_COPY.close}
                loadFailed={alignmentWorkflow.presentation.loadFailed}
                message={alignmentWorkflow.presentation.loadFailed
                  ? LAYER_ALIGNMENT_WORKFLOW_COPY.loadFailed
                  : alignmentWorkflow.presentation.message || LAYER_ALIGNMENT_WORKFLOW_COPY.loading}
                onClose={alignmentWorkflow.close}
              />
            ) : null}
            {AlignmentWorkspace && alignmentWorkflow.presentation?.review ? (
              <AlignmentWorkspace bindContent={alignmentWorkflow.bindContent} documentName={alignmentWorkflow.presentation.documentName}
                message={alignmentWorkflow.presentation.message} onApply={alignmentWorkflow.apply} onClose={alignmentWorkflow.close}
                onPresent={alignmentWorkflow.onPresent} phase={alignmentWorkflow.presentation.phase} review={alignmentWorkflow.presentation.review} />
            ) : null}

            <LayerWorkflowLauncher
              disabled={!document || selectedLayerIds.length === 0 || Boolean(styleSelectionWorkflow.presentation)}
              icon={Brush}
              label={LAYER_STYLE_SELECTION_WORKFLOW_COPY.launcher}
              launcherRef={styleSelectionWorkflow.launcherRef}
              onOpen={styleSelectionWorkflow.open}
              tooltip={document ? noSelectionReason ?? LAYER_STYLE_SELECTION_WORKFLOW_COPY.tooltip : LAYER_STYLE_SELECTION_WORKFLOW_COPY.unavailable}
            />
            {styleSelectionWorkflow.presentation && !StyleSelectionWorkspace ? (
              <LayerWorkflowFallback
                bindContent={styleSelectionWorkflow.bindContent}
                closeLabel={LAYER_STYLE_SELECTION_WORKFLOW_COPY.close}
                loadFailed={styleSelectionWorkflow.presentation.loadFailed}
                message={styleSelectionWorkflow.presentation.loadFailed
                  ? LAYER_STYLE_SELECTION_WORKFLOW_COPY.loadFailed
                  : styleSelectionWorkflow.presentation.message || LAYER_STYLE_SELECTION_WORKFLOW_COPY.loading}
                onClose={styleSelectionWorkflow.close}
              />
            ) : null}
            {StyleSelectionWorkspace && styleSelectionWorkflow.presentation?.review ? (
              <StyleSelectionWorkspace bindContent={styleSelectionWorkflow.bindContent} documentName={styleSelectionWorkflow.presentation.documentName}
                message={styleSelectionWorkflow.presentation.message} onApply={styleSelectionWorkflow.apply} onChoose={styleSelectionWorkflow.choose}
                onClose={styleSelectionWorkflow.close} onPresent={styleSelectionWorkflow.onPresent}
                phase={styleSelectionWorkflow.presentation.phase} review={styleSelectionWorkflow.presentation.review} />
            ) : null}

            <LayerWorkflowLauncher
              disabled={!activeLayer || Boolean(clippingWorkflow.presentation)}
              icon={CornerDownRight}
              label={LAYER_CLIPPING_WORKFLOW_COPY.launcher}
              launcherRef={clippingWorkflow.launcherRef}
              onOpen={clippingWorkflow.open}
              tooltip={document ? (activeLayer ? LAYER_CLIPPING_WORKFLOW_COPY.tooltip : NO_LAYER_SELECTED_REASON) : LAYER_CLIPPING_WORKFLOW_COPY.unavailable}
            />
            {clippingWorkflow.presentation && !ClippingWorkspace ? (
              <LayerWorkflowFallback
                bindContent={clippingWorkflow.bindContent}
                closeLabel={LAYER_CLIPPING_WORKFLOW_COPY.close}
                loadFailed={clippingWorkflow.presentation.loadFailed}
                message={clippingWorkflow.presentation.loadFailed
                  ? LAYER_CLIPPING_WORKFLOW_COPY.loadFailed
                  : clippingWorkflow.presentation.message || LAYER_CLIPPING_WORKFLOW_COPY.loading}
                onClose={clippingWorkflow.close}
              />
            ) : null}
            {ClippingWorkspace && clippingWorkflow.presentation?.review ? (
              <ClippingWorkspace bindContent={clippingWorkflow.bindContent} documentName={clippingWorkflow.presentation.documentName}
                documentNameShortened={clippingWorkflow.presentation.documentNameShortened}
                message={clippingWorkflow.presentation.message} onApply={clippingWorkflow.apply} onChoose={clippingWorkflow.choose}
                onClose={clippingWorkflow.close} onPresent={clippingWorkflow.onPresent} onRefresh={clippingWorkflow.refresh}
                phase={clippingWorkflow.presentation.phase} review={clippingWorkflow.presentation.review} />
            ) : null}

            {activeLayer?.hasMask ? (
              <LayerWorkflowLauncher
                disabled={selectedLayerIds.length !== 1 || Boolean(maskReuseWorkflow.presentation)}
                icon={SquareDashed}
                label={MASK_REUSE_LAUNCH_COPY.launcher}
                launcherRef={maskReuseWorkflow.launcherRef}
                onOpen={maskReuseWorkflow.open}
                tooltip={selectedLayerIds.length === 1 ? MASK_REUSE_LAUNCH_COPY.tooltip : MASK_REUSE_LAUNCH_COPY.unavailable}
              />
            ) : null}
            {maskReuseWorkflow.presentation && !MaskReuseWorkspace ? (
              <LayerWorkflowFallback
                closeLabel={MASK_REUSE_LAUNCH_COPY.close}
                loadFailed={maskReuseWorkflow.presentation.loadFailed}
                message={maskReuseWorkflow.presentation.loadFailed ? MASK_REUSE_LAUNCH_COPY.loadFailed : MASK_REUSE_LAUNCH_COPY.loading}
                onClose={() => maskReuseWorkflow.close()}
              />
            ) : null}
            {MaskReuseWorkspace && maskReuseWorkflow.presentation ? (
              <MaskReuseWorkspace bindContent={maskReuseWorkflow.bindContent} onAddMask={maskReuseWorkflow.addMask}
                onClose={maskReuseWorkflow.close} onMakeSelection={maskReuseWorkflow.makeSelection}
                readDocument={maskReuseWorkflow.readDocument} review={maskReuseWorkflow.presentation.review} />
            ) : null}

            <LayerWorkflowLauncher
              disabled={!document}
              icon={Copy}
              label="Copy Summary"
              onOpen={copyLayerStackSummary}
              tooltip={layerStackCopyMeta.tooltip}
            />
          </div>
        </div>
      </details>

      {/*
        `sticky`, because in Pro this panel renders inside PanelDock's
        scrolling viewport. PanelDock measures the footer with the chrome above
        the list so every promised row stays clear of its opaque background.
      */}
      <div className={clsx('sticky bottom-0 z-10 mt-auto flex items-center justify-between border-t border-border pt-1', headerActions ? 'bg-panel' : 'bg-app')}>
        <div className="flex items-center gap-1">
          <PanelButton disabled={!document} icon={Plus} label={addLayerMeta.ariaLabel} onClick={addLayer} testId="drive-layers-add" shortcut={tooltipShortcut(SHORTCUTS.newLayer, Boolean(document))} tooltip={addLayerMeta.tooltip} />
          <span {...layerDropActionProps('group', () => groupActiveLayer())}>
            {dropActionWords('group')}
          <DropdownMenu.Root onOpenChange={groupingWorkflow.onMenuOpenChange} open={groupingWorkflow.menuOpen}>
            {document ? <Tooltip content={LAYER_GROUPING_WORKFLOW_COPY.tooltip} side="bottom">
              <DropdownMenu.Trigger asChild>
                <IconButton aria-disabled={Boolean(groupingWorkflow.presentation)} label={LAYER_GROUPING_WORKFLOW_COPY.launcher}
                  ref={groupingWorkflow.launcherRef} size="sm">
                  <FolderPlus aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </DropdownMenu.Trigger>
            </Tooltip> : <Tooltip content={addGroupMeta.tooltip} side="bottom">
              <span aria-disabled="true" aria-label={addGroupMeta.ariaLabel}
                className="focus-ring inline-flex rounded" role="button" tabIndex={0}>
                <DropdownMenu.Trigger asChild disabled>
                  <IconButton aria-hidden="true" className="pointer-events-none" disabled label={LAYER_GROUPING_WORKFLOW_COPY.launcher}
                    ref={groupingWorkflow.launcherRef} size="sm" tabIndex={-1}>
                    <FolderPlus aria-hidden="true" className="h-4 w-4" />
                  </IconButton>
                </DropdownMenu.Trigger>
              </span>
            </Tooltip>}
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="start" {...MENU_PLACEMENT} className={'min-w-[230px] ' + MENU_SURFACE_CLASS}
                data-gimpshop-focus-layer="true" onCloseAutoFocus={groupingWorkflow.onMenuCloseAutoFocus}
                onKeyDownCapture={(event) => {
                  if ((event.key === 'Enter' || event.key === 'Escape') && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
                    event.preventDefault(); event.stopPropagation();
                  }
                }} side="top" sideOffset={4}>
                <DropdownMenu.Item className={MENU_ROW_CLASS}
                  onSelect={() => addGroup()}>{LAYER_GROUPING_WORKFLOW_COPY.empty}</DropdownMenu.Item>
                <DropdownMenu.Item aria-label={layerFilterActive ? LAYER_GROUPING_WORKFLOW_COPY.selection + ' — ' + LAYER_GROUPING_WORKFLOW_COPY.filters : LAYER_GROUPING_WORKFLOW_COPY.selection}
                  aria-describedby={groupSelectionRefusal ? groupSelectionReasonId : undefined}
                  className={MENU_ROW_CLASS + ' ' + MENU_ROW_STACKED_CLASS}
                  onSelect={(event) => { if (groupSelectionRefusal) event.preventDefault(); else groupingWorkflow.requestFromMenu(); }}
                  {...(groupSelectionRefusal ? REFUSED_ROW_PROPS : {})}>
                  <span className={MENU_ROW_DIM_CLASS}>{LAYER_GROUPING_WORKFLOW_COPY.selection}</span>
                  {groupSelectionRefusal ? <span className="text-[11px] text-secondary" id={groupSelectionReasonId}>{groupSelectionRefusal}</span> : null}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          </span>
          <Dropdown
            align="end"
            items={maskCreateOptions.map((option) => ({
              disabled: option.disabled,
              disabledReason: option.disabledReason,
              label: option.label,
              onSelect: () => addLayerMask(option.fill),
            }))}
            trigger={(
              <IconButton className="disabled:pointer-events-none" disabled={!canCreateMask} label={addMaskMeta.ariaLabel} size="sm">
                <SquareDashed aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            )}
            triggerDisabled={!canCreateMask}
            triggerDisabledLabel={addMaskMeta.ariaLabel}
            triggerTooltip={addMaskMeta.tooltip}
          />
          <Dropdown
            align="start"
            items={adjustmentLayerItems}
            side="top"
            trigger={(
              <IconButton disabled={!document} label={LAYER_ADJUSTMENT_COPY.label} size="sm">
                <Contrast aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            )}
            triggerDisabled={!document}
            triggerDisabledLabel={LAYER_ADJUSTMENT_COPY.label}
            triggerTooltip={LAYER_ADJUSTMENT_COPY.tooltip}
          />
          <span {...layerDropActionProps('duplicate', () => duplicateActiveLayer())}>
            {dropActionWords('duplicate')}
            <PanelButton disabled={!activeLayer} icon={Copy} label={duplicateLayerMeta.ariaLabel} onClick={duplicateActiveLayer} tooltip={duplicateLayerMeta.tooltip} />
          </span>
        </div>
        {/* Delete stands alone at the far edge, so a press meant for Duplicate or Move cannot land on it. */}
        <div className="flex items-center">
          <span {...layerDropActionProps('delete', requestDeleteLayer)}>
            {dropActionWords('delete')}
            <PanelButton disabled={!activeLayer} icon={Trash2} label={deleteLayerMeta.ariaLabel} onClick={() => activeLayer && requestDeleteLayer(activeLayer)} tooltip={deleteLayerMeta.tooltip} />
          </span>
        </div>
      </div>
      {groupingWorkflow.presentation && !GroupingDialog ? (
        <LayerWorkflowFallback
          bindContent={groupingWorkflow.bindContent}
          closeLabel={LAYER_GROUPING_WORKFLOW_COPY.close}
          loadFailed={groupingWorkflow.presentation.loadFailed}
          message={groupingWorkflow.presentation.loadFailed
            ? LAYER_GROUPING_WORKFLOW_COPY.loadFailed
            : groupingWorkflow.presentation.message || LAYER_GROUPING_WORKFLOW_COPY.loading}
          onClose={groupingWorkflow.close}
        />
      ) : null}
      {GroupingDialog && groupingWorkflow.presentation?.review ? (
        <GroupingDialog bindContent={groupingWorkflow.bindContent} documentName={groupingWorkflow.presentation.documentName}
          message={groupingWorkflow.presentation.message} onApply={groupingWorkflow.apply} onClose={groupingWorkflow.close}
          onPresent={groupingWorkflow.onPresent} onRefresh={groupingWorkflow.refresh}
          phase={groupingWorkflow.presentation.phase} review={groupingWorkflow.presentation.review} reviewToken={groupingWorkflow.presentation.token} />
      ) : null}
      {moveDialogOpen && moveOwnerRef.current ? (
        <LayerMoveDialog onClose={closeLayerMove} onMove={confirmLayerMove} owner={moveOwnerRef.current} />
      ) : null}
      {pendingMergeDown ? (
        <ConfirmDialog
          body={pendingMergeDown.body}
          confirmLabel={pendingMergeDown.confirmLabel}
          onConfirm={confirmMergeDown}
          onOpenChange={(open) => {
            if (!open) {
              closeMergeConfirmation();
            }
          }}
          open={true}
          returnFocusFallback={layerListSeat}
          title={pendingMergeDown.title}
        />
      ) : null}
    </div>
  );
}

/**
 * Builds the 78-item context menu only once Radix mounts the content.
 *
 * `contextMenuItems` used to be called inline as a prop of the entries element,
 * which meant every layer row built (and threw away) the whole menu on every
 * render of the panel — an unopened menu per row, per keystroke in the layer
 * search box. Moving the call into a component that lives *inside*
 * `ContextMenu.Content` makes it lazy: the JSX element is created cheaply, but
 * the function body runs only when the menu actually opens.
 */
// ── 4. Context Menu Surfaces ──────────────────────────────────────────────────

interface LayerRowMenuContextValue {
  document: Document;
  hasSelection: boolean;
  onContextAction: (layer: Layer, action: string) => void;
  selectedLayerCount: number;
  selectedLayerIds: ReadonlySet<string>;
}

const LayerRowMenuContext = createContext<LayerRowMenuContextValue | null>(null);

/** `maskOnly`: opened on the mask thumbnail, so it lists what the Masks submenu does. */
function LayerContextMenuBody({ layer, maskOnly }: { layer: Layer; maskOnly: boolean }) {
  const maskClipboard = useEditorStore(state => state.maskClipboard);
  const styleClipboard = useEditorStore(state => state.layerStyleClipboard);
  const context = useContext(LayerRowMenuContext);
  if (!context) return null;
  const { document, hasSelection, onContextAction, selectedLayerCount, selectedLayerIds } = context;
  const items = contextMenuItems(document, layer, hasSelection, selectedLayerIds.has(layer.id), selectedLayerCount, Boolean(maskClipboard), Boolean(styleClipboard), selectedLayerIds);
  return (
    <LayerContextMenuEntries
      items={maskOnly ? items.find((item) => item.label === LAYER_MASK_MENU_LABEL)?.children ?? items : items}
      layer={layer}
      onContextAction={onContextAction}
    />
  );
}

function LayerContextMenuLabel({ item, ticks }: { item: LayerContextMenuItem; ticks: boolean }) {
  return (
    <span className={clsx('flex min-w-0 flex-1 items-center gap-2', MENU_ROW_DIM_CLASS)}>
      {ticks ? <MenuCheck on={item.checked === true} /> : null}
      {item.swatch === undefined ? null : <span
        aria-hidden="true"
        className={clsx('h-3 w-3 shrink-0 rounded-sm', item.swatch === null && 'border border-dashed border-muted')}
        data-layer-label-swatch="true"
        style={item.swatch === null ? undefined : { backgroundColor: item.swatch }}
      />}
      <span className="min-w-0 truncate">{item.label}</span>
    </span>
  );
}

function LayerContextMenuEntries({
  items,
  layer,
  onContextAction,
}: {
  items: LayerContextMenuItem[];
  layer: Layer;
  onContextAction: (layer: Layer, action: string) => void;
}) {
  const ticks = items.some((item) => item.checked !== undefined);
  return items.map((item, index) => {
    if (item.label === '-') {
      return <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} key={'separator-' + index.toString()} />;
    }

    const key = item.label + '-' + index.toString();
    if (item.children?.length && !item.disabled) {
      return <LayerContextSubmenu item={item} key={key} layer={layer} onContextAction={onContextAction} ticks={ticks} />;
    }

    const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);
    const refused = disabledMeta.reasonLabel !== null;
    const checkable = item.checked !== undefined;

    return (
      <MenuReasonTip key={key} reason={disabledMeta.reasonLabel}>
        <ContextMenu.Item
          aria-checked={item.checked}
          aria-haspopup={item.children?.length ? 'menu' : undefined}
          aria-label={disabledMeta.ariaLabel}
          className={item.tone === 'danger' ? MENU_ROW_DANGER_CLASS : MENU_ROW_CLASS}
          data-tone={item.tone}
          disabled={item.disabled && !refused}
          onSelect={(event) => {
            if (refused) event.preventDefault();
            else if (item.action && !item.checked) onContextAction(layer, item.action);
          }}
          // Every checkable row here is one choice out of a set: a color label, or an adjustment's scope.
          role={checkable ? 'menuitemradio' : 'menuitem'}
          {...(refused ? REFUSED_ROW_PROPS : {})}
        >
          <LayerContextMenuLabel item={item} ticks={ticks} />
          {item.children?.length
            ? <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            : item.shortcut ? <MenuKeys keys={item.shortcut} /> : null}
        </ContextMenu.Item>
      </MenuReasonTip>
    );
  });
}

function LayerContextSubmenu({ item, layer, onContextAction, ticks }: {
  ticks: boolean;
  item: LayerContextMenuItem;
  layer: Layer;
  onContextAction: (layer: Layer, action: string) => void;
}) {
  const submenu = useSubmenu();
  return (
    <ContextMenu.Sub {...submenu.rootProps}>
      <ContextMenu.SubTrigger className={MENU_ROW_CLASS}>
        <LayerContextMenuLabel item={item} ticks={ticks} />
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent
          {...SUBMENU_PLACEMENT}
          {...submenu.contentProps}
          className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
        >
          <LayerContextMenuEntries items={item.children ?? []} layer={layer} onContextAction={onContextAction} />
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

// ── 5. Layer Row Contracts and Rendering ──────────────────────────────────────

/** Row handlers, one identity for the panel's life; each receives the row's layer. */
interface LayerRowHandlers {
  onContextAction: (layer: Layer, action: string) => void;
  onContextOpen: (layer: Layer) => void;
  onDragEnd: () => void;
  onDragOver: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onDragStart: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onDrop: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onKeyDown: (layer: Layer, event: KeyboardEvent<HTMLDivElement>) => void;
  onRenameCommit: (layerId: string) => void;
  onRenameKeyDown: (layer: Layer, event: KeyboardEvent<HTMLInputElement>) => void;
  onDeleteRequest: (layer: Layer) => void;
  onRenameStart: (layer: Layer) => void;
  onNamePointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onThumbnailPointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onThumbnailDoubleClick: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onRenameValueChange: (value: string) => void;
  onSelect: (layer: Layer, event: MouseEvent<HTMLElement>) => void;
  onSelectPixels: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onSelectMask: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onToggleMaskEnabled: (layer: Layer, button: HTMLButtonElement) => void;
  /** This row's layer only, so the row's own label stays true inside a multi-selection. */
  onToggleLock: (layer: Layer, button: HTMLButtonElement) => void;
  onToggleMaskLinked: (layer: Layer) => void;
  onToggleCollapse: (layer: Layer, all: boolean) => void;
  onEyePointerDown: (layer: Layer, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onToggleVisibility: (layer: Layer, solo: boolean, button: HTMLButtonElement) => void;
}

/**
 * Plain values only, so `memo` skips every row an action does not touch: a
 * layer click re-renders the row that lost the selection and the one that
 * gained it. Anything derived from the whole document (depth, group child
 * count, blocking group, clipping base) is resolved by the panel per row;
 * passing the document or the tree index would change every row's props on
 * every edit. The context menu reads the document through LayerRowMenuContext
 * when it opens.
 */
interface LayerRowProps {
  active: boolean;
  /** Selection size when this row is selected inside a multi-selection, else 0. */
  batchVisibilityCount: number;
  /** The hidden ancestor group that keeps this visible layer from drawing, else null. */
  blockingGroupName: string | null;
  canDrag: boolean;
  clippingBaseName: string | null;
  depth: number;
  dragging: boolean;
  /** Depth the dropped layer will have, for the line's start; 0 while no line is drawn here. */
  dropDepth: number;
  /** First or last in the list, where a plate centered on the line would hang outside it. */
  dropEdge: 'first' | 'last' | null;
  /** The drop would put the layers in this group. */
  dropGroup: boolean;
  dropRefused: boolean;
  /** What the drop or press would do, said on the plate; '' while nothing is over this row. */
  dropWords: string;
  /** The drop makes a copy (Alt), so the plate carries a plus. */
  dropCopies: boolean;
  dropIndicator: LayerDropPosition | null;
  /** The visibility an eye being dragged across this row will give it, else null. */
  eyePreview: boolean | null;
  focusable: boolean;
  forceExpanded: boolean;
  groupChildCount: number | undefined;
  handlers: LayerRowHandlers;
  /** The row above, or below, is selected with this one. */
  joinsAbove: boolean;
  joinsBelow: boolean;
  /** Just made or dropped here: one light, then nothing. */
  landed: boolean;
  layer: Layer;
  matchedSearch: boolean;
  renaming: boolean;
  selected: boolean;
  /** Every other layer is hidden for this one. */
  soloed: boolean;
  /** A drag is holding this closed group open. */
  springOpen: boolean;
  thumbnailLayer: string | undefined;
  thumbnailMask: string | undefined;
  maskActive: boolean;
  pixelActive: boolean;
}

/**
 * The rename input. It owns the draft so typing re-renders only this field;
 * each keystroke still reports the draft to the panel, which commits it.
 */
function LayerRenameField({ handlers, layer }: { handlers: LayerRowHandlers; layer: Layer }) {
  const [value, setValue] = useState(layer.name);
  return (
    <input
      // The field replaces the row's name cell, so the layer name that
      // would otherwise name it is gone from the DOM while it is open.
      // Same string the rename trigger builds, so the name a user hears
      // before and during the rename is the same.
      aria-label={'Rename ' + layer.name}
      autoFocus
      className="focus-ring h-5 w-full rounded bg-control-fill ring-1 ring-inset ring-accent px-1.5 text-[12px] text-primary"
      onBlur={() => handlers.onRenameCommit(layer.id)}
      onChange={(event) => {
        const next = event.currentTarget.value;
        setValue(next);
        handlers.onRenameValueChange(next);
      }}
      onClick={(event) => event.stopPropagation()}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => handlers.onRenameKeyDown(layer, event)}
      onPointerDown={(event) => event.stopPropagation()}
      value={value}
    />
  );
}

/** A name that shows whole needs no bubble, which would lie over the row's eye and thumbnail. */
function nameIsCut(name: HTMLElement | null): boolean {
  return [...name?.querySelectorAll<HTMLElement>('.truncate') ?? []].some((part) => part.scrollWidth > part.clientWidth);
}

const LayerRow = memo(function LayerRow({
  active,
  batchVisibilityCount,
  blockingGroupName,
  canDrag,
  clippingBaseName,
  depth,
  dragging,
  dropCopies,
  dropDepth,
  dropEdge,
  dropGroup,
  dropIndicator,
  dropRefused,
  dropWords,
  eyePreview,
  focusable,
  forceExpanded,
  groupChildCount,
  handlers,
  joinsAbove,
  joinsBelow,
  landed,
  layer: settledLayer,
  matchedSearch,
  renaming,
  selected,
  soloed,
  springOpen,
  thumbnailLayer,
  thumbnailMask,
  maskActive,
  pixelActive,
}: LayerRowProps) {
  const liveOpacity = useLiveLayerOpacity(settledLayer.id);
  const layer = liveOpacity === null ? settledLayer : { ...settledLayer, opacity: liveOpacity };
  const shownVisible = eyePreview ?? layer.visible;
  const VisibilityIcon = shownVisible ? Eye : EyeOff;
  const lockMeta = layerPanelLockActionMeta(layer);
  // The width the name gives up for a lock or solo that is on; the rest of the actions only show on hover.
  const pinnedActionsPx = soloed ? 2 * ROW_ACTION_PX : layer.locked ? ROW_ACTION_PX : 0;
  const deleteLabel = batchVisibilityCount > 1 ? 'Delete ' + batchVisibilityCount.toString() + ' selected layers' : 'Delete ' + layer.name;
  const groupHasChildren = (groupChildCount ?? 0) > 0;
  const groupVisuallyExpanded = groupHasChildren && (forceExpanded || springOpen || !layer.collapsed);
  const FolderIcon = groupVisuallyExpanded ? FolderOpen : Folder;
  const LayerKindGlyph = layer.type === 'adjustment' ? SlidersHorizontal : layer.vector ? Shapes : ImageIcon;
  const Chevron = groupVisuallyExpanded ? ChevronDown : ChevronRight;
  const colorLabel = layerColorByValue.get(layer.colorLabel);
  // The compositor skips a hidden or zero-opacity group entry whole, so an open
  // eye on one of its descendants promises pixels that are never drawn. The
  // closed-eye case already reads correctly, so only an open eye is annotated.
  const blockedByGroup = layer.visible && blockingGroupName !== null;
  const rowMeta = layerRowMetaText(layer, groupChildCount, { allowEmpty: true, blockedByGroup, omitDefaults: true, omitLabeledColor: true });
  // The name stays the row's name; what the eye, padlock and gray line show is its description.
  const rowDescription = [
    layer.visible ? '' : 'Hidden',
    layer.locked ? 'Locked' : '',
    layer.hasMask && !layer.maskLinked ? 'Mask unlinked' : '',
    layerRowMetaText(layer, groupChildCount, { allowEmpty: true, blockedByGroup, omitDefaults: true, omitIconWords: false }),
  ].filter(Boolean).join(' · ');
  const rowMetaTooltip = layerRowMetaTooltip(layer, groupChildCount, { blockedByGroup });
  const visibilityMeta = layerVisibilityActionMeta(layer, { blockedByGroupName: blockedByGroup ? blockingGroupName : null });
  const batchVisibilityMeta = batchVisibilityCount > 1
    ? {
        ariaLabel: (layer.visible ? 'Hide ' : 'Show ') + batchVisibilityCount.toString() + ' selected layers',
        tooltip: (layer.visible ? 'Hide ' : 'Show ') + batchVisibilityCount.toString() + ' selected layers',
      }
    : visibilityMeta;
  const targetMeta = layerTargetActionMeta(layer, pixelActive);
  const maskMeta = layerMaskActionMeta(layer, maskActive);
  const maskViewed = useMaskViewStore((state) => state.mode !== null && state.layerId === layer.id);
  const [maskMenu, setMaskMenu] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const [nameTooltip, setNameTooltip] = useState(false);
  const editTargetLabel = maskActive ? LAYER_MASK_TARGET_COPY.editingMask
    // Only a masked layer has two things to paint on; elsewhere the word would repeat the selection.
    : pixelActive && layer.hasMask && layer.type === 'raster' ? LAYER_MASK_TARGET_COPY.editingPixels : null;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          aria-label={layer.name}
          aria-description={rowDescription || undefined}
          aria-expanded={layer.type === 'group' && groupHasChildren ? groupVisuallyExpanded : undefined}
          aria-level={depth + 1}
          aria-selected={selected}
          className={clsx(
            // The mask and lock tracks are `auto`, not fixed. Both cells are always rendered, because the row
            // is a treegrid row and its cell count must stay constant — but MOST layers have neither a mask
            // nor a lock, and fixed 34px/18px tracks reserved 52px of a 288px panel for two indicators that
            // are usually absent. That is a quarter of the dock spent on nothing, while every layer name in
            // the shipped screenshots truncates to about ten characters. `auto` collapses an empty cell to
            // zero width and hands it to the name, which is the row's actual content.
            //
            // `group` is load-bearing for the rename button below — do not remove it.
            'group focus-ring relative isolate grid min-h-10 grid-cols-[22px_auto_auto_minmax(0,1fr)_auto] items-center px-2 py-0.5 text-left ',
            'transition-[color,background-color] duration-150 ease-pro hover:bg-hover',
            // Inset washes preserve the name track's width while separating selected rows.
            // One selection wash (`bg-accent-surface`) on the active row; the other selected rows sit one step quieter.
            // `before:absolute` is load-bearing: any `before:` utility gives the row a real `::before` box
            // (`content: var(--tw-content)`), and only the dark themes position it (index.css). In Light it
            // was an in-flow grid item that took the eye track and pushed the thumbnail over the name.
            active && 'layer-row-active bg-accent-surface text-primary before:pointer-events-none before:absolute before:!bg-accent-surface',
            selected && !active && 'layer-row-selected bg-active text-primary before:pointer-events-none before:absolute before:!bg-hover',
            // Neighbours in one selection share one wash, with no gap or corner between them.
            joinsAbove && 'before:!top-0 before:!rounded-t-none',
            joinsBelow && 'before:!bottom-0 before:!rounded-b-none',
            dragging && 'opacity-45',
            // The plate hangs over the next row, which is painted later.
            dropWords && 'z-20',
            landed && 'mo-glow',
          )}
          style={{ scrollSnapAlign: 'start' }}
          data-layer-id={layer.id}
          data-layer-name={layer.name}
          draggable={canDrag}
          onClick={(event) => handlers.onSelect(layer, event)}
          onContextMenu={(event) => {
            setMaskMenu(event.target instanceof Element && event.target.closest('[data-layer-cell="mask"]') !== null);
            handlers.onContextOpen(layer);
          }}
          onDragEnd={handlers.onDragEnd}
          onDragOver={(event) => handlers.onDragOver(layer, event)}
          onDragStart={(event) => handlers.onDragStart(layer, event)}
          onDrop={(event) => handlers.onDrop(layer, event)}
          onKeyDown={(event) => handlers.onKeyDown(layer, event)}
          role="row"
          // The list is one Tab stop: this row. Its controls are reached with Right Arrow (layerRowKeys).
          tabIndex={focusable ? 0 : -1}
          title={canDrag ? undefined : REORDER_UNDER_FILTER_REFUSAL}
        >
          {colorLabel?.color ? (
            <span
              aria-label={'Color label ' + colorLabel.label}
              // `left-1`, not `left-0`: the active row's accent marker is painted
              // by the row's own `inset_3px` box-shadow at the same left edge, so
              // a flush 4px stripe covered it completely and a Gray-labelled
              // active row read `#8b8b96` where it should read accent — two
              // meanings over four pixels, and the newer one lost. Offset by 4px
              // the active row reads accent-then-colour and a resting row reads
              // colour with a gutter; the row's `px-2` reserves 8px, so the
              // stripe still clears the eye column. `rounded`, because it is no
              // longer flush with the row's edge.
              className="pointer-events-none absolute bottom-1.5 left-1 top-1.5 w-1 rounded"
              role="img"
              style={{ backgroundColor: colorLabel.color }}
            />
          ) : null}
          {Array.from({ length: Math.min(depth, ROW_INDENT_LEVELS) }, (_, level) => (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-[var(--text-muted)] opacity-40" data-layer-indent-guide="" key={level}
              style={{ left: ROW_TILE_START_PX + rowIndent(level) + ROW_INDENT_PX / 2 }} />
          ))}
          {dropGroup ? (
            <span className={clsx('pointer-events-none absolute inset-x-1 inset-y-0.5 rounded bg-accent-veil', dropIndicator === 'inside' && 'ring-2 ring-inset ring-accent')}
              data-layer-drop-group="" />
          ) : null}
          {dropIndicator ? (
            <span
              data-layer-drop-indicator={dropIndicator}
              className={clsx(
                'pointer-events-none absolute',
                dropIndicator !== 'inside' && 'left-1 right-1 z-20 h-[2px] rounded-full bg-accent',
                dropIndicator === 'above' && 'top-0',
                dropIndicator === 'below' && 'bottom-0',
              )}
              // Beside a nested row the layer lands in that row's group, so the line starts at the nested thumbnail.
              style={dropIndicator !== 'inside' && dropDepth > 0 ? { left: ROW_TILE_START_PX + rowIndent(dropDepth) } : undefined}
            />
          ) : null}
          {dropWords ? (
            <span
              aria-hidden="true"
              className={clsx(
                DROP_WORDS_CLASS, 'right-1 flex items-center gap-1', dropRefused ? 'max-w-[90%]' : 'max-w-[60%]',
                dropRefused && '!bg-warn-surface !text-primary ring-1 ring-inset ring-warn',
                // On the line; inside the row at the list's ends, where hanging out would make a list that fits scroll.
                dropRefused || dropIndicator === 'inside' ? 'top-1/2 -translate-y-1/2'
                  : dropIndicator === 'above' ? (dropEdge === 'first' ? 'top-0' : 'top-px -translate-y-1/2')
                  : dropEdge === 'last' ? 'bottom-0' : 'bottom-px translate-y-1/2',
              )}
              data-layer-drop-words=""
            >
              {dropCopies ? <Plus aria-hidden="true" className="h-3 w-3 shrink-0" data-layer-drop-copy="" strokeWidth={2.5} /> : null}
              <span className="truncate">{dropWords}</span>
            </span>
          ) : null}
          <span className="grid place-items-center" role="gridcell">
            <Tooltip content={batchVisibilityMeta.tooltip} side="left">
              <button
                className={clsx(
                  'btn btn-ghost focus-ring mo-press grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary',
                  // State on the glyph, never on label text: `--text-muted` clears
                  // the 3:1 WCAG asks of an icon and stays below the 4.5:1 it asks
                  // of a sentence.
                  blockedByGroup ? 'text-muted' : 'text-secondary',
                )}
                aria-label={batchVisibilityMeta.ariaLabel}
                data-layer-cell={'visibility' satisfies LayerRowCell}
                onClick={(event: MouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  handlers.onToggleVisibility(layer, event.altKey, event.currentTarget);
                }}
                onPointerDown={(event) => handlers.onEyePointerDown(layer, event)}
                tabIndex={-1}
                type="button"
              >
                <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </span>
          <span className="grid place-items-center" role="gridcell" style={{ paddingLeft: ROW_TILE_START_PX - 30 + rowIndent(depth) }}>
            <Tooltip content={targetMeta.tooltip} side="left">
              <button
                aria-label={targetMeta.ariaLabel}
                data-layer-cell={'pixels' satisfies LayerRowCell}
                className={clsx(
                  ROW_TILE_CLASS,
                  thumbnailLayer && layer.type !== 'group' && !layer.text ? 'after:hidden' : 'bg-control-fill',
                  pixelActive && layer.hasMask && ROW_TILE_TARGET_CLASS,
                  // Hidden layers read as off: the eye alone was too quiet a signal.
                  !shownVisible && 'opacity-50',
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  handlers.onSelectPixels(layer, event);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  handlers.onThumbnailDoubleClick(layer, event);
                }}
                onPointerDown={(event) => handlers.onThumbnailPointerDown(layer, event)}
                tabIndex={-1}
                type="button"
              >
                {layer.type === 'group' ? (
                  <FolderIcon aria-hidden="true" className="h-4 w-4 text-accent-hover" />
                ) : layer.text ? (
                  // A caption shrunk to 32px is an invisible speck, so live text says what it is.
                  <Type aria-hidden="true" className="h-4 w-4 text-primary" />
                ) : thumbnailLayer ? (
                  <>
                    <img alt="" className={ROW_PICTURE_CLASS + ' ' + ROW_CHECKER_CLASS} draggable={false} src={thumbnailLayer} />
                    {layer.vector ? (
                      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 z-10 grid h-3.5 w-3.5 place-items-center rounded-tl bg-elevated text-primary">
                        <Shapes className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                  </>
                ) : (
                  // A neutral kind glyph, not ImagePlus: an "add image" glyph on a row read as an action.
                  <LayerKindGlyph aria-hidden="true" className="h-4 w-4 text-secondary" />
                )}
              </button>
            </Tooltip>
          </span>
          <span className="flex items-center" role="gridcell">
            {layer.hasMask ? (
              <>
              <Tooltip content={layer.maskLinked ? 'Mask moves with the layer. Click to unlink' : 'Mask stays put when the layer moves. Click to link'} side="left">
                <button
                  aria-label={(layer.maskLinked ? 'Unlink' : 'Link') + ' mask of ' + layer.name}
                  aria-pressed={layer.maskLinked}
                  className={clsx('focus-ring mo-press grid h-8 w-4 place-items-center rounded hover:text-primary', layer.maskLinked ? 'text-muted' : 'text-accent')}
                  data-layer-cell={'link' satisfies LayerRowCell}
                  onClick={(event) => {
                    event.stopPropagation();
                    handlers.onToggleMaskLinked(layer);
                  }}
                  tabIndex={-1}
                  type="button"
                >
                  {layer.maskLinked ? <Link2 aria-hidden="true" className="h-3 w-3" /> : <Link2Off aria-hidden="true" className="h-3 w-3" data-mask-unlinked="" />}
                </button>
              </Tooltip>
              <Tooltip content={maskMeta.tooltip} side="left">
                <button
                  aria-label={maskMeta.ariaLabel}
                  data-layer-cell={'mask' satisfies LayerRowCell}
                  className={clsx(
                    ROW_TILE_CLASS,
                    thumbnailMask ? 'after:hidden' : 'bg-control-fill',
                    maskActive && ROW_TILE_TARGET_CLASS,
                  )}
                  aria-pressed={maskActive}
                  draggable
                  onDragStart={event => {
                    event.stopPropagation();
                    if (!event.altKey) { event.preventDefault(); return; }
                    event.dataTransfer.effectAllowed = 'copy';
                    event.dataTransfer.setData('application/x-gimpshop-mask', layer.id);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
                      handlers.onToggleMaskEnabled(layer, event.currentTarget);
                      return;
                    }

                    handlers.onSelectMask(layer, event);
                  }}
                  tabIndex={-1}
                  type="button"
                >
                  {!layer.maskEnabled ? <X aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 h-full w-full text-danger" strokeWidth={1.75} /> : null}
                  {/* Off fades the picture only: the ring still says whether strokes land here, and the cross stays crisp. */}
                  <span className={clsx('grid h-full w-full place-items-center', !layer.maskEnabled && 'opacity-40')}>
                    {thumbnailMask ? <img alt="" className={ROW_PICTURE_CLASS} draggable={false} src={thumbnailMask} /> : <SquareDashed aria-hidden="true" className="h-4 w-4 text-secondary" />}
                  </span>
                  {maskViewed ? (
                    <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 z-10 grid h-3.5 w-3.5 place-items-center rounded-tl bg-elevated text-accent" data-mask-viewed="">
                      <Eye className="h-2.5 w-2.5" />
                    </span>
                  ) : null}
                </button>
              </Tooltip>
              </>
            ) : null}
          </span>
          <div
            className={clsx('min-w-0 pl-1.5', !shownVisible && 'opacity-50',
              // The actions lie over the name's end; the name fades out under them instead of moving.
              !renaming && !dragging && '[@media(pointer:fine)]:group-hover:[mask-image:linear-gradient(to_left,transparent_var(--row-fade),black_calc(var(--row-fade)+16px))]')}
            role="gridcell"
            style={{ '--row-fade': `${String(ROW_ACTION_PX * 3 - pinnedActionsPx)}px` } as CSSProperties}
          >
            {renaming ? (
              <LayerRenameField handlers={handlers} layer={layer} />
            ) : (
              <div className="relative flex min-w-0 items-center gap-1">
                {layer.clipToBelow ? (
                  <Tooltip content={'Clipped to ' + (clippingBaseName ?? 'the sibling below')} side="left">
                    <span
                      aria-label={'Clipped to ' + (clippingBaseName ?? 'the sibling below')}
                      className="grid h-5 w-3.5 shrink-0 place-items-center text-accent-hover"
                      role="img"
                    >
                      <CornerDownRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                  </Tooltip>
                ) : null}
                {/*
                  UX9 G4 class 2: the collapse chevron shipped 20x20, under the 24px target floor,
                  and the census counted it `unspaced` on every desktop context. 24 is the floor it
                  takes; 44 is not available here, because the chevron sits inside the name cell of
                  a 288px dock and a 44px square would spend a quarter of the row's name width on a
                  coarse pointer. The whole 48px row is already the touch target that selects the
                  layer, and the chevron only toggles the group's disclosure.
                */}
                {layer.type === 'group' && groupHasChildren && !forceExpanded ? (
                  // Hangs in the gutter: in the flow it pushed a group's name further right than its children's names,
                  // and its 24px made group rows taller than the rest.
                  <span className="relative z-10 -my-0.5 -ml-2 -mr-2.5 shrink-0">
                  <Tooltip content={(groupVisuallyExpanded ? 'Collapse group' : 'Expand group') + ' (' + altKeyName() + '-click: all groups)'} side="left">
                    <button
                      aria-label={groupVisuallyExpanded ? 'Collapse group' : 'Expand group'}
                      // UX9 G4 class 2: 20x20 -> 24. See the note above this Tooltip.
                      className={BUTTON_ICON_SMALL}
                      onClick={(event) => {
                        event.stopPropagation();
                        handlers.onToggleCollapse(layer, event.altKey);
                      }}
                      tabIndex={-1}
                      type="button"
                    >
                      <Chevron aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  </span>
                ) : null}
                <Tooltip content={layer.name} onOpenChange={(open) => setNameTooltip(open && nameIsCut(nameRef.current))} open={nameTooltip} side="left">
                  <button
                    ref={nameRef}
                    aria-label={layer.name}
                    aria-current={active ? 'true' : undefined}
                    className={clsx(
                      'focus-ring min-h-5 min-w-0 flex-1 rounded px-1 text-left text-[12px] font-medium leading-5 [@media(pointer:coarse)]:min-h-6 [@media(pointer:coarse)]:leading-6',
                      matchedSearch ? 'text-accent-hover' : 'text-primary',
                    )}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlers.onSelect(layer, event);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      handlers.onRenameStart(layer);
                    }}
                    onPointerDown={(event) => handlers.onNamePointerDown(layer, event)}
                    onKeyDown={(event) => {
                      if (event.key === 'F2') {
                        event.preventDefault();
                        event.stopPropagation();
                        handlers.onRenameStart(layer);
                      } else if (
                        (event.key === 'Delete' || event.key === 'Backspace')
                        && !event.metaKey
                        && !event.ctrlKey
                        && !event.altKey
                        && !event.shiftKey
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) handlers.onDeleteRequest(layer);
                      }
                    }}
                    tabIndex={-1}
                    type="button"
                  >
                    <LayerName name={layer.name} />
                  </button>
                </Tooltip>
              </div>
            )}
            {editTargetLabel || rowMeta ? <Tooltip content={rowMetaTooltip} side="left">
              {/*
                `text-muted` composites to 2.69:1 on an active row's
                `bg-accent-muted` and 3.09:1 on a multi-selected row's
                `bg-active`, at 10px. Active and selected rows inherit the row's
                own `text-primary` (7.21 on `bg-accent-muted`, 8.28 on
                `bg-active`); a resting row takes `text-secondary` (6.24 on
                panel, 5.11 on hover).
              */}
              <div style={layer.type === 'group' && groupHasChildren && !forceExpanded ? { paddingLeft: GROUP_META_INSET_PX } : undefined}
                className={clsx('truncate pl-1 text-[11px] leading-[14px]', !active && !selected && 'text-secondary')}>
                {editTargetLabel ? (
                  <><span className="font-medium">{editTargetLabel}</span>{rowMeta ? <span aria-hidden="true">{' · '}</span> : null}</>
                ) : null}
                {rowMeta}
              </div>
            </Tooltip> : null}
          </div>
          <span className="block" role="gridcell" style={{ width: pinnedActionsPx }}>
            {/* Laid over the row's end, never in it: a lock or solo that is on stays in the place it is pressed. */}
            {renaming ? null : (
              <span className={clsx('absolute inset-y-0 right-2 flex items-center', dragging && 'invisible')} data-layer-row-actions="">
                <Tooltip content={deleteLabel} side="left">
                  <button
                    aria-label={deleteLabel}
                    className={clsx(BUTTON_ICON_SMALL, ROW_ACTION_HIDDEN_CLASS)}
                    data-layer-cell={'delete' satisfies LayerRowCell}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlers.onDeleteRequest(layer);
                    }}
                    tabIndex={-1}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content={soloed ? 'Show the other layers again' : 'Show only this layer'} side="left">
                  <button
                    aria-label={(soloed ? 'Stop showing only ' : 'Show only ') + layer.name}
                    aria-pressed={soloed}
                    className={clsx(BUTTON_ICON_SMALL, soloed ? 'bg-accent-surface-strong text-primary' : ROW_ACTION_HIDDEN_CLASS)}
                    data-layer-cell={'solo' satisfies LayerRowCell}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlers.onToggleVisibility(layer, true, event.currentTarget);
                    }}
                    tabIndex={-1}
                    type="button"
                  >
                    <ScanEye aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content={lockMeta.tooltip} side="left">
                  <button
                    aria-label={lockMeta.ariaLabel}
                    aria-pressed={layer.locked}
                    className={clsx(BUTTON_ICON_SMALL, !layer.locked && ROW_ACTION_HIDDEN_CLASS)}
                    data-layer-row-lock="true"
                    data-layer-cell={'lock' satisfies LayerRowCell}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlers.onToggleLock(layer, event.currentTarget);
                    }}
                    tabIndex={-1}
                    type="button"
                  >
                    {layer.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlock aria-hidden="true" className="h-3.5 w-3.5" />}
                  </button>
                </Tooltip>
              </span>
            )}
          </span>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          {...MENU_PLACEMENT}
          className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            if (ownsLayerMaskReviewMenuClose(event.target)) event.preventDefault();
          }}
        >
          <LayerContextMenuBody layer={layer} maskOnly={maskMenu && layer.hasMask} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

// ── 6. Shared Panel Button ─────────────────────────────────────────────────────

interface PanelButtonProps {
  disabled?: boolean;
  icon: typeof Plus;
  label: string;
  onClick: () => void;
  /** A stable hook for the page driver; an attribute only. */
  testId?: string;
  shortcut?: string;
  tooltip?: string;
}

function PanelButton({ disabled = false, icon: Icon, label, onClick, shortcut, testId, tooltip }: PanelButtonProps) {
  return (
    <TooltipIconButton data-testid={testId} disabled={disabled} label={label} onClick={onClick} shortcut={shortcut} side="bottom" size="sm" tooltip={tooltip ?? label}>
      <Icon aria-hidden="true" className="h-4 w-4" />
    </TooltipIconButton>
  );
}

interface LayerWorkflowLauncherProps {
  disabled: boolean;
  icon: LucideIcon;
  label: string;
  launcherRef?: RefObject<HTMLButtonElement>;
  onOpen: () => void;
  tooltip: string;
}

function LayerWorkflowLauncher({ disabled, icon: Icon, label, launcherRef, onOpen, tooltip }: LayerWorkflowLauncherProps) {
  return (
    <Tooltip content={tooltip}>
      <button
        aria-disabled={disabled || undefined}
        className="btn btn-quiet focus-ring mo-press flex min-h-8 w-full items-center justify-start gap-2 rounded bg-button-fill px-2.5 py-1.5 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={() => { if (!disabled) onOpen(); }}
        ref={launcherRef}
        type="button"
      >
        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" strokeWidth={2} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
    </Tooltip>
  );
}

interface LayerWorkflowFallbackProps {
  bindContent?: (node: HTMLElement | null) => void;
  closeLabel: string;
  loadFailed: boolean;
  message: string;
  onClose: () => void;
}

function LayerWorkflowFallback({ bindContent, closeLabel, loadFailed, message, onClose }: LayerWorkflowFallbackProps) {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-floating bg-control-fill px-3 py-3 text-center"
      data-layer-workflow-fallback={loadFailed ? 'failed' : 'loading'}
      ref={bindContent}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          loadFailed ? 'bg-warn-surface text-warn' : 'bg-accent-surface text-primary',
        )}
      >
        {loadFailed
          ? <TriangleAlert className="h-4 w-4" strokeWidth={2} />
          : <span className="inline-flex"><BusyMark size={16} /></span>}
      </span>
      <p className="text-[12px] leading-4 text-secondary" role="status">{message}</p>
      <button
        className="btn btn-ghost focus-ring mo-press min-h-8 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
        onClick={onClose}
        type="button"
      >
        {closeLabel}
      </button>
    </div>
  );
}
