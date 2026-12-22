// @vitest-environment jsdom
//
// A recent file that was moved or deleted is gone: Open Recent says so and
// leads to Choose Again or Remove from List,
// never a Try Again that can only fail the same way. Other read failures keep Try Again.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recentAssetId } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';
import { recentFileRemoveFailedMessage, recentFileReopenCopy, recentFileReopenMessage } from './recentFileReopenCopy';

const { readLinkedFile, removeRecentFile } = vi.hoisted(() => ({
  readLinkedFile: vi.fn(),
  removeRecentFile: vi.fn<(id: string) => Promise<boolean>>(),
}));

vi.mock('@/state/removeRecentFile', () => ({ removeRecentFile }));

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

function renderDialog(initial: RecentFileEntry[] = [ENTRY]) {
  const onOpenFile = vi.fn().mockResolvedValue({ opened: true });
  const onPickFile = vi.fn();
  const dialog = (entries: RecentFileEntry[]) => (
    <TooltipProvider>
      <RecentFilesDialog
        entries={entries}
        onClear={vi.fn()}
        onOpenChange={vi.fn()}
        onOpenFile={onOpenFile}
        onPickFile={onPickFile}
        open
      />
    </TooltipProvider>
  );
  const view = render(dialog(initial));
  return { onOpenFile, onPickFile, show: (entries: RecentFileEntry[]) => view.rerender(dialog(entries)) };
}

function row(): HTMLElement {
  return document.body.querySelector<HTMLElement>('[data-recent-entry] > button')!;
}

beforeEach(() => {
  readLinkedFile.mockReset();
  removeRecentFile.mockReset();
});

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

  it('removes a gone file once, then moves focus to the next row', async () => {
    stageHandle(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
    const next: RecentFileEntry = { ...ENTRY, id: 'image:Dune.jpg', name: 'Dune.jpg' };
    let finish = (_removed: boolean): void => undefined;
    removeRecentFile.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { show } = renderDialog([ENTRY, next]);

    fireEvent.click(row());
    const remove = await screen.findByRole('button', { name: `Remove “${ENTRY.name}” from the list` });
    expect(remove.textContent).toBe(recentFileReopenCopy.removeFromList);
    remove.focus();
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(removeRecentFile.mock.calls).toEqual([[ENTRY.id]]);

    show([next]);
    await act(async () => finish(true));
    expect(document.body.textContent).not.toContain(ENTRY.name);
    expect((document.activeElement as HTMLElement).dataset.recentRow).toBe(next.id);
  });

  it('says a removal failed on the row and leaves the button there to try again', async () => {
    stageHandle(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
    removeRecentFile.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderDialog();

    fireEvent.click(row());
    const remove = await screen.findByRole('button', { name: `Remove “${ENTRY.name}” from the list` });
    fireEvent.click(remove);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(recentFileRemoveFailedMessage(ENTRY.name)));
    expect(remove.isConnected).toBe(true);
    fireEvent.click(remove);
    await waitFor(() => expect(remove.isConnected).toBe(false));
    expect(removeRecentFile).toHaveBeenCalledTimes(2);
  });

  it('keeps Try Again for a read that failed for another reason', async () => {
    stageHandle(() => Promise.reject(new DOMException('busy', 'NotReadableError')));
    renderDialog();

    fireEvent.click(row());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(recentFileReopenMessage(ENTRY.name, 'read-failed')));
    expect(row().textContent).toContain(recentFileReopenCopy.retry);
    expect(screen.queryByRole('button', { name: /from the list/u })).toBeNull();
  });
});
