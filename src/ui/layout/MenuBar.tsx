import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlertCircle, AlignCenter, AlignLeft, AlignRight, Bold, Box, Check, ClipboardList, Download, FileDown, FileUp, Italic, LoaderCircle, Plus, Save, Search, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';

import { AUTOMATION_LLM_TOOL_MANIFEST, BUILT_IN_AUTOMATION_RECIPES, automationLlmPrompt, loadCustomAutomationRecipes } from '@/lib/automation/recipes';
import { editorCommandAutomationMeta } from '@/lib/automation/editorCommands';
import { clipboardErrorMessage, copyPaletteToClipboard, copyTextToClipboard, readPaletteFromClipboard } from '@/lib/clipboardText';
import { cropToSelectionSummary } from '@/lib/cropToSelection';
import { MAX_IMAGE_DATA_DIMENSION, canvasResizeSummary, imageScaleSummary } from '@/lib/dimensions';
import { editorHandoffDownloadFilename, editorHandoffFallbackMeta, editorHandoffLauncherMeta, editorHandoffPayload } from '@/lib/editorHandoff';
import { decodeBlobToImageData, encodePixelsToBlob, exportExtension, isAvifExportSupported, type ExportFormat } from '@/lib/export/encode';
import { exportFileNamePreview, exportSummary, type ExportBackground } from '@/lib/export/summary';
import {
  addExportSizeTarget,
  buildExportDownloadTargets,
  clampExportScale,
  createExportWorkspacePreset,
  EXPORT_WORKSPACE_PRESETS_STORAGE_KEY,
  exportEstimateEligibility,
  exportScaleFromHeight,
  exportScaleFromWidth,
  exportScaleLabel,
  exportTargetDimensions,
  exportTargetValidationError,
  formatExportBytes,
  loadExportWorkspacePresets,
  MAX_EXPORT_QUEUE_ITEMS,
  persistExportWorkspacePresets,
  removeExportSizeTarget,
  removeExportWorkspacePreset,
  suggestedExportSuffix,
  upsertExportWorkspacePreset,
  withExportSizeScale,
  type ExportDownloadTarget,
  type ExportPreviewBackdrop,
  type ExportSizeTarget,
  type ExportWorkspacePreset,
} from '@/lib/export/workspace';
import { flattenImageSummary } from '@/lib/flattenImage';
import { effectComparisonControlMeta } from '@/lib/effectComparison';
import { groupCollapseActionMeta } from '@/lib/groupCollapse';
import { historySummaryPayload } from '@/lib/historySummary';
import { guidePositionInBounds } from '@/lib/guides';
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
import { contextualActionBarVisibilityMeta, runContextualActionBarSuggestion } from '@/lib/contextualActionBar';
import { resolveContextualCommands } from '@/lib/contextualCommands';
import {
  colorContrastCopyText,
  colorContrastCssTokensText,
  colorContrastSummary,
  readableBackgroundSuggestionMeta,
  readableForegroundSuggestionMeta,
} from '@/lib/colorContrast';
import { colorCssTokenText, type ToolbarColorTarget } from '@/lib/toolbarColors';
import { documentStatusCopyText, documentTopbarStatusMeta } from '@/lib/documentStats';
import { emptyCanvasSampleTourItems, type EmptyCanvasSampleTourItem } from '@/lib/emptyCanvas';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { OP_PRESETS } from '@/engine/ops/presets';
import { layerDeleteSummary, layerMaskApplySummary, layerMaskDeleteSummary } from '@/lib/layerDelete';
import { layerClipboardPayload, type LayerClipboardFormat } from '@/lib/layerCss';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { layerMergeDownActionMeta, layerMergeDownSummary } from '@/lib/layerMerge';
import { layerStackSummaryPayload } from '@/lib/layerStackSummary';
import { duplicateLayerNameDraft } from '@/lib/layerNames';
import { activeLayerStatusCopyText, duplicateLayerSetupSummary, newGroupSetupSummary, newLayerSetupSummary, renameLayerSetupSummary } from '@/lib/layerMeta';
import { opDefinitionsByCategory, type OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { GuideOrientation } from '@/model/Guide';
import type { Layer, LayerColorLabel, TextContent } from '@/model/Layer';
import { DOCUMENT_SIZE_PRESETS, documentSetupSummary, presetMatchesSize, presetSizeLabel } from '@/lib/documentPresets';
import { preferencesSummary } from '@/lib/preferences';
import {
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  dispatchAutomationPanelCommand,
  essentialPanelDockPanelLabel,
  isAutomationPanelVisibilityEventDetail,
  isEssentialPanelDockPanelId,
  loadAutomationPanelCollapsed,
  visiblePanelDockPanelIds,
} from '@/lib/panelDock';
import { ACCENT_PRESETS, appearanceSummary, resolveThemeMode, type AppearanceState, type ThemeMode } from '@/lib/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  experienceModeOption,
  experienceModeSummary,
  experienceModeToggleMeta,
  type ExperienceMode,
} from '@/lib/experienceMode';
import { layerStylePresetPaletteCommandMeta, lookPresetPaletteCommandMeta, textStylePresetPaletteCommandMeta } from '@/lib/presetPaletteCommands';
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
import { savedPaletteCssTokensText } from '@/lib/savedColors';
import { selectionAdjustSummary, type SelectionAdjustKind } from '@/lib/selectionAdjust';
import { selectionStatusCopyText } from '@/lib/selectionHud';
import { stampVisibleActionMeta } from '@/lib/stampVisible';
import { textLayerClipboardPayload, type TextLayerClipboardFormat } from '@/lib/textCss';
import { DEFAULT_TEXT_FONT_FAMILY, TEXT_FONT_OPTIONS, textLayerSetupSummary } from '@/lib/textOptions';
import { TEXT_STYLE_PRESETS } from '@/lib/textStylePresets';
import { pickerLastPickMeta, textAlignToggleItems, textStyleToggleMeta } from '@/lib/toolStatus';
import { navigatorFitRectViewport, navigatorViewCopyPayload, type NavigatorRect } from '@/lib/navigator';
import { nextZoomPercent } from '@/lib/viewportZoom';
import { workspaceResetSummary, type WorkspaceResetSummary } from '@/lib/workspaceReset';
import { workspaceSummaryPayload } from '@/lib/workspaceSummary';
import { useCanvasActions, type CompositeSnapshot, type ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { ContextualActionBar, CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/ContextualActionBar';
import { CommandPalette } from '@/ui/layout/CommandPalette';
import { HostedAccountButton } from '@/ui/hosted/HostedAccessGate';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { ConfirmDialog, Dialog, Dropdown, IconButton, NumberInput, Select, Slider, ToggleGroup, Tooltip, type DropdownItem } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_SPLIT_FOOTER_CLASS, DIALOG_TITLE_CLASS } from '@/ui/primitives/dialogLayout';
import { useEditorStore, type CanvasAnchor, type LayerAlignKind, type LayerAlignTarget, type LayerAnchor, type LayerFill, type MaskFill, type NewDocumentFill, type PanelId, type ToolId } from '@/state/editorStore';

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Inspector',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
};
const panelIds = Object.keys(panelLabels) as PanelId[];
const proOnlyPanelIds = new Set<PanelId>(['scopes', 'navigator']);

function saveTextFile(fileName: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = globalThis.document.createElement('a');

  link.href = url;
  link.download = fileName;
  globalThis.document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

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
const visibleDialogCommandTitles = new Set([
  'About GIMPshop Web',
  'Apply Layer Mask',
  'Clear History',
  'Crop to Selection',
  'Delete Layer',
  'Delete Layer Mask',
  'Flatten Image',
  'Keyboard Shortcuts',
  'Merge Down',
  'Reset Workspace',
]);

function menuCommandTitle(item: DropdownItem): string {
  return item.label.replace(/^✓\s*/, '').replace(/\.{3}$/, '');
}

function mapDropdownItems(
  items: DropdownItem[],
  transform: (item: DropdownItem) => DropdownItem,
): DropdownItem[] {
  return items.map((item) => {
    const withChildren = item.children
      ? { ...item, children: mapDropdownItems(item.children, transform) }
      : item;
    return transform(withChildren);
  });
}

function forEachDropdownLeaf(items: DropdownItem[], visit: (item: DropdownItem) => void): void {
  for (const item of items) {
    if (item.children?.length) {
      forEachDropdownLeaf(item.children, visit);
      continue;
    }

    visit(item);
  }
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

const pickerPaletteOptions = [
  { id: 'target-foreground', title: 'Color Picker: Sample Foreground', options: { pickerTarget: 'foreground' } },
  { id: 'target-background', title: 'Color Picker: Sample Background', options: { pickerTarget: 'background' } },
  { id: 'source-merged', title: 'Color Picker: Source Merged', options: { pickerSampleMerged: true } },
  { id: 'source-layer', title: 'Color Picker: Source Layer', options: { pickerSampleMerged: false } },
  { id: 'sample-point', title: 'Color Picker: Point Sample', options: { pickerSampleSize: 1 } },
  { id: 'sample-3x3', title: 'Color Picker: 3x3 Average', options: { pickerSampleSize: 3 } },
  { id: 'sample-5x5', title: 'Color Picker: 5x5 Average', options: { pickerSampleSize: 5 } },
] as const;

function projectFileNameDraft(documentName: string): string {
  const trimmed = documentName.trim() || 'Untitled';
  return /\.gimpshop$/i.test(trimmed) ? trimmed : trimmed + '.gimpshop';
}

function exportFileNameDraft(documentName: string, format: ExportFormat): string {
  const trimmed = documentName.trim() || 'Untitled';
  const withoutExtension = trimmed.replace(/\.(?:png|jpe?g|webp|avif)$/i, '');
  return withoutExtension + '.' + exportExtension(format);
}

type ScopedExportWorkspacePreset = ExportWorkspacePreset & { scope: ExportScope };

function isExportScope(value: unknown): value is ExportScope {
  return value === 'document' || value === 'selection' || value === 'active-layer';
}

function loadScopedExportWorkspacePresets(): ScopedExportWorkspacePreset[] {
  const presets = loadExportWorkspacePresets();
  const scopesByName = new Map<string, ExportScope>();

  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY)
      : null;
    const value: unknown = raw ? JSON.parse(raw) : null;

    if (Array.isArray(value)) {
      for (const candidate of value) {
        if (!candidate || typeof candidate !== 'object') {
          continue;
        }

        const record = candidate as { name?: unknown; scope?: unknown };
        if (typeof record.name === 'string' && isExportScope(record.scope)) {
          scopesByName.set(record.name.trim().toLocaleLowerCase(), record.scope);
        }
      }
    }
  } catch {
    // The base preset loader already handles malformed or unavailable storage.
  }

  return presets.map((preset) => ({
    ...preset,
    scope: scopesByName.get(preset.name.toLocaleLowerCase()) ?? 'document',
  }));
}

function availableExportScope(
  requested: ExportScope,
  hasSelection: boolean,
  activeLayerExportable: boolean,
): { notice: string | null; scope: ExportScope } {
  if (requested === 'selection' && !hasSelection) {
    return {
      notice: 'Selection export was remembered, but this document has no active selection. Using Document instead.',
      scope: 'document',
    };
  }

  if (requested === 'active-layer' && !activeLayerExportable) {
    return {
      notice: 'Layer export was remembered, but no exportable layer is selected. Using Document instead.',
      scope: 'document',
    };
  }

  return { notice: null, scope: requested };
}

