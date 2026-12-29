// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as encoding from '@/lib/export/exportFormats';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { BATCH_EXPORT_SETTINGS_STORAGE_KEY, DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';

vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
}));

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

// Batch export "Originals" of a kept folder photo: the retained `originalFolder` is read
// through the desktop folder grant (read only), exactly as a retained handle is read.

const GRANT = 'b'.repeat(32);
const ORIGINAL_PNG = encodeRgba8PngFastBytes({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) });
const HANDLE_PNG = encodeRgba8PngFastBytes({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]) });
const HEAD_PIXELS = { width: 2, height: 1, data: new Uint8Array([200, 201, 202, 255, 203, 204, 205, 255]) };
const ENCODED_HEAD = new Uint8Array([9, 8, 7, 6]);

function fakeFolders(reply: { bytes?: Uint8Array; code?: DesktopErrorCode; grants?: string[] }) {
  const reads: { grantId: string; path: string }[] = [];
  const writes: unknown[] = [];
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return reply.code ? { ok: false as const, code: reply.code } : { ok: true as const, value: reply.bytes ?? ORIGINAL_PNG };
    },
    grants: async () => ({ ok: true as const, value: (reply.grants ?? [GRANT]).map(id => ({ id, name: 'Shoot' })) }),
    write: async (request: unknown) => { writes.push(request); return other(); },
    pick: other, entries: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads, writes };
}

function grantedHandle(bytes: Uint8Array, name: string) {
  const getFile = vi.fn(async () => new File([bytes.slice()], name, { type: 'image/png', lastModified: 0 }));
  const handle = { kind: 'file', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted', getFile };
  return { handle: handle as unknown as FileSystemFileHandle, getFile };
}

const base = { title: 'photo.png', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0 } as const;
// A kept folder photo exactly as Method Keep writes it on main (projectMethodLibrary.ts).
const keptFolder: LibraryDocumentRef = {
  ...base, id: 'kept-folder',
  source: { kind: 'snapshot', tileDocumentId: 'tile-kept-look', fidelity: 'editable' },
  originalFolder: { grantId: GRANT, path: 'shoots/day 1/photo.png' },
};
const snapshotOnly: LibraryDocumentRef = { ...base, id: 'snapshot', source: { kind: 'snapshot', tileDocumentId: 'tile-plain' } };

const originals: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'full', sourceChoice: 'originals' };
const bytesOf = async (file: File | undefined) => [...new Uint8Array(await file!.arrayBuffer())];
const savedHead = vi.fn(async () => null as File | null);

