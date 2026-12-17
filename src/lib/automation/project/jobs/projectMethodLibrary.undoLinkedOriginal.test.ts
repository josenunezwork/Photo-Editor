import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProject, loadTileMaintenanceRecords, saveProject } from '@/lib/library/libraryDb';
import type * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createProjectMethodLibraryPorts } from './projectMethodLibrary';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';

// Method Keep of a linked photo archives its original pixels as the prior version and moves the link into
// originalFolder/originalHandle. Undo relinks only when the file still holds the exact witnessed bytes; a
// missing, refused, unreachable or rewritten file keeps the archived original as the head instead of dropping
// it. Undo reads the link query-only and never writes to the folder.
const GRANT = 'a'.repeat(32);
const PATH = 'shoots/day 1/photo.png';
const initial = useEditorStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); installPlatformHost(webPlatformHost); });

type FolderAnswer = { ok: true; value: Uint8Array } | { ok: false; code: 'not-found' | 'denied' | 'failed' };
function folderHost(answer: () => FolderAnswer, granted = true) {
  const reads: { grantId: string; path: string }[] = [];
  const write = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  installPlatformHost({ ...webPlatformHost, folders: {
    read: async (request: { grantId: string; path: string }) => { reads.push({ grantId: request.grantId, path: request.path }); return answer(); },
    grants: async () => ({ ok: true as const, value: granted ? [{ id: GRANT, name: 'Shoots' }] : [] }),
    pick: refused, entries: refused, write, reveal: refused, watch: refused, unwatch: refused, forget: refused, onChanged: () => () => {},
  } as unknown as PlatformFoldersSection });
  return { reads, write };
}

async function kept(source: 'folder' | 'handle' | 'snapshot') {
  const s = await methodJobTestSetup(undefined, source === 'snapshot' ? false : source === 'folder' ? 'folder' : true);
  await s.coordinator.runNext();
  const sample = s.sources[0]!;
  const before = createDocument({ name: 'Photo', width: sample.width, height: sample.height,
    layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })] });
  before.revision = 1;
  await saveProject(s.project);
  const original = structuredClone((await loadProject(s.project.id))!.documents[0]!);
  useEditorStore.getState().setDocument(before);
  const renderer = { readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
    readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
    uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true), uploadMaskDataTopDown: () => undefined, disposeLayerResource: vi.fn(), invalidate: () => undefined };
  const captureSnapshot = vi.fn(async (): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> =>
    ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' }));
  // A stored handle is a plain clone; each test decides what its file answers.
  let handleFile: () => Promise<File> = async () => new File([sample.rgba.slice()], 'photo.png');
  const getFile = vi.fn(() => handleFile());
  const getProject = async (id: string) => {
    const project = await loadProject(id);
    const handle = project?.documents[0]?.originalHandle;
    if (handle) Object.defineProperty(handle, 'getFile', { value: getFile });
    return project;
  };
  const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject,
    withPhoto: async (_projectId, _refId, run) => run({ document: useEditorStore.getState().document!, renderer, assertActive: () => true,
      captureSnapshot, captureThumbnail: async () => null }),
    openPhotoHistory: () => ({ document: useEditorStore.getState().document!, history: useEditorStore.getState().history }),
    onProjectChanged: vi.fn(), cloudBackupEnabled: () => false });
  expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
  const keptRow = (await loadProject(s.project.id))!.documents[0]!;
  const archived = keptRow.versions!.at(-1)!;
  return { s, ports, sample, original, keptRow, archived, getFile, setHandleFile: (next: () => Promise<File>) => { handleFile = next; } };
}

const row = async (projectId: string): Promise<LibraryDocumentRef> => (await loadProject(projectId))!.documents[0]!;
const journaledForDeletion = async (tileId: string) => (await loadTileMaintenanceRecords()).some(record => record.tileDocumentId === tileId);

async function expectArchiveKept(projectId: string, original: LibraryDocumentRef, keptRow: LibraryDocumentRef,
  archived: NonNullable<LibraryDocumentRef['versions']>[number]) {
  const after = await row(projectId);
  // The archived original is the head again; the Keep result is gone and the link stays for export-original paths.
  expect(after.source).toEqual({ kind: 'snapshot', tileDocumentId: archived.tileDocumentId, fidelity: 'editable' });
  expect(after.versions).toEqual(original.versions);
  expect(after.storageBytes).toBe(archived.estimatedBytes);
  expect(after.revisionAtAdd).toBe(archived.revisionAtSave);
  if (original.source.kind === 'folder') expect(after.originalFolder).toEqual({ grantId: GRANT, path: PATH });
  else expect('originalFolder' in after).toBe(false);
  expect('originalHandle' in after).toBe(original.source.kind === 'handle');
  expect({ ...after, source: original.source, storageBytes: original.storageBytes, revisionAtAdd: original.revisionAtAdd,
    originalFolder: undefined, originalHandle: undefined }).toEqual({ ...original, originalFolder: undefined, originalHandle: undefined });
  expect(await journaledForDeletion(archived.tileDocumentId)).toBe(false);
  // The Keep result is what Undo discards, as for any Undo.
  expect(keptRow.source.kind === 'snapshot' && await journaledForDeletion(keptRow.source.tileDocumentId)).toBe(true);
}

