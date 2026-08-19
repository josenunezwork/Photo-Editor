import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlertCircle, Box, Check, ClipboardList, Download, FileDown, LoaderCircle, Plus, Save, Search, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';

import { editorCommandAutomationMeta, isEditorCommandParameters, type EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/ui/canvas/pixelOps/wholeLayerFilterParams';
import { errorMessage } from '@/lib/errors';
import { isModulePreloadError } from '@/lib/errorLog';
import { clipboardErrorMessage, copyPaletteToClipboard, copyTextToClipboard, readPaletteFromClipboard } from '@/lib/clipboardText';
import { CLIPBOARD_IMAGE_DOWNSCALES, clipboardImageScalePercent } from '@/lib/clipboardImage';
import { cropToSelectionSummary } from '@/lib/cropToSelection';
import { canvasResizeSummary, imageScaleSummary } from '@/lib/dimensions';
import { editorHandoffDownloadFilename, editorHandoffFallbackMeta, editorHandoffLauncherMeta, editorHandoffPayload } from '@/lib/editorHandoff';
import { exportExtension, saveTextFile, type ExportFormat } from '@/lib/export/encode';
import type { ExportMetadata } from '@/lib/export/metadata';
import { type ExportDownloadTarget } from '@/lib/export/workspace';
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
import { commandPaletteLauncherMeta, type PaletteCommand } from '@/lib/commandPaletteCore';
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
import { activeLayerStatusCopyText } from '@/lib/layerMeta';
import { rasterizeVectorLayerDisabledReason, vectorPathToSelectionDisabledReason } from '@/lib/propertiesPanelState';
import { opDefinitionsByCategory, type OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { getLayerAndDescendantIds } from '@/model/Document';
import type { GuideOrientation } from '@/model/Guide';
import type { Layer, LayerColorLabel, TextContent } from '@/model/Layer';
import { preferencesSummary } from '@/lib/preferences';
// IMP30 Lane A — the Agent workspace's open/close state. Deliberately a tiny
// state-only module outside `src/ui/automation`: MenuBar is on the eager boot
// path, so a static edge into the agent graph would undo ADR 0024's on-demand
// segment for every cold boot.
import { openAgentWorkspace } from '@/lib/agentWorkspaceLayout';
import { openCreativeStudio } from '@/lib/creativeStudioLayout';
import {
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  dispatchAutomationPanelCommand,
  essentialPanelDockPanelLabel,
  isAutomationPanelVisibilityEventDetail,
  isEssentialPanelDockPanelId,
  isNarrowPanelDockWorkspace,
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
import { hubPaletteCommandAvailability, isHubFileMenuCommandTitle, menuItemRequiresInput, stripMenuCommandTitle } from '@/lib/menuCommands';
import { layerStylePresetPaletteCommandMeta, lookPresetPaletteCommandMeta, textStylePresetPaletteCommandMeta } from '@/lib/presetPaletteCommands';
import { projectFileNamePreview } from '@/lib/project/gimpshop';
import { recentFilesClearSummary } from '@/lib/recent';
import { savedPaletteCssTokensText } from '@/lib/savedColors';
import { type SelectionAdjustKind } from '@/lib/selectionAdjust';
import {
  clampColorRangeFeather,
  clampColorRangeThreshold,
  colorRangeReference,
  type ColorRangeSettings,
} from '@/lib/colorRange';
import { selectByColor } from '@/tools/select/fuzzy';
import { applyFeatherRadius, type Selection, type SelectionBounds, type SelectionCombineMode } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { PixelBuffer } from '@/lib/export/encode';
import { selectionStatusCopyText } from '@/lib/selectionHud';
import { stampVisibleActionMeta } from '@/lib/stampVisible';
import { multiLayerMergeActionMeta } from '@/lib/multiLayerMerge';
import { textLayerClipboardPayload, type TextLayerClipboardFormat } from '@/lib/textCss';
import { DEFAULT_TEXT_FONT_FAMILY } from '@/lib/textOptions';
import { TEXT_STYLE_PRESETS } from '@/lib/textStylePresets';
import { pickerLastPickMeta } from '@/lib/pickerLastPickMeta';
import { navigatorFitRectViewport, navigatorViewCopyPayload, type NavigatorRect } from '@/lib/navigator';
import { nextZoomPercent } from '@/lib/viewportZoom';
import { workspaceResetSummary, type WorkspaceResetSummary } from '@/lib/workspaceReset';
import { workspaceSummaryPayload } from '@/lib/workspaceSummary';
import { useCanvasActions, type ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { ContextualActionBar, CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/ContextualActionBar';
import { HostedAccountButton } from '@/ui/hosted/HostedAccessGate';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { ConfirmDialog, Dialog, DialogButtons, Dropdown, IconButton, Select, Tooltip, type DropdownItem } from '@/ui/primitives';
import { DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { normalizeLayerOperationIds, useEditorStore, type LayerAlignKind, type LayerAlignTarget, type LayerAnchor, type PanelId } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { CanvasAnchor, LayerFill, MaskFill, NewDocumentFill, ToolId } from '@/model/EditorValueTypes';
import { openProjectHub } from '@/lib/projectHub';

// The shipped keyless Agent Run shortcut is independently gated from the
// dev-only companion; its workspace boundary remains lazy in AutomationPanel.
const LocalAgentRunShortcut = __AGENT_RUNS__
  ? lazy(async () => ({ default: (await import('@/ui/layout/LocalAgentRunShortcut')).LocalAgentRunShortcut }))
  : null;

// IMP13 Lane B — the export dialog mounts on first open instead of at boot, so
// its module graph stays out of the entry chunk. Once mounted it stays mounted
// (Radix keeps close animations and focus return intact that way).
const ExportDialog = lazy(async () => ({ default: (await import('@/ui/dialogs/ExportDialog')).ExportDialog }));

// The palette remains a normal standalone install asset: this boundary removes
// palette-only ranking, favorites, agent-offer work, and dialog presentation
// from cold boot. `recentCommands.ts` intentionally remains eager because the
// contextual action bar shares its MRU persistence contract.
const CommandPalette = lazy(async () => ({ default: (await import('@/ui/layout/CommandPalette')).CommandPalette }));

export class CommandPaletteLoadBoundary extends Component<{ children: ReactNode; onFailure: () => void }, { error: Error | null }> {
  state = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error): void {
    if (isModulePreloadError(error)) {
      this.props.onFailure();
    }
  }

  render(): ReactNode {
    if (this.state.error) {
      // A failed dynamic import is recoverable with a reload; rendering or
      // state faults are not. Re-throw the latter for AppErrorBoundary.
      if (!isModulePreloadError(this.state.error)) {
        throw this.state.error;
      }
      return null;
    }
    return this.props.children;
  }
}

export function CommandPaletteLoadFailureNotice({ onReload }: { onReload: () => void }) {
  return (
    <div aria-atomic="true" aria-live="assertive" className="fixed bottom-10 left-1/2 z-[60] flex w-[min(440px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded border border-danger bg-danger-surface px-3 py-2.5 text-[12px] text-primary shadow-xl shadow-black/30" role="alert">
      <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
      <p className="min-w-0 flex-1">Command palette could not load. Reload the app to restore it.</p>
      <button className="focus-ring shrink-0 rounded border border-danger-action bg-danger-action px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-danger-action-hover" onClick={onReload} type="button">Reload App</button>
    </div>
  );
}

// IMP19 Lane F — the twelve MenuBar-owned dialogs resolve from one lazy barrel
// (`menuBarDialogs.ts`), so Rollup emits a single chunk for the group instead
// of pinning ~55 kB of dialog source into the entry chunk of every cold boot.
// Like ExportDialog above, the group mounts on first open and then stays
// mounted; unlike ExportDialog, four open paths flip their open flags inline
// in the `menus` literal and one dialog (SavedSelectionDialog) is
// store-driven, so the render gate unions the mount latch with every open
// flag rather than trusting open callbacks alone.
const importMenuBarDialogs = () => import('@/ui/dialogs/menuBarDialogs');
// Warm the dialog chunk once the browser is idle so the first open resolves
// from cache (AppShell's `prefetchEditorChrome` precedent).
const prefetchMenuBarDialogs = (): void => {
  const warm = () => void importMenuBarDialogs().catch(() => undefined);
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 2000 });
  } else {
    window.setTimeout(warm, 300);
  }
};
const DocumentSizeDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).DocumentSizeDialog }));
const NewLayerDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).NewLayerDialog }));
const NewGroupDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).NewGroupDialog }));
const DuplicateLayerDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).DuplicateLayerDialog }));
const RenameLayerDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).RenameLayerDialog }));
const TextLayerDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).TextLayerDialog }));
const SizeOnlyDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).SizeOnlyDialog }));
const NewGuideDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).NewGuideDialog }));
const PhotoActionDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).PhotoActionDialog }));
const RecentFilesDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).RecentFilesDialog }));
const SelectionAdjustDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).SelectionAdjustDialog }));
const ColorRangeDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).ColorRangeDialog }));
const SavedSelectionDialog = lazy(async () => ({ default: (await importMenuBarDialogs()).SavedSelectionDialog }));

// The recipe catalog (~105 kB source) is menu-action data, not menu chrome:
// only the copy/download recipe-pack and LLM-prompt actions read it. Loading
// it inside those callbacks keeps `src/lib/automation/recipe/recipes` out of
// the entry chunk (the automation workspace chunk still owns it at runtime).
// The service worker precaches every chunk, so the awaited import resolves
// from cache well inside the browser's transient-activation window for
// clipboard writes.
const importAutomationRecipes = () => import('@/lib/automation/recipe/recipes');

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Inspector',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};
const panelIds = Object.keys(panelLabels) as PanelId[];
// Mirrors PRO_ONLY_PANEL_DOCK_PANEL_IDS. A Set gets no exhaustiveness check from the compiler, so
// this one has to be kept in step by hand — the panelLabels Record above is what catches a new id.
const proOnlyPanelIds = new Set<PanelId>(['scopes', 'navigator', 'channels', 'project']);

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

const DEFAULT_COLOR_RANGE_SETTINGS: ColorRangeSettings = {
  antialias: true,
  color: '#808080',
  criterion: 'composite',
  feather: 0,
  mode: 'replace',
  threshold: 15,
};

const selectionAdjustDefaults: Record<SelectionAdjustKind, number> = {
  feather: 12,
  grow: 8,
  shrink: 8,
  border: 6,
};

// Content-Aware Fill / Smooth Fill have a dedicated paletteDisabledReason branch
// (they also require a raster layer), so they are intentionally not in this set.
/** Live-preview debounce; a full-document by-colour scan is CPU work. */
const COLOR_RANGE_PREVIEW_DEBOUNCE_MS = 150;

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
  return stripMenuCommandTitle(item.label);
}

