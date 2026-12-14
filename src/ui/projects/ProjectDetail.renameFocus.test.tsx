// @vitest-environment jsdom
// Controls that unmount or go busy under focus keep the keyboard user's place.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as libraryDb from '@/lib/library/libraryDb';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_RENAME_COPY } from './projectRenameCopy';
import { describe, expect, it, vi } from 'vitest';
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

const exportHold = vi.hoisted(() => ({ release: null as (() => void) | null }));
vi.mock('./projectEditExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectEditExport')>()),
  projectDocumentHasEdits: vi.fn(() => false),
  projectEditExportFile: vi.fn(() => new Promise<null>((resolve) => { exportHold.release = () => resolve(null); })),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

/** Renames the title so it comes back unconfirmed, then checks it and finds a different stored name. */
async function reachDifferentName(user: ReturnType<typeof userEvent.setup>) {
  const renameProject = vi.fn(async () => { throw new Error('interrupted'); });
  useLibraryStore.setState({ renameProject } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  const read = vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue({ ...project(), name: 'Stored name' });
  renderDetail(project());
  const title = screen.getByRole('textbox', { name: 'Project title' });
  await user.click(title);
  await user.keyboard(' renamed{Enter}');
  await screen.findByText(PROJECT_RENAME_COPY.unconfirmed);
  await user.click(screen.getByRole('button', { name: PROJECT_RENAME_COPY.checkStoredName }));
  await screen.findByText(PROJECT_RENAME_COPY.different);
  return { title, read, renameProject };
}

describe('Project title rename outcome focus', () => {
  it('hands focus to the title after Enter on Use Current Name', async () => {
    const user = userEvent.setup();
    const { title, read } = await reachDifferentName(user);
    try {
      const use = screen.getByRole<HTMLButtonElement>('button', { name: PROJECT_RENAME_COPY.useStoredName });
      expect(use.disabled).toBe(false);
      use.focus();
      await user.keyboard('{Enter}');
      expect(document.querySelector('[data-project-rename-outcome]')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect((title as HTMLInputElement).value).toBe('Stored name');
    } finally {
      read.mockRestore();
    }
  });

  it('hands focus to the title after Enter on Rename Again', async () => {
    const user = userEvent.setup();
    const { title, read, renameProject } = await reachDifferentName(user);
    try {
      const again = screen.getByRole('button', { name: PROJECT_RENAME_COPY.renameAgain });
      again.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(renameProject).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(document.activeElement).toBe(title));
    } finally {
      read.mockRestore();
    }
  });

  it('hands focus to the title after Enter on Close', async () => {
    const user = userEvent.setup();
    const { title, read } = await reachDifferentName(user);
    try {
      const close = screen.getByRole('button', { name: PROJECT_RENAME_COPY.close });
      close.focus();
      await user.keyboard('{Enter}');
      expect(document.querySelector('[data-project-rename-outcome]')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(title));
    } finally {
      read.mockRestore();
    }
  });
});

describe('Versions popover busy controls', () => {
  it('keeps Open a copy focused and enabled while its own open runs', async () => {
    let release!: () => void;
    const open = vi.fn(() => new Promise<{ opened: false; reason: string }>((resolve) => {
      release = () => resolve({ opened: false, reason: 'Test declined opening' });
    }));
    const actions = { canAddDocumentTab: true, openLibrarySnapshotInTab: open, showToast: vi.fn() } as unknown as CanvasActions;
    const pinned = vi.fn(async () => undefined);
    useLibraryStore.setState({ setDocumentVersionPinned: pinned } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
    const user = userEvent.setup();
    renderDetail(project(), actions);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-doc-versions="ref-1"]')!);
    const copy = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-doc-version-open="version-1"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await user.click(copy);
    expect(open).toHaveBeenCalledTimes(1);
    expect(copy.isConnected).toBe(true);
    expect(document.activeElement).toBe(copy);
    expect(copy.disabled).toBe(false);
    expect(copy.getAttribute('aria-disabled')).toBe('true');
    const pin = document.querySelector<HTMLButtonElement>('[data-doc-version-pin="version-1"]')!;
    expect(pin.disabled).toBe(false);
    expect(pin.getAttribute('aria-disabled')).toBe('true');
    await user.click(pin);
    await user.click(copy);
    expect(open).toHaveBeenCalledTimes(1);
    expect(pinned).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(copy.getAttribute('aria-disabled')).toBeNull());
  });

  it('keeps the photo Export button enabled while its own export runs', async () => {
    const actions = { canAddDocumentTab: true, openLibrarySnapshotInTab: vi.fn(), showToast: vi.fn() } as unknown as CanvasActions;
    const user = userEvent.setup();
    renderDetail(project(), actions);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    const exportButton = document.querySelector<HTMLButtonElement>('[data-project-doc-export="ref-1"]')!;
    expect(exportButton).not.toBeNull();
    exportButton.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(exportButton.getAttribute('aria-disabled')).toBe('true'));
    expect(exportButton.disabled).toBe(false);
    expect(document.activeElement).toBe(exportButton);
    exportHold.release?.();
    await waitFor(() => expect(exportButton.getAttribute('aria-disabled')).toBeNull());
  });
});