const folderCases: readonly [string, (bytes: Uint8Array) => FolderAnswer, boolean][] = [
  ['deleted', () => ({ ok: false, code: 'not-found' }), true],
  ['rewritten with the same size and other bytes', bytes => ({ ok: true, value: new Uint8Array(bytes.length).fill(7) }), true],
  ['rewritten with another size', bytes => ({ ok: true, value: new Uint8Array([...bytes, 0]) }), true],
  ['no longer granted', () => ({ ok: false, code: 'not-found' }), false],
  ['refused by the shell', () => ({ ok: false, code: 'denied' }), true],
  ['unreadable for another reason', () => ({ ok: false, code: 'failed' }), true],
];

it.each(folderCases)('keeps the archived original on Undo when the folder file was %s after Keep', async (_name, answer, granted) => {
  const { s, ports, sample, original, keptRow, archived } = await kept('folder');
  const host = folderHost(() => answer(sample.rgba), granted);
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  await expectArchiveKept(s.project.id, original, keptRow, archived);
  // The byte check ran exactly once, query-only, and nothing was written to the folder.
  expect(host.reads).toEqual([{ grantId: GRANT, path: PATH }]);
  expect(host.write).not.toHaveBeenCalled();
});

it('keeps the archived original on Undo without a folders host (web)', async () => {
  const { s, ports, original, keptRow, archived } = await kept('folder');
  installPlatformHost(webPlatformHost);
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  await expectArchiveKept(s.project.id, original, keptRow, archived);
});

it('relinks the folder exactly on Undo when the file still holds the witnessed bytes', async () => {
  const { s, ports, sample, original } = await kept('folder');
  const host = folderHost(() => ({ ok: true, value: sample.rgba.slice() }));
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  const restored = await row(s.project.id);
  expect(restored).toEqual(original);
  expect('originalFolder' in restored).toBe(false);
  expect(host.reads).toHaveLength(1);
  expect(host.write).not.toHaveBeenCalled();
});

it.each([
  ['gone (NotFoundError)', () => Promise.reject(new DOMException('gone', 'NotFoundError'))],
  ['refused (NotAllowedError)', () => Promise.reject(new DOMException('refused', 'NotAllowedError'))],
  ['rewritten with other bytes', (bytes: Uint8Array<ArrayBuffer>) => Promise.resolve(new File([new Uint8Array(bytes.length).fill(7)], 'photo.png'))],
  ['rewritten with another size', (bytes: Uint8Array<ArrayBuffer>) => Promise.resolve(new File([bytes, new Uint8Array([0])], 'photo.png'))],
] as const)('keeps the archived original on Undo when the handle file is %s', async (_name, file) => {
  const { s, ports, sample, original, keptRow, archived, getFile, setHandleFile } = await kept('handle');
  const host = folderHost(() => ({ ok: false, code: 'failed' }));
  setHandleFile(() => file(sample.rgba.slice()));
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  await expectArchiveKept(s.project.id, original, keptRow, archived);
  expect(getFile).toHaveBeenCalledTimes(1);
  expect(host.reads).toHaveLength(0);
});

it('relinks the handle exactly on Undo when its file still holds the witnessed bytes', async () => {
  const { s, ports, original, getFile } = await kept('handle');
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  const restored = await row(s.project.id);
  expect(restored).toEqual(original);
  expect('originalHandle' in restored).toBe(false);
  expect(getFile).toHaveBeenCalledTimes(1);
});

it('never reads a link when undoing a snapshot photo', async () => {
  const { s, ports, original, getFile } = await kept('snapshot');
  const host = folderHost(() => ({ ok: true, value: new Uint8Array(1) }));
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  expect(await row(s.project.id)).toEqual(original);
  expect(host.reads).toHaveLength(0);
  expect(getFile).not.toHaveBeenCalled();
});

