// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as photoOpening from '@/lib/shell/askPhotoOpen';
import { createBlankDocument } from '@/model/Document';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

// `tabIndex={-1}` mirrors the real section at CanvasView.tsx:9752-9753; without
// it `.focus()` on the workspace is a no-op in jsdom and the focus-handoff cases
// below would pass for the wrong reason.
const canvasActionsMock = vi.hoisted(() => ({ value: null as { showToast: (...args: unknown[]) => void } | null }));

vi.mock('@/ui/canvas/CanvasView', () => ({
  CanvasView: () => <div id="canvas-workspace" tabIndex={-1} />,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => canvasActionsMock.value,
  CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock('@/automationRuntime/AutomationBridge', () => ({ AutomationBridge: () => null }));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  AutomationJobCoordinatorProvider: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <>{children}</>,
}));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  EditorCommandRegistryProvider: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <>{children}</>,
}));
vi.mock('@/automationRuntime/AutomationWorkspaceHost', () => ({
  AutomationWorkspaceHost: () => null,
}));
vi.mock('@/ui/layout/PanelDock', () => ({
  PanelDock: () => (
    <div data-panel-dock="mounted" id="editor-panel-dock">
      <button type="button">Panel dock action</button>
    </div>
  ),
}));
vi.mock('@/ui/layout/MenuBar', () => ({
  MenuBar: () => <div data-menu-bar="mounted" />,
}));
vi.mock('@/ui/layout/StatusBar', () => ({ StatusBar: () => <div /> }));
vi.mock('@/ui/layout/Toolbar', () => ({ Toolbar: () => <div /> }));
vi.mock('@/ui/layout/ToolOptionsBar', () => ({
  ToolOptionsBar: () => <div />,
}));
vi.mock('@/ui/layout/DocumentTabStrip', () => ({
  DocumentTabStrip: () => <div />,
}));
/**
 * CR1 — the mock exposes the two new props so a test can drive the peek
 * handshake without the Agent Run loop: it echoes the effective mode AppShell
 * committed and offers a button that requests a transition.
 */
/**
 * CP17 — a rejected optional Ask chunk reaches the nearest error boundary as a
 * throw during the lazy element's render. This harness reproduces that exact
 * position so the mounted `AskWorkspaceLoadBoundary` join is exercised, not
 * merely present in the tree.
 */
const agentShellLoad = vi.hoisted(() => ({ failure: null as Error | null, pending: null as Promise<void> | null }));

vi.mock('@/ui/automation/agentRun/workspace/AgentWorkspaceShell', () => ({
  AgentWorkspaceShell: ({
    active = true,
    editorPanelsVisible = false,
    onClose,
    onRequestSheetMode,
    presentation,
    sheetMode = 'review',
  }: {
    active?: boolean;
    editorPanelsVisible?: boolean;
    onClose: () => void;
    onRequestSheetMode?: (request: { mode: 'review' | 'peek'; insetPx: number }) => void;
    presentation: 'column' | 'sheet';
    sheetMode?: 'review' | 'peek';
  }) => {
    if (agentShellLoad.failure) {
      // Suspend once first, exactly as a cold chunk does, so AppShell's loading
      // surface mounts and records the opener before the rejection arrives.
      if (!agentShellLoad.pending) {
        agentShellLoad.pending = new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        throw agentShellLoad.pending;
      }
      throw agentShellLoad.failure;
    }
    return (
    <div
      aria-label="Agent Run"
      data-active={active ? 'true' : 'false'}
      data-editor-panels={editorPanelsVisible ? 'true' : 'false'}
      data-sheet-mode={sheetMode}
      data-testid="mock-agent-workspace-shell"
      role={active && !editorPanelsVisible && presentation === 'sheet' && sheetMode === 'review' ? 'dialog' : 'region'}
    >
      <textarea aria-label="Agent Run goal" />
      <button
        onClick={() => onRequestSheetMode?.({ mode: 'peek', insetPx: 72 })}
        type="button"
      >
        Request peek
      </button>
      <button
        onClick={() => onRequestSheetMode?.({ mode: 'review', insetPx: 0 })}
        type="button"
      >
        Request review
      </button>
      <button
        data-testid="mock-agent-workspace-close"
        onClick={onClose}
        type="button"
      >
        Close workspace
      </button>
    </div>
    );
  },
}));

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { ASK_WORKSPACE_LOAD_COPY } from './askWorkspaceLoadCopy';
import { AgentWorkspaceModalFrame } from './AgentWorkspaceModalFrame';
import {
  AgentWorkspaceLoadingSurface,
  AppShell,
  CreativeStudioLoadingSurface,
  isolateAgentWorkspaceModalBackground,
  recoveryDialogSurfaceStyle,
  SERVICE_WORKER_RELOAD_CHECKPOINT_TIMEOUT_MS,
  SERVICE_WORKER_RELOAD_SAVING_TOAST_MESSAGE,
  SERVICE_WORKER_UPDATE_TOAST_MESSAGE,
  shouldBlockAutomationIsolationKey,
  shouldRestoreRecoveryReloadFocus,
} from './AppShell';
import { TooltipProvider } from '@/ui/primitives';
import {
  AUTOMATION_PANEL_COMMAND_EVENT,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  dispatchAutomationPanelCommand,
} from '@/lib/shell/panelDock';
import { beginHubKeep, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { registerRecoveryCheckpointWriter, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import {
  markServiceWorkerUpdateReady,
  requestServiceWorkerUpdateReload,
  SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
  useServiceWorkerUpdateStore,
  watchForServiceWorkerUpdate,
  type ObservableServiceWorker,
  type ObservableServiceWorkerContainer,
  type ObservableServiceWorkerRegistration,
} from '@/lib/platform/swUpdate';
import { setActiveAutomationJobInTab } from '@/automationRuntime/automationJobCoordinatorStore';
import { registerExportDepartureGuard } from '@/lib/shell/exportDepartureGuard';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { consumeEngineOfferFromLocation } from '@/lib/shell/engineOffer';
import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/overlay/ContextualActionBar';
import { publishGroupEngineBoard } from '@/ui/projects/group-engine/groupEngineBoard';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { createHistoryState, type Command } from '@/state/history';
import {
  APP_SHELL_HISTORY_COPY,
  HISTORY_ANNOUNCEMENT_REPEAT_MARK,
} from './appShellHistoryCopy';

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event('resize'));
}

afterEach(() => {
  cleanup();
  agentShellLoad.failure = null;
  agentShellLoad.pending = null;
  useEditorStore.setState({
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    studioPublicationTransitionQuarantine: null,
    hubOpen: false,
    zenMode: false,
    panelDockFocusGeneration: 0,
    panelDockFocusRequest: null,
  });
  useAgentWorkspaceStore.setState({
    retained: false,
    automatic: false,
    pendingPhotoId: null,
    focusRequest: 0,
    liveRunGuard: false,
    open: false,
    surface: 'legacy',
    editorPanelsVisible: false,
    dockBesideAsk: true,
    askDockExpanded: false,
    sharedRowAvailable: false,
    sharedWidth: 360,
  });
});

describe('Agent workspace modal background isolation', () => {
  it('isolates sibling branches, preserves prior inert ownership, and catches late siblings', async () => {
    const root = document.createElement('div');
    const chrome = document.createElement('div');
    chrome.className = 'app-chrome';
    const menu = document.createElement('button');
    menu.textContent = 'Menu';
    const main = document.createElement('main');
    const canvas = document.createElement('button');
    canvas.textContent = 'Canvas';
    const previouslyInert = document.createElement('div');
    previouslyInert.setAttribute('inert', '');
    const backdrop = document.createElement('div');
    backdrop.setAttribute('data-agent-workspace-modal-layer', 'backdrop');
    const host = document.createElement('div');

    main.append(canvas, previouslyInert, backdrop, host);
    chrome.append(menu, main);
    root.append(chrome);
    document.body.append(root);

    const restore = isolateAgentWorkspaceModalBackground(host);
    expect(menu.hasAttribute('inert')).toBe(true);
    expect(canvas.hasAttribute('inert')).toBe(true);
    expect(previouslyInert.hasAttribute('inert')).toBe(true);
    expect(backdrop.hasAttribute('inert')).toBe(false);
    expect(main.hasAttribute('inert')).toBe(false);
    expect(chrome.hasAttribute('inert')).toBe(false);

    const lateToolbar = document.createElement('button');
    main.insertBefore(lateToolbar, host);
    await waitFor(() => expect(lateToolbar.hasAttribute('inert')).toBe(true));

    restore();
    expect(menu.hasAttribute('inert')).toBe(false);
    expect(canvas.hasAttribute('inert')).toBe(false);
    expect(lateToolbar.hasAttribute('inert')).toBe(false);
    expect(previouslyInert.hasAttribute('inert')).toBe(true);
    root.remove();
  });
});

describe('AppShell dock resize separator', () => {
  it('sits inside the automation keymap boundary so its unhandled arrows cannot nudge a layer', async () => {
    // This separator owns ArrowLeft/ArrowRight/Home/End and calls
    // preventDefault, which the canvas's window-level keydown honours via
    // `event.defaultPrevented`. ArrowUp/ArrowDown are unhandled, so they fell
    // through to the Move-tool nudge: focusing this separator and pressing
    // ArrowUp moved the active layer by a pixel (measured y 0 -> -1 in a real
    // browser at IMP30 lane A). jsdom cannot see that collision, so the
    // boundary is asserted directly.
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);

    const separator = await screen.findByRole('separator', {
      name: /resize panel dock/i,
    });
    expect(separator.closest('[data-automation-workspace-host]')).not.toBeNull();
  });
});

