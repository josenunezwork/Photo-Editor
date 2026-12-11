// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryFolderFileLink, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { hasEarlierTargetEdit } from '@/ui/automation/jobs/useAutomationJobTargetResults';
import { photoDetails } from '@/ui/projects/duplicates-lazy/projectDuplicateScan';
import { earlierVersionCount, projectPhotoCardMetaLine, projectPhotoCardTooltip } from '@/ui/projects/projectPhotoCardMeta';
import { PROJECT_VERSION_REVIEW_COPY } from '@/ui/projects/projectVersionReviewCopy';
import { useProjectVersionReviewWorkflow } from '@/ui/projects/useProjectVersionReviewWorkflow';
import { loadOriginalVersionPreview } from './originalVersionPreview';
import { ProjectVersionReviewDialog } from './ProjectVersionReviewDialog';
import { loadQuickLookBeforePreview } from './quickLookBeforePreview';
import { VERSION_REVIEW_COPY } from './versionReviewCopy';
import { fittedVersionReviewSize, type VersionReviewSource, type VersionReviewTarget } from './versionReviewModel';

const mocks = vi.hoisted(() => ({ loadHeader: vi.fn(), loadFitted: vi.fn(), loadRegion: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({
  loadProjectDocumentSnapshotHeader: (...args: unknown[]) => mocks.loadHeader(...args),
  loadProjectDocumentFittedComposite: (...args: unknown[]) => mocks.loadFitted(...args),
  loadProjectDocumentCompositeRegion: (...args: unknown[]) => mocks.loadRegion(...args),
}));
vi.mock('@/lib/image/fastHeaderProbe', () => ({ probeImageDimensionsFast: vi.fn(async () => ({ width: 3000, height: 2000 })) }));

const GRANT = '0123456789abcdef0123456789abcdef';
const FOLDER: LibraryFolderFileLink = { grantId: GRANT, path: 'shoots/shelf.jpg' };
const BYTES = [7, 1, 4, 2, 9];

function fakeFolders(reply: { code?: DesktopErrorCode; grants?: string[] } = {}) {
  const reads: unknown[] = [];
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return reply.code ? { ok: false as const, code: reply.code } : { ok: true as const, value: new Uint8Array(BYTES) };
    },
    grants: async () => ({ ok: true as const, value: (reply.grants ?? [GRANT]).map(id => ({ id, name: 'Shoots' })) }),
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads };
}

/** Counts reads of `originalFolder` that return a link: proof the folder branch executed. */
const folderBranch = { reached: 0 };
function counted<T extends object>(value: T): T {
  return new Proxy(value, { get(target, key, receiver) {
    const result: unknown = Reflect.get(target, key, receiver);
    if (key === 'originalFolder' && result !== undefined) folderBranch.reached += 1;
    return result;
  } });
}

const VERSION: LibraryDocumentVersion = { id: 'v1', tileDocumentId: 'tile-v1', savedAt: 5, estimatedBytes: 10, revisionAtSave: 1 };
const handle = { kind: 'file', name: 'shelf.jpg' } as unknown as FileSystemFileHandle;
function photo(extras: Partial<LibraryDocumentRef>): LibraryDocumentRef {
  return { id: 'p', title: 'shelf', width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-head', fidelity: 'editable' }, ...extras };
}

async function badges(ref: LibraryDocumentRef) {
  const subject = counted(ref);
  return {
    count: earlierVersionCount(subject),
    meta: projectPhotoCardMetaLine(subject),
    tooltip: projectPhotoCardTooltip(subject),
    targetEdit: hasEarlierTargetEdit(subject),
    duplicateEdits: (await photoDetails(subject, new AbortController().signal)).edits,
  };
}

function bytesOf(file: File): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

function stubDecode() {
  const files: File[] = [];
  vi.stubGlobal('createImageBitmap', vi.fn(async (file: File, cropOrOptions: number | ImageBitmapOptions, _y?: number, w?: number, h?: number) => {
    files.push(file);
    return { width: typeof cropOrOptions === 'number' ? w! : cropOrOptions.resizeWidth!,
      height: typeof cropOrOptions === 'number' ? h! : cropOrOptions.resizeHeight!, close: () => {} };
  }));
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), putImageData,
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  } as unknown as CanvasRenderingContext2D);
  return { files, putImageData };
}

