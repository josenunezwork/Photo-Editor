// @vitest-environment jsdom
// Round 15: agy Carbon review 2 of 3460c5eba244 (Appendix A, kept as written).
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

vi.mock('@/lib/platform/fsAccess', () => ({
  ensureReadPermission: async () => true,
  askReadPermission: async () => 'granted',
}));

vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async (bytes: Uint8Array) => ({
    width: 20,
    height: 20,
    data: bytes.length === 1600 ? bytes : new Uint8Array(1600).fill(160),
  }),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (
    _source: unknown,
    _signal: unknown,
    _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void; onPersonMatte?: (matte: Uint8Array | null) => void },
  ) => {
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
      return {
        width: 20,
        height: 20,
        data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160),
      };
    },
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

const workerStatus: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready',
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  generativeReview: {
    version: 'general-image-generative-review-v1',
    executionRevision: 'direct-expert-generative-review-v1',
    ready: true,
  },
  imageService: null,
};

beforeEach(() => {
  transport.worker = null;
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  storage.calls.clear();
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

const FACE: FaceConfidenceGridV1 = {
  grid: Float32Array.from({ length: 256 * 256 }, (_, i) => {
    // A face printed in the middle of the product: a weak face the selfie model calls background (no person).
    const x = (i % 256 + 0.5) / 256, y = (Math.floor(i / 256) + 0.5) / 256;
    return x >= 0.4 && x < 0.6 && y >= 0.4 && y < 0.6 ? 1 : 0;
  }),
  portraitEvidence: false,
  preprocess: {
    kind: 'rgba8-aspect-fit-letterbox-256-v1',
    sourceWidth: 20,
    sourceHeight: 20,
    padLeft: 0,
    padTop: 0,
    resizedWidth: 256,
    resizedHeight: 256,
  },
};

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

async function send(hook: ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>, text: string) {
  const sent: string[] = [];
  await act(async () => {
    await hook.result.current.handleFollowUp(text, () => (reply: string) => {
      sent.push(reply);
    });
  });
  await settle();
  return sent;
}

// ── Finding 1 (useAskSetController.ts:1774-1779): point-fix Retry faceOverridden ──

it('Finding 1a (point-fix Retry faceOverridden when cutout misses permanently bricks fixTileAtPoint): forcing hasFace=false before pointLanded corrupts tile.hasFace on fallback to choose-product so clicking the product can never fix it again', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  segmentation.face = FACE;
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });

  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 2)));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', subjectReview: 'choose-product', hasFace: true });

  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, matteConfidence: 'high' });

  // Follow-up render fails, sending photo-1 to error with prepRetry.
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let failRender = true;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) =>
    failRender ? null : realRender(payload, signal),
  );
  await send(hook, 'make #1 brighter');
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failRender = false;

  // On Retry, cutout transiently misses (returns null while FACE is still detected), so pointLanded is false.
  segmentation.cutout = () => null;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ subjectReview: 'choose-product', pointRepairable: true });

  // Cutout runtime recovers; user clicks the product again as prompted by "Choose the product".
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));

  expect(hook.result.current.view.tiles[0]).toMatchObject({
    productChosen: true,
    matteConfidence: 'high',
    subjectReview: null,
  });
});

function makeFakeFile(rgba: Uint8Array, lastModified: number): File {
  return {
    name: 'item.png',
    type: 'image/png',
    size: rgba.byteLength,
    lastModified,
    webkitRelativePath: '',
    arrayBuffer: async () => rgba.slice().buffer,
  } as unknown as File;
}

