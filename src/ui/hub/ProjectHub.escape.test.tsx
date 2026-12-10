// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_SELECTION_INSPECTOR_COPY } from '@/ui/projects/projectDocumentSelectionInspectorCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { readProjectGridView } from '@/ui/projects/projectGridViewState';
import { PROJECT_PHOTO_QUERY_COPY } from '@/ui/projects/projectPhotoQueryCopy';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { ProjectsSection } from './ProjectsSection';

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

// The project page can mount the suggested-look card, which reads the job coordinator. These tests never run a
// job, so give it an inert one instead of depending on whether an earlier file published a real coordinator.
vi.mock('@/automationRuntime/automationJobCoordinatorStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/automationRuntime/automationJobCoordinatorStore')>()),
  useAutomationJobCoordinator: () => ({}),
}));

const photo = (index: number): LibraryDocumentRef => ({
  id: `ref-${index.toString()}`, title: `Mailbox ${index.toString()}`, width: 8, height: 8, layerCount: 1,
  thumbnail: null, addedAt: 100 - index, source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` },
});
const project: LibraryProject = { id: 'mailboxes', name: 'Mailboxes', createdAt: 1, updatedAt: 1, documents: [1, 2, 3, 4].map(photo) };

const props: ProjectHubProps = {
  activeTabId: '', continueTabs: [], onActivateTab: async () => false, hasLiveDocument: false,
  projectsSlot: <ProjectsSection />, newMeta: emptyCanvasActionMeta('new'),
  openMeta: emptyCanvasActionMeta('open'), pasteMeta: emptyCanvasActionMeta('paste'),
  sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: [],
  quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
  onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
  onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(),
  onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {},
  onOpenRecent: vi.fn(),
};

async function renderHub() {
  render(
    <CanvasActionsProvider><HostedAccessGate><TooltipProvider>
      <ProjectHub {...props} />
    </TooltipProvider></HostedAccessGate></CanvasActionsProvider>,
  );
  await screen.findByRole('button', { name: PROJECT_GRID_COPY.select('Mailbox 1') });
}

const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
const pressed = () => document.querySelectorAll('[data-project-photo-target][aria-pressed="true"]').length;
const escape = (target: Element) => fireEvent.keyDown(target, { key: 'Escape' });
const scrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    disconnect() {}
    observe() {}
    unobserve() {}
  });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [project], hubSection: 'projects', hubProjectId: project.id,
    hubAdaptiveLandingPending: false, cullRequest: null, projectAutomationProjectId: null });
});

afterEach(() => {
  cleanup();
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.unstubAllGlobals();
});

describe('Project Hub Escape on a project page', () => {
  it('clears a two-photo selection before it goes back to All projects', async () => {
    await renderHub();
    fireEvent.click(tile('ref-1'));
    fireEvent.click(tile('ref-2'), { shiftKey: true });
    expect(pressed()).toBe(2);

    escape(tile('ref-2'));
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
    expect(document.querySelector(`[data-project-detail="${project.id}"]`)).not.toBeNull();
    expect(pressed()).toBe(0);
    expect(readProjectGridView(project.id).selected).toEqual([]);

    escape(tile('ref-2'));
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(document.querySelector('[data-project-grid]')).not.toBeNull();
  });

  it('closes an open Filters panel after the selection and before leaving the project', async () => {
    await renderHub();
    const filters = screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.filters });
    fireEvent.click(filters);
    fireEvent.click(tile('ref-3'), { metaKey: true });
    expect(pressed()).toBe(1);

    tile('ref-3').focus();
    escape(tile('ref-3'));
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
    expect(pressed()).toBe(0);
    expect(filters.getAttribute('aria-expanded')).toBe('true');

    escape(tile('ref-3'));
    expect(filters.getAttribute('aria-expanded')).toBe('false');
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);

    escape(tile('ref-3'));
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it.each(['panel', 'disclosure'] as const)('closes Filters before clearing the selection when focus is on the %s', async focus => {
    await renderHub();
    fireEvent.click(tile('ref-1'));
    const filters = screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.filters });
    fireEvent.click(filters);
    const focused = focus === 'panel' ? screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.moreFilters }) : filters;
    focused.focus();
    expect(document.activeElement).toBe(focused);

    escape(focused);
    expect(filters.getAttribute('aria-expanded')).toBe('false');
    expect(pressed()).toBe(1);
    expect(readProjectGridView(project.id).selected).toEqual(['ref-1']);
    expect(document.activeElement).toBe(filters);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);

    escape(filters);
    expect(pressed()).toBe(0);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });

  it('closes the empty Selection Inspector before leaving the project', async () => {
    await renderHub();
    fireEvent.click(tile('ref-1'));
    const review = screen.getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.title });
    review.focus();
    fireEvent.click(review);
    const exclude = await screen.findByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.excludeLabel('Mailbox 1', 1) });
    exclude.focus();
    fireEvent.click(exclude);
    expect(pressed()).toBe(0);
    expect(screen.getByText(PROJECT_SELECTION_INSPECTOR_COPY.empty)).toBeTruthy();
    expect(document.activeElement).toBe(review);

    escape(review);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
    expect(screen.queryByRole('region', { name: PROJECT_SELECTION_INSPECTOR_COPY.title })).toBeNull();
    expect(document.activeElement).toBe(tile('ref-1'));

    escape(tile('ref-1'));
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it('closes the focused Selection Inspector and returns focus without changing the selection', async () => {
    await renderHub();
    fireEvent.click(tile('ref-1'));
    const filters = screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.filters });
    fireEvent.click(filters);
    const review = screen.getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.title });
    review.focus();
    fireEvent.click(review);
    const inspector = await screen.findByRole('region', { name: PROJECT_SELECTION_INSPECTOR_COPY.title });
    expect(document.activeElement).toBe(inspector);

    escape(inspector);
    expect(review.getAttribute('aria-expanded')).toBe('false');
    expect(filters.getAttribute('aria-expanded')).toBe('true');
    expect(pressed()).toBe(1);
    expect(document.activeElement).toBe(review);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });
});