describe('AppShell Agent workspace lifetime', () => {
  it('restores manual panels while preserving the Ask host and the saved panel preference', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: false });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const composer = screen.getByRole('textbox', { name: 'Agent Run goal' });
    fireEvent.change(composer, { target: { value: 'Retain this next direction' } });
    expect(screen.queryByRole('button', { name: 'Panel dock action' })).toBeNull();

    useAgentWorkspaceStore.getState().showEditorPanels();
    await screen.findByRole('button', { name: 'Panel dock action' });
    expect(screen.getByTestId('mock-agent-workspace-shell')).toBe(shell);
    expect(shell.dataset.editorPanels).toBe('true');
    expect((composer as HTMLTextAreaElement).value).toBe('Retain this next direction');
    expect(useEditorStore.getState().showPanels).toBe(false);

    useAgentWorkspaceStore.getState().returnToWorkspace();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Panel dock action' })).toBeNull());
    expect(screen.getByRole('textbox', { name: 'Agent Run goal' })).toBe(composer);
    expect(useAgentWorkspaceStore.getState().open).toBe(true);
  });

  it('removes the narrow Ask modal isolation while the manual panels are available', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: false });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    await waitFor(() => expect(document.querySelector('[data-agent-workspace-modal-layer="backdrop"]')).not.toBeNull());
    useAgentWorkspaceStore.getState().showEditorPanels();
    await waitFor(() => expect(document.querySelector('[data-agent-workspace-modal-layer="backdrop"]')).toBeNull());
    expect(shell.getAttribute('role')).toBe('region');
    expect(document.querySelector('[data-agent-workspace-inert-owned]')).toBeNull();
    expect(useEditorStore.getState().showPanels).toBe(false);
  });

  it('owns focus and an honest cancel action while a cold narrow workspace loads', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    opener.textContent = 'Open cold Agent Run';
    document.body.append(opener);
    opener.focus();
    const returnFocusRef = { current: null as HTMLElement | null };
    const onClose = vi.fn(() =>
      useAgentWorkspaceStore.setState({ open: false }),
    );
    useAgentWorkspaceStore.setState({ open: true, surface: 'legacy' });

    const view = render(
      <TooltipProvider>
        <AgentWorkspaceModalFrame frameRef={{ current: null }} modalActive returnFocusRef={returnFocusRef}>
          <AgentWorkspaceLoadingSurface active onClose={onClose} presentation="sheet" returnFocusRef={returnFocusRef} />
        </AgentWorkspaceModalFrame>
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Agent Run' });
    expect(dialog.querySelector('[data-agent-workspace-loading="true"]')?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain(
      'Loading Agent Run…',
    );
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Cancel opening Agent Run' }),
    ));

    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Cancel opening Agent Run' }),
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });

  it('names Ask, not Agent Run, while a cold Ask workspace loads', async () => {
    // ASK6 — the shell chunk hosts both surfaces; the status names the one
    // the store says is opening, and the legacy name stays for the legacy one.
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    const view = render(
      <TooltipProvider>
        <AgentWorkspaceLoadingSurface active onClose={vi.fn()} presentation="column" returnFocusRef={{ current: null }} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('status').textContent).toBe('Loading Ask…');
    expect(screen.queryByText(/Loading Agent Run/)).toBeNull();
    act(() => useAgentWorkspaceStore.setState({ surface: 'legacy' }));
    expect(screen.getByRole('status').textContent).toBe('Loading Agent Run…');
    view.unmount();
  });

  it('offers a way out of a cold Creative Studio load rather than a dead full-screen sheet', async () => {
    // E8-2 \u2014 the fallback was one div reading "Loading Creative Studio\u2026" over an
    // app whose canvas stage and automation host are already inert and whose
    // toolbar is unmounted: no cancel, no Escape, no way back to the document.
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <TooltipProvider>
        <CreativeStudioLoadingSurface onClose={onClose} />
      </TooltipProvider>,
    );

    const surface = document.querySelector('[data-creative-studio-loading="true"]');
    expect(surface?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('Loading Creative Studio\u2026');

    const cancel = screen.getByRole('button', { name: 'Cancel opening Creative Studio' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('falls back to the real Ask entry when the cold loader\u2019s opener has left the DOM', async () => {
    // The fallback used to query `button[aria-label="Open Agent Run"]`, a name
    // the top bar stopped using when the entry became Open Ask, so focus landed
    // on the body instead of on any control.
    const opener = document.createElement('button');
    opener.textContent = 'Open cold Agent Run';
    document.body.append(opener);
    opener.focus();
    const entry = document.createElement('button');
    entry.setAttribute('data-agent-run-topbar-shortcut', '');
    entry.setAttribute('aria-label', ASK_ENTRY_COPY.open);
    document.body.append(entry);
    const returnFocusRef = { current: opener as HTMLElement | null };
    useAgentWorkspaceStore.setState({ open: true });

    const view = render(
      <TooltipProvider>
        <AgentWorkspaceModalFrame frameRef={{ current: null }} modalActive returnFocusRef={returnFocusRef}>
          <AgentWorkspaceLoadingSurface active onClose={() => useAgentWorkspaceStore.setState({ open: false })} presentation="sheet" returnFocusRef={returnFocusRef} />
        </AgentWorkspaceModalFrame>
      </TooltipProvider>,
    );
    await waitFor(() => expect(returnFocusRef.current).toBe(opener));

    opener.remove();
    useAgentWorkspaceStore.setState({ open: false });
    view.unmount();
    await waitFor(() => expect(document.activeElement).toBe(entry));
    entry.remove();
  });

  it('preserves the same mounted run shell while Hub or Zen temporarily owns the stage', async () => {
    setViewportWidth(720);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const host = shell.closest<HTMLElement>(
      '[data-agent-workspace-preserved]',
    );
    expect(host?.dataset.agentWorkspacePreserved).toBe('visible');
    expect(shell.dataset.active).toBe('true');

    useEditorStore.setState({ zenMode: true });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe('hidden'),
    );
    expect(screen.getByTestId('mock-agent-workspace-shell')).toBe(shell);
    expect(shell.dataset.active).toBe('false');

    useEditorStore.setState({ hubOpen: true, zenMode: false });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe('hidden'),
    );
    expect(screen.getByTestId('mock-agent-workspace-shell')).toBe(shell);
    expect(shell.dataset.active).toBe('false');

    useEditorStore.setState({ hubOpen: false });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe('visible'),
    );
    expect(screen.getByTestId('mock-agent-workspace-shell')).toBe(shell);
    expect(shell.dataset.active).toBe('true');
  });

  it('blocks background pointer and focus branches only while the narrow sheet is active', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const backdrop = await screen.findByTestId('mock-agent-workspace-shell');
    const canvas = document.querySelector<HTMLElement>('#canvas-workspace');
    const menu = document.querySelector<HTMLElement>('[data-menu-bar="mounted"]');
    expect(backdrop.dataset.active).toBe('true');
    expect(
      document.querySelector('[data-agent-workspace-modal-layer="backdrop"]'),
    ).not.toBeNull();
    await waitFor(() => expect(canvas?.closest('[inert]')).not.toBeNull());
    expect(menu?.closest('[inert]')).not.toBeNull();

    useEditorStore.setState({ hubOpen: true });
    await waitFor(() => expect(backdrop.dataset.active).toBe('false'));
    expect(
      document.querySelector('[data-agent-workspace-modal-layer="backdrop"]'),
    ).toBeNull();
    expect(canvas?.closest('[inert]')).toBeNull();
    expect(menu?.closest('[inert]')).toBeNull();
  });
});

