// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { clearPendingDropProjects, takeDropProjectRequest } from './hubDropProject';
import { FOLDER_PICK_BUSY_NOTICE, FOLDER_TABS_UNREADABLE_NOTICE, pickFolderAsProject } from './pickFolderAsProject';

function ports() {
  return { showToast: vi.fn(), openFileList: vi.fn(), beforeRequest: vi.fn() };
}

function shellFolders(pick: () => Promise<unknown>, entries: () => Promise<unknown>) {
  const folders = { pick: vi.fn(pick), entries: vi.fn(entries), read: vi.fn() } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return folders;
}

afterEach(() => {
  installPlatformHost(webPlatformHost);
  clearPendingDropProjects();
});

describe('pickFolderAsProject never drops a pick without a word', () => {
  it('a second pick while the first is still reading says so, once, and the next pick after it proceeds', async () => {
    let releaseListing = null as (() => void) | null;
    const listed = [{ path: 'a.jpg', kind: 'file' as const, size: 1, modified: 1 }];
    const folders = shellFolders(
      async () => ({ ok: true, value: { id: 'a'.repeat(32), name: 'Shelf' } }),
      async () => ({ ok: true, value: listed }),
    );
    // Only the first listing is held open; later picks list at once.
    vi.mocked(folders.entries).mockImplementationOnce(() => new Promise((resolve) => { releaseListing = () => resolve({ ok: true, value: listed }); }));
    const first = pickFolderAsProject(ports());
    await vi.waitFor(() => expect(folders.entries).toHaveBeenCalledOnce());

    const second = ports();
    try {
      expect(await pickFolderAsProject(second)).toBe('busy');
      expect(second.showToast).toHaveBeenCalledExactlyOnceWith(FOLDER_PICK_BUSY_NOTICE, 'info');
      expect(FOLDER_PICK_BUSY_NOTICE).not.toMatch(/will open|later|queued/i);
      expect(folders.pick).toHaveBeenCalledOnce();
    } finally {
      releaseListing?.();
      await first;
    }
    expect(await first).toBe('requested');
    const third = ports();
    expect(await pickFolderAsProject(third)).toBe('requested');
    expect(third.showToast).not.toHaveBeenCalledWith(FOLDER_PICK_BUSY_NOTICE, 'info');
  });

  it('"Open in tabs" with every photo unreadable shows an error and opens nothing', async () => {
    const listed = Array.from({ length: 3 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    const folders = shellFolders(async () => ({ ok: true, value: { id: 'b'.repeat(32), name: 'Gone' } }), async () => ({ ok: true, value: listed }));
    vi.mocked(folders.read).mockImplementation(async () => ({ ok: false, code: 'gone' }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    takeDropProjectRequest()?.openInTabs();

    await vi.waitFor(() => expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(FOLDER_TABS_UNREADABLE_NOTICE, 'error'));
    expect(folders.read).toHaveBeenCalledTimes(3);
    expect(deps.openFileList).not.toHaveBeenCalled();
  });

  it('"Open in tabs" with some unreadable opens the rest and counts the unreadable', async () => {
    const listed = Array.from({ length: 4 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    const folders = shellFolders(async () => ({ ok: true, value: { id: 'c'.repeat(32), name: 'Half' } }), async () => ({ ok: true, value: listed }));
    vi.mocked(folders.read).mockImplementation(async ({ path }) => (
      path === '0.jpg' || path === '2.jpg' ? { ok: false, code: 'denied' } : { ok: true, value: new Uint8Array([1]) }
    ));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    takeDropProjectRequest()?.openInTabs();

    await vi.waitFor(() => expect(deps.showToast).toHaveBeenCalledOnce());
    expect(deps.openFileList).toHaveBeenCalledOnce();
    expect((deps.openFileList.mock.calls[0]?.[0] as File[]).map((file) => file.name)).toEqual(['1.jpg', '3.jpg']);
    expect(deps.showToast).toHaveBeenCalledWith('2 photos couldn’t be read', 'info');
  });
});
