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
});