function includeAutomationInWorkspaceReset(
  summary: WorkspaceResetSummary | null,
  automationPanelCollapsed: boolean,
): WorkspaceResetSummary | null {
  if (automationPanelCollapsed) {
    return summary;
  }

  if (summary) {
    return {
      ...summary,
      body: summary.body.replace(
        ' The current document, layers, and history stay unchanged.',
        ' This will also collapse the Automation panel. The current document, layers, and history stay unchanged.',
      ),
    };
  }

  return {
    body: 'Reset workspace layout? This will collapse the Automation panel. The current document, layers, and history stay unchanged.',
    collapsedPanelCount: 0,
    collapsedPanelLabels: [],
    confirmLabel: 'Reset Workspace',
    expandedPanelCount: 0,
    expandedPanelLabels: [],
    restoresPanelDock: false,
    restoresPanelWidth: false,
    restoresPerfHud: false,
    restoresPixelGrid: false,
    restoresRulers: false,
    restoresGuides: false,
    restoresGuideSnapping: false,
    restoresEssentialPanel: false,
    restoresEffectComparison: false,
    restoresEffectComparisonSplit: false,
    title: 'Reset Workspace',
  };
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
  const commandRegistry = useEditorCommandRegistry();
  const document = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  const dirty = useEditorStore((state) => state.dirty);
  const documentStartContext = useEditorStore((state) => state.documentStartContext);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentColors = useEditorStore((state) => state.recentColors);
  const savedColors = useEditorStore((state) => state.savedColors);
  const viewport = useEditorStore((state) => state.viewport);
  const history = useEditorStore((state) => state.history);
  const activeEssentialPanel = useEditorStore((state) => state.activeEssentialPanel);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showGuides = useEditorStore((state) => state.showGuides);
  const snapToGuides = useEditorStore((state) => state.snapToGuides);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const showPanels = useEditorStore((state) => state.showPanels);
  const showPerfHud = useEditorStore((state) => state.showPerfHud);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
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
  const setLayerBlendMode = useEditorStore((state) => state.setLayerBlendMode);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const deleteLayerMask = useEditorStore((state) => state.deleteLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const applyLayerMask = useEditorStore((state) => state.applyLayerMask);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const ungroupLayer = useEditorStore((state) => state.ungroupLayer);
  const setAllGroupsCollapsed = useEditorStore((state) => state.setAllGroupsCollapsed);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const applyPreset = useEditorStore((state) => state.applyPreset);
  const customPresets = useEditorStore((state) => state.customPresets);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const applyAutoLevels = useEditorStore((state) => state.applyAutoLevels);
  const applyAutoColor = useEditorStore((state) => state.applyAutoColor);
  const applyAutoContrast = useEditorStore((state) => state.applyAutoContrast);
  const applyAutoWhiteBalance = useEditorStore((state) => state.applyAutoWhiteBalance);
  const flipDocument = useEditorStore((state) => state.flipDocument);
  const rotateDocument = useEditorStore((state) => state.rotateDocument);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const customLayerStylePresets = useEditorStore((state) => state.customLayerStylePresets);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const rasterizeTextLayer = useEditorStore((state) => state.rasterizeTextLayer);
  const textLayerToSelection = useEditorStore((state) => state.textLayerToSelection);
  const centerTextLayer = useEditorStore((state) => state.centerTextLayer);
  const fitTextLayerToWidth = useEditorStore((state) => state.fitTextLayerToWidth);
  const fitTextLayerToBounds = useEditorStore((state) => state.fitTextLayerToBounds);
  const layerBoundsToSelection = useEditorStore((state) => state.layerBoundsToSelection);
  const alignLayer = useEditorStore((state) => state.alignLayer);
  const snapLayerToAnchor = useEditorStore((state) => state.snapLayerToAnchor);
  const centerLayer = useEditorStore((state) => state.centerLayer);
  const resetLayerTransform = useEditorStore((state) => state.resetLayerTransform);
  const flipLayer = useEditorStore((state) => state.flipLayer);
  const fitLayerToBounds = useEditorStore((state) => state.fitLayerToBounds);
  const fillLayerToBounds = useEditorStore((state) => state.fillLayerToBounds);
  const cropLayerToBounds = useEditorStore((state) => state.cropLayerToBounds);
  const rotateLayerByDegrees = useEditorStore((state) => state.rotateLayerByDegrees);
  const setLayerClipToBelow = useEditorStore((state) => state.setLayerClipToBelow);
  const setAdjustmentScope = useEditorStore((state) => state.setAdjustmentScope);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const selectAll = useEditorStore((state) => state.selectAll);
  const selectNone = useEditorStore((state) => state.selectNone);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const featherSelection = useEditorStore((state) => state.featherActiveSelection);
  const growSelection = useEditorStore((state) => state.growActiveSelection);
  const shrinkSelection = useEditorStore((state) => state.shrinkActiveSelection);
  const borderSelection = useEditorStore((state) => state.borderActiveSelection);
  const clearHistory = useEditorStore((state) => state.clearHistory);
  const clearRecentFiles = useEditorStore((state) => state.clearRecentFiles);
  const clearRecentColors = useEditorStore((state) => state.clearRecentColors);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const resetColors = useEditorStore((state) => state.resetColors);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const toggleGuides = useEditorStore((state) => state.toggleGuides);
  const toggleGuideSnapping = useEditorStore((state) => state.toggleGuideSnapping);
  const addGuide = useEditorStore((state) => state.addGuide);
  const clearGuides = useEditorStore((state) => state.clearGuides);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const togglePerfHud = useEditorStore((state) => state.togglePerfHud);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const resetWorkspace = useEditorStore((state) => state.resetWorkspace);
  const setAllPanelsCollapsed = useEditorStore((state) => state.setAllPanelsCollapsed);
  const togglePanel = useEditorStore((state) => state.togglePanel);
  const appearance = useEditorStore((state) => state.appearance);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const setAppearanceTheme = useEditorStore((state) => state.setAppearanceTheme);
  const setAppearanceAccent = useEditorStore((state) => state.setAppearanceAccent);
  const setExperienceMode = useEditorStore((state) => state.setExperienceMode);
  const zenMode = useEditorStore((state) => state.zenMode);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);

  const [automationPanelCollapsed, setAutomationPanelCollapsed] = useState(loadAutomationPanelCollapsed);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [contextualActionBarCollapsed, setContextualActionBarCollapsed] = useState(false);
  const [contextualActionBarPortal, setContextualActionBarPortal] = useState<HTMLElement | null>(null);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [canvasDialogOpen, setCanvasDialogOpen] = useState(false);
  const [scaleDialogOpen, setScaleDialogOpen] = useState(false);
  const [newGuideDialogOpen, setNewGuideDialogOpen] = useState(false);
  const [newGuideOrientation, setNewGuideOrientation] = useState<GuideOrientation>('vertical');
  const [newGuidePosition, setNewGuidePosition] = useState(0);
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
  const [pendingResetWorkspace, setPendingResetWorkspace] = useState<WorkspaceResetSummary | null>(null);
  const [handoffFallbackText, setHandoffFallbackText] = useState<string | null>(null);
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
  const [textLayerLetterSpacing, setTextLayerLetterSpacing] = useState(0);
  const [textLayerLineHeight, setTextLayerLineHeight] = useState(1.25);
  const [textLayerColor, setTextLayerColor] = useState('#f2f2f4');
  const [saveAsName, setSaveAsName] = useState('Untitled.gimpshop');
  const [selectionAdjustDialogOpen, setSelectionAdjustDialogOpen] = useState(false);
  const [selectionAdjustKind, setSelectionAdjustKind] = useState<SelectionAdjustKind>('feather');
  const [selectionAdjustRadius, setSelectionAdjustRadius] = useState(12);
  const compactCommandPaletteLauncherRef = useRef<HTMLButtonElement>(null);
  const wideCommandPaletteLauncherRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setContextualActionBarPortal(globalThis.document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID));
  }, []);

  useEffect(() => {
    const syncAutomationPanelVisibility = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (isAutomationPanelVisibilityEventDetail(detail)) {
        setAutomationPanelCollapsed(detail.collapsed);
      }
    };

    window.addEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, syncAutomationPanelVisibility);
    return () => window.removeEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, syncAutomationPanelVisibility);
  }, []);

  const focusCommandPaletteLauncher = useCallback(() => {
    const launchers = [wideCommandPaletteLauncherRef.current, compactCommandPaletteLauncherRef.current];
    const visibleLauncher = launchers.find((launcher) => launcher && launcher.getClientRects().length > 0);
    const canvasWorkspace = globalThis.document.getElementById('canvas-workspace');

    (visibleLauncher ?? canvasWorkspace ?? launchers.find((launcher) => launcher !== null))?.focus();
  }, []);

  const hasDocument = document !== null;
  const effectComparisonMeta = effectComparisonControlMeta(
    document,
    compareEffectsEnabled,
    SHORTCUTS.compareEffects,
  );
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const activeLayerIndex = activeLayer && document ? document.layers.findIndex((layer) => layer.id === activeLayer.id) : -1;
  const hasActiveLayer = activeLayer !== null;
  const activeLayerCanClip = Boolean(activeLayer && document && canLayerClipToBelow(document.layers, activeLayer.id));
  const activeLayerParentIsGroup = Boolean(
    activeLayer?.parentId
    && document?.layers.some((candidate) => candidate.id === activeLayer.parentId && candidate.type === 'group'),
  );
  const activeGroup = activeLayer?.type === 'group' ? activeLayer : null;
  const canCutPixels = activeLayer?.type === 'raster' && !activeLayer.locked;
  const canAddEffect = activeLayer !== null && activeLayer.type !== 'group';
  const canApplyLookPreset = canAddEffect;
  const canApplyLayerStylePreset = activeLayer !== null && activeLayer.type !== 'group';
  const canApplyTextStylePreset = Boolean(activeLayer?.text);
  const mergeDownMeta = layerMergeDownActionMeta(document, activeLayer);
  const canMergeDown = !mergeDownMeta.disabled;
  const stampVisibleMeta = stampVisibleActionMeta(document);
  const canStampVisible = !stampVisibleMeta.disabled;
  const canSetGroupPassThrough = activeGroup !== null && activeGroup.blendMode !== 'pass-through';
  const canSetGroupNormal = activeGroup !== null && activeGroup.blendMode !== 'normal';
  const collapseAllGroupsMeta = groupCollapseActionMeta(document, 'collapse');
  const expandAllGroupsMeta = groupCollapseActionMeta(document, 'expand');
  const canRasterizeText = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const canCopyText = Boolean(activeLayer?.text);
  const canTextToSelection = Boolean(activeLayer?.text);
  const canLayerBoundsToSelection = activeLayer !== null && activeLayer.type !== 'group';
  const canCenterText = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const canFitText = canCenterText;
  const hasRasterBelow =
    activeLayer !== null && document !== null
      ? document.layers
          .slice(0, activeLayerIndex)
          .some((layer) => layer.parentId === activeLayer.parentId && layer.type === 'raster')
      : false;
  const canMatchColor = canCutPixels && hasRasterBelow;
  const canApplyMask = activeLayer !== null && activeLayer.hasMask && activeLayer.type === 'raster';
  const hasSelection = Boolean(document?.selection?.bounds);
  const canAlignLayer = activeLayer?.type === 'raster' && activeLayer.locked !== true;
  const canFitPixelLayer = activeLayer?.type === 'raster' && !activeLayer.text && activeLayer.locked !== true;
  const canFitViewToSelection = hasDocument && hasSelection;
  const canFitViewToActiveLayer = activeLayer !== null && activeLayer.type !== 'group';
  const canCombineTextWithSelection = canTextToSelection && hasSelection;
  const canCombineLayerBoundsWithSelection = canLayerBoundsToSelection && hasSelection;
  const canAlignLayerToSelection = canAlignLayer && hasSelection;
  const canFitPixelLayerToSelection = canFitPixelLayer && hasSelection;
  const canFitTextToSelection = canFitText && hasSelection;
  const canAddLayerMask = activeLayer !== null && !activeLayer.hasMask;
  const canAddLayerMaskFromSelection = canAddLayerMask && hasSelection;
  const undoLabel = history.undoStack[history.undoStack.length - 1]?.label ?? null;
  const redoLabel = history.redoStack[history.redoStack.length - 1]?.label ?? null;
  const currentWorkspaceResetSummary = useMemo(
    () => includeAutomationInWorkspaceReset(
      workspaceResetSummary({ activeEssentialPanel, collapsedPanels, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, experienceMode, panelWidth, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapToGuides }),
      automationPanelCollapsed,
    ),
    [activeEssentialPanel, automationPanelCollapsed, collapsedPanels, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, experienceMode, panelWidth, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapToGuides],
  );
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
  const visiblePanelIds = visiblePanelDockPanelIds(experienceMode);
  const essentialsFocusDock = experienceMode === 'essentials';
  const allPanelsCollapsed = !essentialsFocusDock
    && automationPanelCollapsed
    && visiblePanelIds.every((panel) => collapsedPanels[panel]);
  const allPanelsExpanded = !essentialsFocusDock
    && !automationPanelCollapsed
    && visiblePanelIds.every((panel) => !collapsedPanels[panel]);
  const automationPanelFocused = experienceMode === 'pro'
    && showPanels
    && !automationPanelCollapsed
    && visiblePanelIds.every((panel) => collapsedPanels[panel]);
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
  const openNewGuideDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;

    if (!currentDocument) {
      return;
    }

    setNewGuideOrientation('vertical');
    setNewGuidePosition(Math.round(currentDocument.width / 2));
    setNewGuideDialogOpen(true);
  }, []);
  const openExportDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (currentDocument) {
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
    const summary = includeAutomationInWorkspaceReset(
      workspaceResetSummary({
        activeEssentialPanel: state.activeEssentialPanel,
        collapsedPanels: state.collapsedPanels,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsPeek: state.compareEffectsPeek,
        compareEffectsSplit: state.compareEffectsSplit,
        experienceMode: state.experienceMode,
        panelWidth: state.panelWidth,
        showPanels: state.showPanels,
        showPerfHud: state.showPerfHud,
        showPixelGrid: state.showPixelGrid,
        showRulers: state.showRulers,
        showGuides: state.showGuides,
        snapToGuides: state.snapToGuides,
      }),
      loadAutomationPanelCollapsed(),
    );

    if (!summary) {
      return;
    }

    setPendingResetWorkspace(summary);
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
    setPendingResetWorkspace(null);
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
    setTextLayerLetterSpacing(editorState.toolOptions.textLetterSpacing);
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

  const copyActiveTextLayer = useCallback((format: TextLayerClipboardFormat) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!layer?.text) {
      actions?.showToast('Select an editable text layer first.', 'error');
      return;
    }

    const payload = textLayerClipboardPayload(format, layer.text, layer.name, layer.size.w, layer.size.h);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  }, [actions]);

  const copyActiveLayerHandoff = useCallback((format: LayerClipboardFormat) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!layer) {
      actions?.showToast('Select a layer before copying layer CSS.', 'error');
      return;
    }

    const payload = layerClipboardPayload(format, layer);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  }, [actions]);

  const copyLayerStackSummary = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;

    if (!currentDocument) {
      actions?.showToast('Open or create a document before copying layer stack summary', 'error');
      return;
    }

    const payload = layerStackSummaryPayload(currentDocument);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy layer stack summary.'), 'error');
      });
  }, [actions]);

  const lastPickDisabledReason = 'Sample a color with the Color Picker first';
  const copyLastPickedColor = useCallback(() => {
    const meta = pickerLastPickMeta(useEditorStore.getState().lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    void copyTextToClipboard(meta.color)
      .then(() => actions?.showToast('Copied ' + meta.color, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy color.'), 'error');
      });
  }, [actions]);
  const saveLastPickedColor = useCallback(() => {
    const state = useEditorStore.getState();
    const meta = pickerLastPickMeta(state.lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    const alreadySaved = state.savedColors.includes(meta.color.toLowerCase());
    state.addSavedColor(meta.color);
    actions?.showToast(alreadySaved ? 'Moved ' + meta.color + ' to top of palette' : 'Saved ' + meta.color + ' to palette', 'success');
  }, [actions]);
  const sendLastPickedColorToOppositeSwatch = useCallback(() => {
    const state = useEditorStore.getState();
    const meta = pickerLastPickMeta(state.lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    if (meta.oppositeTarget === 'foreground') {
      state.setForegroundColor(meta.color);
    } else {
      state.setBackgroundColor(meta.color);
    }

    actions?.showToast('Sent ' + meta.color + ' to ' + meta.oppositeTarget + ' swatch', 'success');
  }, [actions]);
  const setReadableForeground = useCallback(() => {
    const state = useEditorStore.getState();
    const suggestion = readableForegroundSuggestionMeta(state.backgroundColor);

    state.setForegroundColor(suggestion.color);
    actions?.showToast('Set foreground to ' + suggestion.color + ' for ' + suggestion.ratioText + ' contrast', 'success');
  }, [actions]);
  const setReadableBackground = useCallback(() => {
    const state = useEditorStore.getState();
    const suggestion = readableBackgroundSuggestionMeta(state.foregroundColor);

    state.setBackgroundColor(suggestion.color);
    actions?.showToast('Set background to ' + suggestion.color + ' for ' + suggestion.ratioText + ' contrast', 'success');
  }, [actions]);
  const copyContrastSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const contrast = colorContrastSummary(state.foregroundColor, state.backgroundColor);

    void copyTextToClipboard(colorContrastCopyText(state.foregroundColor, state.backgroundColor, contrast.ratioText, contrast.rating))
      .then(() => actions?.showToast('Copied contrast summary', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy contrast summary.'), 'error');
      });
  }, [actions]);
  const copyColorCssTokens = useCallback(() => {
    const state = useEditorStore.getState();
    const contrast = colorContrastSummary(state.foregroundColor, state.backgroundColor);

    void copyTextToClipboard(colorContrastCssTokensText(state.foregroundColor, state.backgroundColor, contrast.ratioText, contrast.rating))
      .then(() => actions?.showToast('Copied color CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy color CSS tokens.'), 'error');
      });
  }, [actions]);
  const copySingleColorCssToken = useCallback((target: ToolbarColorTarget) => {
    const state = useEditorStore.getState();
    const color = target === 'foreground' ? state.foregroundColor : state.backgroundColor;
    const text = colorCssTokenText(target, color);

    if (!text) {
      actions?.showToast('Could not copy ' + target + ' CSS token.', 'error');
      return;
    }

    void copyTextToClipboard(text)
      .then(() => actions?.showToast('Copied ' + target + ' CSS token', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy ' + target + ' CSS token.'), 'error');
      });
  }, [actions]);
  const saveContrastPair = useCallback(() => {
    const state = useEditorStore.getState();

    state.addSavedColors([state.foregroundColor, state.backgroundColor]);
    actions?.showToast('Saved contrast pair to palette', 'success');
  }, [actions]);
  const copySavedPaletteCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying palette CSS tokens', 'error');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.savedColors))
      .then(() => actions?.showToast('Copied saved palette CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette CSS tokens.'), 'error');
      });
  }, [actions]);
  const copySavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying the saved palette', 'error');
      return;
    }

    void copyPaletteToClipboard(state.savedColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' saved ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette.'), 'error');
      });
  }, [actions]);
  const pasteSavedPalette = useCallback(() => {
    void readPaletteFromClipboard()
      .then((colors) => {
        useEditorStore.getState().addSavedColors(colors);
        actions?.showToast('Pasted ' + colors.length.toString() + ' palette ' + (colors.length === 1 ? 'color' : 'colors'), 'success');
      })
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not paste HEX/CSS palette.'), 'error');
      });
  }, [actions]);
  const copyRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent colors', 'error');
      return;
    }

    void copyPaletteToClipboard(state.recentColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' recent ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent colors.'), 'error');
      });
  }, [actions]);
  const copyRecentColorCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent color CSS tokens', 'error');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.recentColors))
      .then(() => actions?.showToast('Copied recent color CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent color CSS tokens.'), 'error');
      });
  }, [actions]);
  const saveRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before saving recent colors', 'error');
      return;
    }

    state.addSavedColors(state.recentColors);
    actions?.showToast('Saved ' + state.recentColors.length.toString() + ' recent ' + (state.recentColors.length === 1 ? 'color' : 'colors') + ' to palette', 'success');
  }, [actions]);
  const clearRecentColorsFromMenu = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('No recent colors to clear', 'error');
      return;
    }

    clearRecentColors();
    actions?.showToast('Cleared recent colors', 'success');
  }, [actions, clearRecentColors]);
  const sortSavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length <= 1) {
      actions?.showToast('Save at least 2 colors before sorting the palette', 'error');
      return;
    }

    state.sortSavedColorsByHue();
    actions?.showToast('Sorted saved palette by hue', 'success');
  }, [actions]);
  const copyDocumentStatus = useCallback(() => {
    const state = useEditorStore.getState();

    if (!state.document) {
      actions?.showToast('Open or create a document before copying document status', 'error');
      return;
    }

    void copyTextToClipboard(documentStatusCopyText(state.document, state.dirty, state.savedProjectName, state.viewport.zoom, state.history))
      .then(() => actions?.showToast('Copied document status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy document status.'), 'error');
      });
  }, [actions]);
  const copyHistorySummary = useCallback(() => {
    const state = useEditorStore.getState();

    if (!state.document) {
      actions?.showToast('Open or create a document before copying history summary', 'error');
      return;
    }

    const payload = historySummaryPayload(state.history, { documentName: state.document.name });

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy history summary.'), 'error');
      });
  }, [actions]);
  const copyEditorHandoffText = useCallback((text: string) => {
    if (!text.trim()) {
      return;
    }

    void copyTextToClipboard(text)
      .then(() => {
        setHandoffFallbackText(null);
        actions?.showToast('Copied editor handoff pack.', 'success');
      })
      .catch((error: unknown) => {
        setHandoffFallbackText(text);
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy editor handoff pack.'), 'error');
      });
  }, [actions]);
  const saveEditorHandoffText = useCallback((text: string) => {
    if (!text.trim()) {
      return;
    }

    const state = useEditorStore.getState();
    saveTextFile(editorHandoffDownloadFilename(state.document?.name ?? null), text);
    actions?.showToast('Saved editor handoff text file', 'success');
  }, [actions]);
  const copyEditorHandoffPack = useCallback(() => {
    const state = useEditorStore.getState();
    const payload = editorHandoffPayload({
      canvasSize: state.canvasSize,
      dirty: state.dirty,
      document: state.document,
      history: state.history,
      savedProjectName: state.savedProjectName,
      viewport: state.viewport,
      workspace: {
        activeEssentialPanel: state.activeEssentialPanel,
        collapsedPanels: state.collapsedPanels,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsPeek: state.compareEffectsPeek,
        compareEffectsSplit: state.compareEffectsSplit,
        experienceMode: state.experienceMode,
        panelWidth: state.panelWidth,
        showPanels: state.showPanels,
        showPixelGrid: state.showPixelGrid,
        showRulers: state.showRulers,
        showPerfHud: state.showPerfHud,
        showGuides: state.showGuides,
        snapToGuides: state.snapToGuides,
      },
    });

    copyEditorHandoffText(payload.text);
  }, [copyEditorHandoffText]);
	  const automationRecipePackText = useCallback(() => JSON.stringify(
	    {
	      recipes: [...BUILT_IN_AUTOMATION_RECIPES, ...loadCustomAutomationRecipes()],
	      toolManifest: AUTOMATION_LLM_TOOL_MANIFEST,
	    },
    null,
    2,
  ), []);
  const copyAutomationRecipePack = useCallback(() => {
    void copyTextToClipboard(automationRecipePackText())
      .then(() => actions?.showToast('Copied automation recipe pack', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy automation recipe pack.'), 'error');
      });
  }, [actions, automationRecipePackText]);
  const copyLlmAutomationPrompt = useCallback(() => {
    void copyTextToClipboard(automationLlmPrompt() + '\n\n' + JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2))
      .then(() => actions?.showToast('Copied LLM automation prompt', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy LLM automation prompt.'), 'error');
      });
  }, [actions]);
  const downloadAutomationRecipePack = useCallback(() => {
    saveTextFile('gimpshop-automation-recipes.json', automationRecipePackText());
    actions?.showToast('Downloaded automation recipe pack', 'success');
  }, [actions, automationRecipePackText]);
  const copyActiveLayerStatus = useCallback(() => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId) ?? null;

    if (!currentDocument || !layer) {
      actions?.showToast('Select a layer before copying layer status', 'error');
      return;
    }

    const groupChildCount = layer.type === 'group'
      ? currentDocument.layers.filter((candidate) => candidate.parentId === layer.id).length
      : undefined;

    void copyTextToClipboard(activeLayerStatusCopyText(layer, groupChildCount))
      .then(() => actions?.showToast('Copied active layer status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy active layer status.'), 'error');
      });
  }, [actions]);
  const copySelectionStatus = useCallback(() => {
    const state = useEditorStore.getState();
    const selection = state.document?.selection ?? null;

    if (!selection?.bounds) {
      actions?.showToast('Make a selection before copying selection status', 'error');
      return;
    }

    void copyTextToClipboard(selectionStatusCopyText(selection))
      .then(() => actions?.showToast('Copied selection status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy selection status.'), 'error');
      });
  }, [actions]);

  const fitViewToTarget = useCallback((target: NavigatorRect | null) => {
    if (!target) {
      return;
    }

    const state = useEditorStore.getState();
    const currentDocument = state.document;
    if (!currentDocument) {
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      target,
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
    );
    if (!nextViewport) {
      return;
    }

    state.setViewport(nextViewport);
  }, []);

  const fitViewToSelection = useCallback(() => {
    fitViewToTarget(useEditorStore.getState().document?.selection?.bounds ?? null);
  }, [fitViewToTarget]);

  const fitViewToActiveLayer = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId) ?? null;
    if (!layer || layer.type === 'group') {
      return;
    }

    fitViewToTarget({
      x: layer.offset.x,
      y: layer.offset.y,
      w: layer.size.w,
      h: layer.size.h,
    });
  }, [fitViewToTarget]);

  const copyNavigatorViewSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;

    if (!currentDocument) {
      actions?.showToast('Open a document before copying Navigator view summary', 'error');
      return;
    }

    const payload = navigatorViewCopyPayload(
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
      state.viewport,
      { documentName: currentDocument.name },
    );

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy Navigator view summary.'), 'error');
      });
  }, [actions]);

  const copyWorkspaceSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const payload = workspaceSummaryPayload({
      activeEssentialPanel: state.activeEssentialPanel,
      collapsedPanels: state.collapsedPanels,
      compareEffectsEnabled: state.compareEffectsEnabled,
      compareEffectsPeek: state.compareEffectsPeek,
      compareEffectsSplit: state.compareEffectsSplit,
      experienceMode: state.experienceMode,
      panelWidth: state.panelWidth,
      showPanels: state.showPanels,
      showPixelGrid: state.showPixelGrid,
      showRulers: state.showRulers,
      showPerfHud: state.showPerfHud,
      showGuides: state.showGuides,
      snapToGuides: state.snapToGuides,
    });

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy workspace summary.'), 'error');
      });
  }, [actions]);

  const sampleTourItems = useMemo(() => emptyCanvasSampleTourItems(), []);
  const openSampleTourCommand = useCallback((item: EmptyCanvasSampleTourItem) => {
    const createSample = actions?.createSample;

    if (!createSample) {
      return;
    }

    void createSample()
      .then((opened) => {
        if (!opened) {
          return;
        }

        const state = useEditorStore.getState();
        if (!state.showPanels) {
          state.togglePanels();
        }
        state.focusPanel(item.targetPanel);
      })
      .catch((error: unknown) => {
        actions?.showToast(error instanceof Error ? error.message : 'Could not open the sample project.', 'error');
      });
  }, [actions]);

  const dialogActions = useMemo(
    () => ({
      toggleCommandPalette: () => setCommandPaletteOpen((open) => !open),
      toggleShortcuts: () => setShortcutsDialogOpen((open) => !open),
      openNewDocument: openNewDialog,
      openNewLayer: openNewLayerDialog,
      openExport: openExportDialog,
      openMergeDown: openMergeDownDialog,
      copyEditorHandoffPack,
    }),
    [copyEditorHandoffPack, openExportDialog, openMergeDownDialog, openNewDialog, openNewLayerDialog],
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

  const layerAlignmentDisabledReason = !hasDocument
    ? 'Open or create a document before aligning a layer'
    : !activeLayer
      ? 'Select a raster or text layer before aligning it'
      : activeLayer.type !== 'raster'
        ? 'Select a raster or text layer before aligning it'
        : activeLayer.locked
          ? 'Unlock the active layer before aligning it'
          : undefined;
  const selectionLayerAlignmentDisabledReason = !hasDocument
    ? 'Open or create a document before aligning a layer to a selection'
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
    onSelect: () => activeLayer && alignLayer(activeLayer.id, item.kind, target),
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
      onSelect: () => activeLayer && snapLayerToAnchor(activeLayer.id, item.anchor, target),
    };
  };

  const changeExperienceMode = (mode: ExperienceMode): void => {
    if (mode === experienceMode) {
      return;
    }

    setExperienceMode(mode);
    const option = experienceModeOption(mode);
    actions?.showToast(
      option.label + ' workspace enabled. ' + option.description,
      'success',
    );
  };

  const openProPanel = (panel: PanelId, focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace enabled for the ' + panelLabels[panel] + ' panel.', 'success');
    }

    if (!state.showPanels) {
      state.togglePanels();
    }

    if (focus) {
      dispatchAutomationPanelCommand('hide');
      state.focusPanel(panel);
    } else if (state.collapsedPanels[panel]) {
      state.togglePanel(panel);
    }
  };

  const focusDockPanel = (panel: PanelId): void => {
    const state = useEditorStore.getState();

    if (!state.showPanels) {
      state.togglePanels();
    }

    if (state.experienceMode === 'pro') {
      dispatchAutomationPanelCommand('hide');
    }
    state.focusPanel(panel);
  };

  const openAutomationPanel = (focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace enabled for the Automation panel.', 'success');
    }

    if (!state.showPanels) {
      state.togglePanels();
    }

    dispatchAutomationPanelCommand(focus ? 'focus' : 'show');
  };

  const automationPanelItem = (): DropdownItem => {
    if (experienceMode === 'essentials') {
      return {
        commandAliasTitle: 'Toggle Automation Panel',
        commandId: 'editor.window.toggle-automation-panel',
        label: 'Open Automation Panel in Pro Workspace',
        onSelect: () => openAutomationPanel(false),
      };
    }

    return {
      commandAliasTitle: 'Toggle Automation Panel',
      commandId: 'editor.window.toggle-automation-panel',
      label: (automationPanelCollapsed ? 'Show ' : 'Hide ') + 'Automation Panel',
      onSelect: () => dispatchAutomationPanelCommand(automationPanelCollapsed ? 'show' : 'hide'),
    };
  };

  const focusAutomationPanelItem = (): DropdownItem => ({
    commandAliasTitle: 'Focus Automation Panel',
    commandId: 'editor.window.focus-automation-panel',
    disabled: automationPanelFocused,
    disabledReason: automationPanelFocused ? 'Automation is already focused' : undefined,
    label: experienceMode === 'essentials'
      ? 'Focus Automation Panel in Pro Workspace'
      : 'Focus Automation Panel',
    onSelect: () => openAutomationPanel(true),
  });

  const panelItem = (panel: PanelId): DropdownItem => {
    if (experienceMode === 'essentials' && proOnlyPanelIds.has(panel)) {
      return {
        commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        label: 'Open ' + panelLabels[panel] + ' Panel in Pro Workspace',
        onSelect: () => openProPanel(panel, false),
      };
    }

    if (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) {
      const label = essentialPanelDockPanelLabel(panel);

      return {
        commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        disabled: showPanels && activeEssentialPanel === panel,
        disabledReason: showPanels && activeEssentialPanel === panel
          ? label + ' is already open in the Focus Dock'
          : undefined,
        label: 'Open ' + label + ' Panel',
        onSelect: () => focusDockPanel(panel),
      };
    }

    return {
      commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
      commandId: 'editor.window.toggle-' + panel + '-panel',
      label: (collapsedPanels[panel] ? 'Show ' : 'Hide ') + panelLabels[panel] + ' Panel',
      onSelect: () => togglePanel(panel),
    };
  };

  const panelIsFocused = (panel: PanelId): boolean => {
    if (experienceMode === 'essentials' && proOnlyPanelIds.has(panel)) {
      return false;
    }

    if (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) {
      return showPanels && activeEssentialPanel === panel;
    }

    return showPanels
      && !collapsedPanels[panel]
      && automationPanelCollapsed
      && visiblePanelIds.every((candidate) => candidate === panel || collapsedPanels[candidate]);
  };

  const setAllProPanelsCollapsed = (collapsed: boolean): void => {
    setAllPanelsCollapsed(collapsed);
    dispatchAutomationPanelCommand(collapsed ? 'hide' : 'show');
  };

  const focusPanelItem = (panel: PanelId): DropdownItem => {
    if (experienceMode === 'essentials' && proOnlyPanelIds.has(panel)) {
      return {
        commandAliasTitle: 'Focus ' + panelLabels[panel] + ' Panel',
        commandId: 'editor.window.focus-' + panel + '-panel',
        label: 'Focus ' + panelLabels[panel] + ' Panel in Pro Workspace',
        onSelect: () => openProPanel(panel, true),
      };
    }

    const label = experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)
      ? essentialPanelDockPanelLabel(panel)
      : panelLabels[panel];

    return {
      commandAliasTitle: 'Focus ' + panelLabels[panel] + ' Panel',
      commandId: 'editor.window.focus-' + panel + '-panel',
      label: 'Focus ' + label + ' Panel',
      disabled: panelIsFocused(panel),
      disabledReason: panelIsFocused(panel)
        ? label + ' is already focused'
        : undefined,
      onSelect: () => focusDockPanel(panel),
    };
  };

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

    if (title === 'Collapse All Panels') {
      return 'All panels are already collapsed';
    }

    if (title === 'Expand All Panels') {
      return 'All panels are already expanded';
    }

    if (title.startsWith('Focus ') && title.endsWith(' Panel')) {
      return title.replace(/^Focus /, '') + ' is already focused';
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
      return mergeDownMeta.disabledReason ?? 'Select a non-group layer above another non-group layer';
    }

    if (title === 'Ungroup Layer') {
      return 'Select a group layer first';
    }

    if (title === 'Set Group Pass-through' || title === 'Set Group Normal') {
      if (!activeGroup) {
        return 'Select a group layer first';
      }

      return title === 'Set Group Pass-through' ? 'Group already uses Pass-through' : 'Group already uses Normal';
    }

    if (title === 'Rasterize Text Layer') {
      if (!activeLayer) {
        return 'Select an editable text layer first';
      }

      if (!activeLayer.text) {
        return 'Select an editable text layer first';
      }

      if (activeLayer.locked) {
        return 'Unlock the active text layer first';
      }

      return currentStateReason;
    }

    if (
      title === 'Copy Text CSS' ||
      title === 'Copy Text Content' ||
      title === 'Copy Text HTML' ||
      title === 'Copy Text HTML and CSS' ||
      title === 'Copy Text SVG' ||
      title === 'Text to Selection' ||
      title === 'Add Text to Selection' ||
      title === 'Subtract Text from Selection' ||
      title === 'Intersect Text with Selection'
    ) {
      if (!activeLayer?.text) {
        return 'Select an editable text layer first';
      }

      if ((title === 'Subtract Text from Selection' || title === 'Intersect Text with Selection') && !hasSelection) {
        return selectionReason;
      }

      return currentStateReason;
    }

    if (
      title === 'Center Text in Canvas' ||
      title === 'Center Text Horizontally' ||
      title === 'Center Text Vertically' ||
      title === 'Fit Text to Canvas' ||
      title === 'Fit Text to Selection' ||
      title === 'Fit Text to Canvas Width' ||
      title === 'Fit Text to Selection Width'
    ) {
      if (!activeLayer?.text) {
        return 'Select an editable text layer first';
      }

      if (activeLayer.locked) {
        return 'Unlock the active text layer first';
      }

      if ((title === 'Fit Text to Selection' || title === 'Fit Text to Selection Width') && !hasSelection) {
        return selectionReason;
      }

      return currentStateReason;
    }

    if (
      title === 'Fit Layer to Canvas' ||
      title === 'Fit Layer to Selection' ||
      title === 'Fill Layer to Canvas' ||
      title === 'Fill Layer to Selection' ||
      title === 'Crop Layer to Canvas' ||
      title === 'Crop Layer to Selection'
    ) {
      if (!activeLayer || activeLayer.type !== 'raster') {
        return 'Select a pixel layer first';
      }

      if (activeLayer.text) {
        if (title.startsWith('Fit')) {
          return 'Use Fit Text commands for editable text';
        }

        return title.startsWith('Fill') ? 'Use pixel layers for fill commands' : 'Use pixel layers for crop commands';
      }

      if (activeLayer.locked) {
        return 'Unlock the active pixel layer first';
      }

      if (
        (title === 'Fit Layer to Selection' ||
          title === 'Fill Layer to Selection' ||
          title === 'Crop Layer to Selection') &&
        !hasSelection
      ) {
        return selectionReason;
      }

      return currentStateReason;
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
        { label: 'Open...', shortcut: SHORTCUTS.open, onSelect: () => actions?.openFilePicker() },
        { label: 'Place as Layer...', disabled: !hasDocument, onSelect: () => actions?.placeFilePicker() },
        { label: 'Try Sample', onSelect: () => actions?.createSample() },
        ...sampleTourItems.map((item) => ({ label: item.commandTitle, onSelect: () => openSampleTourCommand(item) })),
        { label: 'Open Recent...', onSelect: () => setRecentDialogOpen(true) },
        { label: '-' },
        { label: 'Save Project', shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => actions?.saveProject() },
        { label: 'Save Project As...', disabled: !hasDocument, onSelect: openSaveAsDialog },
        {
          label: 'Layered Interchange',
          children: [
            { label: 'Export OpenRaster (.ora)', disabled: !hasDocument, onSelect: () => actions?.exportOpenRaster() },
            { label: 'Export OpenRaster — Flattened (.ora)', disabled: !hasDocument, onSelect: () => actions?.exportFlattenedOpenRaster() },
            { label: 'Export Photoshop (.psd)', disabled: !hasDocument, onSelect: () => actions?.exportPhotoshop() },
          ],
        },
        { label: 'Quick Export PNG', disabled: !hasDocument, onSelect: () => actions?.quickExportPng() },
        {
          commandAliasTitle: 'Export As',
          commandId: 'editor.file.export-as',
          label: 'Export for Web...',
          shortcut: SHORTCUTS.export,
          disabled: !hasDocument,
          onSelect: openExportDialog,
        },
        { label: 'Copy to Clipboard', disabled: !hasDocument, onSelect: () => actions?.copyCompositeToClipboard() },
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
        { label: 'Cut Pixels', shortcut: SHORTCUTS.cut, disabled: !canCutPixels, onSelect: () => actions?.cutPixelsToClipboard() },
        { label: 'Copy Composite', shortcut: SHORTCUTS.copy, disabled: !hasDocument, onSelect: () => actions?.copyCompositeToClipboard() },
        { label: 'Paste / Place Image', shortcut: 'Cmd+V', onSelect: () => actions?.pasteImageFromClipboard() },
        { label: 'Copy Editor Handoff Pack', shortcut: SHORTCUTS.copyEditorHandoffPack, onSelect: copyEditorHandoffPack },
        { label: 'Copy Automation Recipe Pack', onSelect: copyAutomationRecipePack },
        { label: 'Copy LLM Automation Prompt', onSelect: copyLlmAutomationPrompt },
        { label: 'Download Automation Recipe Pack', onSelect: downloadAutomationRecipePack },
        { label: 'Copy Document Status', disabled: !hasDocument, disabledReason: 'Open or create a document before copying document status', onSelect: copyDocumentStatus },
        { label: 'Copy History Summary', disabled: !hasDocument, disabledReason: 'Open or create a document before copying history summary', onSelect: copyHistorySummary },
        { label: 'Copy Active Layer Status', disabled: !hasActiveLayer, disabledReason: 'Select a layer before copying layer status', onSelect: copyActiveLayerStatus },
        { label: 'Copy Selection Status', disabled: !hasSelection, disabledReason: 'Make a selection before copying selection status', onSelect: copySelectionStatus },
        { label: 'Set Readable Foreground', onSelect: setReadableForeground },
        { label: 'Set Readable Background', onSelect: setReadableBackground },
        { label: 'Copy Contrast Summary', onSelect: copyContrastSummary },
        { label: 'Copy Color CSS Tokens', onSelect: copyColorCssTokens },
        { label: 'Copy Foreground CSS Token', onSelect: () => copySingleColorCssToken('foreground') },
        { label: 'Copy Background CSS Token', onSelect: () => copySingleColorCssToken('background') },
        { label: 'Save Contrast Pair', onSelect: saveContrastPair },
        { label: 'Paste Saved Palette', onSelect: pasteSavedPalette },
        {
          label: 'Copy Saved Palette',
          disabled: savedColors.length === 0,
          disabledReason: 'Save colors before copying the saved palette',
          onSelect: copySavedPalette,
        },
        {
          label: 'Copy Saved Palette CSS Tokens',
          disabled: savedColors.length === 0,
          disabledReason: 'Save colors before copying palette CSS tokens',
          onSelect: copySavedPaletteCssTokens,
        },
        {
          label: 'Sort Saved Palette by Hue',
          disabled: savedColors.length <= 1,
          disabledReason: 'Save at least 2 colors before sorting the palette',
          onSelect: sortSavedPalette,
        },
        {
          label: 'Copy Recent Colors',
          disabled: recentColors.length === 0,
          disabledReason: 'Pick, paste, or edit colors before copying recent colors',
          onSelect: copyRecentColors,
        },
        {
          label: 'Copy Recent Colors CSS Tokens',
          disabled: recentColors.length === 0,
          disabledReason: 'Pick, paste, or edit colors before copying recent color CSS tokens',
          onSelect: copyRecentColorCssTokens,
        },
        {
          label: 'Save Recent Colors to Palette',
          disabled: recentColors.length === 0,
          disabledReason: 'Pick, paste, or edit colors before saving recent colors',
          onSelect: saveRecentColors,
        },
        {
          label: 'Clear Recent Colors',
          disabled: recentColors.length === 0,
          disabledReason: 'No recent colors to clear',
          onSelect: clearRecentColorsFromMenu,
        },
        { label: 'Copy Last Picked Color', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: copyLastPickedColor },
        { label: 'Save Last Picked Color', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: saveLastPickedColor },
        { label: 'Send Last Pick to Opposite Swatch', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: sendLastPickedColorToOppositeSwatch },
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
        {
          label: 'New Adjustment Layer',
          children: [
            addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
            addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
          ],
        },
        { label: '-' },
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
        { label: 'Move Layer Up', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(1) },
        { label: 'Move Layer Down', disabled: !hasActiveLayer, onSelect: () => moveActiveLayer(-1) },
        {
          label: 'Move to Boundary',
          children: [
            { label: 'Move Layer to Top', disabled: !hasActiveLayer, onSelect: () => moveActiveLayerToBoundary(1) },
            { label: 'Move Layer to Bottom', disabled: !hasActiveLayer, onSelect: () => moveActiveLayerToBoundary(-1) },
          ],
        },
        {
          label: 'Merge Down',
          shortcut: SHORTCUTS.mergeDown,
          disabled: !canMergeDown,
          disabledReason: mergeDownMeta.disabledReason,
          onSelect: openMergeDownDialog,
        },
        {
          label: 'Stamp Visible',
          disabled: !canStampVisible,
          disabledReason: stampVisibleMeta.disabledReason,
          onSelect: () => actions?.stampVisible(),
        },
        { label: '-' },
        {
          label: 'Clipping & Scope',
          children: activeLayer?.type === 'adjustment'
            ? [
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
                    ? 'Place the adjustment above a raster layer or group first'
                    : activeLayer.adjustmentScope === 'clipping-base'
                      ? 'Current scope'
                      : undefined,
                  label: 'Clipping Base',
                  onSelect: () => setAdjustmentScope(activeLayer.id, 'clipping-base'),
                },
              ]
            : [
                {
                  disabled: !activeLayer || (!activeLayer.clipToBelow && !activeLayerCanClip),
                  disabledReason: !activeLayer
                    ? 'Select a layer first'
                    : !activeLayer.clipToBelow && !activeLayerCanClip
                      ? 'Place the layer above a raster layer or group first'
                      : undefined,
                  label: activeLayer?.clipToBelow ? 'Release Clipping Mask' : 'Create Clipping Mask',
                  onSelect: () => activeLayer && setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow),
                },
              ],
        },
        {
          label: 'Transform',
          children: [
            {
              label: 'Fit Layer to Canvas',
              disabled: !canFitPixelLayer,
              disabledReason: paletteDisabledReason('Layer', 'Fit Layer to Canvas'),
              onSelect: () => activeLayer && fitLayerToBounds(activeLayer.id),
            },
            {
              label: 'Fit Layer to Selection',
              disabled: !canFitPixelLayerToSelection,
              disabledReason: paletteDisabledReason('Layer', 'Fit Layer to Selection'),
              onSelect: () => activeLayer && fitLayerToBounds(activeLayer.id, 'selection'),
            },
            {
              label: 'Fill Layer to Canvas',
              disabled: !canFitPixelLayer,
              disabledReason: paletteDisabledReason('Layer', 'Fill Layer to Canvas'),
              onSelect: () => activeLayer && fillLayerToBounds(activeLayer.id),
            },
            {
              label: 'Fill Layer to Selection',
              disabled: !canFitPixelLayerToSelection,
              disabledReason: paletteDisabledReason('Layer', 'Fill Layer to Selection'),
              onSelect: () => activeLayer && fillLayerToBounds(activeLayer.id, 'selection'),
            },
            {
              label: 'Crop Layer to Canvas',
              disabled: !canFitPixelLayer,
              disabledReason: paletteDisabledReason('Layer', 'Crop Layer to Canvas'),
              onSelect: () => activeLayer && cropLayerToBounds(activeLayer.id),
            },
            {
              label: 'Crop Layer to Selection',
              disabled: !canFitPixelLayerToSelection,
              disabledReason: paletteDisabledReason('Layer', 'Crop Layer to Selection'),
              onSelect: () => activeLayer && cropLayerToBounds(activeLayer.id, 'selection'),
            },
            { label: '-' },
            {
              label: 'Reset Layer Transform',
              disabled: !canAlignLayer,
              disabledReason: layerAlignmentDisabledReason,
              onSelect: () => activeLayer && resetLayerTransform(activeLayer.id),
            },
            {
              label: 'Flip Layer Horizontal',
              disabled: !canAlignLayer,
              disabledReason: layerAlignmentDisabledReason,
              onSelect: () => activeLayer && flipLayer(activeLayer.id, 'horizontal'),
            },
            {
              label: 'Flip Layer Vertical',
              disabled: !canAlignLayer,
              disabledReason: layerAlignmentDisabledReason,
              onSelect: () => activeLayer && flipLayer(activeLayer.id, 'vertical'),
            },
            {
              label: 'Rotate Layer 90° CCW',
              disabled: !canAlignLayer,
              disabledReason: layerAlignmentDisabledReason,
              onSelect: () => activeLayer && rotateLayerByDegrees(activeLayer.id, -90),
            },
            {
              label: 'Rotate Layer 90° CW',
              disabled: !canAlignLayer,
              disabledReason: layerAlignmentDisabledReason,
              onSelect: () => activeLayer && rotateLayerByDegrees(activeLayer.id, 90),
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
              onSelect: () => activeLayer && centerLayer(activeLayer.id),
            },
            { label: 'Align to Canvas', children: layerCanvasAlignItems.map((item) => layerAlignItem(item, 'canvas')) },
            { label: 'Snap to Canvas', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'canvas')) },
            { label: '-' },
            {
              label: 'Center Layer in Selection',
              disabled: !canAlignLayerToSelection,
              disabledReason: selectionLayerAlignmentDisabledReason,
              onSelect: () => activeLayer && centerLayer(activeLayer.id, 'selection'),
            },
            { label: 'Align to Selection', children: layerSelectionAlignItems.map((item) => layerAlignItem(item, 'selection')) },
            { label: 'Snap to Selection', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'selection')) },
          ],
        },
        {
          label: 'Selection',
          children: [
            {
              label: 'Layer Bounds to Selection',
              disabled: !canLayerBoundsToSelection,
              disabledReason: !hasDocument ? 'Open or create a document before selecting layer bounds' : 'Select a non-group layer before selecting its bounds',
              onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id),
            },
            {
              label: 'Add Layer Bounds to Selection',
              disabled: !canLayerBoundsToSelection,
              disabledReason: !hasDocument ? 'Open or create a document before adding layer bounds to a selection' : 'Select a non-group layer before adding its bounds to the selection',
              onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'add'),
            },
            {
              label: 'Subtract Layer Bounds from Selection',
              disabled: !canCombineLayerBoundsWithSelection,
              disabledReason: !hasDocument
                ? 'Open or create a document before subtracting layer bounds from a selection'
                : !hasSelection
                  ? 'Make a selection before subtracting layer bounds from it'
                  : 'Select a non-group layer before subtracting its bounds from the selection',
              onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'subtract'),
            },
            {
              label: 'Intersect Layer Bounds with Selection',
              disabled: !canCombineLayerBoundsWithSelection,
              disabledReason: !hasDocument
                ? 'Open or create a document before intersecting layer bounds with a selection'
                : !hasSelection
                  ? 'Make a selection before intersecting layer bounds with it'
                  : 'Select a non-group layer before intersecting its bounds with the selection',
              onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'intersect'),
            },
          ],
        },
        {
          label: 'Text',
          children: [
            { label: 'Center Text in Canvas', disabled: !canCenterText, onSelect: () => activeLayer && centerTextLayer(activeLayer.id) },
            { label: 'Center Text Horizontally', disabled: !canCenterText, onSelect: () => activeLayer && centerTextLayer(activeLayer.id, 'horizontal') },
            { label: 'Center Text Vertically', disabled: !canCenterText, onSelect: () => activeLayer && centerTextLayer(activeLayer.id, 'vertical') },
            { label: 'Fit Text to Canvas', disabled: !canFitText, onSelect: () => activeLayer && fitTextLayerToBounds(activeLayer.id) },
            { label: 'Fit Text to Selection', disabled: !canFitTextToSelection, onSelect: () => activeLayer && fitTextLayerToBounds(activeLayer.id, 'selection') },
            { label: 'Fit Text to Canvas Width', disabled: !canFitText, onSelect: () => activeLayer && fitTextLayerToWidth(activeLayer.id) },
            { label: 'Fit Text to Selection Width', disabled: !canFitTextToSelection, onSelect: () => activeLayer && fitTextLayerToWidth(activeLayer.id, 'selection') },
            { label: '-' },
            { label: 'Text to Selection', disabled: !canTextToSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id) },
            { label: 'Add Text to Selection', disabled: !canTextToSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'add') },
            { label: 'Subtract Text from Selection', disabled: !canCombineTextWithSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'subtract') },
            { label: 'Intersect Text with Selection', disabled: !canCombineTextWithSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'intersect') },
            { label: '-' },
            { label: 'Rasterize Text Layer', disabled: !canRasterizeText, onSelect: () => activeLayer && rasterizeTextLayer(activeLayer.id) },
          ],
        },
        {
          label: 'Handoff',
          children: [
            { label: 'Copy Layer Stack Summary', disabled: !hasDocument, disabledReason: 'Open or create a document before copying layer stack summary', onSelect: copyLayerStackSummary },
            {
              label: 'Copy Layer Position CSS',
              disabled: !hasActiveLayer,
              disabledReason: 'Select a layer before copying layer CSS',
              onSelect: () => copyActiveLayerHandoff('css'),
            },
            {
              label: 'Copy Layer Position HTML',
              disabled: !hasActiveLayer,
              disabledReason: 'Select a layer before copying layer HTML',
              onSelect: () => copyActiveLayerHandoff('html'),
            },
            {
              label: 'Copy Layer Position HTML and CSS',
              disabled: !hasActiveLayer,
              disabledReason: 'Select a layer before copying layer HTML and CSS',
              onSelect: () => copyActiveLayerHandoff('html-css'),
            },
            { label: '-' },
            { label: 'Copy Text Content', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('text') },
            { label: 'Copy Text CSS', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('css') },
            { label: 'Copy Text HTML', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html') },
            { label: 'Copy Text HTML and CSS', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html-css') },
            { label: 'Copy Text SVG', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('svg') },
          ],
        },
        {
          label: 'Groups',
          children: [
            { label: 'Group Layer', shortcut: SHORTCUTS.groupLayer, disabled: !hasActiveLayer, onSelect: groupActiveLayer },
            { label: 'Ungroup Layer', disabled: activeLayer?.type !== 'group', onSelect: () => activeLayer && ungroupLayer(activeLayer.id) },
            {
              label: collapseAllGroupsMeta.label,
              disabled: collapseAllGroupsMeta.disabled,
              disabledReason: collapseAllGroupsMeta.disabledReason,
              onSelect: () => setAllGroupsCollapsed(true),
            },
            {
              label: expandAllGroupsMeta.label,
              disabled: expandAllGroupsMeta.disabled,
              disabledReason: expandAllGroupsMeta.disabledReason,
              onSelect: () => setAllGroupsCollapsed(false),
            },
            {
              label: 'Set Group Pass-through',
              disabled: !canSetGroupPassThrough,
              onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'pass-through'),
            },
            {
              label: 'Set Group Normal',
              disabled: !canSetGroupNormal,
              onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'normal'),
            },
          ],
        },
        {
          label: 'Labels',
          children: layerColorOptions.map((option) => layerColorItem(option.value, option.label)),
        },
        {
          label: 'Masks',
          children: [
            maskItem('Add White Layer Mask', 'white'),
            maskItem('Add Black Layer Mask', 'black'),
            maskItem('Add Mask from Selection', 'selection'),
            { label: '-' },
            {
              label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
              disabled: !activeLayer?.hasMask,
              onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
            },
            { label: 'Apply Layer Mask', disabled: !canApplyMask, onSelect: openApplyLayerMaskDialog },
            { label: 'Delete Layer Mask', disabled: !activeLayer?.hasMask, onSelect: openDeleteLayerMaskDialog },
          ],
        },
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
        { label: 'Copy Navigator View Summary', disabled: !hasDocument, disabledReason: 'Open a document before copying Navigator view summary', onSelect: copyNavigatorViewSummary },
        {
          label: 'Fit Selection',
          disabled: !canFitViewToSelection,
          disabledReason: !hasDocument ? 'Open or create a document before fitting the view to a selection' : 'Make a selection before fitting the view to it',
          onSelect: fitViewToSelection,
        },
        {
          label: 'Fit Active Layer',
          disabled: !canFitViewToActiveLayer,
          disabledReason: !hasDocument ? 'Open or create a document before fitting the view to a layer' : 'Select a non-group layer before fitting the view to it',
          onSelect: fitViewToActiveLayer,
        },
        { label: '-' },
        { label: showRulers ? 'Hide Rulers' : 'Show Rulers', shortcut: SHORTCUTS.showRulers, onSelect: toggleRulers },
        { label: showGuides ? 'Hide Guides' : 'Show Guides', shortcut: SHORTCUTS.showGuides, disabled: !hasDocument, onSelect: toggleGuides },
        { label: snapToGuides ? 'Disable Snap to Guides' : 'Enable Snap to Guides', disabled: !hasDocument, onSelect: toggleGuideSnapping },
        { label: 'New Guide...', disabled: !hasDocument, onSelect: openNewGuideDialog },
        {
          label: 'Clear Guides',
          disabled: !document || document.guides.length === 0,
          disabledReason: !document ? 'Open or create a document first' : 'Add a guide before clearing guides',
          onSelect: clearGuides,
        },
        { label: showPixelGrid ? 'Hide Pixel Grid' : 'Show Pixel Grid', shortcut: SHORTCUTS.showPixelGrid, disabled: !hasDocument, onSelect: togglePixelGrid },
        {
          commandAliasTitle: 'Compare Effects',
          commandId: 'editor.view.toggle-before-after-compare',
          label: compareEffectsEnabled ? 'Hide Before/After Effects' : 'Show Before/After Effects',
          shortcut: SHORTCUTS.compareEffects,
          disabled: effectComparisonMeta.disabled,
          disabledReason: effectComparisonMeta.disabledReason ?? undefined,
          onSelect: toggleCompareEffects,
        },
        { label: showPanels ? 'Hide Panels' : 'Show Panels', onSelect: togglePanels },
        { label: showPerfHud ? 'Hide Performance HUD' : 'Show Performance HUD', onSelect: togglePerfHud },
        { label: zenMode ? 'Exit Zen Mode' : 'Zen Mode', shortcut: SHORTCUTS.zenMode, onSelect: () => useEditorStore.getState().toggleZenMode() },
        { label: '-' },
        {
          checked: experienceMode === 'essentials',
          label: 'Use Essentials Workspace',
          disabled: experienceMode === 'essentials',
          disabledReason: 'Essentials workspace is already active',
          onSelect: () => changeExperienceMode('essentials'),
        },
        {
          checked: experienceMode === 'pro',
          label: 'Use Pro Workspace',
          disabled: experienceMode === 'pro',
          disabledReason: 'Pro workspace is already active',
          onSelect: () => changeExperienceMode('pro'),
        },
        { label: '-' },
        {
          label: resolveThemeMode(appearance.theme) === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
          onSelect: () => useEditorStore.getState().toggleAppearanceTheme(),
        },
      ],
    },
    {
      label: 'Window',
      items: [
        {
          label: 'Panels',
          children: [
            panelItem('layers'),
            panelItem('properties'),
            panelItem('history'),
            panelItem('color'),
            automationPanelItem(),
            panelItem('scopes'),
            panelItem('navigator'),
          ],
        },
        {
          label: 'Focus Panel',
          children: [
            ...panelIds.map(focusPanelItem),
            focusAutomationPanelItem(),
          ],
        },
        { label: '-' },
        {
          label: 'Collapse All Panels',
          disabled: essentialsFocusDock || allPanelsCollapsed,
          disabledReason: essentialsFocusDock ? 'Essentials keeps one focused panel open' : undefined,
          onSelect: () => setAllProPanelsCollapsed(true),
        },
        {
          label: 'Expand All Panels',
          disabled: essentialsFocusDock || allPanelsExpanded,
          disabledReason: essentialsFocusDock ? 'Essentials shows one focused panel at a time' : undefined,
          onSelect: () => setAllProPanelsCollapsed(false),
        },
        { label: 'Copy Workspace Summary', onSelect: copyWorkspaceSummary },
        { label: '-' },
        { label: 'Reset Workspace', disabled: !canResetWorkspace, onSelect: openResetWorkspaceDialog },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', shortcut: SHORTCUTS.keyboardShortcuts, onSelect: () => setShortcutsDialogOpen(true) },
        { label: 'About GIMPshop Web', onSelect: () => setAboutDialogOpen(true) },
      ],
    },
  ];

  const menusWithDisabledReasons = menus.map((menu) => ({
    label: menu.label,
    items: mapDropdownItems(menu.items, (item) => {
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
    forEachDropdownLeaf(menu.items, (item) => {
      const onSelect = item.onSelect;

      if (item.label === '-' || !onSelect) {
        return;
      }

      const title = menuCommandTitle(item);

      const automation = editorCommandAutomationMeta(menu.label, title, {
        id: item.commandId,
        requiresInput: item.label.trim().endsWith('...') || visibleDialogCommandTitles.has(title),
      });

      paletteCommands.push({
        automation,
        id: automation.id,
        title,
        group: menu.label,
        shortcut: item.shortcut,
        keywords: mergeCommandKeywords(
          title,
          item.commandAliasTitle ? commandAliasKeywords(item.commandAliasTitle) : undefined,
        ),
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

  for (const option of pickerPaletteOptions) {
    paletteCommands.push({
      id: `tool-options:picker:${option.id}`,
      title: option.title,
      group: 'Tool Options',
      keywords: commandAliasKeywords(option.title),
      enabled: true,
      run: () => {
        setActiveTool('picker');
        updateToolOptions(option.options);
      },
    });
  }

  for (const preset of [...OP_PRESETS, ...customPresets]) {
    const meta = lookPresetPaletteCommandMeta(preset, canApplyLookPreset);

    paletteCommands.push({
      ...meta,
      run: () => applyPreset(preset.id),
    });
  }

  for (const preset of [...LAYER_STYLE_PRESETS, ...customLayerStylePresets]) {
    const meta = layerStylePresetPaletteCommandMeta(preset, canApplyLayerStylePreset);

    paletteCommands.push({
      ...meta,
      run: () => applyLayerStylePreset(preset.id),
    });
  }

  for (const preset of [...TEXT_STYLE_PRESETS, ...customTextStylePresets]) {
    const meta = textStylePresetPaletteCommandMeta(preset, canApplyTextStylePreset);

    paletteCommands.push({
      ...meta,
      run: () => applyTextStylePreset(preset.id),
    });
  }

  const contextualSuggestions = experienceMode === 'essentials'
    ? resolveContextualCommands({
        activeLayerLocked: activeLayer?.locked ?? false,
        activeLayerType: activeLayer?.text ? 'text' : (activeLayer?.type ?? null),
        dirty,
        hasDocument,
        hasSelection,
        isFreshBlankCanvas: documentStartContext === 'blank-canvas',
      }, paletteCommands)
    : [];
  const contextualActionBarVisible = contextualActionBarVisibilityMeta({
    activeTool,
    commandCenterOpen: commandPaletteOpen,
    experienceMode,
    hasDocument,
    suggestionCount: contextualSuggestions.length,
    zenMode,
  }).visible;
  const contextualActionBarPanelOffset = showPanels ? panelWidth + 16 : 12;

  const runContextualAction = (suggestion: (typeof contextualSuggestions)[number]) => {
    runContextualActionBarSuggestion(suggestion);
  };

  useLayoutEffect(() => {
    commandRegistry.registerCommands(paletteCommands);

    return () => commandRegistry.clearCommands(paletteCommands);
  }, [commandRegistry, paletteCommands]);

  const paletteLauncher = commandPaletteLauncherMeta(paletteCommands.length, SHORTCUTS.commandPalette, experienceMode);
  const experienceToggle = experienceModeToggleMeta(experienceMode);
  const topbarStatus = documentTopbarStatusMeta(document, dirty, savedProjectName, viewport.zoom);
  const handoffLauncher = editorHandoffLauncherMeta(hasDocument);

  const submitNewDocument = () => {
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = async (targets: ExportDownloadTarget[], scope: ExportScope) => {
    if (!actions) {
      throw new Error('The canvas export engine is still starting. Try again in a moment.');
    }

    const background = exportFormat === 'jpeg' && exportBackground === 'transparent' ? 'white' : exportBackground;

    for (const target of targets) {
      await actions.exportComposite({
        background,
        fileName: target.fileName,
        format: exportFormat,
        quality: exportQuality,
        scale: target.scale,
        scope,
      });
    }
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

  const submitNewGuide = () => {
    if (!document || !guidePositionInBounds(newGuideOrientation, newGuidePosition, document)) {
      actions?.showToast('Guide position must fall inside the canvas.', 'error');
      return;
    }

    const duplicate = document.guides.some((guide) => (
      guide.orientation === newGuideOrientation && Math.abs(guide.position - newGuidePosition) < 1e-6
    ));

    if (duplicate) {
      actions?.showToast('A guide already exists at that position.', 'error');
      return;
    }

    const guideId = addGuide(newGuideOrientation, newGuidePosition);

    if (!guideId) {
      actions?.showToast('The guide could not be added.', 'error');
      return;
    }

    setNewGuideDialogOpen(false);
    actions?.showToast('Added ' + newGuideOrientation + ' guide.', 'success');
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
      <CommandPalette
        commands={paletteCommands}
        contextualSuggestions={contextualSuggestions}
        experienceMode={experienceMode}
        hasDocument={hasDocument}
        isFreshBlankCanvas={documentStartContext === 'blank-canvas'}
        onOpenChange={setCommandPaletteOpen}
        onReturnFocus={focusCommandPaletteLauncher}
        open={commandPaletteOpen}
      />
      {contextualActionBarPortal && contextualActionBarVisible
        ? createPortal(
            <ContextualActionBar
              collapsed={contextualActionBarCollapsed}
              commandCount={paletteCommands.length}
              onCollapsedChange={setContextualActionBarCollapsed}
              onMoreActions={() => setCommandPaletteOpen(true)}
              onRun={runContextualAction}
              panelOffset={contextualActionBarPanelOffset}
              suggestions={contextualSuggestions}
            />,
            contextualActionBarPortal,
          )
        : null}
      <EditorHandoffFallbackDialog
        onDownload={() => saveEditorHandoffText(handoffFallbackText ?? '')}
        onCopyAgain={() => copyEditorHandoffText(handoffFallbackText ?? '')}
        onOpenChange={(open) => {
          if (!open) {
            setHandoffFallbackText(null);
          }
        }}
        open={handoffFallbackText !== null}
        text={handoffFallbackText ?? ''}
      />
      <header className="flex h-topbar w-full min-w-0 items-center overflow-hidden border-b border-strong bg-app">
        <div className="flex h-full w-11 shrink-0 items-center justify-center border-r border-border px-2 xl:w-[172px] xl:justify-start xl:gap-2 xl:px-3">
          <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="hidden min-w-0 leading-none xl:block">
            <div className="truncate text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
          </div>
        </div>
        <nav
          aria-label="Application menus"
          className="flex h-full min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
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
        <div className="ml-auto flex h-full shrink-0 items-center">
          <HostedAccountButton />
          <Tooltip
            content={(
              <span className="block max-w-[230px]">
                <span className="block font-medium">{experienceToggle.label}</span>
                <span className="mt-1 block leading-4 text-secondary">{experienceToggle.tooltip}</span>
              </span>
            )}
            side="bottom"
          >
            <button
              aria-label={experienceToggle.ariaLabel}
              className={clsx(
                'focus-ring mr-2 flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary',
                experienceMode === 'essentials'
                  ? 'border-accent-muted bg-accent-muted/25 text-accent-hover'
                  : 'border-border bg-input text-secondary',
              )}
              data-experience-mode={experienceMode}
              onClick={() => changeExperienceMode(experienceToggle.nextMode)}
              type="button"
            >
              {experienceMode === 'essentials' ? (
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              ) : (
                <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              <span className="hidden min-[1120px]:inline">{experienceToggle.currentLabel}</span>
            </button>
          </Tooltip>
          {experienceMode === 'pro' ? (
            <Tooltip content={handoffLauncher.tooltip} side="bottom">
              <button
                aria-label={handoffLauncher.ariaLabel}
                className="focus-ring mr-2 grid h-7 w-7 shrink-0 place-items-center rounded border border-border bg-input text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={copyEditorHandoffPack}
                type="button"
              >
                <ClipboardList aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          ) : null}
          <Tooltip content={paletteLauncher.tooltip} side="bottom">
            <button
              aria-label={paletteLauncher.ariaLabel}
              className="focus-ring mr-2 grid h-7 w-7 shrink-0 place-items-center rounded border border-border bg-input text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary lg:hidden"
              onClick={() => setCommandPaletteOpen(true)}
              ref={compactCommandPaletteLauncherRef}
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
              ref={wideCommandPaletteLauncherRef}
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
              className="numeric hidden h-full max-w-[220px] items-center truncate border-l border-border px-3 text-[11px] text-muted md:flex"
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
        letterSpacing={textLayerLetterSpacing}
        lineHeight={textLayerLineHeight}
        name={textLayerName}
        onAlignChange={setTextLayerAlign}
        onBoldChange={setTextLayerBold}
        onColorChange={setTextLayerColor}
        onContentChange={setTextLayerContent}
        onFontFamilyChange={setTextLayerFontFamily}
        onFontSizeChange={setTextLayerFontSize}
        onItalicChange={setTextLayerItalic}
        onLetterSpacingChange={setTextLayerLetterSpacing}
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
            letterSpacing: textLayerLetterSpacing,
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
      <NewGuideDialog
        documentHeight={document?.height ?? null}
        documentWidth={document?.width ?? null}
        onOpenChange={setNewGuideDialogOpen}
        onOrientationChange={(orientation) => {
          setNewGuideOrientation(orientation);
          setNewGuidePosition(Math.round(((orientation === 'vertical' ? document?.width : document?.height) ?? 0) / 2));
        }}
        onPositionChange={setNewGuidePosition}
        onSubmit={submitNewGuide}
        open={newGuideDialogOpen}
        orientation={newGuideOrientation}
        position={newGuidePosition}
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
        activeLayerExportable={Boolean(activeLayer && activeLayer.type !== 'adjustment')}
        activeLayerName={activeLayer?.name ?? null}
        documentId={document?.id ?? null}
        documentRevision={document?.revision ?? null}
        documentName={document?.name ?? null}
        documentWidth={document?.width ?? null}
        documentHeight={document?.height ?? null}
        exportBackground={exportBackground}
        exportFileName={exportFileName}
        exportFormat={exportFormat}
        exportQuality={exportQuality}
        hasSelection={hasSelection}
        onBackgroundChange={setExportBackground}
        onFileNameChange={setExportFileName}
        onFormatChange={changeExportFormat}
        onOpenChange={setExportDialogOpen}
        onQualityChange={setExportQuality}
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
        appearance={appearance}
        backgroundColor={backgroundColor}
        experienceMode={experienceMode}
        foregroundColor={foregroundColor}
        canResetWorkspace={canResetWorkspace}
        onAccentChange={setAppearanceAccent}
        onBackgroundChange={setBackgroundColor}
        onForegroundChange={setForegroundColor}
        onExperienceModeChange={changeExperienceMode}
        onOpenChange={setPreferencesDialogOpen}
        onThemeChange={setAppearanceTheme}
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
              setPendingResetWorkspace(null);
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

function EditorHandoffFallbackDialog({
  onCopyAgain,
  onDownload,
  onOpenChange,
  open,
  text,
}: {
  onCopyAgain: () => void;
  onDownload: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  text: string;
}) {
  const meta = editorHandoffFallbackMeta(text);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Editor Handoff Pack">
      <div className="grid gap-3">
        <p className="text-[12px] leading-5 text-secondary">{meta.description}</p>
        <textarea
          aria-label="Editor handoff pack text"
          className="focus-ring h-72 w-full resize-none rounded border border-border bg-input p-2 font-mono text-[11px] leading-4 text-secondary"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          spellCheck={false}
          value={text}
        />
      </div>
      <div className={DIALOG_SPLIT_FOOTER_CLASS}>
        <span className="numeric self-center text-[11px] text-muted">{meta.statsLabel}</span>
        <div className="flex justify-end gap-2">
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Close
          </button>
          <button
            className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onDownload}
            type="button"
          >
            <FileDown aria-hidden="true" className="h-3.5 w-3.5" />
            Save Text
          </button>
          <button
            className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
            onClick={onCopyAgain}
            type="button"
          >
            <ClipboardList aria-hidden="true" className="h-3.5 w-3.5" />
            Copy Again
          </button>
        </div>
      </div>
    </Dialog>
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
  letterSpacing,
  lineHeight,
  name,
  onAlignChange,
  onBoldChange,
  onColorChange,
  onContentChange,
  onFontFamilyChange,
  onFontSizeChange,
  onItalicChange,
  onLetterSpacingChange,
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
  letterSpacing: number;
  lineHeight: number;
  name: string;
  onAlignChange: (align: TextContent['align']) => void;
  onBoldChange: (bold: boolean) => void;
  onColorChange: (color: string) => void;
  onContentChange: (content: string) => void;
  onFontFamilyChange: (fontFamily: string) => void;
  onFontSizeChange: (fontSize: number) => void;
  onItalicChange: (italic: boolean) => void;
  onLetterSpacingChange: (letterSpacing: number) => void;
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
    letterSpacing,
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
          <span className="text-[11px] text-muted">Track</span>
          <NumberInput
            label="Px"
            max={80}
            min={-20}
            onChange={(event) => {
              const nextLetterSpacing = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextLetterSpacing)) {
                onLetterSpacingChange(nextLetterSpacing);
              }
            }}
            step={0.5}
            value={Math.round(letterSpacing * 10) / 10}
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

function NewGuideDialog({
  documentHeight,
  documentWidth,
  onOpenChange,
  onOrientationChange,
  onPositionChange,
  onSubmit,
  open,
  orientation,
  position,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onOrientationChange: (orientation: GuideOrientation) => void;
  onPositionChange: (position: number) => void;
  onSubmit: () => void;
  open: boolean;
  orientation: GuideOrientation;
  position: number;
}) {
  const maximum = orientation === 'vertical' ? documentWidth : documentHeight;
  const axisLabel = orientation === 'vertical' ? 'X position' : 'Y position';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New Guide">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Orientation</span>
          <Select
            label="Guide orientation"
            onChange={(value) => onOrientationChange(value === 'horizontal' ? 'horizontal' : 'vertical')}
            options={[
              { value: 'vertical', label: 'Vertical' },
              { value: 'horizontal', label: 'Horizontal' },
            ]}
            value={orientation}
          />
        </div>
        <NumberInput
          label={axisLabel}
          max={maximum ?? 16384}
          min={0}
          onChange={(event) => onPositionChange(Math.max(0, Number(event.currentTarget.value)))}
          value={position}
        />
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Canvas guide</div>
          <div className="numeric text-primary">
            {orientation === 'vertical' ? 'Vertical at x = ' : 'Horizontal at y = '}
            {Math.round(position).toString()} px
          </div>
        </div>
        <DialogButtons actionLabel="Add Guide" disabled={maximum === null} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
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
  activeLayerExportable: boolean;
  activeLayerName: string | null;
  documentId: string | null;
  documentRevision: number | null;
  documentName: string | null;
  documentWidth: number | null;
  documentHeight: number | null;
  exportBackground: ExportBackground;
  exportFileName: string;
  exportFormat: ExportFormat;
  exportQuality: number;
  hasSelection: boolean;
  onBackgroundChange: (background: ExportBackground) => void;
  onFileNameChange: (fileName: string) => void;
  onFormatChange: (format: ExportFormat) => void;
  onOpenChange: (open: boolean) => void;
  onQualityChange: (quality: number) => void;
  onSubmit: (targets: ExportDownloadTarget[], scope: ExportScope) => Promise<void>;
  open: boolean;
}

interface ExportPreviewState {
  byteSize: number | null;
  dataUrl: string | null;
  error: string | null;
  height: number | null;
  measurementNote: string;
  scope: ExportScope | null;
  sourceHeight: number | null;
  sourceWidth: number | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  width: number | null;
}

const EXPORT_PREVIEW_MAX_EDGE = 960;
const EXPORT_PRESET_NONE = '__none__';
const EXPORT_QUICK_SCALES = [0.5, 1, 2, 3] as const;
const INITIAL_EXPORT_PREVIEW_STATE: ExportPreviewState = {
  byteSize: null,
  dataUrl: null,
  error: null,
  height: null,
  measurementNote: 'Waiting for the compositor preview.',
  scope: null,
  sourceHeight: null,
  sourceWidth: null,
  status: 'idle',
  width: null,
};

function ExportDialog({
  activeLayerExportable,
  activeLayerName,
  documentId,
  documentRevision,
  documentName,
  documentWidth,
  documentHeight,
  exportBackground,
  exportFileName,
  exportFormat,
  exportQuality,
  hasSelection,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onSubmit,
  open,
}: ExportDialogProps) {
  const actions = useCanvasActions();
  const [sizeTargets, setSizeTargets] = useState<ExportSizeTarget[]>([{ scale: 1, suffix: '' }]);
  const [activeSizeIndex, setActiveSizeIndex] = useState(0);
  const [previewBackdrop, setPreviewBackdrop] = useState<ExportPreviewBackdrop>('transparent');
  const [preview, setPreview] = useState<ExportPreviewState>(INITIAL_EXPORT_PREVIEW_STATE);
  const [presets, setPresets] = useState<ScopedExportWorkspacePreset[]>(loadScopedExportWorkspacePresets);
  const [selectedPresetName, setSelectedPresetName] = useState(EXPORT_PRESET_NONE);
  const [presetName, setPresetName] = useState('');
  const [presetStatus, setPresetStatus] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportScope, setExportScope] = useState<ExportScope>('document');
  const [scopeFallbackNotice, setScopeFallbackNotice] = useState<string | null>(null);
  const [avifSupported, setAvifSupported] = useState(false);
  const wasOpenRef = useRef(false);
  const previewRequestRef = useRef(0);
  const snapshotCacheRef = useRef<{ key: string; snapshot: CompositeSnapshot } | null>(null);
  const activeTarget = sizeTargets[activeSizeIndex] ?? sizeTargets[0] ?? { scale: 1, suffix: '' };
  const backgroundForFormat: ExportBackground = exportFormat === 'jpeg' && exportBackground === 'transparent' ? 'white' : exportBackground;
  const scopedSourceWidth = exportScope === 'document'
    ? documentWidth
    : preview.scope === exportScope
      ? preview.sourceWidth
      : null;
  const scopedSourceHeight = exportScope === 'document'
    ? documentHeight
    : preview.scope === exportScope
      ? preview.sourceHeight
      : null;
  const activeDimensions = exportTargetDimensions(scopedSourceWidth, scopedSourceHeight, activeTarget.scale);
  const fileNamePreview = exportFileNamePreview(exportFileName, exportFormat);
  const summary = exportSummary({
    background: backgroundForFormat,
    format: exportFormat,
    quality: exportQuality,
    scale: activeTarget.scale,
    sourceHeight: scopedSourceHeight,
    sourceWidth: scopedSourceWidth,
  });
  const estimateEligibility = exportEstimateEligibility(scopedSourceWidth, scopedSourceHeight, activeTarget.scale);
  const downloadTargets = useMemo(() => (
    scopedSourceWidth && scopedSourceHeight
      ? buildExportDownloadTargets(exportFileName, exportFormat, sizeTargets, scopedSourceWidth, scopedSourceHeight)
      : []
  ), [exportFileName, exportFormat, scopedSourceHeight, scopedSourceWidth, sizeTargets]);
  const targetValidationError = sizeTargets
    .map((target) => exportTargetValidationError(scopedSourceWidth, scopedSourceHeight, target.scale))
    .find((error): error is string => error !== null) ?? null;
  const duplicateScale = sizeTargets.some((target, index) => (
    sizeTargets.findIndex((candidate) => Math.abs(candidate.scale - target.scale) < 0.0001) !== index
  ));
  const duplicateFileName = downloadTargets.some((target, index) => (
    downloadTargets.findIndex((candidate) => candidate.fileName.toLocaleLowerCase() === target.fileName.toLocaleLowerCase()) !== index
  ));
  const queueError = targetValidationError
    ?? (duplicateScale ? 'Each queued export must use a different scale.' : null)
    ?? (duplicateFileName ? 'Each queued export must resolve to a unique file name.' : null);
  const presetOptions = [
    { value: EXPORT_PRESET_NONE, label: presets.length > 0 ? 'Choose a saved preset' : 'No saved presets yet' },
    ...presets.map((preset) => ({ value: preset.name, label: preset.name })),
  ];
  const previewStatusText = preview.status === 'loading'
    ? 'Updating live export preview and encoded size.'
    : preview.status === 'error'
      ? preview.error ?? 'Export preview unavailable.'
      : preview.status === 'ready'
        ? 'Live export preview ready.'
        : 'Live export preview is idle.';

  useEffect(() => {
    let canceled = false;

    void isAvifExportSupported().then((supported) => {
      if (!canceled) {
        setAvifSupported(supported);
      }
    });

    return () => {
      canceled = true;
    };
  }, []);

  useEffect(() => {
    if (!avifSupported && exportFormat === 'avif') {
      onFormatChange('png');
    }
  }, [avifSupported, exportFormat, onFormatChange]);

  useEffect(() => {
    const opening = open && !wasOpenRef.current;
    wasOpenRef.current = open;

    if (opening) {
      const resolution = availableExportScope(exportScope, hasSelection, activeLayerExportable);
      setPresetStatus('');
      setExportError(null);
      setScopeFallbackNotice(resolution.notice);
      if (resolution.scope !== exportScope) {
        setExportScope(resolution.scope);
      }
    }

    if (!open) {
      previewRequestRef.current += 1;
      snapshotCacheRef.current = null;
      setPreview(INITIAL_EXPORT_PREVIEW_STATE);
      setExporting(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const resolution = availableExportScope(exportScope, hasSelection, activeLayerExportable);
    if (resolution.scope !== exportScope) {
      setScopeFallbackNotice(resolution.notice);
      setExportScope(resolution.scope);
    }
  }, [activeLayerExportable, exportScope, hasSelection, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    let canceled = false;
    const maxSourceEdge = Math.max(documentWidth ?? 0, documentHeight ?? 0);
    const captureMaxEdge = estimateEligibility.eligible
      ? Math.max(64, maxSourceEdge)
      : EXPORT_PREVIEW_MAX_EDGE;
    const snapshotKey = [documentId ?? 'none', documentRevision ?? 'none', exportScope, backgroundForFormat, captureMaxEdge].join(':');

    setPreview((current) => ({
      ...current,
      byteSize: null,
      error: null,
      measurementNote: estimateEligibility.reason,
      scope: exportScope,
      status: 'loading',
    }));

    const timer = window.setTimeout(() => {
      void (async () => {
        if (!actions) {
          if (!canceled && requestId === previewRequestRef.current) {
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              error: 'The compositor preview hook is still starting. Try again in a moment.',
              measurementNote: 'Encoded size is unavailable until the compositor is ready.',
              scope: exportScope,
              status: 'error',
            });
          }
          return;
        }

        try {
          let snapshot = snapshotCacheRef.current?.key === snapshotKey
            ? snapshotCacheRef.current.snapshot
            : null;

          if (!snapshot) {
            snapshot = await actions.snapshotComposite({
              background: backgroundForFormat,
              maxEdge: captureMaxEdge,
              scope: exportScope,
            });

            if (snapshot) {
              snapshotCacheRef.current = { key: snapshotKey, snapshot };
            }
          }

          if (!snapshot) {
            throw new Error('The compositor did not return an export preview.');
          }

          let byteSize: number | null = null;
          let measurementNote = estimateEligibility.reason;

          if (estimateEligibility.eligible) {
            try {
              if (exportFormat === 'png' && Math.abs(activeTarget.scale - 1) < 0.0001) {
                byteSize = snapshot.blob.size;
              } else {
                const imageData = await decodeBlobToImageData(snapshot.blob);
                const encoded = await encodePixelsToBlob({
                  data: new Uint8Array(imageData.data),
                  height: imageData.height,
                  width: imageData.width,
                }, {
                  format: exportFormat,
                  quality: exportQuality,
                  scale: activeTarget.scale,
                });
                byteSize = encoded.size;
              }
            } catch (error) {
              measurementNote = error instanceof Error
                ? 'Preview ready, but encoded size could not be measured: ' + error.message
                : 'Preview ready, but encoded size could not be measured.';
            }
          }

          if (!canceled && requestId === previewRequestRef.current) {
            setPreview({
              byteSize,
              dataUrl: snapshot.dataUrl,
              error: null,
              height: snapshot.height,
              measurementNote,
              scope: exportScope,
              sourceHeight: snapshot.sourceHeight,
              sourceWidth: snapshot.sourceWidth,
              status: 'ready',
              width: snapshot.width,
            });
          }
        } catch (error) {
          if (!canceled && requestId === previewRequestRef.current) {
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              error: error instanceof Error ? error.message : 'Export preview failed.',
              measurementNote: 'Encoded size is unavailable because preview capture failed.',
              scope: exportScope,
              status: 'error',
            });
          }
        }
      })();
    }, 220);

    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [
    actions,
    activeTarget.scale,
    backgroundForFormat,
    documentHeight,
    documentId,
    documentRevision,
    documentWidth,
    estimateEligibility.eligible,
    estimateEligibility.reason,
    exportFormat,
    exportQuality,
    exportScope,
    open,
  ]);

  const changeExportScope = (scope: ExportScope) => {
    const resolution = availableExportScope(scope, hasSelection, activeLayerExportable);
    setScopeFallbackNotice(resolution.notice);

    if (resolution.scope === exportScope) {
      return;
    }

    setExportScope(resolution.scope);
    setExportError(null);
    setPreview((current) => ({
      ...current,
      byteSize: null,
      scope: null,
      sourceHeight: null,
      sourceWidth: null,
    }));
  };

  const updateActiveScale = (scale: number) => {
    const safeScale = clampExportScale(scale);
    setSizeTargets((current) => current.map((target, index) => (
      index === activeSizeIndex ? withExportSizeScale(target, safeScale, current.length > 1) : target
    )));
  };
  const selectSizeTarget = (index: number) => {
    if (index >= 0 && index < sizeTargets.length) {
      setActiveSizeIndex(index);
    }
  };
  const addSizeTarget = (scale: number) => {
    const next = addExportSizeTarget(sizeTargets, scale);
    setSizeTargets(next);
    setActiveSizeIndex(Math.max(0, next.findIndex((target) => Math.abs(target.scale - scale) < 0.0001)));
  };
  const deleteSizeTarget = (index: number) => {
    const next = removeExportSizeTarget(sizeTargets, index);
    setSizeTargets(next);
    setActiveSizeIndex((current) => Math.min(current > index ? current - 1 : current, next.length - 1));
  };
  const applyPreset = (name: string) => {
    setSelectedPresetName(name);

    if (name === EXPORT_PRESET_NONE) {
      return;
    }

    const preset = presets.find((candidate) => candidate.name === name);

    if (!preset) {
      return;
    }

    onFormatChange(preset.format);
    onBackgroundChange(preset.background);
    onQualityChange(preset.quality);
    setPreviewBackdrop(preset.previewBackdrop);
    setSizeTargets(preset.sizes.map((target) => ({ ...target })));
    setActiveSizeIndex(0);
    const scopeResolution = availableExportScope(preset.scope, hasSelection, activeLayerExportable);
    setExportScope(scopeResolution.scope);
    setScopeFallbackNotice(scopeResolution.notice);
    setPresetName(preset.name);
    setPresetStatus(
      'Applied ' + preset.name + '.' + (scopeResolution.notice ? ' Export scope fell back to Document.' : ''),
    );
  };
  const savePreset = () => {
    if (queueError) {
      setPresetStatus('Fix the size queue before saving this preset.');
      return;
    }

    const basePreset = createExportWorkspacePreset(presetName, {
      background: backgroundForFormat,
      format: exportFormat,
      previewBackdrop,
      quality: exportQuality,
      sizes: sizeTargets,
    });

    if (!basePreset) {
      setPresetStatus('Enter a preset name before saving.');
      return;
    }

    const preset: ScopedExportWorkspacePreset = { ...basePreset, scope: exportScope };
    const next = upsertExportWorkspacePreset(presets, preset) as ScopedExportWorkspacePreset[];
    setPresets(next);
    const persisted = persistExportWorkspacePresets(next);
    setSelectedPresetName(preset.name);
    setPresetName(preset.name);
    setPresetStatus(persisted
      ? 'Saved ' + preset.name + ' locally.'
      : 'Saved ' + preset.name + ' for this session, but browser storage is unavailable.');
  };
  const deletePreset = () => {
    if (selectedPresetName === EXPORT_PRESET_NONE) {
      return;
    }

    const next = removeExportWorkspacePreset(presets, selectedPresetName) as ScopedExportWorkspacePreset[];
    setPresets(next);
    const persisted = persistExportWorkspacePresets(next);
    setPresetStatus(persisted
      ? 'Deleted ' + selectedPresetName + '.'
      : 'Removed ' + selectedPresetName + ' for this session; browser storage could not be updated.');
    setSelectedPresetName(EXPORT_PRESET_NONE);
  };
  const submit = async () => {
    if (queueError || downloadTargets.length === 0 || exporting) {
      return;
    }

    setExporting(true);
    setExportError(null);

    try {
      await onSubmit(downloadTargets, exportScope);
      onOpenChange(false);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Export could not start.');
    } finally {
      setExporting(false);
    }
  };
  const backdropStyle = previewBackdrop === 'transparent'
    ? {
        backgroundColor: '#f7f7f8',
        backgroundImage: 'repeating-conic-gradient(#d5d5d8 0% 25%, #f7f7f8 0% 50%)',
        backgroundPosition: '0 0',
        backgroundSize: '20px 20px',
      }
    : { backgroundColor: previewBackdrop === 'black' ? '#050505' : '#ffffff' };
  return (
    <DialogPrimitive.Root
      onOpenChange={(nextOpen) => {
        if (!exporting) {
          onOpenChange(nextOpen);
        }
      }}
      open={open}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          aria-describedby="export-workspace-description"
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-24px)] w-[min(860px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded border border-border bg-panel text-primary shadow-2xl shadow-black/55 data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out"
          data-export-workspace="true"
        >
          <div className={DIALOG_HEADER_CLASS}>
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>Export for Web</DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-[10px] text-muted" id="export-workspace-description">
                Preview, measure, and queue responsive document exports without changing the canvas.
              </DialogPrimitive.Description>
            </div>
            <Tooltip content="Close Export for Web" side="bottom">
              <DialogPrimitive.Close asChild>
                <IconButton disabled={exporting} label="Close Export for Web" size="sm">
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </DialogPrimitive.Close>
            </Tooltip>
          </div>

          <form
            aria-busy={exporting}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_330px]">
              <section
                aria-label="Live export preview"
                className="flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded border border-border bg-input"
                data-export-preview={preview.status}
              >
                <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-panel-raised px-3">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold text-primary">{documentName ?? 'Document'} preview</div>
                    <div className="truncate text-[10px] text-muted">
                      {exportScope === 'selection' ? 'Selection' : exportScope === 'active-layer' ? activeLayerName ?? 'Active layer' : 'Document composite'} · {summary.encodingText}
                    </div>
                  </div>
                  <span className="numeric shrink-0 rounded border border-border bg-input px-2 py-1 text-[10px] text-secondary">
                    {summary.sizeText}
                  </span>
                </header>

                <div className="relative grid min-h-[280px] flex-1 place-items-center overflow-hidden p-5" style={backdropStyle}>
                  {preview.dataUrl ? (
                    <img
                      alt={(documentName ?? 'Document') + ' export preview'}
                      className="max-h-[360px] max-w-full rounded-sm object-contain shadow-xl shadow-black/25"
                      draggable={false}
                      src={preview.dataUrl}
                    />
                  ) : null}
                  {preview.status === 'loading' ? (
                    <div className="absolute inset-0 grid place-items-center bg-black/30 backdrop-blur-[1px]">
                      <div className="flex items-center gap-2 rounded border border-border bg-panel/95 px-3 py-2 text-[11px] text-secondary shadow-xl">
                        <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin text-accent" />
                        Rendering preview…
                      </div>
                    </div>
                  ) : null}
                  {preview.status === 'error' ? (
                    <div className="mx-auto max-w-[310px] rounded border border-danger/50 bg-panel/95 px-4 py-3 text-center shadow-xl" role="alert">
                      <AlertCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-danger" />
                      <div className="text-[12px] font-medium text-primary">Preview unavailable</div>
                      <div className="mt-1 text-[11px] leading-4 text-secondary">{preview.error}</div>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-3 border-t border-border bg-panel px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">Preview backdrop</span>
                    <ToggleGroup
                      items={[
                        { value: 'transparent', label: 'Grid', tooltip: 'Checkerboard transparency preview' },
                        { value: 'white', label: 'White', tooltip: 'Inspect edges on white' },
                        { value: 'black', label: 'Black', tooltip: 'Inspect edges on black' },
                      ]}
                      label="Preview backdrop"
                      onValueChange={(value) => setPreviewBackdrop(value as ExportPreviewBackdrop)}
                      value={previewBackdrop}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div
                      className="rounded border border-border bg-input px-3 py-2"
                      data-export-encoded-bytes={preview.byteSize ?? 'unavailable'}
                    >
                      <div className="text-[10px] uppercase tracking-normal text-muted">Encoded size</div>
                      <div className="numeric mt-1 text-[15px] font-semibold text-primary">
                        {preview.byteSize === null ? '—' : formatExportBytes(preview.byteSize)}
                      </div>
                      <div className="mt-1 text-[10px] leading-4 text-muted">{preview.measurementNote}</div>
                    </div>
                    <div className="rounded border border-border bg-input px-3 py-2">
                      <div className="text-[10px] uppercase tracking-normal text-muted">Source capture</div>
                      <div className="numeric mt-1 text-[15px] font-semibold text-primary">
                        {preview.width && preview.height ? preview.width.toString() + ' × ' + preview.height.toString() : '—'}
                      </div>
                      <div className="mt-1 text-[10px] leading-4 text-muted">{summary.alphaText}</div>
                    </div>
                  </div>
                  <span aria-live="polite" className="sr-only">{previewStatusText}</span>
                </div>
              </section>

              <div className="min-w-0 space-y-3">
                <section className="rounded border border-border bg-input p-3">
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-normal text-muted">Saved preset</div>
                  <div className="grid grid-cols-[minmax(0,1fr)_28px] gap-1">
                    <Select
                      disabled={presets.length === 0}
                      disabledTooltip="Save a named export preset to reuse scope, format, quality, backdrop, and size queue settings."
                      label="Saved export preset"
                      onChange={applyPreset}
                      options={presetOptions}
                      value={selectedPresetName}
                    />
                    <Tooltip content={selectedPresetName === EXPORT_PRESET_NONE ? 'Choose a saved preset to delete' : 'Delete ' + selectedPresetName} side="bottom">
                      <IconButton
                        disabled={selectedPresetName === EXPORT_PRESET_NONE}
                        label={selectedPresetName === EXPORT_PRESET_NONE ? 'Delete saved export preset' : 'Delete ' + selectedPresetName}
                        onClick={deletePreset}
                        size="sm"
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      </IconButton>
                    </Tooltip>
                  </div>
                  <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-1">
                    <input
                      aria-label="Export preset name"
                      className="focus-ring h-7 min-w-0 rounded border border-border bg-panel px-2 text-[11px] text-primary placeholder:text-muted"
                      maxLength={40}
                      onChange={(event) => setPresetName(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          savePreset();
                        }
                      }}
                      placeholder="Name this setup"
                      value={presetName}
                    />
                    <button
                      className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                      disabled={!presetName.trim() || Boolean(queueError)}
                      onClick={savePreset}
                      type="button"
                    >
                      <Save aria-hidden="true" className="h-3.5 w-3.5" />
                      Save
                    </button>
                  </div>
                  <div aria-live="polite" className="mt-1 min-h-4 text-[10px] text-muted">{presetStatus}</div>
                </section>

                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-normal text-muted">Output</div>
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-muted">File name</span>
                    <input
                      aria-describedby="export-file-name-preview"
                      className="focus-ring h-8 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                      onChange={(event) => onFileNameChange(event.currentTarget.value)}
                      value={exportFileName}
                    />
                  </label>
                  <div className="numeric truncate text-[10px] text-muted" id="export-file-name-preview">{fileNamePreview.note}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="mb-1 block text-[10px] text-muted">Format</span>
                      <Select
                        label="Export format"
                        onChange={(value) => onFormatChange(
                          value === 'jpeg' || value === 'webp' || (value === 'avif' && avifSupported) ? value : 'png',
                        )}
                        options={[
                          { value: 'png', label: 'PNG' },
                          { value: 'jpeg', label: 'JPEG' },
                          { value: 'webp', label: 'WebP' },
                          ...(avifSupported ? [{ value: 'avif', label: 'AVIF' }] : []),
                        ]}
                        value={exportFormat}
                      />
                    </div>
                    <div>
                      <span className="mb-1 block text-[10px] text-muted">Output matte</span>
                      <ToggleGroup
                        items={[
                          {
                            disabled: exportFormat === 'jpeg',
                            label: 'Alpha',
                            tooltip: exportFormat === 'jpeg' ? 'JPEG requires an opaque matte' : 'Keep transparency',
                            value: 'transparent',
                          },
                          { value: 'white', label: 'W', ariaLabel: 'White output matte', tooltip: 'Flatten alpha onto white' },
                          { value: 'black', label: 'B', ariaLabel: 'Black output matte', tooltip: 'Flatten alpha onto black' },
                        ]}
                        label="Export output matte"
                        onValueChange={(value) => onBackgroundChange(value as ExportBackground)}
                        value={backgroundForFormat}
                      />
                    </div>
                  </div>
                  {exportFormat !== 'png' ? (
                    <div className="grid grid-cols-[54px_1fr_36px] items-center gap-2 pt-1">
                      <span className="text-[10px] text-muted">Quality</span>
                      <Slider
                        label="Export quality"
                        max={100}
                        min={1}
                        onChange={(value) => onQualityChange(value / 100)}
                        value={Math.round(exportQuality * 100)}
                      />
                      <span className="numeric text-right text-[10px] text-secondary">{Math.round(exportQuality * 100)}%</span>
                    </div>
                  ) : null}
                </section>

                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">Responsive size queue</span>
                    <span className="numeric text-[10px] text-secondary">{sizeTargets.length}/{MAX_EXPORT_QUEUE_ITEMS}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <NumberInput
                      label="Scale %"
                      max={800}
                      min={1}
                      onChange={(event) => updateActiveScale(event.currentTarget.valueAsNumber / 100)}
                      step={1}
                      value={Math.round(activeTarget.scale * 10_000) / 100}
                    />
                    <NumberInput
                      label="Width"
                      max={MAX_IMAGE_DATA_DIMENSION}
                      min={1}
                      onChange={(event) => updateActiveScale(exportScaleFromWidth(scopedSourceWidth, event.currentTarget.valueAsNumber))}
                      step={1}
                      value={activeDimensions.width ?? 1}
                    />
                    <NumberInput
                      label="Height"
                      max={MAX_IMAGE_DATA_DIMENSION}
                      min={1}
                      onChange={(event) => updateActiveScale(exportScaleFromHeight(scopedSourceHeight, event.currentTarget.valueAsNumber))}
                      step={1}
                      value={activeDimensions.height ?? 1}
                    />
                  </div>
                  <div className="text-[10px] leading-4 text-muted">Width and height stay linked to the selected export scope.</div>
                  <div className="flex flex-wrap gap-1">
                    {EXPORT_QUICK_SCALES.map((scale) => {
                      const exists = sizeTargets.some((target) => Math.abs(target.scale - scale) < 0.0001);

                      return (
                        <button
                          className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-panel px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          disabled={exists || sizeTargets.length >= MAX_EXPORT_QUEUE_ITEMS}
                          key={scale}
                          onClick={() => addSizeTarget(scale)}
                          type="button"
                        >
                          <Plus aria-hidden="true" className="h-3 w-3" />
                          {exportScaleLabel(scale)}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    aria-label="Queued export sizes"
                    className="max-h-48 space-y-1 overflow-y-auto pr-1"
                    data-export-size-count={sizeTargets.length}
                    role="list"
                  >
                    {downloadTargets.map((target, index) => (
                      <div
                        className={clsx(
                          'grid grid-cols-[minmax(0,1fr)_82px_28px] items-center gap-1 rounded border px-1.5 py-1 transition-colors duration-150 ease-pro',
                          index === activeSizeIndex ? 'border-accent-muted bg-active' : 'border-border bg-panel',
                        )}
                        key={index}
                        role="listitem"
                      >
                        <button
                          aria-label={'Edit export size ' + (index + 1).toString() + ', ' + target.width.toString() + ' by ' + target.height.toString()}
                          aria-pressed={index === activeSizeIndex}
                          className="focus-ring min-w-0 rounded px-1 py-0.5 text-left"
                          onClick={() => selectSizeTarget(index)}
                          type="button"
                        >
                          <span className="numeric block truncate text-[11px] text-primary">{target.width} × {target.height}</span>
                          <span className="block truncate text-[9px] text-muted">{exportScaleLabel(target.scale)} · {target.fileName}</span>
                        </button>
                        <input
                          aria-label={'File suffix for export size ' + (index + 1).toString()}
                          className="focus-ring h-6 min-w-0 rounded border border-border bg-input px-1.5 font-mono text-[10px] text-secondary placeholder:text-muted"
                          maxLength={32}
                          onChange={(event) => {
                            const suffix = event.currentTarget.value.slice(0, 32);
                            setActiveSizeIndex(index);
                            setSizeTargets((current) => current.map((candidate, candidateIndex) => (
                              candidateIndex === index ? { ...candidate, suffix } : candidate
                            )));
                          }}
                          placeholder={suggestedExportSuffix(target.scale)}
                          value={sizeTargets[index]?.suffix ?? ''}
                        />
                        <Tooltip content={sizeTargets.length === 1 ? 'Keep at least one export size' : 'Remove this export size'} side="left">
                          <IconButton
                            disabled={sizeTargets.length === 1}
                            label={'Remove export size ' + (index + 1).toString()}
                            onClick={() => deleteSizeTarget(index)}
                            size="sm"
                          >
                            <Trash2 aria-hidden="true" className="h-3 w-3" />
                          </IconButton>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                  {queueError ? <div className="text-[10px] leading-4 text-danger" role="alert">{queueError}</div> : null}
                </section>

                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-normal text-muted">Export scope</div>
                  {scopeFallbackNotice ? (
                    <div
                      className="flex items-start gap-1.5 rounded border border-accent-muted bg-accent-muted/30 px-2 py-1.5 text-[10px] leading-4 text-secondary"
                      role="status"
                    >
                      <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-hover" />
                      <span>{scopeFallbackNotice}</span>
                    </div>
                  ) : null}
                  <ToggleGroup
                    items={[
                      { value: 'document', label: 'Document', tooltip: 'Export the current visible document composite' },
                      {
                        disabled: !hasSelection,
                        value: 'selection',
                        label: 'Selection',
                        tooltip: hasSelection
                          ? 'Export the visible composite clipped and cropped to the active selection'
                          : 'Make a selection first.',
                      },
                      {
                        disabled: !activeLayerExportable,
                        value: 'active-layer',
                        label: 'Layer',
                        tooltip: activeLayerExportable && activeLayerName
                          ? 'Export ' + activeLayerName + ' with its visible effects on transparency'
                          : activeLayerName
                            ? 'Adjustment layers need a backdrop and cannot be exported alone.'
                            : 'Select a layer first.',
                      },
                    ]}
                    label="Export scope"
                    onValueChange={(value) => changeExportScope(value as ExportScope)}
                    value={exportScope}
                  />
                  <div className="rounded border border-border bg-panel px-2 py-1.5 text-[10px] leading-4 text-muted">
                    {exportScope === 'selection'
                      ? 'Output is cropped to the selection bounds; feathered selection coverage becomes alpha.'
                      : exportScope === 'active-layer'
                        ? 'Output is cropped to the selected layer bounds on transparency.'
                        : 'Output uses the full visible document composite.'}
                  </div>
                </section>
              </div>
            </div>

            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-panel-raised px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-secondary">
                  {downloadTargets.length === 1
                    ? '1 file · ' + (downloadTargets[0]?.fileName ?? fileNamePreview.downloadName)
                    : downloadTargets.length.toString() + ' files with responsive suffixes'}
                </div>
                {exportError ? <div className="mt-0.5 truncate text-[10px] text-danger" role="alert">{exportError}</div> : null}
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={exporting}
                  onClick={() => onOpenChange(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={exporting || Boolean(queueError) || downloadTargets.length === 0}
                  type="submit"
                >
                  {exporting ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Download aria-hidden="true" className="h-4 w-4" />}
                  {exporting
                    ? 'Encoding…'
                    : downloadTargets.length > 1
                      ? 'Export ' + downloadTargets.length.toString() + ' files'
                      : 'Export file'}
                </button>
              </div>
            </footer>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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
  appearance,
  backgroundColor,
  canResetWorkspace,
  experienceMode,
  foregroundColor,
  onAccentChange,
  onBackgroundChange,
  onForegroundChange,
  onExperienceModeChange,
  onOpenChange,
  onResetColors,
  onResetWorkspace,
  onThemeChange,
  onTogglePanels,
  onTogglePixelGrid,
  onToggleRulers,
  open,
  showPanels,
  showPixelGrid,
  showRulers,
}: {
  appearance: AppearanceState;
  backgroundColor: string;
  canResetWorkspace: boolean;
  experienceMode: ExperienceMode;
  foregroundColor: string;
  onAccentChange: (accent: string) => void;
  onBackgroundChange: (color: string) => void;
  onForegroundChange: (color: string) => void;
  onExperienceModeChange: (mode: ExperienceMode) => void;
  onOpenChange: (open: boolean) => void;
  onResetColors: () => void;
  onResetWorkspace: () => void;
  onThemeChange: (theme: ThemeMode) => void;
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
    experienceMode,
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
          <div className="flex items-center justify-between gap-3">
            <div className="text-[10px] uppercase tracking-normal text-muted">Workspace experience</div>
            <div className="numeric truncate text-[10px] text-muted">{experienceModeSummary(experienceMode)}</div>
          </div>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Workspace experience">
            {EXPERIENCE_MODE_OPTIONS.map((option) => {
              const active = experienceMode === option.value;
              const ModeIcon = option.value === 'essentials' ? Sparkles : SlidersHorizontal;

              return (
                <button
                  aria-label={'Use ' + option.label + ' workspace'}
                  aria-pressed={active}
                  className={clsx(
                    'focus-ring min-h-[78px] rounded border p-2.5 text-left transition-[background,border,color,transform] duration-150 ease-pro hover:-translate-y-0.5 hover:bg-hover',
                    active
                      ? 'border-accent bg-accent-muted/25 text-primary'
                      : 'border-border bg-input text-secondary',
                  )}
                  key={option.value}
                  onClick={() => onExperienceModeChange(option.value)}
                  type="button"
                >
                  <span className="flex items-center gap-2 text-[12px] font-medium">
                    <ModeIcon aria-hidden="true" className={clsx('h-4 w-4', active ? 'text-accent-hover' : 'text-muted')} />
                    {option.label}
                    {active ? <Check aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-accent-hover" /> : null}
                  </span>
                  <span className="mt-1.5 block text-[10px] leading-4 text-muted">{option.description}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[10px] leading-4 text-muted">
            Both workspaces use the same document, history, shortcuts, and file format. Only direct controls change.
          </p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-normal text-muted">Appearance</div>
            <div className="numeric text-[10px] text-muted">{appearanceSummary(appearance)}</div>
          </div>
          <div className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
            <span>Theme</span>
            <div className="inline-flex overflow-hidden rounded border border-border bg-input">
              {(['dark', 'light', 'system'] as const).map((mode) => (
                <button
                  aria-pressed={appearance.theme === mode}
                  className={clsx(
                    'focus-ring h-7 flex-1 px-3 text-[12px] capitalize transition-colors duration-150 ease-pro',
                    appearance.theme === mode
                      ? 'bg-active text-primary'
                      : 'text-secondary hover:bg-hover hover:text-primary',
                  )}
                  key={mode}
                  onClick={() => onThemeChange(mode)}
                  type="button"
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-[88px_1fr] items-start gap-2 text-[12px] text-secondary">
            <span className="pt-1">Accent</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const active = appearance.accent.toLowerCase() === preset.value.toLowerCase();

                return (
                  <Tooltip content={preset.name} key={preset.id} side="top">
                    <button
                      aria-label={'Accent ' + preset.name}
                      aria-pressed={active}
                      className={clsx(
                        'focus-ring grid h-6 w-6 place-items-center rounded-full border transition-transform duration-150 ease-pro hover:scale-110',
                        active ? 'border-primary' : 'border-border',
                      )}
                      onClick={() => onAccentChange(preset.value)}
                      style={{ backgroundColor: preset.value }}
                      type="button"
                    >
                      {active ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-white drop-shadow" /> : null}
                    </button>
                  </Tooltip>
                );
              })}
              <label className="ml-1 flex h-6 cursor-pointer items-center gap-1.5 rounded border border-border bg-input px-1.5">
                <input
                  aria-label="Custom accent color"
                  className="h-4 w-5 cursor-pointer rounded border border-border bg-transparent p-0"
                  onChange={(event) => onAccentChange(event.currentTarget.value)}
                  type="color"
                  value={appearance.accent}
                />
                <span className="font-mono text-[10px] uppercase text-muted">{appearance.accent}</span>
              </label>
            </div>
          </div>
        </div>
        <div className="space-y-2 border-t border-border pt-3">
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
