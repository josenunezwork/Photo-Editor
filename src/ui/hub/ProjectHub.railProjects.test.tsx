// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { isolateHubTest } from './hubTestIsolation';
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
  await screen.findByRole('button', { name: PROJECT_GRID_COPY.select('Mailbox 1') }, { timeout: 15_000 });
}

let restore = () => {};

beforeEach(() => {
  restore = isolateHubTest();
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [project], hubSection: 'projects', hubProjectId: project.id,
    hubAdaptiveLandingPending: false, cullRequest: null, projectAutomationProjectId: null });
});

afterEach(() => {
  cleanup();
  restore();
});

describe('Hub rail Projects entry', () => {
  it('keeps the project page up when the suggested look loads before any job coordinator is published', async () => {
    // Load the lazy card first, so it mounts as soon as the page asks for it instead of whenever the runner gets there.
    await import('@/ui/projects/catalogue-flow/CatalogueLookProposal');
    await renderHub();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(document.querySelector(`[data-project-detail="${project.id}"]`)).not.toBeNull();
    expect(screen.getByRole('button', { name: PROJECT_GRID_COPY.select('Mailbox 1') })).toBeTruthy();
  });

  it('returns from a project page to all projects when Projects is clicked again', { timeout: 30_000 }, async () => {
    await renderHub();
    const rail = document.querySelector<HTMLButtonElement>('[data-hub-nav="projects"]')!;
    expect(rail.getAttribute('aria-current')).toBe('page');
    fireEvent.click(rail);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(useLibraryStore.getState().hubSection).toBe('projects');
  });

  it('leaves the open project alone when another section is chosen', { timeout: 30_000 }, async () => {
    await renderHub();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-hub-nav="recents"]')!);
    expect(useLibraryStore.getState().hubSection).toBe('recents');
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });
});
