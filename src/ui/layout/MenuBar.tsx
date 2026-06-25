import { useCallback, useEffect, useMemo, useState } from 'react';

import { AlignCenter, AlignLeft, AlignRight, Bold, Box, FileUp, Italic, Search, X } from 'lucide-react';

import { cropToSelectionSummary } from '@/lib/cropToSelection';
import { canvasResizeSummary, imageScaleSummary } from '@/lib/dimensions';
import { exportExtension, type ExportFormat } from '@/lib/export/encode';
import { exportFileNamePreview, exportSummary, type ExportBackground } from '@/lib/export/summary';
import { flattenImageSummary } from '@/lib/flattenImage';
import {
  KEYBOARD_SHORTCUT_SECTIONS,
  SHORTCUTS,
  TOOL_LABELS,
  TOOL_SHORTCUTS,
  countShortcutRows,
  filterShortcutSections,
  shortcutSearchEmptyState,
  useGlobalKeymap,
} from '@/lib/keymap';
import { commandAliasKeywords, mergeCommandKeywords } from '@/lib/commandAliases';
import { commandPaletteLauncherMeta, type PaletteCommand } from '@/lib/commandPalette';
import { documentTopbarStatusMeta } from '@/lib/documentStats';
import { layerDeleteSummary, layerMaskApplySummary, layerMaskDeleteSummary } from '@/lib/layerDelete';
import { layerMergeDownSummary } from '@/lib/layerMerge';
import { duplicateLayerNameDraft } from '@/lib/layerNames';
import { duplicateLayerSetupSummary, newGroupSetupSummary, newLayerSetupSummary, renameLayerSetupSummary } from '@/lib/layerMeta';
import { opDefinitionsByCategory, type OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Layer, LayerColorLabel, TextContent } from '@/model/Layer';
import { DOCUMENT_SIZE_PRESETS, documentSetupSummary, presetMatchesSize, presetSizeLabel } from '@/lib/documentPresets';
import { preferencesSummary } from '@/lib/preferences';
import { projectFileNamePreview } from '@/lib/project/gimpshop';
import {
  filterRecentFiles,
  recentFileKindLabel,
  recentFilePickAgainMeta,
  recentFilesClearSummary,
  recentFilesEmptyState,
  recentFilesOverviewMeta,
  type RecentFileEntry,
  type RecentFilesEmptyState,
} from '@/lib/recent';
import { selectionAdjustSummary, type SelectionAdjustKind } from '@/lib/selectionAdjust';
import { DEFAULT_TEXT_FONT_FAMILY, TEXT_FONT_OPTIONS, textLayerSetupSummary } from '@/lib/textOptions';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/toolStatus';
import { nextZoomPercent } from '@/lib/viewportZoom';
import { workspaceResetSummary } from '@/lib/workspaceReset';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { CommandPalette } from '@/ui/layout/CommandPalette';
import { ConfirmDialog, Dialog, Dropdown, NumberInput, Select, Slider, ToggleGroup, Tooltip, type DropdownItem } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS, DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { useEditorStore, type CanvasAnchor, type LayerFill, type MaskFill, type NewDocumentFill, type PanelId, type ToolId } from '@/state/editorStore';

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Properties',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
};

const canvasAnchorOptions: Array<{ value: CanvasAnchor; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top', label: 'Top' },
  { value: 'top-right', label: 'Top right' },
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'bottom-right', label: 'Bottom right' },
];

const selectionAdjustLabels: Record<SelectionAdjustKind, string> = {
  feather: 'Feather Selection',
  grow: 'Grow Selection',
  shrink: 'Shrink Selection',
  border: 'Border Selection',
};

const selectionAdjustDefaults: Record<SelectionAdjustKind, number> = {
  feather: 12,
  grow: 8,
  shrink: 8,
  border: 6,
};

// Content-Aware Fill / Smooth Fill have a dedicated paletteDisabledReason branch
// (they also require a raster layer), so they are intentionally not in this set.
const selectionRequiredPaletteCommands = new Set(['Crop to Selection', 'Feather', 'Grow', 'Shrink', 'Border']);

function menuCommandTitle(item: DropdownItem): string {
  return item.label.replace(/^✓\s*/, '').replace(/\.{3}$/, '');
}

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

function projectFileNameDraft(documentName: string): string {
  const trimmed = documentName.trim() || 'Untitled';
  return /\.gimpshop$/i.test(trimmed) ? trimmed : trimmed + '.gimpshop';
}

function exportFileNameDraft(documentName: string, format: ExportFormat): string {
  const trimmed = documentName.trim() || 'Untitled';
  const withoutExtension = trimmed.replace(/\.(?:png|jpe?g|webp)$/i, '');
  return withoutExtension + '.' + exportExtension(format);
}

function layerNameDraft(existingNames: string[], base: string): string {
  const names = new Set(existingNames);
  let index = existingNames.length + 1;
  let name = base + ' ' + index.toString();

  while (names.has(name)) {
    index += 1;
    name = base + ' ' + index.toString();
  }

  return name;
}

