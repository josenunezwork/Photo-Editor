import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import type { LayerCommandBlock } from '@/lib/layer/layerAlign';
import type { LayerClipboardFormat } from '@/lib/layer/layerCss';
import { requestLayerDuplicate } from '@/lib/layer/layerDuplicateRequest';
import type { LayerMergeDownActionMeta } from '@/lib/layer/layerMerge';
import type { LayerMergeSetMeta } from '@/lib/layer/layerMergeSet';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { layerUngroupLockedReason } from '@/lib/layer/layerUngroup';
import type { MultiLayerMergeActionMeta } from '@/lib/multiLayerMerge';
import { openLineUpPhotos, type LineUpPhotosActionMeta } from '@/lib/shell/lineUpPhotosState';
import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { rasterizeVectorLayerDisabledReason, vectorPathToSelectionDisabledReason } from '@/lib/shell/adjustPanelState';
import type { GroupCollapseActionMeta } from '@/lib/shell/groupCollapse';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { openTurnIntoShapes } from '@/lib/shell/turnIntoShapesState';
import type { StampVisibleActionMeta } from '@/lib/stampVisible';
import type { TextLayerClipboardFormat } from '@/lib/text/textCss';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer, LayerColorLabel } from '@/model/Layer';
import type { EditorState, LayerAlignKind, LayerAlignTarget, LayerAnchor } from '@/state/editorStore';
import { flipLayerOrSet, rotateLayerOrSet } from '@/state/layerSetTransform';
import { useBadgePanelStore } from '@/ui/badges/badgePanelStore';
import { useCodeDialogStore } from '@/ui/dialogs/codeDialogStore';
import { useWordsOnPhotoStore } from '@/ui/dialogs/wordsOnPhoto/wordsOnPhotoStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { smartObjectPreviewCopy } from '@/ui/canvas/hooks/smartObjectPreviewCopy';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { ungroupOrAsk } from '@/ui/dialogs/layerUngroupQuestion';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { cutSelectionToLayer } from '@/ui/layout/fillAndCut';
import { stampSelectedRow, transparencyLockRow } from '@/ui/layout/menuBar/handRows';
import { layerMaskRows } from '@/ui/layout/menuBar/layerMaskRows';
import { refusedWhole } from '@/ui/layout/menuBar/menuFamilies';
import { photoFrameRows } from '@/ui/layout/menuBar/photoFrameRows';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { LAYER_TRANSFORM_COPY, MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

const layerCanvasAlignItems: Array<{ kind: LayerAlignKind; label: string }> = [
  { kind: 'left', label: 'Align Layer Left' },
  { kind: 'horizontal-center', label: 'Align Layer Horizontal Center' },
  { kind: 'right', label: 'Align Layer Right' },
  { kind: 'top', label: 'Align Layer Top' },
  { kind: 'vertical-center', label: 'Align Layer Vertical Center' },
  { kind: 'bottom', label: 'Align Layer Bottom' },
];

const layerSelectionAlignItems: Array<{ kind: LayerAlignKind; label: string }> = [
  { kind: 'left', label: 'Align Layer to Selection Left' },
  { kind: 'horizontal-center', label: 'Align Layer to Selection Horizontal Center' },
  { kind: 'right', label: 'Align Layer to Selection Right' },
  { kind: 'top', label: 'Align Layer to Selection Top' },
  { kind: 'vertical-center', label: 'Align Layer to Selection Vertical Center' },
  { kind: 'bottom', label: 'Align Layer to Selection Bottom' },
];
const layerAnchorItems: Array<{ anchor: LayerAnchor; label: string }> = [
  { anchor: 'top-left', label: 'Top Left' },
  { anchor: 'top-center', label: 'Top Center' },
  { anchor: 'top-right', label: 'Top Right' },
  { anchor: 'center-left', label: 'Center Left' },
  { anchor: 'center', label: 'Center' },
  { anchor: 'center-right', label: 'Center Right' },
  { anchor: 'bottom-left', label: 'Bottom Left' },
  { anchor: 'bottom-center', label: 'Bottom Center' },
  { anchor: 'bottom-right', label: 'Bottom Right' },
];

const layerColorOptions: Array<{ value: LayerColorLabel; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'red', label: 'Red' },
  { value: 'orange', label: 'Orange' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
  { value: 'purple', label: 'Purple' },
  { value: 'gray', label: 'Gray' },
];

export interface LayerMenuContext extends Pick<EditorState,
  'addAdjustmentLayer' | 'alignLayer' | 'centerLayer' | 'centerTextLayer' | 'convertToSmartObject'
  | 'cropLayerToBounds' | 'fillLayerToBounds' | 'fitLayerToBounds' | 'fitTextLayerToBounds'
  | 'fitTextLayerToWidth' | 'groupActiveLayer' | 'isolateLayerVisibility' | 'layerBoundsToSelection' | 'maskClipboard'
  | 'moveActiveLayer' | 'moveActiveLayerToBoundary' | 'rasterizeSmartObject' | 'rasterizeTextLayer'
  | 'rasterizeVectorLayer' | 'resetLayerTransform' | 'selectedLayerIds' | 'selectFromActiveLayerMask'
  | 'setAdjustmentScope' | 'setAllGroupsCollapsed' | 'setLayerBlendMode' | 'setLayerClipToBelow'
  | 'setLayerColorLabel' | 'setLayerLocked' | 'setLayerVisibility' | 'showAllLayers' | 'snapLayerToAnchor'
  | 'textLayerToSelection' | 'toggleLayerMaskEnabled' | 'vectorLayerToSelection'
> {
  actions: CanvasActions | null;
  activeGroup: Layer | null;
  activeLayer: Layer | null;
  activeLayerCanClip: boolean;
  activeLayerParentIsGroup: boolean;
  canAlignLayer: boolean;
  canAlignLayerToSelection: boolean;
  canApplyMask: boolean;
  canCenterText: boolean;
  canCombineLayerBoundsWithSelection: boolean;
  canCombineTextWithSelection: boolean;
  canCopyText: boolean;
  canCropPixelLayer: boolean;
  canCropPixelLayerToSelection: boolean;
  canCutPixels: boolean;
  canFitPixelLayer: boolean;
  canFitPixelLayerToSelection: boolean;
  canFitText: boolean;
  canFitTextToSelection: boolean;
  canLayerBoundsToSelection: boolean;
  canMergeDown: boolean;
  canRasterizeText: boolean;
  canRasterizeVector: boolean;
  canSetGroupNormal: boolean;
  canSetGroupPassThrough: boolean;
  canStampVisible: boolean;
  canTextToSelection: boolean;
  canVectorPathToSelection: boolean;
  collapseAllGroupsMeta: GroupCollapseActionMeta;
  copyActiveLayerHandoff: (format: LayerClipboardFormat) => void;
  copyActiveTextLayer: (format: TextLayerClipboardFormat) => void;
  copyLayerStackSummary: () => void;
  deleteLayer: () => void;
  deleteSelectedLayers: () => void;
  document: Document | null;
  editingSmartObjectContents: boolean;
  expandAllGroupsMeta: GroupCollapseActionMeta;
  exposureFusionMeta: MultiLayerMergeActionMeta;
  focusStackMeta: MultiLayerMergeActionMeta;
  takePeopleAwayMeta: MultiLayerMergeActionMeta;
  lessNoiseMeta: MultiLayerMergeActionMeta;
  lineUpPhotosMeta: LineUpPhotosActionMeta;
  hasActiveLayer: boolean;
  hasDocument: boolean;
  hasPhotoLayout: boolean;
  hasSelection: boolean;
  layerBlocks: Record<'cropCanvas' | 'cropSelection' | 'moveDown' | 'moveUp', LayerCommandBlock | null>;
  mergeDownMeta: LayerMergeDownActionMeta;
  mergeDownOrSelection: () => void;
  mergeKeyMergesSelection: boolean;
  mergeLayersMeta: LayerMergeSetMeta;
  mergeVisibleMeta: LayerMergeSetMeta;
  openAddFromAnotherPhoto: () => void;
  openApplyLayerMaskDialog: () => void;
  openDeleteLayerMaskDialog: () => void;
  openDuplicateLayerDialog: () => void;
  openDuplicateLayerOptionsDialog: () => void;
  openLayerViaCopy: () => void;
  openNewGroupDialog: () => void;
  openNewLayerDialog: () => void;
  openPhotoLayout: () => void;
  openRenameLayerDialog: () => void;
  openSelectionAdjustDialog: (kind: SelectionAdjustKind) => void;
  openSmartObjectCommitReview: () => void;
  openTextLayerDialog: () => void;
  paletteDisabledReason: (menuLabel: string, title: string) => string;
  stampVisibleMeta: StampVisibleActionMeta;
  turnSet: boolean;
  turnSetReason: string | null;
}

/**
 * The Layer menu's rows, among them those it only registers for the palette and automation.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function layerMenu(context: LayerMenuContext): WorkspaceMenu {
  const {
    actions, activeGroup, activeLayer, activeLayerCanClip, activeLayerParentIsGroup, addAdjustmentLayer, alignLayer,
    canAlignLayer, canAlignLayerToSelection, canApplyMask, canCenterText, canCombineLayerBoundsWithSelection,
    canCombineTextWithSelection, canCopyText, canCropPixelLayer, canCropPixelLayerToSelection, canCutPixels,
    canFitPixelLayer, canFitPixelLayerToSelection, canFitText, canFitTextToSelection, canLayerBoundsToSelection,
    canMergeDown, canRasterizeText, canRasterizeVector, canSetGroupNormal, canSetGroupPassThrough, canStampVisible,
    canTextToSelection, canVectorPathToSelection, centerLayer, centerTextLayer, collapseAllGroupsMeta,
    convertToSmartObject, copyActiveLayerHandoff, copyActiveTextLayer, copyLayerStackSummary, cropLayerToBounds,
    deleteLayer, deleteSelectedLayers, document, editingSmartObjectContents,
    expandAllGroupsMeta, exposureFusionMeta, fillLayerToBounds, fitLayerToBounds, fitTextLayerToBounds,
    fitTextLayerToWidth, focusStackMeta, groupActiveLayer, hasActiveLayer, hasDocument, hasPhotoLayout, hasSelection,
    isolateLayerVisibility, layerBlocks, layerBoundsToSelection, lessNoiseMeta, lineUpPhotosMeta, maskClipboard, mergeDownMeta, mergeDownOrSelection,
    mergeKeyMergesSelection, mergeLayersMeta, mergeVisibleMeta, moveActiveLayer, moveActiveLayerToBoundary,
    openAddFromAnotherPhoto, openApplyLayerMaskDialog, openDeleteLayerMaskDialog, openDuplicateLayerDialog, openDuplicateLayerOptionsDialog,
    openLayerViaCopy, openNewGroupDialog, openNewLayerDialog, openPhotoLayout, openRenameLayerDialog,
    openSelectionAdjustDialog, openSmartObjectCommitReview, openTextLayerDialog, paletteDisabledReason,
    rasterizeSmartObject, rasterizeTextLayer, rasterizeVectorLayer, resetLayerTransform, selectedLayerIds,
    selectFromActiveLayerMask, setAdjustmentScope, setAllGroupsCollapsed, setLayerBlendMode, setLayerClipToBelow,
    setLayerColorLabel, setLayerLocked, setLayerVisibility, showAllLayers, snapLayerToAnchor, stampVisibleMeta,
    takePeopleAwayMeta, textLayerToSelection, toggleLayerMaskEnabled, turnSet, turnSetReason, vectorLayerToSelection,
  } = context;
  const { runEdit } = inlineTextDraftAdmission(actions);
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;
  // Spread last: a block replaces whatever the row's coarser gate said.
  const blockedRow = (block: LayerCommandBlock | null): Partial<DropdownItem> => block
    ? { disabled: true, disabledReason: block.reason, alreadySatisfied: block.alreadySatisfied }
    : {};
  const editActiveLayer = (edit: (layerId: string) => void) => {
    if (activeLayer) runEdit(() => edit(activeLayer.id));
  };
  const addAdjustmentLayerItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !hasDocument,
    managesFocusOnClose: true,
    onSelect: () => openNewAdjustmentLayer(() => addAdjustmentLayer(type)),
  });

  const ungroupLockedReason = layerUngroupLockedReason(document, activeLayer);
  const { maskRows, hiddenMaskRows, putBehindItem, putOnSurfaceItem } = layerMaskRows({
    actions, activeLayer, canApplyMask, document, hasDocument, hasSelection, maskClipboard,
    openApplyLayerMaskDialog, openDeleteLayerMaskDialog, openSelectionAdjustDialog, selectFromActiveLayerMask,
    toggleLayerMaskEnabled,
  });

  const layerColorItem = (colorLabel: LayerColorLabel, label: string): DropdownItem => ({
    label: 'Label: ' + label,
    checked: activeLayer?.colorLabel === colorLabel,
    disabled: !hasActiveLayer,
    onSelect: () => {
      if (activeLayer) {
        setLayerColorLabel(activeLayer.id, colorLabel);
      }
    },
  });

  // Locked by a group it is in, not by itself: the reason has to name the group.
  const heldByGroup = Boolean(document && activeLayer && !activeLayer.locked && layerHasLockedAncestry(document, activeLayer));
  const heldRow = heldByGroup ? { disabledReason: LAYER_TRANSFORM_COPY.unlockGroup } : {};
  const layerAlignmentDisabledReason = !hasDocument
    ? noDocumentReason
    : !activeLayer
      ? 'Select a raster or text layer before aligning it'
      : activeLayer.type !== 'raster'
        ? 'Select a raster or text layer before aligning it'
        : activeLayer.locked
          ? 'Unlock the active layer before aligning it'
          : heldRow.disabledReason;
  // Transform rows share the align rows' gate but must not borrow their verb.
  const layerTransformDisabledReason = !hasDocument
    ? noDocumentReason
    : !activeLayer || activeLayer.type !== 'raster'
      ? LAYER_TRANSFORM_COPY.needsLayer
      : activeLayer.locked
        ? LAYER_TRANSFORM_COPY.unlockLayer
        : heldRow.disabledReason;
  const selectionLayerAlignmentDisabledReason = !hasDocument
    ? noDocumentReason
    : !hasSelection
      ? 'Make a selection before aligning a layer to it'
      : layerAlignmentDisabledReason;

  const layerAlignItem = (
    item: { kind: LayerAlignKind; label: string },
    target: LayerAlignTarget,
  ): DropdownItem => ({
    label: item.label,
    disabled: target === 'selection' ? !canAlignLayerToSelection : !canAlignLayer,
    disabledReason: target === 'selection' ? selectionLayerAlignmentDisabledReason : layerAlignmentDisabledReason,
    onSelect: () => editActiveLayer((layerId) => alignLayer(layerId, item.kind, target)),
  });
  const layerAnchorItem = (
    item: { anchor: LayerAnchor; label: string },
    target: LayerAlignTarget,
  ): DropdownItem => {
    const label = 'Snap Layer to ' + (target === 'selection' ? 'Selection ' : 'Canvas ') + item.label;

    return {
      label,
      disabled: target === 'selection' ? !canAlignLayerToSelection : !canAlignLayer,
      disabledReason: target === 'selection' ? selectionLayerAlignmentDisabledReason : layerAlignmentDisabledReason,
      onSelect: () => editActiveLayer((layerId) => snapLayerToAnchor(layerId, item.anchor, target)),
    };
  };

  const toggleClippingMaskItem: DropdownItem = {
    commandId: 'editor.layer.create-clipping-mask',
    disabled: !activeLayer || (!activeLayer.clipToBelow && !activeLayerCanClip),
    disabledReason: !hasDocument
      ? noDocumentReason
      : !activeLayer
      ? 'Select a layer first'
      : !activeLayer.clipToBelow && !activeLayerCanClip
        ? 'Needs a pixel layer or group below it'
        : undefined,
    label: activeLayer?.clipToBelow ? 'Release Clipping Mask' : 'Create Clipping Mask',
    shortcut: SHORTCUTS.toggleClippingMask,
    onSelect: () => activeLayer && setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow),
  };

  const mergeRows: DropdownItem[] = [
    {
      label: 'Merge Down',
      sideEffect: 'destructive',
      shortcut: mergeKeyMergesSelection ? undefined : SHORTCUTS.mergeDown,
      disabled: !canMergeDown,
      disabledReason: mergeDownMeta.disabledReason,
      onSelect: mergeDownOrSelection,
    },
    {
      commandId: 'editor.layer.merge-layers',
      humanOnly: true,
      label: mergeLayersMeta.label,
      sideEffect: 'destructive',
      shortcut: mergeKeyMergesSelection ? SHORTCUTS.mergeDown : undefined,
      disabled: !mergeLayersMeta.plan,
      disabledReason: mergeLayersMeta.disabledReason,
      onSelect: () => actions?.mergeLayers('selected'),
    },
    {
      commandId: 'editor.layer.merge-visible',
      humanOnly: true,
      label: mergeVisibleMeta.label,
      sideEffect: 'destructive',
      disabled: !mergeVisibleMeta.plan,
      disabledReason: mergeVisibleMeta.disabledReason,
      onSelect: () => actions?.mergeLayers('visible'),
    },
    {
      label: 'Stamp Visible',
      disabled: !canStampVisible,
      disabledReason: stampVisibleMeta.disabledReason,
      onSelect: () => actions?.stampVisible(),
    },
    stampSelectedRow(actions, mergeLayersMeta),
  ];

  return {
    label: 'Layer',
    items: [
      { label: 'New Layer…', opensDialog: true, shortcut: SHORTCUTS.newLayer, disabled: !hasDocument, onSelect: openNewLayerDialog },
      {
        label: 'New Adjustment Layer',
        children: [
          addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
          addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
          addAdjustmentLayerItem('New Exposure Adjustment Layer', 'exposure'),
          addAdjustmentLayerItem('New Hue-Saturation Adjustment Layer', 'hue-saturation'),
          addAdjustmentLayerItem('New White Balance Adjustment Layer', 'color-temperature'),
        ],
      },
      { label: 'Add from Another Photo…', commandId: 'editor.layer.add-from-another-photo', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: openAddFromAnotherPhoto },
      { label: 'Add Text Layer…', opensDialog: true, disabled: !hasDocument, onSelect: openTextLayerDialog },
      { label: 'Words on Photo…', opensDialog: true, disabled: !hasDocument, onSelect: () => useWordsOnPhotoStore.getState().setOpen(true) },
      { label: 'Add Badge…', opensDialog: true, disabled: !hasDocument, onSelect: () => useBadgePanelStore.getState().setOpen(true) },
      { label: 'Add QR Code…', opensDialog: true, disabled: !hasDocument, onSelect: () => useCodeDialogStore.getState().openNew() },
      {
        commandId: 'editor.layer.turn-into-shapes',
        label: 'Turn into Shapes…',
        opensDialog: true,
        sideEffect: 'reversible-edit',
        disabled: !hasDocument,
        disabledReason: !hasDocument ? noDocumentReason : undefined,
        onSelect: () => openTurnIntoShapes(),
      },
      ...photoFrameRows({ hasDocument, hasPhotoLayout, noDocumentReason, openPhotoLayout }),
      { label: '-' },
      { label: 'Rename Layer…', opensDialog: true, disabled: !hasActiveLayer, onSelect: openRenameLayerDialog },
      {
        label: 'Duplicate',
        children: [
          // Cmd/Ctrl+J: the selected pixels on a new layer, or the whole layer when nothing is selected.
          { label: 'Layer via Copy', commandId: 'editor.layer.layer-via-copy', shortcut: SHORTCUTS.duplicateLayer, disabled: !hasActiveLayer, onSelect: openLayerViaCopy },
          { label: 'Layer via Cut', commandId: 'editor.layer.layer-via-cut', shortcut: SHORTCUTS.layerViaCut, disabled: !canCutPixels || !hasSelection, disabledReason: canCutPixels ? MASK_COMMAND_COPY.noSelection : 'Select an unlocked pixel layer first', onSelect: () => cutSelectionToLayer(actions?.showToast) },
          { label: 'Duplicate Layer', commandId: 'editor.layer.duplicate-layer', disabled: !hasActiveLayer, onSelect: openDuplicateLayerDialog },
          { label: 'Duplicate Layer With Options…', commandId: 'editor.layer.duplicate-layer-with-options', opensDialog: true, disabled: !hasActiveLayer, onSelect: openDuplicateLayerOptionsDialog },
        ],
      },
      { label: 'Delete Layer', sideEffect: 'destructive', tone: 'danger', disabled: !hasActiveLayer, onSelect: deleteLayer },
      { label: '-' },
      { label: 'Masks', children: maskRows },
      putBehindItem,
      putOnSurfaceItem,
      // Only an adjustment layer has more than one choice here; any other layer gets the clipping toggle itself.
      activeLayer?.type === 'adjustment' ? {
        label: 'Adjustment Scope',
        children: [
          {
            checked: activeLayer.adjustmentScope === 'backdrop',
            disabled: activeLayer.adjustmentScope === 'backdrop',
            disabledReason: activeLayer.adjustmentScope === 'backdrop' ? 'Current scope' : undefined,
            label: 'Backdrop',
            onSelect: () => setAdjustmentScope(activeLayer.id, 'backdrop'),
          },
          {
            checked: activeLayer.adjustmentScope === 'group',
            disabled: !activeLayerParentIsGroup || activeLayer.adjustmentScope === 'group',
            disabledReason: !activeLayerParentIsGroup
              ? 'Move the adjustment into a group first'
              : activeLayer.adjustmentScope === 'group'
                ? 'Current scope'
                : undefined,
            label: 'Parent Group',
            onSelect: () => setAdjustmentScope(activeLayer.id, 'group'),
          },
          {
            checked: activeLayer.adjustmentScope === 'clipping-base',
            disabled: !activeLayerCanClip || activeLayer.adjustmentScope === 'clipping-base',
            disabledReason: !activeLayerCanClip
              ? 'Place the adjustment above a pixel layer or group first'
              : activeLayer.adjustmentScope === 'clipping-base'
                ? 'Current scope'
                : undefined,
            label: 'Clipping Base',
            onSelect: () => setAdjustmentScope(activeLayer.id, 'clipping-base'),
          },
        ],
      } : toggleClippingMaskItem,
      { label: CONTACT_SHADOW_COPY.menu, commandId: 'editor.layer.add-contact-shadow', sideEffect: 'reversible-edit',
        disabled: !canCutPixels || activeLayer?.clipToBelow || !activeLayer?.visible,
        disabledReason: !hasDocument ? noDocumentReason : !canCutPixels || activeLayer?.clipToBelow ? CONTACT_SHADOW_COPY.needsLayer : !activeLayer?.visible ? CONTACT_SHADOW_COPY.hiddenLayer : undefined,
        onSelect: () => actions?.addContactShadow() },
      { label: '-' },
      {
        label: 'Transform',
        children: [
          // 'Fit ...' scales the layer here rather than moving the camera,
          // so these are document mutations, not View-menu zoom commands.
          {
            label: 'Fit Layer to Canvas',
            sideEffect: 'reversible-edit',
            disabled: !canFitPixelLayer,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Fit Layer to Canvas'),
            onSelect: () => editActiveLayer((layerId) => fitLayerToBounds(layerId)),
          },
          {
            label: 'Fit Layer to Selection',
            sideEffect: 'reversible-edit',
            disabled: !canFitPixelLayerToSelection,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Fit Layer to Selection'),
            onSelect: () => editActiveLayer((layerId) => fitLayerToBounds(layerId, 'selection')),
          },
          {
            label: 'Fill Layer to Canvas',
            disabled: !canFitPixelLayer,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Fill Layer to Canvas'),
            onSelect: () => editActiveLayer((layerId) => fillLayerToBounds(layerId)),
          },
          {
            label: 'Fill Layer to Selection',
            disabled: !canFitPixelLayerToSelection,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Fill Layer to Selection'),
            onSelect: () => editActiveLayer((layerId) => fillLayerToBounds(layerId, 'selection')),
          },
          {
            label: 'Crop Layer to Canvas',
            sideEffect: 'destructive',
            disabled: !canCropPixelLayer,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Crop Layer to Canvas'),
            ...blockedRow(layerBlocks.cropCanvas),
            onSelect: () => editActiveLayer((layerId) => cropLayerToBounds(layerId)),
          },
          {
            label: 'Crop Layer to Selection',
            sideEffect: 'destructive',
            disabled: !canCropPixelLayerToSelection,
            disabledReason: heldRow.disabledReason ?? paletteDisabledReason('Layer', 'Crop Layer to Selection'),
            ...blockedRow(layerBlocks.cropSelection),
            onSelect: () => editActiveLayer((layerId) => cropLayerToBounds(layerId, 'selection')),
          },
          { label: '-' },
          {
            label: 'Reset Layer Transform',
            disabled: !canAlignLayer,
            disabledReason: layerTransformDisabledReason,
            onSelect: () => editActiveLayer((layerId) => resetLayerTransform(layerId)),
          },
          {
            label: 'Flip Layer Horizontal',
            disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
            disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
            onSelect: () => editActiveLayer((layerId) => flipLayerOrSet(layerId, 'horizontal')),
          },
          {
            label: 'Flip Layer Vertical',
            disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
            disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
            onSelect: () => editActiveLayer((layerId) => flipLayerOrSet(layerId, 'vertical')),
          },
          {
            label: 'Rotate Layer 90° CCW',
            disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
            disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
            onSelect: () => editActiveLayer((layerId) => rotateLayerOrSet(layerId, -90)),
          },
          {
            label: 'Rotate Layer 90° CW',
            disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
            disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
            onSelect: () => editActiveLayer((layerId) => rotateLayerOrSet(layerId, 90)),
          },
        ],
      },
      {
        label: 'Align & Snap',
        children: [
          {
            label: 'Center Layer in Canvas',
            disabled: !canAlignLayer,
            disabledReason: layerAlignmentDisabledReason,
            onSelect: () => editActiveLayer((layerId) => centerLayer(layerId)),
          },
          { label: 'Align to Canvas', children: layerCanvasAlignItems.map((item) => layerAlignItem(item, 'canvas')) },
          { label: 'Snap to Canvas', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'canvas')) },
          { label: '-' },
          {
            label: 'Center Layer in Selection',
            disabled: !canAlignLayerToSelection,
            disabledReason: selectionLayerAlignmentDisabledReason,
            onSelect: () => editActiveLayer((layerId) => centerLayer(layerId, 'selection')),
          },
          { label: 'Align to Selection', children: layerSelectionAlignItems.map((item) => layerAlignItem(item, 'selection')) },
          { label: 'Snap to Selection', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'selection')) },
        ],
      },
      {
        label: 'Arrange',
        ...(hasActiveLayer && layerBlocks.moveUp && layerBlocks.moveDown ? { disabled: true, disabledReason: MENU_BAR_COPY.nothingToArrange } : {}),
        children: [
          { label: 'Move Layer Up', shortcut: SHORTCUTS.moveLayerUp, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveUp), onSelect: () => moveActiveLayer(1) },
          { label: 'Move Layer Down', shortcut: SHORTCUTS.moveLayerDown, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveDown), onSelect: () => moveActiveLayer(-1) },
          { label: 'Move Layer to Top', shortcut: SHORTCUTS.moveLayerToTop, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveUp), onSelect: () => moveActiveLayerToBoundary(1) },
          { label: 'Move Layer to Bottom', shortcut: SHORTCUTS.moveLayerToBottom, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveDown), onSelect: () => moveActiveLayerToBoundary(-1) },
        ],
      },
      { label: '-' },
      {
        label: 'Groups',
        children: [
          { label: 'New Group…', opensDialog: true, disabled: !hasDocument, onSelect: openNewGroupDialog },
          { label: 'Group Layer', disabled: !hasActiveLayer, onSelect: () => groupActiveLayer(false) },
          {
            commandId: 'editor.layer.group-selected-layers',
            label: 'Group Selected Layers',
            shortcut: SHORTCUTS.groupLayer,
            disabled: selectedLayerIds.length <= 1,
            disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
            onSelect: () => groupActiveLayer(),
          },
          { label: 'Ungroup Layer', opensDialog: true, shortcut: SHORTCUTS.ungroupLayer, disabled: activeLayer?.type !== 'group' || ungroupLockedReason !== undefined,
            ...(activeLayer?.type === 'group' && ungroupLockedReason ? { disabledReason: ungroupLockedReason } : {}), onSelect: () => activeLayer && ungroupOrAsk(activeLayer.id) },
          {
            label: collapseAllGroupsMeta.label,
            sideEffect: 'view',
            disabled: collapseAllGroupsMeta.disabled,
            disabledReason: collapseAllGroupsMeta.disabledReason,
            onSelect: () => setAllGroupsCollapsed(true),
          },
          {
            label: expandAllGroupsMeta.label,
            sideEffect: 'view',
            disabled: expandAllGroupsMeta.disabled,
            disabledReason: expandAllGroupsMeta.disabledReason,
            onSelect: () => setAllGroupsCollapsed(false),
          },
          {
            label: 'Set Group Pass-through',
            disabled: !canSetGroupPassThrough,
            onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'pass-through', false),
          },
          {
            label: 'Set Group Normal',
            disabled: !canSetGroupNormal,
            onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'normal', false),
          },
        ],
      },
      {
        commandId: 'editor.layer.line-up-photos',
        label: 'Line Up Photos…',
        opensDialog: true,
        sideEffect: 'reversible-edit',
        disabled: lineUpPhotosMeta.disabled,
        disabledReason: !hasDocument ? noDocumentReason : lineUpPhotosMeta.disabledReason,
        onSelect: () => openLineUpPhotos(),
      },
      {
        label: 'Selected Layers',
        ...(selectedLayerIds.length > 1 ? {} : { disabled: true, disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers }),
        children: [
          {
            commandId: 'editor.layer.duplicate-selected-layers',
            label: 'Duplicate Selected Layers',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
            onSelect: () => requestLayerDuplicate(true, true),
          },
          {
            commandId: 'editor.layer.delete-selected-layers',
            label: 'Delete Selected Layers',
            sideEffect: 'destructive',
            tone: 'danger',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
            onSelect: deleteSelectedLayers,
          },
          {
            commandId: 'editor.layer.toggle-selected-layers',
            label: activeLayer?.visible === false ? 'Show Selected Layers' : 'Hide Selected Layers',
            sideEffect: 'reversible-edit',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
            onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible),
          },
          {
            commandId: 'editor.layer.toggle-selected-layer-locks',
            label: activeLayer?.locked ? 'Unlock Selected Layers' : 'Lock Selected Layers',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
            onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked),
          },
          {
            commandId: 'editor.layer.merge-exposure-fusion',
            label: exposureFusionMeta.label,
            sideEffect: 'reversible-edit',
            disabled: exposureFusionMeta.disabled,
            disabledReason: !hasDocument ? noDocumentReason : exposureFusionMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('exposure-fusion'),
          },
          {
            commandId: 'editor.layer.focus-stack',
            label: focusStackMeta.label,
            sideEffect: 'reversible-edit',
            disabled: focusStackMeta.disabled,
            disabledReason: !hasDocument ? noDocumentReason : focusStackMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('focus-stack'),
          },
          {
            commandId: 'editor.layer.take-people-away',
            label: takePeopleAwayMeta.label,
            sideEffect: 'reversible-edit',
            disabled: takePeopleAwayMeta.disabled,
            disabledReason: !hasDocument ? noDocumentReason : takePeopleAwayMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('take-people-away'),
          },
          {
            commandId: 'editor.layer.less-noise',
            label: lessNoiseMeta.label,
            sideEffect: 'reversible-edit',
            disabled: lessNoiseMeta.disabled,
            disabledReason: !hasDocument ? noDocumentReason : lessNoiseMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('less-noise'),
          },
        ],
      },
      { label: 'Merge', children: mergeRows, ...refusedWhole(mergeRows, mergeDownMeta.disabledReason) },
      {
        label: 'Visibility, Lock & Label',
        children: [
          // Layer visibility is document state: these add no History step, but they are
          // saved, mark the photo unsaved, and change what exports.
          // Inference read the leading Show/Hide as a View-menu camera verb and
          // reported them to agents as 'view' — i.e. as changing nothing.
          {
            commandId: 'editor.layer.toggle-layer',
            label: activeLayer?.visible === false ? 'Show Layer' : 'Hide Layer',
            sideEffect: 'reversible-edit',
            disabled: !hasActiveLayer,
            onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible, false),
          },
          { commandId: 'editor.layer.toggle-only-this-layer', label: 'Show Only This Layer', sideEffect: 'reversible-edit', disabled: !hasActiveLayer, onSelect: () => activeLayer && isolateLayerVisibility(activeLayer.id) },
          { commandId: 'editor.layer.toggle-all-layers', label: 'Show All Layers', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: showAllLayers },
          {
            commandId: 'editor.layer.toggle-layer-lock',
            label: activeLayer?.locked ? 'Unlock Layer' : 'Lock Layer',
            disabled: !hasActiveLayer,
            onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked, false),
          },
          transparencyLockRow(activeLayer),
          { label: '-', groupLabel: 'Label' },
          ...layerColorOptions.map((option) => layerColorItem(option.value, option.label)),
        ],
      },
      { label: '-' },
      {
        label: 'Selection',
        children: [
          {
            label: 'Layer Bounds to Selection',
            disabled: !canLayerBoundsToSelection,
            disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before selecting its bounds',
            onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id),
          },
          {
            label: 'Add Layer Bounds to Selection',
            disabled: !canLayerBoundsToSelection,
            disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before adding its bounds to the selection',
            onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'add'),
          },
          {
            label: 'Subtract Layer Bounds from Selection',
            disabled: !canCombineLayerBoundsWithSelection,
            disabledReason: !hasDocument
              ? noDocumentReason
              : !hasSelection
                ? 'Make a selection before subtracting layer bounds from it'
                : 'Select a non-group layer before subtracting its bounds from the selection',
            onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'subtract'),
          },
          {
            label: 'Intersect Layer Bounds with Selection',
            disabled: !canCombineLayerBoundsWithSelection,
            disabledReason: !hasDocument
              ? noDocumentReason
              : !hasSelection
                ? 'Make a selection before intersecting layer bounds with it'
                : 'Select a non-group layer before intersecting its bounds with the selection',
            onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'intersect'),
          },
        ],
      },
      {
        label: 'Specialist Tools',
        children: [
          {
            label: 'Text',
            children: [
              { label: 'Center Text in Canvas', disabled: !canCenterText, ...heldRow, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId)) },
              { label: 'Center Text Horizontally', disabled: !canCenterText, ...heldRow, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId, 'horizontal')) },
              { label: 'Center Text Vertically', disabled: !canCenterText, ...heldRow, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId, 'vertical')) },
              // Resizes the text layer — a document mutation, despite the
              // 'Fit' prefix the View menu uses for camera framing.
              { label: 'Fit Text to Canvas', sideEffect: 'reversible-edit', disabled: !canFitText, ...heldRow, onSelect: () => editActiveLayer((layerId) => fitTextLayerToBounds(layerId)) },
              { label: 'Fit Text to Selection', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, ...heldRow, onSelect: () => editActiveLayer((layerId) => fitTextLayerToBounds(layerId, 'selection')) },
              { label: 'Fit Text to Canvas Width', sideEffect: 'reversible-edit', disabled: !canFitText, ...heldRow, onSelect: () => editActiveLayer((layerId) => fitTextLayerToWidth(layerId)) },
              { label: 'Fit Text to Selection Width', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, ...heldRow, onSelect: () => editActiveLayer((layerId) => fitTextLayerToWidth(layerId, 'selection')) },
              { label: '-' },
              { label: 'Text to Selection', disabled: !canTextToSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId)) },
              { label: 'Add Text to Selection', disabled: !canTextToSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'add')) },
              { label: 'Subtract Text from Selection', disabled: !canCombineTextWithSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'subtract')) },
              { label: 'Intersect Text with Selection', disabled: !canCombineTextWithSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'intersect')) },
              { label: '-' },
              { label: 'Rasterize Text Layer', sideEffect: 'destructive', disabled: !canRasterizeText, ...heldRow, onSelect: () => editActiveLayer((layerId) => rasterizeTextLayer(layerId)) },
            ],
          },
          {
            label: 'Smart Object',
            children: [
              {
                label: 'Convert to Smart Object',
                sideEffect: 'reversible-edit',
                disabled: !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked || heldByGroup
                  || Boolean(activeLayer.smartObject) || Boolean(activeLayer.text) || Boolean(activeLayer.vector),
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : !activeLayer
                  ? 'Select a layer first'
                  : activeLayer.smartObject
                    ? 'This layer is already a Smart Object'
                    : activeLayer.text || activeLayer.vector
                      ? 'Text and shape layers already re-draw from their own contents'
                      : activeLayer.type !== 'raster'
                        ? 'Only pixel layers can become Smart Objects'
                        : activeLayer.locked ? 'This layer is locked' : heldRow.disabledReason,
                onSelect: () => activeLayer && convertToSmartObject(activeLayer.id),
              },
              {
                label: 'Edit Contents',
                sideEffect: 'external',
                disabled: !activeLayer?.smartObject || activeLayer.locked || heldByGroup,
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : !activeLayer?.smartObject
                  ? 'The selected layer is not a Smart Object'
                  : activeLayer.locked ? 'This layer is locked' : heldRow.disabledReason,
                onSelect: () => actions?.editSmartObjectContents(),
              },
              {
                label: smartObjectPreviewCopy.commitMenu,
                commandId: 'editor.layer.commit-contents',
                opensDialog: true,
                sideEffect: 'reversible-edit',
                disabled: !editingSmartObjectContents,
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : editingSmartObjectContents
                  ? undefined
                  : 'This tab is not editing Smart Object contents',
                onSelect: openSmartObjectCommitReview,
              },
              {
                // Undo restores the marker and the pixels never changed, so this is reversible.
                label: 'Rasterize Smart Object',
                sideEffect: 'reversible-edit',
                disabled: !activeLayer?.smartObject || activeLayer.locked || heldByGroup,
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : !activeLayer?.smartObject
                  ? 'The selected layer is not a Smart Object'
                  : activeLayer.locked ? 'This layer is locked' : heldRow.disabledReason,
                onSelect: () => activeLayer && rasterizeSmartObject(activeLayer.id),
              },
            ],
          },
          {
            label: 'Vector',
            children: [
              {
                label: 'Vector Path to Selection',
                sideEffect: 'reversible-edit',
                disabled: !canVectorPathToSelection,
                disabledReason: !hasDocument ? noDocumentReason : vectorPathToSelectionDisabledReason(activeLayer) ?? undefined,
                onSelect: () => activeLayer && vectorLayerToSelection(activeLayer.id),
              },
              {
                // Undo restores the sidecar, so this is reversible rather than
                // destructive — the classification is declared here, not inferred.
                label: 'Rasterize Vector Layer',
                sideEffect: 'reversible-edit',
                disabled: !canRasterizeVector,
                disabledReason: !hasDocument ? noDocumentReason : rasterizeVectorLayerDisabledReason(activeLayer) ?? undefined,
                onSelect: () => activeLayer && rasterizeVectorLayer(activeLayer.id),
              },
            ],
          },
          {
            label: 'Copy as Code',
            children: [
              { label: 'Copy Layer Stack Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyLayerStackSummary },
              {
                label: 'Copy Layer Position CSS',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer CSS',
                onSelect: () => copyActiveLayerHandoff('css'),
              },
              {
                label: 'Copy Layer Position HTML',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer HTML',
                onSelect: () => copyActiveLayerHandoff('html'),
              },
              {
                label: 'Copy Layer Position HTML and CSS',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer HTML and CSS',
                onSelect: () => copyActiveLayerHandoff('html-css'),
              },
              { label: '-' },
              { label: 'Copy Text Content', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('text') },
              { label: 'Copy Text CSS', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('css') },
              { label: 'Copy Text HTML', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html') },
              { label: 'Copy Text HTML and CSS', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html-css') },
              { label: 'Copy Text SVG', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('svg') },
            ],
          },
        ],
      },
    ],
    // Adjustment layers show Backdrop / Parent Group / Clipping Base in the
    // Adjustment Scope submenu, so keep the pinned clipping-mask toggle
    // registered for Command Palette and saved recipes.
    paletteOnly: [...(activeLayer?.type === 'adjustment' ? [toggleClippingMaskItem] : []), ...hiddenMaskRows],
  };
}
