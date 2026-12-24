import type { RefObject } from 'react';
import { openCreativeStudio } from '@/lib/automation/studio/creativeStudioLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { dispatchAutomationPanelCommand, essentialPanelDockPanelLabel, isEssentialPanelDockPanelId } from '@/lib/shell/panelDock';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useEditorStore, type EditorState, type PanelId } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { OPEN_DOCUMENTS_COPY } from '@/ui/layout/openDocumentsCopy';
import { PANEL_NAVIGATION_COPY, panelNavigationLabel } from '@/ui/layout/panelNavigationCopy';
import type { usePanelNavigation } from '@/ui/layout/usePanelNavigation';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Adjust',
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

export interface WindowMenuContext extends Pick<EditorState,
  'activeEssentialPanel' | 'collapsedPanels' | 'experienceMode' | 'setAllPanelsCollapsed' | 'showPanels' | 'togglePanel'
> {
  actions: CanvasActions | null;
  allPanelsCollapsed: boolean;
  allPanelsExpanded: boolean;
  allPanelsItem: DropdownItem;
  automationPanelCollapsed: boolean;
  automationPanelFocused: boolean;
  canResetWorkspace: boolean;
  copyWorkspaceSummary: () => void;
  essentialsFocusDock: boolean;
  goToPanel: ReturnType<typeof usePanelNavigation>;
  hasCustomProSplit: boolean;
  hasDocument: boolean;
  legacyRunActive: boolean;
  openAgentRunWorkspace: () => void;
  openAutomationPanel: (focus: boolean) => void;
  openResetWorkspaceDialog: () => void;
  showOpenDocuments: () => void;
  /** The ref itself, read when Creative Studio is chosen; never its `current`. */
  windowMenuTriggerRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The Window menu's rows and the panel rows only it uses.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function windowMenu(context: WindowMenuContext): WorkspaceMenu {
  const {
    actions, activeEssentialPanel, allPanelsCollapsed, allPanelsExpanded, allPanelsItem, automationPanelCollapsed,
    automationPanelFocused, canResetWorkspace, collapsedPanels, copyWorkspaceSummary, essentialsFocusDock, experienceMode,
    goToPanel, hasCustomProSplit, hasDocument, legacyRunActive, openAgentRunWorkspace, openAutomationPanel,
    openResetWorkspaceDialog, setAllPanelsCollapsed, showOpenDocuments, showPanels, togglePanel, windowMenuTriggerRef,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  const openProPanel = (panel: PanelId, focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace on, for the ' + panelLabels[panel] + ' panel', 'success');
    }

    if (!state.showPanels) {
      state.togglePanels();
    }

    if (focus) {
      dispatchAutomationPanelCommand('hide');
      state.focusPanel(panel);
      state.requestPanelDockFocus(panel);
    } else if (state.collapsedPanels[panel]) {
      state.togglePanel(panel);
    }
  };

  const focusDockPanel = (panel: PanelId, moveDomFocus = false): void => {
    const state = useEditorStore.getState();

    if (!state.showPanels) {
      state.togglePanels();
    }

    if (state.experienceMode === 'pro') {
      dispatchAutomationPanelCommand('hide');
    }
    state.focusPanel(panel);
    if (moveDomFocus) {
      state.requestPanelDockFocus(panel);
    }
  };

  const automationPanelItem = (): DropdownItem => {
    if (experienceMode === 'essentials') {
      return {
        commandAliasTitle: 'Toggle Automation Panel',
        commandId: 'editor.window.toggle-automation-panel',
        commandTitle: 'Open Automation Panel in Pro Workspace',
        actionKey: 'panel:automation',
        label: 'Automation in Pro',
        onSelect: () => openAutomationPanel(false),
      };
    }

    return {
      commandAliasTitle: 'Toggle Automation Panel',
      commandId: 'editor.window.toggle-automation-panel',
      ...(automationPanelCollapsed ? { actionKey: 'panel:automation' } : {}),
      label: 'Automation',
      checked: !automationPanelCollapsed,
      standaloneToggle: true,
      onSelect: () => automationPanelCollapsed ? openAutomationPanel(false) : dispatchAutomationPanelCommand('hide'),
    };
  };

  const focusAutomationPanelItem = (): DropdownItem => ({
    commandAliasTitle: 'Focus Automation Panel',
    actionKey: 'panel:automation',
    commandId: 'editor.window.focus-automation-panel',
    managesFocusOnClose: __AGENT_RUNS__,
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
    commandAliasTitle: 'Agent Run',
    label: ASK_ENTRY_COPY.menu,
    shortcut: SHORTCUTS.ask,
    disabled: legacyRunActive,
    disabledReason: legacyRunActive ? ASK_ENTRY_COPY.legacyBusy : undefined,
    // The Agent sheet isolates every sibling branch with `inert`, this menu's
    // trigger included, and focuses its own root. Let it keep that focus.
    managesFocusOnClose: true,
    onSelect: openAgentRunWorkspace,
  });
  const creativeStudioItem = (): DropdownItem => ({
    commandId: 'editor.window.creative-studio',
    label: 'Creative Studio',
    disabled: !hasDocument,
    disabledReason: !hasDocument ? noDocumentReason : undefined,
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
        commandTitle: 'Open ' + panelLabels[panel] + ' Panel in Pro Workspace',
        actionKey: 'panel:' + panel,
        label: panelLabels[panel] + ' in Pro',
        onSelect: () => openProPanel(panel, false),
      };
    }

    if (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) {
      const label = essentialPanelDockPanelLabel(panel);

      return {
        commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        // One dock, one panel: a tick marks the one showing, and choosing it again just goes to it.
        checked: showPanels && activeEssentialPanel === panel,
        commandTitle: 'Open ' + label + ' Panel',
        actionKey: 'panel:' + panel,
        label,
        onSelect: () => focusDockPanel(panel),
      };
    }

    // The check means "visible now". The dock folds an open History while Color is open
    // (PanelDock's colorPriority, off under a saved divider); showing it closes Color.
    const folded = panel === 'history' && !collapsedPanels.history && !collapsedPanels.color && !hasCustomProSplit;
    const visible = showPanels && !collapsedPanels[panel] && !folded;
    return {
      commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
      commandId: 'editor.window.toggle-' + panel + '-panel',
      // Showing a hidden panel and going to it are one act; hiding it is another.
      ...(visible ? {} : { actionKey: 'panel:' + panel }),
      label: panelLabels[panel],
      checked: visible,
      standaloneToggle: true,
      onSelect: () => {
        if (visible) {
          togglePanel(panel);
          return;
        }
        openProPanel(panel, false);
        if (folded) togglePanel('color');
      },
    };
  };

  const setAllProPanelsCollapsed = (collapsed: boolean): void => {
    setAllPanelsCollapsed(collapsed);
    dispatchAutomationPanelCommand(collapsed ? 'hide' : 'show');
  };

  // Palette-only: the title (and command id) of the retired Focus Panel row,
  // so saved recipes and searches keep working; it runs Go to Panel.
  const focusPanelAlias = (panel: PanelId): DropdownItem => {
    const label = experienceMode === 'essentials' && proOnlyPanelIds.has(panel)
      ? panelLabels[panel] + ' Panel in Pro Workspace'
      : (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)
        ? essentialPanelDockPanelLabel(panel)
        : panelLabels[panel]) + ' Panel';

    return {
      commandAliasTitle: 'Focus ' + panelLabels[panel] + ' Panel',
      actionKey: 'panel:' + panel,
      commandId: 'editor.window.focus-' + panel + '-panel',
      label: 'Focus ' + label,
      managesFocusOnClose: true,
      onSelect: () => goToPanel(panel),
    };
  };

  const goToPanelItem = (panel: PanelId): DropdownItem => ({
    actionKey: 'panel:' + panel,
    commandId: 'editor.window.go-to-' + panel + '-panel',
    label: panelNavigationLabel(panel, experienceMode),
    sideEffect: 'view',
    managesFocusOnClose: true,
    onSelect: () => goToPanel(panel),
  });

  return {
    label: 'Window',
    items: [
      ...(__AGENT_RUNS__ ? [agentRunItem()] : []),
      {
        commandId: 'editor.window.project-hub',
        label: 'Project Hub',
        shortcut: SHORTCUTS.projectHub,
        onSelect: () => actions?.leaveEditorForProjectHub ? void actions.leaveEditorForProjectHub() : openProjectHub(),
      },
      {
        commandId: 'editor.window.open-documents',
        label: OPEN_DOCUMENTS_COPY.menuLabel,
        opensDialog: true,
        sideEffect: 'view',
        onSelect: showOpenDocuments,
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
          automationPanelItem(),
          panelItem('scopes'),
          panelItem('navigator'),
          panelItem('channels'),
          panelItem('project'),
        ],
      },
      {
        label: PANEL_NAVIGATION_COPY.submenu,
        children: panelIds.map(goToPanelItem),
      },
      { label: '-' },
      { ...allPanelsItem, menuOnly: true },
      {
        label: 'Collapse All Panels',
        disabled: essentialsFocusDock || allPanelsCollapsed,
        disabledReason: essentialsFocusDock ? menuCommandsCopy.essentialsFocusesOnePanel : undefined,
        onSelect: () => setAllProPanelsCollapsed(true),
      },
      {
        label: 'Expand All Panels',
        disabled: essentialsFocusDock || allPanelsExpanded,
        disabledReason: essentialsFocusDock ? menuCommandsCopy.essentialsFocusesOnePanel : undefined,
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
    // Go to Panel replaced the Focus Panel submenu; the old Focus commands
    // stay searchable and run the same Go to navigation.
    paletteOnly: [...panelIds.map(focusPanelAlias), focusAutomationPanelItem()],
  };
}
