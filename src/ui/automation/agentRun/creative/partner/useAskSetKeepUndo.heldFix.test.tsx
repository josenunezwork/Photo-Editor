// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ProjectHeldPhotoRun } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { projectMethodFixHead, validFixedPhotoIds, type ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { hubKeepRunning, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { renderHookStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix } from '@/ui/projects/projectMethodFixRecords';
import { useAskSetController } from './useAskSetController';

/**
 * The set review's own wiring of the project's fix list, driven through the hook: when Keep writes its record, what
 * Undo puts back, and what neither may touch. The ledger is the real one, in this page's storage; only the run
 * lookup (which photos a run holds) and the Library writes are stand-ins.
 */
const heldRuns = vi.hoisted(() => ({ byPhoto: new Map<string, unknown>() }));
vi.mock('./askSetHeldFix', async actual => ({
  ...await actual<typeof import('./askSetHeldFix')>(),
  readAskSetHeldRun: async (_project: unknown, refId: string) => heldRuns.byPhoto.get(refId) ?? null,
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn() }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: vi.fn(),
}) }));

const JOB = 'job';
const scope = { id: 'project', createdAt: 1 };

function makeProject(versionsOnFirst = 0): LibraryProject {
  return { id: scope.id, name: 'Photos', createdAt: scope.createdAt, updatedAt: 1,
    documents: Array.from({ length: 3 }, (_, i): LibraryDocumentRef => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
      layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
      ...(i === 0 && versionsOnFirst ? { versions: Array.from({ length: versionsOnFirst }, (_unused, n) => ({
        id: `old-${n}`, savedAt: n + 1, tileDocumentId: `old-tile-${n}`, estimatedBytes: 8, revisionAtSave: 0 })) } : {}) })) };
}

const photoNow = (id: string) => useLibraryStore.getState().projects[0]!.documents.find(ref => ref.id === id)!;
const fixes = (): readonly ProjectMethodFix[] => {
  const loaded = loadFixes(scope);
  if (!loaded.ok) throw new Error('Expected a readable fix list');
  return loaded.fixes;
};
const savedLedger = () => window.localStorage.getItem('gimpshop.projectMethodFixes.v1:project:1');

/** Marks a photo as held by the run, with the head the run recorded: the head it has now. */
function hold(photoId: string, ordinal: number): ProjectHeldPhotoRun {
  const run = { jobId: JOB, ordinal, recordedHead: projectMethodFixHead(photoNow(photoId))! };
  heldRuns.byPhoto.set(photoId, run);
  return run;
}

/** A Fix-menu decision (Leave Out, Use Original): a record under the photo's present head. */
function decide(photoId: string, run: ProjectHeldPhotoRun, kind: 'left-out' | 'original', at: number): ProjectMethodFix {
  expect(recordFix(scope, { jobId: run.jobId, ordinal: run.ordinal, kind, recordedHead: run.recordedHead }, photoNow(photoId), undefined, at)).toBe(true);
  return fixes().find(fix => fix.ordinal === run.ordinal)!;
}

/** The Library's side of Keep and Undo: Keep archives the head as a version (dropping the oldest at the limit). */
async function libraryWrites() {
  let saves = 0;
  const seenAtSave: (readonly ProjectMethodFix[])[] = [];
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  const save = vi.mocked(saveMod.saveProjectEdit).mockImplementation(async (projectId, beforeRef) => {
    saves += 1;
    // What the fix list holds while the Library write is still in flight.
    seenAtSave.push(fixes());
    const previous = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'none';
    const versions = [...(beforeRef.versions ?? []), { id: `ver-${beforeRef.id}-${saves}`, savedAt: 100 + saves, tileDocumentId: previous,
      estimatedBytes: 1600, revisionAtSave: beforeRef.revisionAtAdd ?? 0, title: beforeRef.title, width: beforeRef.width, height: beforeRef.height, layerCount: 1 }];
    const savedRef: LibraryDocumentRef = { ...beforeRef, revisionAtAdd: saves, source: { kind: 'snapshot', tileDocumentId: `${previous}-kept-${saves}` },
      versions: versions.slice(Math.max(0, versions.length - MAX_DOCUMENT_VERSIONS)) };
    useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === projectId
      ? { ...item, updatedAt: 10 + saves, documents: item.documents.map(ref => (ref.id === beforeRef.id ? savedRef : ref)) } : item) }));
    return savedRef;
  });
  const libraryDb = await import('@/lib/library/libraryDb');
  const mutate = vi.spyOn(libraryDb, 'mutateProjectTileReferences').mockImplementation(async (projectId, transform, _reason, _now, _a, _b, onCommit) => {
    const current = useLibraryStore.getState().projects.find(item => item.id === projectId);
    if (!current) return { status: 'missing' as const };
    const next = await transform(current);
    if (!next || next === current) return { status: 'no-op' as const, project: current };
    useLibraryStore.setState(state => ({ projects: state.projects.map(item => (item.id === projectId ? next : item)) }));
    onCommit?.(true);
    return { status: 'changed' as const, project: next };
  });
  return { save, mutate, seenAtSave };
}

