import { afterEach, describe, expect, it, vi } from 'vitest';
import { embedPngExportMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectDocumentHasEdits, projectEditExportFile, readProjectExportOriginal } from './projectEditExport';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';

// Export "Originals" of a folder photo: the retained `originalFolder` (Method Keep's twin of
// `originalHandle`) is read through readLinkedFile, under the same replacement-epoch rule,
// and re-encoded without source metadata unless untouched original is explicitly requested.

const seam = vi.hoisted(() => ({ kinds: [] as string[] }));
vi.mock('@/lib/library/linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.kinds.push(args[0].kind); return real.readLinkedFile(...args); } };
});

const GRANT = 'a'.repeat(32);

function pngWithTag(r: number, g: number, b: number, tag: string): Uint8Array {
  const pixels = new Uint8Array([r, g, b, 255, g, b, r, 255]);
  return embedPngExportMetadata(encodeRgba8Png({ width: 2, height: 1, data: pixels }), { author: tag });
}

const ORIGINAL_BYTES = pngWithTag(10, 20, 30, 'FolderOwner');
const LINKED_BYTES = pngWithTag(40, 50, 60, 'LinkedOwner');

function fakeFolders(reply: { bytes?: Uint8Array; code?: DesktopErrorCode; grants?: string[] }) {
  const reads: { grantId: string; path: string }[] = [];
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return reply.code ? { ok: false as const, code: reply.code } : { ok: true as const, value: reply.bytes ?? ORIGINAL_BYTES };
    },
    grants: async () => ({ ok: true as const, value: (reply.grants ?? [GRANT]).map(id => ({ id, name: 'Shoot' })) }),
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return reads;
}

afterEach(() => { installPlatformHost(webPlatformHost); seam.kinds = []; });

const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
const headFile = vi.fn(async (ref: LibraryDocumentRef) =>
  new File([ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'other'], 'head.png', { type: 'image/png' }));

// A kept folder photo exactly as Method Keep writes it today (projectMethodLibrary.ts).
const keptFolder: LibraryDocumentRef = {
  id: 'r-kept', title: 'photo.png', width: 4, height: 2, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0,
  source: { kind: 'snapshot', tileDocumentId: 'tile-kept-look', fidelity: 'editable' },
  originalFolder: { grantId: GRANT, path: 'shoots/day 1/photo.png' },
};
const replacedFolder: LibraryDocumentRef = {
  ...keptFolder, id: 'r-replaced', source: { kind: 'snapshot', tileDocumentId: 'tile-upgraded', fidelity: 'editable' },
  versions: [{ id: 'ver-rep', tileDocumentId: 'tile-archived', savedAt: 10, estimatedBytes: 400, revisionAtSave: 1 }],
  replacedSource: { tileDocumentId: 'tile-upgraded', archivedVersionId: 'ver-rep', priorVersionIds: ['ver-rep'] },
};

describe('Export Originals of a folder photo', () => {
  it('reads the kept folder photo original, strips source metadata by default, and keeps exact bytes only when untouched original is requested', async () => {
    const reads = fakeFolders({});
    expect(photoReplacementEpoch(keptFolder)).toBe(0);
    expect(projectDocumentHasEdits(keptFolder, null)).toBe(true);
    headFile.mockClear();
    const file = await projectEditExportFile('p', keptFolder, 'originals', actions, headFile);
    expect(file?.name).toBe('photo.png');
    const cleanBytes = new Uint8Array(await file!.arrayBuffer());
    expect(new TextDecoder('latin1').decode(cleanBytes)).not.toContain('FolderOwner');
    expect((await decodePngPixels(cleanBytes)).data).toEqual(new Uint8Array([10, 20, 30, 255, 20, 30, 10, 255]));
    expect(reads).toEqual([{ grantId: GRANT, path: 'shoots/day 1/photo.png' }]);
    expect(seam.kinds).toEqual(['folder']);
    expect(headFile).not.toHaveBeenCalled();

    const untouched = await projectEditExportFile('p', keptFolder, 'originals', actions, headFile, { untouched: true });
    expect(new Uint8Array(await untouched!.arrayBuffer())).toEqual(ORIGINAL_BYTES);
  });

  it('exports the current folder link with metadata stripped when the photo was never kept', async () => {
    const reads = fakeFolders({ bytes: LINKED_BYTES });
    const linked: LibraryDocumentRef = { ...keptFolder, id: 'r-linked', source: { kind: 'folder', grantId: GRANT, path: 'shelf.png' }, originalFolder: undefined };
    const file = await projectEditExportFile('p', linked, 'originals', actions, headFile);
    const cleanBytes = new Uint8Array(await file!.arrayBuffer());
    expect(new TextDecoder('latin1').decode(cleanBytes)).not.toContain('LinkedOwner');
    expect((await decodePngPixels(cleanBytes)).data).toEqual(new Uint8Array([40, 50, 60, 255, 50, 60, 40, 255]));
    expect(reads).toEqual([{ grantId: GRANT, path: 'shelf.png' }]);
    expect(projectDocumentHasEdits(linked, null)).toBe(false);
  });

  it('falls back to the current head for a replaced folder photo, as a replaced handle photo does', async () => {
    const reads = fakeFolders({});
    expect(photoReplacementEpoch(replacedFolder)).toBeGreaterThan(0);
    expect(projectDocumentHasEdits(replacedFolder, null)).toBe(false);
    headFile.mockClear();
    const file = await projectEditExportFile('p', replacedFolder, 'originals', actions, headFile);
    expect(await file?.text()).toBe('tile-upgraded');
    expect(headFile).toHaveBeenCalledExactlyOnceWith(replacedFolder);
    expect(reads).toEqual([]);
    expect(seam.kinds).toEqual([]);
  });

  it('raises the denied-handle copy when the shell refuses the folder or the grant is gone', async () => {
    const deniedHandle = { queryPermission: async () => 'denied', requestPermission: async () => 'denied', getFile: vi.fn() } as unknown as FileSystemFileHandle;
    const handleMessage = await readProjectExportOriginal(deniedHandle, { source: { kind: 'handle', handle: deniedHandle } } as LibraryDocumentRef).then(() => 'read', (error: Error) => error.message);
    expect(handleMessage).toBe(PROJECT_LINKED_COPY.exportReadDenied);
    for (const reply of [{ code: 'denied' as const }, { code: 'gone' as const }, { code: 'not-found' as const, grants: [] }]) {
      fakeFolders(reply);
      await expect(projectEditExportFile('p', keptFolder, 'originals', actions, headFile)).rejects.toThrow(handleMessage);
    }
  });

  it('rejects with the missing-file error, not the head, when the original is gone from its folder', async () => {
    fakeFolders({ code: 'not-found' });
    headFile.mockClear();
    const error = await projectEditExportFile('p', keptFolder, 'originals', actions, headFile).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('NotFoundError');
    expect(headFile).not.toHaveBeenCalled();
  });
});

