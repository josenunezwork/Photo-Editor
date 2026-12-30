// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection, rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { showsThreeFirst } from './askSetProjectScope';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';
import { useDeferredAskSet } from './useDeferredAskSet';

const reads = vi.hoisted(() => ({ now: 0, most: 0 }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => {
    reads.most = Math.max(reads.most, reads.now += 1);
    await new Promise(resolve => setTimeout(resolve, 2));
    reads.now -= 1;
    return { width: 20, height: 20, data: new Uint8Array(1600).fill(120) };
  },
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: vi.fn(),
}) }));

const NAMES = ['mug', 'vase', 'bowl', 'mug', 'bottle', 'lamp', 'mug', 'basket', 'vase', 'bowl', 'bottle', 'lamp'];
const project = (count: number): LibraryProject => ({ id: 'project', name: 'Shelf', createdAt: 1, updatedAt: 1,
  documents: NAMES.slice(0, count).map((name, i) => ({ id: `photo-${i + 1}`, title: `K10${i}-${name}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) });
const open = (count: number) => useLibraryStore.setState({ projects: [project(count)], hubProjectId: 'project' });
const read = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 12 })!;

beforeEach(() => {
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { next += 1; return `blob:preview-${next}`; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a wish over ten photos or more', () => {
  it('drafts three, and the rest only on Go On, without the one left out', async () => {
    open(12);
    const say = vi.fn();
    const { result } = renderHookStrict(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(read('make them brighter'), undefined, say));
    expect(result.current.view.tiles).toHaveLength(3);
    expect(result.current.view.sample?.three?.rest).toBe(9);
    expect(say.mock.lastCall![0]).toContain('Here are 3 of the 12 photos.');
    const out = result.current.view.tiles[2]!.id;
    await act(async () => { await result.current.handleFollowUp('the third one back, keep the rest', () => say); });
    expect(result.current.view.tiles.map(({ status, skipped }) => [status === 'kept', skipped])).toEqual([[false, false], [false, false], [false, true]]);
    await act(async () => { await result.current.handleFollowUp('go on', () => say); });
    await vi.waitFor(() => expect(result.current.view.tiles).toHaveLength(11));
    expect(result.current.view.tiles.some(({ id }) => id === out)).toBe(false);
    expect(result.current.view.sample).toBeUndefined();
  });
  it('drafts the rest two at a time, each photo once and in its place', async () => {
    open(12);
    const { result } = renderHookStrict(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(read('make them brighter')));
    reads.most = 0;
    await act(async () => { await result.current.handleFollowUp('go on', () => vi.fn()); });
    await vi.waitFor(() => expect(result.current.view.tiles.filter(({ status }) => status === 'ready')).toHaveLength(12));
    expect(reads.most).toBe(2);
    expect(result.current.view.tiles.map(({ ordinal }) => ordinal)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
  it('changes nothing after Stop, and asks nothing under ten photos', async () => {
    open(12);
    const say = vi.fn();
    const { result } = renderHookStrict(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(read('make them brighter'), undefined, say));
    await act(async () => { result.current.stopFirstThree(); });
    expect(result.current.view.tiles).toHaveLength(0);
    expect(say.mock.lastCall![0]).toMatch(/No photo (?:was )?changed/u);
    act(() => open(9));
    await act(() => result.current.startSetDraft(read('make them brighter'), undefined, say));
    expect(result.current.view.tiles).toHaveLength(9);
    expect(result.current.view.sample).toBeUndefined();
  });
  it('is shown on three also where words are left over for the engine, and never where the whole set is matched', () => {
    expect(showsThreeFirst(read('put the mugs on a white background'), 12)).toBe(true);
    expect(showsThreeFirst(read('make them brighter'), 9)).toBe(false);
    expect(showsThreeFirst(read('make them match'), 12)).toBe(false);
  });
});

describe('a wish that names some of the photos', () => {
  const mount = () => renderHookStrict(() => useDeferredAskSet({ actions: null, visible: true, onReply: vi.fn(), engineCost: null as never }));
  it.each(['all the mugs on a white background', 'only the mugs on white', 'make the mugs brighter', 'every mug a bit darker'])('starts nothing before the answer: %s', words => {
    open(12);
    const say = vi.fn(), { result } = mount();
    act(() => { expect(result.current.askSet.hearWhich(words, () => say)).toBe(true); });
    expect(result.current.askSet.which?.named.ids).toEqual(['photo-1', 'photo-4', 'photo-7']);
    expect(result.current.askSet.view.open).toBe(false);
    expect(result.current.surface).toBeNull();
    expect(say.mock.lastCall![0]).toMatch(/^By their names, I found the mugs? in 3 of the 12 photos\. Change only these\?$/u);
    act(() => result.current.askSet.answerWhich('stop'));
    expect(result.current.surface).toBeNull();
    expect(say.mock.lastCall![0]).toBe('Stopped. No photo was changed.');
  });
  it('looks in the whole project where the selected photos hold none, and leaves the selection alone', () => {
    open(12);
    rememberProjectPhotoSelection('project', ['photo-1', 'photo-4']);
    const { result } = mount();
    act(() => { result.current.askSet.hearWhich('all the lamps on a white background', () => vi.fn()); });
    expect(result.current.askSet.which?.named.ids).toEqual(['photo-6', 'photo-12']);
    act(() => result.current.askSet.answerWhich('named'));
    expect(projectPhotoSelection('project')).toEqual(['photo-1', 'photo-4']);
    expect(result.current.askSet.view.open).toBe(true);
  });
  it('does not stand on the page of another project', () => {
    open(12);
    const { result } = mount();
    act(() => { result.current.askSet.hearWhich('all the lamps on white', () => vi.fn()); });
    act(() => useLibraryStore.setState({ projects: [project(12), { ...project(9), id: 'other' }], hubProjectId: 'other' }));
    expect(result.current.askSet.which).toBeNull();
    act(() => { expect(result.current.askSet.hearWhich('yes', () => vi.fn())).toBe(false); });
    expect(result.current.surface).toBeNull();
  });
  it('leaves a wish that names no things to the set', () => {
    open(12);
    const { result } = mount();
    act(() => { expect(result.current.askSet.hearWhich('make them brighter', () => vi.fn())).toBe(false); });
  });
});
