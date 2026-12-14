// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { registerExportDepartureGuard } from '@/lib/shell/exportDepartureGuard';
import { useEditorStore } from '@/state/editorStore';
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
const project: LibraryProject = { id: 'mailboxes', name: 'Mailboxes', createdAt: 1, updatedAt: 1, documents: [1, 2].map(photo) };

const props: ProjectHubProps = {
  activeTabId: '', continueTabs: [], onActivateTab: async () => false, hasLiveDocument: true,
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
let unregister = () => {};
// Stands in for a running export's "keep exporting?" prompt: records each ask and never proceeds.
const departureAsks = vi.fn();
// The real setter refuses to close the Hub without an editor document; this one records the close.
const realSetHubOpen = useEditorStore.getState().setHubOpen;
const setHubOpen = vi.fn((open: boolean) => { useEditorStore.setState({ hubOpen: open }); });

beforeEach(() => {
  restore = isolateHubTest();
  departureAsks.mockClear();
  setHubOpen.mockClear();
  useEditorStore.setState({ setHubOpen });
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [project], hubSection: 'projects', hubProjectId: project.id,
    hubAdaptiveLandingPending: false, cullRequest: null, projectAutomationProjectId: null });
});

afterEach(() => {
  unregister();
  cleanup();
  useEditorStore.setState({ setHubOpen: realSetHubOpen });
  restore();
});

describe('Project Hub Escape outside the Projects section', () => {
  it.each(['recents', 'start'] as const)('closes to the editor from %s and keeps the hidden project', async section => {
    await renderHub();
    act(() => { useLibraryStore.getState().setHubSection(section); });
    expect(useLibraryStore.getState().hubSection).toBe(section);
    unregister = registerExportDepartureGuard(departureAsks);

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(setHubOpen).toHaveBeenCalledWith(false);
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
    expect(departureAsks).not.toHaveBeenCalled();
  });

  it('still leaves the project page first on Projects', async () => {
    await renderHub();
    unregister = registerExportDepartureGuard(proceed => { departureAsks(); proceed(); });

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(departureAsks).toHaveBeenCalledTimes(1);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(setHubOpen).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(useEditorStore.getState().hubOpen).toBe(false);
  });
});
