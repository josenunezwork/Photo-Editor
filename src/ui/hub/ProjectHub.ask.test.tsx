// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askTriageProjectForDocument, rememberAskTriageProject } from '@/lib/library/askProjectTriageContext';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import type { LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';
import { publishGroupEngineBoard, useAskSeatForSendingRun } from '@/ui/projects/group-engine/groupEngineBoard';

function activeProject(id: string, name = id, overrides: Partial<LibraryProject> = {}): LibraryProject {
  return { id, name, createdAt: 1_000, updatedAt: 2_000, documents: [], ...overrides };
}

function props(): ProjectHubProps {
  return { projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [], quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn() };
}

beforeEach(() => {
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubProjectId: null });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
});
afterEach(() => {
  act(() => publishGroupEngineBoard(null));
  cleanup();
});

describe('Project Hub Ask entry', () => {
  it('opens Ask with no photo without creating, picking or submitting anything', () => {
    // A library with a project but no open photo: the header Ask shows and opens without a photo.
    useLibraryStore.setState({ projects: [activeProject('catalogue')] });
    const input = props();
    render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: ASK_ENTRY_COPY.open }));
    expect(useEditorStore.getState()).toMatchObject({ hubOpen: false, document: null });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });
    expect(input.onCreateNewDocument).not.toHaveBeenCalled();
    expect(input.onOpenNewDocumentSetup).not.toHaveBeenCalled();
    expect(input.onOpenFilePicker).not.toHaveBeenCalled();
  });

  it('keeps a live legacy run and the Hub intact', () => {
    useAgentWorkspaceStore.setState({ open: true, liveRunGuard: true });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;
    expect(entry.disabled).toBe(true);
    fireEvent.click(entry);
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState().surface).toBe('legacy');
  });

  it('does not bind Ask or triage to a hidden hubProjectId when opened from Start', () => {
    const photo = createBlankDocument(8, 8, 'Open editor photo');
    useEditorStore.setState({ hubOpen: true, document: photo });
    useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubProjectId: 'p1' });
    rememberAskTriageProject('p1', photo.id);

    render(<TooltipProvider><ProjectHub {...props()} hasLiveDocument /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: ASK_ENTRY_COPY.open }));

    expect(useEditorStore.getState()).toMatchObject({ hubOpen: false, document: photo });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: null, projectScopeId: null });
    expect(askTriageProjectForDocument(photo.id)).toBeNull();
  });

  it('shows a live Ask mark while a group run is sending and reopens the run over the Hub without leaving Start', () => {
    const seatStates: boolean[] = [];
    function SeatProbe() {
      seatStates.push(useAskSeatForSendingRun());
      return null;
    }
    act(() => publishGroupEngineBoard({ projectId: 'p1', jobId: 'job-1', phase: 'first-sending', count: 4, sent: 1, cameBack: 0 }));
    render(<TooltipProvider><SeatProbe /><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    expect(entry.querySelector('[data-ask-mark-working="true"]')).not.toBeNull();

    fireEvent.click(entry);
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(seatStates.at(-1)).toBe(true);
  });
});

describe('Project Hub Ask entry on a brand-new library', () => {
  const headerAsk = () => document.querySelector('[data-hub-open-ask]');

  it('is not drawn beside the drop zone while there is no project, recent or open photo', () => {
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    expect(headerAsk()).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_ENTRY_COPY.open })).toBeNull();
    // The rail is untouched.
    expect(document.querySelector('nav[aria-label="Project Hub sections"] [data-hub-nav]')).not.toBeNull();
  });

  it('returns with the first photo, recent or project', () => {
    const { rerender } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    expect(headerAsk()).toBeNull();
    rerender(<TooltipProvider><ProjectHub {...props()} hasLiveDocument /></TooltipProvider>);
    expect(headerAsk()).not.toBeNull();

    const recent: RecentFileEntry = { id: 'image:Beach.psd', name: 'Beach.psd', kind: 'image', timestamp: 1_000 };
    rerender(<TooltipProvider><ProjectHub {...props()} recentPreview={[recent]} /></TooltipProvider>);
    expect(headerAsk()).not.toBeNull();

    rerender(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    expect(headerAsk()).toBeNull();
    act(() => useLibraryStore.setState({ projects: [activeProject('catalogue')] }));
    expect(headerAsk()).not.toBeNull();
  });
});