it('Finding 1b (NO-DELETE: point-fix Retry faceOverridden reuses stale face override on a replaced folder handle photo): replacing the linked file on disk with a studio portrait still suppresses hasFace on Retry, auto-checks the portrait, and Keep All overwrites it via saveProjectEdit', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  // Different studio photo on disk (brighter subject, new lastModified -> distinct sourceStamp) with FACE detected:
  const newStudioPortrait = rgba.slice();
  for (let i = 0; i < newStudioPortrait.length; i += 4) {
    if (newStudioPortrait[i] === 48) {
      newStudioPortrait[i] = 180;
      newStudioPortrait[i + 1] = 140;
      newStudioPortrait[i + 2] = 120;
    }
  }
  let currentFile = makeFakeFile(rgba, 100);
  const handle = {
    kind: 'file',
    name: 'item.png',
    getFile: async () => currentFile,
  } as unknown as FileSystemFileHandle;

  useLibraryStore.setState({
    hubProjectId: 'project',
    projects: [{
      id: 'project',
      name: 'Photos',
      createdAt: 1,
      updatedAt: 1,
      documents: [{
        id: 'photo-1',
        title: 'Photo 1',
        width: 4000,
        height: 3000,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        source: { kind: 'handle', handle },
      }],
    }],
  });

  segmentation.face = FACE;
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  const saveSpy = vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projId, ref) => ref);
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientImageDocument: vi.fn(async (_file: unknown, cb: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      const doc = createBlankDocument(20, 20, 'Transient');
      useEditorStore.setState({ document: doc });
      return cb({ documentId: doc.id, assertActive: () => undefined });
    }),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 1)));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', subjectReview: 'choose-product', hasFace: true });

  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, checked: true });

  // Follow-up render fails -> error + prepRetry.
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let failRender = true;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) =>
    failRender ? null : realRender(payload, signal),
  );
  await send(hook, 'make #1 brighter');
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failRender = false;

  // Before Retry, the file on disk is replaced with a real portrait (different bytes & lastModified -> new sourceStamp!).
  currentFile = makeFakeFile(newStudioPortrait, 200);

  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));

  // A brand-new photo with FACE under "put every product on white" was NEVER clicked by the user: it must require product choice (checked: false, 0 saves), never auto-checked & overwritten by Keep All!
  await act(() => hook.result.current.keepAll());
  expect({
    hasFace: hook.result.current.view.tiles[0]!.hasFace,
    productChosen: hook.result.current.view.tiles[0]!.productChosen,
    checked: hook.result.current.view.tiles[0]!.checked,
    saveCalls: saveSpy.mock.calls.length,
  }).toEqual({
    hasFace: true,
    productChosen: false,
    checked: false,
    saveCalls: 0,
  });
});

// ── Finding 2 (useAskSetController.ts:3402-3430, 4119-4135): unskipTiles & waitsSkipped on engineRetry / engineDraft / scene-photo ──

it('Finding 2a (UNDO-ROUNDTRIP: numbered words on a skipped failed engine photo un-skip #2 and log dead words while replying "no changes", and "undo that" sends zero reply without restoring skipped: true)', async () => {
  storage.composite = id => (id.endsWith('2') ? noise(7) : greyOf(160));
  const actions = {
    generalImage: {
      capture: vi.fn(async () => { throw new Error('capture failed'); }),
      publish: vi.fn(),
    },
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined));
  await settle();
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'ready', subjectReview: 'scene-photo' });

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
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

  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  await settle();
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', engineRetry: true });

  await send(hook, 'skip #2');
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', engineRetry: true, skipped: true });

  const adjustReplies = await send(hook, 'make #2 warmer');
  const skippedAfterWords = hook.result.current.view.tiles[1]!.skipped;
  const undoReplies = await send(hook, 'undo that');
  const skippedAfterUndo = hook.result.current.view.tiles[1]!.skipped;

  // Words could not apply to a skipped failed engine photo: it must stay skipped (or undo must restore skipped: true with a reply, never zero reply).
  expect({
    skippedAfterWords,
    skippedAfterUndo,
    hasUndoReply: undoReplies.length > 0,
    adjustReplies,
  }).toEqual({
    skippedAfterWords: true,
    skippedAfterUndo: true,
    hasUndoReply: true,
    adjustReplies,
  });
});

