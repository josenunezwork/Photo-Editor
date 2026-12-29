import { afterEach, describe, expect, it } from 'vitest';

import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentFolderSource, LibraryDocumentHandleSource, LibraryDocumentSource } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { askSetLinkedFileStamp, askSetLinkedReadUnchanged, askSetStampNeedsDigest, type AskSetLinkedRead } from './askSetSourceRevision';

const GRANT = '0123456789abcdef0123456789abcdef';
const FOLDER: LibraryDocumentFolderSource = { kind: 'folder', grantId: GRANT, path: 'shoots/shelf.jpg' };
const HANDLE = { kind: 'handle', handle: { name: 'shelf.jpg' } as FileSystemFileHandle } as LibraryDocumentHandleSource;

// Main's comparison and stamp (useAskSetController.ts before this change), kept as the oracle.
function mainUnchanged(captured: AskSetLinkedRead, live: AskSetLinkedRead): boolean {
  return live.file.size === captured.file.size && live.file.lastModified === captured.file.lastModified
    && live.sha256 === captured.sha256;
}
function mainStamp(projectId: string, refId: string, file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `file:${projectId}:${refId}:${file.name}:${file.size}:${file.lastModified}`;
}

/** A desktop folder host whose file bytes the test can change; each read builds a fresh File, as the shell does. */
function fakeFolderHost(initial: Uint8Array) {
  const state = { bytes: initial, reads: 0 };
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async () => { state.reads += 1; return { ok: true as const, value: state.bytes.slice() }; },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return state;
}

// The shell's File takes the read time as lastModified; wait past the clock tick so two reads differ.
async function readAt(source: LibraryDocumentSource): Promise<AskSetLinkedRead & { file: File }> {
  const before = Date.now();
  while (Date.now() <= before) await new Promise(resolve => setTimeout(resolve, 1));
  const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: true });
  if (!read.ok) throw new Error('read failed');
  return { source, file: read.file, sha256: await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) };
}

afterEach(() => installPlatformHost(webPlatformHost));

describe('askSetLinkedReadUnchanged', () => {
  it('answers current for a folder photo re-read with a new lastModified (main: changed)', async () => {
    const host = fakeFolderHost(new Uint8Array([1, 2, 3, 4]));
    const first = await readAt(FOLDER);
    const second = await readAt(FOLDER);
    expect(host.reads).toBe(2);
    expect(second.file.lastModified).not.toBe(first.file.lastModified);
    expect(mainUnchanged(first, second)).toBe(false);
    expect(askSetLinkedReadUnchanged(first, second)).toBe(true);
  });

  it('answers changed for a folder photo with one changed byte at the same size, or a different size', async () => {
    const host = fakeFolderHost(new Uint8Array([1, 2, 3, 4]));
    const first = await readAt(FOLDER);
    host.bytes = new Uint8Array([1, 2, 9, 4]);
    const sameSize = await readAt(FOLDER);
    expect(sameSize.file.size).toBe(first.file.size);
    expect(askSetLinkedReadUnchanged(first, sameSize)).toBe(false);
    host.bytes = new Uint8Array([1, 2, 3, 4, 5]);
    expect(askSetLinkedReadUnchanged(first, await readAt(FOLDER))).toBe(false);
  });

  it('answers changed when the ref now names another path, another grant, or a handle', async () => {
    fakeFolderHost(new Uint8Array([1, 2, 3, 4]));
    const first = await readAt(FOLDER);
    const same = await readAt(FOLDER);
    expect(askSetLinkedReadUnchanged(first, { ...same, source: { ...FOLDER, path: 'shoots/other.jpg' } })).toBe(false);
    expect(askSetLinkedReadUnchanged(first, { ...same, source: { ...FOLDER, grantId: 'f'.repeat(32) } })).toBe(false);
    expect(askSetLinkedReadUnchanged(first, { ...same, source: HANDLE })).toBe(false);
  });

  it('keeps main exactly for a handle photo: a changed lastModified still answers changed', () => {
    const bytes = [1, 2, 3, 4];
    const cases: Array<[number, number, string, string]> = [
      [100, 100, 'a', 'a'], [100, 200, 'a', 'a'], [100, 100, 'a', 'b'],
    ];
    for (const [capturedAt, liveAt, capturedSha, liveSha] of cases) {
      const captured = { source: HANDLE, file: new File([new Uint8Array(bytes)], 'shelf.jpg', { lastModified: capturedAt }), sha256: capturedSha };
      const live = { source: HANDLE, file: new File([new Uint8Array(bytes)], 'shelf.jpg', { lastModified: liveAt }), sha256: liveSha };
      expect(askSetLinkedReadUnchanged(captured, live)).toBe(mainUnchanged(captured, live));
    }
    const grown = { source: HANDLE, file: new File([new Uint8Array([...bytes, 5])], 'shelf.jpg', { lastModified: 100 }), sha256: 'a' };
    const base = { source: HANDLE, file: new File([new Uint8Array(bytes)], 'shelf.jpg', { lastModified: 100 }), sha256: 'a' };
    expect(askSetLinkedReadUnchanged(base, grown)).toBe(false);
    expect(askSetLinkedReadUnchanged(base, { ...base, file: new File([new Uint8Array(bytes)], 'shelf.jpg', { lastModified: 200 }) })).toBe(false);
  });
});

describe('askSetLinkedFileStamp', () => {
  it('is equal across two folder reads and differs when a byte changes', async () => {
    const host = fakeFolderHost(new Uint8Array([1, 2, 3, 4]));
    expect(askSetStampNeedsDigest(FOLDER)).toBe(true);
    const first = await readAt(FOLDER);
    const second = await readAt(FOLDER);
    expect(mainStamp('p', 'r', first.file)).not.toBe(mainStamp('p', 'r', second.file));
    const stamp = (read: AskSetLinkedRead & { file: File }) => askSetLinkedFileStamp('p', 'r', FOLDER, read.file, read.sha256);
    expect(stamp(second)).toBe(stamp(first));
    host.bytes = new Uint8Array([1, 2, 9, 4]);
    expect(stamp(await readAt(FOLDER))).not.toBe(stamp(first));
  });

  it('keeps main byte for byte for a handle photo and needs no digest', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'shelf.jpg', { lastModified: 1234 });
    expect(askSetStampNeedsDigest(HANDLE)).toBe(false);
    expect(askSetLinkedFileStamp('p', 'r', HANDLE, file, null)).toBe(mainStamp('p', 'r', file));
    expect(askSetLinkedFileStamp('p', 'r', HANDLE, file, 'abc')).toBe(mainStamp('p', 'r', file));
  });
});