describe('AppShell narrow inspector drawer', () => {
  it('hands focused dock control to the narrow drawer trigger at the 699 px boundary', async () => {
    setViewportWidth(700);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);

    const panelAction = await screen.findByRole('button', { name: 'Panel dock action' });
    panelAction.focus();
    setViewportWidth(699);

    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Open Adjust drawer' }),
    ));
  });

  it('does not steal focus at the 699 px boundary when the dock did not hold it', async () => {
    setViewportWidth(700);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);
    const outside = document.createElement('button');
    outside.textContent = 'Outside dock';
    document.body.append(outside);
    outside.focus();

    setViewportWidth(699);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Adjust drawer' })).toBeTruthy());
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('does not steal focus from a portal that opens before the breakpoint handoff frame', async () => {
    setViewportWidth(700);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);
    (await screen.findByRole('button', { name: 'Panel dock action' })).focus();

    setViewportWidth(699);
    const portalAction = document.createElement('button');
    portalAction.textContent = 'Portal action';
    document.body.append(portalAction);
    portalAction.focus();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Adjust drawer' })).toBeTruthy());
    expect(document.activeElement).toBe(portalAction);
    portalAction.remove();
  });

  it('cancels a stale handoff when the viewport returns to desktop before its frame', async () => {
    setViewportWidth(700);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);
    const panelAction = await screen.findByRole('button', { name: 'Panel dock action' });
    panelAction.focus();

    setViewportWidth(699);
    setViewportWidth(700);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Panel dock action' })).toBeTruthy());
    expect(document.activeElement).not.toBe(screen.queryByRole('button', { name: 'Open Adjust drawer' }));
  });

  it('keeps the closed drawer mounted and inert, opens it accessibly, and restores trigger focus after Escape', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    const trigger = await screen.findByRole('button', {
      name: 'Open Adjust drawer',
    });
    const closedSheet = document.querySelector<HTMLElement>(
      '[data-narrow-panel-sheet="closed"]',
    );
    expect(closedSheet).not.toBeNull();
    expect(closedSheet?.hasAttribute('inert')).toBe(true);
    expect(closedSheet?.getAttribute('aria-hidden')).toBe('true');

    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Adjust' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.hasAttribute('inert')).toBe(false);
    expect(dialog.textContent).toContain('Adjust');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-narrow-panel-sheet="closed"]')
          ?.hasAttribute('inert'),
      ).toBe(true),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('opens the Inspector drawer for a focus request when the target is already selected', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      activeEssentialPanel: 'properties',
      experienceMode: 'essentials',
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    expect(document.querySelector('[data-narrow-panel-sheet="closed"]')).not.toBeNull();
    act(() => useEditorStore.getState().requestPanelDockFocus('properties'));

    expect(
      await screen.findByRole('dialog', { name: 'Adjust' }),
    ).toBeTruthy();
  });

  it('opens the dedicated Agent sheet for focus without racing the Inspector drawer', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    dispatchAutomationPanelCommand('focus');

    const dialog = await screen.findByRole('dialog', { name: 'Agent Run' });
    expect(dialog.querySelector('[aria-label="Agent Run goal"]')).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Automation' })).toBeNull();
    expect(document.querySelector('[data-narrow-panel-sheet="open"]')).toBeNull();
  });

  it('cycles Tab focus inside the open drawer', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole('button', { name: 'Open Adjust drawer' }),
    );
    const close = await screen.findByRole('button', {
      name: 'Close Adjust drawer',
    });
    const panelAction = screen.getByRole('button', {
      name: 'Panel dock action',
    });

    close.focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(panelAction);
    await user.tab();
    expect(document.activeElement).toBe(close);
  });

  it('allows a portaled open alertdialog to retain focus over the drawer', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      automationIsolationQuarantine: null,
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole('button', { name: 'Open Adjust drawer' }),
    );
    useEditorStore.setState({
      automationIsolationQuarantine: {
        documentId: 'nested-alert-dialog',
        reason: 'restore-integrity-failed',
      },
    });

    const alert = await screen.findByRole('alertdialog', {
      name: 'Automation Recovery Required',
    });
    expect(alert.getAttribute('data-state')).toBe('open');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Reload GIMPshop Web…' }),
      ),
    );
  });

  it('allows a marked portaled menu to retain focus over the drawer', async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole('button', { name: 'Open Adjust drawer' }),
    );
    const menu = document.createElement('div');
    menu.dataset.gimpshopFocusLayer = 'true';
    menu.dataset.state = 'open';
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    item.textContent = 'Portaled menu item';
    item.setAttribute('role', 'menuitem');
    menu.append(item);
    document.body.append(menu);

    item.focus();
    await waitFor(() => expect(document.activeElement).toBe(item));
    menu.remove();
  });

  it("resets a closed drawer's stale automation context for generic panel reopens", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      experienceMode: 'pro',
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: 'show' },
      }),
    );
    const automationDrawer = await screen.findByRole('dialog', {
      name: 'Automation',
    });
    fireEvent.keyDown(automationDrawer, { key: 'Escape' });
    await waitFor(() =>
      expect(
        document.querySelector('[data-narrow-panel-sheet="closed"]'),
      ).not.toBeNull(),
    );

    useEditorStore.setState({ activeEssentialPanel: 'history' });
    expect(
      await screen.findByRole('dialog', { name: 'Adjust' }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Adjust' }), {
      key: 'Escape',
    });

    useEditorStore.setState((state) => ({
      collapsedPanels: { ...state.collapsedPanels, history: true },
    }));
    expect(
      await screen.findByRole('dialog', { name: 'Adjust' }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Adjust' }), {
      key: 'Escape',
    });

    useEditorStore.setState({ showPanels: false });
    await screen.findByRole('button', { name: 'Show panels' });
    useEditorStore.setState({ showPanels: true });
    expect(
      await screen.findByRole('dialog', { name: 'Adjust' }),
    ).toBeTruthy();
  });

  it('blocks editor shortcuts while CanvasView reports a busy document-tab transition', async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: false,
      zenMode: false,
      automationDocumentIsolationActive: false,
    });
    render(<AppShell />);
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(chrome?.hasAttribute('inert')).toBe(false);

    // CanvasView is the browser-side owner of this transient transition signal.
    chrome?.setAttribute('data-document-tabs-busy', 'true');
    chrome?.setAttribute('inert', '');
    expect(chrome?.hasAttribute('inert')).toBe(true);

    useEditorStore.setState({ automationDocumentIsolationActive: true });
    await waitFor(() => expect(chrome?.hasAttribute('inert')).toBe(true));

    const blockedShortcut = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
    });
    window.dispatchEvent(blockedShortcut);
    expect(blockedShortcut.defaultPrevented).toBe(true);

    const tabTraversal = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Tab',
    });
    window.dispatchEvent(tabTraversal);
    expect(tabTraversal.defaultPrevented).toBe(false);
  });

  it('leaves the project page lit and in reach while a Keep saves photos behind it, with the menus closed to use', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, zenMode: false, automationDocumentIsolationActive: true });
    const library = useLibraryStore.getState();
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'kept-project' });
    const end = beginHubKeep();
    try {
      render(<AppShell />);
      const chrome = document.querySelector('.app-chrome')!;
      const dim = () => document.querySelector('[data-agent-workspace-modal-layer="automation-isolation"]');
      await waitFor(() => expect(document.querySelector('[data-menu-bar]')!.closest('[inert]')).not.toBeNull());
      expect(chrome.hasAttribute('inert')).toBe(false);
      expect(dim()).toBeNull();
      // Any other hub screen has no Stop and refuses nothing itself, so it waits as it did before.
      act(() => useLibraryStore.setState({ hubProjectId: null }));
      await waitFor(() => expect(chrome.hasAttribute('inert')).toBe(true));
      expect(dim()).not.toBeNull();
      act(() => useLibraryStore.setState({ hubProjectId: 'kept-project' }));
      await waitFor(() => expect(chrome.hasAttribute('inert')).toBe(false));
      act(end);
      await waitFor(() => expect(chrome.hasAttribute('inert')).toBe(true));
      expect(dim()).not.toBeNull();
    } finally {
      end();
      act(() => {
        useEditorStore.setState({ hubOpen: false, automationDocumentIsolationActive: false });
        useLibraryStore.setState({ hubSection: library.hubSection, hubProjectId: library.hubProjectId });
      });
    }
  });
});

describe('AppShell accessibility helpers', () => {
  it('keeps the dock in a fixed grid column and clamps keyboard resizing to its advertised bounds', () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      hubOpen: false,
      panelWidth: 312,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    const workspace = document.querySelector<HTMLElement>('main');
    expect(workspace?.style.gridTemplateColumns).toContain('312px');

    const resize = screen.getByRole('separator', {
      name: /resize panel dock, 312 px wide/i,
    });
    fireEvent.keyDown(resize, { key: 'End' });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MAX_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(
      PANEL_DOCK_MAX_WIDTH.toString() + 'px',
    );

    fireEvent.keyDown(resize, { key: 'Home' });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MIN_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(
      PANEL_DOCK_MIN_WIDTH.toString() + 'px',
    );
  });

  it('leaves Tab available while blocking ordinary editor shortcuts during isolation', () => {
    expect(
      shouldBlockAutomationIsolationKey({ key: 'Tab', target: null }),
    ).toBe(false);
    expect(shouldBlockAutomationIsolationKey({ key: 'z', target: null })).toBe(
      true,
    );
  });

  it('lets a key inside a portaled confirmation through the isolation guard (R116)', () => {
    // ConfirmDialog portals to document.body, a sibling of the automation boundary; a
    // keyboard user answering Cancel Batch while a batch runs must not be cancelled.
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'alertdialog');
    const confirm = document.createElement('button');
    confirm.textContent = 'Cancel Batch';
    dialog.append(confirm);
    const plain = document.createElement('button');
    document.body.append(dialog, plain);
    try {
      expect(shouldBlockAutomationIsolationKey({ key: 'Enter', target: confirm })).toBe(false);
      expect(shouldBlockAutomationIsolationKey({ key: 'Enter', target: plain })).toBe(true);
    } finally {
      dialog.remove();
      plain.remove();
    }
  });

  it('keeps recovery dialogs within the physical viewport margin and restores focus only after nested confirmation closes', () => {
    expect(recoveryDialogSurfaceStyle(375, 812, 2)).toEqual({
      width: 175.5,
      maxHeight: 394,
    });
    expect(shouldRestoreRecoveryReloadFocus(false, true, true)).toBe(true);
    expect(shouldRestoreRecoveryReloadFocus(true, true, true)).toBe(false);
  });

  it('keeps the recovery boundary mounted behind a nested reload confirmation with clear discard copy', async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      automationDocumentIsolationActive: false,
      automationIsolationQuarantine: {
        documentId: 'document-under-recovery',
        reason: 'restore-integrity-failed',
      },
      hubOpen: false,
      showPanels: false,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    const recovery = await screen.findByRole('alertdialog', {
      name: 'Automation Recovery Required',
    });
    expect(recovery.textContent).toContain(
      'Editing remains blocked to protect this session.',
    );

    await user.click(
      screen.getByRole('button', { name: 'Reload GIMPshop Web…' }),
    );
    await screen.findByRole('alertdialog', { name: 'Reload GIMPshop Web?' });
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(2);
    const confirmation = screen.getByRole('alertdialog', {
      name: 'Reload GIMPshop Web?',
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Stay Blocked' }),
      ),
    );
    expect(confirmation.textContent).toContain(
      'Reloading may discard unsaved work in this browser session.',
    );
    expect(confirmation.textContent).toContain('Stay Blocked');
    expect(document.body.contains(recovery)).toBe(true);
  });

  it('shows a non-dismissable Creative Studio recovery boundary with no false save claim', async () => {
    useEditorStore.setState({
      automationDocumentIsolationActive: false,
      automationIsolationQuarantine: null,
      studioPublicationTransitionQuarantine: {
        kind: 'studio-publication',
        phase: 'restoring',
        reason: 'restore-integrity-failed',
        documentId: 'studio-document',
        documentReplacementEpoch: 9,
      },
      hubOpen: false,
      showPanels: false,
      zenMode: false,
    });
    render(<AppShell />);

    const recovery = await screen.findByRole('alertdialog', {
      name: 'Creative Studio Recovery Required',
    });
    expect(recovery.textContent).toContain('Editing remains blocked');
    expect(recovery.textContent).toContain('Reloading is the only available recovery action');
    expect(recovery.textContent).not.toContain('Studio result was saved');
    expect(screen.queryByLabelText('Agent Run')).toBeNull();
  });

});

