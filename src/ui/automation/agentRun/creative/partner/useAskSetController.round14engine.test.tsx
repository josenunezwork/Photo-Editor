// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 14 (orchestrator post-check r14, finding 1, spending): every un-skip goes through one rule. Words given to a
// skipped photo that waits for the image engine never put it back in the paid queue: it stays skipped and the reply
// says how to include it. Including it (typed or clicked) puts it back and says so, and the bar offers Run again.
// The engine worker is a fake; no paid call is made.

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));
const segmentation = vi.hoisted(() => ({ warm: null as Promise<void> | null, warming: 0 }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => {
    segmentation.warming += 1;
    if (segmentation.warm) await segmentation.warm;
  },
  computeSubjectCutout: async () => null,
}));
const storage = vi.hoisted(() => ({ composite: null as null | ((id: string) => Uint8Array) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) =>
      ({ width: 20, height: 20, data: storage.composite ? storage.composite(id) : new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

beforeEach(() => {
  segmentation.warm = null;
  segmentation.warming = 0;
  storage.composite = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: 'project' });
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
  generalImageSessionSetup.clear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const greyOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));
const noise = (seed: number) => {
  let a = seed;
  return Uint8Array.from({ length: 1600 }, (_, i) => {
    if (i % 4 === 3) return 255;
    a = (a * 1103515245 + 12345) % 2147483648;
    return Math.floor((a / 2147483648) * 256);
  });
};
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });


function pairFakeEngine() {
  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  const propose = vi.fn();
  transport.worker = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string) => ({
      version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
      assignment: { assignmentId, blocked: false, heldMicros: 0, unconfirmedMicros: 0, settledMicros: 0, remainingMicros: 1_000_000,
        remainingModelMicros: 1_000_000, remainingImageMicros: 0 },
    })),
    propose,
    cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  return { consent: askSetEngineConsentKey(setup, status), propose };
}

/** Photo 2 (a busy scene) is sent to the engine, then skipped out of its queue. */
async function skippedQueuedPhoto() {
  storage.composite = id => (id.endsWith('2') ? noise(7) : greyOf(160));
  const actions = { generalImage: { capture: vi.fn(async () => null), publish: vi.fn() } } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined));
  await settle();
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'ready', subjectReview: 'scene-photo' });
  const engine = pairFakeEngine();
  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });
  act(() => hook.result.current.toggleSkipTile('photo-2'));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true, note: COPY.noteSkippedManual });
  return { hook, engine };
}
type Hook = Awaited<ReturnType<typeof skippedQueuedPhoto>>['hook'];
const worker = () => transport.worker as { status: ReturnType<typeof vi.fn>; spendLedger: ReturnType<typeof vi.fn> };

async function send(hook: Hook, text: string) {
  const sent: string[] = [];
  await act(async () => { await hook.result.current.handleFollowUp(text, () => (reply: string) => { sent.push(reply); }); });
  await settle();
  return sent;
}

it('r14 finding 1: control, a skipped queued photo is not sent by the next Run', async () => {
  const { hook, engine } = await skippedQueuedPhoto();
  await act(() => hook.result.current.startEngine(engine.consent));
  await settle();
  expect(worker().status).not.toHaveBeenCalled();
  expect(worker().spendLedger).not.toHaveBeenCalled();
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true });
});

it('r14 finding 1: words given by number never put a skipped queued photo back in the paid engine queue', async () => {
  const { hook, engine } = await skippedQueuedPhoto();
  const sent = await send(hook, 'make #2 warmer');
  expect(sent).toEqual([COPY.replySkippedForEngine([2])]);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true, note: COPY.noteSkippedManual });
  await act(() => hook.result.current.startEngine(engine.consent));
  await settle();
  expect(worker().status).not.toHaveBeenCalled();
  expect(worker().spendLedger).not.toHaveBeenCalled();
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: true });
});

it('r14 finding 1: a typed include puts the skipped queued photo back in the engine queue and says so', async () => {
  const { hook } = await skippedQueuedPhoto();
  const sent = await send(hook, 'include #2');
  expect(sent).toEqual([COPY.replyRequeuedTiles([2])]);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false, note: COPY.noteWaitingForEngine });
  expect(hook.result.current.view.engineStarted).toBe(false);
});

it('r14 finding 1: a click include puts it back in the engine queue the same way', async () => {
  const { hook } = await skippedQueuedPhoto();
  act(() => hook.result.current.toggleSkipTile('photo-2'));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false, note: COPY.noteWaitingForEngine });
  expect(hook.result.current.view.engineStarted).toBe(false);
});