function review() {
  const apply = vi.fn(async () => createBlankDocument(20, 20, 'Kept'));
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions;
  return Object.assign(renderHookStrict(() => useAskSetController({ actions })), { visit, apply });
}

async function draft(hook: ReturnType<typeof review>, words = 'make all photos warmer') {
  const intent = readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 3 });
  if (!intent) throw new Error('Expected a set request');
  await act(() => hook.result.current.startSetDraft(intent));
}
const tile = (hook: ReturnType<typeof review>, id: string) => hook.result.current.view.tiles.find(item => item.id === id)!;

beforeEach(() => {
  heldRuns.byPhoto.clear();
  window.localStorage.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubKeepCount: 0 });
  useEditorStore.setState({ document: null, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeProject()], hubProjectId: scope.id });
  rememberProjectPhotoSelection(scope.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { next += 1; return `blob:preview-${next}`; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('Keep writes the record only after the Library write commits, under the head that write installed', async () => {
  const { seenAtSave } = await libraryWrites();
  const run = hold('photo-1', 0);
  const hook = review();
  await draft(hook);
  await act(() => hook.result.current.keepTile('photo-1'));

  expect(tile(hook, 'photo-1').status).toBe('kept');
  expect(seenAtSave).toEqual([[]]);
  expect(fixes()).toEqual([{ jobId: JOB, ordinal: 0, documentRefId: 'photo-1', kind: 'ask', recordedHead: run.recordedHead,
    fixedHead: { tileDocumentId: 'tile-1-kept-1', revisionAtAdd: 1, versionCount: 1 }, decidedAt: expect.any(Number) }]);
  // A photo no run holds is kept without a record.
  await act(() => hook.result.current.keepTile('photo-2'));
  expect(tile(hook, 'photo-2').status).toBe('kept');
  expect(fixes()).toHaveLength(1);
});

it('a Keep whose Library write fails or is refused leaves the earlier decision as it was', async () => {
  const { save } = await libraryWrites();
  const run = hold('photo-1', 0);
  decide('photo-1', run, 'left-out', 50);
  const before = savedLedger();
  const hook = review();
  await draft(hook);

  save.mockRejectedValueOnce(new Error('Write failed'));
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(tile(hook, 'photo-1').status).not.toBe('kept');
  expect(savedLedger()).toBe(before);

  const lock = await import('@/lib/library/projectPhotoOpenLock');
  const gate = vi.spyOn(lock, 'withProjectPhotoWrite').mockResolvedValueOnce('open-in-other-tab');
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(gate).toHaveBeenCalled();
  expect(tile(hook, 'photo-1').status).not.toBe('kept');
  expect(savedLedger()).toBe(before);
});

it('Undo of a Keep puts back exactly the decision that Keep replaced, and nothing else', async () => {
  await libraryWrites();
  const run = hold('photo-1', 0);
  const other = hold('photo-3', 2);
  decide('photo-3', other, 'original', 40);
  const leftOut = decide('photo-1', run, 'left-out', 50);
  const before = savedLedger();
  const hook = review();
  await draft(hook);

  await act(() => hook.result.current.keepTile('photo-1'));
  expect(fixes().map(fix => [fix.ordinal, fix.kind])).toEqual([[2, 'original'], [0, 'ask']]);

  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1')).toMatchObject({ status: 'ready', canUndo: false });
  expect(photoNow('photo-1').source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1' });
  expect(fixes().find(fix => fix.ordinal === 0)).toEqual(leftOut);
  expect(JSON.parse(savedLedger()!)).toEqual(JSON.parse(before!));
});

it('at the version limit Undo returns the old head exactly, and the photo is left out again', async () => {
  useLibraryStore.setState({ projects: [makeProject(MAX_DOCUMENT_VERSIONS)] });
  await libraryWrites();
  const run = hold('photo-1', 0);
  decide('photo-1', run, 'left-out', 50);
  const leftOut = () => [...validFixedPhotoIds(useLibraryStore.getState().projects[0]!.documents, fixes(), ['left-out'])];
  expect(leftOut()).toEqual(['photo-1']);
  const hook = review();
  await draft(hook);

  await act(() => hook.result.current.keepTile('photo-1'));
  expect(tile(hook, 'photo-1').status).toBe('kept');
  expect(leftOut()).toEqual([]);

  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1').status).toBe('ready');
  expect(projectMethodFixHead(photoNow('photo-1'))).toEqual(run.recordedHead);
  expect(leftOut()).toEqual(['photo-1']);
});

it('Undo touches the fix list only after the restore succeeds', async () => {
  const { mutate } = await libraryWrites();
  const run = hold('photo-1', 0);
  decide('photo-1', run, 'left-out', 50);
  const hook = review();
  await draft(hook);
  await act(() => hook.result.current.keepTile('photo-1'));
  const kept = savedLedger();
  expect(fixes()[0]?.kind).toBe('ask');

  const lock = await import('@/lib/library/projectPhotoOpenLock');
  vi.spyOn(lock, 'withProjectPhotoWrite').mockResolvedValueOnce('peer-tab');
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1')).toMatchObject({ status: 'kept', canUndo: true });
  expect(savedLedger()).toBe(kept);

  mutate.mockRejectedValueOnce(new Error('Write failed'));
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1')).toMatchObject({ status: 'kept', canUndo: true });
  expect(savedLedger()).toBe(kept);

  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1').status).toBe('ready');
  expect(fixes().map(fix => fix.kind)).toEqual(['left-out']);
});

it('Undo leaves a decision made since its Keep, and does not bring the older one back over it', async () => {
  await libraryWrites();
  const run = hold('photo-1', 0);
  decide('photo-1', run, 'left-out', 50);
  const hook = review();
  await draft(hook);
  await act(() => hook.result.current.keepTile('photo-1'));
  // Decided in Review after the Keep (the head does not move, so the Keep's Undo is still allowed).
  const since = decide('photo-1', run, 'original', Date.now() + 5);

  await act(() => hook.result.current.undoTile('photo-1'));
  expect(tile(hook, 'photo-1').status).toBe('ready');
  expect(fixes()).toEqual([since]);
});

it('Keep All records each held photo after its own write, and each Undo restores only its own photo', async () => {
  const { seenAtSave } = await libraryWrites();
  const first = hold('photo-1', 0);
  const second = hold('photo-2', 1);
  const useOriginal = decide('photo-2', second, 'original', 50);
  const hook = review();
  await draft(hook);
  await act(() => hook.result.current.keepAll());

  expect(hook.result.current.view.tiles.map(item => item.status)).toEqual(['kept', 'kept', 'kept']);
  // Each photo's record appears only once its own save has returned; photo 3 is held by no run and gets none.
  expect(seenAtSave.map(seen => seen.map(fix => [fix.ordinal, fix.kind]))).toEqual([
    [[1, 'original']], [[1, 'original'], [0, 'ask']], [[0, 'ask'], [1, 'ask']]]);
  expect(fixes().map(fix => [fix.documentRefId, fix.kind, fix.fixedHead.tileDocumentId])).toEqual([
    ['photo-1', 'ask', 'tile-1-kept-1'], ['photo-2', 'ask', 'tile-2-kept-2']]);
  const firstKept = fixes()[0];
  expect(firstKept?.recordedHead).toEqual(first.recordedHead);

  await act(() => hook.result.current.undoTile('photo-2'));
  expect(fixes()).toEqual([firstKept, useOriginal]);
  await act(() => hook.result.current.undoTile('photo-3'));
  expect(fixes()).toEqual([firstKept, useOriginal]);
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(fixes()).toEqual([useOriginal]);
});

it('a Keep that replaces an earlier Keep of the same photo is undone back to the earlier Keep\'s record', async () => {
  await libraryWrites();
  hold('photo-1', 0);
  const hook = review();
  await draft(hook);
  await act(() => hook.result.current.keepTile('photo-1'));
  const [earlier] = fixes();
  expect(earlier).toMatchObject({ kind: 'ask', fixedHead: { tileDocumentId: 'tile-1-kept-1' } });

  // A new request reviews the saved photo again; the run still names it, so the second Keep takes the same slot.
  await draft(hook, 'make all photos brighter');
  expect(tile(hook, 'photo-1').status).toBe('ready');
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(fixes()).toEqual([expect.objectContaining({ kind: 'ask', ordinal: 0, fixedHead: expect.objectContaining({ tileDocumentId: 'tile-1-kept-1-kept-2' }) })]);

  await act(() => hook.result.current.undoTile('photo-1'));
  expect(photoNow('photo-1').source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1-kept-1' });
  expect(fixes()).toEqual([earlier]);

  // Keep, Undo, Keep on one tile: the second Keep replaced the earlier Keep's record again, and its Undo returns it.
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(fixes()).toHaveLength(1);
  expect(fixes()[0]).not.toEqual(earlier);
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(fixes()).toEqual([earlier]);
});

it('a Keep from the project page leaves that page showing; from the editor the photo opens as before', async () => {
  await libraryWrites();
  const hook = review();
  await draft(hook);
  act(() => useEditorStore.setState({ hubOpen: true }));
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(tile(hook, 'photo-1').status).toBe('kept');
  expect(hook.visit).toHaveBeenLastCalledWith(expect.anything(), expect.any(Function), { preserveHubOnOpen: true });

  act(() => useEditorStore.setState({ hubOpen: false }));
  await act(() => hook.result.current.keepTile('photo-2'));
  expect(tile(hook, 'photo-2').status).toBe('kept');
  expect(hook.visit).toHaveBeenLastCalledWith(expect.anything(), expect.any(Function), {});
});

it('Keep All of three photos behind the project page writes exactly what it writes from the editor, and so does each Undo', async () => {
  const run = async (behindPage: boolean) => {
    window.localStorage.clear();
    useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: scope.id });
    useEditorStore.setState({ hubOpen: behindPage });
    vi.spyOn(Date, 'now').mockReturnValue(5_000);
    const { save, mutate } = await libraryWrites();
    save.mockClear();
    decide('photo-2', hold('photo-2', 1), 'original', 50);
    hold('photo-1', 0);
    const hook = review();
    await draft(hook);
    const switches: boolean[] = [];
    const held: boolean[] = [];
    const stop = useEditorStore.subscribe((next, last) => { if (next.hubOpen !== last.hubOpen) switches.push(next.hubOpen); });
    hook.visit.mockImplementation(async (_source, callback) => { held.push(hubKeepRunning()); const out = await callback(); held.push(hubKeepRunning()); return out; });
    const states: unknown[] = [];
    const record = () => { states.push(structuredClone(useLibraryStore.getState().projects), savedLedger(), hook.result.current.view.tiles.map(item => [item.id, item.status, item.canUndo, item.note])); };
    await act(() => hook.result.current.keepAll());
    record();
    for (const id of ['photo-2', 'photo-1', 'photo-3']) { await act(() => hook.result.current.undoTile(id)); record(); }
    stop();
    // What is saved is the full-size result of each photo's own change, over the head that photo had.
    const finished = await Promise.all(hook.apply.mock.results.map(result => result.value));
    expect(save.mock.calls.map(call => finished.indexOf(call[2]))).toEqual([0, 1, 2]);
    expect(save.mock.calls.map(call => [call[0], call[1].id, call[1].source, call[1].revisionAtAdd])).toEqual(
      [1, 2, 3].map(n => [scope.id, `photo-${n}`, { kind: 'snapshot', tileDocumentId: `tile-${n}` }, 0]));
    for (const [request] of hook.apply.mock.calls as unknown as [{ label: string; operations: readonly { kind: string }[] }][]) {
      expect(request).toMatchObject({ label: 'warmer', operations: [{ kind: 'temperature' }] });
    }
    const written = { saves: save.mock.calls, applied: hook.apply.mock.calls, restores: mutate.mock.calls.length, states };
    hook.unmount();
    return { written, switches, held };
  };
  // Made-up ids compare by the order they first appear in, everything else by value.
  const plain = (value: unknown): unknown => {
    const ids: string[] = [];
    return JSON.parse((JSON.stringify(value) ?? 'null').replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu, id => {
      if (!ids.includes(id)) ids.push(id);
      return `made-${ids.indexOf(id).toString()}`;
    })) as unknown;
  };
  const editor = await run(false);
  const page = await run(true);
  expect(editor.written.saves).toHaveLength(3);
  expect(editor.written.applied).toHaveLength(3);
  expect(plain(page.written)).toEqual(plain(editor.written));
  expect(page.switches).toEqual([]);
  expect(page.held.length).toBeGreaterThanOrEqual(6);
  expect(page.held.every(Boolean)).toBe(true);
  expect(editor.held.some(Boolean)).toBe(false);
  expect(hubKeepRunning()).toBe(false);
});

it('a photo that fails behind the page is reported as before and lets the page go; Stop ends between photos', async () => {
  const { save } = await libraryWrites();
  const hook = review();
  await draft(hook);
  act(() => useEditorStore.setState({ hubOpen: true }));
  const write = save.getMockImplementation()!;
  save.mockImplementation(async (...args) => { if (args[1].id === 'photo-2') throw new Error('Write failed'); return write(...args); });
  await act(() => hook.result.current.keepAll());
  expect(hook.result.current.view.tiles.map(item => item.status === 'kept')).toEqual([true, false, true]);
  expect(tile(hook, 'photo-2').note).not.toBe('');
  expect(hubKeepRunning()).toBe(false);

  await draft(hook, 'make all photos brighter');
  save.mockImplementation(async (...args) => { hook.result.current.stop(); return write(...args); });
  await act(() => hook.result.current.keepAll());
  expect(hook.result.current.view.tiles.map(item => item.status === 'kept')).toEqual([true, false, false]);
  expect(hubKeepRunning()).toBe(false);
});