describe('AppShell agent sheet peek', () => {
  /**
   * Queried structurally, not by role: while the sheet is modal the harness
   * buttons legitimately sit inside AppShell's own background isolation, which
   * is exactly the state these tests are about.
   */
  const harnessButton = (shell: HTMLElement, label: string): HTMLButtonElement => {
    const button = Array.from(shell.querySelectorAll('button')).find((candidate) => candidate.textContent === label);
    expect(button, `${label} harness button`).toBeTruthy();
    return button as HTMLButtonElement;
  };

  it('drops the backdrop and the canvas isolation in the same commit that publishes the inset', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const canvas = document.querySelector<HTMLElement>('#canvas-workspace');
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    await waitFor(() => expect(canvas?.closest('[inert]')).not.toBeNull());
    expect(chrome?.style.getPropertyValue('--agent-canvas-reply-peek-inset')).toBe('0px');

    fireEvent.click(harnessButton(shell, 'Request peek'));

    await waitFor(() => expect(shell.dataset.sheetMode).toBe('peek'));
    // One state commit: no backdrop, no isolation, no dialog, inset published.
    expect(document.querySelector('[data-agent-workspace-modal-layer="backdrop"]')).toBeNull();
    expect(canvas?.closest('[inert]')).toBeNull();
    expect(shell.getAttribute('role')).toBe('region');
    expect(chrome?.style.getPropertyValue('--agent-canvas-reply-peek-inset')).toBe('72px');
  });

  it('rejects both impossible combinations: a peek with an isolated canvas, and a dialog with an operable background', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const canvas = document.querySelector<HTMLElement>('#canvas-workspace');

    fireEvent.click(harnessButton(shell, 'Request peek'));
    await waitFor(() => expect(shell.dataset.sheetMode).toBe('peek'));
    expect(shell.getAttribute('role')).not.toBe('dialog');
    expect(canvas?.closest('[inert]')).toBeNull();

    fireEvent.click(harnessButton(shell, 'Request review'));
    await waitFor(() => expect(shell.dataset.sheetMode).toBe('review'));
    expect(shell.getAttribute('role')).toBe('dialog');
    await waitFor(() => expect(canvas?.closest('[inert]')).not.toBeNull());
  });

  it('publishes the inset for the manual strip too, instead of exempting it by name', async () => {
    // D3-3: the manual Ask strip is `fixed` over the same bottom corner as the
    // sheet's peek, and this shell used to zero its inset purely because the
    // presentation was not called a sheet — so at 375 px it buried the zoom bar
    // and the bell. Whether the strip REACHES that corner is the Shell's
    // question, answered by measuring; whose strip it is, is this one.
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ editorPanelsVisible: true, open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    expect(shell.dataset.editorPanels).toBe('true');
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(chrome?.style.getPropertyValue('--agent-canvas-reply-peek-inset')).toBe('0px');

    fireEvent.click(harnessButton(shell, 'Request peek'));
    await waitFor(() => {
      expect(chrome?.style.getPropertyValue('--agent-canvas-reply-peek-inset')).toBe('72px');
    });
    // The modal question is a separate one and the manual strip never answers
    // it: the editor stays operable behind the panels presentation.
    expect(document.querySelector('[data-agent-workspace-modal-layer="backdrop"]')).toBeNull();
    expect(document.querySelector<HTMLElement>('#canvas-workspace')?.closest('[inert]')).toBeNull();
  });

  it('UX10 F1: Ask\'s manual card takes the Next strip\'s place, and the strip returns when it goes', async () => {
    // The 1024 defect: lane F pushed the strip right by the card's width, off the
    // canvas and over the Layers panel. The card now takes the strip's place: the
    // strip's portal is hidden (not moved) exactly while the card is on screen.
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ editorPanelsVisible: true, open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const portal = () => document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID);
    // Ask idle: no card, the strip's seat is shown.
    expect(portal()?.hidden).toBe(false);
    const original = portal();

    fireEvent.click(harnessButton(shell, 'Request peek'));
    await waitFor(() => { expect(portal()?.hidden).toBe(true); });

    fireEvent.click(harnessButton(shell, 'Request review'));
    await waitFor(() => { expect(portal()?.hidden).toBe(false); });
    // The same host, so a strip mounted into it before the card returns with it.
    expect(portal()).toBe(original);
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(chrome?.style.getPropertyValue('--agent-manual-strip-clearance')).toBe('');
  });

  it('UX10 F1: leaves the strip in place for the sheet peek, which is not the manual card', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    fireEvent.click(harnessButton(shell, 'Request peek'));
    await waitFor(() => expect(shell.dataset.sheetMode).toBe('peek'));
    expect(document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID)?.hidden).toBe(false);
  });

  it('ignores a standing peek request on a wide viewport and clears the inset', async () => {
    setViewportWidth(720);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    fireEvent.click(harnessButton(shell, 'Request peek'));
    await waitFor(() => expect(shell.dataset.sheetMode).toBe('peek'));

    setViewportWidth(1440);
    await waitFor(() => expect(shell.dataset.sheetMode).toBe('review'));
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(chrome?.style.getPropertyValue('--agent-canvas-reply-peek-inset')).toBe('0px');
  });
});

describe('Ask gives the photo the stage', () => {
  const main = () => document.querySelector<HTMLElement>('main');
  const dockAction = () => screen.queryByRole('button', { name: 'Panel dock action' });
  const rail = () => document.querySelector('[data-ask-panel-rail]');

  it.each(['essentials', 'pro'] as const)('folds the %s dock and restores its exact layout on close', async experienceMode => {
    setViewportWidth(1440);
    useEditorStore.setState({ experienceMode, hubOpen: false, zenMode: false, showPanels: true, panelWidth: 312 });
    const before = useEditorStore.getState();
    useAgentWorkspaceStore.setState({ surface: 'ask' });
    render(<AppShell />);
    await screen.findByRole('button', { name: 'Panel dock action' });
    act(() => { useAgentWorkspaceStore.getState().openWorkspace(); });
    await screen.findByTestId('mock-agent-workspace-shell');
    expect(rail()).not.toBeNull();
    expect(dockAction()).toBeNull();
    expect(main()?.style.gridTemplateColumns).toBe('var(--toolbar-w) minmax(0, 1fr) 4px 360px 4px 48px');
    for (const name of ['Layers', 'Adjust', 'History', 'Color']) expect(screen.getByRole('button', { name })).not.toBeNull();
    act(() => { useAgentWorkspaceStore.getState().closeWorkspace(); });
    await screen.findByRole('button', { name: 'Panel dock action' });
    expect(rail()).toBeNull();
    const after = useEditorStore.getState();
    expect(after.collapsedPanels).toBe(before.collapsedPanels);
    expect(after.activeEssentialPanel).toBe(before.activeEssentialPanel);
    expect(after.panelWidth).toBe(312);
    expect(after.showPanels).toBe(before.showPanels);
  });

  it('respects a panel opened from the rail through edits and repeat Ask focus, then folds on the next opening', async () => {
    setViewportWidth(1280);
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false, zenMode: false, showPanels: true, panelWidth: 288 });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    await screen.findByTestId('mock-agent-workspace-shell');
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    await screen.findByRole('button', { name: 'Panel dock action' });
    expect(useEditorStore.getState().activeEssentialPanel).toBe('history');
    expect(useEditorStore.getState().panelDockFocusRequest?.panel).toBe('history');
    act(() => {
      useEditorStore.getState().updateToolOptions({ brushSize: 42 });
      useAgentWorkspaceStore.getState().openWorkspace();
    });
    expect(dockAction()).not.toBeNull();
    act(() => { useAgentWorkspaceStore.getState().closeWorkspace(); useAgentWorkspaceStore.getState().openWorkspace(); });
    await waitFor(() => expect(rail()).not.toBeNull());
    expect(dockAction()).toBeNull();
  });

  it('toggles the rail and dock without remounting Ask or moving composer focus', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' });
    goal.focus();
    act(() => { useAgentWorkspaceStore.getState().showEditorPanels(); });
    await screen.findByRole('button', { name: 'Panel dock action' });
    expect(document.activeElement).toBe(goal);
    act(() => { useAgentWorkspaceStore.getState().showEditorPanels(); });
    await waitFor(() => expect(rail()).not.toBeNull());
    expect(screen.getByTestId('mock-agent-workspace-shell')).toBe(shell);
    expect(document.activeElement).toBe(goal);
  });

  it('returns focus to the Ask button when its preserved desktop column closes', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    const entry = document.createElement('button');
    entry.dataset.agentRunTopbarShortcut = 'true';
    document.body.append(entry);
    try {
      render(<AppShell />);
      const composer = await screen.findByRole('textbox', { name: 'Agent Run goal' });
      composer.focus();
      act(() => { useAgentWorkspaceStore.getState().closeWorkspace(); });
      await waitFor(() => expect(document.activeElement).toBe(entry));
    } finally { entry.remove(); }
  });

  it('keeps the existing manual-panel escape below 1280 px', async () => {
    setViewportWidth(1279);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    expect(rail()).toBeNull();
    expect(useAgentWorkspaceStore.getState().sharedRowAvailable).toBe(false);
    act(() => { useAgentWorkspaceStore.getState().showEditorPanels(); });
    await screen.findByRole('button', { name: 'Panel dock action' });
    expect(shell.dataset.editorPanels).toBe('true');
  });

  it('keeps a user-opened dock through a narrow window and return', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', askDockExpanded: true });
    render(<AppShell />);
    await screen.findByRole('button', { name: 'Panel dock action' });
    setViewportWidth(1279);
    await waitFor(() => expect(dockAction()).toBeNull());
    setViewportWidth(1440);
    await screen.findByRole('button', { name: 'Panel dock action' });
  });

  it('lets Ask use the freed width without overwriting its solo-column preference', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, zenMode: false, showPanels: true });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', sharedWidth: 400, width: 460 });
    render(<AppShell />);
    const separator = await screen.findByRole('separator', { name: 'Resize the Agent workspace, 400 px wide' });
    expect(separator.getAttribute('aria-valuemin')).toBe('360');
    expect(separator.getAttribute('aria-valuemax')).toBe('640');
    fireEvent.keyDown(separator, { key: 'End' });
    expect(useAgentWorkspaceStore.getState().sharedWidth).toBe(640);
    expect(useAgentWorkspaceStore.getState().width).toBe(460);
  });

  it('keeps a rail at 1280 in Pro even when the saved dock is wide', async () => {
    setViewportWidth(1280);
    useEditorStore.setState({ experienceMode: 'pro', hubOpen: false, zenMode: false, showPanels: true, panelWidth: 360 });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    render(<AppShell />);
    await screen.findByTestId('mock-agent-workspace-shell');
    expect(rail()).not.toBeNull();
    expect(dockAction()).toBeNull();
    expect(useAgentWorkspaceStore.getState().sharedRowAvailable).toBe(true);
  });
});

/**
 * D5-2 — the floating dock buttons and the document tab strip share `<main>`'s
 * top-right corner. Pinned as a class because jsdom has no layout: what the
 * browser canary then proves is that a press at the New-tab button's own centre
 * reaches the New-tab button.
 */
describe('AppShell engine link entry (UX10 F2, ADR 0097)', () => {
  it('lands an #engine= arrival in Ask, off the Start screen, once', async () => {
    window.history.replaceState(null, '', '/#engine=' + '0a'.repeat(32));
    expect(consumeEngineOfferFromLocation()).toBe(true);
    useEditorStore.setState({ hubOpen: true, zenMode: false });
    const first = render(<AppShell />);

    await screen.findByTestId('mock-agent-workspace-shell');
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });
    // The arrival is spent: the next mount (a remount, a second shell) does not reopen Ask.
    first.unmount();
    useAgentWorkspaceStore.setState({ open: false, surface: 'legacy' });
    useEditorStore.setState({ hubOpen: true });
    render(<AppShell />);
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    sessionStorage.clear();
  });

  it('leaves the Start screen alone on an ordinary load', () => {
    useEditorStore.setState({ hubOpen: true, zenMode: false });
    render(<AppShell />);
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  });
});