it('keeps the archived original when the Undo request carries no plan target to check against', async () => {
  // A caller that cannot name the witness (an older request shape) never relinks on trust.
  const { s, ports, sample, original, keptRow, archived } = await kept('folder');
  const host = folderHost(() => ({ ok: true, value: sample.rgba.slice() }));
  const item = (await s.database.loadItemWithJob('method-job', 0)).item!;
  const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
    receipt: item.methodKeep!.publication! }, async () => true);
  expect(outcome).toBe(true);
  await expectArchiveKept(s.project.id, original, keptRow, archived);
  expect(host.reads).toHaveLength(0);
});

// Review round 1: the byte check must run after start() (the undo-intent write) and the photo borrow, as close to
// the Library transaction as the async boundary allows, so a file changed in that window is not relinked.
async function planTarget(s: Awaited<ReturnType<typeof kept>>['s']) {
  const { readProjectMethodPlan } = await import('./projectMethodPlan');
  const loaded = await s.database.loadItemWithJob('method-job', 0);
  return { item: loaded.item!, target: (await readProjectMethodPlan(loaded.job!.plan)).scope.targets[0] };
}

it('keeps the archived original when the folder file is rewritten while Undo writes its intent', async () => {
  const { s, ports, sample, original, keptRow, archived } = await kept('folder');
  let changed = false;
  const host = folderHost(() => changed ? { ok: true, value: new Uint8Array(sample.rgba.length).fill(7) } : { ok: true, value: sample.rgba.slice() });
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  (s.database as { writeMethodKeepJournal: typeof write }).writeMethodKeepJournal = async (...args: Parameters<typeof write>) => {
    if ((args[3] as { state?: string }).state === 'undo-intent') changed = true;
    return write(...args);
  };
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  await expectArchiveKept(s.project.id, original, keptRow, archived);
  expect(host.reads).toHaveLength(1);
  expect(host.write).not.toHaveBeenCalled();
});

it('keeps the archived original when the handle file is deleted while Undo writes its intent', async () => {
  const { s, ports, original, keptRow, archived, getFile, setHandleFile } = await kept('handle');
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  (s.database as { writeMethodKeepJournal: typeof write }).writeMethodKeepJournal = async (...args: Parameters<typeof write>) => {
    if ((args[3] as { state?: string }).state === 'undo-intent') setHandleFile(() => Promise.reject(new DOMException('gone', 'NotFoundError')));
    return write(...args);
  };
  expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
  await expectArchiveKept(s.project.id, original, keptRow, archived);
  expect(getFile).toHaveBeenCalledTimes(1);
});

it('keeps the archived original when the handle file is rewritten inside start()', async () => {
  const { s, ports, sample, original, keptRow, archived, setHandleFile } = await kept('handle');
  const { item, target } = await planTarget(s);
  const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
    receipt: item.methodKeep!.publication!, target }, async () => {
      setHandleFile(async () => new File([new Uint8Array(sample.rgba.length).fill(7)], 'photo.png'));
      return true;
    });
  expect(outcome).toBe(true);
  await expectArchiveKept(s.project.id, original, keptRow, archived);
});

it('keeps the archived original when the folder grant is forgotten inside start()', async () => {
  const { s, ports, sample, original, keptRow, archived } = await kept('folder');
  let gone = false;
  // A forgotten grant answers the read as not-found (folderHost's grants list only drives the web fallback).
  folderHost(() => gone ? { ok: false, code: 'not-found' } : { ok: true, value: sample.rgba.slice() });
  const { item, target } = await planTarget(s);
  const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
    receipt: item.methodKeep!.publication!, target }, async () => { gone = true; return true; });
  expect(outcome).toBe(true);
  await expectArchiveKept(s.project.id, original, keptRow, archived);
});

it('refuses to relink a handle that is not the one whose bytes were read', async () => {
  // The row's handle is swapped for another file while Undo reads the kept-from file; Undo must not relink to it.
  const { s, ports, sample, original, keptRow, archived, setHandleFile } = await kept('handle');
  setHandleFile(async () => {
    const project = (await loadProject(s.project.id))!;
    await saveProject({ ...project, documents: project.documents.map(d => ({ ...d, originalHandle: { kind: 'file', name: 'someone-else.png' } as unknown as FileSystemFileHandle })) });
    return new File([sample.rgba.slice()], 'photo.png');
  });
  const { item, target } = await planTarget(s);
  const outcome = await ports.undo({ projectId: s.project.id, projectCreatedAt: s.project.createdAt, documentRefId: original.id,
    receipt: item.methodKeep!.publication!, target }, async () => true);
  expect(outcome).toBe('unavailable');
  const after = await row(s.project.id);
  expect(after.source).toEqual(keptRow.source);
  expect(after.versions).toEqual(keptRow.versions);
  expect(await journaledForDeletion(archived.tileDocumentId)).toBe(false);
});
