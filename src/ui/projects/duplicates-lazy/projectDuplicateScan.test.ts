import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import { encodeStoredThumbnail, libraryThumbnailReference, parseLibraryThumbnailReference, type StoredDocumentThumbnail } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { DuplicateSignature } from './duplicateSignatures';
import { photoDetails, scanProjectDuplicates } from './projectDuplicateScan';

const mocks = vi.hoisted(() => ({
  sha256Calls: 0,
  hashedSizes: [] as number[],
  fastSignature: false,
  fastSignatureSeq: 0,
  readThumbs: vi.fn<typeof readLibraryThumbnailRecords>(),
  loadHeader: vi.fn<typeof loadProjectDocumentSnapshotHeader>(),
}));

vi.mock('@/lib/automation/core/digest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return {
    ...actual,
    sha256Blob: async (blob: Blob) => {
      mocks.sha256Calls += 1;
      mocks.hashedSizes.push(blob.size);
      return actual.sha256Blob(blob);
    },
  };
});

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...actual,
    readLibraryThumbnailRecords: (...args: Parameters<typeof readLibraryThumbnailRecords>) => mocks.readThumbs(...args),
  };
});

vi.mock('@/lib/library/projectDocuments', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/projectDocuments')>();
  return {
    ...actual,
    loadProjectDocumentSnapshotHeader: (...args: Parameters<typeof loadProjectDocumentSnapshotHeader>) => mocks.loadHeader(...args),
  };
});

vi.mock('@/lib/automation/project/jobs/projectMethodKeptReads', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeptReads')>();
  return {
    ...actual,
    readProjectKeptLooks: vi.fn(async () => new Map()),
  };
});

vi.mock('./duplicateSignatures', async importOriginal => {
  const actual = await importOriginal<typeof import('./duplicateSignatures')>();
  return {
    ...actual,
    duplicateSignature: (frame: Parameters<typeof actual.duplicateSignature>[0]): DuplicateSignature => {
      if (mocks.fastSignature) {
        mocks.fastSignatureSeq += 1;
        return { hash: '0000000000000000', mean: mocks.fastSignatureSeq, pixels: new Uint8Array(0), input: new Uint8Array(0) };
      }
      return actual.duplicateSignature(frame);
    },
  };
});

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
  mocks.sha256Calls = 0;
  mocks.hashedSizes = [];
  mocks.fastSignature = false;
  mocks.fastSignatureSeq = 0;
  mocks.readThumbs.mockReset();
  mocks.loadHeader.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

function handleRef(id: string, bytes: Uint8Array, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  const file = new File([bytes as Uint8Array<ArrayBuffer>], `${id}.jpg`, { type: 'image/jpeg' });
  const handle = {
    kind: 'file',
    name: `${id}.jpg`,
    queryPermission: async () => 'granted',
    getFile: async () => file,
  } as unknown as FileSystemFileHandle;
  return {
    id,
    title: id,
    width: 1200,
    height: 1200,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'handle', handle },
    ...overrides,
  };
}

function makeProject(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: 'dup-proj', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents };
}

const VALID_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAB3RJTUUH5AgSCg0wN6m5fQAAAB1pVFh0Q29tbWVudAAAAAAAQ3JlYXRlZCB3aXRoIEdJTVBkLmUHAAAAFklEQVQY02P8z8AARIQB46hC+AwDAwB/Igf9d7vWAAAAAElFTkSuQmCC';