it('Finding 2b (unskipTiles clobbers a ready engine draft summary note with "Preparing preview…" when skipped and re-included via toggleSkipTile or toggleChecked)', async () => {
  const doc = createBlankDocument(1, 1, 'Photo 1');
  const actions = {
    generalImage: {
      capture: vi.fn(async () => ({
        binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
        sourceKey: null,
        asset: { id: 'source', name: 'Photo 1', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
      })),
      publish: vi.fn(),
    },
    withTransientLibrarySnapshotDocument: vi.fn(async (_src: unknown, cb: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      useEditorStore.setState({ document: doc });
      return cb({ documentId: doc.id, assertActive: () => undefined });
    }),
  } as unknown as CanvasActions;

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  transport.worker = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [], assignment: null })),
    propose: vi.fn(async req => {
      if (req.layerProgram?.mode === 'review') {
        return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Replaced background cleanly.' });
      }
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Replaced background cleanly.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Replaced background cleanly.',
      });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Replaced background cleanly.', measurements: {} },
    })),
    cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  useLibraryStore.setState({ projects: [makeProject(1)], hubProjectId: 'project' });
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('replace the background in every photo with a beach', 1), undefined, () => undefined));
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.afterUrl).toBeTruthy());
  const readyTile = hook.result.current.view.tiles[0]!;
  act(() => hook.result.current.markEnginePreviewPresented('photo-1', readyTile.afterUrl!, readyTile.enginePreviewCandidateId!));
  expect(hook.result.current.view.tiles[0]!.status).toBe('ready');
  const landedNote = hook.result.current.view.tiles[0]!.note;
  expect(landedNote).not.toBe(COPY.notePreparing);

  // Skip the ready engine draft, then tick it back in via toggleChecked (routes through unskipTiles).
  act(() => hook.result.current.toggleSkipTile('photo-1'));
  expect(hook.result.current.view.tiles[0]!.skipped).toBe(true);
  act(() => hook.result.current.toggleChecked('photo-1', true));

  expect(hook.result.current.view.tiles[0]!.skipped).toBe(false);
  expect(hook.result.current.view.tiles[0]!.note).not.toBe(COPY.notePreparing);
});

// ── Finding 3 (useAskSetController.ts:4080-4086): unfixed Round 1 Finding 2 on Round 14's hybrid engine set ──

it('Finding 3a (unfixed Round 1 Finding 2, UNDO-ROUNDTRIP): on Round 14 hybrid engine set (#1 ready draft, #2 needs-engine), whole-set words -> skip #1 -> "undo that" matches unskipped #2, silently strips skipped #1 words, and sends zero reply', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = id => (id.endsWith('2') ? noise(7) : rgba.slice());
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  const actions = { generalImage: { capture: vi.fn(async () => null), publish: vi.fn() } } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined));
  await settle();

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'needs-engine', skipped: false });

  const baseWarmth1 = hook.result.current.view.tiles[0]!.warmthScore;
  await send(hook, 'make them all warmer');
  const warm1 = hook.result.current.view.tiles[0]!.warmthScore;
  expect(warm1).toBeGreaterThan(baseWarmth1);

  await send(hook, 'skip #1');
  const undoReply = await send(hook, 'undo that');
  await send(hook, 'include #1');

  expect({
    undoReply,
    warmthAfterInclude: hook.result.current.view.tiles[0]!.warmthScore,
  }).toEqual({
    undoReply: [COPY.replyNothingToUndo],
    warmthAfterInclude: warm1,
  });
});

it('Finding 3b (unfixed Round 1 Finding 2, UNDO-ROUNDTRIP): on Round 14 hybrid engine set (#1 ready draft, #2 needs-engine), "make #1 warmer" -> "make them all darker" -> "undo #1" leaves phantom live entry on #2 so "undo that" fails to undo #1 warmer and sends zero reply', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = id => (id.endsWith('2') ? noise(7) : rgba.slice());
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  const actions = { generalImage: { capture: vi.fn(async () => null), publish: vi.fn() } } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined));
  await settle();

  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  act(() => { expect(hook.result.current.sendTileToEngine('photo-2')).toBe(true); });

  const baseWarmth1 = hook.result.current.view.tiles[0]!.warmthScore;
  await send(hook, 'make #1 warmer');
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(baseWarmth1);
  await send(hook, 'make them all darker');
  await send(hook, 'undo #1');

  const undoReply = await send(hook, 'undo that');
  expect(undoReply.length).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(baseWarmth1);
});
