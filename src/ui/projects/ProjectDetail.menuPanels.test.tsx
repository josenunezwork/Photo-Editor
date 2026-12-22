// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { HOT_FOLDER_COPY } from './hotFolderCopy';
import { installProjectDetailHarness, project, renderDetail } from './ProjectDetail.interactions.harness';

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

const load = vi.hoisted(() => {
  let release = () => undefined as void;
  const arrived = new Promise<void>(resolve => { release = resolve; });
  return { arrived, release: () => release() };
});
vi.mock('@/ui/projects/HotFolderPanel', async (importOriginal) => {
  await load.arrived;
  return importOriginal();
});

installProjectDetailHarness();

it('opens Watch Folder… once its panel arrives when it was chosen before that', async () => {
  installPlatformHost({ ...webPlatformHost, folders: { pick: vi.fn() } as never, background: { hold: vi.fn(), release: vi.fn() } as never });
  try {
    renderDetail(project('menu-panel-late'));
    const user = userEvent.setup();
    const options = screen.getByRole('button', { name: 'Project options' });
    await user.click(options);
    await user.click(await screen.findByRole('menuitem', { name: HOT_FOLDER_COPY.launch }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(screen.queryByRole('dialog', { name: HOT_FOLDER_COPY.title })).toBeNull();
    await act(async () => { load.release(); });
    const panel = await screen.findByRole('dialog', { name: HOT_FOLDER_COPY.title });
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: HOT_FOLDER_COPY.title })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(options));
  } finally {
    installPlatformHost(webPlatformHost);
  }
});