beforeEach(() => {
  folderBranch.reached = 0;
  mocks.loadHeader.mockReset(); mocks.loadFitted.mockReset(); mocks.loadRegion.mockReset();
  mocks.loadHeader.mockResolvedValue({ document: { ...createBlankDocument(3000, 2000, 'shelf'), annotations: [], layers: [] }, fidelity: 'editable' });
});
afterEach(() => { cleanup(); installPlatformHost(webPlatformHost); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a kept folder original counts as one earlier version', () => {
  it('counts 1 in every badge function, as a handle original does', async () => {
    const folder = await badges(photo({ originalFolder: FOLDER }));
    expect(folderBranch.reached).toBeGreaterThanOrEqual(5);
    folderBranch.reached = 0;
    const kept = await badges(photo({ originalHandle: handle }));
    expect(folderBranch.reached).toBe(0);
    expect(folder).toEqual(kept);
    expect(folder).toEqual({ count: 1, meta: '3000 × 2000 px · V2', tooltip: 'shelf · 3000 × 2000 px · 2 saved versions',
      targetEdit: true, duplicateEdits: true });
  });

  it('gives handle-only and no-original refs the same results as before, without reaching the folder branch', async () => {
    // Values main produced for these cells (pre-change expressions, written out).
    expect(await badges(photo({}))).toEqual({ count: 0, meta: '3000 × 2000 px', tooltip: 'shelf · 3000 × 2000 px',
      targetEdit: false, duplicateEdits: false });
    expect(await badges(photo({ originalHandle: handle, versions: [VERSION] }))).toEqual({ count: 2, meta: '3000 × 2000 px · V3',
      tooltip: 'shelf · 3000 × 2000 px · 3 saved versions', targetEdit: true, duplicateEdits: true });
    expect(await badges(photo({ versions: [VERSION] }))).toMatchObject({ count: 1, targetEdit: true, duplicateEdits: true });
    // A ref carrying both keeps the handle path: the folder link is never read.
    expect(await badges(photo({ originalHandle: handle, originalFolder: FOLDER }))).toMatchObject({ count: 1 });
    expect(folderBranch.reached).toBe(0);
  });
});

describe('the folder original preview', () => {
  it('reads the folder file through the platform folders section', async () => {
    const { reads } = fakeFolders();
    const { files } = stubDecode();
    const preview = await loadOriginalVersionPreview({ tileDocumentId: '', title: 'shelf', originalFolder: FOLDER });
    expect(reads).toEqual([{ grantId: GRANT, path: 'shoots/shelf.jpg' }]);
    expect(preview).toMatchObject({ sourceWidth: 3000, sourceHeight: 2000 });
    expect(await bytesOf(files[0]!)).toEqual(BYTES);
  });

  it('shows the same unavailable state a missing handle shows (no host, gone file)', async () => {
    const denied = { queryPermission: vi.fn(async () => 'prompt'), getFile: vi.fn() } as unknown as FileSystemFileHandle;
    const gone = { getFile: vi.fn(async () => { throw new DOMException('gone', 'NotFoundError'); }) } as unknown as FileSystemFileHandle;
    // Web: no folders section -> null, like a handle whose access is not granted.
    const web: VersionReviewSource = { tileDocumentId: '', title: 'shelf', originalFolder: FOLDER };
    expect(await loadOriginalVersionPreview(web)).toBeNull();
    expect(await loadOriginalVersionPreview({ tileDocumentId: '', title: 'shelf', originalHandle: denied })).toBeNull();
    expect(await loadQuickLookBeforePreview(photo({ originalFolder: FOLDER }))).toEqual({ status: 'unavailable' });
    // Gone file -> rejects NotFoundError, like a gone handle.
    fakeFolders({ code: 'not-found' });
    await expect(loadOriginalVersionPreview({ tileDocumentId: '', title: 'shelf', originalFolder: FOLDER })).rejects.toMatchObject({ name: 'NotFoundError' });
    await expect(loadOriginalVersionPreview({ tileDocumentId: '', title: 'shelf', originalHandle: gone })).rejects.toMatchObject({ name: 'NotFoundError' });
    expect(await loadQuickLookBeforePreview(photo({ originalFolder: FOLDER }))).toEqual({ status: 'unavailable' });
    expect(await loadQuickLookBeforePreview(photo({ originalHandle: gone }))).toEqual({ status: 'unavailable' });
  });

  it('renders the Original entry from folder bytes and blocks open-copy and restore', async () => {
    fakeFolders();
    const { files, putImageData } = stubDecode();
    const head = createBlankDocument(3000, 2000, 'shelf');
    const fitted = fittedVersionReviewSize(3000, 2000);
    mocks.loadHeader.mockResolvedValue({ document: head, fidelity: 'editable' });
    mocks.loadFitted.mockResolvedValue({ sourceWidth: 3000, sourceHeight: 2000,
      pixels: { width: fitted.width, height: fitted.height, data: new Uint8Array(fitted.width * fitted.height * 4) } });
    const openCopy = vi.fn(), restore = vi.fn();
    const target: VersionReviewTarget = { projectId: 'project', createdAt: 1, refId: 'p', identity: 'id', addedAt: 1,
      head: { tileDocumentId: 'tile-head', title: 'shelf', width: 3000, height: 2000 },
      versions: [{ id: 'linked-original', tileDocumentId: '', title: 'shelf', originalFolder: FOLDER, savedAt: 1, description: VERSION_REVIEW_COPY.original }] };
    render(createElement(ProjectVersionReviewDialog, { target, current: () => true, prepare: task => { void task(); }, openCopy, restore }));
    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));
    expect(await bytesOf(files[0]!)).toEqual(BYTES);
    expect(mocks.loadHeader).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: VERSION_REVIEW_COPY.open })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: VERSION_REVIEW_COPY.restore })).toHaveProperty('disabled', true);
    expect(screen.getByText(VERSION_REVIEW_COPY.originalNotice)).toBeTruthy();
    // Only the stored head has snapshot details; the folder original has none.
    expect(screen.getAllByText(VERSION_REVIEW_COPY.details)).toHaveLength(1);
  });
});

