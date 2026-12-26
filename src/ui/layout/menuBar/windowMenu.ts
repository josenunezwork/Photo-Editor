import type { RefObject } from 'react';
import { openCreativeStudio, useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import {
  AGENT_WORKSPACE_SHORT_MAX_HEIGHT, agentWorkspaceLeavesDockShown, agentWorkspaceSharedRowMaxWidth,
  TOOL_RAIL_WIDTH, useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import {
  dispatchAutomationPanelCommand, ESSENTIAL_PANEL_DOCK_PANEL_IDS, essentialPanelDockPanelLabel, isEssentialPanelDockPanelId,
  PANEL_DOCK_PANEL_IDS, PANEL_DOCK_PANEL_LABELS, PRO_ONLY_PANEL_DOCK_PANEL_IDS,
} from '@/lib/shell/panelDock';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { canShowTwoUp } from '@/state/twoUpStore';
import { useEditorStore, type EditorState, type PanelId } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { OPEN_DOCUMENTS_COPY } from '@/ui/layout/openDocumentsCopy';
import { PANEL_NAVIGATION_COPY, panelNavigationLabel } from '@/ui/layout/panelNavigationCopy';
import { stepPhoto } from '@/ui/layout/stepPhoto';
import type { usePanelNavigation } from '@/ui/layout/usePanelNavigation';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface WindowMenuContext extends Pick<EditorState,
  'activeEssentialPanel' | 'collapsedPanels' | 'experienceMode' | 'hiddenPanels' | 'hidePanel' | 'setAllPanelsCollapsed' | 'showPanels'
> {
  actions: CanvasActions | null;
  allPanelsCollapsed: boolean;
  allPanelsExpanded: boolean;
  allPanelsItem: DropdownItem;
  askLeavesDockShown: boolean;
  automationPanelFocused: boolean;
  canResetWorkspace: boolean;
  copyWorkspaceSummary: () => void;
  essentialsFocusDock: boolean;
  goToPanel: ReturnType<typeof usePanelNavigation>;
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
    actions, activeEssentialPanel, allPanelsCollapsed, allPanelsExpanded, allPanelsItem, askLeavesDockShown,
    automationPanelFocused, canResetWorkspace, collapsedPanels, copyWorkspaceSummary, essentialsFocusDock, experienceMode,
    goToPanel, hasDocument, hiddenPanels, hidePanel, legacyRunActive, openAgentRunWorkspace, openAutomationPanel,
    openResetWorkspaceDialog, setAllPanelsCollapsed, showOpenDocuments, showPanels, windowMenuTriggerRef,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;
  const dockVisible = showPanels && (!__AGENT_RUNS__ || askLeavesDockShown);

  const revealDockBesideAsk = (turnedPanelsOn = false): void => {
    const { hubOpen, zenMode } = useEditorStore.getState();
    if (!__AGENT_RUNS__ || hubOpen || zenMode) return;
    const ask = useAgentWorkspaceStore.getState();
    if (agentWorkspaceLeavesDockShown(ask)) return;
    // When Tab hid panels, AppShell published sharedRowAvailable: false until its next layout pass;
    // check whether the shared row fits now (48 px = ASK_PANEL_RAIL_WIDTH) so F6/F7 unfolds the dock beside Ask instead of hiding Ask.
    if (turnedPanelsOn && ask.open && ask.surface === 'ask' && !ask.sharedRowAvailable
      && typeof window !== 'undefined' && window.innerHeight > AGENT_WORKSPACE_SHORT_MAX_HEIGHT
      && agentWorkspaceSharedRowMaxWidth({ viewportWidth: window.innerWidth, toolbarWidth: TOOL_RAIL_WIDTH, dockWidth: 48 }) !== null) {
      useAgentWorkspaceStore.setState({ sharedRowAvailable: true, askDockExpanded: true });
      return;
    }
    ask.showEditorPanels();
  };

  const openProPanel = (panel: PanelId, focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace on, for the ' + PANEL_DOCK_PANEL_LABELS[panel] + ' panel', 'success');
    }

    const turnedPanelsOn = !state.showPanels;
    if (turnedPanelsOn) {
      state.togglePanels();
    }

    revealDockBesideAsk(turnedPanelsOn);

    if (state.hiddenPanels.includes(panel)) {
      state.showPanel(panel);
    }

    if (focus) {
      dispatchAutomationPanelCommand('hide');
      state.focusPanel(panel);
      state.requestPanelDockFocus(panel);
    } else if (useEditorStore.getState().collapsedPanels[panel]) {
      state.togglePanel(panel);
    }
  };

  const focusDockPanel = (panel: PanelId, moveDomFocus = false): void => {
    const state = useEditorStore.getState();

    const turnedPanelsOn = !state.showPanels;
    if (turnedPanelsOn) {
      state.togglePanels();
    }

    revealDockBesideAsk(turnedPanelsOn);

    if (state.hiddenPanels.includes(panel)) {
      state.showPanel(panel);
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

    const shown = dockVisible && !hiddenPanels.includes('automation');
    return {
      commandAliasTitle: 'Toggle Automation Panel',
      commandId: 'editor.window.toggle-automation-panel',
      ...(shown ? {} : { actionKey: 'panel:automation' }),
      label: 'Automation',
      checked: shown,
      standaloneToggle: true,
      onSelect: () => {
        if (!shown) { openAutomationPanel(false); return; }
        dispatchAutomationPanelCommand('hide');
        hidePanel('automation');
      },
    };
  };

  // Palette-only, like `focusPanelAlias`. With Ask built in this puts the keyboard in Ask, so that is its name.
  const focusAutomationPanelItem = (): DropdownItem => (__AGENT_RUNS__ ? {
    ...agentRunItem(),
    commandId: 'editor.window.focus-automation-panel',
    label: 'Focus Ask',
    shortcut: undefined,
  } : {
    commandAliasTitle: 'Focus Automation Panel',
    actionKey: 'panel:automation',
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
    actionKey: 'panel:ask',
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

  // A browser keeps these keys for its own tabs. The menu bar builds this list again when a second photo opens or the last but one closes.
  const macApp = getPlatformHost().window.systemMenu !== undefined;
  const otherPhotos = canShowTwoUp(useDocumentTabsStore.getState());
  const stepPhotoItem = (step: 1 | -1): DropdownItem => ({
    commandId: step === 1 ? 'editor.window.next-photo' : 'editor.window.previous-photo',
    humanOnly: true,
    label: step === 1 ? 'Next Photo' : 'Previous Photo',
    sideEffect: 'view',
    ...(macApp ? { shortcut: step === 1 ? 'Ctrl+Tab' : 'Ctrl+Shift+Tab' } : {}),
    disabled: !otherPhotos,
    disabledReason: 'Open another photo to go from one to the other',
    onSelect: () => { void stepPhoto(step, () => actions); },
  });

  const panelItem = (panel: PanelId): DropdownItem => {
    if (experienceMode === 'essentials' && !isEssentialPanelDockPanelId(panel)) {
      return {
        commandAliasTitle: 'Toggle ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        commandTitle: 'Open ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel in Pro Workspace',
        actionKey: 'panel:' + panel,
        label: PANEL_DOCK_PANEL_LABELS[panel] + ' in Pro',
        onSelect: () => openProPanel(panel, false),
      };
    }

    if (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) {
      const label = essentialPanelDockPanelLabel(panel);

      return {
        commandAliasTitle: 'Toggle ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        // One dock, one panel: a tick marks the one showing, and choosing it again just goes to it.
        checked: dockVisible && activeEssentialPanel === panel,
        commandTitle: 'Open ' + label + ' Panel',
        actionKey: 'panel:' + panel,
        label,
        onSelect: () => focusDockPanel(panel),
      };
    }

    // The tick matches onSelect: a panel is checked only while the dock is visible and the panel itself is open.
    const isOpen = dockVisible && !hiddenPanels.includes(panel) && !collapsedPanels[panel];
    return {
      commandAliasTitle: 'Toggle ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel',
      commandId: 'editor.window.toggle-' + panel + '-panel',
      // Showing a hidden or collapsed panel and going to it are one act; hiding an open one is another.
      ...(isOpen ? {} : { actionKey: 'panel:' + panel }),
      label: PANEL_DOCK_PANEL_LABELS[panel],
      checked: isOpen,
      standaloneToggle: true,
      onSelect: () => {
        const editor = useEditorStore.getState();
        const visible = editor.showPanels
          && (!__AGENT_RUNS__ || agentWorkspaceLeavesDockShown(useAgentWorkspaceStore.getState()));
        const openNow = visible && !editor.hiddenPanels.includes(panel) && !editor.collapsedPanels[panel];
        if (openNow) hidePanel(panel);
        else openProPanel(panel, false);
      },
    };
  };

  const setAllProPanelsCollapsed = (collapsed: boolean): void => {
    setAllPanelsCollapsed(collapsed);
    if (collapsed || !hiddenPanels.includes('automation')) dispatchAutomationPanelCommand(collapsed ? 'hide' : 'show');
  };

  const navigateToPanel = (panel: PanelId): void => {
    const state = useEditorStore.getState();
    if (!state.hubOpen && !state.zenMode && !useCreativeStudioLayoutStore.getState().open) {
      const turnedPanelsOn = !state.showPanels;
      if (turnedPanelsOn) state.togglePanels();
      revealDockBesideAsk(turnedPanelsOn);
    }
    goToPanel(panel);
  };

  // Palette-only: the title (and command id) of the retired Focus Panel row,
  // so saved recipes and searches keep working; it runs Go to Panel.
  const focusPanelAlias = (panel: PanelId): DropdownItem => {
    const label = experienceMode === 'essentials' && !isEssentialPanelDockPanelId(panel)
      ? PANEL_DOCK_PANEL_LABELS[panel] + ' Panel in Pro Workspace'
      : (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)
        ? essentialPanelDockPanelLabel(panel)
        : PANEL_DOCK_PANEL_LABELS[panel]) + ' Panel';

    return {
      commandAliasTitle: 'Focus ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel',
      actionKey: 'panel:' + panel,
      commandId: 'editor.window.focus-' + panel + '-panel',
      label: 'Focus ' + label,
      managesFocusOnClose: true,
      onSelect: () => navigateToPanel(panel),
    };
  };

  const goToPanelItem = (panel: PanelId): DropdownItem => ({
    actionKey: 'panel:' + panel,
    commandId: 'editor.window.go-to-' + panel + '-panel',
    label: panelNavigationLabel(panel, experienceMode),
    sideEffect: 'view',
    managesFocusOnClose: true,
    onSelect: () => navigateToPanel(panel),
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
      stepPhotoItem(1),
      stepPhotoItem(-1),
      creativeStudioItem(),
      { label: '-' },
      {
        label: 'Panels',
        children: [
          ...ESSENTIAL_PANEL_DOCK_PANEL_IDS.map(panelItem),
          automationPanelItem(),
          ...PRO_ONLY_PANEL_DOCK_PANEL_IDS.map(panelItem),
        ],
      },
      {
        label: PANEL_NAVIGATION_COPY.submenu,
        children: PANEL_DOCK_PANEL_IDS.map(goToPanelItem),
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
    paletteOnly: [...PANEL_DOCK_PANEL_IDS.map(focusPanelAlias), focusAutomationPanelItem()],
  };
}
