// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives';

import { DOCUMENT_NAVIGATOR_COPY } from '@/ui/layout/documentNavigatorCopy';
import { takeProjectCreationRequest } from '@/ui/projects/projectCreationRequest';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { FIRST_RUN_HINT_STORAGE_KEY } from './hubFirstRun';
import { START_SECTION_COPY } from './startSectionCopy';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

const project: LibraryProject = { id: 'project-1', name: 'Campaign', createdAt: 1, updatedAt: 1, documents: [] };

function renderHub() {
  return render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
}

function projectsRail(): HTMLButtonElement {
  const rail = document.querySelector<HTMLButtonElement>('[data-hub-nav="projects"]');
  if (!rail) throw new Error('Projects rail is missing');
  return rail;
}

function expectSection(section: string) {
  expect(screen.getByRole('heading', { name: section })).toBeTruthy();
}

beforeEach(() => {
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
  useLibraryStore.setState({ hydrated: false, projects: [], hubSection: 'projects', hubAdaptiveLandingPending: true });
});

afterEach(cleanup);

describe('Project Hub initial landing', () => {
  it('does not mount the transient Projects destination before adaptive landing resolves', async () => {
    const mounted = vi.fn();
    function ProjectsBody() { mounted(); return <p>Projects body</p>; }
    render(<TooltipProvider><ProjectHub {...props()} projectsSlot={<ProjectsBody />} /></TooltipProvider>);
    expect(mounted).not.toHaveBeenCalled();
    useLibraryStore.setState({ hydrated: true });
    await waitFor(() => expectSection('Start'));
    expect(mounted).not.toHaveBeenCalled();
    fireEvent.click(projectsRail());
    expect(mounted).toHaveBeenCalled();
  });

  it('shows a new device Start from the first frame, and Projects to one that had a library', () => {
    localStorage.removeItem(FIRST_RUN_HINT_STORAGE_KEY);
    const first = renderHub();
    expectSection('Start');
    expect(document.querySelector('[data-hub-nav="start"]')?.getAttribute('aria-current')).toBe('page');
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(true);
    first.unmount();
    localStorage.setItem(FIRST_RUN_HINT_STORAGE_KEY, 'done');
    renderHub();
    expectSection('Projects');
  });

  it('shows Projects, where the failure is said, when a new device cannot read its library', () => {
    localStorage.removeItem(FIRST_RUN_HINT_STORAGE_KEY);
    useLibraryStore.setState({ hydrationStatus: 'error' });
    renderHub();
    expectSection('Projects');
    useLibraryStore.setState({ hydrationStatus: 'loading' });
  });

  it('adapts an empty hydrated library to Start once', async () => {
    renderHub();
    useLibraryStore.setState({ hydrated: true });
    await waitFor(() => expectSection('Start'));
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);
  });

  it('offers neither Ask nor the open-document finder on a new device, whose editor holds only its empty tab', async () => {
    const tab = { id: 'empty-1', title: 'Untitled', kind: 'empty' as const, dirty: false, memoryBytes: 0 };
    const hub = (kind: 'empty' | 'document') => <TooltipProvider><ProjectHub {...props()} continueTabs={[{ ...tab, kind }]} /></TooltipProvider>;
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    const view = render(hub('empty'));
    act(() => useLibraryStore.setState({ hydrated: true }));
    await waitFor(() => expectSection('Start'));
    expect(document.querySelector('[data-hub-open-ask]')).toBeNull();
    expect(screen.queryByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open })).toBeNull();
    view.rerender(hub('document'));
    expect(document.querySelector('[data-hub-open-ask]')).not.toBeNull();
    expect(screen.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('adapts a populated hydrated library to Projects once', async () => {
    renderHub();
    useLibraryStore.setState({ hydrated: true, projects: [project] });
    await waitFor(() => expectSection('Projects'));
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);
  });

  it('preserves an explicit Projects destination for an empty library', () => {
    useLibraryStore.getState().setHubSection('projects');
    useLibraryStore.setState({ hydrated: true });
    renderHub();
    expectSection('Projects');
  });

  it('preserves an explicit Start destination for a populated library', () => {
    useLibraryStore.getState().setHubSection('start');
    useLibraryStore.setState({ hydrated: true, projects: [project] });
    renderHub();
    expectSection('Start');
  });

  it('does not apply a second adaptive landing after remount', async () => {
    const mounted = renderHub();
    useLibraryStore.setState({ hydrated: true });
    await waitFor(() => expectSection('Start'));
    mounted.unmount();
    useLibraryStore.setState({ projects: [project] });
    renderHub();
    expectSection('Start');
  });

  it('lets explicit navigation before hydration win over the later adaptive landing', async () => {
    renderHub();
    useLibraryStore.getState().setHubSection('projects');
    useLibraryStore.setState({ hydrated: true });
    await waitFor(() => expectSection('Projects'));
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);
  });
});

