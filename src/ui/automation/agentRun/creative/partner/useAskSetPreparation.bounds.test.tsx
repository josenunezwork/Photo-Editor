// @vitest-environment jsdom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import * as toneMatch from '@/lib/marketplace/toneMatch';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { takeProjectMethodsRequest } from '@/ui/projects/projectMethodsRequest';
import { AskSetRuntime } from './AskSetRuntime';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';
import {
  MAX_ASK_SET_PHOTOS,
  PROVISIONAL_TONE_IMMEDIATE_COUNT,
  PROVISIONAL_TONE_MIN_INTERVAL_MS,
  PROVISIONAL_TONE_STRIDE,
} from './useAskSetPreparation';

const thumbs = vi.hoisted(() => ({
  calls: [] as number[],
  onRead: null as null | ((count: number) => void),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> => {
      thumbs.calls.push(refs.length);
      thumbs.onRead?.(refs.length);
      return refs.map(ref => ({ ...ref, thumbnail: null }));
    },
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string) => Uint8Array),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => ({
      width: 20,
      height: 20,
      data: storage.composite?.(id) ?? new Uint8Array(20 * 20 * 4).fill(150),
    }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

function makeSnapshotRef(index: number): LibraryDocumentRef {
  return {
    id: `photo-${index}`,
    title: `Photo ${index}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: index,
    source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
  };
}

function makePlaceholderRef(index: number): LibraryDocumentRef {
  return {
    id: `placeholder-${index}`,
    title: `Placeholder ${index}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: index,
    source: { kind: 'placeholder', reason: 'remote-pending' },
  };
}

function makeProject(count: number, placeholders = 0, id = 'project'): LibraryProject {
  const documents: LibraryDocumentRef[] = [
    ...Array.from({ length: count }, (_, i) => makeSnapshotRef(i + 1)),
    ...Array.from({ length: placeholders }, (_, i) => makePlaceholderRef(i + 1)),
  ];
  return { id, name: 'Catalogue', createdAt: 1, updatedAt: 1, documents };
}

function texturedPhoto(level: number): Uint8Array {
  const data = new Uint8Array(20 * 20 * 4);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = (y * 20 + x) * 4;
      const offset = ((x + y) % 2 === 0 ? 12 : -12);
      const value = Math.max(10, Math.min(245, level + offset));
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  return data;
}

function compile(text: string, availableSetCount = 3) {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount });
  if (!intent) throw new Error(`Expected set request for: ${text}`);
  return intent;
}

beforeEach(() => {
  thumbs.calls = [];
  thumbs.onRead = null;
  storage.composite = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null });
  useEditorStore.setState({ document: null, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Ask Set preparation cap and Project Look offer', () => {
  it('refuses a project over MAX_ASK_SET_PHOTOS before reading thumbnails and offers Open Looks', async () => {
    const project = makeProject(MAX_ASK_SET_PHOTOS + 1);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, []);
    const showToast = vi.fn();
    const reply = vi.fn();
    const analyzeSpy = vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile');
    const { result } = renderHook(() => useAskSetController({
      actions: { showToast } as unknown as CanvasActions,
      onReply: reply,
    }));

    await act(() => result.current.startSetDraft(compile('make all photos brighter', project.documents.length)));

    const expected = COPY.replySetTooLarge(MAX_ASK_SET_PHOTOS + 1, MAX_ASK_SET_PHOTOS, true);
    expect(reply).toHaveBeenCalledExactlyOnceWith(expected, false, expect.any(String));
    expect(thumbs.calls).toEqual([]);
    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(result.current.view.open).toBe(false);
    expect(result.current.view.preparing).toBe(false);
    expect(result.current.view.tiles).toEqual([]);

    expect(showToast).toHaveBeenCalledExactlyOnceWith(expected, 'info', {
      label: COPY.openProjectLookAction,
      run: expect.any(Function),
    });
    const action = showToast.mock.calls[0]![2] as { label: string; run: () => void };
    act(() => action.run());
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
    expect(takeProjectMethodsRequest(project.id)).toEqual({ projectId: project.id });

    // Stale action after project deletion is a safe no-op.
    useEditorStore.setState({ hubOpen: false });
    useLibraryStore.setState({ projects: [{ ...project, deletedAt: 100 }], hubProjectId: null });
    act(() => action.run());
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(takeProjectMethodsRequest(project.id)).toBeNull();
  });

  it('caps an over-limit selection and passes the selected photo ids to the Look offer', async () => {
    const project = makeProject(MAX_ASK_SET_PHOTOS + 20);
    const selected = project.documents.slice(0, MAX_ASK_SET_PHOTOS + 1).map(doc => doc.id);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, selected);
    const showToast = vi.fn();
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({
      actions: { showToast } as unknown as CanvasActions,
      onReply: reply,
    }));

    await act(() => result.current.startSetDraft(compile('make selected photos brighter', selected.length)));

    const expected = COPY.replySetTooLarge(MAX_ASK_SET_PHOTOS + 1, MAX_ASK_SET_PHOTOS, true);
    expect(reply).toHaveBeenCalledExactlyOnceWith(expected, false, expect.any(String));
    expect(thumbs.calls).toEqual([]);
    const action = showToast.mock.calls[0]![2] as { label: string; run: () => void };
    act(() => action.run());
    expect(takeProjectMethodsRequest(project.id)).toEqual({
      projectId: project.id,
      targetPhotoIds: selected,
    });
  });

  it('allows exactly MAX_ASK_SET_PHOTOS real photos and excludes placeholders from the count', async () => {
    const project = makeProject(MAX_ASK_SET_PHOTOS, 40);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, []);
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    // Stop as soon as thumbnail reading starts so the test proves admission at 300 without rendering 300 tiles.
    thumbs.onRead = () => { result.current.stop(); };

    await act(() => result.current.startSetDraft(compile('make all photos brighter', MAX_ASK_SET_PHOTOS)));

    expect(thumbs.calls).toEqual([MAX_ASK_SET_PHOTOS]);
    expect(reply).not.toHaveBeenCalledWith(
      expect.stringContaining(`up to ${MAX_ASK_SET_PHOTOS}`),
      expect.anything(),
      expect.anything(),
    );
  });

  it('keeps an already-open smaller set intact when switching scope to an over-cap project', async () => {
    const project = makeProject(MAX_ASK_SET_PHOTOS + 10);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, ['photo-1', 'photo-2', 'photo-3']);
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));

    await act(() => result.current.startSetDraft(compile('make selected photos brighter', 3)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.tiles.map(t => t.id)).toEqual(['photo-1', 'photo-2', 'photo-3']);

    thumbs.calls = [];
    reply.mockClear();
    await act(async () => {
      result.current.changeScope('project');
      await Promise.resolve();
    });

    expect(reply).toHaveBeenCalledExactlyOnceWith(
      COPY.replySetTooLarge(MAX_ASK_SET_PHOTOS + 10, MAX_ASK_SET_PHOTOS, true),
      false,
      expect.any(String),
    );
    expect(thumbs.calls).toEqual([]);
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.preparing).toBe(false);
    expect(result.current.view.tiles.map(t => t.id)).toEqual(['photo-1', 'photo-2', 'photo-3']);
  });

  it('resets AskSetRuntime open state on repeated over-cap refusals', async () => {
    const project = makeProject(MAX_ASK_SET_PHOTOS + 1);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, []);
    const onOpenChange = vi.fn();
    const onReply = vi.fn();
    const makeRequest = (id: number) => ({ id, intent: compile('make all photos brighter', MAX_ASK_SET_PHOTOS + 1) });
    const runtime = (request: ReturnType<typeof makeRequest>) => (
      <AskSetRuntime
        request={request}
        actions={null}
        visible
        engineCost={null}
        onReply={onReply}
        bind={vi.fn()}
        onOpenChange={onOpenChange}
        onStatusChange={vi.fn()}
        onScopeLabelChange={vi.fn()}
      />
    );

    const mounted = render(runtime(makeRequest(1)));
    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    onOpenChange.mockClear();

    mounted.rerender(runtime(makeRequest(2)));
    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false, false));
  });
});

