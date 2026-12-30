// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectHub } from './ProjectHub';

const cover = () => document.querySelector('[data-hub-opening]');

afterEach(() => {
  cleanup();
  useLibraryStore.setState({ hubSection: 'recents', hubProjectId: null });
});

describe('the hub’s cover while a photo opens', () => {
  it('stays away from the projects while Ask keeps photos behind them, and comes back after', () => {
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null, hubAdaptiveLandingPending: false });
    render(<TooltipProvider>
      <ProjectHub
        documentTabsBusy continueTabs={[]} hasLiveDocument={false} onActivateTab={async () => false} projectsSlot={null}
        newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
        pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')} sampleTourItems={[]}
        quickCanvasRequest={{ width: 100, height: 100, dpi: 72, fill: 'transparent' }}
        onOpenNewDocumentSetup={vi.fn()} onOpenFilePicker={vi.fn()} onImportFolder={vi.fn()} onPasteImage={vi.fn()}
        onCreateSample={vi.fn()} onCreateNewDocument={vi.fn()} onOpenSampleTour={vi.fn()} onOpenRecent={vi.fn()}
        recentPreview={[]} recentAssets={{}} onReviewRecovery={vi.fn()} recoveryReviewOpen={false} recoveryNotice={null}
      />
    </TooltipProvider>);
    expect(cover()).not.toBeNull();
    let end = () => {};
    act(() => { end = beginHubKeep(); });
    expect(cover()).toBeNull();
    // Another screen has no bar that tells how far the Keep is.
    act(() => useLibraryStore.setState({ hubSection: 'recents' }));
    expect(cover()).not.toBeNull();
    act(() => { useLibraryStore.setState({ hubSection: 'projects' }); end(); });
    expect(cover()).not.toBeNull();
  });
});