describe('Project Hub entry focus ownership', () => {
  it('focuses the active rail after a removed project card leaves focus unclaimed', () => {
    const card = document.createElement('button');
    document.body.append(card);
    card.focus();
    card.remove();

    renderHub();

    expect(document.activeElement).toBe(projectsRail());
  });

  it('focuses the active rail when a same-chrome wordmark opens the hub', () => {
    const view = render(<div className="app-chrome"><button type="button">Wordmark</button></div>);
    const wordmark = screen.getByRole('button', { name: 'Wordmark' });
    wordmark.focus();

    view.rerender(
      <div className="app-chrome">
        <button type="button">Wordmark</button>
        <TooltipProvider><ProjectHub {...props()} /></TooltipProvider>
      </div>,
    );

    expect(document.activeElement).toBe(projectsRail());
  });

  it('preserves a connected Jobs launcher when the hub remounts after restoration', () => {
    const launcher = document.createElement('button');
    launcher.textContent = 'Jobs';
    document.body.append(launcher);
    launcher.focus();
    try {
      renderHub();
      expect(document.activeElement).toBe(launcher);
    } finally {
      launcher.remove();
    }
  });

  it('preserves dialog input ownership through hub mount and later Jobs restoration', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const input = document.createElement('input');
    dialog.append(input);
    const launcher = document.createElement('button');
    document.body.append(dialog, launcher);
    input.focus();
    try {
      renderHub();
      expect(document.activeElement).toBe(input);
      launcher.focus();
      expect(document.activeElement).toBe(launcher);
    } finally {
      dialog.remove();
      launcher.remove();
    }
  });

  it('does not treat a same-chrome dialog as a hub opener', () => {
    const view = render(<div className="app-chrome"><div role="dialog"><input aria-label="Dialog input" /></div></div>);
    const input = screen.getByRole('textbox', { name: 'Dialog input' });
    input.focus();

    view.rerender(
      <div className="app-chrome">
        <div role="dialog"><input aria-label="Dialog input" /></div>
        <TooltipProvider><ProjectHub {...props()} /></TooltipProvider>
      </div>,
    );

    expect(document.activeElement).toBe(input);
  });
});

it('opens the photo picker directly from empty Recents', () => {
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'recents', hubAdaptiveLandingPending: false });
  const input = props();
  render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: RECENTS_SECTION_COPY.startAction }));
  expect(input.onOpenFilePicker).toHaveBeenCalledOnce();
  expect(useLibraryStore.getState().hubSection).toBe('recents');
  expect(input.onCreateNewDocument).not.toHaveBeenCalled();
});

it('names the photo open in an overlay without replacing the start surface or its focus', () => {
  useLibraryStore.setState({ hydrated: true, hubSection: 'start', hubAdaptiveLandingPending: false });
  const input = props();
  const mounted = render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
  const open = screen.getByRole('button', { name: FIRST_RUN_COPY.choose });
  open.focus();
  mounted.rerender(<TooltipProvider><ProjectHub {...input} documentTabsBusy /></TooltipProvider>);
  expect(screen.getByText(START_SECTION_COPY.openingPhoto).getAttribute('role')).toBe('status');
  expect(document.querySelector('[data-hub-opening]')?.className).toContain('absolute');
  expect(document.getElementById('project-hub')?.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(open);
  mounted.rerender(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
  expect(screen.queryByText(START_SECTION_COPY.openingPhoto)).toBeNull();
  expect(screen.getByRole('button', { name: FIRST_RUN_COPY.choose })).toBe(open);
});

it('reserves the desktop title width while the initial library destination settles', () => {
  renderHub();
  const heading = document.getElementById('project-hub')!.querySelector('h1')!;
  expect(heading.className).toContain('sm:w-20');
  expect(heading.className).toContain('sm:shrink-0');
  useLibraryStore.setState({ hydrated: true });
  expect(document.getElementById('project-hub')!.querySelector('h1')).toBe(heading);
});

it('Start requests the create dialog with its Projects navigation', async () => {
  takeProjectCreationRequest();
  useLibraryStore.setState({ hydrated: true, hubSection: 'start', hubAdaptiveLandingPending: false });
  renderHub();
  fireEvent.click(screen.getByRole('button', { name: FIRST_RUN_COPY.more }));
  fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.newProject }));
  expect(useLibraryStore.getState().hubSection).toBe('projects');
  expect(takeProjectCreationRequest()).toBe(true);
});
