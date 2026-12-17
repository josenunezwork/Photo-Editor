// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { useAskSetController } from './useAskSetController';

// Round 14 (orchestrator post-check r14, findings 2 and 3): each test reproduced a confirmed finding on ea0917161bc5.
// Finding 2: a Retry of a point-fixed photo whose fix overrode the face flag stores what the point fix stored.
// Finding 3: the first Retry's tone settle only reads a sample from a ready photo; its draft state and view stay.

const ops = vi.hoisted(() => ({
  failAnalyze: null as null | ((rgba0: number) => boolean),
  failRender: null as null | ((rgba0: number) => boolean),
}));
vi.mock('@/ui/canvas/agent/partner/askSetWorkerOps', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/canvas/agent/partner/askSetWorkerOps')>();
  return {
    ...real,
    analyzeSetTileInWorker: async (payload: Parameters<typeof real.analyzeSetTileInWorker>[0]) => {
      if (ops.failAnalyze?.(payload.rgba[0]!)) throw new Error('worker analyse failed');
      return real.analyzeSetTileInWorker(payload);
    },
    renderSetTilePreviewInWorker: async (payload: Parameters<typeof real.renderSetTilePreviewInWorker>[0]) => {
      if (ops.failRender?.(payload.rgba[0]!)) throw new Error('worker render failed');
      return real.renderSetTilePreviewInWorker(payload);
    },
  };
});

