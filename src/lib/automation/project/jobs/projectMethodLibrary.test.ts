import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject, mutateProject } from '@/lib/library/libraryDb';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createProjectMethodLibraryPorts } from './projectMethodLibrary';
import { keepProjectMethodResults, undoProjectMethodResult, reconcileProjectMethodKeep } from './projectMethodKeep';

const initial = useEditorStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });
async function setup(handleSource = false) {
  const s = await methodJobTestSetup(undefined, handleSource); await s.coordinator.runNext(); await saveProject(s.project);
  const source = s.sources[0]!;
  const before = createDocument({ name: 'Photo', width: source.width, height: source.height,
    layers: [createRasterLayer({ name: 'Original', width: source.width, height: source.height })] });
  before.revision = 1;
  useEditorStore.getState().setDocument(before);
  let open = true; let active = true;
  const renderer = { readCompositePixelsSrgb: () => ({ width: source.width, height: source.height, data: source.rgba.slice() }), uploadAndVerifyPixelsToLayerChecked: () => true, uploadMaskDataTopDown: () => undefined,
    disposeLayerResource: vi.fn(), invalidate: () => undefined };
  const captureSnapshot = vi.fn(async () => ({ tileDocumentId: String(crypto.randomUUID()), estimatedBytes: 1000, fidelity: 'editable' as const }));
  const ports = createProjectMethodLibraryPorts({ database: s.database, readSource: s.publication.readSource, getProject: loadProject,
    withPhoto: async (_projectId, _refId, run) => run({ document: useEditorStore.getState().document!, renderer, assertActive: () => active, captureSnapshot }),
    isPhotoOpen: () => open, onProjectChanged: () => undefined, cloudBackupEnabled: () => false });
  return { ...s, before, ports, captureSnapshot, setActive: (v: boolean) => { active = v; }, setOpen: (v: boolean) => { open = v; } };
}
it('publishes one editable version/command and restores the exact project ref and document on explicit Undo', async () => {
  const s = await setup();
  const before = structuredClone((await loadProject(s.project.id))!.documents[0]);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(before);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('refuses a head changed during capture and compensates only its own History command', async () => {
  const s = await setup();
  s.captureSnapshot.mockImplementationOnce(async () => {
    await mutateProject(s.project.id, project => ({ ...project, updatedAt: project.updatedAt + 1,
      documents: project.documents.map((ref, i) => i === 0 ? { ...ref, revisionAtAdd: 2 } : ref) }));
    return { tileDocumentId: 'new-candidate', estimatedBytes: 1000, fidelity: 'editable' as const };
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect((await loadProject(s.project.id))!.documents[0]!.source).toEqual(s.project.documents[0]!.source);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
  expect(useEditorStore.getState().document).toBe(s.before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('does not restore over a later document command or erase later project metadata', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  const document = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Later edit', document, { ...document, name: 'Later name' });
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('unavailable');
  expect(useEditorStore.getState().document?.name).toBe('Later name');
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});
it('supports durable project Undo after the editor document is closed', async () => {
  const s = await setup();
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']); s.setOpen(false);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
});

it('refuses a mismatched live source before committing a command', async () => {
  const s = await setup();
  const before = useEditorStore.getState().document!;
  useEditorStore.setState({ document: { ...before, revision: 2 } });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
});

it('stages a handle-backed project photo without changing it and restores its exact handle after Keep/Undo', async () => {
  const s = await setup(true);
  expect((await loadProject(s.project.id))!.documents[0]!.source.kind).toBe('handle');
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['kept']);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
  expect((await loadProject(s.project.id))!.documents[0]).toEqual(s.project.documents[0]);
  expect(useEditorStore.getState().document).toBe(s.before);
});

it('refuses a file whose pixels change during capture before Library publication', async () => {
  const s = await setup(true);
  s.captureSnapshot.mockImplementationOnce(async () => ({ tileDocumentId: 'original-capture', estimatedBytes: 1000, fidelity: 'editable' as const }));
  s.captureSnapshot.mockImplementationOnce(async () => {
    s.sources[0]!.rgba[0] = 99;
    return { tileDocumentId: 'result-capture', estimatedBytes: 1000, fidelity: 'editable' as const };
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect((await loadProject(s.project.id))!.documents[0]!.source.kind).toBe('handle');
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('reconciles a committed head after a lost acknowledgement without repeating Keep', async () => {
  const s = await setup();
  const write = s.database.writeMethodKeepJournal.bind(s.database);
  let rejected = false;
  const spy = vi.spyOn(s.database, 'writeMethodKeepJournal').mockImplementation(async (...args) => {
    if (!rejected && args[3].state === 'kept') { rejected = true; return { status: 'invalid-transition' }; }
    return write(...args);
  });
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect(await keepProjectMethodResults('method-job', [0], s.ports)).toEqual(['uncertain']);
  expect(await reconcileProjectMethodKeep('method-job', 0, s.ports)).toBe('kept');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect((await loadProject(s.project.id))!.documents[0]!.versions).toHaveLength(1);
  spy.mockRestore();
  expect(await undoProjectMethodResult('method-job', 0, s.ports)).toBe('undone');
});