export function MenuBar() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const viewport = useEditorStore((state) => state.viewport);
  const history = useEditorStore((state) => state.history);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const showPanels = useEditorStore((state) => state.showPanels);
  const showPerfHud = useEditorStore((state) => state.showPerfHud);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addGroup = useEditorStore((state) => state.addGroup);
  const duplicateActiveLayer = useEditorStore((state) => state.duplicateActiveLayer);
  const deleteActiveLayer = useEditorStore((state) => state.deleteActiveLayer);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const moveActiveLayer = useEditorStore((state) => state.moveActiveLayer);
  const moveActiveLayerToBoundary = useEditorStore((state) => state.moveActiveLayerToBoundary);
  const setLayerVisibility = useEditorStore((state) => state.setLayerVisibility);
  const isolateLayerVisibility = useEditorStore((state) => state.isolateLayerVisibility);
  const showAllLayers = useEditorStore((state) => state.showAllLayers);
  const setLayerLocked = useEditorStore((state) => state.setLayerLocked);
  const setLayerName = useEditorStore((state) => state.setLayerName);
  const setLayerColorLabel = useEditorStore((state) => state.setLayerColorLabel);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const deleteLayerMask = useEditorStore((state) => state.deleteLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const applyLayerMask = useEditorStore((state) => state.applyLayerMask);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const ungroupLayer = useEditorStore((state) => state.ungroupLayer);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const applyAutoLevels = useEditorStore((state) => state.applyAutoLevels);
  const applyAutoColor = useEditorStore((state) => state.applyAutoColor);
  const applyAutoContrast = useEditorStore((state) => state.applyAutoContrast);
  const applyAutoWhiteBalance = useEditorStore((state) => state.applyAutoWhiteBalance);
  const flipDocument = useEditorStore((state) => state.flipDocument);
  const rotateDocument = useEditorStore((state) => state.rotateDocument);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const selectAll = useEditorStore((state) => state.selectAll);
  const selectNone = useEditorStore((state) => state.selectNone);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const featherSelection = useEditorStore((state) => state.featherActiveSelection);
  const growSelection = useEditorStore((state) => state.growActiveSelection);
  const shrinkSelection = useEditorStore((state) => state.shrinkActiveSelection);
  const borderSelection = useEditorStore((state) => state.borderActiveSelection);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const clearRecentFiles = useEditorStore((state) => state.clearRecentFiles);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const resetColors = useEditorStore((state) => state.resetColors);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const togglePerfHud = useEditorStore((state) => state.togglePerfHud);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const resetWorkspace = useEditorStore((state) => state.resetWorkspace);
  const togglePanel = useEditorStore((state) => state.togglePanel);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [canvasDialogOpen, setCanvasDialogOpen] = useState(false);
  const [scaleDialogOpen, setScaleDialogOpen] = useState(false);
  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [recentDialogOpen, setRecentDialogOpen] = useState(false);
  const [preferencesDialogOpen, setPreferencesDialogOpen] = useState(false);
  const [newLayerDialogOpen, setNewLayerDialogOpen] = useState(false);
  const [newGroupDialogOpen, setNewGroupDialogOpen] = useState(false);
  const [duplicateLayerDialogOpen, setDuplicateLayerDialogOpen] = useState(false);
  const [renameLayerDialogOpen, setRenameLayerDialogOpen] = useState(false);
  const [textLayerDialogOpen, setTextLayerDialogOpen] = useState(false);
  const [saveAsDialogOpen, setSaveAsDialogOpen] = useState(false);
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const [clearHistoryDialogOpen, setClearHistoryDialogOpen] = useState(false);
  const [clearRecentDialogOpen, setClearRecentDialogOpen] = useState(false);
  const [cropToSelectionDialogOpen, setCropToSelectionDialogOpen] = useState(false);
  const [flattenImageDialogOpen, setFlattenImageDialogOpen] = useState(false);
  const [resetWorkspaceDialogOpen, setResetWorkspaceDialogOpen] = useState(false);
  const [deleteLayerId, setDeleteLayerId] = useState<string | null>(null);
  const [deleteMaskLayerId, setDeleteMaskLayerId] = useState<string | null>(null);
  const [applyMaskLayerId, setApplyMaskLayerId] = useState<string | null>(null);
  const [mergeDownLayerId, setMergeDownLayerId] = useState<string | null>(null);
  const [newWidth, setNewWidth] = useState(1600);
  const [newHeight, setNewHeight] = useState(1000);
  const [newDpi, setNewDpi] = useState(72);
  const [canvasWidth, setCanvasWidth] = useState(1600);
  const [canvasHeight, setCanvasHeight] = useState(1000);
  const [canvasAnchor, setCanvasAnchor] = useState<CanvasAnchor>('center');
  const [scaleWidth, setScaleWidth] = useState(1600);
  const [scaleHeight, setScaleHeight] = useState(1000);
  const [scaleAspectLocked, setScaleAspectLocked] = useState(true);
  const [scaleAspectRatio, setScaleAspectRatio] = useState(1.6);
  const [casDialogOpen, setCasDialogOpen] = useState(false);
  const [casWidth, setCasWidth] = useState(1600);
  const [casHeight, setCasHeight] = useState(1000);
  const [casAspectLocked, setCasAspectLocked] = useState(false);
  const [casAspectRatio, setCasAspectRatio] = useState(1.6);
  const [fill, setFill] = useState<NewDocumentFill>('transparent');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [exportQuality, setExportQuality] = useState(0.92);
  const [exportScale, setExportScale] = useState(1);
  const [exportBackground, setExportBackground] = useState<'transparent' | 'white' | 'black'>('transparent');
  const [exportFileName, setExportFileName] = useState('Untitled.png');
  const [newLayerName, setNewLayerName] = useState('Layer 1');
  const [newLayerFill, setNewLayerFill] = useState<LayerFill>('transparent');
  const [newGroupName, setNewGroupName] = useState('Group 1');
  const [duplicateLayerName, setDuplicateLayerName] = useState('Layer copy');
  const [renameLayerName, setRenameLayerName] = useState('');
  const [textLayerName, setTextLayerName] = useState('Text 1');
  const [textLayerContent, setTextLayerContent] = useState('New text');
  const [textLayerAlign, setTextLayerAlign] = useState<TextContent['align']>('left');
  const [textLayerBold, setTextLayerBold] = useState(true);
  const [textLayerFontFamily, setTextLayerFontFamily] = useState(DEFAULT_TEXT_FONT_FAMILY);
  const [textLayerFontSize, setTextLayerFontSize] = useState(48);
  const [textLayerItalic, setTextLayerItalic] = useState(false);
  const [textLayerLineHeight, setTextLayerLineHeight] = useState(1.25);
  const [textLayerColor, setTextLayerColor] = useState('#f2f2f4');
  const [saveAsName, setSaveAsName] = useState('Untitled.gimpshop');
  const [selectionAdjustDialogOpen, setSelectionAdjustDialogOpen] = useState(false);
  const [selectionAdjustKind, setSelectionAdjustKind] = useState<SelectionAdjustKind>('feather');
  const [selectionAdjustRadius, setSelectionAdjustRadius] = useState(12);

  const hasDocument = document !== null;
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const activeLayerIndex = activeLayer && document ? document.layers.findIndex((layer) => layer.id === activeLayer.id) : -1;
  const lowerLayer = activeLayer && document
    ? document.layers
        .slice(0, activeLayerIndex)
        .map((layer, index) => ({ layer, index }))
        .reverse()
        .find((entry) => entry.layer.parentId === activeLayer.parentId)?.layer ?? null
    : null;
  const hasActiveLayer = activeLayer !== null;
  const canCutPixels = activeLayer?.type === 'raster' && !activeLayer.locked;
  const canAddEffect = activeLayer !== null && activeLayer.type !== 'group';
  const canMergeDown = activeLayer !== null && lowerLayer !== null && activeLayer.type !== 'group' && lowerLayer.type !== 'group';
  const hasRasterBelow =
    activeLayer !== null && document !== null
      ? document.layers
          .slice(0, activeLayerIndex)
          .some((layer) => layer.parentId === activeLayer.parentId && layer.type === 'raster')
      : false;
  const canMatchColor = canCutPixels && hasRasterBelow;
  const canApplyMask = activeLayer !== null && activeLayer.hasMask && activeLayer.type === 'raster';
  const hasSelection = Boolean(document?.selection?.bounds);
  const canAddLayerMask = activeLayer !== null && !activeLayer.hasMask;
  const canAddLayerMaskFromSelection = canAddLayerMask && hasSelection;
  const undoLabel = history.undoStack[history.undoStack.length - 1]?.label ?? null;
  const redoLabel = history.redoStack[history.redoStack.length - 1]?.label ?? null;
  const currentWorkspaceResetSummary = useMemo(
    () => workspaceResetSummary({ collapsedPanels, showPanels, showPixelGrid, showRulers }),
    [collapsedPanels, showPanels, showPixelGrid, showRulers],
  );
  const pendingResetWorkspace = resetWorkspaceDialogOpen ? currentWorkspaceResetSummary : null;
  const canResetWorkspace = currentWorkspaceResetSummary !== null;
  const pendingClearRecent = useMemo(
    () => (clearRecentDialogOpen ? recentFilesClearSummary(recentFiles) : null),
    [clearRecentDialogOpen, recentFiles],
  );
  const pendingDeleteLayer = useMemo(() => layerDeleteSummary(document, deleteLayerId), [deleteLayerId, document]);
  const pendingDeleteMask = useMemo(() => layerMaskDeleteSummary(document, deleteMaskLayerId), [deleteMaskLayerId, document]);
  const pendingApplyMask = useMemo(() => layerMaskApplySummary(document, applyMaskLayerId), [applyMaskLayerId, document]);
  const pendingMergeDown = useMemo(() => layerMergeDownSummary(document, mergeDownLayerId), [document, mergeDownLayerId]);
  const pendingCropToSelection = useMemo(
    () => (cropToSelectionDialogOpen ? cropToSelectionSummary(document) : null),
    [cropToSelectionDialogOpen, document],
  );
  const pendingFlattenImage = useMemo(
    () => (flattenImageDialogOpen ? flattenImageSummary(document) : null),
    [document, flattenImageDialogOpen],
  );
  const canvasSizeHint = document
    ? canvasResizeSummary({
        anchor: canvasAnchor,
        height: canvasHeight,
        sourceHeight: document.height,
        sourceWidth: document.width,
        width: canvasWidth,
      })
    : undefined;
  const scaleSizeHint = document
    ? imageScaleSummary({
        aspectLocked: scaleAspectLocked,
        height: scaleHeight,
        sourceHeight: document.height,
        sourceWidth: document.width,
        width: scaleWidth,
      })
    : undefined;
  const casSizeHint = document
    ? imageScaleSummary({
        aspectLocked: casAspectLocked,
        height: casHeight,
        sourceHeight: document.height,
        sourceWidth: document.width,
        width: casWidth,
      })
    : undefined;

  useEffect(() => {
    if (!document) {
      return;
    }

    setCanvasWidth(document.width);
    setCanvasHeight(document.height);
    setScaleWidth(document.width);
    setScaleHeight(document.height);
    setScaleAspectRatio(document.height > 0 ? document.width / document.height : 1);
    setCasWidth(document.width);
    setCasHeight(document.height);
    setCasAspectRatio(document.height > 0 ? document.width / document.height : 1);
  }, [document]);

  const openNewDialog = useCallback(() => setNewDialogOpen(true), []);
  const openExportDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (currentDocument) {
      setExportScale(1);
      setExportBackground('transparent');
      setExportFileName(exportFileNameDraft(currentDocument.name, exportFormat));
      setExportDialogOpen(true);
    }
  }, [exportFormat]);

  const openNewLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setNewLayerName(layerNameDraft(currentDocument.layers.map((layer) => layer.name), 'Layer'));
    setNewLayerFill('transparent');
    setNewLayerDialogOpen(true);
  }, []);

  const openNewGroupDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setNewGroupName(layerNameDraft(currentDocument.layers.map((layer) => layer.name), 'Group'));
    setNewGroupDialogOpen(true);
  }, []);

  const openRenameLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!currentDocument || !layer) {
      return;
    }

    setRenameLayerName(layer.name);
    setRenameLayerDialogOpen(true);
  }, []);

  const openDuplicateLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!currentDocument || !layer) {
      return;
    }

    setDuplicateLayerName(duplicateLayerNameDraft(currentDocument.layers, layer));
    setDuplicateLayerDialogOpen(true);
  }, []);

  const openDeleteLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!layer) {
      return;
    }

    setDeleteMaskLayerId(null);
    setApplyMaskLayerId(null);
    setMergeDownLayerId(null);
    setDeleteLayerId(layer.id);
  }, []);

  const openApplyLayerMaskDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!layer?.hasMask || layer.type !== 'raster') {
      return;
    }

    setDeleteLayerId(null);
    setDeleteMaskLayerId(null);
    setMergeDownLayerId(null);
    setApplyMaskLayerId(layer.id);
  }, []);

  const openDeleteLayerMaskDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!layer?.hasMask) {
      return;
    }

    setDeleteLayerId(null);
    setApplyMaskLayerId(null);
    setMergeDownLayerId(null);
    setDeleteMaskLayerId(layer.id);
  }, []);

  const openCropToSelectionDialog = useCallback(() => {
    if (!cropToSelectionSummary(useEditorStore.getState().document)) {
      actions?.cropToSelection();
      return;
    }

    setCropToSelectionDialogOpen(true);
  }, [actions]);

  const openClearRecentDialog = useCallback(() => {
    if (useEditorStore.getState().recentFiles.length === 0) {
      return;
    }

    setClearRecentDialogOpen(true);
  }, []);

  const openResetWorkspaceDialog = useCallback(() => {
    const state = useEditorStore.getState();

    if (!workspaceResetSummary({
      collapsedPanels: state.collapsedPanels,
      showPanels: state.showPanels,
      showPixelGrid: state.showPixelGrid,
      showRulers: state.showRulers,
    })) {
      return;
    }

    setResetWorkspaceDialogOpen(true);
  }, []);

  const openFlattenImageDialog = useCallback(() => {
    setFlattenImageDialogOpen(true);
  }, []);

  const openMergeDownDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const activeLayerId = currentDocument?.activeLayerId ?? null;

    if (!layerMergeDownSummary(currentDocument, activeLayerId)) {
      actions?.mergeDown();
      return;
    }

    setDeleteLayerId(null);
    setDeleteMaskLayerId(null);
    setApplyMaskLayerId(null);
    setMergeDownLayerId(activeLayerId);
  }, [actions]);

  const confirmDeleteLayer = () => {
    if (!pendingDeleteLayer) {
      return;
    }

    setActiveLayer(pendingDeleteLayer.layerId);
    deleteActiveLayer();
    setDeleteLayerId(null);
  };

  const confirmDeleteMask = () => {
    if (!pendingDeleteMask) {
      return;
    }

    setActiveLayer(pendingDeleteMask.layerId);
    deleteLayerMask(pendingDeleteMask.layerId);
    setDeleteMaskLayerId(null);
  };

  const confirmApplyMask = () => {
    if (!pendingApplyMask) {
      return;
    }

    setActiveLayer(pendingApplyMask.layerId);
    applyLayerMask(pendingApplyMask.layerId);
    setApplyMaskLayerId(null);
  };

  const confirmMergeDown = () => {
    if (!pendingMergeDown) {
      return;
    }

    setActiveLayer(pendingMergeDown.activeLayerId);
    actions?.mergeDown();
    setMergeDownLayerId(null);
  };

  const confirmCropToSelection = () => {
    actions?.cropToSelection();
    setCropToSelectionDialogOpen(false);
  };

  const confirmClearRecent = () => {
    clearRecentFiles();
    setClearRecentDialogOpen(false);
  };

  const confirmResetWorkspace = () => {
    resetWorkspace();
    setResetWorkspaceDialogOpen(false);
  };

  const confirmFlattenImage = () => {
    actions?.flattenImage();
    setFlattenImageDialogOpen(false);
  };

  const openTextLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setTextLayerName(layerNameDraft(currentDocument.layers.map((layer) => layer.name), 'Text'));
    setTextLayerContent('New text');
    const editorState = useEditorStore.getState();
    setTextLayerAlign(editorState.toolOptions.textAlign);
    setTextLayerBold(editorState.toolOptions.textBold);
    setTextLayerFontFamily(editorState.toolOptions.textFontFamily);
    setTextLayerFontSize(editorState.toolOptions.textFontSize);
    setTextLayerItalic(editorState.toolOptions.textItalic);
    setTextLayerLineHeight(editorState.toolOptions.textLineHeight);
    setTextLayerColor(editorState.foregroundColor);
    setTextLayerDialogOpen(true);
  }, []);

  const openSaveAsDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setSaveAsName(savedProjectName ?? projectFileNameDraft(currentDocument.name));
    setSaveAsDialogOpen(true);
  }, [savedProjectName]);

  const setScaleAspectLock = useCallback((locked: boolean) => {
    if (locked && scaleHeight > 0) {
      setScaleAspectRatio(scaleWidth / scaleHeight);
    }

    setScaleAspectLocked(locked);
  }, [scaleHeight, scaleWidth]);

  const setLinkedScaleWidth = useCallback((width: number) => {
    const nextWidth = Math.max(1, Math.round(width));
    setScaleWidth(nextWidth);

    if (scaleAspectLocked) {
      setScaleHeight(Math.max(1, Math.round(nextWidth / scaleAspectRatio)));
    }
  }, [scaleAspectLocked, scaleAspectRatio]);

  const setLinkedScaleHeight = useCallback((height: number) => {
    const nextHeight = Math.max(1, Math.round(height));
    setScaleHeight(nextHeight);

    if (scaleAspectLocked) {
      setScaleWidth(Math.max(1, Math.round(nextHeight * scaleAspectRatio)));
    }
  }, [scaleAspectLocked, scaleAspectRatio]);

  const setCasAspectLock = useCallback((locked: boolean) => {
    if (locked && casHeight > 0) {
      setCasAspectRatio(casWidth / casHeight);
    }

    setCasAspectLocked(locked);
  }, [casHeight, casWidth]);

  const setLinkedCasWidth = useCallback((width: number) => {
    const nextWidth = Math.max(1, Math.round(width));
    setCasWidth(nextWidth);

    if (casAspectLocked) {
      setCasHeight(Math.max(1, Math.round(nextWidth / casAspectRatio)));
    }
  }, [casAspectLocked, casAspectRatio]);

  const setLinkedCasHeight = useCallback((height: number) => {
    const nextHeight = Math.max(1, Math.round(height));
    setCasHeight(nextHeight);

    if (casAspectLocked) {
      setCasWidth(Math.max(1, Math.round(nextHeight * casAspectRatio)));
    }
  }, [casAspectLocked, casAspectRatio]);

  const openSelectionAdjustDialog = useCallback((kind: SelectionAdjustKind) => {
    if (!useEditorStore.getState().document?.selection?.bounds) {
      return;
    }

    setSelectionAdjustKind(kind);
    setSelectionAdjustRadius(selectionAdjustDefaults[kind]);
    setSelectionAdjustDialogOpen(true);
  }, []);

  const dialogActions = useMemo(
    () => ({
      toggleCommandPalette: () => setCommandPaletteOpen((open) => !open),
      openNewDocument: openNewDialog,
      openNewLayer: openNewLayerDialog,
      openExport: openExportDialog,
      openMergeDown: openMergeDownDialog,
    }),
    [openExportDialog, openMergeDownDialog, openNewDialog, openNewLayerDialog],
  );

  useGlobalKeymap(actions, dialogActions);

  const addEffectItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !canAddEffect,
    onSelect: () => addEffectToActiveLayer(type),
  });

  const addAdjustmentLayerItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
    label,
    disabled: !hasDocument,
    onSelect: () => addAdjustmentLayer(type),
  });

  const opItemsForCategories = (categories: OpCategory[]): DropdownItem[] => {
    const groups = opDefinitionsByCategory().filter((group) => categories.includes(group.category) && group.ops.length > 0);
    const items: DropdownItem[] = [];

    groups.forEach((group, index) => {
      if (index > 0) {
        items.push({ label: '-' });
      }

      for (const op of group.ops) {
        items.push(addEffectItem(op.label, op.type));
      }
    });

    return items;
  };

  const maskItem = (label: string, fillMode: MaskFill): DropdownItem => ({
    label,
    disabled: fillMode === 'selection' ? !canAddLayerMaskFromSelection : !canAddLayerMask,
    onSelect: () => addLayerMask(fillMode),
  });

  const layerColorItem = (colorLabel: LayerColorLabel, label: string): DropdownItem => ({
    label: (activeLayer?.colorLabel === colorLabel ? '✓ ' : '') + 'Label: ' + label,
    disabled: !hasActiveLayer,
    onSelect: () => {
      if (activeLayer) {
        setLayerColorLabel(activeLayer.id, colorLabel);
      }
    },
  });

  const panelItem = (panel: PanelId): DropdownItem => ({
    label: (collapsedPanels[panel] ? 'Show ' : 'Hide ') + panelLabels[panel] + ' Panel',
    onSelect: () => togglePanel(panel),
  });

  const paletteDisabledReason = (menuLabel: string, title: string): string => {
    const documentReason = 'Open or create a document first';
    const layerReason = 'Select a layer first';
    const selectionReason = 'Make a selection first';
    const currentStateReason = 'Unavailable in the current document state';

    if (title.startsWith('Undo') || title === 'Step Backward') {
      return 'Nothing to undo';
    }

    if (title.startsWith('Redo') || title === 'Step Forward') {
      return 'Nothing to redo';
    }

    if (title === 'Clear History') {
      return 'No undo or redo history';
    }

    if (title === 'Reset Workspace') {
      return 'Workspace already matches the default layout';
    }

    if (title === 'Cut Pixels') {
      if (!activeLayer) {
        return 'Select an unlocked raster layer first';
      }

      if (activeLayer.type !== 'raster') {
        return 'Select a raster layer first';
      }

      if (activeLayer.locked) {
        return 'Unlock the active raster layer first';
      }

      return currentStateReason;
    }

    if (title === 'Merge Down') {
      return 'Select a non-group layer above another non-group layer';
    }

    if (title === 'Ungroup Layer') {
      return 'Select a group layer first';
    }

    if (title.includes('Layer Mask') || title.includes('Mask from Selection')) {
      if (!activeLayer) {
        return layerReason;
      }

      if (title === 'Add Mask from Selection' && !hasSelection) {
        return selectionReason;
      }

      if (title.startsWith('Add') && activeLayer.hasMask) {
        return 'Active layer already has a mask';
      }

      if (!activeLayer.hasMask) {
        return 'Add a layer mask first';
      }

      if (title === 'Apply Layer Mask' && activeLayer.type !== 'raster') {
        return 'Select a raster layer with a mask first';
      }

      return currentStateReason;
    }

    if (menuLabel === 'Filter' || title.startsWith('Auto ')) {
      if (!activeLayer) {
        return layerReason;
      }

      if (activeLayer.type === 'group') {
        return 'Select a non-group layer first';
      }

      return currentStateReason;
    }

    if (title === 'Content-Aware Fill' || title === 'Smooth Fill (Poisson)') {
      if (!activeLayer || activeLayer.type !== 'raster') {
        return 'Select a raster layer first';
      }
      if (activeLayer.locked) {
        return 'Unlock the active raster layer first';
      }
      return selectionReason;
    }

    if (
      title.startsWith('Adaptive Equalize') ||
      title === 'Dehaze' ||
      title === 'Surface Blur' ||
      title === 'Pixel Sort' ||
      title === 'Quantize Colors' ||
      title === 'Dither (Floyd–Steinberg)' ||
      title === 'Superpixel Mosaic' ||
      title === 'Low Poly' ||
      title === 'Ink Sketch (XDoG)' ||
      title === 'Denoise (Non-Local Means)' ||
      title === 'Retinex (MSRCR)' ||
      title === 'Edge-Preserving Smooth (Anisotropic)' ||
      title === 'Stipple (Weighted Voronoi)' ||
      title === 'Painterly (Anisotropic Kuwahara)' ||
      title === 'CMYK Halftone' ||
      title === 'Canny Edges' ||
      title === 'Normal Map' ||
      title === 'Total Variation Denoise' ||
      title === 'Crosshatch Sketch' ||
      title === 'Median Filter' ||
      title === 'Pixel Art' ||
      title === 'Equalize' ||
      title === 'Match Color to Layer Below'
    ) {
      if (!activeLayer || activeLayer.type !== 'raster') {
        return 'Select a raster layer first';
      }
      if (activeLayer.locked) {
        return 'Unlock the active raster layer first';
      }
      if (title === 'Match Color to Layer Below' && !hasRasterBelow) {
        return 'No raster layer below to match colour from';
      }
      return currentStateReason;
    }

    if (selectionRequiredPaletteCommands.has(title)) {
      return !hasDocument ? documentReason : selectionReason;
    }

    if (menuLabel === 'Layer') {
      if (!hasDocument && (title.startsWith('New ') || title === 'Show All Layers')) {
        return documentReason;
      }

      return !activeLayer ? layerReason : currentStateReason;
    }

    if (menuLabel === 'File' || menuLabel === 'Image' || menuLabel === 'Select' || menuLabel === 'View') {
      return documentReason;
    }

    return currentStateReason;
  };

  const menus: Array<{ label: string; items: DropdownItem[] }> = [
    {
      label: 'File',
      items: [
        { label: 'New...', shortcut: SHORTCUTS.newDocument, onSelect: openNewDialog },
        { label: 'Open...', shortcut: SHORTCUTS.open, onSelect: () => void actions?.openFilePicker() },
        { label: 'Place as Layer...', disabled: !hasDocument, onSelect: () => actions?.placeFilePicker() },
        { label: 'Try Sample', onSelect: () => void actions?.createSample() },
        { label: 'Open Recent...', onSelect: () => setRecentDialogOpen(true) },
        { label: '-' },
        { label: 'Save Project', shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => void actions?.saveProject() },
        { label: 'Save Project As...', disabled: !hasDocument, onSelect: openSaveAsDialog },
        { label: 'Quick Export PNG', disabled: !hasDocument, onSelect: () => void actions?.quickExportPng() },
        { label: 'Export As...', shortcut: SHORTCUTS.export, disabled: !hasDocument, onSelect: openExportDialog },
        { label: 'Copy to Clipboard', disabled: !hasDocument, onSelect: () => void actions?.copyCompositeToClipboard() },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Command Palette...', shortcut: SHORTCUTS.commandPalette, onSelect: () => setCommandPaletteOpen(true) },
        { label: '-' },
        { label: undoLabel ? 'Undo ' + undoLabel : 'Undo', shortcut: SHORTCUTS.undo, disabled: history.undoStack.length === 0, onSelect: undo },
        { label: redoLabel ? 'Redo ' + redoLabel : 'Redo', shortcut: SHORTCUTS.redo, disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Step Backward', disabled: history.undoStack.length === 0, onSelect: undo },
        { label: 'Step Forward', shortcut: SHORTCUTS.redoAlt, disabled: history.redoStack.length === 0, onSelect: redo },
        { label: 'Clear History', disabled: history.undoStack.length === 0 && history.redoStack.length === 0, onSelect: () => setClearHistoryDialogOpen(true) },
        { label: '-' },
        { label: 'Cut Pixels', shortcut: SHORTCUTS.cut, disabled: !canCutPixels, onSelect: () => void actions?.cutPixelsToClipboard() },
        { label: 'Copy Composite', shortcut: SHORTCUTS.copy, disabled: !hasDocument, onSelect: () => void actions?.copyCompositeToClipboard() },
        { label: 'Paste / Place Image', shortcut: 'Cmd+V', onSelect: () => void actions?.pasteImageFromClipboard() },
        { label: '-' },
        { label: 'Content-Aware Fill', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.contentAwareFill() },
        { label: 'Smooth Fill (Poisson)', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.smoothFill() },
        { label: '-' },
        { label: 'Free Transform', shortcut: TOOL_SHORTCUTS.transform, disabled: !hasActiveLayer, onSelect: () => setActiveTool('transform') },
        { label: '-' },
        { label: 'Preferences...', onSelect: () => setPreferencesDialogOpen(true) },
      ],
    },
    {
      label: 'Image',
      items: [
        { label: 'Auto Levels', disabled: !canAddEffect, onSelect: applyAutoLevels },
        { label: 'Auto Color', disabled: !canAddEffect, onSelect: applyAutoColor },
        { label: 'Auto Contrast', disabled: !canAddEffect, onSelect: applyAutoContrast },
        { label: 'Auto White Balance', disabled: !canAddEffect, onSelect: applyAutoWhiteBalance },
        { label: 'Adaptive Equalize (CLAHE)', disabled: !canCutPixels, onSelect: () => actions?.adaptiveEqualize() },
        { label: 'Dehaze', disabled: !canCutPixels, onSelect: () => actions?.dehazeImage() },
        { label: 'Match Color to Layer Below', disabled: !canMatchColor, onSelect: () => actions?.matchColorToBelow() },
        { label: 'Surface Blur', disabled: !canCutPixels, onSelect: () => actions?.surfaceBlur() },
        { label: 'Pixel Sort', disabled: !canCutPixels, onSelect: () => actions?.pixelSortImage() },
        { label: 'Quantize Colors', disabled: !canCutPixels, onSelect: () => actions?.quantizeColors() },
        { label: 'Dither (Floyd–Steinberg)', disabled: !canCutPixels, onSelect: () => actions?.ditherImage() },
        { label: 'Superpixel Mosaic', disabled: !canCutPixels, onSelect: () => actions?.superpixelMosaic() },
        { label: 'Low Poly', disabled: !canCutPixels, onSelect: () => actions?.lowPolyImage() },
        { label: 'Ink Sketch (XDoG)', disabled: !canCutPixels, onSelect: () => actions?.inkSketch() },
        { label: 'Denoise (Non-Local Means)', disabled: !canCutPixels, onSelect: () => actions?.denoiseImage() },
        { label: 'Retinex (MSRCR)', disabled: !canCutPixels, onSelect: () => actions?.retinexImage() },
        { label: 'Edge-Preserving Smooth (Anisotropic)', disabled: !canCutPixels, onSelect: () => actions?.anisotropicSmooth() },
        { label: 'Stipple (Weighted Voronoi)', disabled: !canCutPixels, onSelect: () => actions?.stippleImage() },
        { label: 'Painterly (Anisotropic Kuwahara)', disabled: !canCutPixels, onSelect: () => actions?.oilPaintImage() },
        { label: 'CMYK Halftone', disabled: !canCutPixels, onSelect: () => actions?.halftoneImage() },
        { label: 'Canny Edges', disabled: !canCutPixels, onSelect: () => actions?.cannyEdges() },
        { label: 'Normal Map', disabled: !canCutPixels, onSelect: () => actions?.generateNormalMap() },
        { label: 'Total Variation Denoise', disabled: !canCutPixels, onSelect: () => actions?.tvDenoise() },
        { label: 'Crosshatch Sketch', disabled: !canCutPixels, onSelect: () => actions?.crosshatchImage() },
        { label: 'Median Filter', disabled: !canCutPixels, onSelect: () => actions?.medianDenoise() },
        { label: 'Pixel Art', disabled: !canCutPixels, onSelect: () => actions?.pixelArtImage() },
        { label: 'Equalize', disabled: !canCutPixels, onSelect: () => actions?.equalizeImage() },
        { label: '-' },
        { label: 'Image Size...', disabled: !hasDocument, onSelect: () => setScaleDialogOpen(true) },
        { label: 'Content-Aware Scale...', disabled: !hasDocument, onSelect: () => setCasDialogOpen(true) },
        { label: 'Canvas Size...', disabled: !hasDocument, onSelect: () => setCanvasDialogOpen(true) },
        { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => flipDocument('horizontal') },
        { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => flipDocument('vertical') },
        { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => rotateDocument(true) },
        { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => rotateDocument(false) },
        { label: 'Crop to Selection', disabled: !hasSelection, onSelect: openCropToSelectionDialog },
        { label: 'Flatten Image', disabled: !hasDocument, onSelect: openFlattenImageDialog },
        { label: '-' },
        ...opItemsForCategories(['Tone', 'Color']),
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New Layer...', shortcut: SHORTCUTS.newLayer, disabled: !hasDocument, onSelect: openNewLayerDialog },
        { label: 'New Group...', disabled: !hasDocument, onSelect: openNewGroupDialog },
        { label: 'Add Text Layer...', disabled: !hasDocument, onSelect: openTextLayerDialog },
        addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
        addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
        { label: 'Duplicate Layer...', disabled: !hasActiveLayer, onSelect: openDuplicateLayerDialog },
        { label: 'Delete Layer', disabled: !hasActiveLayer, onSelect: openDeleteLayerDialog },
        { label: 'Rename Layer...', disabled: !hasActiveLayer, onSelect: openRenameLayerDialog },
        {
          label: activeLayer?.visible === false ? 'Show Layer' : 'Hide Layer',
          disabled: !hasActiveLayer,
          onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible),
        },
        { label: 'Show Only This Layer', disabled: !hasActiveLayer, onSelect: () => activeLayer && isolateLayerVisibility(activeLayer.id) },
        { label: 'Show All Layers', disabled: !hasDocument, onSelect: showAllLayers },
        {
          label: activeLayer?.locked ? 'Unlock Layer' : 'Lock Layer',
          disabled: !hasActiveLayer,
          onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked),
        },
        { label: '-' },
        ...layerColorOptions.map((option) => layerColorItem(option.value, option.label)),
        { label: '-' },
        { label: 'Move Layer to Top', disabled: !hasActiveLayer, onSelect: () => moveActiveLayerToBoundary(1) },
        { label: 'Move Layer Up', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(1) },
        { label: 'Move Layer Down', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(-1) },
        { label: 'Move Layer to Bottom', disabled: !hasActiveLayer, onSelect: () => moveActiveLayerToBoundary(-1) },
        { label: 'Group Layer', shortcut: SHORTCUTS.groupLayer, disabled: !hasActiveLayer, onSelect: groupActiveLayer },
        { label: 'Ungroup Layer', disabled: activeLayer?.type !== 'group', onSelect: () => activeLayer && ungroupLayer(activeLayer.id) },
        { label: 'Merge Down', shortcut: SHORTCUTS.mergeDown, disabled: !canMergeDown, onSelect: openMergeDownDialog },
        { label: '-' },
        maskItem('Add White Layer Mask', 'white'),
        maskItem('Add Black Layer Mask', 'black'),
        maskItem('Add Mask from Selection', 'selection'),
        {
          label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
          disabled: !activeLayer?.hasMask,
          onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
        },
        { label: 'Apply Layer Mask', disabled: !canApplyMask, onSelect: openApplyLayerMaskDialog },
        { label: 'Delete Layer Mask', disabled: !activeLayer?.hasMask, onSelect: openDeleteLayerMaskDialog },
      ],
    },
    {
      label: 'Select',
      items: [
        { label: 'All', shortcut: SHORTCUTS.selectAll, disabled: !hasDocument, onSelect: selectAll },
        { label: 'None', shortcut: SHORTCUTS.selectNone, disabled: !hasDocument, onSelect: selectNone },
        { label: 'Invert', shortcut: SHORTCUTS.selectInvert, disabled: !hasDocument, onSelect: invertSelection },
        { label: '-' },
        { label: 'Feather...', disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('feather') },
        { label: 'Grow...', disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('grow') },
        { label: 'Shrink...', disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('shrink') },
        { label: 'Border...', disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('border') },
      ],
    },
    {
      label: 'Filter',
      items: opItemsForCategories(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']),
    },
    {
      label: 'View',
      items: [
        { label: 'Zoom In', shortcut: SHORTCUTS.zoomIn, disabled: !hasDocument, onSelect: () => useEditorStore.getState().zoomTo(nextZoomPercent(viewport.zoom, 'in') / 100) },
        { label: 'Zoom Out', shortcut: SHORTCUTS.zoomOut, disabled: !hasDocument, onSelect: () => useEditorStore.getState().zoomTo(nextZoomPercent(viewport.zoom, 'out') / 100) },
        { label: 'Fit on Screen', shortcut: SHORTCUTS.fit, disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
        { label: 'Actual Size', shortcut: SHORTCUTS.actualSize, disabled: !hasDocument, onSelect: () => actions?.actualSize() },
        { label: '-' },
        { label: showRulers ? 'Hide Rulers' : 'Show Rulers', shortcut: SHORTCUTS.showRulers, onSelect: toggleRulers },
        { label: showPixelGrid ? 'Hide Pixel Grid' : 'Show Pixel Grid', shortcut: SHORTCUTS.showPixelGrid, disabled: !hasDocument, onSelect: togglePixelGrid },
        { label: showPanels ? 'Hide Panels' : 'Show Panels', onSelect: togglePanels },
        { label: showPerfHud ? 'Hide Performance HUD' : 'Show Performance HUD', onSelect: togglePerfHud },
      ],
    },
    {
      label: 'Window',
      items: [
        panelItem('layers'),
        panelItem('properties'),
        panelItem('history'),
        panelItem('color'),
        panelItem('scopes'),
        panelItem('navigator'),
        { label: '-' },
        { label: 'Reset Workspace', disabled: !canResetWorkspace, onSelect: openResetWorkspaceDialog },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', onSelect: () => setShortcutsDialogOpen(true) },
        { label: 'About GIMPshop Web', onSelect: () => setAboutDialogOpen(true) },
      ],
    },
  ];

  const menusWithDisabledReasons = menus.map((menu) => ({
    label: menu.label,
    items: menu.items.map((item) => {
      if (item.label === '-' || !item.disabled || !item.onSelect || item.disabledReason) {
        return item;
      }

      return {
        ...item,
        disabledReason: paletteDisabledReason(menu.label, menuCommandTitle(item)),
      };
    }),
  }));

  const paletteCommands: PaletteCommand[] = [];

  for (const menu of menusWithDisabledReasons) {
    menu.items.forEach((item, index) => {
      const onSelect = item.onSelect;

      if (item.label === '-' || !onSelect) {
        return;
      }

      const title = menuCommandTitle(item);

      paletteCommands.push({
        id: `menu:${menu.label}:${index}`,
        title,
        group: menu.label,
        shortcut: item.shortcut,
        keywords: commandAliasKeywords(title),
        enabled: !item.disabled,
        ...(item.disabledReason ? { disabledReason: item.disabledReason } : {}),
        run: onSelect,
      });
    });
  }

  for (const toolId of Object.keys(TOOL_LABELS) as ToolId[]) {
    paletteCommands.push({
      id: `tool:${toolId}`,
      title: TOOL_LABELS[toolId],
      group: 'Tools',
      shortcut: TOOL_SHORTCUTS[toolId],
      keywords: mergeCommandKeywords(TOOL_LABELS[toolId], 'tool select'),
      enabled: true,
      run: () => setActiveTool(toolId),
    });
  }

  const paletteLauncher = commandPaletteLauncherMeta(paletteCommands.length, SHORTCUTS.commandPalette);
  const topbarStatus = documentTopbarStatusMeta(document, dirty, savedProjectName, viewport.zoom);

  const submitNewDocument = () => {
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = () => {
    void actions?.exportComposite({ fileName: exportFileName, format: exportFormat, quality: exportQuality, scale: exportScale, background: exportBackground });
    setExportDialogOpen(false);
  };

  const changeExportFormat = (format: ExportFormat) => {
    setExportFormat(format);
    setExportFileName((current) => exportFileNameDraft(current, format));
  };

  const submitCanvasSize = () => {
    actions?.resizeCanvas({ width: canvasWidth, height: canvasHeight, anchor: canvasAnchor });
    setCanvasDialogOpen(false);
  };

  const submitScaleImage = () => {
    actions?.scaleImage({ width: scaleWidth, height: scaleHeight });
    setScaleDialogOpen(false);
  };

  const submitContentAwareScale = () => {
    actions?.contentAwareScale({ width: casWidth, height: casHeight });
    setCasDialogOpen(false);
  };

  const submitSelectionAdjust = () => {
    const radius = Math.max(0, Math.round(selectionAdjustRadius));

    if (selectionAdjustKind === 'feather') {
      featherSelection(radius);
    } else if (selectionAdjustKind === 'grow') {
      growSelection(radius);
    } else if (selectionAdjustKind === 'shrink') {
      shrinkSelection(radius);
    } else {
      borderSelection(radius);
    }

    setSelectionAdjustDialogOpen(false);
  };

  return (
    <>
      <CommandPalette commands={paletteCommands} onOpenChange={setCommandPaletteOpen} open={commandPaletteOpen} />
      <header className="flex h-topbar items-center border-b border-strong bg-app">
        <div className="flex h-full w-[172px] items-center gap-2 border-r border-border px-3">
          <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="min-w-0 leading-none">
            <div className="truncate text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
          </div>
        </div>
        <nav className="flex h-full items-center px-1" aria-label="Application menus">
          {menusWithDisabledReasons.map((menu) => (
            <Dropdown
              items={menu.items}
              key={menu.label}
              trigger={
                <button
                  className="focus-ring h-7 rounded px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
                  type="button"
                >
                  {menu.label}
                </button>
              }
            />
          ))}
        </nav>
        <div className="ml-auto flex h-full items-center">
          <Tooltip content={paletteLauncher.tooltip} side="bottom">
            <button
              aria-label={paletteLauncher.ariaLabel}
              className="focus-ring mr-2 grid h-7 w-7 shrink-0 place-items-center rounded border border-border bg-input text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary lg:hidden"
              onClick={() => setCommandPaletteOpen(true)}
              type="button"
            >
              <Search aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="sr-only">{paletteLauncher.compactLabel}</span>
            </button>
          </Tooltip>
          <Tooltip content={paletteLauncher.tooltip} side="bottom">
            <button
              aria-label={paletteLauncher.ariaLabel}
              className="focus-ring mr-2 hidden h-7 min-w-[188px] items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary lg:flex"
              onClick={() => setCommandPaletteOpen(true)}
              type="button"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{paletteLauncher.label}</span>
              </span>
              <kbd className="numeric shrink-0 rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                {paletteLauncher.shortcut}
              </kbd>
            </button>
          </Tooltip>
          <Tooltip content={topbarStatus.tooltip} side="bottom">
            <div
              aria-label={topbarStatus.ariaLabel}
              className="numeric flex h-full max-w-[220px] items-center truncate border-l border-border px-3 text-[11px] text-muted"
            >
              <span aria-hidden="true" className="truncate">{topbarStatus.label}</span>
              <span className="sr-only">{topbarStatus.ariaLabel}</span>
            </div>
          </Tooltip>
        </div>
      </header>

      <DocumentSizeDialog
        actionLabel="Create"
        fill={fill}
        height={newHeight}
        includeDpi
        onFillChange={setFill}
        onHeightChange={setNewHeight}
        onOpenChange={setNewDialogOpen}
        onSubmit={submitNewDocument}
        onWidthChange={setNewWidth}
        open={newDialogOpen}
        setDpi={setNewDpi}
        title="New Document"
        width={newWidth}
        dpi={newDpi}
      />
      <NewLayerDialog
        documentHeight={document?.height ?? null}
        documentWidth={document?.width ?? null}
        fill={newLayerFill}
        name={newLayerName}
        onFillChange={setNewLayerFill}
        onNameChange={setNewLayerName}
        onOpenChange={setNewLayerDialogOpen}
        onSubmit={() => {
          addLayer({ fill: newLayerFill, name: newLayerName });
          setNewLayerDialogOpen(false);
        }}
        open={newLayerDialogOpen}
      />
      <NewGroupDialog
        documentHeight={document?.height ?? null}
        documentWidth={document?.width ?? null}
        name={newGroupName}
        onNameChange={setNewGroupName}
        onOpenChange={setNewGroupDialogOpen}
        onSubmit={() => {
          addGroup({ name: newGroupName });
          setNewGroupDialogOpen(false);
        }}
        open={newGroupDialogOpen}
      />
      <DuplicateLayerDialog
        name={duplicateLayerName}
        onNameChange={setDuplicateLayerName}
        onOpenChange={setDuplicateLayerDialogOpen}
        onSubmit={() => {
          duplicateActiveLayer({ name: duplicateLayerName });
          setDuplicateLayerDialogOpen(false);
        }}
        open={duplicateLayerDialogOpen}
        sourceLayer={activeLayer}
      />
      <RenameLayerDialog
        name={renameLayerName}
        onNameChange={setRenameLayerName}
        onOpenChange={setRenameLayerDialogOpen}
        onSubmit={() => {
          if (activeLayer) {
            setLayerName(activeLayer.id, renameLayerName);
          }

          setRenameLayerDialogOpen(false);
        }}
        open={renameLayerDialogOpen}
        sourceLayer={activeLayer}
      />
      <TextLayerDialog
        align={textLayerAlign}
        bold={textLayerBold}
        color={textLayerColor}
        content={textLayerContent}
        fontFamily={textLayerFontFamily}
        fontSize={textLayerFontSize}
        italic={textLayerItalic}
        lineHeight={textLayerLineHeight}
        name={textLayerName}
        onAlignChange={setTextLayerAlign}
        onBoldChange={setTextLayerBold}
        onColorChange={setTextLayerColor}
        onContentChange={setTextLayerContent}
        onFontFamilyChange={setTextLayerFontFamily}
        onFontSizeChange={setTextLayerFontSize}
        onItalicChange={setTextLayerItalic}
        onLineHeightChange={setTextLayerLineHeight}
        onNameChange={setTextLayerName}
        onOpenChange={setTextLayerDialogOpen}
        onSubmit={() => {
          addTextLayer({
            align: textLayerAlign,
            bold: textLayerBold,
            color: textLayerColor,
            content: textLayerContent,
            fontFamily: textLayerFontFamily,
            fontSize: textLayerFontSize,
            italic: textLayerItalic,
            lineHeight: textLayerLineHeight,
            name: textLayerName,
          });
          setTextLayerDialogOpen(false);
        }}
        open={textLayerDialogOpen}
      />
      <SizeOnlyDialog
        actionLabel="Apply"
        anchor={canvasAnchor}
        height={canvasHeight}
        onAnchorChange={setCanvasAnchor}
        onHeightChange={setCanvasHeight}
        onOpenChange={setCanvasDialogOpen}
        onSubmit={submitCanvasSize}
        onWidthChange={setCanvasWidth}
        open={canvasDialogOpen}
        sizeHint={canvasSizeHint}
        summaryLabel="Canvas change"
        title="Canvas Size"
        width={canvasWidth}
      />
      <SizeOnlyDialog
        actionLabel="Scale"
        aspectLocked={scaleAspectLocked}
        height={scaleHeight}
        onAspectLockedChange={setScaleAspectLock}
        onHeightChange={setLinkedScaleHeight}
        onOpenChange={setScaleDialogOpen}
        onSubmit={submitScaleImage}
        onWidthChange={setLinkedScaleWidth}
        open={scaleDialogOpen}
        sizeHint={scaleSizeHint}
        summaryLabel="Scale output"
        title="Image Size"
        width={scaleWidth}
      />
      <SizeOnlyDialog
        actionLabel="Scale"
        aspectLocked={casAspectLocked}
        height={casHeight}
        onAspectLockedChange={setCasAspectLock}
        onHeightChange={setLinkedCasHeight}
        onOpenChange={setCasDialogOpen}
        onSubmit={submitContentAwareScale}
        onWidthChange={setLinkedCasWidth}
        open={casDialogOpen}
        sizeHint={casSizeHint}
        summaryLabel="Carved output"
        title="Content-Aware Scale"
        width={casWidth}
      />
      <SelectionAdjustDialog
        documentHeight={document?.height ?? null}
        documentWidth={document?.width ?? null}
        kind={selectionAdjustKind}
        onOpenChange={setSelectionAdjustDialogOpen}
        onRadiusChange={setSelectionAdjustRadius}
        onSubmit={submitSelectionAdjust}
        open={selectionAdjustDialogOpen}
        radius={selectionAdjustRadius}
        selectionBounds={document?.selection?.bounds ?? null}
      />
      <ConfirmDialog
        body="This permanently removes the undo and redo history for the current document. The current canvas stays unchanged."
        confirmLabel="Clear History"
        onConfirm={clearHistory}
        onOpenChange={setClearHistoryDialogOpen}
        open={clearHistoryDialogOpen}
        title="Clear History"
      />
      {pendingDeleteLayer ? (
        <ConfirmDialog
          body={pendingDeleteLayer.body}
          confirmLabel={pendingDeleteLayer.confirmLabel}
          onConfirm={confirmDeleteLayer}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteLayerId(null);
            }
          }}
          open={true}
          title={pendingDeleteLayer.title}
        />
      ) : null}
      {pendingDeleteMask ? (
        <ConfirmDialog
          body={pendingDeleteMask.body}
          confirmLabel={pendingDeleteMask.confirmLabel}
          onConfirm={confirmDeleteMask}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteMaskLayerId(null);
            }
          }}
          open={true}
          title={pendingDeleteMask.title}
        />
      ) : null}
      {pendingApplyMask ? (
        <ConfirmDialog
          body={pendingApplyMask.body}
          confirmLabel={pendingApplyMask.confirmLabel}
          onConfirm={confirmApplyMask}
          onOpenChange={(open) => {
            if (!open) {
              setApplyMaskLayerId(null);
            }
          }}
          open={true}
          title={pendingApplyMask.title}
        />
      ) : null}
      {pendingMergeDown ? (
        <ConfirmDialog
          body={pendingMergeDown.body}
          confirmLabel={pendingMergeDown.confirmLabel}
          onConfirm={confirmMergeDown}
          onOpenChange={(open) => {
            if (!open) {
              setMergeDownLayerId(null);
            }
          }}
          open={true}
          title={pendingMergeDown.title}
        />
      ) : null}
      {pendingCropToSelection ? (
        <ConfirmDialog
          body={pendingCropToSelection.body}
          confirmLabel={pendingCropToSelection.confirmLabel}
          onConfirm={confirmCropToSelection}
          onOpenChange={(open) => {
            if (!open) {
              setCropToSelectionDialogOpen(false);
            }
          }}
          open={true}
          title={pendingCropToSelection.title}
        />
      ) : null}
      {pendingFlattenImage ? (
        <ConfirmDialog
          body={pendingFlattenImage.body}
          confirmLabel={pendingFlattenImage.confirmLabel}
          onConfirm={confirmFlattenImage}
          onOpenChange={(open) => {
            if (!open) {
              setFlattenImageDialogOpen(false);
            }
          }}
          open={true}
          title={pendingFlattenImage.title}
        />
      ) : null}
      <ExportDialog
        documentName={document?.name ?? null}
        documentWidth={document?.width ?? null}
        documentHeight={document?.height ?? null}
        exportBackground={exportBackground}
        exportFileName={exportFileName}
        exportFormat={exportFormat}
        exportQuality={exportQuality}
        exportScale={exportScale}
        onBackgroundChange={setExportBackground}
        onFileNameChange={setExportFileName}
        onFormatChange={changeExportFormat}
        onOpenChange={setExportDialogOpen}
        onQualityChange={setExportQuality}
        onScaleChange={setExportScale}
        onSubmit={submitExport}
        open={exportDialogOpen}
      />
      <RecentFilesDialog
        entries={recentFiles}
        onClear={openClearRecentDialog}
        onOpenChange={setRecentDialogOpen}
        onPickFile={() => {
          setRecentDialogOpen(false);
          void actions?.openFilePicker();
        }}
        open={recentDialogOpen}
      />
      {pendingClearRecent ? (
        <ConfirmDialog
          body={pendingClearRecent.body}
          confirmLabel={pendingClearRecent.confirmLabel}
          onConfirm={confirmClearRecent}
          onOpenChange={(open) => {
            if (!open) {
              setClearRecentDialogOpen(false);
            }
          }}
          open={true}
          title={pendingClearRecent.title}
        />
      ) : null}
      <SaveProjectAsDialog
        fileName={saveAsName}
        onFileNameChange={setSaveAsName}
        onOpenChange={setSaveAsDialogOpen}
        onSubmit={() => {
          void actions?.saveProject(saveAsName);
          setSaveAsDialogOpen(false);
        }}
        open={saveAsDialogOpen}
      />
      <PreferencesDialog
        backgroundColor={backgroundColor}
        foregroundColor={foregroundColor}
        canResetWorkspace={canResetWorkspace}
        onBackgroundChange={setBackgroundColor}
        onForegroundChange={setForegroundColor}
        onOpenChange={setPreferencesDialogOpen}
        onResetColors={resetColors}
        onResetWorkspace={openResetWorkspaceDialog}
        onTogglePanels={togglePanels}
        onTogglePixelGrid={togglePixelGrid}
        onToggleRulers={toggleRulers}
        open={preferencesDialogOpen}
        showPanels={showPanels}
        showPixelGrid={showPixelGrid}
        showRulers={showRulers}
      />
      {pendingResetWorkspace ? (
        <ConfirmDialog
          body={pendingResetWorkspace.body}
          confirmLabel={pendingResetWorkspace.confirmLabel}
          onConfirm={confirmResetWorkspace}
          onOpenChange={(open) => {
            if (!open) {
              setResetWorkspaceDialogOpen(false);
            }
          }}
          open={true}
          title={pendingResetWorkspace.title}
        />
      ) : null}
      <ShortcutsDialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen} />
      <AboutDialog open={aboutDialogOpen} onOpenChange={setAboutDialogOpen} />
    </>
  );
}