const thumbs = vi.hoisted(() => ({ hold: null as Promise<void> | null, waiting: 0, holdUndo: null as Promise<void> | null, undoCalls: 0 }));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> => {
      if (thumbs.hold) {
        thumbs.waiting += 1;
        await thumbs.hold;
      }
      return refs.map(ref => ({ ...ref, thumbnail: null }));
    },
    mutateProjectTileReferences: async (
      projId: string,
      transform: (p: LibraryProject) => LibraryProject | null,
      _reason?: unknown,
      _now?: unknown,
      _extra?: unknown,
      _more?: unknown,
      onSaved?: (saved: boolean) => void,
    ) => {
      thumbs.undoCalls += 1;
      if (thumbs.holdUndo) await thumbs.holdUndo;
      const current = useLibraryStore.getState().projects.find(p => p.id === projId);
      if (!current) {
        onSaved?.(false);
        return { status: 'missing' as const };
      }
      const next = transform(current);
      if (!next || next === current) {
        onSaved?.(false);
        return { status: 'no-op' as const, project: current };
      }
      useLibraryStore.setState(state => ({
        projects: state.projects.map(p => (p.id === projId ? next : p)),
      }));
      onSaved?.(true);
      return { status: 'changed' as const, project: next };
    },
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (_source: unknown, _signal: unknown, _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void; onPersonMatte?: (matte: Uint8Array | null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    // The selfie model's person matte, when asked: all background (the face is print on the clicked product).
    options.onPersonMatte?.(new Uint8Array(20 * 20));
    return segmentation.cutout?.() ?? null;
  },
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string, call: number) => Uint8Array | Promise<Uint8Array>),
  calls: new Map<string, number>(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => {
      const call = (storage.calls.get(id) ?? 0) + 1;
      storage.calls.set(id, call);
      return { width: 20, height: 20, data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160) };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number, titles?: readonly string[], id = 'project', name = 'Photos'): LibraryProject => ({
  id,
  name,
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `${id === 'project' ? 'photo' : `${id}-photo`}-${i + 1}`,
    title: titles?.[i] ?? `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

const setPhotoCount = (count: number, titles?: readonly string[]) => {
  useLibraryStore.setState({ projects: [makeProject(count, titles)], hubProjectId: 'project' });
};

beforeEach(() => {
  segmentation.face = null;
  segmentation.cutout = null;
  ops.failAnalyze = null;
  ops.failRender = null;
  thumbs.hold = null;
  thumbs.waiting = 0;
  thumbs.holdUndo = null;
  thumbs.undoCalls = 0;
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        next += 1;
        return `blob:preview-${next}`;
      }
      static revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

function mockSaveWithVersions() {
  let saveCounter = 0;
  return vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef) => {
    saveCounter += 1;
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saveCounter,
      source: { kind: 'snapshot', tileDocumentId: `kept-${beforeRef.id}` },
      versions: [
        ...(beforeRef.versions ?? []),
        {
          id: `ver-${beforeRef.id}-${saveCounter}`,
          savedAt: 10 + saveCounter,
          tileDocumentId: prevTileId,
          estimatedBytes: 1600,
          revisionAtSave: 0,
          title: beforeRef.title,
          width: beforeRef.width,
          height: beforeRef.height,
          layerCount: 1,
        },
      ],
    };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(p =>
        p.id === projId
          ? { ...p, updatedAt: 10 + saveCounter, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) }
          : p,
      ),
    }));
    return savedRef;
  });
}

async function retryAndLand(hook: Hook, index: number) {
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
}
const keepActions = () => ({
  applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
  withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
} as unknown as CanvasActions);

const FACE: FaceConfidenceGridV1 = { grid: Float32Array.from({ length: 256 * 256 }, (_, i) => {
    // A face printed in the middle of the product: a weak face the selfie model calls background (no person).
    const x = (i % 256 + 0.5) / 256, y = (Math.floor(i / 256) + 0.5) / 256;
    return x >= 0.4 && x < 0.6 && y >= 0.4 && y < 0.6 ? 1 : 0;
  }), portraitEvidence: false,
  preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
    padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };

/** A dark product on a plain light backdrop, and its alpha. */
function productOnPlainBackdrop() {
  const rgba = new Uint8Array(20 * 20 * 4);
  const alpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      alpha[i] = inside ? 255 : 0;
      rgba.set(inside ? [48, 40, 32, 255] : [236, 236, 238, 255], i * 4);
    }
  }
  return { rgba, alpha };
}

it('r14 finding 2: a Retry of a point-fixed photo whose fix overrode the face flag renders, re-renders and keeps as the point fix stored it', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  segmentation.face = FACE;
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  mockSaveWithVersions();
  const actions = keepActions();
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 2)));
  expect(hook.result.current.view.tiles.map(t => [t.status, t.subjectReview, t.hasFace])).toEqual([['ready', 'choose-product', true], ['ready', 'choose-product', true]]);
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  await act(() => hook.result.current.fixTileAtPoint('photo-2', { x: 0.5, y: 0.5 }));
  expect(hook.result.current.view.tiles.map(t => [t.productChosen, t.hasFace, t.matteConfidence])).toEqual([[true, false, 'high'], [true, false, 'high']]);

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const renders: boolean[] = [];
  const failing = { on: true };
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    renders.push(Boolean(payload.hasFace));
    return failing.on ? null : realRender(payload, signal);
  });
  await act(async () => { await hook.result.current.handleFollowUp('make #1 brighter'); });
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failing.on = false;
  renders.length = 0;
  await retryAndLand(hook, 0);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, matteConfidence: 'high' });
  expect(renders).toEqual([false]);

  renders.length = 0;
  await act(async () => { await hook.result.current.handleFollowUp('make #1 warmer'); });
  expect(renders.length).toBeGreaterThan(0);
  expect(renders.every(hasFace => !hasFace)).toBe(true);

  await act(() => hook.result.current.keepTile('photo-2'));
  await act(() => hook.result.current.keepTile('photo-1'));
  const kept = (actions.applyAskSetFullSize as unknown as ReturnType<typeof vi.fn>).mock.calls
    .map(([applied]) => (applied as { cutout: { hasFace: boolean } | null }).cutout?.hasFace);
  expect(kept).toEqual([false, false]);
});

/** Three photos matched to each other; #3 is kept, a scope change's run is stopped before it reaches #3, #3 is undone. */
async function undoneAfterStoppedScope() {
  setPhotoCount(3);
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 160 };
  const held = { gate: null as ReturnType<typeof gate> | null };
  storage.composite = async (id, call) => {
    if (held.gate && id === 'tile-1' && call > 1) await held.gate.opened;
    return opaqueOf(levels[id] ?? 160);
  };
  mockSaveWithVersions();
  const hook = renderHook(() => useAskSetController({ actions: keepActions() }));
  await act(() => hook.result.current.startSetDraft(request('make them all match each other', 3)));
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['ready', 'ready', 'ready']);
  await act(() => hook.result.current.keepTile('photo-3'));
  held.gate = gate();
  const reads = storage.calls.get('tile-1') ?? 0;
  act(() => hook.result.current.changeScope('project'));
  await waitFor(() => expect(storage.calls.get('tile-1')).toBe(reads + 1));
  act(() => hook.result.current.stop());
  held.gate.open();
  held.gate = null;
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['error', 'error', 'kept']);
  await act(() => hook.result.current.undoTile('photo-3'));
  expect(hook.result.current.view.tiles[2]!.status).toBe('ready');
  return hook;
}

it('r14 finding 3: the first Retry\'s tone settle leaves a ready photo it never reached as it was, and later words reach it', async () => {
  const control = await undoneAfterStoppedScope();
  const controlBefore = control.result.current.view.tiles[2]!.warmthScore;
  await act(async () => { await control.result.current.handleFollowUp('make them all warmer'); });
  expect(control.result.current.view.tiles[2]!.warmthScore).toBeGreaterThan(controlBefore);
  const controlWarmth = control.result.current.view.tiles[2]!.warmthScore;
  control.unmount();

  const hook = await undoneAfterStoppedScope();
  const before = hook.result.current.view.tiles[2]!;
  await retryAndLand(hook, 0);
  // The settle read #3's sample only: its view is exactly as it was.
  expect(hook.result.current.view.tiles[2]).toEqual(before);
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  const after = hook.result.current.view.tiles[2]!;
  expect(after.status).toBe('ready');
  expect(after.warmthScore).toBeGreaterThan(before.warmthScore);
  expect(after.warmthScore).toBeCloseTo(controlWarmth, 4);
});