describe('AppShell floating dock buttons clear the document tab strip', () => {
  const dockDefaults = {
    panelWidth: useEditorStore.getState().panelWidth,
    showPanels: useEditorStore.getState().showPanels,
  };
  afterEach(() => { useEditorStore.setState(dockDefaults); });

  /** The wrapper is the direct child of `<main>` that holds the control. */
  const stageWrapperOf = (control: HTMLElement): HTMLElement => {
    const main = control.closest('main');
    const wrapper = Array.from(main?.children ?? []).find((child) => child.contains(control));
    expect(wrapper, 'the control should hang off a positioned stage wrapper').toBeTruthy();
    return wrapper as HTMLElement;
  };

  const expectClearsTheStrip = (wrapper: HTMLElement) => {
    // 44 px, below the strip's own 32 px. `top-3` was the defect.
    expect(wrapper.className).toContain('top-11');
    expect(wrapper.className).not.toMatch(/(^|\s)top-3(\s|$)/);
    expect(wrapper.className).toContain('right-2');
  };

  it('seats Show panels below the strip', () => {
    setViewportWidth(1280);
    useEditorStore.setState({ hubOpen: false, showPanels: false, zenMode: false });
    render(<AppShell />);

    expectClearsTheStrip(stageWrapperOf(screen.getByRole('button', { name: 'Show panels' })));
  });

  it('seats the narrow Inspector trigger below the strip, open or closed', async () => {
    setViewportWidth(480);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);

    const trigger = await screen.findByRole('button', { name: 'Open Adjust drawer' });
    const wrapper = stageWrapperOf(trigger);
    expectClearsTheStrip(wrapper);

    // The hidden branch is a separate class string and drifted on its own once.
    fireEvent.click(trigger);
    await waitFor(() => { expect(wrapper.className).toContain('invisible'); });
    expectClearsTheStrip(wrapper);
  });
});

/**
 * D3-2 — the stage's own gutters, published for `fixed` chrome that must not
 * stand on somebody else's content. Each case below is one branch of the grid
 * template these variables mirror; if the template gains a branch and this does
 * not, a floating overlay lands inside a dock again.
 */
describe('AppShell editor stage gutters', () => {
  // These cases drive dock state the shared `afterEach` does not own, so they
  // restore it themselves rather than leaking a hidden dock into later suites.
  const dockDefaults = {
    panelWidth: useEditorStore.getState().panelWidth,
    showPanels: useEditorStore.getState().showPanels,
  };
  const agentWidthDefault = useAgentWorkspaceStore.getState().width;
  afterEach(() => {
    useEditorStore.setState(dockDefaults);
    useAgentWorkspaceStore.setState({ width: agentWidthDefault });
  });

  const gutters = () => {
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    return {
      bottom: chrome?.style.getPropertyValue('--editor-bottom-gutter'),
      right: chrome?.style.getPropertyValue('--editor-right-gutter'),
    };
  };

  it('subtracts the panel dock and the status bar in the ordinary editor', () => {
    setViewportWidth(1280);
    useEditorStore.setState({ hubOpen: false, panelWidth: 288, showPanels: true, zenMode: false });
    render(<AppShell />);

    // 288 px of dock plus its 4 px resize handle — the same two terms the grid
    // template spends on that column.
    expect(gutters()).toEqual({ bottom: 'var(--statusbar-h)', right: '292px' });
  });

  it('keeps the right gutter at zero when the dock is hidden or is a narrow sheet', () => {
    setViewportWidth(1280);
    useEditorStore.setState({ hubOpen: false, panelWidth: 288, showPanels: false, zenMode: false });
    const hidden = render(<AppShell />);
    expect(gutters()).toEqual({ bottom: 'var(--statusbar-h)', right: '0px' });
    hidden.unmount();

    // Below the narrow threshold the dock is a temporary sheet, so the template
    // draws no right column at all even while `showPanels` is set: an overlay
    // inset by a dock that is not there would float in the middle of the photo.
    setViewportWidth(375);
    useEditorStore.setState({ showPanels: true });
    render(<AppShell />);
    expect(gutters()).toEqual({ bottom: 'var(--statusbar-h)', right: '0px' });
  });

  it('subtracts the Ask column while the agent holds the right column', async () => {
    setViewportWidth(1280);
    useEditorStore.setState({ hubOpen: false, showPanels: false, zenMode: false });
    useAgentWorkspaceStore.setState({ editorPanelsVisible: false, open: true, width: 460 });
    render(<AppShell />);

    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    expect(shell.dataset.editorPanels).toBe('false');
    expect(gutters()).toEqual({ bottom: 'var(--statusbar-h)', right: '464px' });
  });

  it('draws neither gutter in Zen or in the Hub, where the stage draws neither row', () => {
    setViewportWidth(1280);
    useEditorStore.setState({ hubOpen: false, panelWidth: 288, showPanels: true, zenMode: true });
    const zen = render(<AppShell />);
    expect(gutters()).toEqual({ bottom: '0px', right: '0px' });
    zen.unmount();

    useEditorStore.setState({ hubOpen: true, zenMode: false });
    render(<AppShell />);
    expect(gutters()).toEqual({ bottom: '0px', right: '0px' });
  });
});

/**
 * R16 — this suite used to be pinned ahead of the Studio-recovery cases: one of
 * them armed the terminal, un-resettable publication witness, after which every
 * later AppShell render in this module mounted an alertdialog that
 * `aria-hidden`s the rest of the tree, so these role queries found nothing. That
 * case now lives in `AppShell.studioRecoveryWitness.test.tsx`, and this suite
 * running last — role queries and all — is the proof that nothing here poisons
 * the accessibility tree for what follows it.
 */
describe('AppShell optional Ask workspace load failure', () => {
  it('keeps the editor and its unsaved work usable when the optional Ask chunk never loads', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setViewportWidth(720);
    const opener = document.createElement('button');
    opener.textContent = 'Open Ask';
    document.body.append(opener);
    opener.focus();
    useEditorStore.setState({ hubOpen: false, zenMode: false });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    agentShellLoad.failure = new TypeError('Failed to fetch dynamically imported module: /assets/agent-run-DEADBEEF.js');

    render(<AppShell />);

    const recovery = await screen.findByRole('dialog', { name: ASK_WORKSPACE_LOAD_COPY.title });
    expect(within(recovery).getByRole('alert').textContent).toContain(LAZY_SURFACE_COPY.message('Ask'));
    expect(within(recovery).getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.retry })).toBeTruthy();
    expect(screen.queryByTestId('mock-agent-workspace-shell')).toBeNull();
    // The editor is outside the boundary and stays mounted throughout.
    expect(document.querySelector('#canvas-workspace')).not.toBeNull();

    fireEvent.click(within(recovery).getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.returnToEditor }));
    await waitFor(() => expect(useAgentWorkspaceStore.getState().open).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(document.querySelector('#canvas-workspace')).not.toBeNull();
    opener.remove();
    // Nothing else in this file restores mocks, so an unrestored spy would mute
    // every console.error the eleven cases below raise.
    consoleError.mockRestore();
  });
});