describe('scanProjectDuplicates scale optimizations', () => {
  it('hashes linked files only when another photo has the same byte size and preserves availability', async () => {
    mocks.readThumbs.mockResolvedValue(new Map());
    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
      queueMicrotask(() => cb({ didTimeout: false, timeRemaining: () => 50 }));
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', vi.fn());

    const unique1 = new Uint8Array(101).fill(1);
    const unique2 = new Uint8Array(202).fill(2);
    const dupBytes = new Uint8Array(303).fill(3);
    const sameSizeA = new Uint8Array(404).fill(4);
    const sameSizeB = new Uint8Array(404).fill(5);

    const project = makeProject([
      handleRef('unique-1', unique1, { addedAt: 1 }),
      handleRef('unique-2', unique2, { addedAt: 2 }),
      handleRef('dup-a', dupBytes, { addedAt: 3 }),
      handleRef('dup-b', dupBytes, { addedAt: 4 }),
      handleRef('same-size-a', sameSizeA, { addedAt: 5 }),
      handleRef('same-size-b', sameSizeB, { addedAt: 6 }),
    ]);

    const result = await scanProjectDuplicates(project, new AbortController().signal, () => {});
    expect(mocks.sha256Calls).toBe(4);
    expect(mocks.hashedSizes.sort((a, b) => a - b)).toEqual([303, 303, 404, 404]);
    expect(result.unavailable).toBe(0);
    expect(result.groups.map(group => group.map(photo => photo.ref.id))).toEqual([['dup-a', 'dup-b']]);
  });

  it('skips hashing unique-sized folder-linked files while still grouping colliding folder files', async () => {
    mocks.readThumbs.mockResolvedValue(new Map());
    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
      queueMicrotask(() => cb({ didTimeout: false, timeRemaining: () => 50 }));
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', vi.fn());

    const files = new Map<string, Uint8Array>([
      ['a/unique.jpg', new Uint8Array([1, 2, 3])],
      ['a/dup-1.jpg', new Uint8Array([9, 8, 7, 6, 5])],
      ['a/dup-2.jpg', new Uint8Array([9, 8, 7, 6, 5])],
    ]);
    const other = async () => ({ ok: false as const, code: 'failed' as const });
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: async (request: { grantId: string; path: string }) => {
          const bytes = files.get(request.path);
          return bytes ? { ok: true as const, value: bytes } : { ok: false as const, code: 'not-found' as const };
        },
        grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
        pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
        onChanged: () => () => {},
      } as unknown as PlatformFoldersSection,
    });

    const project = makeProject([
      folderRef('a/unique.jpg', { id: 'f-unique', addedAt: 1 }),
      folderRef('a/dup-1.jpg', { id: 'f-dup-1', addedAt: 2 }),
      folderRef('a/dup-2.jpg', { id: 'f-dup-2', addedAt: 3 }),
    ]);

    const result = await scanProjectDuplicates(project, new AbortController().signal, () => {});
    expect(mocks.sha256Calls).toBe(2);
    expect(mocks.hashedSizes).toEqual([5, 5]);
    expect(result.unavailable).toBe(0);
    expect(result.groups.map(group => group.map(photo => photo.ref.id))).toEqual([['f-dup-1', 'f-dup-2']]);
  });

  it('retains up to 1,536 decoded thumbnail signatures in cache without re-decoding', async () => {
    mocks.fastSignature = true;
    const count = 1536;
    const projectId = 'dup-cache-1536';
    const thumbRef = (i: number) => libraryThumbnailReference(projectId, `s-${i}`, `dup-cache-rev-${i}`);
    const baseRecord = encodeStoredThumbnail(projectId, 's-0', VALID_PNG_DATA_URL, 'dup-cache-rev-0')!;

    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
      queueMicrotask(() => cb({ didTimeout: false, timeRemaining: () => 50 }));
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    mocks.readThumbs.mockImplementation(async refs => {
      const out = new Map<string, StoredDocumentThumbnail>();
      for (const ref of refs) {
        if (!ref) continue;
        const parsed = parseLibraryThumbnailReference(ref);
        out.set(ref, { ...baseRecord, rev: parsed?.rev ?? 'dup-cache-rev-0' });
      }
      return out;
    });
    mocks.loadHeader.mockImplementation(async () => ({
      compositeResource: { contentHash: 'shared-cache-test-hash' },
      document: { annotations: [], layers: [] },
    }) as unknown as Awaited<ReturnType<typeof loadProjectDocumentSnapshotHeader>>);

    const createImageBitmapMock = vi.fn(async () => ({
      width: 128,
      height: 128,
      close: vi.fn(),
    }) as unknown as ImageBitmap);
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);
    const emptyImageData = { width: 128, height: 128, data: new Uint8ClampedArray(128 * 128 * 4) } as ImageData;
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: vi.fn(),
          getImageData: () => emptyImageData,
        }),
      }),
    });

    const makeSnapshotDoc = (i: number): LibraryDocumentRef => ({
      id: `s-${i}`,
      title: `snap-${i}`,
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: thumbRef(i),
      addedAt: i,
      source: { kind: 'snapshot', tileDocumentId: `tile-${i}` },
    });

    const docs = Array.from({ length: count }, (_, i) => makeSnapshotDoc(i));
    await scanProjectDuplicates(makeProject(docs), new AbortController().signal, () => {});
    expect(createImageBitmapMock).toHaveBeenCalledTimes(count);

    // Re-scanning the earliest entries hits the 1,536-entry signature cache with zero decodes.
    createImageBitmapMock.mockClear();
    await scanProjectDuplicates(makeProject(docs.slice(0, 16)), new AbortController().signal, () => {});
    expect(createImageBitmapMock).not.toHaveBeenCalled();

    // Entry 1,537 evicts entry 0 while keeping entry 1 cached.
    await scanProjectDuplicates(makeProject([makeSnapshotDoc(count)]), new AbortController().signal, () => {});
    createImageBitmapMock.mockClear();
    await scanProjectDuplicates(makeProject([docs[0]!, docs[1]!]), new AbortController().signal, () => {});
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
  });
});
