import { afterEach, describe, expect, it } from 'vitest';

import { projectPhotoSourceKind } from '@/lib/automation/recipe/projectManagement';
import { projectMethodSourceInput } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { toSyncableProject } from '@/lib/hosted/syncEngine';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { toLibraryDocumentSummary } from '@/ui/automation/shared/librarySummaries';
import { FolderLinkedReadError, isAnyLinkedSource, isLinkedSource, linkedFileHandle, linkedSourceName, readLinkedFile } from './linkedSource';
import type { LibraryDocumentFolderSource, LibraryDocumentRef, LibraryProject } from './types';

const GRANT = 'fedcba9876543210fedcba9876543210';
const SOURCE: LibraryDocumentFolderSource = { kind: 'folder', grantId: GRANT, path: 'shoots/day 1/shelf.jpg' };

function fakeFolders(reply: { bytes?: Uint8Array; code?: DesktopErrorCode; grants?: string[] }) {
  const counts = { read: 0, grants: 0, other: 0 };
  const reads: unknown[] = [];
  const other = async () => { counts.other += 1; return { ok: false as const, code: 'failed' as const }; };
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      counts.read += 1;
      reads.push(request);
      return reply.code ? { ok: false as const, code: reply.code } : { ok: true as const, value: reply.bytes ?? new Uint8Array([1, 2, 3]) };
    },
    grants: async () => {
      counts.grants += 1;
      return { ok: true as const, value: (reply.grants ?? [GRANT]).map(id => ({ id, name: 'Shelf' })) };
    },
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { counts, reads };
}

afterEach(() => installPlatformHost(webPlatformHost));

