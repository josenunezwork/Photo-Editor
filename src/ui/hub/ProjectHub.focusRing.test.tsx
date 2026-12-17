// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { isolateHubTest } from './hubTestIsolation';

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

const props: ProjectHubProps = {
  activeTabId: '', continueTabs: [], onActivateTab: async () => false, hasLiveDocument: false,
  projectsSlot: <div data-testid="projects-slot" />, newMeta: emptyCanvasActionMeta('new'),
  openMeta: emptyCanvasActionMeta('open'), pasteMeta: emptyCanvasActionMeta('paste'),
  sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: [],
  quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
  onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
  onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(),
  onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {},
  onOpenRecent: vi.fn(),
};

const railItem = (section: string) => document.querySelector<HTMLButtonElement>(`[data-hub-nav="${section}"]`)!;

function renderHub() {
  render(
    <CanvasActionsProvider><HostedAccessGate><TooltipProvider>
      <ProjectHub {...props} />
    </TooltipProvider></HostedAccessGate></CanvasActionsProvider>,
  );
}

let restore = () => {};

beforeEach(() => {
  restore = isolateHubTest();
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [], hubSection: 'start', hubProjectId: null,
    hubAdaptiveLandingPending: false });
});

afterEach(() => {
  cleanup();
  restore();
});

describe('Hub rail focus follows the page', () => {
  it('moves focus from Start to Projects when Projects becomes the page', () => {
    renderHub();
    act(() => railItem('start').focus());
    expect(document.activeElement).toBe(railItem('start'));
    // A click that does not focus the button (WebKit) or any other route to Projects.
    act(() => useLibraryStore.getState().setHubSection('projects'));
    expect(railItem('projects').getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).toBe(railItem('projects'));
  });

  it('leaves focus alone when it is outside the rail', () => {
    renderHub();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    act(() => outside.focus());
    act(() => useLibraryStore.getState().setHubSection('projects'));
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
