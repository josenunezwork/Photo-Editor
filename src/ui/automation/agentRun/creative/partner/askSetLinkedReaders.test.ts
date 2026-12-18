// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskProjectSave } from './host/AskProjectSave';
import { ASK_PROJECT_SAVE_COPY as SAVE_COPY } from './host/askProjectSaveCopy';
import { openAskSetProjectPhoto, planMatchPhotoToOthers } from './askSetProject';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { useAskSetController } from './useAskSetController';

// desk-askreaders: Ask's five set-path reads of a linked original go through readLinkedFile with the prompting check
// (ensureReadPermission), and each keeps the outcome it gave before the move: a refused check maps to the site's own
// error, skip or false, and a failed open (NotFoundError, a non-DOMException) rejects with the original error.
// Every case runs the production entry with a fake handle and counts readLinkedFile and getFile (rule 12).

const seam = vi.hoisted(() => ({ calls: 0, worker: null as unknown, composites: new Map<string, Uint8Array>() }));
vi.mock('@/lib/library/linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls += 1; return real.readLinkedFile(...args); } };
});
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => seam.worker }));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
  refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
    refs.map(ref => ({ ...ref, thumbnail: null })),
}));
const saves = vi.hoisted(() => ({ assess: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(), assessProjectSnapshotCapacity: saves.assess }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: saves.save }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => ({ width: 20, height: 20, data: seam.composites.get(id) ?? new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

type Mode = 'granted' | 'denied' | 'missing' | 'broken';
const MODES: readonly Mode[] = ['granted', 'denied', 'missing', 'broken'];

/** A linked file handle. `after` switches the mode once the first file has been read (for checks that read twice). */
function fakeHandle(mode: Mode, after?: Mode) {
  const counts = { query: 0, request: 0, getFile: 0 };
  let current = after ? 'granted' as Mode : mode;
  const handle = {
    kind: 'file',
    name: 'Locker_2.jpg',
    queryPermission: async () => { counts.query += 1; return current === 'denied' ? 'prompt' : 'granted'; },
    requestPermission: async () => { counts.request += 1; return current === 'denied' ? 'denied' : 'granted'; },
    getFile: async () => {
      counts.getFile += 1;
      if (current === 'missing') throw new DOMException('gone', 'NotFoundError');
      if (current === 'broken') throw new TypeError('broken');
      const file = new File([new Uint8Array(16).fill(3)], 'Locker_2.jpg', { type: 'image/jpeg', lastModified: 7 });
      if (after) current = after;
      // jsdom's File has no arrayBuffer().
      return Object.assign(file, { arrayBuffer: async () => new Uint8Array(16).fill(3).buffer });
    },
  } as unknown as FileSystemFileHandle;
  return { handle, counts };
}

function describeError(error: unknown): string {
  if (error instanceof DOMException) return `dom:${error.name}`;
  if (error instanceof Error) return `${error.constructor.name}:${error.message}`;
  return String(error);
}
async function observe(run: () => Promise<unknown>): Promise<string> {
  try { return `ok ${JSON.stringify(await run())}`; } catch (error) { return `throws ${describeError(error)}`; }
}

/** A product-like photo: a near-solid colour with a small wobble, as in askSetProject.test.ts. */
function texturedPhoto(r: number, g: number, b: number): Uint8Array {
  const data = new Uint8Array(20 * 20 * 4);
  for (let i = 0; i < 20 * 20; i += 1) {
    const wobble = ((i * 5) % 9) - 4;
    data.set([r + wobble, g + wobble, b + wobble, 255], i * 4);
  }
  return data;
}

const photo = (id: string, title: string, source: LibraryDocumentRef['source']): LibraryDocumentRef =>
  ({ id, title, width: 20, height: 20, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source });
const linkedProject = (handle: FileSystemFileHandle): LibraryProject => ({ id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: [photo('ref-1', 'Locker_1.jpg', { kind: 'snapshot', tileDocumentId: 'tile-1' }), photo('ref-2', 'Locker_2.jpg', { kind: 'handle', handle })] });

beforeEach(() => {
  seam.calls = 0;
  seam.composites.clear();
  vi.clearAllMocks();
  clearProjectDocumentLinks();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null, dirty: false, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 20, height: 20, close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(1600).fill(160) }) } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  generalImageSessionSetup.clear();
  cleanup();
  clearProjectDocumentLinks();
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('askSetProject openAskSetProjectPhoto', () => {
  const expected: Record<Mode, { outcome: string; opened: number; getFile: number }> = {
    granted: { outcome: `throws Error:${ASK_SET_COPY.capacity}`, opened: 1, getFile: 1 },
    denied: { outcome: `throws Error:${ASK_SET_COPY.loadFailed}`, opened: 0, getFile: 0 },
    missing: { outcome: 'throws dom:NotFoundError', opened: 0, getFile: 1 },
    broken: { outcome: 'throws TypeError:broken', opened: 0, getFile: 1 },
  };
  it.each(MODES)('%s: same outcome as before, one read through the seam', async mode => {
    const { handle, counts } = fakeHandle(mode);
    const project = linkedProject(handle);
    useLibraryStore.setState({ projects: [project] });
    const openFileByMode = vi.fn(async () => ({ opened: false }));
    const outcome = await observe(() => openAskSetProjectPhoto(project, 'ref-2', { openFileByMode } as unknown as CanvasActions));
    expect({ outcome, opened: openFileByMode.mock.calls.length, getFile: counts.getFile }).toEqual(expected[mode]);
    if (mode === 'granted') expect(openFileByMode).toHaveBeenCalledWith(expect.any(File), 'open', { preserveHubOnOpen: true }, handle);
    expect(seam.calls).toBe(1);
  });
});

describe('askSetProject planMatchPhotoToOthers peer read', () => {
  // A peer that cannot be read is skipped; only a readable one is decoded and measured.
  const expected: Record<Mode, { status: string; decoded: number; getFile: number }> = {
    granted: { status: 'ready', decoded: 1, getFile: 1 },
    denied: { status: 'no-peers', decoded: 0, getFile: 0 },
    missing: { status: 'no-peers', decoded: 0, getFile: 1 },
    broken: { status: 'no-peers', decoded: 0, getFile: 1 },
  };
  it.each(MODES)('%s: same plan as before, one read through the seam', async mode => {
    const { handle, counts } = fakeHandle(mode);
    useLibraryStore.setState({ projects: [linkedProject(handle)] });
    const doc = createBlankDocument(20, 20, 'Locker_1.jpg');
    rememberProjectDocumentLink(doc.id, { projectId: 'project', refId: 'ref-1' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(texturedPhoto(170, 173, 176)) }) } as unknown as CanvasRenderingContext2D);
    const actions = { sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: texturedPhoto(116, 114, 112) })) } as unknown as CanvasActions;
    const plan = await planMatchPhotoToOthers(doc, actions);
    const decoded = vi.mocked(createImageBitmap).mock.calls.length;
    expect({ status: plan.status, decoded, getFile: counts.getFile }).toEqual(expected[mode]);
    expect(seam.calls).toBe(1);
  });
});

