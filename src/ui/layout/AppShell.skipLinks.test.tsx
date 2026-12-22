// @vitest-environment jsdom
//
// The skip links and the landmarks they name, checked against each other.
//
// The editor published exactly one skip link for a 192-stop page: from "Skip to
// canvas" it was 37 Tab presses to the first panel-dock control and 48-65 to the
// first layer row, and the tool rail had no jump target at all. Three links now
// cover the three landmarks — and the point of this file is that it renders the
// REAL Toolbar and PanelDock rather than stubs, so an anchor can never name an
// id that no longer exists. Only the leaf panels and the unrelated chrome rows
// are mocked.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

vi.mock('@/ui/canvas/CanvasView', () => ({
  CanvasView: () => useEditorStore(state => state.hubOpen)
    ? <section id="project-hub" tabIndex={-1}><button data-project-photo-target="a" tabIndex={-1} /><button data-project-photo-target="b" tabIndex={0} /></section>
    : <section id="canvas-workspace" tabIndex={-1} />,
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
vi.mock('@/ui/layout/MenuBar', () => ({
  MenuBar: () => <div data-menu-bar="mounted" />,
}));
vi.mock('@/ui/layout/StatusBar', () => ({ StatusBar: () => <div /> }));
vi.mock('@/ui/layout/ToolOptionsBar', () => ({
  ToolOptionsBar: () => <div />,
}));
vi.mock('@/ui/layout/DocumentTabStrip', () => ({
  DocumentTabStrip: () => <div />,
}));
// PanelDock is under test; the panels it hosts are not, and rendering the real
// ones here would drag the whole panel graph into a layout assertion.
vi.mock('@/ui/panels/ColorPanel', () => ({ ColorPanel: () => <div>Color content</div> }));
vi.mock('@/ui/panels/HistoryPanel', () => ({ HistoryPanel: () => <div>History content</div> }));
vi.mock('@/ui/panels/LayersPanel', () => ({ LayersPanel: () => <div>Layers content</div> }));
vi.mock('@/ui/panels/NavigatorPanel', () => ({ NavigatorPanel: () => <div>Navigator content</div> }));
vi.mock('@/ui/panels/PropertiesPanel', () => ({ PropertiesPanel: () => <div>Inspector content</div> }));
vi.mock('@/ui/panels/ScopesPanel', () => ({ ScopesPanel: () => <div>Scopes content</div> }));
vi.mock('@/ui/panels/AutomationPanel', () => ({ AutomationPanel: () => <div>Automation content</div> }));
vi.mock('@/ui/panels/ProjectPanel', () => ({ ProjectPanel: () => <div>Project content</div> }));

import { AppShell } from './AppShell';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event('resize'));
}

async function renderShell(): Promise<void> {
  render(<AppShell />);
  // Toolbar and PanelDock arrive through the lazy `EditorChrome` chunk.
  await screen.findByRole('complementary', { name: 'Editor tools' });
}

beforeEach(() => {
  setViewportWidth(1440);
  useEditorStore.setState({
    experienceMode: 'pro',
    hubOpen: false,
    showPanels: true,
    zenMode: false,
  });
});

afterEach(() => {
  cleanup();
  useAgentWorkspaceStore.setState({ open: false, surface: 'ask' });
  useEditorStore.setState({
    experienceMode: 'pro',
    hubOpen: false,
    showPanels: true,
    zenMode: false,
  });
});

describe('AppShell skip links', () => {
  it('publishes three skip links with canvas first', async () => {
    await renderShell();

    const links = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('#') ?? false);
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Skip to canvas',
      'Skip to tools',
      'Skip to panels',
    ]);
  });

  it('adds Skip to Ask after the canvas while Ask is open, and it focuses Ask’s box', async () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    await renderShell();
    const names = screen.getAllByRole('link').filter(link => link.getAttribute('href')?.startsWith('#')).map(link => link.textContent?.trim());
    expect(names.slice(0, 2)).toEqual(['Skip to canvas', 'Skip to Ask']);
    // The real composer is lazy; a stand-in carries the attribute the link looks for.
    const composer = document.createElement('textarea');
    composer.setAttribute('data-ask-composer', 'true');
    document.body.append(composer);
    try {
      fireEvent.click(screen.getByRole('link', { name: 'Skip to Ask' }));
      expect(document.activeElement).toBe(composer);
    } finally { composer.remove(); }
    act(() => { useAgentWorkspaceStore.setState({ open: false }); });
    expect(screen.queryByRole('link', { name: 'Skip to Ask' })).toBeNull();
  });

  it('every skip target is mounted and programmatically focusable', async () => {
    await renderShell();

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.startsWith('#'));
    expect(hrefs).toHaveLength(3);

    for (const href of hrefs) {
      // jsdom does not follow an in-page anchor, so the two attributes that
      // make the browser's own jump work are pinned directly: the id resolves,
      // and the target takes focus when it is asked to.
      const target = document.querySelector<HTMLElement>(href);
      expect(target, href).not.toBeNull();
      expect(target?.getAttribute('tabindex'), href).toBe('-1');
      target?.focus();
      expect(document.activeElement, href).toBe(target);
    }
  });

  it('resolves Skip to panels in Essentials mode too', async () => {
    useEditorStore.setState({ experienceMode: 'essentials' });
    await renderShell();

    expect(screen.getByRole('link', { name: 'Skip to panels' })).toBeTruthy();
    const target = document.querySelector('#editor-panel-dock');
    expect(target).not.toBeNull();
    expect(target).toBe(document.querySelector('[data-essential-focus-dock="true"]'));
    expect(document.querySelectorAll('#editor-panel-dock')).toHaveLength(1);
  });

  it('points the first skip link to the live Hub landmark while the editor is covered', async () => {
    await renderShell();
    act(() => {
      useEditorStore.setState({ hubOpen: true });
    });

    const link = screen.getAllByRole('link')[0];
    expect(link.textContent?.trim()).toBe('Skip to Projects');
    // A plain border: the focus ring is the only accent on the link.
    expect(link.className).toContain('border-border');
    expect(link.className).not.toContain('border-accent');
    expect(link.getAttribute('href')).toBe('#project-hub');
    const hub = document.querySelector<HTMLElement>('#project-hub');
    hub?.focus();
    expect(document.activeElement).toBe(hub);
  });

  it('adds Skip to photos in an open project that has some, and it focuses the grid’s own stop', async () => {
    const before = useLibraryStore.getState();
    await renderShell();
    act(() => { useEditorStore.setState({ hubOpen: true }); });
    expect(screen.queryByRole('link', { name: 'Skip to photos' })).toBeNull();
    const project = { id: 'p1', name: 'Mugs', createdAt: 1, updatedAt: 1, documents: [{ id: 'b' }] } as unknown as typeof before.projects[number];
    act(() => { useLibraryStore.setState({ projects: [project], hubProjectId: 'p1' }); });
    try {
      fireEvent.click(screen.getByRole('link', { name: 'Skip to photos' }));
      expect(document.activeElement?.getAttribute('data-project-photo-target')).toBe('b');
    } finally { act(() => { useLibraryStore.setState({ projects: before.projects, hubProjectId: before.hubProjectId }); }); }
  });

  it('hides the portaled canvas actions while the Hub owns the stage', async () => {
    await renderShell();
    const actions = document.querySelector<HTMLElement>('#contextual-action-bar-portal');
    expect(actions?.hidden).toBe(false);
    act(() => {
      useEditorStore.setState({ hubOpen: true });
    });
    expect(actions?.hidden).toBe(true);
    act(() => {
      useEditorStore.setState({ hubOpen: false });
    });
    expect(actions?.hidden).toBe(false);
  });

  it('renders no dangling link when its target is unmounted', async () => {
    await renderShell();
    act(() => {
      useEditorStore.setState({ zenMode: true });
    });

    expect(
      screen
        .getAllByRole('link')
        .filter((link) => link.getAttribute('href')?.startsWith('#') ?? false)
        .map((link) => link.textContent?.trim()),
    ).toEqual(['Skip to canvas']);
    expect(document.querySelector('#editor-tool-rail')).toBeNull();
    expect(document.querySelector('#editor-panel-dock')).toBeNull();

    act(() => {
      useEditorStore.setState({ showPanels: false, zenMode: false });
    });
    await screen.findByRole('complementary', { name: 'Editor tools' });

    expect(screen.queryByRole('link', { name: 'Skip to panels' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Skip to tools' })).toBeTruthy();
    expect(document.querySelector('#editor-panel-dock')).toBeNull();
  });
});
