// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { ProjectDetail } from './ProjectDetail';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, renderDetail, ingest } from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

describe('Project Detail fallback picker intent', () => {
  it('rejects a late file selection after the shown project changes', async () => {
    const user = userEvent.setup();
    const rendered = renderDetail(project('project-1', []));
    await user.click(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));

    const next = project('project-2', []);
    act(() => { useLibraryStore.setState({ projects: [next] }); });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={next} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'old.png', { type: 'image/png' })] } });
    expect(ingest).not.toHaveBeenCalled();
  });
});