describe('Project Hub Ask entry explanation', () => {
  it('explains the live Ask button through the Tooltip primitive, distinguishing empty Hub from an open photo', async () => {
    useLibraryStore.setState({ projects: [activeProject('catalogue')] });
    const { rerender } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;

    expect(entry.disabled).toBe(false);
    expect(entry.getAttribute('title')).toBeNull();
    fireEvent.focus(entry);
    expect((await screen.findAllByText(ASK_ENTRY_COPY.description)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(ASK_ENTRY_COPY.hubEmptyDestination)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_ENTRY_COPY.hubDestination)).toBeNull();

    fireEvent.blur(entry);
    rerender(<TooltipProvider><ProjectHub {...props()} hasLiveDocument /></TooltipProvider>);
    fireEvent.focus(screen.getByRole('button', { name: ASK_ENTRY_COPY.open }));
    expect((await screen.findAllByText(ASK_ENTRY_COPY.hubDestination)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_ENTRY_COPY.hubEmptyDestination)).toBeNull();
  });

  it('keeps the refusal reachable on the button a live run disables', () => {
    useAgentWorkspaceStore.setState({ open: true, liveRunGuard: true });
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;

    expect(entry.disabled).toBe(true);
    expect(entry.getAttribute('title')).toBe(ASK_ENTRY_COPY.legacyBusy);
    const describedBy = entry.getAttribute('aria-describedby') ?? '';
    expect(container.querySelector(`#${describedBy}`)?.textContent).toBe(ASK_ENTRY_COPY.legacyBusy);
  });

  it('keeps the Hub when a project Ask click arrives before a route change renders', () => {
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'catalogue', projects: [activeProject('catalogue')] });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    act(() => {
      useLibraryStore.setState({ hubProjectId: null });
      fireEvent.click(entry);
    });
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  });

  it('describes and opens the project destination when a project grid is showing', async () => {
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'catalogue', projects: [activeProject('catalogue')] });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    fireEvent.focus(entry);
    expect((await screen.findAllByText('Ask for a change across this project’s photos')).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_ENTRY_COPY.hubDestination)).toBeNull();
    // One line on a project page: the photo-first description is not drawn there.
    expect(screen.queryByText(ASK_ENTRY_COPY.description)).toBeNull();
    fireEvent.click(entry);
    expect(useEditorStore.getState()).toMatchObject({ hubOpen: true, document: null });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: 'catalogue' });
  });

  it('keeps Ask unbound and the nav rail in list layout after selecting an archived project from Search', async () => {
    const archived = activeProject('archive-1', 'Clearance 2025', { archivedAt: 3_000 });
    useLibraryStore.setState({ hydrated: true, hubSection: 'projects', hubProjectId: null, projects: [archived] });
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);

    const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
    fireEvent.change(search, { target: { value: 'Clearance' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(useLibraryStore.getState().hubProjectId).toBe(archived.id);
    expect(container.querySelector('.project-detail-compact-nav, .project-detail-side-nav')).toBeNull();

    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    fireEvent.focus(entry);
    expect((await screen.findAllByText(ASK_ENTRY_COPY.hubEmptyDestination)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_ENTRY_COPY.hubProjectDestination)).toBeNull();

    fireEvent.click(entry);
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: true,
      surface: 'ask',
      hubAskProjectId: null,
      projectScopeId: null,
    });
  });
});

describe('Project Hub nav rail', () => {
  it('draws only Projects, Recents and Start with its own glyph', () => {
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const glyphs = [...container.querySelectorAll('[data-hub-nav] svg')].map((svg) => svg.innerHTML);

    expect(glyphs).toHaveLength(3);
    expect(new Set(glyphs).size).toBe(3);
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('lets the project detail width choose between the two navigation layouts', () => {
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'catalogue', projects: [activeProject('catalogue')] });
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const hub = container.querySelector('#project-hub.cq-inline')!;
    expect(hub.querySelectorAll('.project-detail-compact-nav [data-hub-section-focus]')).toHaveLength(3);
    expect(hub.querySelectorAll('.project-detail-side-nav [data-hub-section-focus]')).toHaveLength(3);
    act(() => useLibraryStore.setState({ hubProjectId: null }));
    expect(hub.querySelector('.project-detail-compact-nav, .project-detail-side-nav')).toBeNull();
  });
});

describe('Project Hub search', () => {
  it('keeps same-name recents as distinct rows and activates the roving selection through the existing reopen callback', () => {
    const entry: RecentFileEntry = { id: 'image:Beach.psd', name: 'Beach.psd', kind: 'image', timestamp: 1_000 };
    const secondEntry: RecentFileEntry = { id: 'project:Beach.psd', name: 'Beach.psd', kind: 'project', timestamp: 2_000 };
    const input = { ...props(), recentPreview: [entry, secondEntry] };
    render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
    const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
    expect(search.getAttribute('type')).toBe('text');
    fireEvent.change(search, { target: { value: 'beach' } });
    expect(screen.getAllByRole('button', { name: PROJECT_HUB_SEARCH_COPY.clearLabel })).toHaveLength(1);
    expect(screen.getByRole('group', { name: PROJECT_HUB_SEARCH_COPY.recentsGroup })).toBeTruthy();
    expect(screen.getByText(PROJECT_HUB_SEARCH_COPY.recentContext('image'))).toBeTruthy();
    expect(screen.getByText(PROJECT_HUB_SEARCH_COPY.recentContext('project'))).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(input.onOpenRecent).toHaveBeenCalledExactlyOnceWith(entry);
  });
});

describe('Project Hub Ask lifetime on Escape', () => {
  it('retires Hub Ask when backing out of a project grid and restores closed editor Ask on returning to the editor', () => {
    useEditorStore.setState({ hubOpen: true, document: createBlankDocument(8, 8, 'Open tab') });
    useLibraryStore.setState({ hydrated: true, hubSection: 'projects', hubProjectId: 'dropped-project', projects: [activeProject('dropped-project')] });
    useAgentWorkspaceStore.setState({ open: false, surface: 'ask', showAskOnPhotoOpen: false, projectScopeId: null, liveRunGuard: false });

    render(<TooltipProvider><ProjectHub {...props()} hasLiveDocument /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: ASK_ENTRY_COPY.open }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, projectScopeId: 'dropped-project' });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, showAskOnPhotoOpen: false, projectScopeId: null });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, showAskOnPhotoOpen: false, projectScopeId: null });
  });
});
