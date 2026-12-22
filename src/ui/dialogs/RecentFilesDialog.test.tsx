// @vitest-environment jsdom
//
// A recent file that was moved or deleted is gone: Open Recent says so and
// leads to Choose Again (and Remove from list where the host offers it),
// never a Try Again that can only fail the same way. Other read failures keep Try Again.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recentAssetId } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';
import { recentFileReopenCopy, recentFileReopenMessage } from './recentFileReopenCopy';

const { readLinkedFile } = vi.hoisted(() => ({ readLinkedFile: vi.fn() }));

vi.mock('@/lib/library/linkedSource', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile,
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/fsAccess')>(),
  ensureReadPermission: vi.fn(async () => true),
  supportsFileSystemAccess: () => true,
}));

const ENTRY: RecentFileEntry = { id: 'image:Beach.jpg', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 };

function stageHandle(getFile: () => Promise<File>): void {
  const handle = { kind: 'file', name: ENTRY.name, getFile: vi.fn(getFile) } as unknown as FileSystemFileHandle;
  useLibraryStore.setState({ hydrated: true, projects: [], recentAssets: { [recentAssetId(ENTRY.name, ENTRY.kind)]: { handle } as never } });
}

function renderDialog(onRemoveEntry?: (entry: RecentFileEntry) => void) {
  const onOpenFile = vi.fn().mockResolvedValue({ opened: true });
  const onPickFile = vi.fn();
  render(
    <TooltipProvider>
      <RecentFilesDialog
        entries={[ENTRY]}
        onClear={vi.fn()}
        onOpenChange={vi.fn()}
        onOpenFile={onOpenFile}
        onPickFile={onPickFile}
        {...(onRemoveEntry ? { onRemoveEntry } : {})}
        open
      />
    </TooltipProvider>,
  );
  return { onOpenFile, onPickFile };
}

function row(): HTMLElement {
  return document.body.querySelector<HTMLElement>('[data-recent-entry] > button')!;
}

beforeEach(() => readLinkedFile.mockReset());

afterEach(() => {
  cleanup();
  useLibraryStore.setState({ hydrated: false, recentAssets: {}, projects: [] });
});

describe('Open Recent on a file that is gone', () => {
  it('says the file was moved or deleted and sends the row to Choose Again instead of Try Again', async () => {
    stageHandle(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
    const { onOpenFile, onPickFile } = renderDialog();

    fireEvent.click(row());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(recentFileReopenMessage(ENTRY.name, 'not-found')));
    expect(recentFileReopenMessage(ENTRY.name, 'not-found')).toBe('“Beach.jpg” is no longer where it was. It may have been moved or deleted. Choose it again to open it from its new place.');
    expect(document.body.textContent).not.toContain(recentFileReopenCopy.retry);
    expect(row().getAttribute('data-recent-action')).toBe('pick');

    fireEvent.click(row());
    expect(onPickFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('treats a folder-linked photo missing from its folder the same way', async () => {
    const ref = { id: 'd', title: 'Beach', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'folder', grantId: 'g', path: 'Shoot/Beach.jpg' }, addedAt: 1 } as LibraryDocumentRef;
    useLibraryStore.setState({ hydrated: true, recentAssets: {}, projects: [{ id: 'p', name: 'Shoot', createdAt: 1, updatedAt: 1, documents: [ref] } as LibraryProject] });
    readLinkedFile.mockResolvedValue({ ok: false, reason: 'missing', error: new DOMException('gone', 'NotFoundError') });
    renderDialog();

    fireEvent.click(row());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(recentFileReopenMessage(ENTRY.name, 'not-found')));
    expect(document.body.textContent).not.toContain(recentFileReopenCopy.retry);
  });

  it('offers Remove from list for a gone file when the host can remove it', async () => {
    stageHandle(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
    const onRemoveEntry = vi.fn();
    renderDialog(onRemoveEntry);

    fireEvent.click(row());
    const remove = await screen.findByRole('button', { name: `Remove “${ENTRY.name}” from the list` });
    expect(remove.textContent).toBe(recentFileReopenCopy.removeFromList);
    fireEvent.click(remove);
    expect(onRemoveEntry).toHaveBeenCalledWith(ENTRY);
  });

  it('keeps Try Again for a read that failed for another reason', async () => {
    stageHandle(() => Promise.reject(new DOMException('busy', 'NotReadableError')));
    renderDialog(vi.fn());

    fireEvent.click(row());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(recentFileReopenMessage(ENTRY.name, 'read-failed')));
    expect(row().textContent).toContain(recentFileReopenCopy.retry);
    expect(screen.queryByRole('button', { name: /from the list/u })).toBeNull();
  });
});