beforeEach(() => {
  // jsdom's Blob has no arrayBuffer(); the export path reads bytes as the browser does.
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.mocked(loadProjectDocumentComposite).mockReset().mockResolvedValue(HEAD_PIXELS);
  vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob([ENCODED_HEAD]));
  savedHead.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('exportConfiguredProjectPhotoDetailed with Originals of a kept folder photo', () => {
  it('reads the original from its folder (never writes) and exports its pixels, not the kept head', async () => {
    const { reads, writes } = fakeFolders({});
    const result = await exportConfiguredProjectPhotoDetailed(keptFolder, 'out.png', originals, savedHead);
    expect(reads).toEqual([{ grantId: GRANT, path: 'shoots/day 1/photo.png' }]);
    expect(writes).toEqual([]);
    expect(await bytesOf(result?.file)).toEqual([...ORIGINAL_PNG]);
    expect(result).toMatchObject({ width: 2, height: 1 });
    expect(loadProjectDocumentComposite).not.toHaveBeenCalled();
    expect(savedHead).not.toHaveBeenCalled();
  });

  it('exports the kept head under Edited without touching the folder', async () => {
    const { reads } = fakeFolders({});
    const result = await exportConfiguredProjectPhotoDetailed(keptFolder, 'out.png', { ...originals, sourceChoice: 'edited' }, savedHead);
    expect(reads).toEqual([]);
    expect(await bytesOf(result?.file)).toEqual([...ENCODED_HEAD]);
    expect(loadProjectDocumentComposite).toHaveBeenCalledExactlyOnceWith('tile-kept-look');
  });

  it('gives main\'s bytes for a handle photo, a kept handle photo and a snapshot photo', async () => {
    const { reads } = fakeFolders({});
    const linked = grantedHandle(HANDLE_PNG, 'linked.png');
    const handleSource: LibraryDocumentRef = { ...base, id: 'handle', source: { kind: 'handle', handle: linked.handle } };
    expect(await bytesOf((await exportConfiguredProjectPhotoDetailed(handleSource, 'h.png', originals, savedHead))?.file)).toEqual([...HANDLE_PNG]);
    expect(linked.getFile).toHaveBeenCalledOnce();

    const retained = grantedHandle(HANDLE_PNG, 'retained.png');
    const keptHandle: LibraryDocumentRef = { ...keptFolder, id: 'kept-handle', originalFolder: undefined, originalHandle: retained.handle };
    expect(await bytesOf((await exportConfiguredProjectPhotoDetailed(keptHandle, 'k.png', originals, savedHead))?.file)).toEqual([...HANDLE_PNG]);
    expect(retained.getFile).toHaveBeenCalledOnce();

    expect(await bytesOf((await exportConfiguredProjectPhotoDetailed(snapshotOnly, 's.png', originals, savedHead))?.file)).toEqual([...ENCODED_HEAD]);
    expect(loadProjectDocumentComposite).toHaveBeenCalledExactlyOnceWith('tile-plain');
    expect(reads).toEqual([]);
  });

  it('a denied or gone folder raises the denied-handle copy; a missing file raises the missing error', async () => {
    const deniedHandle = { queryPermission: async () => 'denied', requestPermission: async () => 'denied', getFile: vi.fn() } as unknown as FileSystemFileHandle;
    const keptDeniedHandle: LibraryDocumentRef = { ...keptFolder, originalFolder: undefined, originalHandle: deniedHandle };
    await expect(exportConfiguredProjectPhotoDetailed(keptDeniedHandle, 'd.png', originals, savedHead)).rejects.toThrow(PROJECT_LINKED_COPY.exportReadDenied);
    for (const reply of [{ code: 'denied' as const }, { code: 'gone' as const }, { code: 'not-found' as const, grants: [] }]) {
      fakeFolders(reply);
      await expect(exportConfiguredProjectPhotoDetailed(keptFolder, 'd.png', originals, savedHead)).rejects.toThrow(PROJECT_LINKED_COPY.exportReadDenied);
    }
    fakeFolders({ code: 'not-found' });
    const error = await exportConfiguredProjectPhotoDetailed(keptFolder, 'm.png', originals, savedHead).catch((caught: unknown) => caught);
    expect((error as DOMException).name).toBe('NotFoundError');
    expect(savedHead).not.toHaveBeenCalled();
    expect(loadProjectDocumentComposite).not.toHaveBeenCalled();
  });
});

describe('ProjectBatchExportReviewDialog with a kept folder photo', () => {
  beforeEach(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    Element.prototype.scrollIntoView ??= () => undefined;
  });

  it('counts the folder photo as having an original and offers Originals', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(createElement(ProjectBatchExportReviewDialog, {
      documents: [keptFolder, snapshotOnly], scope: PROJECT_COPY.photoScopes.selected, lookStates: new Map(),
      onCancel: vi.fn(), onConfirm, open: true, projectName: 'Shoot',
    }), { wrapper: TooltipPrimitive.Provider });

    // distinctOriginal: the source choice is shown for a folder-only project.
    await user.click(screen.getByRole('combobox', { name: COPY.sourceLabel }));
    await user.click(await screen.findByRole('option', { name: COPY.sourceOriginals }));
    // Only the snapshot photo lacks an original.
    expect(screen.getByText(COPY.originalFallback(1))).toBeTruthy();
    expect(screen.queryByText(COPY.originalFallback(2))).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ sourceChoice: 'originals' }) }));
  });
});
