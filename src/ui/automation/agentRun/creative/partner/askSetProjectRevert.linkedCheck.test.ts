// @vitest-environment jsdom
// Ask set Undo of a kept linked photo points it back at its file only while that file still holds the bytes it was kept
// from. The check runs on the production Undo path (useAskSetController → askSetRevertLinkHoldsOriginal), reads the link
// query-only (no permission prompt, nothing written) and refuses every other answer with one plain line, the stored
// photo untouched. Snapshot photos are never read.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as REVIEW } from './askSetReviewCopy';
import {
  ASK_SET_REVERT_LINK_CHANGED_NOTE,
  askSetLinkedRevertCheckCount,
  planAskSetProjectRevert,
  type AskSetProjectRevertReceipt,
} from './askSetProjectRevert';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
    // The Library transaction, run against the store: the transform's answer is what would be written.
    mutateProjectTileReferences: async (projectId: string, transform: (project: LibraryProject) => LibraryProject | null) => {
      const current = useLibraryStore.getState().projects.find(p => p.id === projectId);
      if (!current) return { status: 'missing' as const };
      const next = transform(current);
      if (!next || next === current) return { status: 'no-op' as const, project: current };
      useLibraryStore.setState(state => ({ projects: state.projects.map(p => (p.id === projectId ? next : p)) }));
      return { status: 'changed' as const, project: next };
    },
  };
});
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: async () => null,
}) }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const GRANT = 'a'.repeat(32);
const PATH = 'shoots/day 1/photo.png';
const ORIGINAL = Uint8Array.from({ length: 1600 }, (_, i) => (i * 7919) % 251);
const REWRITTEN = ORIGINAL.map(value => 255 - value);
const LONGER = new Uint8Array(1700).fill(9);

/** What the linked file answers at Undo time. */
type FileState = 'original' | 'deleted' | 'rewritten' | 'longer' | 'forgotten' | 'no-host';
const disk = { state: 'original' as FileState };
const bytesNow = () => disk.state === 'rewritten' ? REWRITTEN : disk.state === 'longer' ? LONGER : ORIGINAL;

const requestPermission = vi.fn(async () => 'denied');
function makeHandle(): FileSystemFileHandle {
  return {
    kind: 'file',
    name: 'photo.png',
    queryPermission: async () => disk.state === 'forgotten' ? 'prompt' : 'granted',
    requestPermission,
    getFile: async () => {
      if (disk.state === 'deleted') throw new DOMException('gone', 'NotFoundError');
      if (disk.state === 'no-host') throw new TypeError('no file system');
      return new File([bytesNow().slice()], 'photo.png', { type: 'image/png', lastModified: 100 });
    },
  } as unknown as FileSystemFileHandle;
}

const folderWrite = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
function installFolders() {
  if (disk.state === 'no-host') { installPlatformHost({ ...webPlatformHost, folders: null }); return; }
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  installPlatformHost({ ...webPlatformHost, folders: {
    read: async () => disk.state === 'deleted' || disk.state === 'forgotten'
      ? { ok: false as const, code: 'not-found' as const } : { ok: true as const, value: bytesNow().slice() },
    grants: async () => ({ ok: true as const, value: disk.state === 'forgotten' ? [] : [{ id: GRANT, name: 'Shoots' }] }),
    pick: refused, entries: refused, write: folderWrite, reveal: refused, watch: refused, unwatch: refused, forget: refused,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection });
}

let digest = '';
/** Set once the mocked Library write has committed the kept head. */
const library = { committed: false };
// jsdom's Blob has no arrayBuffer(); browsers do, and the folder read builds a real File.
const blobArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer');
beforeAll(() => {
  if (!blobArrayBuffer) Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  } });
});
afterAll(() => { if (!blobArrayBuffer) delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer; });
beforeAll(async () => { digest = await sha256Bytes(ORIGINAL); });
const domExceptionProto = Object.getPrototypeOf(DOMException.prototype) as object;
beforeAll(() => { Object.setPrototypeOf(DOMException.prototype, Error.prototype); });
afterAll(() => { Object.setPrototypeOf(DOMException.prototype, domExceptionProto); });

beforeEach(() => {
  disk.state = 'original';
  library.committed = false;
  requestPermission.mockClear();
  folderWrite.mockClear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
  installFolders();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
});

type Kind = 'handle' | 'folder' | 'snapshot';
const sourceFor = (kind: Kind): LibraryDocumentSource => kind === 'handle' ? { kind: 'handle', handle: makeHandle() }
  : kind === 'folder' ? { kind: 'folder', grantId: GRANT, path: PATH } : { kind: 'snapshot', tileDocumentId: 'tile-1' };