describe('AskProjectSave Save & Next opening a linked next photo', () => {
  // Every way the next photo fails to open shows the same "could not be opened" line.
  const expected: Record<Mode, { failedLine: boolean; opened: number; getFile: number }> = {
    granted: { failedLine: true, opened: 1, getFile: 1 },
    denied: { failedLine: true, opened: 0, getFile: 0 },
    missing: { failedLine: true, opened: 0, getFile: 1 },
    broken: { failedLine: true, opened: 0, getFile: 1 },
  };
  it.each(MODES)('%s: same result as before, one read through the seam', async mode => {
    const { handle, counts } = fakeHandle(mode);
    const project = linkedProject(handle);
    const document = createBlankDocument(20, 20, 'Locker_1.jpg');
    saves.assess.mockResolvedValue({ decision: 'save-requested' });
    saves.save.mockResolvedValue(project.documents[0]);
    useEditorStore.setState({ document, dirty: true, hubOpen: false });
    useLibraryStore.setState({ projects: [project] });
    rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'ref-1' });
    const openFileByMode = vi.fn(async () => ({ opened: false }));
    const actions = { openFileByMode, openLibrarySnapshotInTab: vi.fn(), switchDocumentTab: vi.fn() } as unknown as CanvasActions;
    render(createElement(AskProjectSave, { actions, active: true }));
    fireEvent.click(screen.getByRole('button', { name: SAVE_COPY.saveAndNext }));
    await screen.findByText(SAVE_COPY.nextNotOpened('Locker_2.jpg'));
    expect({ failedLine: true, opened: openFileByMode.mock.calls.length, getFile: counts.getFile }).toEqual(expected[mode]);
    if (mode === 'granted') expect(openFileByMode).toHaveBeenCalledWith(expect.any(File), 'open', undefined, handle);
    expect(seam.calls).toBe(1);
  });
});

const setRequest = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 1 })!;
const oneLinkedPhoto = (handle: FileSystemFileHandle): LibraryProject => ({ id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: [photo('photo-1', 'Photo 1', { kind: 'handle', handle })] });