// main's Originals path before folder photos, verbatim: the linked handle, else the retained handle while never
// replaced, read by readProjectExportOriginal; else the head.
async function mainOriginals(ref: LibraryDocumentRef, original: (ref: LibraryDocumentRef) => Promise<File | null>) {
  const handle = ref.source.kind === 'handle' ? ref.source.handle : photoReplacementEpoch(ref) === 0 ? ref.originalHandle : undefined;
  return handle ? readProjectExportOriginal(handle, ref) : original(ref);
}

function handleFor(label: string, r: number) {
  const bytes = pngWithTag(r, 90, 120, label);
  return {
    kind: 'file',
    name: `${label}.png`,
    queryPermission: async () => 'granted',
    getFile: async () => new File([bytes as BlobPart], `${label}.png`, { type: 'image/png', lastModified: 0 }),
  } as unknown as FileSystemFileHandle;
}

describe('handle photos keep routing and strip metadata by default', () => {
  const base: LibraryDocumentRef = { id: 'h', title: 'h.png', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0,
    source: { kind: 'snapshot', tileDocumentId: 'tile-head' } };
  const cells: [string, LibraryDocumentRef, string | null][] = [
    ['linked handle', { ...base, source: { kind: 'handle', handle: handleFor('linked', 11) } }, 'linked'],
    ['kept handle', { ...base, originalHandle: handleFor('kept-original', 22) }, 'kept-original'],
    ['replaced handle', { ...replacedFolder, originalFolder: undefined, originalHandle: handleFor('superseded', 33) }, null],
    ['plain snapshot', base, null],
    ['handle and folder both retained', { ...base, originalHandle: handleFor('handle-wins', 44), originalFolder: { grantId: GRANT, path: 'x.png' } }, 'handle-wins'],
  ];
  it.each(cells)('%s: same source routing, same has-edits, never a folder read', async (_label, ref, expectedTag) => {
    const reads = fakeFolders({});
    const viaMain = vi.fn(headFile), viaNew = vi.fn(headFile);
    const expected = await mainOriginals(ref, viaMain);
    seam.kinds = [];
    const actual = await projectEditExportFile('p', ref, 'originals', actions, viaNew);
    expect({ name: actual?.name, type: actual?.type }).toEqual({ name: expected?.name, type: expected?.type });
    if (expectedTag) {
      const cleanBytes = new Uint8Array(await actual!.arrayBuffer());
      expect(new TextDecoder('latin1').decode(cleanBytes)).not.toContain(expectedTag);
      const expectedPixels = await decodePngPixels(new Uint8Array(await expected!.arrayBuffer()));
      expect((await decodePngPixels(cleanBytes)).data).toEqual(expectedPixels.data);
      const untouched = await projectEditExportFile('p', ref, 'originals', actions, vi.fn(headFile), { untouched: true });
      expect(new Uint8Array(await untouched!.arrayBuffer())).toEqual(new Uint8Array(await expected!.arrayBuffer()));
    } else {
      expect(await actual?.text()).toEqual(await expected?.text());
    }
    expect(viaNew.mock.calls).toEqual(viaMain.mock.calls);
    expect(seam.kinds.every(kind => kind === 'handle')).toBe(true);
    expect(reads).toEqual([]);
    // main's has-edits rule for a closed photo.
    expect(projectDocumentHasEdits(ref, null)).toBe(Boolean(ref.originalHandle) && photoReplacementEpoch(ref) === 0);
  });
});