const projectWith = (kind: Kind, withDigest: boolean): LibraryProject => ({
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: [{ id: 'photo-1', title: 'Photo 1', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    revisionAtAdd: 3, storageBytes: 5000, source: sourceFor(kind), ...(withDigest ? { sourceByteHash: digest } : {}) }],
});

/** Keeps photo-1 through the real controller (a set Keep stores a snapshot head) and returns the hook and kept project. */
async function keptPhoto(kind: Kind, withDigest = true, initial: FileState = 'original') {
  disk.state = initial;
  installFolders();
  const before = projectWith(kind, withDigest);
  useLibraryStore.setState({ projects: [before], hubProjectId: 'project' });
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projectId, ref) => {
    const prev = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null;
    const saved: LibraryDocumentRef = { ...ref, revisionAtAdd: 7, storageBytes: 9000, width: 20, height: 20,
      source: { kind: 'snapshot', tileDocumentId: 'kept-tile', fidelity: 'editable' },
      versions: prev ? [...(ref.versions ?? []), { id: 'archived', savedAt: 5, tileDocumentId: prev, estimatedBytes: 5000, revisionAtSave: 3 }]
        : ref.versions };
    useLibraryStore.setState(state => ({ projects: state.projects.map(p => p.id === projectId
      ? { ...p, updatedAt: 6, documents: p.documents.map(d => (d.id === ref.id ? saved : d)) } : p) }));
    library.committed = true;
    return saved;
  });
  const transient = async (_input: unknown, cb: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
    const doc = createBlankDocument(20, 20, 'Transient');
    useEditorStore.setState({ document: doc });
    return cb({ documentId: doc.id, assertActive: () => undefined });
  };
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientImageDocument: vi.fn(transient),
    withTransientLibrarySnapshotDocument: vi.fn(transient),
  } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(readAskSetRequest('make every photo warmer', { hasOpenDocument: false, availableSetCount: 1 })!));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  expect(hook.result.current.view.tiles[0], hook.result.current.view.tiles[0]!.note ?? '').toMatchObject({ status: 'ready' });
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true });
  const kept = useLibraryStore.getState().projects[0]!;
  expect(kept.documents[0]!.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'kept-tile' });
  return { hook, before, kept };
}

async function undo(hook: Awaited<ReturnType<typeof keptPhoto>>['hook'], state: FileState) {
  disk.state = state;
  installFolders();
  requestPermission.mockClear();
  const checksBefore = askSetLinkedRevertCheckCount();
  await act(() => hook.result.current.undoTile('photo-1'));
  return {
    checks: askSetLinkedRevertCheckCount() - checksBefore,
    tile: hook.result.current.view.tiles[0]!,
    project: useLibraryStore.getState().projects[0]!,
  };
}

/** Main's plan for the same Undo: what an exact-bytes Undo must still write. */
function mainPlan(kept: LibraryProject, before: LibraryProject, reverted: LibraryProject) {
  const ref = before.documents[0]!;
  const keptVersion = reverted.documents[0]!.versions!.find(version => version.tileDocumentId === 'kept-tile')!;
  const common = { projectId: 'project', refId: 'photo-1', keptTileDocumentId: 'kept-tile', keptFidelity: 'editable' as const,
    keptStorageBytes: 9000, keptRevision: 7, beforeThumbnail: null, beforeWidth: ref.width, beforeHeight: ref.height,
    beforeLayerCount: ref.layerCount, beforeRevisionAtAdd: ref.revisionAtAdd, beforeStorageBytes: ref.storageBytes };
  const receipt: AskSetProjectRevertReceipt = ref.source.kind === 'handle' ? { kind: 'handle', handle: ref.source.handle, ...common }
    : { kind: 'folder', folder: { grantId: GRANT, path: PATH }, ...common };
  return planAskSetProjectRevert(kept, receipt, keptVersion.id, keptVersion.savedAt, 20).project;
}

