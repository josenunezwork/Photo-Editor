// @vitest-environment jsdom
// The two linked-original reads in useAskSetController (the Keep/draft source and the engine's live-tile witness) moved
// onto readLinkedFile. This pins the outcome main gave with ensureReadPermission + getFile for every state a linked
// handle can be in: the visible note, the thrown value reaching the Keep note, and whether the engine visits the photo.
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as REVIEW } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const COPY = ASK_SET_COPY;

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

/** Every readLinkedFile the controller makes, with what it returned or rejected with. */
const reads = vi.hoisted(() => ({ log: [] as Array<{ readonly outcome: string }> }));
vi.mock('@/lib/library/linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return {
    ...real,
    readLinkedFile: async (...args: Parameters<typeof real.readLinkedFile>) => {
      try {
        const result = await real.readLinkedFile(...args);
        reads.log.push({ outcome: result.ok ? 'ok' : result.reason });
        return result;
      } catch (error) {
        reads.log.push({ outcome: 'rejected' });
        throw error;
      }
    },
  };
});

vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async (bytes: Uint8Array) => ({ width: 20, height: 20, data: bytes.length === 1600 ? bytes : new Uint8Array(1600).fill(160) }),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

/** A linked-handle state. Each failing one names what main did with it. */
type HandleState =
  | 'granted'
  | 'denied' // query not granted, request refused: main's ensureReadPermission false
  | 'no-request' // query not granted and no requestPermission: ensureReadPermission false
  | 'query-rejects' // queryPermission rejects (non-DOMException)
  | 'request-rejects' // requestPermission rejects (non-DOMException)
  | 'missing' // getFile rejects NotFoundError
  | 'no-access' // getFile rejects NotAllowedError
  | 'security' // getFile rejects SecurityError
  | 'get-file-rejects'; // getFile rejects (non-DOMException)

const FAILING: readonly HandleState[] = ['denied', 'no-request', 'query-rejects', 'request-rejects', 'missing', 'no-access', 'security', 'get-file-rejects'];

const handleState = { now: 'granted' as HandleState, armed: null as HandleState | null };
/** Every rejection carries the "changed" copy, which the Keep note shows as is: the note proves the value passed through. */
const rejection = (state: HandleState): unknown => {
  if (state === 'missing') return new DOMException(COPY.changed, 'NotFoundError');
  if (state === 'no-access') return new DOMException(COPY.changed, 'NotAllowedError');
  if (state === 'security') return new DOMException(COPY.changed, 'SecurityError');
  return new Error(COPY.changed);
};

const greyNoise = Uint8Array.from({ length: 1600 }, (_, i) => {
  if (i % 4 === 3) return 255;
  return (i * 7919) % 251;
});

function makeHandle(bytes: Uint8Array) {
  const file = {
    name: 'item.png',
    type: 'image/png',
    size: bytes.byteLength,
    lastModified: 100,
    webkitRelativePath: '',
    arrayBuffer: async () => {
      // Armed: the read after this one (the engine's witness) sees the new state.
      if (handleState.armed) { handleState.now = handleState.armed; handleState.armed = null; }
      return bytes.slice().buffer;
    },
  } as unknown as File;
  const handle = {
    kind: 'file',
    name: 'item.png',
    async queryPermission() {
      if (handleState.now === 'query-rejects') throw rejection('query-rejects');
      return handleState.now === 'granted' || ['missing', 'no-access', 'security', 'get-file-rejects'].includes(handleState.now) ? 'granted' : 'prompt';
    },
    async getFile() {
      if (['missing', 'no-access', 'security', 'get-file-rejects'].includes(handleState.now)) throw rejection(handleState.now);
      return file;
    },
  } as Record<string, unknown>;
  Object.defineProperty(handle, 'requestPermission', {
    get: () => handleState.now === 'no-request' ? undefined : async () => {
      if (handleState.now === 'request-rejects') throw rejection('request-rejects');
      return 'denied';
    },
  });
  return handle as unknown as FileSystemFileHandle;
}