describe('AppShell service-worker update notice', () => {
  afterEach(() => {
    cleanup();
    canvasActionsMock.value = null;
    useServiceWorkerUpdateStore.setState({
      noticeDismissed: false,
      reloading: false,
      reload: () => {},
      updateReady: false,
    });
    setActiveAutomationJobInTab(false);
  });

  it('raises the update as a condition-ending toast with a Reload action, takes no grid row, and raises it once', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({ ok: true, saved: 0, failed: [] }));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: false });
      render(<AppShell />);
      expect((document.querySelector('.app-chrome') as HTMLElement).style.gridTemplateRows).not.toContain('var(--editor-notice-h)');
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      expect(showToast).toHaveBeenCalledTimes(1);
      const [message, tone, action, , policy] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }, unknown, { ending: unknown }];
      expect(message).toBe('A new version of GIMPshop Web is ready. Reload saves a recovery copy of unsaved work first, but clears Undo history.');
      expect(tone).toBe('info');
      expect(policy.ending).toEqual({ kind: 'condition', key: 'service-worker-update' });
      expect(action.label).toBe('Reload');
      act(() => {
        action.run();
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(showToast).toHaveBeenCalledTimes(2);
      expect(showToast.mock.calls[1]?.[0]).toBe(SERVICE_WORKER_RELOAD_SAVING_TOAST_MESSAGE);

      act(() => {
        markServiceWorkerUpdateReady(vi.fn());
      });
      expect(showToast).toHaveBeenCalledTimes(2);
      expect(
        showToast.mock.calls.filter(([msg]) => msg === SERVICE_WORKER_UPDATE_TOAST_MESSAGE),
      ).toHaveLength(1);
    } finally {
      unregisterWriter();
    }
  });

  it('awaits flushRecoveryCheckpoint before reloading on update', async () => {
    let resolveFlush = null as ((result: RecoveryCheckpointResult) => void) | null;
    const flush = vi.fn(() => new Promise<RecoveryCheckpointResult>((resolve) => {
      resolveFlush = resolve;
    }));
    const unregisterWriter = registerRecoveryCheckpointWriter(flush);
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      expect(flush).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
      expect(useServiceWorkerUpdateStore.getState().reloading).toBe(true);
      const savingCall = showToast.mock.calls.find(([msg]) => msg === SERVICE_WORKER_RELOAD_SAVING_TOAST_MESSAGE);
      expect(savingCall).toBeTruthy();
      expect((savingCall?.[4] as { ending: unknown }).ending).toEqual({
        kind: 'condition',
        key: SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
      });

      act(() => {
        resolveFlush?.({ ok: true, saved: 1, failed: [] });
      });

      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(useServiceWorkerUpdateStore.getState().reloading).toBe(false);
    } finally {
      unregisterWriter();
      useEditorStore.setState({ dirty: false });
    }
  });

  it('opens Reload to Update confirmation when recovery checkpoint fails and reloads only on Reload Anyway', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({
      ok: false,
      saved: 0,
      failed: ['Poster'],
    }));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(dialog.textContent).toContain('Could not save a recovery copy for “Poster”. Reloading now will discard unsaved edits.');
      expect(reload).not.toHaveBeenCalled();

      // Clicking Stay closes the dialog without reloading and re-offers the update toast.
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Reload to Update?' })).toBeNull());
      expect(reload).not.toHaveBeenCalled();
      const reofferedCalls = showToast.mock.calls.filter(([msg]) => msg === SERVICE_WORKER_UPDATE_TOAST_MESSAGE);
      expect(reofferedCalls).toHaveLength(2);

      // Triggering Reload from the re-offered toast and confirming Reload Anyway performs the reload.
      const [, , reofferedAction] = reofferedCalls[1] as [string, string, { label: string; run: () => void }];
      act(() => {
        reofferedAction.run();
      });
      const secondDialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      fireEvent.click(within(secondDialog).getByRole('button', { name: 'Reload Anyway' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      unregisterWriter();
      useEditorStore.setState({ dirty: false });
    }
  });

  it('stops the update reload and says so when the recovery copy never finishes writing', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(() => new Promise<RecoveryCheckpointResult>(() => {}));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true });
      render(<AppShell />);
      const reload = vi.fn();
      act(() => {
        markServiceWorkerUpdateReady(reload);
      });
      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      vi.useFakeTimers();
      act(() => {
        action.run();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SERVICE_WORKER_RELOAD_CHECKPOINT_TIMEOUT_MS);
      });
      vi.useRealTimers();
      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(dialog.textContent).toContain('Saving a recovery copy of your open work did not finish.');
      expect(reload).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reload Anyway' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      vi.useRealTimers();
      unregisterWriter();
      useEditorStore.setState({ dirty: false });
    }
  });

  it('routes Reload through guardExportDeparture when an export is running', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({ ok: true, saved: 0, failed: [] }));
    let proceedAfterExportGuard = null as (() => void) | null;
    const unregisterExportGuard = registerExportDepartureGuard((proceed) => {
      proceedAfterExportGuard = proceed;
    });
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: false });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      expect(proceedAfterExportGuard).not.toBeNull();
      expect(reload).not.toHaveBeenCalled();

      act(() => {
        proceedAfterExportGuard?.();
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      unregisterExportGuard();
      unregisterWriter();
    }
  });

  it('re-offers the update toast when export departure is cancelled', () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({ ok: true, saved: 0, failed: [] }));
    let cancelExportGuard = null as (() => void) | null;
    const unregisterExportGuard = registerExportDepartureGuard((_proceed, onCancel) => {
      cancelExportGuard = onCancel ?? null;
    });
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: false });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });
      expect(cancelExportGuard).not.toBeNull();

      act(() => {
        cancelExportGuard?.();
      });

      const updateCalls = showToast.mock.calls.filter(([msg]) => msg === SERVICE_WORKER_UPDATE_TOAST_MESSAGE);
      expect(updateCalls).toHaveLength(2);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      unregisterExportGuard();
      unregisterWriter();
    }
  });

  it('warns before reloading when a batch job is running in this tab and runs the same guarded flow via requestServiceWorkerUpdateReload', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({ ok: true, saved: 0, failed: [] }));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: false });
      setActiveAutomationJobInTab(true);
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      // Trigger through the imperative entry point used by AboutDialog.
      act(() => {
        requestServiceWorkerUpdateReload();
      });

      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(dialog.textContent).toContain('A batch run is still in progress. Reloading now will pause it.');
      expect(reload).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Reload to Update?' })).toBeNull());
      expect(reload).not.toHaveBeenCalled();
      expect(
        showToast.mock.calls.filter(([msg]) => msg === SERVICE_WORKER_UPDATE_TOAST_MESSAGE),
      ).toHaveLength(2);
    } finally {
      setActiveAutomationJobInTab(false);
      unregisterWriter();
    }
  });

  it('still flushes recovery and asks before reloading when a live Ask group run is in progress', async () => {
    const flush = vi.fn(async (): Promise<RecoveryCheckpointResult> => ({ ok: true, saved: 1, failed: [] }));
    const unregisterWriter = registerRecoveryCheckpointWriter(flush);
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true });
      publishGroupEngineBoard({ projectId: 'p1', jobId: 'job-1', phase: 'first-sending', count: 3, sent: 1, cameBack: 0 });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(flush).toHaveBeenCalledTimes(1);
      expect(dialog.textContent).toContain('An Ask run is still in progress. Reloading now will stop it and discard unkept results.');
      expect(reload).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Reload to Update?' })).toBeNull());
      expect(reload).not.toHaveBeenCalled();

      act(() => {
        action.run();
      });
      const secondDialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      fireEvent.click(within(secondDialog).getByRole('button', { name: 'Reload Anyway' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      publishGroupEngineBoard(null);
      unregisterWriter();
      useEditorStore.setState({ dirty: false });
    }
  });

  it('combines multi-tab recovery failure names and active Ask isolation warning in Reload to Update', async () => {
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({
      ok: false,
      saved: 0,
      failed: ['Poster', 'Banner'],
    }));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true, automationDocumentIsolationActive: true });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(dialog.textContent).toContain('Could not save a recovery copy for “Poster”, “Banner”. Reloading now will discard unsaved edits.');
      expect(dialog.textContent).toContain('An Ask run is still in progress. Reloading now will stop it and discard unkept results.');
      expect(reload).not.toHaveBeenCalled();
    } finally {
      unregisterWriter();
      useEditorStore.setState({ dirty: false, automationDocumentIsolationActive: false });
    }
  });

  it('blocks reload when a background tab is dirty and recovery fails without tab names, but reloads cleanly when all tabs are clean', async () => {
    const previousTabs = useDocumentTabsStore.getState();
    const unregisterWriter = registerRecoveryCheckpointWriter(async () => ({ ok: false, saved: 0, failed: [] }));
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      // Active tab is clean, but a background tab is dirty.
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: false });
      useDocumentTabsStore.setState({
        tabs: [
          { id: 'bg-dirty', title: 'Background', kind: 'document', dirty: true, memoryBytes: 0, session: { dirty: true } as never },
        ],
        activeTabId: 'clean-active',
      });
      render(<AppShell />);
      const reload = vi.fn();

      act(() => {
        markServiceWorkerUpdateReady(reload);
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      act(() => {
        action.run();
      });

      const dialog = await screen.findByRole('alertdialog', { name: 'Reload to Update?' });
      expect(dialog.textContent).toContain('Could not save a recovery copy of your open work. Reloading now will discard unsaved edits.');
      expect(reload).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Reload to Update?' })).toBeNull());

      // Once all tabs are clean, a writer returning ok:false with no failed tabs does not block reload.
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      act(() => {
        action.run();
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      unregisterWriter();
      useDocumentTabsStore.setState(previousTabs, true);
    }
  });

  it('deduplicates concurrent Reload clicks during checkpoint flush and re-flushes if reload stays alive after a cancelled beforeunload', async () => {
    let resolveFlush = null as ((result: RecoveryCheckpointResult) => void) | null;
    const flush = vi.fn(() => new Promise<RecoveryCheckpointResult>((resolve) => {
      resolveFlush = resolve;
    }));
    const unregisterWriter = registerRecoveryCheckpointWriter(flush);
    const reload = vi.fn();
    try {
      const showToast = vi.fn();
      canvasActionsMock.value = { showToast };
      setViewportWidth(1440);
      useEditorStore.setState({ hubOpen: false, zenMode: false, dirty: true });
      render(<AppShell />);

      // Wire real watchForServiceWorkerUpdate so the cancelled-beforeunload guard in swUpdate is exercised end to end.
      const stateListeners: Array<() => void> = [];
      const worker: ObservableServiceWorker = {
        state: 'installed',
        addEventListener: (_type, listener) => { stateListeners.push(listener); },
      };
      const registration: ObservableServiceWorkerRegistration = {
        installing: null,
        waiting: worker,
        addEventListener: () => {},
      };
      const container: ObservableServiceWorkerContainer = {
        controller: { scriptURL: 'sw.js' },
        addEventListener: () => {},
      };
      act(() => {
        watchForServiceWorkerUpdate(registration, markServiceWorkerUpdateReady, { container, reload });
      });

      const [, , action] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }];
      // Clicking Reload twice while flush is in flight starts only one flush.
      act(() => {
        action.run();
        action.run();
      });
      expect(flush).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();

      act(() => {
        resolveFlush?.({ ok: true, saved: 1, failed: [] });
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

      // Page stays alive (user cancelled browser beforeunload prompt); after the tick, Reload works again and flushes fresh.
      await new Promise((resolve) => setTimeout(resolve, 0));
      act(() => {
        action.run();
      });
      expect(flush).toHaveBeenCalledTimes(2);
      act(() => {
        resolveFlush?.({ ok: true, saved: 1, failed: [] });
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    } finally {
      unregisterWriter();
      useEditorStore.setState({ dirty: false });
    }
  });
});

describe('AppShell zen entry announcement', () => {
  afterEach(() => {
    useEditorStore.setState({ hubOpen: false, zenMode: false });
  });

  it('announces zen mode to screen readers only; the Exit control carries the shortcut', () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, zenMode: true });
    render(<AppShell />);
    const status = screen.getByText('Zen mode. Press F or Esc to exit.');
    expect(status.className).toContain('sr-only');
    expect(status.getAttribute('role')).toBe('status');
    expect(screen.getByRole('button', { name: 'Exit Zen Mode' })).toBeTruthy();
  });
});

describe('AppShell hub notice seat row', () => {
  afterEach(() => {
    useEditorStore.setState({ hubOpen: false, zenMode: false });
  });

  it('gives the hub a notice row that CSS collapses while the seat is empty, and the editor seat floats without a row', () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, zenMode: false });
    const hub = render(<AppShell />);
    const hubChrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(hubChrome?.dataset.hubOpen).toBe('true');
    expect(hubChrome?.style.gridTemplateRows).toContain('var(--hub-notice-row)');
    expect(hubChrome?.style.gridTemplateRows).not.toContain('var(--editor-notice-h)');
    hub.unmount();

    useEditorStore.setState({ hubOpen: false, zenMode: false });
    render(<AppShell />);
    const editorChrome = document.querySelector<HTMLElement>('.app-chrome');
    expect(editorChrome?.dataset.hubOpen).toBe('false');
    expect(editorChrome?.style.gridTemplateRows).not.toContain('var(--editor-notice-h)');
    expect(editorChrome?.style.gridTemplateRows).toBe('var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)');
    expect(editorChrome?.style.gridTemplateRows).not.toContain('var(--hub-notice-row)');
  });
});

