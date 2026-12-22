// @vitest-environment jsdom
//
// Open Recent offers Reopen for every photo the Hub reopens silently: a Library
// photo linked by a captured handle or a desktop folder grant, not only one with
// a handle in the recent side-table.
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { RecentFilesDialog } from './RecentFilesDialog';
import { recentFileReopenMessage } from './recentFileReopenCopy';

const { readLinkedFile, ensureReadPermission } = vi.hoisted(() => ({
  readLinkedFile: vi.fn(),
  ensureReadPermission: vi.fn(),
}));

vi.mock('@/lib/library/linkedSource', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile,
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/fsAccess')>(),
  ensureReadPermission,
  supportsFileSystemAccess: () => true,
}));

const ENTRY: RecentFileEntry = { id: 'image:a.jpg', kind: 'image', name: 'a.jpg', timestamp: 1_600_000_000_000 };

function stage(source: LibraryDocumentSource): void {
  const ref: LibraryDocumentRef = {
    id: 'doc-1',
    title: 'Front',
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source,
    addedAt: 1,
  };
  const project = { id: 'p1', name: 'Shoot', createdAt: 1, updatedAt: 1, documents: [ref] } as LibraryProject;
  useLibraryStore.setState({ hydrated: true, recentAssets: {}, projects: [project] });
}

function renderDialog() {
  const onOpenFile = vi.fn().mockResolvedValue({ opened: true });
  const onOpenChange = vi.fn();
  const onPickFile = vi.fn();
  render(
    <TooltipProvider>
      <RecentFilesDialog entries={[ENTRY]} onClear={vi.fn()} onOpenChange={onOpenChange} onOpenFile={onOpenFile} onPickFile={onPickFile} open />
    </TooltipProvider>,
  );
  return { onOpenChange, onOpenFile, onPickFile };
}

function reopenButton(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[data-recent-action="reopen"]');
}

beforeEach(() => {
  readLinkedFile.mockReset();
  ensureReadPermission.mockReset();
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState({ hydrated: false, recentAssets: {}, projects: [] });
});

describe('Open Recent reopens Library-linked photos', () => {
  it('offers Reopen for a folder-linked photo and opens the read file with no handle', async () => {
    stage({ kind: 'folder', grantId: 'g1', path: 'Shoot/a.jpg' });
    const file = new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' });
    readLinkedFile.mockResolvedValue({ ok: true, file });
    const { onOpenChange, onOpenFile, onPickFile } = renderDialog();

    const button = reopenButton();
    expect(button).not.toBeNull();
    expect(button!.querySelector('[data-recent-project]')?.textContent).toBe('From Shoot');
    expect(document.body.querySelector('[data-recent-action="pick"]')).toBeNull();
    // RotateCcw means Reset only: Reopen draws an open folder.
    expect([...button!.querySelectorAll('svg')].pop()?.getAttribute('class')).toMatch(/lucide-folder-open/);
    fireEvent.click(button!);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(readLinkedFile).toHaveBeenCalledTimes(1);
    expect(readLinkedFile).toHaveBeenCalledWith({ kind: 'folder', grantId: 'g1', path: 'Shoot/a.jpg' }, { prompt: false });
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile.mock.calls[0]).toEqual([file]);
    expect(ensureReadPermission).not.toHaveBeenCalled();
    expect(onPickFile).not.toHaveBeenCalled();
  });

  it('keeps the row with the read failure when the folder read fails, and retries the same link', async () => {
    stage({ kind: 'folder', grantId: 'g1', path: 'Shoot/a.jpg' });
    readLinkedFile.mockResolvedValue({ ok: false, reason: 'no-access' });
    const { onOpenChange, onOpenFile } = renderDialog();

    fireEvent.click(reopenButton()!);

    await waitFor(() => expect(document.body.textContent).toContain(recentFileReopenMessage('a.jpg', 'read-failed')));
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(document.body.querySelector('[data-recent-action="pick-again"]')).not.toBeNull();

    fireEvent.click(reopenButton()!);
    await waitFor(() => expect(readLinkedFile).toHaveBeenCalledTimes(2));
    expect(readLinkedFile.mock.calls[1][0]).toEqual({ kind: 'folder', grantId: 'g1', path: 'Shoot/a.jpg' });
  });

  it('reopens a handle-linked Library photo through its handle', async () => {
    const file = new File([new Uint8Array([2])], 'a.jpg', { type: 'image/jpeg' });
    const handle = { kind: 'file', name: 'a.jpg', getFile: vi.fn().mockResolvedValue(file) } as unknown as FileSystemFileHandle;
    stage({ kind: 'handle', handle } as LibraryDocumentSource);
    ensureReadPermission.mockResolvedValue(true);
    const { onOpenChange, onOpenFile } = renderDialog();

    fireEvent.click(reopenButton()!);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(ensureReadPermission).toHaveBeenCalledWith(handle);
    expect(onOpenFile).toHaveBeenCalledWith(file, handle);
    expect(readLinkedFile).not.toHaveBeenCalled();
  });

  it('keeps Reopen quiet until the row is hovered or focused, and Choose… in view', () => {
    stage({ kind: 'folder', grantId: 'g1', path: 'Shoot/a.jpg' });
    renderDialog();
    const action = () => document.body.querySelector<HTMLElement>('[data-recent-row-action]')!;
    expect(action().textContent).toBe('Reopen');
    expect(action().className).toContain('opacity-0');
    expect(action().className).toContain('group-focus-visible:opacity-100');

    cleanup();
    useLibraryStore.setState({ projects: [] });
    renderDialog();
    expect(action().textContent).toBe('Choose…');
    expect(action().className).not.toContain('opacity-0');
  });
});
