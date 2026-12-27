import type { effectComparisonControlMeta } from '@/lib/effect/effectComparison';
import { resolveThemeMode } from '@/lib/platform/appearance';
import { APPEARANCE_CHOICES, APPEARANCE_COPY } from '@/lib/platform/appearanceCopy';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { stepViewportZoomAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { toggleTwoUp } from '@/state/twoUpStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { canvasCommandWithValues } from '@/ui/layout/menuBar/canvasCommandWithValues';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface ViewMenuContext extends Pick<EditorState,
  'appearance' | 'clearGuides' | 'compareEffectsEnabled' | 'experienceMode' | 'setAppearanceTheme' | 'showAnnotations' |
  'showGuides' | 'showPerfHud' | 'showPixelGrid' | 'showRulers' | 'snapToGuides' | 'toggleAnnotations' |
  'toggleCompareEffects' | 'toggleGuideSnapping' | 'toggleGuides' | 'togglePerfHud' | 'togglePixelGrid' | 'toggleRulers' |
  'zenMode'
> {
  actions: CanvasActions | null;
  allPanelsItem: DropdownItem;
  canFitViewToActiveLayer: boolean;
  canFitViewToSelection: boolean;
  changeExperienceMode: (mode: ExperienceMode) => void;
  copyNavigatorViewSummary: () => void;
  effectComparisonMeta: ReturnType<typeof effectComparisonControlMeta>;
  fitViewToActiveLayer: () => void;
  fitViewToSelection: () => void;
  hasDocument: boolean;
  hasGuides: boolean;
  openNewGuideDialog: () => void;
  twoUpOpen: boolean;
  twoUpPossible: boolean;
}

/**
 * The View menu's rows.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function viewMenu(context: ViewMenuContext): WorkspaceMenu {
  const {
    actions, allPanelsItem, appearance, canFitViewToActiveLayer, canFitViewToSelection, changeExperienceMode, clearGuides,
    compareEffectsEnabled, copyNavigatorViewSummary, effectComparisonMeta, experienceMode, fitViewToActiveLayer,
    fitViewToSelection, hasDocument, hasGuides, openNewGuideDialog, setAppearanceTheme, showAnnotations, showGuides,
    showPerfHud, showPixelGrid, showRulers, snapToGuides, toggleAnnotations, toggleCompareEffects, toggleGuides,
    toggleGuideSnapping, togglePerfHud, togglePixelGrid, toggleRulers, twoUpOpen, twoUpPossible, zenMode,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  return {
    label: 'View',
    items: [
      // Read the live zoom at click time rather than closing over it: the
      // menu literal is memoized below, and a stale closure would step from
      // whatever zoom the menu was last built at.
      { label: 'Zoom In', shortcut: SHORTCUTS.zoomIn, disabled: !hasDocument, onSelect: () => { stepViewportZoomAtCenter(useEditorStore.getState, 'in'); } },
      { label: 'Zoom Out', shortcut: SHORTCUTS.zoomOut, disabled: !hasDocument, onSelect: () => { stepViewportZoomAtCenter(useEditorStore.getState, 'out'); } },
      { label: 'Fit on Screen', shortcut: SHORTCUTS.fit, disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
      { label: 'Actual Size', shortcut: SHORTCUTS.actualSize, disabled: !hasDocument, onSelect: () => actions?.actualSize() },
      {
        label: 'Fit Selection',
        disabled: !canFitViewToSelection,
        disabledReason: !hasDocument ? noDocumentReason : 'Make a selection before fitting the view to it',
        onSelect: fitViewToSelection,
      },
      {
        label: 'Fit Active Layer',
        disabled: !canFitViewToActiveLayer,
        disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before fitting the view to it',
        onSelect: fitViewToActiveLayer,
      },
      { label: '-' },
      {
        commandAliasTitle: 'Compare Effects',
        commandId: 'editor.view.toggle-before-after-compare',
        label: 'Before and After',
        checked: compareEffectsEnabled,
        standaloneToggle: true,
        shortcut: SHORTCUTS.compareEffects,
        disabled: effectComparisonMeta.disabled,
        disabledReason: !hasDocument ? noDocumentReason : effectComparisonMeta.disabledReason ?? undefined,
        onSelect: toggleCompareEffects,
      },
      {
        commandId: 'editor.view.toggle-two-up',
        humanOnly: true,
        label: 'Two Up',
        checked: twoUpOpen,
        standaloneToggle: true,
        shortcut: SHORTCUTS.twoUp,
        disabled: !twoUpPossible,
        disabledReason: 'Open another photo to see two at once',
        onSelect: toggleTwoUp,
      },
      { commandId: 'editor.view.toggle-zen-mode', label: 'Zen Mode', checked: zenMode, standaloneToggle: true, shortcut: SHORTCUTS.zenMode, onSelect: () => useEditorStore.getState().toggleZenMode() },
      { label: '-' },
      { commandId: 'editor.view.toggle-rulers', label: 'Rulers', checked: showRulers, standaloneToggle: true, shortcut: SHORTCUTS.showRulers, onSelect: toggleRulers },
      { commandId: 'editor.view.toggle-pixel-grid', label: 'Pixel Grid', checked: showPixelGrid, standaloneToggle: true, shortcut: SHORTCUTS.showPixelGrid, disabled: !hasDocument, onSelect: togglePixelGrid },
      {
        label: 'Guides',
        children: [
          { commandId: 'editor.view.toggle-guides', label: 'Guides', checked: showGuides, standaloneToggle: true, shortcut: SHORTCUTS.showGuides, disabled: !hasDocument, onSelect: toggleGuides },
          { commandId: 'editor.view.toggle-snap-to-guides', label: 'Snap to Guides', checked: snapToGuides, standaloneToggle: true, disabled: !hasDocument, onSelect: toggleGuideSnapping },
          { label: 'New Guide…', opensDialog: true, disabled: !hasDocument, onSelect: canvasCommandWithValues('new-guide', actions, openNewGuideDialog) },
          {
            label: 'Clear Guides',
            disabled: !hasDocument || !hasGuides,
            disabledReason: !hasDocument ? noDocumentReason : 'Add a guide before clearing guides',
            onSelect: clearGuides,
          },
        ],
      },
      {
        commandId: 'editor.view.toggle-annotations',
        humanOnly: true,
        label: 'Annotations',
        checked: showAnnotations,
        standaloneToggle: true,
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: toggleAnnotations,
      },
      {
        commandId: 'editor.view.add-annotation',
        humanOnly: true,
        label: 'Add Annotation',
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: () => actions?.beginAnnotationPlacement(),
      },
      { label: '-' },
      {
        label: APPEARANCE_COPY.menu,
        children: APPEARANCE_CHOICES.map(({ value, label }) => ({
          actionKey: 'appearance:' + value,
          humanOnly: true,
          label,
          checked: appearance.theme === value,
          onSelect: () => setAppearanceTheme(value),
        })),
      },
      {
        label: 'Diagnostics',
        children: [
          { commandId: 'editor.view.toggle-performance-hud', label: 'Performance HUD', checked: showPerfHud, standaloneToggle: true, onSelect: togglePerfHud },
          {
            commandId: 'editor.view.inspect-pixel-provenance',
            humanOnly: true,
            label: 'Inspect Pixel Provenance',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.beginPixelProvenanceInspection(),
          },
          { label: 'Copy Navigator View Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyNavigatorViewSummary },
        ],
      },
    ],
    paletteOnly: [
      // Window shows this row; it registers here so its id, group and title stay the ones recipes store.
      allPanelsItem,
      // The bar's Essentials | Pro toggle and Preferences ▸ Workspace are the workspace controls.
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
      // Appearance above is the one theme control in the menu; this quick
      // flip stays for the palette and recipes.
      {
        actionKey: 'appearance:' + (resolveThemeMode(appearance.theme) === 'light' ? 'dark' : 'light'),
        commandId: 'editor.view.toggle-theme',
        label: resolveThemeMode(appearance.theme) === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
        onSelect: () => useEditorStore.getState().toggleAppearanceTheme(),
      },
    ],
  };
}