// Mirrors AppShell's panel-dock breakpoint watcher so the contextual action bar
// can drop its phantom panel offset below 700px, where the dock is a sheet and
// no longer reserves inline width.
function useNarrowPanelDockWorkspace(): boolean {
  const [narrow, setNarrow] = useState(() => (
    typeof window !== 'undefined' && isNarrowPanelDockWorkspace(window.innerWidth)
  ));

  useEffect(() => {
    const update = () => setNarrow(isNarrowPanelDockWorkspace(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return narrow;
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
  const withoutExtension = trimmed.replace(/\.(?:png|jpe?g|webp|avif|tiff?|bmp|pdf)$/i, '');
  return withoutExtension + '.' + exportExtension(format);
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
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const activeTool = useEditorStore((state) => state.activeTool);
  const dirty = useEditorStore((state) => state.dirty);
  const documentStartContext = useEditorStore((state) => state.documentStartContext);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentColors = useEditorStore((state) => state.recentColors);
  const savedColors = useEditorStore((state) => state.savedColors);
  // Narrowed to `.zoom` on purpose: `setViewport` allocates a fresh object per
  // pan pointermove, so subscribing the whole viewport re-rendered the entire
  // menu bar on every pan frame. StatusBar still needs panX/panY.
  const zoom = useEditorStore((state) => state.viewport.zoom);
  const history = useEditorStore((state) => state.history);
  const activeEssentialPanel = useEditorStore((state) => state.activeEssentialPanel);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showGuides = useEditorStore((state) => state.showGuides);
  const showAnnotations = useEditorStore((state) => state.showAnnotations);
  const snapToGuides = useEditorStore((state) => state.snapToGuides);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const showPanels = useEditorStore((state) => state.showPanels);
  const narrowWorkspace = useNarrowPanelDockWorkspace();
  const showPerfHud = useEditorStore((state) => state.showPerfHud);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const savedProjectDestination = useEditorStore((state) => state.savedProjectDestination);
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
  const selectFromActiveLayerMask = useEditorStore((state) => state.selectFromActiveLayerMask);
  const selectLuminosity = useEditorStore((state) => state.selectLuminosity);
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
  const rasterizeVectorLayer = useEditorStore((state) => state.rasterizeVectorLayer);
  const convertToSmartObject = useEditorStore((state) => state.convertToSmartObject);
  const rasterizeSmartObject = useEditorStore((state) => state.rasterizeSmartObject);
  // A contents tab is the only place Commit Contents means anything, and the link lives on the tab.
  const editingSmartObjectContents = useDocumentTabsStore(
    (state) => Boolean(state.tabs.find((tab) => tab.id === state.activeTabId)?.smartObjectEdit),
  );
  const vectorLayerToSelection = useEditorStore((state) => state.vectorLayerToSelection);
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
  const toggleAnnotations = useEditorStore((state) => state.toggleAnnotations);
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
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  // SavedSelectionDialog owns its open state in the store; the lazy dialog
  // group's mount gate must see it open even though no MenuBar callback runs.
  const savedSelectionDialogMode = useEditorStore((state) => state.savedSelectionDialog);

  const [automationPanelCollapsed, setAutomationPanelCollapsed] = useState(loadAutomationPanelCollapsed);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteLoadFailed, setCommandPaletteLoadFailed] = useState(false);
  const [contextualActionBarCollapsed, setContextualActionBarCollapsed] = useState(false);
  const [contextualActionBarPortal, setContextualActionBarPortal] = useState<HTMLElement | null>(null);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // Latches on first open so the lazy dialog module only loads on demand, then
  // stays mounted for Radix close animations and focus return.
  const [exportDialogMounted, setExportDialogMounted] = useState(false);
  // Same latch for the twelve-dialog `menuBarDialogs` group (IMP19 Lane F).
  const [menuDialogsMounted, setMenuDialogsMounted] = useState(false);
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
  const [deleteLayerUsesSelection, setDeleteLayerUsesSelection] = useState(false);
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
  /**
   * The open parameterised photo action, or null (IMP32). One piece of state for all 21: the
   * dialog is descriptor-driven, so there is nothing filter-specific to hold here beyond which
   * filter it is and the values the operator has moved so far.
   */
  const [photoAction, setPhotoAction] = useState<{ method: string; label: string } | null>(null);
  const [photoActionValues, setPhotoActionValues] = useState<EditorCommandParameters>({});

  /** Opens the parameter dialog for one photo action, seeded with that filter's own defaults. */
  const openPhotoAction = useCallback((method: string, label: string) => {
    setPhotoActionValues({ ...(WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {}) });
    setPhotoAction({ method, label });
  }, []);

  /**
   * Applies the open photo action with the operator's values.
   *
   * The dialog closes FIRST. These filters are synchronous CPU work behind a two-frame yield, so
   * leaving the dialog mounted would freeze it visibly mid-dismiss rather than handing the canvas
   * its spinner.
   */
  const submitPhotoAction = useCallback(() => {
    const open = photoAction;
    if (!open) return;
    const values = photoActionValues;
    setPhotoAction(null);
    const run = (actions as Record<string, ((options?: unknown, params?: EditorCommandParameters) => void) | undefined> | null)?.[open.method];
    run?.(undefined, values);
  }, [actions, photoAction, photoActionValues]);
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
  const [colorRangeDialogOpen, setColorRangeDialogOpen] = useState(false);
  const [colorRangeSettings, setColorRangeSettings] = useState<ColorRangeSettings>(DEFAULT_COLOR_RANGE_SETTINGS);
  const [colorRangePreviewBounds, setColorRangePreviewBounds] = useState<SelectionBounds | null>(null);
  // One composite readback per dialog session; parameter tweaks reuse it.
  const colorRangePixelsRef = useRef<PixelBuffer | null>(null);
  const [selectionAdjustDialogOpen, setSelectionAdjustDialogOpen] = useState(false);
  const [selectionAdjustKind, setSelectionAdjustKind] = useState<SelectionAdjustKind>('feather');
  const [selectionAdjustRadius, setSelectionAdjustRadius] = useState(12);
  const compactCommandPaletteLauncherRef = useRef<HTMLButtonElement>(null);
  const wideCommandPaletteLauncherRef = useRef<HTMLButtonElement>(null);
  const windowMenuTriggerRef = useRef<HTMLButtonElement>(null);

  // IMP19 Lane F — mount gate for the lazy `menuBarDialogs` group. The union
  // covers every open path that never runs a MenuBar open callback (the
  // `menus` literal's inline setters for Open Recent… / Image Size… /
  // Content-Aware Scale… / Canvas Size… and the store-driven saved-selection
  // flag); the latch effect then keeps the group mounted after close so Radix
  // close animations and focus return stay intact (the ExportDialog contract).
  const menuDialogOpenRequested = newDialogOpen || newLayerDialogOpen || newGroupDialogOpen
    || duplicateLayerDialogOpen || renameLayerDialogOpen || textLayerDialogOpen
    || canvasDialogOpen || scaleDialogOpen || casDialogOpen || newGuideDialogOpen
    || colorRangeDialogOpen || selectionAdjustDialogOpen || recentDialogOpen || photoAction !== null
    || savedSelectionDialogMode !== null;
  const menuDialogsVisible = menuDialogsMounted || menuDialogOpenRequested;

  useEffect(() => {
    if (menuDialogOpenRequested) {
      setMenuDialogsMounted(true);
    }
  }, [menuDialogOpenRequested]);

  // Warm the dialog chunk once per MenuBar lifetime; the callbacks and the
  // mount gate never wait on this — it only fills the HTTP/SW cache.
  useEffect(() => {
    prefetchMenuBarDialogs();
  }, []);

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

  const handleCommandPaletteLoadFailure = useCallback(() => {
    setCommandPaletteLoadFailed(true);
    setCommandPaletteOpen(false);
    // The lazy boundary is allowed to fail while offline only after the
    // browser has discarded an install asset. Restore the synchronous launcher
    // rather than leaving focus in a vanished focus scope.
    window.setTimeout(focusCommandPaletteLauncher, 0);
  }, [focusCommandPaletteLauncher]);

  const reloadAfterCommandPaletteLoadFailure = useCallback(() => {
    globalThis.location.reload();
  }, []);

  const hasDocument = document !== null;
  // The `…Meta` values below are memoized because the menu memo depends on
  // them by reference: a fresh object per render would defeat it outright.
  const effectComparisonMeta = useMemo(
    () => effectComparisonControlMeta(document, compareEffectsEnabled, SHORTCUTS.compareEffects),
    [compareEffectsEnabled, document],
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
  const mergeDownMeta = useMemo(() => layerMergeDownActionMeta(document, activeLayer), [activeLayer, document]);
  const canMergeDown = !mergeDownMeta.disabled;
  const stampVisibleMeta = useMemo(() => stampVisibleActionMeta(document), [document]);
  const canStampVisible = !stampVisibleMeta.disabled;
  // Both photographic merges read the same normalized multi-select set, so the two
  // menu items agree on eligibility and differ only in label and algorithm.
  const mergeSelectionIds = useMemo(
    () => (document ? normalizeLayerOperationIds(document, selectedLayerIds, 'property') : []),
    [document, selectedLayerIds],
  );
  const exposureFusionMeta = useMemo(
    () => multiLayerMergeActionMeta(document, mergeSelectionIds, 'exposure-fusion'),
    [document, mergeSelectionIds],
  );
  const focusStackMeta = useMemo(
    () => multiLayerMergeActionMeta(document, mergeSelectionIds, 'focus-stack'),
    [document, mergeSelectionIds],
  );
  const canSetGroupPassThrough = activeGroup !== null && activeGroup.blendMode !== 'pass-through';
  const canSetGroupNormal = activeGroup !== null && activeGroup.blendMode !== 'normal';
  const collapseAllGroupsMeta = useMemo(() => groupCollapseActionMeta(document, 'collapse'), [document]);
  const expandAllGroupsMeta = useMemo(() => groupCollapseActionMeta(document, 'expand'), [document]);
  const canRasterizeText = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const canCopyText = Boolean(activeLayer?.text);
  const canTextToSelection = Boolean(activeLayer?.text);
  const canRasterizeVector = rasterizeVectorLayerDisabledReason(activeLayer) === null;
  const canVectorPathToSelection = vectorPathToSelectionDisabledReason(activeLayer) === null;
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
  const pendingDeleteLayer = useMemo(() => {
    const summary = layerDeleteSummary(document, deleteLayerId);

    if (!deleteLayerUsesSelection || !summary || !document || !deleteLayerId || !selectedLayerIds.includes(deleteLayerId) || selectedLayerIds.length <= 1) {
      return summary;
    }

    const rootIds = normalizeLayerOperationIds(document, selectedLayerIds, 'structural');
    const affectedIds = new Set<string>();

    for (const rootId of rootIds) {
      for (const layerId of getLayerAndDescendantIds(document, rootId)) {
        affectedIds.add(layerId);
      }
    }

    const nestedCount = Math.max(0, affectedIds.size - selectedLayerIds.length);
    return {
      ...summary,
      body: 'Delete ' + selectedLayerIds.length.toString() + ' selected layers'
        + (nestedCount > 0 ? ' and ' + nestedCount.toString() + ' nested layers' : '')
        + '? This can be undone from History.',
      confirmLabel: 'Delete Layers',
      title: 'Delete Selected Layers',
      totalLayerCount: affectedIds.size,
    };
  }, [deleteLayerId, deleteLayerUsesSelection, document, selectedLayerIds]);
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

  const openNewDialog = useCallback(() => {
    setMenuDialogsMounted(true);
    setNewDialogOpen(true);
  }, []);
  const openNewGuideDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;

    if (!currentDocument) {
      return;
    }

    setNewGuideOrientation('vertical');
    setNewGuidePosition(Math.round(currentDocument.width / 2));
    setMenuDialogsMounted(true);
    setNewGuideDialogOpen(true);
  }, []);
  const openExportDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (currentDocument) {
      setExportFileName(exportFileNameDraft(currentDocument.name, exportFormat));
      setExportDialogMounted(true);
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
    setMenuDialogsMounted(true);
    setNewLayerDialogOpen(true);
  }, []);

  const openNewGroupDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setNewGroupName(layerNameDraft(currentDocument.layers.map((layer) => layer.name), 'Group'));
    setMenuDialogsMounted(true);
    setNewGroupDialogOpen(true);
  }, []);

  const openRenameLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!currentDocument || !layer) {
      return;
    }

    setRenameLayerName(layer.name);
    setMenuDialogsMounted(true);
    setRenameLayerDialogOpen(true);
  }, []);

  const openDuplicateLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId);

    if (!currentDocument || !layer) {
      return;
    }

    setDuplicateLayerName(duplicateLayerNameDraft(currentDocument.layers, layer));
    setMenuDialogsMounted(true);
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
    setDeleteLayerUsesSelection(false);
    setDeleteLayerId(layer.id);
  }, []);

  const openDeleteSelectedLayersDialog = useCallback(() => {
    const current = useEditorStore.getState();
    const layerId = current.document?.activeLayerId ?? null;

    if (!layerId || current.selectedLayerIds.length <= 1) {
      return;
    }

    setDeleteMaskLayerId(null);
    setApplyMaskLayerId(null);
    setMergeDownLayerId(null);
    setDeleteLayerUsesSelection(true);
    setDeleteLayerId(layerId);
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

    deleteActiveLayer(deleteLayerUsesSelection);
    setDeleteLayerUsesSelection(false);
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
    setMenuDialogsMounted(true);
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

  const openColorRangeDialog = useCallback(() => {
    const state = useEditorStore.getState();

    if (!state.document) {
      return;
    }

    colorRangePixelsRef.current = null;
    setColorRangePreviewBounds(null);
    setColorRangeSettings({
      antialias: state.toolOptions.wandAntialias,
      color: state.foregroundColor,
      criterion: state.toolOptions.wandCriterion,
      feather: state.toolOptions.featherRadius,
      mode: state.toolOptions.selectionMode,
      threshold: state.toolOptions.wandThreshold,
    });
    setMenuDialogsMounted(true);
    setColorRangeDialogOpen(true);
  }, []);

  /**
   * Runs the same `selectByColor` the wand's global mode uses, against an
   * explicit reference colour rather than a clicked pixel (GIMP_ALGORITHMS.md
   * §5.4). Pure: it produces a Selection and touches neither the document nor
   * History.
   */
  const colorRangeSelectionFromPixels = useCallback((pixels: PixelBuffer, settings: ColorRangeSettings): Selection => {
    const selection = selectByColor(pixels, colorRangeReference(settings.color), {
      antialias: settings.antialias,
      criterion: settings.criterion,
      threshold: clampColorRangeThreshold(settings.threshold),
    });

    return applyFeatherRadius(selection, clampColorRangeFeather(settings.feather), true);
  }, []);

  const computeColorRangeSelection = useCallback((settings: ColorRangeSettings): Selection | null => {
    if (!useEditorStore.getState().document) {
      return null;
    }

    const pixels = colorRangePixelsRef.current ?? actions?.sampleMergedPixels() ?? null;

    if (!pixels) {
      return null;
    }

    colorRangePixelsRef.current = pixels;
    return colorRangeSelectionFromPixels(pixels, settings);
  }, [actions, colorRangeSelectionFromPixels]);

  // Live preview on the canvas' private overlay channel. Presentation only —
  // document.selection and History move exactly once, at submit.
  useEffect(() => {
    if (!colorRangeDialogOpen) {
      actions?.previewSelectionOverlay(null);
      return;
    }

    const timer = window.setTimeout(() => {
      const selection = computeColorRangeSelection(colorRangeSettings);
      actions?.previewSelectionOverlay(selection);
      setColorRangePreviewBounds(selection?.bounds ?? null);
    }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [actions, colorRangeDialogOpen, colorRangeSettings, computeColorRangeSelection]);

  useEffect(() => () => {
    colorRangePixelsRef.current = null;
  }, []);

  const updateColorRangeSettings = useCallback((patch: Partial<ColorRangeSettings>) => {
    setColorRangeSettings((current) => ({ ...current, ...patch }));
  }, []);

  const submitColorRange = useCallback(() => {
    const selection = computeColorRangeSelection(colorRangeSettings);

    if (selection) {
      useEditorStore.getState().applySelection(selection, colorRangeSettings.mode, 'Color range select');
    } else {
      actions?.showToast('Color Range needs a rendered document to sample.', 'error');
    }

    setColorRangeDialogOpen(false);
  }, [actions, colorRangeSettings, computeColorRangeSelection]);

  /**
   * The headless sibling of `submitColorRange`, for a `run-editor-command` call
   * that supplied the full `editor.select.color-range` parameters schema
   * (`EDITOR_COMMAND_PARAMETERS_V1`).
   *
   * It commits through the same `applySelection` and the same math, so the
   * dialog and the parameterized run cannot drift. Two deliberate differences:
   * the reference colour is the caller's rather than the current foreground,
   * and the composite is sampled locally and dropped instead of being parked in
   * `colorRangePixelsRef` — that cache is document-scoped and belongs to the
   * open dialog's live preview, so a headless run must never leave it warm.
   *
   * The parser upstream already proved every value is in range, so nothing here
   * clamps or defaults.
   *
   * Each refusal carries a code from `EDITOR_COMMAND_REFUSAL_CODES_V1` next to
   * its sentence, so a caller that sent a fully valid record can tell a refusal
   * from an internal crash without pattern-matching English.
   */
  const runColorRangeWithParameters = useCallback((parameters: EditorCommandParameters) => {
    const before = useEditorStore.getState().document;

    if (!before) {
      return { code: 'run-document-missing', reason: 'Color Range needs an open document.', status: 'no-op' } as const;
    }

    const pixels = actions?.sampleMergedPixels() ?? null;

    if (!pixels) {
      return { code: 'run-canvas-unavailable', reason: 'Color Range needs a rendered document to sample.', status: 'no-op' } as const;
    }

    const settings: ColorRangeSettings = {
      antialias: parameters.antialias as boolean,
      color: parameters.color as string,
      criterion: parameters.criterion as SelectCriterion,
      feather: parameters.feather as number,
      mode: parameters.mode as SelectionCombineMode,
      threshold: parameters.threshold as number,
    };
    const selection = colorRangeSelectionFromPixels(pixels, settings);

    if (!selection.bounds) {
      return { code: 'run-empty-result', reason: 'Color Range matched no pixels at that reference color and tolerance.', status: 'no-op' } as const;
    }

    useEditorStore.getState().applySelection(selection, settings.mode, 'Color range select');

    return {
      documentRevisionAfter: useEditorStore.getState().document?.revision ?? before.revision,
      documentRevisionBefore: before.revision,
      sideEffect: 'document',
    } as const;
  }, [actions, colorRangeSelectionFromPixels]);

  /**
   * One command, two entry points. A human picks it from the Select menu and
   * gets the dialog; an automation caller that supplied every declared
   * parameter gets the headless run. The zero-argument shape is what the menu,
   * the palette, and every other `run-editor-command` call still take.
   */
  const colorRangeCommand = useCallback((parameters?: unknown) => {
    // The menu primitive hands `onSelect` a DOM Event and the command palette
    // calls `run()` with nothing, so an argument alone proves nothing. Only the
    // frozen, prototype-less record minted by `parseEditorCommandParameters`
    // takes the headless path; everything else opens the dialog, as today.
    if (!isEditorCommandParameters(parameters)) {
      openColorRangeDialog();
      return undefined;
    }

    return runColorRangeWithParameters(parameters);
  }, [openColorRangeDialog, runColorRangeWithParameters]);

  const openSelectionAdjustDialog = useCallback((kind: SelectionAdjustKind) => {
    if (!useEditorStore.getState().document?.selection?.bounds) {
      return;
    }

    setSelectionAdjustKind(kind);
    setSelectionAdjustRadius(selectionAdjustDefaults[kind]);
    setMenuDialogsMounted(true);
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

    void copyTextToClipboard(documentStatusCopyText(state.document, state.dirty, state.savedProjectName, state.viewport.zoom, state.history, state.savedProjectDestination))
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
      savedProjectDestination: state.savedProjectDestination,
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
	  const automationRecipePackText = useCallback(async () => {
	    const { AUTOMATION_LLM_TOOL_MANIFEST, BUILT_IN_AUTOMATION_RECIPES, loadCustomAutomationRecipes } = await importAutomationRecipes();
	    return JSON.stringify(
	      {
	        recipes: [...BUILT_IN_AUTOMATION_RECIPES, ...loadCustomAutomationRecipes()],
	        toolManifest: AUTOMATION_LLM_TOOL_MANIFEST,
	      },
      null,
      2,
    );
  }, []);
  const copyAutomationRecipePack = useCallback(() => {
    void automationRecipePackText()
      .then((text) => copyTextToClipboard(text))
      .then(() => actions?.showToast('Copied automation recipe pack', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy automation recipe pack.'), 'error');
      });
  }, [actions, automationRecipePackText]);
  const copyLlmAutomationPrompt = useCallback(() => {
    void importAutomationRecipes()
      .then(({ AUTOMATION_LLM_TOOL_MANIFEST, automationLlmPrompt }) =>
        copyTextToClipboard(automationLlmPrompt() + '\n\n' + JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2)))
      .then(() => actions?.showToast('Copied LLM automation prompt', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy LLM automation prompt.'), 'error');
      });
  }, [actions]);
  const downloadAutomationRecipePack = useCallback(() => {
    void automationRecipePackText()
      .then((text) => {
        saveTextFile('gimpshop-automation-recipes.json', text);
        actions?.showToast('Downloaded automation recipe pack', 'success');
      })
      .catch((error: unknown) => {
        actions?.showToast(errorMessage(error, 'Could not download automation recipe pack.'), 'error');
      });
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
      actions?.showToast('Open or create a document before copying Navigator view summary', 'error');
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
  const openSampleTourCommand = useCallback(async (item: EmptyCanvasSampleTourItem) => {
    const createSample = actions?.createSample;

    if (!createSample) {
      return;
    }

    try {
      const opened = await createSample();
      if (!opened) {
        return;
      }

      const state = useEditorStore.getState();
      if (!state.showPanels) {
        state.togglePanels();
      }
      state.focusPanel(item.targetPanel);
    } catch (error) {
      actions?.showToast(errorMessage(error, 'Could not open the sample project.'), 'error');
      throw error;
    }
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

  // These two are the only menu helpers the JSX below also calls, so they stay
  // outside the menu memo — as `useCallback`s, so they can be memo dependencies
  // without invalidating it every render.
  const changeExperienceMode = useCallback((mode: ExperienceMode): void => {
    if (mode === experienceMode) {
      return;
    }

    setExperienceMode(mode);
    const option = experienceModeOption(mode);
    actions?.showToast(
      option.label + ' workspace enabled. ' + option.description,
      'success',
    );
  }, [actions, experienceMode, setExperienceMode]);

  const openAutomationPanel = useCallback((focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace enabled for the Automation panel.', 'success');
    }

    if (!state.showPanels) {
      state.togglePanels();
    }

    dispatchAutomationPanelCommand(focus ? 'focus' : 'show');
  }, [actions]);

  /*
   * IMP30 Lane A — the Agent Run entry point.
   *
   * This used to be `openAutomationPanel(true)`, which meant clicking "Agent
   * Run" silently rewrote the whole app to the Pro workspace (announced only
   * by a toast), forced the panel dock visible, collapsed every panel the
   * person had open, and shrank the Pro dock split — four global layout
   * changes as a side effect of opening one surface, none of them undone when
   * the surface closed.
   *
   * The fix is structural rather than a softening of that path: Agent Run has
   * its own full-height workspace now, so it does not need the Pro dock and
   * has no reason to care which experience mode is active. Opening it changes
   * exactly one thing — this workspace opens — and closing it changes exactly
   * that thing back. Essentials stays Essentials.
   *
   * The *Automation panel* (recipes, jobs, handoffs) genuinely is Pro-only, so
   * `openAutomationPanel` above keeps its mode switch. That one stays honest
   * because its menu label says "in Pro Workspace" before you pick it, and the
   * Workspace menu reverses it.
   */
  const openAgentRunWorkspace = useCallback((): void => {
    openAgentWorkspace();
  }, []);

  // The menu tree is ~250 leaves and every leaf is a fresh object; the palette
  // build below walks all of them again. Both used to re-run on every render of
  // this component, including renders driven by unrelated state. Memoizing them
  // is only safe if the dependency list is exhaustive, so the whole helper block
  // that builds the tree lives inside this callback: the only free variables it
  // can capture are component-scope bindings, and they are all listed below.
  // If you add a menu item that reads new local state, add that state here too —
  // `editorCommandCatalogPin` gates the command surface's shape, not its freshness.
  const menusWithDisabledReasons = useMemo(() => {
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
      const groups = opDefinitionsByCategory()
        .map((group) => ({ ...group, ops: group.ops.filter((op) => op.type !== '3d-lut') }))
        .filter((group) => categories.includes(group.category) && group.ops.length > 0);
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

    // The keyless local planner ships in Agent Run. Its optional companion is
    // separately dev-only, so this menu never authorizes a provider transport.
    const agentRunItem = (): DropdownItem => ({
      commandId: 'editor.window.agent-run',
      label: 'Agent Run…',
      // The Agent sheet isolates every sibling branch with `inert`, this menu's
      // trigger included, and focuses its own root. Let it keep that focus.
      managesFocusOnClose: true,
      onSelect: openAgentRunWorkspace,
    });
    const creativeStudioItem = (): DropdownItem => ({
      commandId: 'editor.window.creative-studio',
      label: 'Creative Studio…',
      disabled: !hasDocument,
      disabledReason: !hasDocument ? 'Open or create a document before opening Creative Studio' : undefined,
      // Studio marks the whole app chrome `inert` and focuses its own stage
      // title; Radix's default restore would target this now-inert trigger and
      // drop focus on <body>.
      managesFocusOnClose: true,
      // Radix moves focus into the portalled menu before invoking onSelect;
      // that item is detached when the menu closes. Retain the stable trigger
      // so Studio can return focus to an element that is still connected.
      onSelect: () => openCreativeStudio(windowMenuTriggerRef.current),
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
          { label: 'New…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.newDocument, onSelect: openNewDialog },
          { label: 'Open…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.open, onSelect: () => actions?.openFilePicker() },
          { label: 'Place as Layer…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => actions?.placeFilePicker() },
          { label: 'Replace Contents…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument || activeLayer?.type !== 'raster' || Boolean(activeLayer?.locked), onSelect: () => actions?.replaceContentsFilePicker() },
          { label: 'Try Sample', sideEffect: 'external', onSelect: () => actions?.createSample() },
          // Each sample tour item replaces the open document with a fetched
          // sample, so they carry File's external class explicitly rather than
          // inheriting it from a group-name regex.
          ...sampleTourItems.map((item) => ({
            label: item.commandTitle,
            sideEffect: 'external' as const,
            onSelect: () => openSampleTourCommand(item),
          })),
          { label: 'Open Recent…', sideEffect: 'external', opensDialog: true, onSelect: () => setRecentDialogOpen(true) },
          { label: 'Open Folder…', sideEffect: 'external', opensDialog: true, commandId: 'editor.file.open-folder', onSelect: () => actions?.openFolderPicker() },
          // Discards the open document with its layers and undo history. It was
          // gated only as a side effect of living in the File menu, whose group
          // rule classifies everything as external; the loss is the point here.
          {
            label: 'Close Document',
            sideEffect: 'destructive',
            commandId: 'editor.file.close-document',
            disabled: !hasDocument,
            disabledReason: 'Open a document first.',
            onSelect: () => actions?.closeDocumentTab(actions.activeDocumentTabId),
          },
          { label: '-' },
          { label: 'Save Project', sideEffect: 'external', shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => actions?.saveProject() },
          { label: 'Save Project As…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: openSaveAsDialog },
          {
            label: 'Layered Interchange',
            children: [
              { label: 'Export OpenRaster (.ora)', sideEffect: 'external', disabled: !hasDocument, onSelect: () => actions?.exportOpenRaster() },
              { label: 'Export OpenRaster — Flattened (.ora)', sideEffect: 'external', disabled: !hasDocument, onSelect: () => actions?.exportFlattenedOpenRaster() },
              { label: 'Export Photoshop (.psd)', sideEffect: 'external', disabled: !hasDocument, onSelect: () => actions?.exportPhotoshop() },
            ],
          },
          { label: 'Quick Export PNG', sideEffect: 'external', disabled: !hasDocument, onSelect: () => actions?.quickExportPng() },
          {
            commandAliasTitle: 'Export As',
            commandId: 'editor.file.export-as',
            label: 'Export for Web…',
            sideEffect: 'external',
            opensDialog: true,
            shortcut: SHORTCUTS.export,
            disabled: !hasDocument,
            onSelect: openExportDialog,
          },
          {
            commandId: 'editor.file.copy-to-clipboard',
            label: 'Copy to Clipboard',
            sideEffect: 'external',
            disabled: !hasDocument,
            onSelect: () => actions?.copyCompositeToClipboard(),
          },
          {
            label: 'Copy to Clipboard at Scale',
            disabled: !hasDocument,
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.file.copy-to-clipboard-at-' + percent.toString() + '-percent',
                label: 'Copy to Clipboard at ' + percent.toString() + '%',
                sideEffect: 'external' as const,
                disabled: !hasDocument,
                onSelect: () => actions?.copyCompositeToClipboard(scale),
              };
            }),
          },
        ],
      },
      {
        label: 'Edit',
        items: [
          { label: 'Command Palette…', opensDialog: true, shortcut: SHORTCUTS.commandPalette, onSelect: () => setCommandPaletteOpen(true) },
          { label: '-' },
          { commandId: 'editor.edit.undo', label: undoLabel ? 'Undo ' + undoLabel : 'Undo', shortcut: SHORTCUTS.undo, disabled: history.undoStack.length === 0, onSelect: undo },
          { commandId: 'editor.edit.redo', label: redoLabel ? 'Redo ' + redoLabel : 'Redo', shortcut: SHORTCUTS.redo, disabled: history.redoStack.length === 0, onSelect: redo },
          { label: 'Step Backward', disabled: history.undoStack.length === 0, onSelect: undo },
          { label: 'Step Forward', shortcut: SHORTCUTS.redoAlt, disabled: history.redoStack.length === 0, onSelect: redo },
          { label: 'Clear History', sideEffect: 'destructive', disabled: history.undoStack.length === 0 && history.redoStack.length === 0, onSelect: () => setClearHistoryDialogOpen(true) },
          { label: '-' },
          {
            commandId: 'editor.edit.cut-pixels',
            label: 'Cut Pixels',
            sideEffect: 'destructive',
            shortcut: SHORTCUTS.cut,
            disabled: !canCutPixels,
            onSelect: () => actions?.cutPixelsToClipboard(),
          },
          {
            label: 'Cut Pixels at Scale',
            disabled: !canCutPixels,
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.edit.cut-pixels-at-' + percent.toString() + '-percent',
                label: 'Cut Pixels at ' + percent.toString() + '%',
                sideEffect: 'destructive' as const,
                disabled: !canCutPixels,
                onSelect: () => actions?.cutPixelsToClipboard(scale),
              };
            }),
          },
          {
            commandId: 'editor.edit.copy-composite',
            label: 'Copy Composite',
            sideEffect: 'external',
            shortcut: SHORTCUTS.copy,
            disabled: !hasDocument,
            onSelect: () => actions?.copyCompositeToClipboard(),
          },
          {
            label: 'Copy Composite at Scale',
            disabled: !hasDocument,
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.edit.copy-composite-at-' + percent.toString() + '-percent',
                label: 'Copy Composite at ' + percent.toString() + '%',
                sideEffect: 'external' as const,
                disabled: !hasDocument,
                onSelect: () => actions?.copyCompositeToClipboard(scale),
              };
            }),
          },
          { label: 'Paste / Place Image', sideEffect: 'external', shortcut: 'Cmd+V', onSelect: () => actions?.pasteImageFromClipboard() },
          { label: 'Copy Editor Handoff Pack', sideEffect: 'external', shortcut: SHORTCUTS.copyEditorHandoffPack, onSelect: copyEditorHandoffPack },
          { label: 'Copy Automation Recipe Pack', sideEffect: 'external', onSelect: copyAutomationRecipePack },
          { label: 'Copy LLM Automation Prompt', sideEffect: 'external', onSelect: copyLlmAutomationPrompt },
          { label: 'Download Automation Recipe Pack', sideEffect: 'external', onSelect: downloadAutomationRecipePack },
          { label: 'Copy Document Status', sideEffect: 'external', disabled: !hasDocument, disabledReason: 'Open or create a document before copying document status', onSelect: copyDocumentStatus },
          { label: 'Copy History Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: 'Open or create a document before copying history summary', onSelect: copyHistorySummary },
          { label: 'Copy Active Layer Status', sideEffect: 'external', disabled: !hasActiveLayer, disabledReason: 'Select a layer before copying layer status', onSelect: copyActiveLayerStatus },
          { label: 'Copy Selection Status', sideEffect: 'external', disabled: !hasSelection, disabledReason: 'Make a selection before copying selection status', onSelect: copySelectionStatus },
          { label: 'Set Readable Foreground', onSelect: setReadableForeground },
          { label: 'Set Readable Background', onSelect: setReadableBackground },
          { label: 'Copy Contrast Summary', sideEffect: 'external', onSelect: copyContrastSummary },
          { label: 'Copy Color CSS Tokens', sideEffect: 'external', onSelect: copyColorCssTokens },
          { label: 'Copy Foreground CSS Token', sideEffect: 'external', onSelect: () => copySingleColorCssToken('foreground') },
          { label: 'Copy Background CSS Token', sideEffect: 'external', onSelect: () => copySingleColorCssToken('background') },
          { label: 'Save Contrast Pair', sideEffect: 'external', onSelect: saveContrastPair },
          { label: 'Paste Saved Palette', sideEffect: 'external', onSelect: pasteSavedPalette },
          {
            label: 'Copy Saved Palette',
            sideEffect: 'external',
            disabled: savedColors.length === 0,
            disabledReason: 'Save colors before copying the saved palette',
            onSelect: copySavedPalette,
          },
          {
            label: 'Copy Saved Palette CSS Tokens',
            sideEffect: 'external',
            disabled: savedColors.length === 0,
            disabledReason: 'Save colors before copying palette CSS tokens',
            onSelect: copySavedPaletteCssTokens,
          },
          // Reorders the saved palette in localStorage. Not on the undo stack —
          // the same persistent store as Save Contrast Pair / Save Recent Colors
          // to Palette (external) and Clear Recent Colors (destructive), all of
          // which are gated. Inference let this one through only because its
          // title happens to say 'Sort' instead of 'Save' or 'Clear'.
          {
            label: 'Sort Saved Palette by Hue',
            sideEffect: 'external',
            disabled: savedColors.length <= 1,
            disabledReason: 'Save at least 2 colors before sorting the palette',
            onSelect: sortSavedPalette,
          },
          {
            label: 'Copy Recent Colors',
            sideEffect: 'external',
            disabled: recentColors.length === 0,
            disabledReason: 'Pick, paste, or edit colors before copying recent colors',
            onSelect: copyRecentColors,
          },
          {
            label: 'Copy Recent Colors CSS Tokens',
            sideEffect: 'external',
            disabled: recentColors.length === 0,
            disabledReason: 'Pick, paste, or edit colors before copying recent color CSS tokens',
            onSelect: copyRecentColorCssTokens,
          },
          {
            label: 'Save Recent Colors to Palette',
            sideEffect: 'external',
            disabled: recentColors.length === 0,
            disabledReason: 'Pick, paste, or edit colors before saving recent colors',
            onSelect: saveRecentColors,
          },
          {
            label: 'Clear Recent Colors',
            sideEffect: 'destructive',
            disabled: recentColors.length === 0,
            disabledReason: 'No recent colors to clear',
            onSelect: clearRecentColorsFromMenu,
          },
          { label: 'Copy Last Picked Color', sideEffect: 'external', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: copyLastPickedColor },
          { label: 'Save Last Picked Color', sideEffect: 'external', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: saveLastPickedColor },
          { label: 'Send Last Pick to Opposite Swatch', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: sendLastPickedColorToOppositeSwatch },
          { label: '-' },
          { label: 'Content-Aware Fill', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.contentAwareFill() },
          { label: 'Smooth Fill (Poisson)', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.smoothFill() },
          { label: 'Remove Red-eye', sideEffect: 'destructive', disabled: !canCutPixels || !hasSelection, disabledReason: !canCutPixels ? 'Select an unlocked raster layer first' : !hasSelection ? 'Make a selection around the eye first' : undefined, onSelect: () => actions?.redEyeRemoval() },
          { label: '-' },
          { label: 'Free Transform', shortcut: TOOL_SHORTCUTS.transform, disabled: !hasActiveLayer, onSelect: () => setActiveTool('transform') },
          { label: '-' },
          { label: 'Preferences…', opensDialog: true, onSelect: () => setPreferencesDialogOpen(true) },
        ],
      },
      {
        label: 'Image',
        items: [
          { label: 'Auto Levels', disabled: !canAddEffect, onSelect: applyAutoLevels },
          { label: 'Auto Color', disabled: !canAddEffect, onSelect: applyAutoColor },
          { label: 'Auto Contrast', disabled: !canAddEffect, onSelect: applyAutoContrast },
          { label: 'Auto White Balance', disabled: !canAddEffect, onSelect: applyAutoWhiteBalance },
          { label: 'Adaptive Equalize (CLAHE)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('adaptiveEqualize', 'Adaptive Equalize (CLAHE)') },
          { label: 'Dehaze…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('dehazeImage', 'Dehaze') },
          { label: 'Match Color to Layer Below', disabled: !canMatchColor, onSelect: () => actions?.matchColorToBelow() },
          { label: 'Surface Blur…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('surfaceBlur', 'Surface Blur') },
          { label: 'Pixel Sort…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('pixelSortImage', 'Pixel Sort') },
          { label: 'Quantize Colors…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('quantizeColors', 'Quantize Colors') },
          { label: 'Dither (Floyd–Steinberg)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('ditherImage', 'Dither (Floyd–Steinberg)') },
          { label: 'Superpixel Mosaic…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('superpixelMosaic', 'Superpixel Mosaic') },
          { label: 'Low Poly…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('lowPolyImage', 'Low Poly') },
          { label: 'Ink Sketch (XDoG)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('inkSketch', 'Ink Sketch (XDoG)') },
          { label: 'Denoise (Non-Local Means)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('denoiseImage', 'Denoise (Non-Local Means)') },
          { label: 'Retinex (MSRCR)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('retinexImage', 'Retinex (MSRCR)') },
          { label: 'Edge-Preserving Smooth (Anisotropic)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('anisotropicSmooth', 'Edge-Preserving Smooth (Anisotropic)') },
          { label: 'Stipple (Weighted Voronoi)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('stippleImage', 'Stipple (Weighted Voronoi)') },
          { label: 'Painterly (Anisotropic Kuwahara)…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('oilPaintImage', 'Painterly (Anisotropic Kuwahara)') },
          { label: 'CMYK Halftone…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('halftoneImage', 'CMYK Halftone') },
          { label: 'Canny Edges…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('cannyEdges', 'Canny Edges') },
          { label: 'Normal Map…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('generateNormalMap', 'Normal Map') },
          { label: 'Total Variation Denoise…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('tvDenoise', 'Total Variation Denoise') },
          { label: 'Crosshatch Sketch…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('crosshatchImage', 'Crosshatch Sketch') },
          { label: 'Median Filter…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('medianDenoise', 'Median Filter') },
          { label: 'Pixel Art…', opensDialog: true, disabled: !canCutPixels, onSelect: () => openPhotoAction('pixelArtImage', 'Pixel Art') },
          { label: 'Equalize', disabled: !canCutPixels, onSelect: () => actions?.equalizeImage() },
          { label: '-' },
          { label: 'Image Size…', opensDialog: true, disabled: !hasDocument, onSelect: () => setScaleDialogOpen(true) },
          { label: 'Content-Aware Scale…', opensDialog: true, disabled: !hasDocument, onSelect: () => setCasDialogOpen(true) },
          { label: 'Canvas Size…', opensDialog: true, disabled: !hasDocument, onSelect: () => setCanvasDialogOpen(true) },
          { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => flipDocument('horizontal') },
          { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => flipDocument('vertical') },
          { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => rotateDocument(true) },
          { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => rotateDocument(false) },
          { label: 'Crop to Selection', sideEffect: 'destructive', disabled: !hasSelection, onSelect: openCropToSelectionDialog },
          { label: 'Flatten Image', sideEffect: 'destructive', disabled: !hasDocument, onSelect: openFlattenImageDialog },
          { label: '-' },
          ...opItemsForCategories(['Tone', 'Color']),
        ],
      },
      {
        label: 'Layer',
        items: [
          { label: 'New Layer…', opensDialog: true, shortcut: SHORTCUTS.newLayer, disabled: !hasDocument, onSelect: openNewLayerDialog },
          { label: 'New Group…', opensDialog: true, disabled: !hasDocument, onSelect: openNewGroupDialog },
          { label: 'Add Text Layer…', opensDialog: true, disabled: !hasDocument, onSelect: openTextLayerDialog },
          {
            label: 'New Adjustment Layer',
            children: [
              addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
              addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
            ],
          },
          { label: '-' },
          { label: 'Duplicate Layer…', opensDialog: true, disabled: !hasActiveLayer, onSelect: openDuplicateLayerDialog },
          {
            commandId: 'editor.layer.duplicate-selected-layers',
            label: 'Duplicate Selected Layers',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: 'Select multiple layers before duplicating the selection',
            onSelect: () => duplicateActiveLayer(),
          },
          { label: 'Delete Layer', sideEffect: 'destructive', disabled: !hasActiveLayer, onSelect: openDeleteLayerDialog },
          {
            commandId: 'editor.layer.delete-selected-layers',
            label: 'Delete Selected Layers',
            sideEffect: 'destructive',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: 'Select multiple layers before deleting the selection',
            onSelect: openDeleteSelectedLayersDialog,
          },
          { label: 'Rename Layer…', opensDialog: true, disabled: !hasActiveLayer, onSelect: openRenameLayerDialog },
          // Layer visibility is document state: these run through
          // runDocumentCommand, land on the undo stack, and change what exports.
          // Inference read the leading Show/Hide as a View-menu camera verb and
          // reported them to agents as 'view' — i.e. as changing nothing.
          {
            commandId: 'editor.layer.toggle-layer',
            label: activeLayer?.visible === false ? 'Show Layer' : 'Hide Layer',
            sideEffect: 'reversible-edit',
            disabled: !hasActiveLayer,
            onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible, false),
          },
          {
            commandId: 'editor.layer.toggle-selected-layers',
            label: activeLayer?.visible === false ? 'Show Selected Layers' : 'Hide Selected Layers',
            sideEffect: 'reversible-edit',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: 'Select multiple layers before changing selection visibility',
            onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible),
          },
          { commandId: 'editor.layer.toggle-only-this-layer', label: 'Show Only This Layer', sideEffect: 'reversible-edit', disabled: !hasActiveLayer, onSelect: () => activeLayer && isolateLayerVisibility(activeLayer.id) },
          { commandId: 'editor.layer.toggle-all-layers', label: 'Show All Layers', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: showAllLayers },
          {
            commandId: 'editor.layer.toggle-layer-lock',
            label: activeLayer?.locked ? 'Unlock Layer' : 'Lock Layer',
            disabled: !hasActiveLayer,
            onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked, false),
          },
          {
            commandId: 'editor.layer.toggle-selected-layer-locks',
            label: activeLayer?.locked ? 'Unlock Selected Layers' : 'Lock Selected Layers',
            disabled: selectedLayerIds.length <= 1,
            disabledReason: 'Select multiple layers before changing selection locks',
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
            sideEffect: 'destructive',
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
          {
            commandId: 'editor.layer.merge-exposure-fusion',
            label: exposureFusionMeta.label,
            sideEffect: 'reversible-edit',
            disabled: exposureFusionMeta.disabled,
            disabledReason: exposureFusionMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('exposure-fusion'),
          },
          {
            commandId: 'editor.layer.focus-stack',
            label: focusStackMeta.label,
            sideEffect: 'reversible-edit',
            disabled: focusStackMeta.disabled,
            disabledReason: focusStackMeta.disabledReason,
            onSelect: () => void actions?.runMultiLayerMerge('focus-stack'),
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
              // 'Fit ...' scales the layer here rather than moving the camera,
              // so these are document mutations, not View-menu zoom commands.
              {
                label: 'Fit Layer to Canvas',
                sideEffect: 'reversible-edit',
                disabled: !canFitPixelLayer,
                disabledReason: paletteDisabledReason('Layer', 'Fit Layer to Canvas'),
                onSelect: () => activeLayer && fitLayerToBounds(activeLayer.id),
              },
              {
                label: 'Fit Layer to Selection',
                sideEffect: 'reversible-edit',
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
                sideEffect: 'destructive',
                disabled: !canFitPixelLayer,
                disabledReason: paletteDisabledReason('Layer', 'Crop Layer to Canvas'),
                onSelect: () => activeLayer && cropLayerToBounds(activeLayer.id),
              },
              {
                label: 'Crop Layer to Selection',
                sideEffect: 'destructive',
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
              // Resizes the text layer — a document mutation, despite the
              // 'Fit' prefix the View menu uses for camera framing.
              { label: 'Fit Text to Canvas', sideEffect: 'reversible-edit', disabled: !canFitText, onSelect: () => activeLayer && fitTextLayerToBounds(activeLayer.id) },
              { label: 'Fit Text to Selection', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, onSelect: () => activeLayer && fitTextLayerToBounds(activeLayer.id, 'selection') },
              { label: 'Fit Text to Canvas Width', sideEffect: 'reversible-edit', disabled: !canFitText, onSelect: () => activeLayer && fitTextLayerToWidth(activeLayer.id) },
              { label: 'Fit Text to Selection Width', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, onSelect: () => activeLayer && fitTextLayerToWidth(activeLayer.id, 'selection') },
              { label: '-' },
              { label: 'Text to Selection', disabled: !canTextToSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id) },
              { label: 'Add Text to Selection', disabled: !canTextToSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'add') },
              { label: 'Subtract Text from Selection', disabled: !canCombineTextWithSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'subtract') },
              { label: 'Intersect Text with Selection', disabled: !canCombineTextWithSelection, onSelect: () => activeLayer && textLayerToSelection(activeLayer.id, 'intersect') },
              { label: '-' },
              { label: 'Rasterize Text Layer', sideEffect: 'destructive', disabled: !canRasterizeText, onSelect: () => activeLayer && rasterizeTextLayer(activeLayer.id) },
            ],
          },
          {
            label: 'Smart Object',
            children: [
              {
                label: 'Convert to Smart Object',
                sideEffect: 'reversible-edit',
                disabled: !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked
                  || Boolean(activeLayer.smartObject) || Boolean(activeLayer.text) || Boolean(activeLayer.vector),
                disabledReason: !activeLayer
                  ? 'Select a layer first.'
                  : activeLayer.smartObject
                    ? 'This layer is already a Smart Object.'
                    : activeLayer.text || activeLayer.vector
                      ? 'Text and shape layers already re-draw from their own contents.'
                      : activeLayer.type !== 'raster'
                        ? 'Only raster layers can become Smart Objects.'
                        : activeLayer.locked ? 'This layer is locked.' : undefined,
                onSelect: () => activeLayer && convertToSmartObject(activeLayer.id),
              },
              {
                label: 'Edit Contents',
                sideEffect: 'external',
                disabled: !activeLayer?.smartObject || activeLayer.locked,
                disabledReason: !activeLayer?.smartObject
                  ? 'The selected layer is not a Smart Object.'
                  : activeLayer.locked ? 'This layer is locked.' : undefined,
                onSelect: () => actions?.editSmartObjectContents(),
              },
              {
                label: 'Commit Contents',
                sideEffect: 'reversible-edit',
                disabled: !editingSmartObjectContents,
                disabledReason: editingSmartObjectContents
                  ? undefined
                  : 'This tab is not editing Smart Object contents.',
                onSelect: () => actions?.commitSmartObjectContents(),
              },
              {
                // Undo restores the marker and the pixels never changed, so this is reversible.
                label: 'Rasterize Smart Object',
                sideEffect: 'reversible-edit',
                disabled: !activeLayer?.smartObject || activeLayer.locked,
                disabledReason: !activeLayer?.smartObject
                  ? 'The selected layer is not a Smart Object.'
                  : activeLayer.locked ? 'This layer is locked.' : undefined,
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
                disabledReason: vectorPathToSelectionDisabledReason(activeLayer) ?? undefined,
                onSelect: () => activeLayer && vectorLayerToSelection(activeLayer.id),
              },
              {
                // Undo restores the sidecar, so this is reversible rather than
                // destructive — the classification is declared here, not inferred.
                label: 'Rasterize Vector Layer',
                sideEffect: 'reversible-edit',
                disabled: !canRasterizeVector,
                disabledReason: rasterizeVectorLayerDisabledReason(activeLayer) ?? undefined,
                onSelect: () => activeLayer && rasterizeVectorLayer(activeLayer.id),
              },
            ],
          },
          {
            label: 'Handoff',
            children: [
              { label: 'Copy Layer Stack Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: 'Open or create a document before copying layer stack summary', onSelect: copyLayerStackSummary },
              {
                label: 'Copy Layer Position CSS',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: 'Select a layer before copying layer CSS',
                onSelect: () => copyActiveLayerHandoff('css'),
              },
              {
                label: 'Copy Layer Position HTML',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: 'Select a layer before copying layer HTML',
                onSelect: () => copyActiveLayerHandoff('html'),
              },
              {
                label: 'Copy Layer Position HTML and CSS',
                sideEffect: 'external',
                disabled: !hasActiveLayer,
                disabledReason: 'Select a layer before copying layer HTML and CSS',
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
          {
            label: 'Groups',
            children: [
              { label: 'Group Layer', disabled: !hasActiveLayer, onSelect: () => groupActiveLayer(false) },
              {
                commandId: 'editor.layer.group-selected-layers',
                label: 'Group Selected Layers',
                shortcut: SHORTCUTS.groupLayer,
                disabled: selectedLayerIds.length <= 1,
                disabledReason: 'Select multiple layers before grouping the selection',
                onSelect: () => groupActiveLayer(),
              },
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
              { label: 'Mask to Selection', disabled: !activeLayer?.hasMask, onSelect: selectFromActiveLayerMask },
              { label: '-' },
              {
                commandId: 'editor.layer.toggle-layer-mask',
                label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
                disabled: !activeLayer?.hasMask,
                onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
              },
              { label: 'Apply Layer Mask', sideEffect: 'destructive', disabled: !canApplyMask, onSelect: openApplyLayerMaskDialog },
              { label: 'Delete Layer Mask', sideEffect: 'destructive', disabled: !activeLayer?.hasMask, onSelect: openDeleteLayerMaskDialog },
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
          { label: 'Luminosity', disabled: activeLayer?.type !== 'raster', onSelect: selectLuminosity },
          {
            label: 'Color Range…',
            // Declared rather than inferred: the id keys this command's
            // automation parameters schema, and slug('Color Range…') already
            // produces exactly this, so the pinned catalog row does not move.
            commandId: 'editor.select.color-range',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before selecting a color range',
            onSelect: colorRangeCommand,
          },
          { label: '-' },
          {
            commandId: 'editor.select.subject',
            label: 'Subject',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before selecting a subject',
            onSelect: () => actions?.openLocalSegmentationSelection('subject'),
          },
          {
            commandId: 'editor.select.background',
            label: 'Background',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before selecting a background',
            onSelect: () => actions?.openLocalSegmentationSelection('background'),
          },
          {
            commandId: 'editor.select.sky',
            label: 'Sky',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before selecting a sky',
            onSelect: () => actions?.openLocalSegmentationSelection('sky-estimate'),
          },
          { label: '-' },
          { label: 'Feather…', opensDialog: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('feather') },
          { label: 'Grow…', opensDialog: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('grow') },
          { label: 'Shrink…', opensDialog: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('shrink') },
          { label: 'Border…', opensDialog: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('border') },
          { label: '-' },
          {
            label: 'Alpha to Selection',
            commandId: 'editor.select.alpha-to-selection',
            disabled: activeLayer?.type !== 'raster',
            disabledReason: !hasDocument
              ? 'Open or create a document before selecting layer alpha'
              : 'Select a pixel layer before selecting its alpha',
            // The store reports why it could not build a selection; without this
            // an empty layer or a torn-down compositor would look like a menu
            // item that simply does nothing.
            onSelect: () => {
              const result = useEditorStore.getState().alphaToSelection();

              if (result === 'empty') {
                actions?.showToast('The active layer has no opaque pixels to select.', 'info');
              } else if (result !== 'applied') {
                actions?.showToast('Alpha to Selection is unavailable for this layer.', 'error');
              }
            },
          },
          {
            label: 'Toggle Quick Mask',
            // Declared rather than inferred: a toggle's pinned id must never
            // re-key when its label changes (slug inference happens to produce
            // exactly this string today).
            commandId: 'editor.select.toggle-quick-mask',
            shortcut: SHORTCUTS.quickMask,
            checked: quickMaskActive,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before toggling the quick mask',
            onSelect: () => useEditorStore.getState().toggleQuickMask(),
          },
          { label: '-' },
          // 'reversible-edit' is DECLARED, not inferred: the title inference rule
          // matches /\bsave\b/ and would class these as 'external', which is
          // wrong — a stored selection never leaves the device. It lives beside
          // the document in memory and, once saved, inside the .gimpshop archive.
          // Declaring the honest class here is what keeps the confirmation ladder
          // meaningful instead of noisy.
          {
            label: 'Save Selection…',
            commandId: 'editor.select.save-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasSelection,
            disabledReason: !hasDocument
              ? 'Open or create a document before saving a selection'
              : 'Make a selection before saving it',
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('save'),
          },
          {
            label: 'Load Selection…',
            commandId: 'editor.select.load-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before loading a stored selection',
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('load'),
          },
          // Destroys the stored bytes with no undo entry (stored selections sit
          // beside History, not inside it), so this one really is 'destructive'.
          {
            label: 'Delete Saved Selection…',
            commandId: 'editor.select.delete-saved-selection',
            sideEffect: 'destructive',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before deleting a stored selection',
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('delete'),
          },
        ],
      },
      {
        label: 'Filter',
        items: opItemsForCategories(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']),
      },
      {
        label: 'View',
        items: [
          // Read the live zoom at click time rather than closing over it: the
          // menu literal is memoized below, and a stale closure would step from
          // whatever zoom the menu was last built at.
          { label: 'Zoom In', shortcut: SHORTCUTS.zoomIn, disabled: !hasDocument, onSelect: () => { const state = useEditorStore.getState(); state.zoomTo(nextZoomPercent(state.viewport.zoom, 'in') / 100); } },
          { label: 'Zoom Out', shortcut: SHORTCUTS.zoomOut, disabled: !hasDocument, onSelect: () => { const state = useEditorStore.getState(); state.zoomTo(nextZoomPercent(state.viewport.zoom, 'out') / 100); } },
          { label: 'Fit on Screen', shortcut: SHORTCUTS.fit, disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
          { label: 'Actual Size', shortcut: SHORTCUTS.actualSize, disabled: !hasDocument, onSelect: () => actions?.actualSize() },
          { label: 'Copy Navigator View Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: 'Open or create a document before copying Navigator view summary', onSelect: copyNavigatorViewSummary },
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
          { commandId: 'editor.view.toggle-rulers', label: showRulers ? 'Hide Rulers' : 'Show Rulers', shortcut: SHORTCUTS.showRulers, onSelect: toggleRulers },
          { commandId: 'editor.view.toggle-guides', label: showGuides ? 'Hide Guides' : 'Show Guides', shortcut: SHORTCUTS.showGuides, disabled: !hasDocument, onSelect: toggleGuides },
          {
            commandId: 'editor.view.add-annotation',
            humanOnly: true,
            label: 'Add Annotation',
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before adding an annotation',
            onSelect: () => actions?.beginAnnotationPlacement(),
          },
          {
            commandId: 'editor.view.inspect-pixel-provenance',
            humanOnly: true,
            label: 'Inspect Pixel Provenance…',
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before inspecting pixel provenance',
            onSelect: () => actions?.beginPixelProvenanceInspection(),
          },
          {
            commandId: 'editor.view.toggle-annotations',
            humanOnly: true,
            label: showAnnotations ? 'Hide Annotations' : 'Show Annotations',
            disabled: !hasDocument,
            disabledReason: 'Open or create a document before showing annotations',
            onSelect: toggleAnnotations,
          },
          { commandId: 'editor.view.toggle-snap-to-guides', label: snapToGuides ? 'Disable Snap to Guides' : 'Enable Snap to Guides', disabled: !hasDocument, onSelect: toggleGuideSnapping },
          { label: 'New Guide…', opensDialog: true, disabled: !hasDocument, onSelect: openNewGuideDialog },
          {
            label: 'Clear Guides',
            disabled: !document || document.guides.length === 0,
            disabledReason: !document ? 'Open or create a document first' : 'Add a guide before clearing guides',
            onSelect: clearGuides,
          },
          { commandId: 'editor.view.toggle-pixel-grid', label: showPixelGrid ? 'Hide Pixel Grid' : 'Show Pixel Grid', shortcut: SHORTCUTS.showPixelGrid, disabled: !hasDocument, onSelect: togglePixelGrid },
          {
            commandAliasTitle: 'Compare Effects',
            commandId: 'editor.view.toggle-before-after-compare',
            label: compareEffectsEnabled ? 'Hide Before/After Effects' : 'Show Before/After Effects',
            shortcut: SHORTCUTS.compareEffects,
            disabled: effectComparisonMeta.disabled,
            disabledReason: effectComparisonMeta.disabledReason ?? undefined,
            onSelect: toggleCompareEffects,
          },
          { commandId: 'editor.view.toggle-panels', label: showPanels ? 'Hide Panels' : 'Show Panels', onSelect: togglePanels },
          { commandId: 'editor.view.toggle-performance-hud', label: showPerfHud ? 'Hide Performance HUD' : 'Show Performance HUD', onSelect: togglePerfHud },
          { commandId: 'editor.view.toggle-zen-mode', label: zenMode ? 'Exit Zen Mode' : 'Zen Mode', shortcut: SHORTCUTS.zenMode, onSelect: () => useEditorStore.getState().toggleZenMode() },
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
            commandId: 'editor.view.toggle-theme',
            label: resolveThemeMode(appearance.theme) === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
            onSelect: () => useEditorStore.getState().toggleAppearanceTheme(),
          },
        ],
      },
      {
        label: 'Window',
        items: [
          {
            commandId: 'editor.window.project-hub',
            label: 'Project Hub',
            shortcut: SHORTCUTS.projectHub,
            onSelect: () => openProjectHub(),
          },
          creativeStudioItem(),
          { label: '-' },
          {
            label: 'Panels',
            children: [
              panelItem('layers'),
              panelItem('properties'),
              panelItem('history'),
              panelItem('color'),
              ...(__AGENT_RUNS__ ? [agentRunItem()] : []),
              automationPanelItem(),
              panelItem('scopes'),
              panelItem('navigator'),
              panelItem('channels'),
              panelItem('project'),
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
          { label: 'Copy Workspace Summary', sideEffect: 'external', onSelect: copyWorkspaceSummary },
          { label: '-' },
          // Declared 'destructive': unlike the incremental panel toggles above
          // (each trivially re-toggleable, so 'view'), this wholesale discards the
          // user's persisted workspace customization with no way back. Automation
          // gating now matches the confirm dialog the UI already shows.
          { label: 'Reset Workspace', sideEffect: 'destructive', disabled: !canResetWorkspace, onSelect: openResetWorkspaceDialog },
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

    return menus.map((menu) => ({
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
  }, [
    actions, activeEssentialPanel, activeGroup, activeLayer, activeLayerCanClip, activeLayerParentIsGroup,
    addAdjustmentLayer, addEffectToActiveLayer, addLayerMask, alignLayer, allPanelsCollapsed,
    allPanelsExpanded, appearance, applyAutoColor, applyAutoContrast, applyAutoLevels, applyAutoWhiteBalance,
    automationPanelCollapsed, automationPanelFocused, canAddEffect, canAddLayerMask,
    canAddLayerMaskFromSelection, canAlignLayer, canAlignLayerToSelection, canApplyMask, canCenterText,
    canCombineLayerBoundsWithSelection, canCombineTextWithSelection, canCopyText, canCutPixels,
    canFitPixelLayer, canFitPixelLayerToSelection, canFitText, canFitTextToSelection, canFitViewToActiveLayer,
    canFitViewToSelection, canLayerBoundsToSelection, canMatchColor, canMergeDown, canRasterizeText,
    canRasterizeVector, canResetWorkspace, canSetGroupNormal, canSetGroupPassThrough, canStampVisible,
    canTextToSelection, canVectorPathToSelection, centerLayer, centerTextLayer, changeExperienceMode,
    clearGuides, clearRecentColorsFromMenu, collapseAllGroupsMeta, collapsedPanels, compareEffectsEnabled,
    copyActiveLayerHandoff, copyActiveLayerStatus, copyActiveTextLayer, copyAutomationRecipePack,
    copyColorCssTokens, copyContrastSummary, copyDocumentStatus, copyEditorHandoffPack, copyHistorySummary,
    copyLastPickedColor, copyLayerStackSummary, copyLlmAutomationPrompt, copyNavigatorViewSummary,
    copyRecentColorCssTokens, copyRecentColors, copySavedPalette, copySavedPaletteCssTokens,
    copySelectionStatus, copySingleColorCssToken, copyWorkspaceSummary, cropLayerToBounds, document,
    downloadAutomationRecipePack, duplicateActiveLayer, effectComparisonMeta, essentialsFocusDock,
    expandAllGroupsMeta, experienceMode, exposureFusionMeta, fillLayerToBounds, fitLayerToBounds,
    fitTextLayerToBounds, fitTextLayerToWidth, fitViewToActiveLayer, fitViewToSelection, flipDocument,
    flipLayer, focusStackMeta, groupActiveLayer, hasActiveLayer, hasDocument, hasRasterBelow, hasSelection,
    history, invertSelection, isolateLayerVisibility, lastPickDisabledReason, lastPickedColor,
    layerBoundsToSelection, mergeDownMeta, moveActiveLayer, moveActiveLayerToBoundary,
    colorRangeCommand, openAgentRunWorkspace, openApplyLayerMaskDialog, openAutomationPanel, openCropToSelectionDialog,
    openDeleteLayerDialog, openDeleteLayerMaskDialog, openDeleteSelectedLayersDialog, openDuplicateLayerDialog,
    openExportDialog, openFlattenImageDialog, openMergeDownDialog, openNewDialog, openNewGroupDialog, openPhotoAction,
    openNewGuideDialog, openNewLayerDialog, openRenameLayerDialog, openResetWorkspaceDialog,
    openSampleTourCommand, openSaveAsDialog, openSelectionAdjustDialog, openTextLayerDialog, pasteSavedPalette,
    quickMaskActive,
    convertToSmartObject, editingSmartObjectContents, rasterizeSmartObject,
    rasterizeTextLayer, rasterizeVectorLayer, recentColors, redo, redoLabel, resetLayerTransform,
    rotateDocument, rotateLayerByDegrees, sampleTourItems, saveContrastPair, saveLastPickedColor,
    saveRecentColors, savedColors, selectAll, selectFromActiveLayerMask, selectLuminosity, selectNone, selectedLayerIds,
    sendLastPickedColorToOppositeSwatch, setAboutDialogOpen, setActiveTool, setAdjustmentScope,
    setAllGroupsCollapsed, setAllPanelsCollapsed, setCanvasDialogOpen, setCasDialogOpen,
    setClearHistoryDialogOpen, setCommandPaletteOpen, setLayerBlendMode, setLayerClipToBelow,
    setLayerColorLabel, setLayerLocked, setLayerVisibility, setPreferencesDialogOpen, setReadableBackground,
    setReadableForeground, setRecentDialogOpen, setScaleDialogOpen, setShortcutsDialogOpen, showAllLayers,
    showAnnotations, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapLayerToAnchor, snapToGuides,
    sortSavedPalette, stampVisibleMeta, textLayerToSelection, toggleCompareEffects, toggleGuideSnapping,
    toggleAnnotations, toggleGuides, toggleLayerMaskEnabled, togglePanel, togglePanels, togglePerfHud, togglePixelGrid,
    toggleRulers, undo, undoLabel, ungroupLayer, vectorLayerToSelection, visiblePanelIds, windowMenuTriggerRef, zenMode,
  ]);

  // In hub mode only File and Help stay visible — the other menus are
  // document-scoped and would re-assert editor framing on the PM-first landing
  // surface. The File menu is further trimmed to its four library-relevant items
  // (New…, Open…, Open Recent…, Open Folder…); Close Document, the Save/Export
  // group, Quick Export, Export for Web, and Place as Layer all drop out.
  // The full command list remains registered while the Hub is open so search,
  // shortcuts, and automation can describe the product consistently. The
  // palette applies the same surface boundary below: only visible File/Help
  // actions remain executable, and every obscured editor command explains why.
  const visibleMenus = useMemo(() => (hubOpen
    ? menusWithDisabledReasons
        .filter((menu) => menu.label === 'File' || menu.label === 'Help')
        .map((menu) => (
          menu.label === 'File'
            ? { ...menu, items: menu.items.filter((item) => isHubFileMenuCommandTitle(menuCommandTitle(item))) }
            : menu
        ))
    : menusWithDisabledReasons), [hubOpen, menusWithDisabledReasons]);

  // ~330 commands, every one a fresh object with derived automation metadata.
  // Keyed on the memoized menu tree plus the four preset lists and the
  // eligibility flags the non-menu commands read.
  const paletteCommands = useMemo(() => {
    const paletteCommands: PaletteCommand[] = [];

    for (const menu of menusWithDisabledReasons) {
      forEachDropdownLeaf(menu.items, (item) => {
        const onSelect = item.onSelect;

        if (item.label === '-' || !onSelect) {
          return;
        }

        const title = menuCommandTitle(item);

        const automation = item.humanOnly ? undefined : editorCommandAutomationMeta(menu.label, title, {
          id: item.commandId,
          requiresInput: menuItemRequiresInput(item.opensDialog, title, visibleDialogCommandTitles),
          // Declared at the definition site above when the command is destructive
          // or externally visible; undeclared items fall back to title inference.
          ...(item.sideEffect ? { sideEffect: item.sideEffect } : {}),
        });

        paletteCommands.push({
          ...(automation ? { automation } : {}),
          ...(item.humanOnly ? { humanOnly: true } : {}),
          id: automation?.id ?? item.commandId ?? `human:${menu.label}:${title}`,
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

    return paletteCommands;
  }, [
    applyLayerStylePreset, applyPreset, applyTextStylePreset, canApplyLayerStylePreset, canApplyLookPreset,
    canApplyTextStylePreset, customLayerStylePresets, customPresets, customTextStylePresets,
    menusWithDisabledReasons, setActiveTool, updateToolOptions,
  ]);

  const hubScopedPaletteCommands = useMemo(() => (hubOpen
    ? paletteCommands.map((command) => {
        const availability = hubPaletteCommandAvailability(command, true);

        return availability.enabled === command.enabled
          && availability.disabledReason === command.disabledReason
          ? command
          : { ...command, ...availability };
      })
    : paletteCommands), [hubOpen, paletteCommands]);
  // Annotation placement and visibility deliberately stay out of the
  // agent-facing catalog. They remain in this palette list for the operator.
  const agentSafePaletteCommands = useMemo(
    () => hubScopedPaletteCommands.filter((command) => !command.humanOnly),
    [hubScopedPaletteCommands],
  );

  // Also memoized: it scans the whole ~330-command list, and a fresh array
  // every render would make the suggestion strip re-render for nothing.
  const contextualSuggestions = useMemo(() => (experienceMode === 'essentials'
    ? resolveContextualCommands({
        activeLayerLocked: activeLayer?.locked ?? false,
        activeLayerType: activeLayer?.text ? 'text' : (activeLayer?.type ?? null),
        dirty,
        hasDocument,
        hasSelection,
        isFreshBlankCanvas: documentStartContext === 'blank-canvas',
      }, hubScopedPaletteCommands)
    : []), [activeLayer, dirty, documentStartContext, experienceMode, hasDocument, hasSelection, hubScopedPaletteCommands]);
  const contextualActionBarVisible = contextualActionBarVisibilityMeta({
    activeTool,
    commandCenterOpen: commandPaletteOpen,
    experienceMode,
    hasDocument,
    suggestionCount: contextualSuggestions.length,
    zenMode,
  }).visible;
  // Below the panel-dock breakpoint the dock is a slide-over sheet, so it no
  // longer reserves inline width — reserving panelWidth here would push the
  // suggestion strip off ~300px of phantom space at narrow widths.
  const contextualActionBarPanelOffset = showPanels && !narrowWorkspace ? panelWidth + 16 : 12;

  const runContextualAction = (suggestion: (typeof contextualSuggestions)[number]) => {
    runContextualActionBarSuggestion(suggestion);
  };

  // Registers the *full* hub-scoped list (see the surface-boundary comment
  // above): in hub mode every editor command stays discoverable and only the
  // visible File/Help actions stay executable. The declared scope travels with
  // the registration so automation can report which surface it is describing
  // without changing what is registered or enabled. Release is token-keyed, so
  // an unmount that lands after another registration still retires only its own
  // entry.
  useLayoutEffect(() => {
    const registration = commandRegistry.registerCommands(agentSafePaletteCommands, {
      surfaceScope: hubOpen ? 'project-hub' : 'editor',
    });

    return () => registration.release();
  }, [agentSafePaletteCommands, commandRegistry, hubOpen]);

  const paletteLauncher = commandPaletteLauncherMeta(hubScopedPaletteCommands.length, SHORTCUTS.commandPalette, experienceMode);
  const experienceToggle = experienceModeToggleMeta(experienceMode);
  const topbarStatus = documentTopbarStatusMeta(document, dirty, savedProjectName, zoom, savedProjectDestination);
  const handoffLauncher = editorHandoffLauncherMeta(hasDocument);

  const submitNewDocument = () => {
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = async (
    targets: ExportDownloadTarget[],
    scope: ExportScope,
    metadata: ExportMetadata | undefined,
    bitDepth: 8 | 16,
  ) => {
    if (!actions) {
      throw new Error('The canvas export engine is still starting. Try again in a moment.');
    }

    const background = (exportFormat === 'jpeg' || exportFormat === 'bmp') && exportBackground === 'transparent'
      ? 'white'
      : exportBackground;

    for (const target of targets) {
      await actions.exportCompositeWithMetadata({
        background,
        bitDepth,
        fileName: target.fileName,
        format: exportFormat,
        ...(metadata ? { metadata } : {}),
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
      {commandPaletteOpen ? (
        <CommandPaletteLoadBoundary onFailure={handleCommandPaletteLoadFailure}>
          <Suspense fallback={<p aria-live="polite" className="sr-only" role="status">Opening command palette…</p>}>
            <CommandPalette
              commands={hubScopedPaletteCommands}
              contextualSuggestions={contextualSuggestions}
              experienceMode={experienceMode}
              hasDocument={hasDocument}
              isFreshBlankCanvas={documentStartContext === 'blank-canvas'}
              onOpenChange={setCommandPaletteOpen}
              onReturnFocus={focusCommandPaletteLauncher}
              open
            />
          </Suspense>
        </CommandPaletteLoadBoundary>
      ) : null}
      {commandPaletteLoadFailed ? <CommandPaletteLoadFailureNotice onReload={reloadAfterCommandPaletteLoadFailure} /> : null}
      {contextualActionBarPortal && contextualActionBarVisible
        ? createPortal(
            <ContextualActionBar
              collapsed={contextualActionBarCollapsed}
              commandCount={hubScopedPaletteCommands.length}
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
        <button
          aria-disabled={hubOpen}
          aria-label="Open the Project Hub"
          className="focus-ring flex h-full w-11 shrink-0 items-center justify-center border-r border-border px-2 transition-colors duration-150 ease-pro hover:bg-hover aria-disabled:pointer-events-none aria-disabled:cursor-default xl:w-[172px] xl:justify-start xl:gap-2 xl:px-3"
          onClick={() => {
            if (hubOpen) {
              return;
            }
            openProjectHub();
          }}
          type="button"
        >
          <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="hidden min-w-0 leading-none xl:block">
            <div className="truncate text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
          </div>
        </button>
        <nav
          aria-label="Application menus"
          className="flex h-full min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleMenus.map((menu) => (
            <Dropdown
              items={menu.items}
              key={menu.label}
              trigger={
                <button
                  className="focus-ring h-7 rounded px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
                  ref={menu.label === 'Window' ? windowMenuTriggerRef : undefined}
                  type="button"
                >
                  {menu.label}
                </button>
              }
            />
          ))}
        </nav>
        <div className="ml-auto flex h-full shrink-0 items-center">
          {!hubOpen ? <button aria-label="Open Creative Studio" className="focus-ring hidden min-h-11 px-3 text-[12px] text-secondary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 lg:inline-flex" disabled={!hasDocument} onClick={(event) => openCreativeStudio(event.currentTarget)} type="button">Creative Studio</button> : null}
          {LocalAgentRunShortcut && !hubOpen ? (
            <Suspense fallback={null}>
              <LocalAgentRunShortcut onOpen={openAgentRunWorkspace} />
            </Suspense>
          ) : null}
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
                  ? 'border-accent-muted bg-accent-surface text-accent-hover'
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
          {/* Hidden in hub mode: the chip narrates the ACTIVE document ("No
              document" / "title @ zoom"), which is editor framing — the hub's
              Continue strip already communicates open tabs. */}
          {hubOpen ? null : (
            <Tooltip content={topbarStatus.tooltip} side="bottom">
              <div
                aria-label={topbarStatus.ariaLabel}
                className="numeric hidden h-full max-w-[220px] items-center truncate border-l border-border px-3 text-[11px] text-muted md:flex"
              >
                <span aria-hidden="true" className="truncate">{topbarStatus.label}</span>
                <span className="sr-only">{topbarStatus.ariaLabel}</span>
              </div>
            </Tooltip>
          )}
        </div>
      </header>

      {/* IMP19 Lane F — the twelve MenuBar dialogs resolve from the lazy
          `menuBarDialogs` chunk. The group mounts on first open (any open
          flag, or the store-driven saved-selection mode) and then stays
          mounted via the `menuDialogsMounted` latch. */}
      {menuDialogsVisible ? (
        <Suspense fallback={null}>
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
              duplicateActiveLayer({ name: duplicateLayerName }, false);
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
          <PhotoActionDialog
            label={photoAction?.label ?? ''}
            method={photoAction?.method ?? ''}
            onOpenChange={(next) => { if (!next) setPhotoAction(null); }}
            onSubmit={submitPhotoAction}
            onValuesChange={setPhotoActionValues}
            open={photoAction !== null}
            values={photoActionValues}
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
          <ColorRangeDialog
            documentHeight={document?.height ?? null}
            documentWidth={document?.width ?? null}
            onOpenChange={setColorRangeDialogOpen}
            onSettingsChange={updateColorRangeSettings}
            onSubmit={submitColorRange}
            open={colorRangeDialogOpen}
            previewBounds={colorRangePreviewBounds}
            settings={colorRangeSettings}
          />
          <SavedSelectionDialog />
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
          <RecentFilesDialog
            entries={recentFiles}
            onClear={openClearRecentDialog}
            onOpenChange={setRecentDialogOpen}
            onOpenFile={async (file) => {
              setRecentDialogOpen(false);

              if (!actions) {
                return;
              }

              if (!actions.canAddDocumentTab) {
                actions.showToast('Document tab limit reached — close a tab before opening another.', 'error');
                return;
              }

              await actions.openFileByMode(file, 'open');
            }}
            onPickFile={() => {
              setRecentDialogOpen(false);
              void actions?.openFilePicker();
            }}
            open={recentDialogOpen}
          />
        </Suspense>
      ) : null}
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
              setDeleteLayerUsesSelection(false);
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
      {exportDialogMounted ? (
        <Suspense fallback={null}>
          <ExportDialog
            activeLayerExportable={Boolean(activeLayer && activeLayer.type !== 'adjustment')}
            activeLayerName={activeLayer?.name ?? null}
            documentDpi={document?.dpi ?? null}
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
        </Suspense>
      ) : null}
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
            className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white"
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
                      ? 'border-accent bg-accent-surface text-primary'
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
          <div className="numeric mt-1 text-[10px] text-muted">
            v{__APP_VERSION__} · build {__BUILD_SHA__}
          </div>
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