for (const kind of ['handle', 'folder'] as const) {
  it(`${kind}: Undo relinks only the exact bytes; a missing, changed, refused or unreachable file refuses with the row untouched`, async () => {
    const outcomes: Record<string, unknown> = {};
    // 'no-host' is a folder photo on the web (no folders section) or a handle whose getFile fails outright.
    const states: FileState[] = ['deleted', 'rewritten', 'longer', 'forgotten', 'no-host'];
    for (const state of states) {
      const { hook, kept } = await keptPhoto(kind);
      const result = await undo(hook, state);
      outcomes[state] = { checks: result.checks, status: result.tile.status, canUndo: result.tile.canUndo, note: result.tile.note,
        rowUntouched: JSON.stringify(result.project) === JSON.stringify(kept) && result.project.documents[0] === kept.documents[0] };
      hook.unmount();
    }
    const refused = { checks: 1, status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE, rowUntouched: true };
    expect(outcomes).toEqual({ deleted: refused, rewritten: refused, longer: refused, forgotten: refused, 'no-host': refused });

    // The exact bytes revert as main does.
    const { hook, before, kept } = await keptPhoto(kind);
    const exact = await undo(hook, 'original');
    expect(exact.checks).toBe(1);
    expect(exact.tile).toMatchObject({ status: 'ready', canUndo: false, note: REVIEW.noteUndone });
    expect(exact.project.documents[0]!.source).toMatchObject({ kind });
    expect(exact.project).toEqual(mainPlan(kept, before, exact.project));
    hook.unmount();

    // Query-only: never a permission prompt, never a write to the folder.
    expect(requestPermission).not.toHaveBeenCalled();
    expect(folderWrite).not.toHaveBeenCalled();
  });

  it(`${kind}: a photo with no ingest digest is checked against the sha256 of the bytes Keep read`, async () => {
    const exact = await keptPhoto(kind, false);
    const reverted = await undo(exact.hook, 'original');
    expect(reverted).toMatchObject({ checks: 1, tile: { status: 'ready', note: REVIEW.noteUndone } });
    expect(reverted.project).toEqual(mainPlan(exact.kept, exact.before, reverted.project));
    exact.hook.unmount();

    const sameSize = await keptPhoto(kind, false);
    const changed = await undo(sameSize.hook, 'rewritten');
    expect(changed).toMatchObject({ checks: 1, tile: { status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE } });
    expect(changed.project.documents[0]).toBe(sameSize.kept.documents[0]);
    sameSize.hook.unmount();

    const otherSize = await keptPhoto(kind, false);
    const refused = await undo(otherSize.hook, 'longer');
    expect(refused).toMatchObject({ checks: 1, tile: { status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE } });
    expect(refused.project.documents[0]).toBe(otherSize.kept.documents[0]);
    otherSize.hook.unmount();
  });

  it(`${kind}: a file edited after ingest is checked against the bytes Keep read, not the ingest digest`, async () => {
    // The ref's sourceByteHash is ORIGINAL's (ingest); the file held REWRITTEN when it was kept.
    const edited = await keptPhoto(kind, true, 'rewritten');
    const reverted = await undo(edited.hook, 'rewritten');
    expect(reverted).toMatchObject({ checks: 1, tile: { status: 'ready', note: REVIEW.noteUndone } });
    expect(reverted.project.documents[0]!.source).toMatchObject({ kind });
    edited.hook.unmount();

    // Going back to the ingest bytes is a change from what Keep read: refused, the row untouched.
    const back = await keptPhoto(kind, true, 'rewritten');
    const refused = await undo(back.hook, 'original');
    expect(refused).toMatchObject({ checks: 1, tile: { status: 'kept', canUndo: true, note: ASK_SET_REVERT_LINK_CHANGED_NOTE } });
    expect(refused.project.documents[0]).toBe(back.kept.documents[0]);
    back.hook.unmount();
  });
}

it('handle: a file read failing after the Library write committed still records the Keep and its Undo', async () => {
  // Chrome throws NotReadableError reading a getFile() File once the file on disk changed: nothing that reads the file
  // may run between the committed write and the undo receipt.
  const read = Blob.prototype.arrayBuffer;
  vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
    return library.committed ? Promise.reject(new DOMException('changed', 'NotReadableError')) : read.call(this);
  });
  const { hook, before, kept } = await keptPhoto('handle', false);
  expect(kept.documents[0]!.source).toMatchObject({ kind: 'snapshot' });
  library.committed = false;
  const reverted = await undo(hook, 'original');
  expect(reverted).toMatchObject({ checks: 1, tile: { status: 'ready', note: REVIEW.noteUndone } });
  expect(reverted.project).toEqual(mainPlan(kept, before, reverted.project));
  hook.unmount();
});

it('snapshot: Undo never reads a file', async () => {
  const { hook } = await keptPhoto('snapshot');
  const result = await undo(hook, 'deleted');
  expect(result.checks).toBe(0);
  expect(result.tile).toMatchObject({ status: 'ready', note: REVIEW.noteUndone });
  expect(result.project.documents[0]!.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1' });
  hook.unmount();
});
