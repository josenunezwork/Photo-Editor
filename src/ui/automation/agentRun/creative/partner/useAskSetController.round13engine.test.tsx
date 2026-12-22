// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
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
import { useAskSetController } from './useAskSetController';

// Round 13 (orchestrator post-check r13, defect 2): a sibling the first Retry's tone settle measures into a ready
// photo (scene photo or product choice) goes through the one prepared-outcome path: its Retry flags are cleared and
// the set's blur check is applied, as the never-stopped run left it. An engine failure on it then offers the engine
// Retry, which queues it for the engine again. The engine worker is a fake; no paid call is made.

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
function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

/**
 * Photo 1 is a plain grey photo (no product isolated, pointable: choose the product; very soft), photo 2 a busy
 * scene. A white-background set; when `stop`, Stop lands during the cutout warm-up, before any photo is reached.
 */
async function sceneSet(stop: boolean) {
  const warm = gate();
  segmentation.warm = warm.opened;
  storage.composite = id => (id.endsWith('2') ? noise(7) : greyOf(160));
  // The engine cannot read the source, so the engine run fails on the photo before any model call.
  const actions = { generalImage: { capture: vi.fn(async () => null), publish: vi.fn() } } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  let preparation!: Promise<void>;
  act(() => {
    preparation = hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined);
  });
  await waitFor(() => expect(segmentation.warming).toBe(1));
  if (stop) act(() => hook.result.current.stop());
  segmentation.warm = null;
  warm.open();
  await act(() => preparation);
  await settle();
  return hook;
}
type Hook = Awaited<ReturnType<typeof sceneSet>>;
const tilesOf = (hook: Hook) => hook.result.current.view.tiles;
const outcomeView = (hook: Hook) => tilesOf(hook).map(t => [t.status, t.subjectReview, t.isBlurry, Boolean(t.prepRetry), t.note]);

async function retryLands(hook: Hook, tileId: string) {
  act(() => { expect(hook.result.current.retryTile(tileId)).toBe(true); });
  await waitFor(() => expect(tilesOf(hook).find(t => t.id === tileId)!.status).not.toMatch(/preparing|error/u));
  await settle();
}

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

/** Sends the scene photo to the engine, whose run fails on it, then presses its Retry. */
async function engineFailsThenRetry(hook: Hook) {
  const engine = pairFakeEngine();
  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });
  await act(() => hook.result.current.startEngine(engine.consent));
  await settle();
  const failed = tilesOf(hook)[1]!;
  act(() => { expect(hook.result.current.retryTile('photo-2')).toBe(true); });
  await settle();
  return { failed, after: tilesOf(hook)[1]!, propose: engine.propose };
}

it('r13 defect 2: a scene photo the first Retry\'s tone settle measured offers the engine Retry, which queues it for the engine again', async () => {
  const control = await sceneSet(false);
  const controlRun = await engineFailsThenRetry(control);
  control.unmount();
  expect(controlRun.after.status).toBe('needs-engine');

  const stopped = await sceneSet(true);
  expect(tilesOf(stopped).map(t => [t.status, t.prepRetry])).toEqual([['error', true], ['error', true]]);
  await retryLands(stopped, 'photo-1');
  // Round 15: the settle pass only measures (read only), so photo 2 still offers its own preparation Retry; that
  // Retry makes it the ready scene photo, with no preparation Retry left on it.
  expect(tilesOf(stopped)[1]).toMatchObject({ status: 'error', prepRetry: true });
  await retryLands(stopped, 'photo-2');
  expect(tilesOf(stopped)[1]).toMatchObject({ status: 'ready', subjectReview: 'scene-photo', prepRetry: false });
  const run = await engineFailsThenRetry(stopped);
  expect([run.failed.status, run.failed.engineRetry, run.failed.prepRetry]).toEqual(['error', true, false]);
  expect([run.after.status, run.after.note]).toEqual([controlRun.after.status, controlRun.after.note]);
  expect(run.propose).not.toHaveBeenCalled();
});

it.each([['photo-1'], ['photo-2']])('r13 defect 2 → r15: Stop during the warm-up, Retry %s then its sibling: both end as the never-stopped run (blur check, no Retry flag)', async first => {
  const control = await sceneSet(false);
  const expected = outcomeView(control);
  control.unmount();
  expect(expected.some(row => row[2] === true)).toBe(true);

  const stopped = await sceneSet(true);
  await retryLands(stopped, first);
  // Round 15: the settle pass measured the sibling without touching it; it keeps its own Retry.
  const sibling = first === 'photo-1' ? 'photo-2' : 'photo-1';
  expect(tilesOf(stopped).find(t => t.id === sibling)).toMatchObject({ status: 'error', prepRetry: true });
  await retryLands(stopped, sibling);
  expect(outcomeView(stopped)).toEqual(expected);
});