describe('Ask Set provisional tone throttling', () => {
  it('throttles provisional tone planning in a fast burst and settles every tile to the exact whole-set plan', async () => {
    const count = 20;
    const project = makeProject(count);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, []);
    const levels = new Map<string, number>(
      Array.from({ length: count }, (_, i) => [`tile-${i + 1}`, 70 + ((i * 19) % 130)]),
    );
    storage.composite = id => texturedPhoto(levels.get(id)!);
    // Keep performance.now() fixed inside the throttle interval so only the immediate photos and final settle plan run.
    vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const planSpy = vi.spyOn(toneMatch, 'planSetToneMatch');

    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make them all match each other', count)));

    expect(result.current.view.preparing).toBe(false);
    expect(result.current.view.tiles).toHaveLength(count);
    // 4 immediate provisional plans + 1 final freezeSetTone = 5 (down from 21 without throttling).
    expect(planSpy).toHaveBeenCalledTimes(PROVISIONAL_TONE_IMMEDIATE_COUNT + 1);
    // The final call saw all 20 samples and settled every tile.
    expect(planSpy.mock.calls.at(-1)![0]).toHaveLength(count);
    expect(result.current.view.tiles.some(tile => tile.toneOutcome?.matched)).toBe(true);
    expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
  });

  it('caps provisional tone plans by stride even when each photo exceeds the 250 ms interval', async () => {
    const count = 25;
    const project = makeProject(count);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, []);
    const levels = new Map<string, number>(
      Array.from({ length: count }, (_, i) => [`tile-${i + 1}`, 60 + ((i * 23) % 140)]),
    );
    storage.composite = id => texturedPhoto(levels.get(id)!);
    // Advance clock past 250 ms on every call so only the stride limits provisional re-planning.
    let clock = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      clock += PROVISIONAL_TONE_MIN_INTERVAL_MS + 50;
      return clock;
    });
    const planSpy = vi.spyOn(toneMatch, 'planSetToneMatch');

    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make them all match each other', count)));

    const expectedProvisional = PROVISIONAL_TONE_IMMEDIATE_COUNT
      + Math.floor((count - PROVISIONAL_TONE_IMMEDIATE_COUNT) / PROVISIONAL_TONE_STRIDE);
    // 4 initial + 2 stride plans (at #14 and #24) + 1 final settle = 7 (down from 26).
    expect(planSpy).toHaveBeenCalledTimes(expectedProvisional + 1);
    expect(planSpy.mock.calls.at(-1)![0]).toHaveLength(count);
    expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
  });
});