describe('readLinkedFile on a folder ref', () => {
  it('reads through folders.read once and returns the bytes as a File', async () => {
    const { counts, reads } = fakeFolders({ bytes: new Uint8Array([9, 8, 7, 6]) });
    const read = await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: true });
    expect(counts).toEqual({ read: 1, grants: 0, other: 0 });
    expect(reads).toEqual([{ grantId: GRANT, path: 'shoots/day 1/shelf.jpg' }]);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.file.name).toBe('shelf.jpg');
    expect([...new Uint8Array(await read.file.arrayBuffer())]).toEqual([9, 8, 7, 6]);
  });

  it('is unavailable on the web, where there is no folders section', async () => {
    expect(webPlatformHost.folders).toBeNull();
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: true })).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('answers missing for a gone file and no-access for a forgotten grant', async () => {
    const gone = fakeFolders({ code: 'not-found' });
    const missing = await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false });
    expect(missing).toMatchObject({ ok: false, reason: 'missing' });
    expect(gone.counts).toEqual({ read: 1, grants: 1, other: 0 });
    expect('error' in missing && missing.error).toBeInstanceOf(DOMException);

    fakeFolders({ code: 'not-found', grants: [] });
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false })).toMatchObject({ ok: false, reason: 'no-access' });
    fakeFolders({ code: 'gone' });
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false })).toMatchObject({ ok: false, reason: 'no-access' });
    fakeFolders({ code: 'denied' });
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false })).toMatchObject({ ok: false, reason: 'no-access' });
    fakeFolders({ code: 'damaged' });
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false })).toMatchObject({ ok: false, reason: 'no-access' });
  });

  it('rejects other shell failures', async () => {
    fakeFolders({ code: 'too-large' });
    await expect(readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false })).rejects.toBeInstanceOf(FolderLinkedReadError);
  });

  it('honours stillWanted and opened without reading', async () => {
    const { counts } = fakeFolders({});
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: true, stillWanted: () => false })).toEqual({ ok: false, reason: 'cancelled' });
    const opened = new File(['x'], 'shelf.jpg');
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: true, opened })).toEqual({ ok: true, file: opened });
    expect(counts.read).toBe(0);
  });

  it('refuses an already-opened file once the grant is forgotten, without reading', async () => {
    const { counts } = fakeFolders({ grants: [] });
    const opened = new File(['x'], 'shelf.jpg');
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false, opened })).toEqual({ ok: false, reason: 'denied' });
    expect(counts.read).toBe(0);
    expect(counts.grants).toBe(1);
  });

  it('refuses an already-opened file when the grant list cannot be read', async () => {
    const { counts } = fakeFolders({});
    const folders = (await import('@/lib/platform/host/platformHost')).getPlatformHost().folders!;
    installPlatformHost({ ...webPlatformHost, folders: { ...folders, grants: async () => ({ ok: false as const, code: 'failed' as const }) } });
    expect(await readLinkedFile(SOURCE, { mustBe: 'whatever-is-there', prompt: false, opened: new File(['x'], 'shelf.jpg') })).toEqual({ ok: false, reason: 'denied' });
    expect(counts.read).toBe(0);
  });

  it('types the File from its extension, like a handle getFile()', async () => {
    fakeFolders({});
    const read = await readLinkedFile({ kind: 'folder', grantId: GRANT, path: 'shoots/a.jpg' }, { mustBe: 'whatever-is-there', prompt: false });
    expect(read.ok && read.file.type).toBe('image/jpeg');
    const png = await readLinkedFile({ kind: 'folder', grantId: GRANT, path: 'b.PNG' }, { mustBe: 'whatever-is-there', prompt: false });
    expect(png.ok && png.file.type).toBe('image/png');
  });

  it('feeds the Method reader the same handle-shaped input', async () => {
    const { counts } = fakeFolders({});
    const input = await projectMethodSourceInput({ documents: [ref()] }, 'folder-doc', async () => { throw new Error('no handle check for a grant'); });
    expect(input.kind).toBe('handle');
    expect(input.kind === 'handle' && input.file.name).toBe('shelf.jpg');
    expect(counts.read).toBe(1);
  });

  it('names the file and has no browser handle', () => {
    expect(linkedSourceName({ source: SOURCE })).toBe('shelf.jpg');
    expect(linkedFileHandle(SOURCE)).toBeUndefined();
  });

  it('distinguishes isAnyLinkedSource from narrow handle-only isLinkedSource', () => {
    const handleSource = { kind: 'handle' as const, handle: { name: 'a.jpg' } as FileSystemFileHandle };
    const snapshotSource = { kind: 'snapshot' as const, tileDocumentId: 'tile-1' };
    const placeholderSource = { kind: 'placeholder' as const, reason: 'remote-handle' as const };
    expect(isLinkedSource(handleSource)).toBe(true);
    expect(isLinkedSource(SOURCE)).toBe(false);
    expect(isAnyLinkedSource(handleSource)).toBe(true);
    expect(isAnyLinkedSource(SOURCE)).toBe(true);
    expect(isAnyLinkedSource(snapshotSource)).toBe(false);
    expect(isAnyLinkedSource(placeholderSource)).toBe(false);
  });
});

function ref(): LibraryDocumentRef {
  return {
    id: 'folder-doc', title: 'shelf.jpg', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
    source: SOURCE, originalFolder: { grantId: GRANT, path: 'shoots/raw.jpg' },
  };
}

describe('folder refs leaving the store', () => {
  it('sync sends exactly { kind: "handle" } and no grant id or path', () => {
    const project: LibraryProject = {
      id: 'p', name: 'Shelf', createdAt: 1, updatedAt: 2, documents: [ref()],
      folderSource: { kind: 'grant', grantId: GRANT, name: 'Shelf' },
    };
    const outbound = toSyncableProject(project);
    expect(outbound.documents[0]!.source).toStrictEqual({ kind: 'handle' });
    const text = JSON.stringify(outbound);
    expect(text).not.toContain(GRANT);
    expect(text).not.toContain('shoots');
  });

  it('the recipe and automation summaries report a linked device file', () => {
    expect(projectPhotoSourceKind(SOURCE)).toBe('handle');
    const summary = toLibraryDocumentSummary(ref());
    expect([summary.source, summary.sourceKind]).toEqual(['handle', 'handle']);
    expect(JSON.stringify(summary)).not.toContain(GRANT);
  });
});
