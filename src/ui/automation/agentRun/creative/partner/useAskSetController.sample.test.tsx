// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_SET_SCOPE_COPY } from './askSetCopy';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(120) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));
const drawn = vi.hoisted(() => ({ operations: [] as string[] }));
vi.mock('@/ui/canvas/agent/partner/askPreparationWorkerClient', async importOriginal => {
  const original = await importOriginal<typeof import('@/ui/canvas/agent/partner/askPreparationWorkerClient')>();
  return { ...original, askPreparationWorkerClient: { ...original.askPreparationWorkerClient,
    renderSetTilePreview: async (input: { readonly operations: unknown }) => {
      drawn.operations.push(JSON.stringify(input.operations));
      return { afterPng: new Uint8Array([1]), framingIssue: null };
    } } };
});

const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 4 }, (_, i) => ({
    id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 40, height: 30, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
};
const WARMER = readAskSetRequest('make it warmer', { hasOpenDocument: false, availableSetCount: 4 })!;

beforeEach(() => {
  drawn.operations = [];
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${String(next)}`; }
    static revokeObjectURL() {}
  });
});
afterEach(() => { cleanup(); rememberProjectPhotoSelection(project.id, []); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const refs = (view: { readonly tiles: readonly { readonly projectRefId: string | null }[] }) => view.tiles.map(tile => tile.projectRefId);
function controller() {
  const actions = { applyAskSetFullSize: vi.fn() } as unknown as CanvasActions;
  return renderHookStrict(() => useAskSetController({ actions })).result;
}
async function settled(result: ReturnType<typeof controller>) {
  await vi.waitFor(async () => { await act(async () => { await Promise.resolve(); }); expect(result.current.view.preparing).toBe(false); });
}

it('tries a request on the first photo it covers, says so, and does the rest as the same turn', async () => {
  const result = controller();
  const reply = vi.fn();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, reply, { firstOnly: true }); });
  expect(refs(result.current.view)).toEqual(['photo-1']);
  expect(result.current.view.sample).toEqual({ name: 'Photo 1', total: 4, ready: true, keepFirst: false });
  expect(reply).toHaveBeenLastCalledWith(ASK_SET_SCOPE_COPY.sampleReply(4), true);

  act(() => { result.current.finishSample(); });
  await settled(result);
  expect(refs(result.current.view)).toEqual(['photo-1', 'photo-2', 'photo-3', 'photo-4']);
  expect(result.current.view.scope).toBe('project');
  expect(result.current.view.sample).toBeUndefined();
  // The whole set answers the request the sample came from, and leaves no scope behind that Send would not have.
  expect(reply.mock.calls.length).toBeGreaterThan(2);
  expect(result.current.rememberedScope()).toBeNull();
});

it('does the photos the sample was tried for, whatever is selected on the grid by then', async () => {
  rememberProjectPhotoSelection(project.id, ['photo-2', 'photo-4']);
  const result = controller();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn(), { firstOnly: true }); });
  expect(refs(result.current.view)).toEqual(['photo-2']);
  act(() => { rememberProjectPhotoSelection(project.id, ['photo-3']); });
  act(() => { result.current.finishSample(); });
  await settled(result);
  expect(refs(result.current.view)).toEqual(['photo-2', 'photo-4']);
  expect(result.current.view.scope).toBe('selection');
});

it('counts only the photos the rest will run on when some have left the project since the sample', async () => {
  const result = controller();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn(), { firstOnly: true }); });
  act(() => { useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.filter(ref => ref.id !== 'photo-3') }] }); });
  const total = result.current.view.sample!.total;
  expect(ASK_SET_SCOPE_COPY.rest(total)).toBe('Do the Other 2');
  act(() => { result.current.finishSample(); });
  await settled(result);
  expect(refs(result.current.view)).toEqual(['photo-1', 'photo-2', 'photo-4']);
  expect(refs(result.current.view)).toHaveLength(total);
});

it('says the new count in its own reply when photos leave the project, and again when one comes back', async () => {
  const result = controller();
  const reply = vi.fn();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, reply, { firstOnly: true }); });
  const said = reply.mock.calls.length;
  const keep = (count: number) => act(() => { useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.slice(0, count) }] }); });
  keep(3);
  expect(reply).toHaveBeenLastCalledWith('Drafted 1 of 3 photos. Look right? Do the rest below.', true);
  keep(1);
  expect(reply).toHaveBeenLastCalledWith('Drafted the one photo left.', true);
  keep(4);
  expect(reply).toHaveBeenLastCalledWith('Drafted 1 of 4 photos. Look right? Do the rest below.', true);
  expect(result.current.view.sample?.total).toBe(4);
  keep(4);
  expect(reply).toHaveBeenCalledTimes(said + 3);
});

it('offers no rest once the sampled photo is the only one left', async () => {
  const result = controller();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn(), { firstOnly: true }); });
  act(() => { useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.slice(0, 1) }] }); });
  expect(result.current.view.sample).toBeUndefined();
});

it('carries the words given to the sample to every photo', async () => {
  const result = controller();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn(), { firstOnly: true }); });
  const asked = drawn.operations.at(-1);
  await act(async () => { await result.current.handleFollowUp('brighter'); });
  const approved = drawn.operations.at(-1);
  expect(approved).not.toBe(asked);
  drawn.operations = [];
  act(() => { result.current.finishSample(); });
  await settled(result);
  // Every photo is drawn as the approved sample was, not as the first words alone would draw it.
  expect(drawn.operations).toEqual([approved, approved, approved, approved]);
});

it('forgets the sample when a new set, a scope change or Discard replaces it', async () => {
  const result = controller();
  const sample = () => act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn(), { firstOnly: true }); });
  await sample();
  await act(async () => { await result.current.startSetDraft(WARMER, undefined, vi.fn()); });
  expect(result.current.view.sample).toBeUndefined();
  await sample();
  act(() => { result.current.close(); });
  expect(result.current.view.sample).toBeUndefined();
  act(() => { result.current.finishSample(); });
  expect(result.current.view.open).toBe(false);
});
