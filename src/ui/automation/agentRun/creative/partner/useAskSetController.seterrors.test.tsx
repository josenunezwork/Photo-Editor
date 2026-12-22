// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | ((source: { width: number; height: number; hint?: { point?: { x: number; y: number } | null } }) => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (source: { width: number; height: number }, _signal: unknown, _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void; onPersonMatte?: (matte: Uint8Array | null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    // The selfie model's person matte, when asked: all background (the face is print on the clicked product).
    options.onPersonMatte?.(new Uint8Array(source.width * source.height));
    return segmentation.cutout?.(source) ?? null;
  },
}));
const storage = vi.hoisted(() => ({ composite: null as null | ((id: string) => Uint8Array) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async (id: string) => ({
    width: 20, height: 20, data: storage.composite?.(id) ?? new Uint8Array(1600).fill(160),
  }),
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: vi.fn(),
}) }));
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) };
const FACE: FaceConfidenceGridV1 = { grid: Float32Array.from({ length: 256 * 256 }, (_, i) => {
    // A face printed in the middle of the product: a weak face the selfie model calls background (no person).
    const x = (i % 256 + 0.5) / 256, y = (Math.floor(i / 256) + 0.5) / 256;
    return x >= 0.4 && x < 0.6 && y >= 0.4 && y < 0.6 ? 1 : 0;
  }), portraitEvidence: false,
  preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
    padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };

beforeEach(() => {
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { next += 1; return `blob:preview-${next}`; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function compile(text: string, hasOpenDocument = false, availableSetCount = 3) {
  const intent = readAskSetRequest(text, { hasOpenDocument, availableSetCount });
  if (!intent) throw new Error('Expected set request');
  return intent;
}

/** A dark product on a plain light backdrop: pointing can pick it. */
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

it('lets the person choose a product wrongly flagged as a person, and their click overrides the flag', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  segmentation.face = FACE;
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  const { result } = renderHook(() => useAskSetController({ actions: { applyAskSetFullSize: vi.fn() } as unknown as CanvasActions }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  const before = result.current.view.tiles[1]!;
  expect(before).toMatchObject({ skipped: false, checked: false, afterUrl: null, subjectReview: 'choose-product',
    pointRepairable: true, matteConfidence: 'low', hasFace: true, note: COPY.noteChooseProductFace });

  // The whole-photo face flag is still raised on the guided cut; the click on the product decides.
  await act(() => result.current.fixTileAtPoint(before.id, { x: 0.5, y: 0.5 }));
  const after = result.current.view.tiles[1]!;
  expect(after).toMatchObject({ status: 'ready', matteConfidence: 'high', checked: true, productChosen: true,
    subjectReview: null, hasFace: false, busyAction: null });
  expect(after.afterUrl).toBeTruthy();
  // The photos nobody pointed at still wait for a choice.
  expect(result.current.view.tiles[0]).toMatchObject({ subjectReview: 'choose-product', checked: false, afterUrl: null });
});

it('says why each photo shows no product: a person or pet, or a finder that is not on this device yet', async () => {
  const analysis = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20, rgba: productOnPlainBackdrop().rgba });
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analysis!, plainBackdrop: false });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  segmentation.face = FACE;
  await act(() => result.current.startSetDraft(compile('put every photo on white')));
  expect(result.current.view.tiles[0]).toMatchObject({ subjectReview: 'scene-photo', note: COPY.noteScenePerson });
  segmentation.face = null;
  segmentation.cutout = () => { throw modelStartError('offline', 'no network'); };
  await act(() => result.current.startSetDraft(compile('put every photo on white')));
  expect(result.current.view.tiles[0]).toMatchObject({ subjectReview: 'scene-photo', note: COPY.noteFinderOffline });
});

it('shows "Choose the Product" only where pointing works and offers the engine elsewhere', async () => {
  const analysis = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20,
    rgba: productOnPlainBackdrop().rgba });
  if (!analysis) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analysis, plainBackdrop: false });
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  for (const tile of result.current.view.tiles) {
    expect(tile).toMatchObject({ subjectReview: 'scene-photo', pointRepairable: false, checked: false, note: COPY.noteScenePhoto });
  }
  const sent = result.current.view.tiles[0]!;
  act(() => { expect(result.current.sendTileToEngine(sent.id)).toBe(true); });
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'needs-engine', subjectReview: null, skipped: false,
    checked: false, afterUrl: null, note: COPY.noteWaitingForEngine });
  expect(result.current.view.engineStarted).toBe(false);
  // A queued photo is not sent twice, and photos pointing could fix are not sendable.
  act(() => { expect(result.current.sendTileToEngine(sent.id)).toBe(false); });
});

it('names the cause of an engine error, lets Skip work, and retries only that photo', async () => {
  const first = createBlankDocument(1, 1, 'First');
  const second = createBlankDocument(1, 1, 'Second');
  useEditorStore.getState().setDocument(first);
  const firstSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(second);
  const secondSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(first);
  useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [
    { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession },
    { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Second', session: secondSession },
  ] });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null };
  const propose = vi.fn();
  transport.worker = {
    status: vi.fn(async () => status), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose, cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  // The photo cannot be read for the engine: capture yields nothing.
  const capture = vi.fn(async () => null);
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: { capture, publish: vi.fn() },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().setDocument(id === 'tab-1' ? first : second);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('replace the background in all open photos with a beach', true, 2)));
  expect(result.current.view.tiles.map(tile => tile.status)).toEqual(['needs-engine', 'needs-engine']);
  const consent = askSetEngineConsentKey(setup, status);

  await act(() => result.current.startEngine(consent));
  expect(capture).toHaveBeenCalledTimes(2);
  expect(propose).not.toHaveBeenCalled();
  for (const tile of result.current.view.tiles) {
    expect(tile).toMatchObject({ status: 'error', engineRetry: true, checked: false, note: COPY.noteEngineSourceUnreadable });
  }

  const [a, b] = result.current.view.tiles as [typeof result.current.view.tiles[0], typeof result.current.view.tiles[0]];
  act(() => result.current.toggleSkipTile(b.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true, checked: false, note: COPY.noteSkippedManual });
  act(() => result.current.toggleSkipTile(b.id));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: false, checked: false, note: COPY.noteEngineSourceUnreadable });

  act(() => { expect(result.current.retryTile(a.id)).toBe(true); });
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'needs-engine', engineRetry: false, note: COPY.noteWaitingForEngine });
  expect(result.current.view.tiles[1]?.status).toBe('error');
  expect(result.current.view.engineStarted).toBe(false);
  // Retry only queues the photo; nothing is sent until the person runs the engine again.
  expect(capture).toHaveBeenCalledTimes(2);

  await act(() => result.current.startEngine(consent));
  expect(capture).toHaveBeenCalledTimes(3);
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'error', engineRetry: true, note: COPY.noteEngineSourceUnreadable });
});