interface DocumentSizeDialogProps {
  actionLabel: string;
  fill: NewDocumentFill;
  height: number;
  includeDpi?: boolean;
  onFillChange: (fill: NewDocumentFill) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  setDpi: (dpi: number) => void;
  title: string;
  width: number;
  dpi: number;
}

function DocumentSizeDialog({
  actionLabel,
  dpi,
  fill,
  height,
  includeDpi = false,
  onFillChange,
  onHeightChange,
  onOpenChange,
  onSubmit,
  onWidthChange,
  open,
  setDpi,
  title,
  width,
}: DocumentSizeDialogProps) {
  const setupSummary = documentSetupSummary(width, height, dpi, fill);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-3 gap-2">
          {DOCUMENT_SIZE_PRESETS.map((preset) => {
            const active = presetMatchesSize(preset, width, height);

            return (
              <button
                aria-pressed={active}
                className={[
                  'focus-ring flex min-h-12 flex-col items-start justify-center rounded border px-2 py-1.5 text-left transition-colors duration-150 ease-pro',
                  active
                    ? 'border-accent-muted bg-accent-muted text-primary'
                    : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary',
                ].join(' ')}
                key={preset.label}
                onClick={() => {
                  onWidthChange(preset.width);
                  onHeightChange(preset.height);
                }}
                type="button"
              >
                <span className="text-[12px] font-medium leading-4">{preset.label}</span>
                <span className="numeric text-[10px] leading-3 text-muted">{presetSizeLabel(preset)}</span>
              </button>
            );
          })}
        </div>
        <SizeFields height={height} onHeightChange={onHeightChange} onWidthChange={onWidthChange} width={width} />
        {includeDpi ? (
          <NumberInput
            label="DPI"
            min={1}
            max={1200}
            onChange={(event) => setDpi(Math.max(1, Number(event.currentTarget.value)))}
            value={dpi}
          />
        ) : null}
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Fill</span>
          <Select
            label="Document fill"
            onChange={(value) => {
              if (value === 'white' || value === 'foreground' || value === 'background') {
                onFillChange(value);
              } else {
                onFillChange('transparent');
              }
            }}
            options={[
              { value: 'transparent', label: 'Transparent' },
              { value: 'white', label: 'White' },
              { value: 'foreground', label: 'Foreground' },
              { value: 'background', label: 'Background' },
            ]}
            value={fill}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New canvas</div>
          <div className="numeric text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function NewLayerDialog({
  documentHeight,
  documentWidth,
  fill,
  name,
  onFillChange,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  fill: LayerFill;
  name: string;
  onFillChange: (fill: LayerFill) => void;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const setupSummary = newLayerSetupSummary(name, fill, documentWidth, documentHeight);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Fill</span>
          <Select
            label="Layer fill"
            onChange={(value) => {
              if (value === 'white' || value === 'foreground' || value === 'background') {
                onFillChange(value);
              } else {
                onFillChange('transparent');
              }
            }}
            options={[
              { value: 'transparent', label: 'Transparent' },
              { value: 'white', label: 'White' },
              { value: 'foreground', label: 'Foreground' },
              { value: 'background', label: 'Background' },
            ]}
            value={fill}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New layer</div>
          <div className="numeric text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function NewGroupDialog({
  documentHeight,
  documentWidth,
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const canCreate = name.trim().length > 0;
  const setupSummary = newGroupSetupSummary(name, documentWidth, documentHeight);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New Group">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canCreate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New group</div>
          <div className="numeric text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create" disabled={!canCreate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function DuplicateLayerDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
  sourceLayer,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  sourceLayer: Layer | null;
}) {
  const canDuplicate = sourceLayer !== null && name.trim().length > 0;
  const setupSummary = duplicateLayerSetupSummary(sourceLayer, name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Duplicate Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canDuplicate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Duplicate layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Duplicate" disabled={!canDuplicate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function RenameLayerDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
  sourceLayer,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  sourceLayer: Pick<Layer, 'name' | 'type'> | null;
}) {
  const trimmedName = name.trim();
  const canRename = trimmedName.length > 0 && trimmedName !== sourceLayer?.name;
  const setupSummary = renameLayerSetupSummary(sourceLayer, name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Rename Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canRename) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Rename layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Rename" disabled={!canRename} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function TextLayerDialog({
  align,
  bold,
  color,
  content,
  fontFamily,
  fontSize,
  italic,
  lineHeight,
  name,
  onAlignChange,
  onBoldChange,
  onColorChange,
  onContentChange,
  onFontFamilyChange,
  onFontSizeChange,
  onItalicChange,
  onLineHeightChange,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  align: TextContent['align'];
  bold: boolean;
  color: string;
  content: string;
  fontFamily: string;
  fontSize: number;
  italic: boolean;
  lineHeight: number;
  name: string;
  onAlignChange: (align: TextContent['align']) => void;
  onBoldChange: (bold: boolean) => void;
  onColorChange: (color: string) => void;
  onContentChange: (content: string) => void;
  onFontFamilyChange: (fontFamily: string) => void;
  onFontSizeChange: (fontSize: number) => void;
  onItalicChange: (italic: boolean) => void;
  onLineHeightChange: (lineHeight: number) => void;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const canCreate = name.trim().length > 0 && content.trim().length > 0;
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  const setupSummary = textLayerSetupSummary({
    align,
    bold,
    color,
    content,
    fontFamily,
    fontSize,
    italic,
    lineHeight,
    name,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add Text Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canCreate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <label className="grid grid-cols-[72px_1fr] gap-2 text-[12px] text-secondary">
          <span className="pt-1.5 text-[11px] text-muted">Text</span>
          <textarea
            className="focus-ring h-20 resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
            onChange={(event) => onContentChange(event.currentTarget.value)}
            value={content}
          />
        </label>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Font</span>
          <Select
            label="Text font"
            onChange={onFontFamilyChange}
            options={TEXT_FONT_OPTIONS}
            value={fontFamily}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Style</span>
          <div className="flex items-center gap-2">
            <div className="flex overflow-hidden rounded border border-border bg-input">
              <Tooltip content={boldMeta.tooltip} side="bottom">
                <button
                  aria-label={boldMeta.ariaLabel}
                  aria-pressed={bold}
                  className={textDialogStyleButtonClass(bold)}
                  onClick={() => onBoldChange(!bold)}
                  type="button"
                >
                  <Bold aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <Tooltip content={italicMeta.tooltip} side="bottom">
                <button
                  aria-label={italicMeta.ariaLabel}
                  aria-pressed={italic}
                  className={textDialogStyleButtonClass(italic)}
                  onClick={() => onItalicChange(!italic)}
                  type="button"
                >
                  <Italic aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
            <ToggleGroup
              items={textAlignToggleItems().map((item) => ({
                ...item,
                icon: textAlignIcon(item.value as TextContent['align']),
              }))}
              label="Text alignment"
              onValueChange={(value) => onAlignChange(value as TextContent['align'])}
              value={align}
            />
          </div>
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Size</span>
          <NumberInput
            label="Px"
            max={400}
            min={6}
            onChange={(event) => {
              const nextSize = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextSize)) {
                onFontSizeChange(nextSize);
              }
            }}
            step={1}
            value={fontSize}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Line</span>
          <NumberInput
            label="Ht"
            max={3}
            min={0.5}
            onChange={(event) => {
              const nextLineHeight = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextLineHeight)) {
                onLineHeightChange(nextLineHeight);
              }
            }}
            step={0.05}
            value={Math.round(lineHeight * 100) / 100}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Color</span>
          <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary">
            <input
              className="h-4 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
              onChange={(event) => onColorChange(event.currentTarget.value)}
              type="color"
              value={color}
            />
            <span className="font-mono text-[11px] uppercase">{color}</span>
          </label>
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New text layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create" disabled={!canCreate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function textDialogStyleButtonClass(active: boolean): string {
  return [
    'focus-ring grid h-7 w-7 place-items-center border-r border-border text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary',
    active ? 'bg-active text-primary' : '',
  ].join(' ');
}