describe('AppShell focus handoff', () => {
  // Opening a document from the Project Hub unmounts the card that was
  // activated, and entering Zen mode unmounts the whole chrome row; neither
  // handed focus on, so the first gesture of every keyboard session ended with
  // `document.activeElement === document.body`. jsdom runs a real frame loop
  // under vitest's `pretendToBeVisual`, so the deferred restore is awaited
  // rather than stubbed.
  async function flushFrames(): Promise<void> {
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      });
    });
  }

  it('focuses the canvas workspace when leaving the hub drops focus on body', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, showPanels: true, zenMode: false });
    render(<AppShell />);
    expect(document.activeElement).toBe(document.body);

    act(() => {
      useEditorStore.setState({ hubOpen: false });
    });
    await flushFrames();

    expect(document.activeElement?.id).toBe('canvas-workspace');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('leaves a still-connected element alone when the hub closes', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, showPanels: true, zenMode: false });
    render(<AppShell />);

    const holder = document.createElement('button');
    holder.textContent = 'Held by the user';
    document.body.append(holder);
    holder.focus();

    act(() => {
      useEditorStore.setState({ hubOpen: false });
    });
    await flushFrames();

    expect(document.activeElement).toBe(holder);
    holder.remove();
  });

  it('keeps a deliberate same-mount focus claim after the hub handoff queues', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, showPanels: true, zenMode: false });
    render(<AppShell />);

    act(() => {
      useEditorStore.setState({ hubOpen: false });
    });
    const holder = document.createElement('button');
    holder.textContent = 'New focus claim';
    document.body.append(holder);
    holder.focus();
    await flushFrames();

    expect(document.activeElement).toBe(holder);
    holder.remove();
  });

  it('cancels a hub handoff frame before a new tree can focus its canvas', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: true, showPanels: true, zenMode: false });
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      nextFrame += 1;
      callbacks.set(nextFrame, callback);
      return nextFrame;
    });
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame');
    const closing = render(<AppShell />);

    try {
      act(() => {
        useEditorStore.setState({ hubOpen: false });
      });
      const frameId = nextFrame;
      const obsolete = callbacks.get(frameId);
      expect(obsolete).toBeTruthy();
      closing.unmount();
      expect(cancelFrame).toHaveBeenCalledWith(frameId);
      setViewportWidth(699);
      render(<AppShell />);
      const nextCanvas = document.getElementById('canvas-workspace');
      expect(nextCanvas).toBeTruthy();
      expect(document.activeElement).toBe(document.body);
      obsolete?.(performance.now());
      expect(document.activeElement).toBe(document.body);
      expect(document.activeElement).not.toBe(nextCanvas);
    } finally {
      requestFrame.mockRestore();
      cancelFrame.mockRestore();
    }
  });

  it('focuses the canvas workspace when entering Zen mode drops focus', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);
    expect(document.activeElement).toBe(document.body);

    act(() => {
      useEditorStore.setState({ zenMode: true });
    });
    await flushFrames();

    expect(document.activeElement?.id).toBe('canvas-workspace');
  });

  it('does not fire on the reverse transitions', async () => {
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: true });
    render(<AppShell />);
    expect(document.activeElement).toBe(document.body);

    // Entering the hub is the user going somewhere deliberately, and leaving
    // Zen mode restores the chrome the user already had; neither is a hole.
    act(() => {
      useEditorStore.setState({ hubOpen: true });
    });
    await flushFrames();
    expect(document.activeElement).toBe(document.body);

    act(() => {
      useEditorStore.setState({ zenMode: false });
    });
    await flushFrames();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('AppShell history announcer', () => {
  // `store.undo()` changed the document and both stacks and published nothing:
  // a screen-reader user pressed Cmd+Z and could not tell whether anything had
  // happened. The announcer speaks only on the exactly mirrored move, so the
  // history machine's other stack transitions — a push that clears redo, a
  // depth trim, a sanitize, a branch detach — stay silent.
  function command(label: string): Command {
    return { label, do: () => {}, undo: () => {} };
  }

  // The guard reads command IDENTITY, not stack arithmetic, so these fixtures
  // are moved between the stacks exactly as `undoCommand`/`redoCommand` move
  // the real objects. Building a fresh object per state would be a different
  // transition than the one the store performs.
  function historyWith(undoStack: readonly Command[], redoStack: readonly Command[]) {
    return { ...createHistoryState(), redoStack: [...redoStack], undoStack: [...undoStack] };
  }

  function spoken(): string {
    const region = screen
      .getAllByRole('status')
      .find((node) => node.className.includes('sr-only'));
    return (region?.textContent ?? '').replaceAll(HISTORY_ANNOUNCEMENT_REPEAT_MARK, '');
  }

  function announcerText(): string {
    const region = screen
      .getAllByRole('status')
      .find((node) => node.className.includes('sr-only'));
    return region?.textContent ?? '';
  }

  it('is mounted and silent until a step is actually taken back', () => {
    const brush = command('Brush stroke');
    const addLayer = command('Add layer');
    setViewportWidth(1440);
    useEditorStore.setState({
      hubOpen: false,
      history: historyWith([brush, addLayer], []),
      zenMode: false,
    });
    render(<AppShell />);

    expect(spoken()).toBe('');

    act(() => {
      useEditorStore.setState({ history: historyWith([brush], [addLayer]) });
    });

    expect(spoken()).toBe(APP_SHELL_HISTORY_COPY.undone('Add layer'));

    act(() => {
      useEditorStore.setState({ history: historyWith([brush, addLayer], []) });
    });

    expect(spoken()).toBe(APP_SHELL_HISTORY_COPY.redone('Add layer'));
  });

  it('makes two identical undos two content changes', () => {
    const first = command('Brush stroke');
    const second = command('Brush stroke');
    setViewportWidth(1440);
    useEditorStore.setState({
      hubOpen: false,
      history: historyWith([first, second], []),
      zenMode: false,
    });
    render(<AppShell />);

    act(() => {
      useEditorStore.setState({ history: historyWith([first], [second]) });
    });
    const firstText = announcerText();

    act(() => {
      useEditorStore.setState({ history: historyWith([], [second, first]) });
    });
    const secondText = announcerText();

    expect(spoken()).toBe(APP_SHELL_HISTORY_COPY.undone('Brush stroke'));
    // Same sentence, different DOM text: an unchanged live region is announced
    // by nothing, and the second undo is a real event.
    expect(secondText).not.toBe(firstText);
  });

  it('stays silent on every stack move that is not an undo or a redo', () => {
    const brush = command('Brush stroke');
    const addLayer = command('Add layer');
    const crop = command('Crop');
    setViewportWidth(1440);
    useEditorStore.setState({
      hubOpen: false,
      history: historyWith([brush], [addLayer]),
      zenMode: false,
    });
    render(<AppShell />);

    // A divergent edit made after exactly one undo: it pushes onto undo and
    // clears a one-entry redo stack, which is arithmetically identical to a
    // redo. Reading stack lengths alone, the app said "Redid Crop." about a
    // command the user never redid.
    act(() => {
      useEditorStore.setState({ history: historyWith([brush, crop], []) });
    });
    expect(spoken()).toBe('');

    // A depth or memory trim drops the far end without touching redo.
    act(() => {
      useEditorStore.setState({ history: historyWith([crop], []) });
    });
    expect(spoken()).toBe('');

    // A branch detach clears both.
    act(() => {
      useEditorStore.setState({ history: historyWith([], []) });
    });
    expect(spoken()).toBe('');
  });

  it('does not narrate an agent’s own revert loop', () => {
    const brush = command('Brush stroke');
    const addLayer = command('Add layer');
    setViewportWidth(1440);
    useEditorStore.setState({
      automationDocumentIsolationActive: true,
      hubOpen: false,
      history: historyWith([brush, addLayer], []),
      zenMode: false,
    });
    render(<AppShell />);

    act(() => {
      useEditorStore.setState({ history: historyWith([brush], [addLayer]) });
    });

    expect(spoken()).toBe('');
  });
});

/**
 * UX8 U8-C — the editor chrome's five Suspense seats.
 *
 * A source contract rather than a render one, and deliberately so: the thing
 * under test is a fallback, which a passing jsdom render never shows. These
 * assertions are what stands between the tree and a silent return to
 * `fallback={null}` — the state round 7's e2e caught as `#canvas-workspace`
 * measuring 52 × 38 (`--toolbar-w` by `--optionsbar-h` less `<main>`'s 2px
 * `border-y`) until the chunk resolved. The tracks were never missing: a `null`
 * fallback renders no grid item, so every sibling after it slid one track
 * earlier and the canvas stage landed in the tool rail's column.
 */
describe('AppShell editor-chrome Suspense seats', () => {
  const APP_SHELL_SOURCE = readFileSync(
    resolve(import.meta.dirname, 'AppShell.tsx'),
    'utf8',
  );
  const EDITOR_CHROME_SOURCE = readFileSync(
    resolve(import.meta.dirname, 'EditorChrome.tsx'),
    'utf8',
  );

  const CHROME_SEATS = [
    { component: 'ToolOptionsBar', seat: 'options' },
    { component: 'Toolbar', seat: 'rail' },
    { component: 'DocumentTabStrip', seat: 'tabs' },
    { component: 'PanelDock', seat: 'dock' },
    { component: 'StatusBar', seat: 'status' },
  ] as const;

  it.each(CHROME_SEATS)(
    'gives $component a $seat skeleton to hold its seat while the chunk loads',
    ({ component, seat }) => {
      expect(APP_SHELL_SOURCE).toMatch(
        new RegExp(
          `<Suspense fallback=\\{<EditorChromeSkeleton seat="${seat}" />\\}>\\s*\\n\\s*<${component}\\b[^>]* />`,
        ),
      );
    },
  );

  it('leaves no null fallback anywhere between the menu bar and the status bar', () => {
    const chromeStart = APP_SHELL_SOURCE.indexOf('<MenuBar />');
    const chromeEnd = APP_SHELL_SOURCE.indexOf('<StatusBar />');

    expect(chromeStart).toBeGreaterThan(-1);
    expect(chromeEnd).toBeGreaterThan(chromeStart);
    // Bounded on purpose. `AutomationRoot` above this span and
    // `AutomationWorkspaceHost` below it render no visible surface and seat
    // nothing, so `null` is the honest fallback there and stays allowed; so does
    // the narrow dock drawer's own boundary further down, which U8-C does not own.
    expect(APP_SHELL_SOURCE.slice(chromeStart, chromeEnd)).not.toContain(
      'fallback={null}',
    );
  });

  it('keeps the skeleton in the boot chunk instead of behind the chunk it covers', () => {
    // A Suspense fallback cannot be lazy: it has to be resident before the
    // boundary suspends. Importing it from the `EditorChrome` barrel would pull
    // the whole chrome graph — the panel graph included — back into every cold
    // boot, which is the exact cost that barrel exists to avoid.
    expect(APP_SHELL_SOURCE).toContain(
      "import { EditorChromeSkeleton } from '@/ui/layout/EditorChromeSkeleton';",
    );
    expect(EDITOR_CHROME_SOURCE).not.toContain('EditorChromeSkeleton');
  });

  it('warms editor chrome on editor entry intent without scheduling it at Hub mount', () => {
    expect(APP_SHELL_SOURCE).toContain('registerEditorEntryWarmup(warmEditorChromeSurfaces)');
    expect(APP_SHELL_SOURCE).not.toMatch(/(?:requestIdleCallback|setTimeout)\(warmEditorChromeSurfaces\b/);
  });
});

it('keeps a closed Ask mounted with its words while returning the row to the dock', async () => {
  setViewportWidth(1440);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true });
  useAgentWorkspaceStore.getState().openWorkspace();
  render(<AppShell />);
  const shell = await screen.findByTestId('mock-agent-workspace-shell');
  const composer = screen.getByRole('textbox', { name: 'Agent Run goal' });
  fireEvent.change(composer, { target: { value: 'Keep the unsubmitted direction' } });
  act(() => useAgentWorkspaceStore.getState().closeWorkspace());
  expect(shell.isConnected).toBe(true);
  expect(shell.closest('.hidden')).not.toBeNull();
  expect(document.querySelector('main')?.getAttribute('data-agent-workspace')).toBe('closed');
  await screen.findByRole('button', { name: 'Panel dock action' });
  act(() => useAgentWorkspaceStore.getState().openWorkspace());
  expect(screen.getByRole('textbox', { name: 'Agent Run goal' })).toBe(composer);
  expect((composer as HTMLTextAreaElement).value).toBe('Keep the unsubmitted direction');
});

