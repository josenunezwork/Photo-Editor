import { afterEach, describe, expect, it } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { photoDetails } from './projectDuplicateScan';

const GRANT = '0123456789abcdef0123456789abcdef';

function folderRef(path = 'shoots/sku-100.jpg', overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'folder-photo',
    title: 'sku-100',
    width: 1200,
    height: 1200,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'folder', grantId: GRANT, path },
    ...overrides,
  };
}

function installFoldersHost(options: { bytes?: Uint8Array; code?: DesktopErrorCode; grants?: string[] } = {}) {
  const reads: Array<{ grantId: string; path: string }> = [];
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      if (options.code) return { ok: false as const, code: options.code };
      return { ok: true as const, value: options.bytes ?? new Uint8Array([1, 2, 3, 4]) };
    },
    grants: async () => ({ ok: true as const, value: (options.grants ?? [GRANT]).map(id => ({ id, name: 'Shoots' })) }),
    pick: other,
    entries: other,
    write: other,
    reveal: other,
    watch: other,
    unwatch: other,
    forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads };
}

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

describe('photoDetails for desktop folder-linked photos', () => {
  it('hashes bytes and reports fileBytes for an accessible folder-linked photo', async () => {
    const bytes = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const { reads } = installFoldersHost({ bytes });
    const details = await photoDetails(folderRef('catalog/sku-100.jpg'), new AbortController().signal);
    const expectedHash = await sha256Blob(new Blob([bytes]));
    expect(reads).toEqual([{ grantId: GRANT, path: 'catalog/sku-100.jpg' }]);
    expect(details).toEqual({
      exact: `file:${expectedHash}`,
      fileBytes: bytes.byteLength,
      notes: [],
      edits: false,
    });
  });

  it('throws NotFoundError when a folder-linked file is missing on disk', async () => {
    installFoldersHost({ code: 'not-found', grants: [GRANT] });
    await expect(photoDetails(folderRef(), new AbortController().signal)).rejects.toMatchObject({
      name: 'NotFoundError',
    });
  });

  it('throws NotAllowedError when the folder grant is gone or denied', async () => {
    installFoldersHost({ code: 'not-found', grants: [] });
    await expect(photoDetails(folderRef(), new AbortController().signal)).rejects.toMatchObject({
      name: 'NotAllowedError',
    });

    installFoldersHost({ code: 'denied', grants: [GRANT] });
    await expect(photoDetails(folderRef(), new AbortController().signal)).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
  });

  it('returns null exact and fileBytes on web where no folders host section exists', async () => {
    installPlatformHost(webPlatformHost);
    const details = await photoDetails(folderRef(), new AbortController().signal);
    expect(details).toEqual({
      exact: null,
      fileBytes: null,
      notes: [],
      edits: false,
    });
  });
});
