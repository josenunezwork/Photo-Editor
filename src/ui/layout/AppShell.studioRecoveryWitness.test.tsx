// @vitest-environment jsdom
/*
 * R16 — the terminal Creative Studio publication witness, on its own.
 *
 * `requireCreativeStudioPublicationRecovery` sets a module-scope `let` in
 * `@/lib/automation/studio/creativeStudioLayout` that only a page reload clears
 * (`isCreativeStudioPublicationRecoveryRequired`), and AppShell reads it
 * directly. Arming it inside `AppShell.test.tsx` therefore made every *later*
 * render in that module mount the "Creative Studio Recovery Required"
 * alertdialog, whose Radix focus scope puts `aria-hidden="true"` on the rest of
 * the body — so every later `getByRole`/`findByRole` in the file silently
 * queried a hidden tree. `AppShell.test.tsx` had to keep the optional-Ask-load
 * suite ahead of it for exactly that reason; with this case in its own module
 * registry, that suite now runs last and its role queries pass.
 *
 * Keep this file to the witness. Anything else added here inherits the same
 * poisoned tree.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

vi.mock('@/ui/canvas/CanvasView', () => ({
  CanvasView: () => <div id="canvas-workspace" />,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => null,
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
    <div data-panel-dock="mounted">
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
// Carries the real accessible name, so "no Agent Run behind the boundary" is a
// claim about a surface that would otherwise be findable.
vi.mock('@/ui/automation/agentRun/workspace/AgentWorkspaceShell', () => ({
  AgentWorkspaceShell: () => (
    <div aria-label="Agent Run" data-testid="mock-agent-workspace-shell" role="region" />
  ),
}));

import { AppShell } from './AppShell';
import {
  requireCreativeStudioPublicationRecovery,
  useCreativeStudioLayoutStore,
} from '@/lib/automation/studio/creativeStudioLayout';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    studioPublicationTransitionQuarantine: null,
    hubOpen: false,
    zenMode: false,
  });
  useAgentWorkspaceStore.setState({
    focusRequest: 0,
    liveRunGuard: false,
    open: false,
    surface: 'legacy',
    editorPanelsVisible: false,
  });
});

describe('AppShell terminal Creative Studio recovery witness', () => {
  it('keeps the Studio recovery boundary after visible Zustand quarantine signals are cleared', async () => {
    useEditorStore.setState({
      studioPublicationTransitionQuarantine: null,
      hubOpen: false,
      showPanels: false,
      zenMode: false,
    });
    requireCreativeStudioPublicationRecovery();
    useCreativeStudioLayoutStore.setState({ publicationRecoveryRequired: false });
    render(<AppShell />);

    const recovery = await screen.findByRole('alertdialog', {
      name: 'Creative Studio Recovery Required',
    });
    expect(recovery.textContent).toContain('Editing remains blocked');
    expect(screen.queryByLabelText('Agent Run')).toBeNull();
  });
});