describe('useAskSetController resolveLiveTileSource (set preparation)', () => {
  const expected: Record<Mode, { status: string; note: string; visited: number; getFile: number }> = {
    granted: { status: 'ready', note: 'warmer', visited: 0, getFile: 1 },
    denied: { status: 'error', note: ASK_SET_COPY.previewFailed, visited: 0, getFile: 0 },
    missing: { status: 'error', note: ASK_SET_COPY.previewFailed, visited: 0, getFile: 1 },
    broken: { status: 'error', note: ASK_SET_COPY.previewFailed, visited: 0, getFile: 1 },
  };
  it.each(MODES)('%s: same tile as before, one read through the seam', async mode => {
    const { handle, counts } = fakeHandle(mode);
    useLibraryStore.setState({ projects: [oneLinkedPhoto(handle)], hubProjectId: 'project' });
    rememberProjectPhotoSelection('project', []);
    const visit = vi.fn();
    const actions = { applyAskSetFullSize: vi.fn(), withTransientImageDocument: visit, withTransientLibrarySnapshotDocument: vi.fn() } as unknown as CanvasActions;
    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(setRequest('make all photos warmer')));
    const tile = result.current.view.tiles[0]!;
    expect({ status: tile.status, note: tile.note, visited: visit.mock.calls.length, getFile: counts.getFile }).toEqual(expected[mode]);
    expect(seam.calls).toBe(1);
  });
});

function pairFakeEngine() {
  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
    provider: 'openai', model: 'model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
    modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
    generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    imageService: null,
  };
  seam.worker = {
    status: vi.fn(async () => status),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string) => ({
      version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
      assignment: { assignmentId, blocked: false, heldMicros: 0, unconfirmedMicros: 0, settledMicros: 0, remainingMicros: 1_000_000,
        remainingModelMicros: 1_000_000, remainingImageMicros: 0 },
    })),
    propose: vi.fn(),
    cancel: vi.fn(async () => undefined),
  } as unknown as GeneralImageWorkerPort;
  const setup = { pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(status);
  return askSetEngineConsentKey(setup, status);
}

describe('useAskSetController sourceCurrent (engine Run re-check before capture)', () => {
  // The Run reads the photo once to fingerprint it (resolveLiveTileSource), then re-checks it (sourceCurrent) before
  // the visit; `fakeHandle(mode, ...)` lets the first read succeed and gives the re-check the mode under test.
  const expected: Record<Mode, { status: string; note: string; visited: number; getFile: number }> = {
    // Granted reaches the visit; the fake canvas then captures nothing, so the photo still ends unreadable.
    granted: { status: 'error', note: COPY.noteEngineSourceUnreadable, visited: 1, getFile: 2 },
    denied: { status: 'error', note: COPY.noteEngineSourceUnreadable, visited: 0, getFile: 1 },
    missing: { status: 'error', note: COPY.noteEngineSourceUnreadable, visited: 0, getFile: 2 },
    broken: { status: 'error', note: COPY.noteEngineSourceUnreadable, visited: 0, getFile: 2 },
  };
  it.each(MODES)('%s: same tile as before, the re-check reads through the seam once', async mode => {
    const { handle, counts } = fakeHandle('granted');
    const project = oneLinkedPhoto(handle);
    useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
    rememberProjectPhotoSelection('project', []);
    const visit = vi.fn(async () => null);
    const actions = { generalImage: { capture: vi.fn(async () => null), publish: vi.fn() }, withTransientImageDocument: visit,
      withTransientLibrarySnapshotDocument: vi.fn() } as unknown as CanvasActions;
    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(setRequest('replace the background with a beach')));
    expect(result.current.view.tiles[0]?.status).toBe('needs-engine');
    // From here: the Run's first read is granted, the re-check sees `mode`.
    const run = fakeHandle(mode, mode);
    Object.assign(handle, { queryPermission: run.handle.queryPermission, requestPermission: run.handle.requestPermission, getFile: run.handle.getFile });
    const before = { seam: seam.calls, getFile: counts.getFile };
    const consent = pairFakeEngine();
    await act(() => result.current.startEngine(consent));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    const tile = result.current.view.tiles[0]!;
    const row = { status: tile.status, note: tile.note, visited: visit.mock.calls.length, getFile: run.counts.getFile };
    expect(row).toEqual(expected[mode]);
    expect(before).toEqual({ seam: 0, getFile: 0 });
    // Run's fingerprint read + the re-check: two reads, each through the seam once.
    expect(seam.calls).toBe(2);
  });
});