const projectWith = (source: LibraryDocumentSource): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: [{ id: 'photo-1', title: 'Photo 1', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, source }],
});

const workerStatus: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready',
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  imageService: null,
};

// Browsers make DOMException an Error (WebIDL: its prototype inherits Error.prototype); jsdom's does not. Match the
// browser so a getFile DOMException is read by the Keep note the way it is on device.
const domExceptionProto = Object.getPrototypeOf(DOMException.prototype) as object;
beforeAll(() => { Object.setPrototypeOf(DOMException.prototype, Error.prototype); });
afterAll(() => { Object.setPrototypeOf(DOMException.prototype, domExceptionProto); });

beforeEach(() => {
  transport.worker = null;
  reads.log.length = 0;
  handleState.now = 'granted';
  handleState.armed = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  generalImageSessionSetup.clear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 1 })!;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

// ── Site 1: the Keep/draft source read (resolveLiveTileSource, handle branch) ──

it('draft read: a granted linked original drafts; every failing state shows the preview-failed note', async () => {
  const outcomes: Record<string, unknown> = {};
  for (const state of ['granted', ...FAILING] as const) {
    handleState.now = state;
    reads.log.length = 0;
    useLibraryStore.setState({ projects: [projectWith({ kind: 'handle', handle: makeHandle(new Uint8Array(1600).fill(160)) })], hubProjectId: 'project' });
    const hook = renderHook(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(request('make every photo warmer')));
    await settle();
    const tile = hook.result.current.view.tiles[0]!;
    outcomes[state] = { status: tile.status, note: tile.status === 'error' ? tile.note : null, reads: reads.log.map(read => read.outcome) };
    hook.unmount();
  }
  expect(outcomes).toEqual({
    granted: { status: 'ready', note: null, reads: ['ok'] },
    denied: { status: 'error', note: COPY.previewFailed, reads: ['denied'] },
    'no-request': { status: 'error', note: COPY.previewFailed, reads: ['denied'] },
    'query-rejects': { status: 'error', note: COPY.previewFailed, reads: ['rejected'] },
    'request-rejects': { status: 'error', note: COPY.previewFailed, reads: ['rejected'] },
    missing: { status: 'error', note: COPY.previewFailed, reads: ['missing'] },
    'no-access': { status: 'error', note: COPY.previewFailed, reads: ['no-access'] },
    security: { status: 'error', note: COPY.previewFailed, reads: ['no-access'] },
    'get-file-rejects': { status: 'error', note: COPY.previewFailed, reads: ['rejected'] },
  });
});

it('Keep read: a refused check fails with the save-failed note; every rejection reaches the Keep note unchanged', async () => {
  const outcomes: Record<string, unknown> = {};
  for (const state of ['granted', ...FAILING] as const) {
    handleState.now = 'granted';
    reads.log.length = 0;
    useLibraryStore.setState({ projects: [projectWith({ kind: 'handle', handle: makeHandle(new Uint8Array(1600).fill(160)) })], hubProjectId: 'project' });
    const save = vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projectId, ref) => ref);
    const actions = {
      applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
      withTransientImageDocument: vi.fn(async (_file: unknown, cb: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
        const doc = createBlankDocument(20, 20, 'Transient');
        useEditorStore.setState({ document: doc });
        return cb({ documentId: doc.id, assertActive: () => undefined });
      }),
    } as unknown as CanvasActions;
    const hook = renderHook(() => useAskSetController({ actions }));
    await act(() => hook.result.current.startSetDraft(request('make every photo warmer')));
    await settle();
    expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready' });
    handleState.now = state;
    reads.log.length = 0;
    await act(() => hook.result.current.keepTile('photo-1'));
    await settle();
    const tile = hook.result.current.view.tiles[0]!;
    outcomes[state] = { status: tile.status, note: tile.note, saves: save.mock.calls.length, firstRead: reads.log[0]?.outcome };
    save.mockRestore();
    hook.unmount();
  }
  const failed = (note: string, firstRead: string) => ({ status: 'ready', note, saves: 0, firstRead });
  expect(outcomes).toMatchObject({
    granted: { status: 'kept', firstRead: 'ok' },
    denied: failed(REVIEW.noteSaveFailed, 'denied'),
    'no-request': failed(REVIEW.noteSaveFailed, 'denied'),
    'query-rejects': failed(COPY.changed, 'rejected'),
    'request-rejects': failed(COPY.changed, 'rejected'),
    missing: failed(COPY.changed, 'missing'),
    'no-access': failed(COPY.changed, 'no-access'),
    security: failed(COPY.changed, 'no-access'),
    'get-file-rejects': failed(COPY.changed, 'rejected'),
  });
});