describe('automatic photo presentation', () => {
  it.each(['success', 'offline', 'replaced', 'hub', 'closed'] as const)('reveals only a current photo after %s', async outcome => {
    setViewportWidth(1440);
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const photo = createBlankDocument(100, 100, 'Imported photo');
    useEditorStore.setState({ document: photo, hubOpen: false, zenMode: false, showPanels: true, panelWidth: 288 });
    useAgentWorkspaceStore.setState({ surface: 'ask', showAskOnPhotoOpen: true, pendingPhotoId: photo.id });
    let finish: ((available: boolean) => void) | undefined;
    const cancel = vi.fn();
    const load = vi.spyOn(photoOpening, 'loadAskAtIdle').mockImplementation((_load, settled) => { finish = settled; return cancel; });
    try {
      render(<AppShell />);
      expect(finish).toBeDefined();
      expect(useAgentWorkspaceStore.getState().open).toBe(false);
      const contextualPortal = document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID);
      expect(contextualPortal?.hidden).toBe(true);
      if (outcome === 'replaced') act(() => useEditorStore.setState({ document: createBlankDocument(100, 100) }));
      if (outcome === 'hub') act(() => useEditorStore.setState({ hubOpen: true }));
      if (outcome === 'closed') act(() => useAgentWorkspaceStore.getState().closeWorkspace());
      act(() => finish!(outcome !== 'offline'));
      expect(useAgentWorkspaceStore.getState().open).toBe(outcome === 'success');
      expect(useAgentWorkspaceStore.getState().pendingPhotoId).toBeNull();
      expect(contextualPortal?.hidden).toBe(outcome === 'hub');
      if (outcome === 'hub') {
        act(() => useEditorStore.setState({ hubOpen: false }));
        expect(useAgentWorkspaceStore.getState().open).toBe(false);
        expect(contextualPortal?.hidden).toBe(false);
      }
      if (outcome === 'success') await screen.findByTestId('mock-agent-workspace-shell');
      else expect(screen.queryByTestId('mock-agent-workspace-shell')).toBeNull();
    } finally { load.mockRestore(); }
  });

  it.each(['narrow', 'short', 'panels-hidden', 'dock-hidden'] as const)('does not fetch or open for %s', mode => {
    setViewportWidth(mode === 'narrow' ? 1279 : 1440);
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: mode === 'short' ? 640 : 900 });
    const photo = createBlankDocument(100, 100, 'Imported photo');
    useEditorStore.setState({ document: photo, hubOpen: false, zenMode: false, showPanels: mode !== 'panels-hidden', panelWidth: 288 });
    useAgentWorkspaceStore.setState({ surface: 'ask', pendingPhotoId: photo.id, showAskOnPhotoOpen: true, dockBesideAsk: mode !== 'dock-hidden' });
    const load = vi.spyOn(photoOpening, 'loadAskAtIdle');
    try {
      render(<AppShell />);
      expect(load).not.toHaveBeenCalled();
      expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, pendingPhotoId: null });
    } finally { load.mockRestore(); }
  });
});

it('rechecks live navigation before a chunk completes in the same event', async () => {
  setViewportWidth(1440);
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  const photo = createBlankDocument(100, 100);
  useEditorStore.setState({ document: photo, hubOpen: false, zenMode: false, showPanels: true, panelWidth: 288 });
  useAgentWorkspaceStore.setState({ surface: 'ask', showAskOnPhotoOpen: true, pendingPhotoId: photo.id });
  let finish: ((available: boolean) => void) | undefined;
  const load = vi.spyOn(photoOpening, 'loadAskAtIdle').mockImplementation((_load, settled) => { finish = settled; return vi.fn(); });
  try {
    render(<AppShell />);
    act(() => { useEditorStore.setState({ hubOpen: true }); finish!(true); });
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  } finally { load.mockRestore(); }
});

it('seats project-scoped Ask beside the open Project Hub and hides it when leaving that project', async () => {
  setViewportWidth(1440);
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'dropped-project' });
  useEditorStore.setState({ hubOpen: true, zenMode: false, showPanels: true });
  useAgentWorkspaceStore.setState({ open: false, surface: 'ask', projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, width: 380 });
  useAgentWorkspaceStore.getState().openHubProjectAsk('dropped-project');
  try {
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const host = shell.closest<HTMLElement>('[data-agent-workspace-preserved]');
    expect(host?.dataset.agentWorkspacePreserved).toBe('visible');
    expect(shell.dataset.active).toBe('true');
    expect(document.querySelector('main')?.style.gridTemplateColumns).toBe('minmax(0, 1fr) 4px 380px');

    act(() => {
      setViewportWidth(1280);
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(shell.dataset.active).toBe('true');
    expect(document.querySelector('main')?.dataset.agentWorkspace).toBe('column');
    expect(document.querySelector('main')?.style.gridTemplateColumns).toBe('minmax(0, 1fr) 4px 380px');

    act(() => useLibraryStore.setState({ hubProjectId: null }));
    await waitFor(() => expect(host?.dataset.agentWorkspacePreserved).toBe('hidden'));
    expect(shell.dataset.active).toBe('false');
    expect(document.querySelector('main')?.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
  } finally {
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
    useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
  }
});

it('ends Hub Ask when backing out and restores the editor’s Ask context when returning to an editor tab', async () => {
  setViewportWidth(1440);
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  const editorPhoto = createBlankDocument(16, 16, 'Editor photo');
  useEditorStore.setState({ document: editorPhoto, hubOpen: false, zenMode: false, showPanels: true });
  useAgentWorkspaceStore.setState({ open: true, retained: true, surface: 'ask', projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, showAskOnPhotoOpen: true, width: 380 });
  try {
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    expect(shell.dataset.active).toBe('true');

    // Enter Hub, create/select a dropped project, and open Hub Ask on it.
    act(() => {
      useEditorStore.setState({ hubOpen: true });
      useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'dropped-project' });
    });
    const { openHubAskEntry } = await import('@/lib/shell/askEntryRouting');
    act(() => { openHubAskEntry(true, 'dropped-project'); });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      hubAskProjectId: 'dropped-project',
      projectScopeId: 'dropped-project',
    });

    // Back out of the dropped project's grid, then return to the editor tab.
    act(() => useLibraryStore.setState({ hubProjectId: null }));
    act(() => useEditorStore.setState({ hubOpen: false }));

    await waitFor(() => expect(shell.dataset.active).toBe('true'));
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: true,
      hubAskProjectId: null,
      projectScopeId: null,
      showAskOnPhotoOpen: true,
    });

    // Also verify when editor Ask was closed before entering the Hub.
    act(() => {
      useAgentWorkspaceStore.getState().closeWorkspace();
      useEditorStore.setState({ hubOpen: true });
      useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'second-dropped-project' });
      openHubAskEntry(true, 'second-dropped-project');
    });
    expect(shell.dataset.active).toBe('true');
    act(() => useLibraryStore.setState({ hubProjectId: null }));
    act(() => useEditorStore.setState({ hubOpen: false }));
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: false,
      hubAskProjectId: null,
      projectScopeId: null,
      showAskOnPhotoOpen: false,
    });
  } finally {
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
    useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
  }
});

it('seats Ask over Start and Recents during a sending group run even when editor Ask is closed, and dismissing does not clear editor Ask', async () => {
  const { publishGroupEngineBoard, reopenAskForHubGroupRun } = await import('@/ui/projects/group-engine/groupEngineBoard');
  setViewportWidth(1440);
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  useEditorStore.setState({ hubOpen: true, zenMode: false, showPanels: true });
  useLibraryStore.setState({ hubSection: 'start', hubProjectId: 'p1' });
  useAgentWorkspaceStore.setState({ open: false, retained: true, surface: 'ask', showAskOnPhotoOpen: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, width: 380 });
  try {
    render(<AppShell />);
    const shell = await screen.findByTestId('mock-agent-workspace-shell');
    const host = shell.closest<HTMLElement>('[data-agent-workspace-preserved]');
    expect(shell.dataset.active).toBe('false');
    expect(host?.className).toBe('hidden');

    act(() => publishGroupEngineBoard({ projectId: 'p1', jobId: 'job-1', phase: 'first-sending', count: 4, sent: 1, cameBack: 0 }));
    expect(shell.dataset.active).toBe('true');
    expect(host?.dataset.agentWorkspacePreserved).toBe('visible');
    expect(host?.className).toBe('contents');

    // Dismissing Ask on Start hides it on Start without touching editor Ask state.
    act(() => useAgentWorkspaceStore.setState({ open: true, showAskOnPhotoOpen: true }));
    fireEvent.click(within(shell).getByTestId('mock-agent-workspace-close'));
    expect(shell.dataset.active).toBe('false');
    expect(host?.className).toBe('hidden');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, showAskOnPhotoOpen: true });

    // Switching to Recents while sending re-seats Ask automatically.
    act(() => useLibraryStore.setState({ hubSection: 'recents' }));
    expect(shell.dataset.active).toBe('true');
    expect(host?.className).toBe('contents');

    // Back on Start, explicit reopen brings Ask back over the Hub without closing the Hub.
    act(() => useLibraryStore.setState({ hubSection: 'start' }));
    expect(shell.dataset.active).toBe('false');
    act(() => { reopenAskForHubGroupRun(); });
    expect(shell.dataset.active).toBe('true');
    expect(useEditorStore.getState().hubOpen).toBe(true);
  } finally {
    act(() => publishGroupEngineBoard(null));
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
    useAgentWorkspaceStore.setState({ open: false, retained: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
  }
});