function textAlignIcon(align: TextContent['align']) {
  const className = 'h-3.5 w-3.5';

  if (align === 'center') {
    return <AlignCenter aria-hidden="true" className={className} />;
  }

  if (align === 'right') {
    return <AlignRight aria-hidden="true" className={className} />;
  }

  return <AlignLeft aria-hidden="true" className={className} />;
}

interface SizeOnlyDialogProps {
  actionLabel: string;
  anchor?: CanvasAnchor;
  aspectLocked?: boolean;
  height: number;
  onAnchorChange?: (anchor: CanvasAnchor) => void;
  onAspectLockedChange?: (locked: boolean) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  sizeHint?: string;
  summaryLabel?: string;
  title: string;
  width: number;
}

function SizeOnlyDialog({
  actionLabel,
  anchor,
  aspectLocked,
  height,
  onAnchorChange,
  onAspectLockedChange,
  onHeightChange,
  onOpenChange,
  onSubmit,
  onWidthChange,
  open,
  sizeHint,
  summaryLabel = 'Result',
  title,
  width,
}: SizeOnlyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <SizeFields height={height} onHeightChange={onHeightChange} onWidthChange={onWidthChange} width={width} />
        {anchor && onAnchorChange ? (
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Anchor</span>
            <div className="grid h-[82px] w-[82px] grid-cols-3 grid-rows-3 gap-1 rounded border border-border bg-input p-1">
              {canvasAnchorOptions.map((option) => (
                <Tooltip content={option.label} key={option.value} side="bottom">
                  <button
                    aria-label={'Anchor ' + option.label}
                    className={[
                      'focus-ring grid h-6 w-6 place-items-center rounded border transition-colors duration-150 ease-pro',
                      option.value === anchor
                        ? 'border-accent-muted bg-accent-muted text-accent-hover'
                        : 'border-border bg-panel text-muted hover:bg-hover hover:text-primary',
                    ].join(' ')}
                    onClick={() => onAnchorChange(option.value)}
                    type="button"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        ) : null}
        {aspectLocked !== undefined && onAspectLockedChange ? (
          <label className="focus-within:ring-focus flex h-8 cursor-pointer items-center justify-between gap-3 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary">
            <span>Constrain proportions</span>
            <input
              checked={aspectLocked}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
              onChange={(event) => onAspectLockedChange(event.currentTarget.checked)}
              type="checkbox"
            />
          </label>
        ) : null}
        {sizeHint ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            <div className="text-muted">{summaryLabel}</div>
            <div className="numeric break-words text-primary">{sizeHint}</div>
          </div>
        ) : null}
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function SizeFields({
  height,
  onHeightChange,
  onWidthChange,
  width,
}: {
  height: number;
  onHeightChange: (height: number) => void;
  onWidthChange: (width: number) => void;
  width: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberInput label="W" min={1} max={16384} onChange={(event) => onWidthChange(Math.max(1, Number(event.currentTarget.value)))} value={width} />
      <NumberInput label="H" min={1} max={16384} onChange={(event) => onHeightChange(Math.max(1, Number(event.currentTarget.value)))} value={height} />
    </div>
  );
}

function SelectionAdjustDialog({
  documentHeight,
  documentWidth,
  kind,
  onOpenChange,
  onRadiusChange,
  onSubmit,
  open,
  radius,
  selectionBounds,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  kind: SelectionAdjustKind;
  onOpenChange: (open: boolean) => void;
  onRadiusChange: (radius: number) => void;
  onSubmit: () => void;
  open: boolean;
  radius: number;
  selectionBounds: { x: number; y: number; w: number; h: number } | null;
}) {
  const title = selectionAdjustLabels[kind];
  const summary = selectionAdjustSummary({
    documentHeight,
    documentWidth,
    kind,
    radius,
    selectionBounds,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <NumberInput
          label="Radius"
          max={1024}
          min={0}
          onChange={(event) => onRadiusChange(Math.max(0, Number(event.currentTarget.value)))}
          value={radius}
        />
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Selection result guide</div>
          <div className="numeric break-words text-primary">{summary}</div>
        </div>
        <DialogButtons actionLabel="Apply" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function DialogButtons({ actionLabel, disabled = false, onCancel }: { actionLabel: string; disabled?: boolean; onCancel: () => void }) {
  return (
    <div className={DIALOG_FOOTER_CLASS}>
      <button
        className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
        onClick={onCancel}
        type="button"
      >
        Cancel
      </button>
      <button
        className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        disabled={disabled}
        type="submit"
      >
        {actionLabel}
      </button>
    </div>
  );
}

interface ExportDialogProps {
  documentName: string | null;
  documentWidth: number | null;
  documentHeight: number | null;
  exportBackground: ExportBackground;
  exportFileName: string;
  exportFormat: ExportFormat;
  exportQuality: number;
  exportScale: number;
  onBackgroundChange: (background: ExportBackground) => void;
  onFileNameChange: (fileName: string) => void;
  onFormatChange: (format: ExportFormat) => void;
  onOpenChange: (open: boolean) => void;
  onQualityChange: (quality: number) => void;
  onScaleChange: (scale: number) => void;
  onSubmit: () => void;
  open: boolean;
}

const EXPORT_SCALE_OPTIONS = [
  { value: '0.25', label: '25%' },
  { value: '0.5', label: '50%' },
  { value: '1', label: '100%' },
  { value: '2', label: '200%' },
  { value: '3', label: '300%' },
];

function ExportDialog({
  documentName,
  documentWidth,
  documentHeight,
  exportBackground,
  exportFileName,
  exportFormat,
  exportQuality,
  exportScale,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onScaleChange,
  onSubmit,
  open,
}: ExportDialogProps) {
  const backgroundForFormat: ExportBackground = exportFormat === 'jpeg' && exportBackground === 'transparent' ? 'white' : exportBackground;
  const fileNamePreview = exportFileNamePreview(exportFileName, exportFormat);
  const summary = exportSummary({
    background: backgroundForFormat,
    format: exportFormat,
    quality: exportQuality,
    scale: exportScale,
    sourceHeight: documentHeight,
    sourceWidth: documentWidth,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Export As">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">File name</span>
          <div className="min-w-0">
            <input
              aria-describedby="export-file-name-preview"
              className="focus-ring h-8 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
              onChange={(event) => onFileNameChange(event.currentTarget.value)}
              value={exportFileName}
            />
            <div className="mt-1 min-w-0 text-[11px] text-muted" id="export-file-name-preview">
              <span className="numeric block truncate text-secondary">{fileNamePreview.note}</span>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Format</span>
          <Select
            label="Export format"
            onChange={(value) => {
              if (value === 'jpeg' || value === 'webp') {
                onFormatChange(value);
              } else {
                onFormatChange('png');
              }
            }}
            options={[
              { value: 'png', label: 'PNG' },
              { value: 'jpeg', label: 'JPEG' },
              { value: 'webp', label: 'WebP' },
            ]}
            value={exportFormat}
          />
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Scale</span>
          <Select
            label="Export scale"
            onChange={(value) => onScaleChange(Number(value) || 1)}
            options={EXPORT_SCALE_OPTIONS}
            value={String(exportScale)}
          />
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Background</span>
          <Select
            label="Export background"
            onChange={(value) => onBackgroundChange(value === 'white' || value === 'black' ? value : 'transparent')}
            options={
              exportFormat === 'jpeg'
                ? [
                    { value: 'white', label: 'White' },
                    { value: 'black', label: 'Black' },
                  ]
                : [
                    { value: 'transparent', label: 'Transparent' },
                    { value: 'white', label: 'White' },
                    { value: 'black', label: 'Black' },
                  ]
            }
            value={backgroundForFormat}
          />
        </div>
        {exportFormat !== 'png' ? (
          <div className="grid grid-cols-[88px_1fr_44px] items-center gap-2">
            <span className="text-[11px] text-muted">Quality</span>
            <Slider label="Export quality" min={1} max={100} onChange={(value) => onQualityChange(value / 100)} value={Math.round(exportQuality * 100)} />
            <span className="numeric text-right text-[11px] text-secondary">{Math.round(exportQuality * 100)}%</span>
          </div>
        ) : null}
        <div className="rounded border border-border bg-input px-3 py-2 text-[12px] text-secondary">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate">{documentName ?? 'No document'}</span>
            <span className="numeric text-primary">{summary.sizeText}</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px]">
            <ExportSummaryLine label="Scale" value={summary.scaleText} />
            <ExportSummaryLine label="Encoding" value={summary.encodingText} />
            <ExportSummaryLine label="Alpha" value={summary.alphaText} wide />
          </div>
        </div>
        <DialogButtons actionLabel="Export" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function ExportSummaryLine({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2 flex min-w-0 items-center justify-between gap-3' : 'flex min-w-0 items-center justify-between gap-3'}>
      <span className="shrink-0 text-muted">{label}</span>
      <span className="truncate text-right text-secondary">{value}</span>
    </div>
  );
}

function SaveProjectAsDialog({
  fileName,
  onFileNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  fileName: string;
  onFileNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const fileNamePreview = projectFileNamePreview(fileName);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Project As">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">File name</span>
          <div className="min-w-0">
            <input
              aria-describedby="save-project-file-name-preview"
              className="focus-ring h-8 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
              onChange={(event) => onFileNameChange(event.currentTarget.value)}
              value={fileName}
            />
            <div className="mt-1 min-w-0 text-[11px] text-muted" id="save-project-file-name-preview">
              <span className="numeric block truncate text-secondary">{fileNamePreview.note}</span>
            </div>
          </div>
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          Project archives keep layers, masks, selections, and document state for offline editing.
        </div>
        <DialogButtons actionLabel="Save" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}

function PreferencesDialog({
  backgroundColor,
  canResetWorkspace,
  foregroundColor,
  onBackgroundChange,
  onForegroundChange,
  onOpenChange,
  onResetColors,
  onResetWorkspace,
  onTogglePanels,
  onTogglePixelGrid,
  onToggleRulers,
  open,
  showPanels,
  showPixelGrid,
  showRulers,
}: {
  backgroundColor: string;
  canResetWorkspace: boolean;
  foregroundColor: string;
  onBackgroundChange: (color: string) => void;
  onForegroundChange: (color: string) => void;
  onOpenChange: (open: boolean) => void;
  onResetColors: () => void;
  onResetWorkspace: () => void;
  onTogglePanels: () => void;
  onTogglePixelGrid: () => void;
  onToggleRulers: () => void;
  open: boolean;
  showPanels: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
}) {
  const summary = preferencesSummary({
    backgroundColor,
    canResetWorkspace,
    foregroundColor,
    showPanels,
    showPixelGrid,
    showRulers,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Preferences">
      <div className="space-y-4">
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Current preferences</div>
          <div className="numeric break-words text-primary">{summary}</div>
        </div>
        <div className="space-y-2">
          <div className="text-[10px] uppercase tracking-normal text-muted">Workspace</div>
          <PreferenceCheck checked={showRulers} label="Show rulers" onChange={onToggleRulers} />
          <PreferenceCheck
            checked={showPixelGrid}
            description="Visible at 800% zoom and higher."
            label="Show pixel grid"
            onChange={onTogglePixelGrid}
          />
          <PreferenceCheck checked={showPanels} label="Show panels" onChange={onTogglePanels} />
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!canResetWorkspace}
            onClick={onResetWorkspace}
            type="button"
          >
            Reset Workspace
          </button>
        </div>
        <div className="space-y-2 border-t border-border pt-3">
          <div className="text-[10px] uppercase tracking-normal text-muted">Colors</div>
          <ColorPreference label="Foreground" onChange={onForegroundChange} value={foregroundColor} />
          <ColorPreference label="Background" onChange={onBackgroundChange} value={backgroundColor} />
        </div>
        <div className={DIALOG_SPLIT_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onResetColors}
            type="button"
          >
            Reset Colors
          </button>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function PreferenceCheck({
  checked,
  description,
  label,
  onChange,
}: {
  checked: boolean;
  description?: string;
  label: string;
  onChange: () => void;
}) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary focus-within:border-accent">
      <input checked={checked} className="h-3.5 w-3.5 accent-[var(--accent)]" onChange={onChange} type="checkbox" />
      <span className="min-w-0">
        <span className="block leading-4">{label}</span>
        {description ? <span className="block text-[10px] leading-3 text-muted">{description}</span> : null}
      </span>
    </label>
  );
}

function ColorPreference({ label, onChange, value }: { label: string; onChange: (value: string) => void; value: string }) {
  return (
    <label className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
      <span>{label}</span>
      <span className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2">
        <input className="h-4 w-7 cursor-pointer rounded border border-border bg-transparent p-0" onChange={(event) => onChange(event.currentTarget.value)} type="color" value={value} />
        <span className="font-mono text-[11px] uppercase">{value}</span>
      </span>
    </label>
  );
}

function RecentFilesDialog({
  entries,
  onClear,
  onOpenChange,
  onPickFile,
  open,
}: {
  entries: RecentFileEntry[];
  onClear: () => void;
  onOpenChange: (open: boolean) => void;
  onPickFile: () => void;
  open: boolean;
}) {
  const [recentSearch, setRecentSearch] = useState('');
  const filteredEntries = useMemo(() => filterRecentFiles(entries, recentSearch), [entries, recentSearch]);
  const overview = useMemo(() => recentFilesOverviewMeta(entries), [entries]);
  const searching = recentSearch.trim().length > 0;
  const emptyState = entries.length === 0 || filteredEntries.length === 0
    ? recentFilesEmptyState({ hasEntries: entries.length > 0, query: recentSearch })
    : null;

  useEffect(() => {
    if (!open) {
      setRecentSearch('');
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Open Recent">
      <div className="space-y-4">
        <div className="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary">
          Browsers require you to re-pick local files before an offline web app can read them again.
        </div>
        {overview ? (
          <Tooltip content={overview.tooltip} side="bottom">
            <div
              aria-label={overview.ariaLabel}
              className="grid gap-2 rounded border border-border bg-panel/60 px-3 py-2 text-[11px] text-secondary sm:grid-cols-[auto_1fr]"
            >
              <div className="numeric rounded border border-border bg-input px-2 py-1 text-primary">{overview.countLabel}</div>
              <div className="min-w-0 space-y-0.5">
                <div className="truncate">{overview.kindBreakdown}</div>
                <div className="truncate text-muted">{overview.newestLabel}</div>
              </div>
            </div>
          </Tooltip>
        ) : null}
        {entries.length > 0 ? (
          <div className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2 text-secondary">
            <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
            <input
              aria-label="Search recent files"
              className="focus-ring h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
              onChange={(event) => setRecentSearch(event.currentTarget.value)}
              placeholder="Search recent files"
              type="search"
              value={recentSearch}
            />
            <span className="numeric shrink-0 text-[10px] text-muted">
              {filteredEntries.length}/{entries.length}
            </span>
            {searching ? (
              <button
                aria-label="Clear recent search"
                className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => setRecentSearch('')}
                type="button"
              >
                <X aria-hidden="true" className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        ) : null}
        {emptyState ? (
          <RecentFilesEmptyStateView
            onAction={() => {
              if (emptyState.kind === 'clear-search') {
                setRecentSearch('');
                return;
              }

              onPickFile();
            }}
            state={emptyState}
          />
        ) : (
          <div className="max-h-[260px] overflow-y-auto rounded border border-border bg-input">
            {filteredEntries.map((entry) => {
              const pickMeta = recentFilePickAgainMeta(entry);

              return (
                <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-border px-3 py-2 last:border-b-0" key={`${entry.kind}-${entry.name}-${entry.timestamp}`}>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] text-primary">{entry.name}</div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-normal text-muted">{recentFileKindLabel(entry.kind)}</div>
                  </div>
                  <div className="numeric text-right text-[11px] text-muted">{formatRecentTime(entry.timestamp)}</div>
                  <Tooltip content={pickMeta.tooltip} side="left">
                    <button
                      aria-label={pickMeta.ariaLabel}
                      className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={onPickFile}
                      type="button"
                    >
                      <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                      {pickMeta.label}
                    </button>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        )}
        <div className={DIALOG_SPLIT_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            disabled={entries.length === 0}
            onClick={onClear}
            type="button"
          >
            Clear Recent
          </button>
          <div className="flex gap-2">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => onOpenChange(false)}
              type="button"
            >
              Close
            </button>
            <button
              className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
              onClick={onPickFile}
              type="button"
            >
              Open...
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function RecentFilesEmptyStateView({
  onAction,
  state,
}: {
  onAction: () => void;
  state: RecentFilesEmptyState;
}) {
  const Icon = state.kind === 'clear-search' ? Search : Box;

  return (
    <div className="rounded border border-dashed border-border bg-input px-3 py-6 text-center">
      <Icon aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
      <div className="text-[12px] font-medium text-secondary">{state.title}</div>
      <div className="mx-auto mt-1 max-w-[300px] text-[11px] leading-4 text-muted">{state.body}</div>
      <button
        className="focus-ring mt-3 h-8 rounded border border-border bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
        onClick={onAction}
        type="button"
      >
        {state.actionLabel}
      </button>
    </div>
  );
}

function formatRecentTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) {
    return '-';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [shortcutSearch, setShortcutSearch] = useState('');
  const filteredSections = useMemo(
    () => filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, shortcutSearch),
    [shortcutSearch],
  );
  const visibleShortcutCount = countShortcutRows(filteredSections);
  const totalShortcutCount = countShortcutRows(KEYBOARD_SHORTCUT_SECTIONS);
  const searching = shortcutSearch.trim().length > 0;
  const emptyState = filteredSections.length === 0 ? shortcutSearchEmptyState(shortcutSearch) : null;

  useEffect(() => {
    if (!open) {
      setShortcutSearch('');
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard Shortcuts">
      <div className="space-y-3">
        <div className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2 text-secondary">
          <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
          <input
            aria-label="Search keyboard shortcuts"
            autoFocus
            className="focus-ring h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
            onChange={(event) => setShortcutSearch(event.currentTarget.value)}
            placeholder="Search shortcuts"
            type="search"
            value={shortcutSearch}
          />
          <span className="numeric shrink-0 text-[10px] text-muted">
            {visibleShortcutCount}/{totalShortcutCount}
          </span>
          {searching ? (
            <button
              aria-label="Clear shortcut search"
              className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => setShortcutSearch('')}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </button>
          ) : null}
        </div>
        {emptyState ? (
          <div className="rounded border border-dashed border-border bg-input px-3 py-8 text-center">
            <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
            <div className="text-[12px] font-medium text-secondary">{emptyState.title}</div>
            <div className="mx-auto mt-1 max-w-[300px] text-[11px] leading-4 text-muted">{emptyState.body}</div>
            <button
              className="focus-ring mt-3 h-8 rounded border border-border bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => setShortcutSearch('')}
              type="button"
            >
              {emptyState.actionLabel}
            </button>
          </div>
        ) : (
          <div className="grid max-h-[64vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
            {filteredSections.map((section) => (
              <div className="rounded border border-border bg-input px-3 py-2" key={section.title}>
                <div className="text-[12px] font-medium text-primary">{section.title}</div>
                <div className="mt-2 space-y-1">
                  {section.rows.map((row) => (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-[11px]" key={row.action}>
                      <span className="min-w-0 truncate text-secondary">{row.action}</span>
                      <kbd className="numeric rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-primary">{row.shortcut}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="About GIMPshop Web">
      <div className="space-y-3 text-[12px] leading-5 text-secondary">
        <div>
          <div className="text-[15px] font-semibold text-primary">GIMPshop Web</div>
          <div className="text-[11px] text-muted">Client-side, WebGL2 photo editor</div>
        </div>
        <p>
          Built with Vite, React 18, TypeScript, Zustand, Tailwind CSS, Radix UI, lucide-react, and a WebGL2 compositor.
        </p>
        <p>
          Blend modes, color operations, filters, selections, and the non-destructive pipeline are modeled after GIMP and GEGL algorithms.
        </p>
      </div>
    </Dialog>
  );
}