// ── Site 2: the engine's live-tile witness (sourceCurrent, handle branch) ──

it('engine witness: only a readable, unchanged linked original is visited; every failing state stops the photo with the unreadable note', async () => {
  const outcomes: Record<string, unknown> = {};
  for (const state of ['granted', ...FAILING, 'snapshot-now'] as const) {
    handleState.now = 'granted';
    handleState.armed = null;
    reads.log.length = 0;
    useLibraryStore.setState({ projects: [projectWith({ kind: 'handle', handle: makeHandle(greyNoise) })], hubProjectId: 'project' });
    const visits = vi.fn(async () => null);
    const actions = {
      generalImage: { capture: vi.fn(async () => null), publish: vi.fn() },
      withTransientImageDocument: visits,
    } as unknown as CanvasActions;
    const hook = renderHook(() => useAskSetController({ actions }));
    await act(() => hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background'), undefined, () => undefined));
    await settle();
    expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', subjectReview: 'scene-photo' });

    const setup = {
      pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
      allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
    };
    transport.worker = {
      status: vi.fn(async () => workerStatus),
      deliveryGateStatus: vi.fn(async () => null),
      spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [], assignment: null })),
      propose: vi.fn(),
      cancel: vi.fn(async () => undefined),
    } as unknown as GeneralImageWorkerPort;
    generalImageSessionSetup.set(setup);
    generalImageConnection.paired(workerStatus);
    act(() => { expect(hook.result.current.sendTileToEngine('photo-1')).toBe(true); });

    if (state === 'snapshot-now') {
      // The library swapped the linked original for a stored copy after the run read it: the witness says not current.
      handleState.armed = 'granted';
      const swap = () => useLibraryStore.setState({ projects: [projectWith({ kind: 'snapshot', tileDocumentId: 'tile-1' })] });
      const project = useLibraryStore.getState().projects[0]!;
      const handle = (project.documents[0]!.source as { handle: FileSystemFileHandle }).handle;
      const file = await handle.getFile();
      const read = file.arrayBuffer.bind(file);
      Object.assign(file, { arrayBuffer: async () => { const buffer = await read(); swap(); return buffer; } });
    } else {
      handleState.armed = state;
    }
    reads.log.length = 0;
    await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
    await settle();
    await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('error'));
    const tile = hook.result.current.view.tiles[0]!;
    outcomes[state] = { note: tile.note, engineRetry: tile.engineRetry, visits: visits.mock.calls.length, reads: reads.log.map(read => read.outcome) };
    hook.unmount();
  }
  const stopped = (witness: string) => ({ note: REVIEW.noteEngineSourceUnreadable, engineRetry: true, visits: 0, reads: ['ok', witness] });
  expect(outcomes).toEqual({
    // Visited once (the fake visit returns no capture), then the post-capture witness still reads current.
    granted: { note: REVIEW.noteEngineSourceUnreadable, engineRetry: true, visits: 1, reads: ['ok', 'ok'] },
    denied: stopped('denied'),
    'no-request': stopped('denied'),
    'query-rejects': stopped('rejected'),
    'request-rejects': stopped('rejected'),
    missing: stopped('missing'),
    'no-access': stopped('no-access'),
    security: stopped('no-access'),
    'get-file-rejects': stopped('rejected'),
    'snapshot-now': { note: REVIEW.noteEngineSourceUnreadable, engineRetry: true, visits: 0, reads: ['ok', 'unavailable'] },
  });
});
