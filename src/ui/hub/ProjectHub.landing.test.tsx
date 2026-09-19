// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    experienceMode: 'essentials', newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [], showMoreStartOptions: false,
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onToggleMoreStartOptions: vi.fn(), onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

const project: LibraryProject = { id: 'project-1', name: 'Campaign', createdAt: 1, updatedAt: 1, documents: [] };

function renderHub() {
  return render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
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
  it('adapts an empty hydrated library to Start once', async () => {
    renderHub();
    useLibraryStore.setState({ hydrated: true });
    await waitFor(() => expectSection('Start'));
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);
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
