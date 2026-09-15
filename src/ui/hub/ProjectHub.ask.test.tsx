// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

// Radix positions the Ask Tooltip's portalled content with a ResizeObserver;
// jsdom ships none, and without it the tooltip cannot be opened in a test.
class ResizeObserverMock {
  disconnect() {}

  observe() {}

  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

function props(): ProjectHubProps {
  return { projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    experienceMode: 'essentials', newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [], showMoreStartOptions: false, quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onToggleMoreStartOptions: vi.fn(), onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn() };
}

beforeEach(() => {
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start' });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
});
afterEach(cleanup);

describe('Project Hub Ask entry', () => {
  it('opens Ask with no photo without creating, picking or submitting anything', () => {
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
});

describe('Project Hub Ask entry explanation', () => {
  it('explains the live Ask button through the Tooltip primitive, not a native title', async () => {
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const entry = screen.getByRole('button', { name: ASK_ENTRY_COPY.open }) as HTMLButtonElement;

    expect(entry.disabled).toBe(false);
    expect(entry.getAttribute('title')).toBeNull();
    fireEvent.focus(entry);
    expect((await screen.findAllByText(ASK_ENTRY_COPY.description)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(ASK_ENTRY_COPY.hubDestination)).length).toBeGreaterThan(0);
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
});

describe('Project Hub nav rail', () => {
  it('draws each of the four sections with its own glyph', () => {
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const glyphs = [...container.querySelectorAll('[data-hub-nav] svg')].map((svg) => svg.innerHTML);

    expect(glyphs).toHaveLength(4);
    expect(new Set(glyphs).size).toBe(4);
  });
});

describe('Project Hub search', () => {
  it('keeps same-name recents as distinct rows and activates the roving selection through the existing reopen callback', () => {
    const entry: RecentFileEntry = { id: 'image:Beach.psd', name: 'Beach.psd', kind: 'image', timestamp: 1_000 };
    const secondEntry: RecentFileEntry = { id: 'project:Beach.psd', name: 'Beach.psd', kind: 'project', timestamp: 2_000 };
    const input = { ...props(), recentPreview: [entry, secondEntry] };
    render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
    const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
    fireEvent.change(search, { target: { value: 'beach' } });
    expect(screen.getByRole('group', { name: PROJECT_HUB_SEARCH_COPY.recentsGroup })).toBeTruthy();
    expect(screen.getByText(PROJECT_HUB_SEARCH_COPY.recentContext('image'))).toBeTruthy();
    expect(screen.getByText(PROJECT_HUB_SEARCH_COPY.recentContext('project'))).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(input.onOpenRecent).toHaveBeenCalledExactlyOnceWith(entry);
  });
});