describe('useProjectVersionReviewWorkflow with a folder original', () => {
  function setup(ref: LibraryDocumentRef) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    useEditorStore.setState({ hubOpen: true, automationDocumentIsolationActive: false, automationIsolationQuarantine: null });
    const project: LibraryProject = { id: 'folder-project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [counted(ref)] };
    useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
    const opener = document.createElement('button'); document.body.appendChild(opener);
    const open = vi.fn(), restore = vi.fn(), finish = vi.fn();
    const hook = renderHook(() => useProjectVersionReviewWorkflow(project.id, { reserve: () => ({ current: () => true, finish }), open, restore }));
    return { project, opener, open, restore, finish, hook };
  }

  it('lists the folder original as "Original", refuses open-copy and restore, and retires when the link changes', async () => {
    const ref = photo({ id: 'folder', originalFolder: FOLDER });
    const { project, opener, open, restore, finish, hook } = setup(ref);
    try {
      act(() => { expect(hook.result.current.begin(ref.id, opener)).toBe(true); });
      await waitFor(() => expect(hook.result.current.view?.Body).not.toBeNull());
      expect(folderBranch.reached).toBeGreaterThan(0);
      const target = hook.result.current.view!.target;
      expect(target.versions).toEqual([{ id: 'linked-original', tileDocumentId: '', title: 'shelf', originalFolder: FOLDER,
        savedAt: 1, description: PROJECT_VERSION_REVIEW_COPY.original }]);
      act(() => { hook.result.current.view!.restore(target.versions[0]!.id); hook.result.current.view!.openCopy(target.versions[0]!.id); });
      expect(open).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled();
      expect(hook.result.current.view).not.toBeNull();
      // Same link, new object (a reload): still the same entry.
      act(() => useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...ref, originalFolder: { ...FOLDER } }] }] }));
      expect(hook.result.current.view).not.toBeNull();
      act(() => useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...ref, originalFolder: { ...FOLDER, path: 'other.jpg' } }] }] }));
      expect(hook.result.current.view).toBeNull();
      expect(hook.result.current.notice).toBe(PROJECT_VERSION_REVIEW_COPY.changed);
      expect(finish).toHaveBeenCalledOnce();
    } finally { hook.unmount(); opener.remove(); }
  });

  it('keeps the handle-only entry exactly as before and never reads a folder link for it', async () => {
    const ref = photo({ id: 'linked', originalHandle: handle });
    const { opener, hook } = setup(ref);
    try {
      act(() => { expect(hook.result.current.begin(ref.id, opener)).toBe(true); });
      await waitFor(() => expect(hook.result.current.view?.Body).not.toBeNull());
      expect(hook.result.current.view!.target.versions).toEqual([{ id: 'linked-original', tileDocumentId: '', title: 'shelf',
        originalHandle: handle, savedAt: 1, description: PROJECT_VERSION_REVIEW_COPY.original }]);
      expect(folderBranch.reached).toBe(0);
    } finally { hook.unmount(); opener.remove(); }
  });

  it('still refuses a photo with no versions and no original', () => {
    const ref = photo({ id: 'plain' });
    const { opener, hook } = setup(ref);
    try {
      act(() => { expect(hook.result.current.begin(ref.id, opener)).toBe(false); });
      expect(hook.result.current.notice).toBe(PROJECT_VERSION_REVIEW_COPY.invalid);
    } finally { hook.unmount(); opener.remove(); }
  });
});
