// @vitest-environment jsdom
// The driver against Ask's real set controller, not a made port: the controller decides what startEngine sends, when
// a draft lands and when its picture arrives. A made worker answers; nothing leaves the test and nothing is spent.
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { act, cleanup, fireEvent, render, renderHook, within } from '@testing-library/react';
import { passSwapHold } from '@/test/passSwapHold';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import * as pixels from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askProjectRepeatFix } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { askSetEngineConsentKey } from '@/ui/automation/agentRun/creative/partner/askSetEngineConsent';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import { useAskSetController } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import { AskSetTileCorrection, AskSetTileCorrections } from './GroupEngineCard';
import { useGroupEngineRun } from './useGroupEngineRun';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

/** The pixels of one saved version of a photo: each version another grey, so the picture on screen says which one it is. */
const saved = vi.hoisted(() => (tileDocumentId: string) =>
  ({ width: 20, height: 20, data: new Uint8Array(1600).fill(100 + 20 * Number(tileDocumentId.replace('tile-', ''))) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (tileDocumentId: string) => saved(tileDocumentId),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

/** The next set's first read of the library; while one is held here, the set before it stays on screen. */
const library = vi.hoisted(() => ({ held: null as Promise<void> | null }));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
  refsWithLibraryThumbnailDataUrls: async (refs: unknown) => { const { held } = library; library.held = null; await held; return refs; },
}));

vi.mock('@/lib/shell/projectHub', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/shell/projectHub')>(),
  openProjectHub: () => undefined,
}));

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => transport.worker,
}));

// The kept photo and three held for the same reason: the group is photos 2 to 4.
const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 4 }, (_, i) => ({
    id: `photo-${(i + 1).toString()}`, title: `Photo ${(i + 1).toString()}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${(i + 1).toString()}` },
  })),
};
const GROUP = ['photo-2', 'photo-3', 'photo-4'];

const workerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: {
    version: 'general-image-generative-review-v1' as const,
    executionRevision: 'direct-expert-generative-review-v1' as const,
    ready: true,
  },
  imageService: null,
};

const setup = {
  pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete' as const,
  allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
};

/**
 * What left the set: the photos captured for the engine, the assignment each plan request ran under, and each plan
 * request's photo, task, words and corrections. `hold` keeps the next plan request out until it is stopped.
 */
interface Seen {
  readonly photos: string[];
  readonly assignments: (string | null)[];
  readonly plans: { readonly photo: string; readonly task: string; readonly goal: string; readonly directions: readonly string[] }[];
  hold: boolean;
  /** The next correction turns answer with something the engine cannot use, so they give no new draft. */
  broken: boolean;
  /** The next plan requests are lost on the way back. */
  lost: boolean;
  /** What the worker's record says is left of the spending limit; null while it has no record. */
  left: number | null;
}
const nothingSeen = (): Seen => ({ photos: [], assignments: [], plans: [], hold: false, broken: false, lost: false, left: null });

function madeWorker(seen: Seen): GeneralImageWorkerPort {
  return {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async (assignmentId: string | null) => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, unconfirmed: [],
      assignment: seen.left === null || assignmentId === null ? null : { assignmentId, allowanceMicros: 1_000_000, settledMicros: 1_000_000 - seen.left, heldMicros: 0,
        unconfirmedMicros: 0, remainingMicros: seen.left, remainingModelMicros: seen.left, remainingImageMicros: 0, calls: [] } })),
    propose: vi.fn(async (request, signal) => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      seen.assignments.push(request.assignmentId ?? null);
      seen.plans.push({ photo: request.assets[0]!.name, task: request.taskId, goal: request.goal, directions: request.userDirections });
      if (seen.lost) throw new TypeError('network');
      if (seen.hold) await new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new DOMException('Stopped', 'AbortError')); }); });
      // Each correction asks for more, so its round gives another picture.
      const brighter = { id: 'l-1', kind: 'adjust' as const, where: { part: 'whole-photo' as const },
        node: { type: 'exposure' as const, params: { exposure: 0.2 + request.userDirections.length }, opacity: 1 } };
      const intent = [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }];
      return generalImageTestTurn(request, request.layerProgram?.mode === 'diff' && !seen.broken
        ? { kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], upsertPre: [brighter], upsertPost: [], reframe: null, keepReframe: true, summary: 'Adjust.' }
        : { kind: 'layer-program-plan', intent, queries: [], pre: [brighter], reframe: null, post: [], summary: 'Adjust.' });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
}

function madeActions(seen: Seen): CanvasActions {
  const docs = project.documents.map(ref => createBlankDocument(1, 1, ref.title));
  type Visit = (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>;
  const open = async (doc: Document, visit: Visit) => {
    const editor = useEditorStore.getState();
    const previous = editor.captureDocumentSession();
    editor.setDocument(doc);
    try { return await visit({ documentId: doc.id, assertActive: () => {} }); } finally {
      if (previous) editor.restoreDocumentSession(previous); else editor.setDocument(null);
    }
  };
  return {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn((source: { tileDocumentId: string }, visit: Visit) => open(docs[Number(source.tileDocumentId.replace('tile-', '')) - 1]!, visit)),
    withTransientImageDocument: vi.fn((file: File, visit: Visit) => open(docs.find(doc => doc.name === file.name)!, visit)),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        seen.photos.push(doc.name);
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(),
    },
  } as unknown as CanvasActions;
}

const COST: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'openai / model', sharePreviews: true, imageServiceEnabled: false, consentKey: askSetEngineConsentKey(setup, workerStatus),
};
/** What the review says about money and the connection, following what the person has confirmed as the app's own does. */
function useConfirmedCost(): AskSetEngineCostSummary {
  const now = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get)!;
  return { ...COST, spendingLimitMicros: now.maxModelCostMicros, sharePreviews: now.sharePreviews, consentKey: askSetEngineConsentKey(now, workerStatus) };
}

const plan = askProjectRepeatFix({
  projectId: project.id, jobId: 'job', keptRefId: 'photo-1', reason: 'overlay-text',
  held: GROUP.map(refId => ({ refId, reason: 'overlay-text' as const })),
  kept: { words: 'remove the price sticker', madeBy: 'engine' }, perPhotoCostMicros: 40_000,
})!;

async function mountBoth(engineCost = COST) {
  const seen = nothingSeen();
  transport.worker = madeWorker(seen);
  const actions = madeActions(seen);
  const sent: string[] = [];
  const yeses: string[] = [];
  const hook = renderHook(() => {
    const controller = useAskSetController({ actions });
    const group = useGroupEngineRun({ plan, set: controller, engineCost, headKeyOf: refId => `head-${refId}`,
      sink: { sent: input => { sent.push(input.refId); yeses.push(input.approvalDigest); }, spent: () => undefined } });
    return { controller, group };
  });
  await act(async () => { await hook.result.current.controller.repeatKeptFix(plan); });
  return { hook, seen, sent, yeses, actions };
}

type Both = Awaited<ReturnType<typeof mountBoth>>;

/** The first photo is back and its picture was reported on screen, as the card does. */
async function firstOnScreen({ hook }: Both, after: string | null = null) {
  await waitFor(() => {
    expect(hook.result.current.group.card?.phase).toBe('first-shown');
    expect(hook.result.current.group.card?.first?.resultUrl ?? after).not.toBe(after);
  }, { timeout: 10_000 });
  act(() => { hook.result.current.group.firstShown(hook.result.current.group.card!.first!.resultUrl!); });
  return hook.result.current.group.card!.first!;
}

/**
 * Photo 2 becomes a linked file. `hold` keeps its next read open, as one still coming from a cloud folder is, until the
 * function it returns is called.
 */
function linkPhoto2() {
  let next = null as Promise<void> | null;
  const file = Object.assign(new File([], 'Photo 2', { type: 'image/png', lastModified: 1 }), { arrayBuffer: async () => new ArrayBuffer(4) });
  const handle = { kind: 'file', name: 'Photo 2', queryPermission: async () => 'granted',
    getFile: async () => { const held = next; next = null; await held; return file; } } as unknown as FileSystemFileHandle;
  useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(ref => ref.id === 'photo-2' ? { ...ref, source: { kind: 'handle' as const, handle } } : ref) }] });
  return { hold: (): (() => void) => { let read!: () => void; next = new Promise(resolve => { read = resolve; }); return read; } };
}

const titleOf = (refId: string) => project.documents.find(ref => ref.id === refId)!.title;
/** All the words one plan request gave the engine for its photo: the request and every correction after it. */
const told = (plan: Seen['plans'][number]) => [plan.goal, ...plan.directions].join('\n');

beforeEach(async () => {
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${String(next)}`; }
    static revokeObjectURL() {}
  });
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  // The modules a Run loads first, loaded now, so the timings below are the controller's, not the module loader's.
  await Promise.all([
    import('@/automationRuntime/generalImage/generalImageTaskController'),
    import('@/automationRuntime/generalImage/generalImageWorkerDeliveryGate'),
    import('@/automationRuntime/generalImage/generalImageFollowupController'),
    import('@/automationRuntime/generalImage/generalImageActiveItemSlots'),
    import('@/automationRuntime/generalImage/generalImageAssignmentCoordinator'),
    import('@/ui/automation/agentRun/creative/partner/askSetEngineCanvas'),
    import('@/lib/automation/core/digest'),
  ]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('Approve sends the first photo alone through the real set', { timeout: 30_000 }, async () => {
  const { hook, seen, sent } = await mountBoth();
  expect(hook.result.current.group.card?.members.map(member => member.refId)).toEqual(GROUP);
  act(() => { hook.result.current.group.approve(); });
  await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('first-shown'), { timeout: 10_000 });
  const first = hook.result.current.group.card!.first!.refId;
  expect(new Set(seen.photos)).toEqual(new Set([titleOf(first)]));
  expect(sent).toEqual([first]);
  // Nobody showed the picture: the rest stay where they were.
  act(() => { hook.result.current.group.release(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  expect(new Set(seen.photos)).toEqual(new Set([titleOf(first)]));
});

it.each([true, false])('reads no photo before the press, and a project page in view (%s) stays in view while it does', { timeout: 30_000 }, async onHub => {
  useEditorStore.setState({ hubOpen: onHub });
  const { hook, seen, actions } = await mountBoth();
  const open = vi.mocked(actions.withTransientLibrarySnapshotDocument!);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  expect(open).not.toHaveBeenCalled();
  expect(seen).toMatchObject({ photos: [], assignments: [] });
  act(() => { hook.result.current.group.approve(); });
  await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('first-shown'), { timeout: 10_000 });
  expect(seen.photos.length).toBeGreaterThan(0);
  expect(open.mock.calls.map(call => call[2])).toEqual(open.mock.calls.map(() => onHub ? { preserveHubOnOpen: true } : {}));
});

it.each(['cannot be opened', 'is not the one in front'] as const)('from a project page, a photo that %s is neither read nor sent', { timeout: 30_000 }, async how => {
  useEditorStore.setState({ hubOpen: true });
  const { hook, seen, actions } = await mountBoth();
  const open = vi.mocked(actions.withTransientLibrarySnapshotDocument!);
  const other = createBlankDocument(1, 1, 'Another photo');
  open.mockImplementation(async (_source, visit) => {
    if (how === 'cannot be opened') throw new Error('The saved photo could not be opened in a tab.');
    useEditorStore.getState().setDocument(other);
    return visit({ documentId: 'the-photo-asked-for', assertActive: () => {} } as never);
  });
  act(() => { hook.result.current.group.approve(); });
  await waitFor(() => expect(open).toHaveBeenCalled(), { timeout: 10_000 });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  expect(seen).toMatchObject({ photos: [], assignments: [] });
});

it('the rest go two at a time under the same assignment once the first picture was shown', { timeout: 30_000 }, async () => {
  const { hook, seen, sent } = await mountBoth();
  act(() => { hook.result.current.group.approve(); });
  await waitFor(() => expect(hook.result.current.group.card?.first?.resultUrl).toBeTruthy(), { timeout: 10_000 });
  await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('first-shown'), { timeout: 10_000 });
  const firstAssignment = seen.assignments[0];
  act(() => { hook.result.current.group.firstShown(hook.result.current.group.card!.first!.resultUrl!); });
  act(() => { hook.result.current.group.release(); });
  await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('done'), { timeout: 15_000 });
  expect(new Set(seen.photos)).toEqual(new Set(GROUP.map(titleOf)));
  expect(firstAssignment).toBeTruthy();
  expect(seen.assignments.length).toBeGreaterThanOrEqual(3);
  expect(seen.assignments.every(assignment => assignment === firstAssignment)).toBe(true);
  expect(new Set(sent)).toEqual(new Set(GROUP));
  expect(hook.result.current.group.card).toMatchObject({ cameBack: 3, failed: 0, notSent: 0 });
});

it('the first photo\'s picture arriving late: back, but nothing more goes until that picture is shown', { timeout: 30_000 }, async () => {
  const encode = pixels.createGeneralImagePreview;
  let releasePicture!: () => void;
  const pictureGate = new Promise<void>(resolve => { releasePicture = resolve; });
  vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
    if (role === 'candidate') await pictureGate;
    return encode(image, id, role);
  });
  const { hook, seen } = await mountBoth();
  act(() => { hook.result.current.group.approve(); });
  await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('first-shown'), { timeout: 10_000 });
  expect(hook.result.current.group.card?.first).toMatchObject({ resultUrl: null, shown: false });
  act(() => { hook.result.current.group.release(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  expect(new Set(seen.photos).size).toBe(1);
  await act(async () => { releasePicture(); await new Promise(resolve => setTimeout(resolve, 50)); });
  await waitFor(() => expect(hook.result.current.group.card?.first?.resultUrl).toBeTruthy());
  act(() => { hook.result.current.group.firstShown(hook.result.current.group.card!.first!.resultUrl!); });
  act(() => { hook.result.current.group.release(); });
  await waitFor(() => expect(new Set(seen.photos).size).toBeGreaterThan(1), { timeout: 10_000 });
});

it.each(['the limit does not cover the first photo', 'the money is spent between the yes for the rest and their send'] as const)('%s: nothing goes, no photo is marked failed, and the run says why', { timeout: 30_000 }, async how => {
  const small = { ...setup, maxModelCostMicros: 10_000 };
  const first = how === 'the limit does not cover the first photo';
  if (first) generalImageSessionSetup.set(small);
  const both = await mountBoth(first ? { ...COST, spendingLimitMicros: 10_000, consentKey: askSetEngineConsentKey(small, workerStatus) } : COST);
  const { hook, seen } = both;
  const group = () => hook.result.current.group;
  const waiting = () => hook.result.current.controller.view.tiles.filter(tile => !tile.engineDraft).map(tile => [tile.status, tile.engineRetry ?? null]);
  seen.left = 900_000;
  act(() => { group().approve(); });
  if (!first) {
    await firstOnScreen(both);
    await waitFor(() => expect(hook.result.current.controller.view.engineSpend).toMatchObject({ remainingMicros: 900_000, heldMicros: 0 }));
    // Less than one photo's hold, and the set has not read its record again since.
    seen.left = 10_000;
    act(() => { group().release(); });
  }
  const before = seen.plans.length;
  await waitFor(() => expect(group().card?.phase).toBe('stopped'), { timeout: 10_000 });
  expect(seen.plans).toHaveLength(before);
  expect(waiting()).toEqual(Array.from({ length: first ? 3 : 2 }, () => ['needs-engine', null]));
  expect(group().card).toMatchObject({ stop: { cause: 'no-money' }, nothingLeft: 'short', failed: 0, notSent: first ? 3 : 2 });
});

describe('a correction of the first', () => {
  /** Several turns, each drawn, so a send that should not happen has the time to. */
  const settled = async () => {
    for (let turn = 0; turn < 20; turn += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  };
  const REQUEST = 'remove the price sticker';
  const WRONG = 'the left edge is rough';

  it('a correction sends exactly one photo and the rest wait for a new yes containing the new words', { timeout: 30_000 }, async () => {
    const both = await mountBoth();
    const { hook, seen, sent, yeses } = both;
    act(() => { hook.result.current.group.approve(); });
    const first = await firstOnScreen(both);
    const [asked] = seen.plans;
    const before = seen.plans.length;
    act(() => { hook.result.current.group.sayWrong(WRONG); });
    act(() => { hook.result.current.group.correct('open'); });
    const again = await firstOnScreen(both, first.resultUrl);
    // Its own open task, with the person's words, and no other photo: not captured, not asked about.
    expect(seen.plans.slice(before)).toEqual([{ ...asked, directions: [WRONG] }]);
    expect(new Set(seen.photos)).toEqual(new Set([first.name]));
    expect(again).toMatchObject({ refId: first.refId, shown: true });
    expect(hook.result.current.group.card).toMatchObject({ correction: { last: 'corrected' }, words: `${REQUEST}\n${WRONG}`, wrong: '', notSent: 2 });
    await settled();
    expect(sent).toEqual([first.refId]);
    // The new yes: only now do the others go, each with the words the card shows.
    act(() => { hook.result.current.group.release(); });
    await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('done'), { timeout: 15_000 });
    const rest = seen.plans.slice(before + 1);
    expect(rest.map(plan => plan.photo).sort()).toEqual(GROUP.filter(refId => refId !== first.refId).map(titleOf).sort());
    expect(rest.every(plan => plan.goal === `${REQUEST}\n${WRONG}` && plan.directions.length === 0)).toBe(true);
    expect(yeses[1]).not.toBe(yeses[0]);
    expect(yeses).toEqual([yeses[0], yeses[1], yeses[1]]);
  });

  it('its picture arriving late: the earlier one does not stand for it, so nothing more goes until it is shown', { timeout: 30_000 }, async () => {
    const encode = pixels.createGeneralImagePreview;
    let wait = null as Promise<void> | null;
    vi.spyOn(pixels, 'createGeneralImagePreview').mockImplementation(async (image, id, role) => {
      if (role === 'candidate' && wait) await wait;
      return encode(image, id, role);
    });
    const both = await mountBoth();
    const { hook, seen } = both;
    act(() => { hook.result.current.group.approve(); });
    const first = await firstOnScreen(both);
    let letGo!: () => void;
    wait = new Promise<void>(resolve => { letGo = resolve; });
    const before = seen.plans.length;
    act(() => { hook.result.current.group.sayWrong(WRONG); });
    act(() => { hook.result.current.group.correct('open'); });
    await waitFor(() => expect(hook.result.current.group.card).toMatchObject({ phase: 'first-shown', correction: { last: 'corrected' } }), { timeout: 10_000 });
    expect(hook.result.current.group.card?.first).toMatchObject({ resultUrl: null, shown: false });
    act(() => { hook.result.current.group.firstShown(first.resultUrl!); });
    act(() => { hook.result.current.group.release(); });
    await settled();
    expect(seen.plans).toHaveLength(before + 1);
    letGo();
    await firstOnScreen(both, first.resultUrl);
    act(() => { hook.result.current.group.release(); });
    await waitFor(() => expect(hook.result.current.group.card?.phase).toBe('done'), { timeout: 15_000 });
  });

  it('too late for its task: the press sends nothing, and only a second one sends the photo again from the start', { timeout: 30_000 }, async () => {
    // Only the clock is made: the timer that closes the offer never fires, as on a computer that slept through it.
    vi.useFakeTimers({ toFake: ['Date'] });
    const both = await mountBoth();
    const { hook, seen, sent, yeses } = both;
    act(() => { hook.result.current.group.approve(); });
    const first = await firstOnScreen(both);
    const [asked] = seen.plans;
    const before = seen.plans.length;
    act(() => { hook.result.current.group.sayWrong(WRONG); });
    vi.setSystemTime(Date.now() + 18 * 60_000);
    act(() => { hook.result.current.group.correct('open'); });
    await waitFor(() => expect(hook.result.current.group.card?.correction).toMatchObject({ send: 'closed', last: 'closed' }));
    await settled();
    expect(seen.plans).toHaveLength(before);
    // The result and the typed words are still there; asking for the first way again changes nothing.
    await firstOnScreen(both);
    expect(hook.result.current.group.card).toMatchObject({ wrong: WRONG, words: REQUEST, first: { resultUrl: first.resultUrl } });
    act(() => { hook.result.current.group.correct('closed'); });
    await waitFor(() => expect(hook.result.current.group.card?.correction?.last).toBe('corrected'), { timeout: 10_000 });
    expect(seen.plans).toHaveLength(before + 1);
    expect(seen.plans[before]).toEqual({ photo: first.name, task: expect.any(String), goal: `${REQUEST}\n${WRONG}`, directions: [] });
    expect(seen.plans[before]!.task).not.toBe(asked!.task);
    // One photo, a yes of its own, and the rest still wait with the new words on the card.
    expect(sent).toEqual([first.refId, first.refId]);
    expect(yeses[1]).not.toBe(yeses[0]);
    expect(hook.result.current.group.card).toMatchObject({ words: `${REQUEST}\n${WRONG}`, wrong: '', notSent: 2, correction: { send: 'open' } });
    expect(new Set(seen.photos)).toEqual(new Set([first.name]));
  });

  it('the offer changes by itself when the task stops taking corrections', { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const both = await mountBoth();
    const { hook, seen } = both;
    act(() => { hook.result.current.group.approve(); });
    await firstOnScreen(both);
    const before = seen.plans.length;
    expect(hook.result.current.group.card?.correction?.send).toBe('open');
    await act(async () => { await vi.advanceTimersByTimeAsync(16 * 60_000); });
    expect(hook.result.current.group.card?.correction?.send).toBe('open');
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(hook.result.current.group.card).toMatchObject({ phase: 'first-shown', correction: { send: 'closed', last: null } });
    expect(seen.plans).toHaveLength(before);
  });

  it('a photo sent again with its own words keeps them for Try Again, and no other photo takes them', { timeout: 30_000 }, async () => {
    const { hook, seen } = await mountBoth();
    const set = () => hook.result.current.controller;
    const [mine, other] = set().view.tiles;
    const own = `${REQUEST}\n${WRONG}`;
    const start = (tileId: string, words?: string) => act(() => set().startEngine(COST.consentKey!, new Set([tileId]), undefined, words));
    await start(mine!.id);
    await waitFor(() => expect(set().view.tiles[0]?.engineResult?.words).toBe(REQUEST));
    act(() => { set().requeueEngineTile(mine!.id, own); });
    seen.lost = true;
    await start(mine!.id, own);
    await waitFor(() => expect(set().view.tiles[0]).toMatchObject({ status: 'error', engineRetry: true }));
    seen.lost = false;
    await act(async () => { set().retryTile(mine!.id); });
    await start(mine!.id);
    await waitFor(() => expect(set().view.tiles[0]?.engineResult?.words).toBe(own));
    await start(other!.id);
    expect(seen.plans.map(plan => [plan.photo, plan.goal])).toEqual([[mine!.name, REQUEST], [mine!.name, own], [mine!.name, own], [other!.name, REQUEST]]);
  });

  it('stopped while it is out: the earlier result stays and nothing else is sent', { timeout: 30_000 }, async () => {
    const both = await mountBoth();
    const { hook, seen, sent } = both;
    act(() => { hook.result.current.group.approve(); });
    const first = await firstOnScreen(both);
    const before = seen.plans.length;
    seen.hold = true;
    act(() => { hook.result.current.group.sayWrong(WRONG); });
    act(() => { hook.result.current.group.correct('open'); });
    await waitFor(() => expect(seen.plans).toHaveLength(before + 1));
    expect(hook.result.current.group.card).toMatchObject({ phase: 'first-sending', correcting: true });
    act(() => { hook.result.current.group.stopHere('person'); });
    await settled();
    expect(hook.result.current.group.card).toMatchObject({ phase: 'stopped', cameBack: 1, failed: 0, notSent: 2, stop: { cause: 'person' } });
    expect(hook.result.current.controller.view.tiles.find(tile => tile.projectRefId === first.refId))
      .toMatchObject({ engineDraft: true, afterUrl: first.resultUrl, engineResult: { draft: 1, words: REQUEST, correctUntil: null } });
    act(() => { hook.result.current.group.release(); });
    await settled();
    expect(seen.plans).toHaveLength(before + 1);
    expect(sent).toEqual([first.refId]);
  });

  it('a round that gives no new picture: the card says so, and the words for the rest stay as they were', { timeout: 30_000 }, async () => {
    const both = await mountBoth();
    const { hook, seen } = both;
    act(() => { hook.result.current.group.approve(); });
    const first = await firstOnScreen(both);
    seen.broken = true;
    act(() => { hook.result.current.group.sayWrong(WRONG); });
    act(() => { hook.result.current.group.correct('open'); });
    await waitFor(() => expect(hook.result.current.group.card?.correction?.last).toBe('unchanged'), { timeout: 10_000 });
    // The typed words are kept, so they can be changed and sent again.
    expect(hook.result.current.group.card).toMatchObject({ phase: 'first-shown', words: REQUEST, wrong: WRONG, first: { resultUrl: first.resultUrl } });
  });

  // The engine's task keeps every correction it was given: one the person took back would still shape the first result,
  // and the rest would go with other words than the ones it was made with.
  it.each(['replaced', 'deleted', 'added to'] as const)('an earlier correction %s since: the photo goes with exactly the words shown, and so do the rest', { timeout: 30_000 }, async since => {
    const RED = 'make the wall red';
    const both = await mountBoth();
    const { hook, seen } = both;
    const group = () => hook.result.current.group;
    act(() => { group().approve(); });
    await firstOnScreen(both);
    // One that gave no new result is still in the field to be written again; one that gave a new result is in the words.
    seen.broken = since === 'replaced';
    act(() => { group().sayWrong(RED); });
    act(() => { group().correct('open'); });
    await waitFor(() => expect(group().card?.correction?.last).toBe(since === 'replaced' ? 'unchanged' : 'corrected'), { timeout: 10_000 });
    seen.broken = false;
    await firstOnScreen(both);
    const words = since === 'added to' ? `${REQUEST}\n${RED}\nkeep the shadow` : REQUEST;
    if (since !== 'replaced') act(() => { group().editWords(words); });
    act(() => { group().sayWrong(WRONG); });
    const before = seen.plans.length;
    if (since !== 'added to') {
      // Whoever asks, the set gives its open task nothing that would leave it with words the person no longer sees.
      const tile = hook.result.current.controller.view.tiles.find(item => item.projectRefId === group().card!.first!.refId)!;
      let answer = '';
      await act(async () => { answer = await hook.result.current.controller.correctEnginePhoto(tile.id, `${words}\n${WRONG}`); });
      expect([answer, seen.plans.length]).toEqual(['not-sent', before]);
    }
    act(() => { group().correct(group().card!.correction!.send); });
    await waitFor(() => expect(group().card).toMatchObject({ phase: 'first-shown', words: `${words}\n${WRONG}`, correction: { last: 'corrected' } }), { timeout: 10_000 });
    expect(seen.plans.slice(before).map(told)).toEqual([`${words}\n${WRONG}`]);
    await firstOnScreen(both);
    act(() => { group().release(); });
    await waitFor(() => expect(group().card?.phase).toBe('done'), { timeout: 15_000 });
    expect(seen.plans.slice(before).map(told)).toEqual(GROUP.map(() => `${words}\n${WRONG}`));
  });

  /** The project saves that photo again, as another edit of it would: the same place in the project, other pixels. */
  const savedAgain = (refId: string) => {
    useLibraryStore.setState({ projects: [{ ...project, updatedAt: 2, documents: project.documents.map(ref => ref.id === refId
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' } } : ref) }] });
  };
  /** Before, as it looks when it shows that saved version. */
  const pictureOf = async (tileDocumentId: string) => {
    const { width, height, data } = saved(tileDocumentId);
    return (await pixels.createGeneralImagePreview({ width, height, rgbaBase64: pixels.bytesToBase64(data) }, tileDocumentId, 'source')).dataUrl;
  };

  it.each(['open', 'closed'] as const)('the photo was saved again since its result (its task %s): the press sends nothing and Before shows that version, which only another press sends', { timeout: 30_000 }, async task => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const both = await mountBoth();
    const { hook, seen } = both;
    const group = () => hook.result.current.group;
    act(() => { group().approve(); });
    const first = await firstOnScreen(both);
    act(() => { group().sayWrong(WRONG); });
    if (task === 'closed') {
      vi.setSystemTime(Date.now() + 18 * 60_000);
      act(() => { group().correct('open'); });
      await waitFor(() => expect(group().card?.correction?.send).toBe('closed'));
      await firstOnScreen(both);
    }
    act(() => { savedAgain(first.refId); });
    const before = seen.plans.length;
    act(() => { group().correct(task); });
    await settled();
    expect(seen.plans).toHaveLength(before);
    expect(group().card).toMatchObject({ phase: 'first-shown', words: REQUEST, wrong: WRONG, correction: { send: 'closed', last: 'changed' },
      first: { resultUrl: first.resultUrl, thumbUrl: await pictureOf('tile-1') } });
    await firstOnScreen(both);
    act(() => { group().correct('closed'); });
    await waitFor(() => expect(group().card?.correction?.last).toBe('corrected'), { timeout: 10_000 });
    expect(seen.plans.slice(before).map(plan => [plan.photo, told(plan)])).toEqual([['Photo 1', `${REQUEST}\n${WRONG}`]]);
  });

  it('the photo cannot be read at the press: nothing goes, and its result and the words stay', { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const both = await mountBoth();
    const { hook, seen } = both;
    const group = () => hook.result.current.group;
    act(() => { group().approve(); });
    const first = await firstOnScreen(both);
    act(() => { group().sayWrong(WRONG); });
    vi.setSystemTime(Date.now() + 18 * 60_000);
    act(() => { group().correct('open'); });
    await waitFor(() => expect(group().card?.correction?.send).toBe('closed'));
    const before = seen.plans.length;
    useLibraryStore.setState({ projects: [{ ...project, updatedAt: 2, documents: project.documents.map(ref => ref.id === first.refId
      ? { ...ref, source: { kind: 'placeholder' as const, reason: 'remote-pending' as const } } : ref) }] });
    await firstOnScreen(both);
    act(() => { group().correct('closed'); });
    await waitFor(() => expect(group().card?.correction?.last).toBe('not-sent'));
    expect(seen.plans).toHaveLength(before);
    expect(group().card).toMatchObject({ phase: 'first-shown', wrong: WRONG, first: { resultUrl: first.resultUrl, thumbUrl: first.thumbUrl } });
  });

  it('the photo is saved again between that press and its send: nothing goes, and the next offer shows the version that would', { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const both = await mountBoth();
    const { hook, seen } = both;
    const group = () => hook.result.current.group;
    act(() => { group().approve(); });
    const first = await firstOnScreen(both);
    act(() => { group().sayWrong(WRONG); });
    vi.setSystemTime(Date.now() + 18 * 60_000);
    act(() => { group().correct('open'); });
    await waitFor(() => expect(group().card?.correction?.send).toBe('closed'));
    await firstOnScreen(both);
    const before = seen.plans.length;
    // The set asks the worker for its status after the press and before it reads the photo.
    vi.mocked((transport.worker as GeneralImageWorkerPort).status).mockImplementationOnce(async () => { savedAgain(first.refId); return workerStatus; });
    act(() => { group().correct('closed'); });
    await settled();
    expect(seen.plans).toHaveLength(before);
    expect(group().card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void', why: 'members-changed' }, failed: 0, notSent: 3 });
    act(() => { group().offerAgain!(); });
    expect(group().card).toMatchObject({ phase: 'offered', words: `${REQUEST}\n${WRONG}` });
    expect(group().card?.members.find(member => member.refId === first.refId)?.thumbUrl).toBe(await pictureOf('tile-1'));
  });

  // The set's header has a Stop of its own, which changes nothing the card holds.
  it.each(['open', 'closed'] as const)('the header’s Stop while the first photo is read for its correction (its task %s): nothing goes, its result and the words stay, and only another press sends them', { timeout: 30_000 }, async task => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const photo2 = linkPhoto2();
    const both = await mountBoth();
    const { hook, seen } = both;
    const group = () => hook.result.current.group;
    act(() => { group().chooseFirst('photo-2'); });
    act(() => { group().approve(); });
    const first = await firstOnScreen(both);
    act(() => { group().sayWrong(WRONG); });
    if (task === 'closed') {
      vi.setSystemTime(Date.now() + 18 * 60_000);
      act(() => { group().correct('open'); });
      await waitFor(() => expect(group().card?.correction?.send).toBe('closed'));
    }
    const before = seen.plans.length;
    const read = photo2.hold();
    act(() => { group().correct(task); });
    await settled();
    act(() => { hook.result.current.controller.stop(); });
    await act(async () => { read(); });
    await settled();
    expect(seen.plans).toHaveLength(before);
    expect(group().card).toMatchObject({ phase: 'first-shown', words: REQUEST, wrong: WRONG, first: { resultUrl: first.resultUrl }, correction: { last: 'stopped' } });
    await firstOnScreen(both);
    act(() => { group().correct(group().card!.correction!.send); });
    await waitFor(() => expect(group().card?.correction?.last).toBe('corrected'), { timeout: 10_000 });
    expect(seen.plans.slice(before).map(told)).toEqual([`${REQUEST}\n${WRONG}`]);
  });
});

it('Stop while a photo is looked at one last time before it goes: it waits as it did, with no task and no error', { timeout: 30_000 }, async () => {
  const photo2 = linkPhoto2();
  const { hook, seen, actions } = await mountBoth();
  const set = () => hook.result.current.controller;
  const waiting = set().view.tiles[0];
  const capture = vi.mocked(actions.generalImage!.capture);
  const captured = capture.getMockImplementation()!;
  let read = null as (() => void) | null;
  // The next read of the file is the one that checks nothing changed since this picture of it was taken.
  capture.mockImplementationOnce(async (...asked) => { const result = await captured(...asked); read = photo2.hold(); return result; });
  let run = Promise.resolve();
  act(() => { run = set().startEngine(COST.consentKey!, new Set(['photo-2'])); });
  await waitFor(() => expect(read).not.toBeNull());
  act(() => { set().stop(); });
  await act(async () => { read!(); await run; });
  expect(seen.plans).toEqual([]);
  expect(set().view.engineStarted).toBe(false);
  expect(set().view.tiles[0]).toEqual(waiting);
});

it('a new set made for the same request does not get the rest the last one was let go for, and is left alone', { timeout: 30_000 }, async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const both = await mountBoth();
  const { hook, seen } = both;
  act(() => { hook.result.current.group.approve(); });
  await firstOnScreen(both);
  const before = seen.plans.length;
  let show = () => undefined as void;
  library.held = new Promise(resolve => { show = resolve; });
  // The person says yes to the rest and at once asks for another choice of photos: the same request, on a new set.
  await act(async () => {
    hook.result.current.group.release();
    hook.result.current.controller.changeScope('project');
  });
  // The last run ends while the new set is still being read, which goes on.
  await waitFor(() => expect(hook.result.current.group.card).toMatchObject({ phase: 'stopped', stop: { cause: 'approval-void', why: 'run-changed' } }));
  await act(async () => { show(); });
  await waitFor(() => expect(hook.result.current.controller.view).toMatchObject({ setKey: 2, preparing: false }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(seen.plans).toHaveLength(before);
  expect(hook.result.current.controller.view.tiles.map(tile => tile.status)).toEqual(['needs-engine', 'needs-engine', 'needs-engine', 'needs-engine']);
});

// The set keeps its allowance while the limits stay the same, whatever else about the connection changes.
it.each([[900_000, null], [10_000, 'short']] as const)('with another connection confirmed on the same limits and %i left, the next offer says that is left, and sends only when it covers a photo', { timeout: 30_000 }, async (left, nothingLeft) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const seen = nothingSeen();
  const worker = madeWorker(seen);
  transport.worker = worker;
  seen.left = 1_000_000;
  const propose = vi.mocked(worker.propose).getMockImplementation()!;
  vi.mocked(worker.propose).mockImplementation(async (...asked) => { seen.left = left; return propose(...asked); });
  const actions = madeActions(seen);
  const { result } = renderHook(() => {
    const controller = useAskSetController({ actions });
    return { controller, group: useGroupEngineRun({ plan, set: controller, engineCost: useConfirmedCost(), headKeyOf: refId => `head-${refId}` }) };
  });
  await act(async () => { await result.current.controller.repeatKeptFix(plan); });
  act(() => { result.current.group.approve(); });
  await waitFor(() => expect(result.current.group.card?.phase).toBe('first-shown'), { timeout: 10_000 });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(result.current.controller.view.engineSpend?.remainingMicros).toBe(left);
  act(() => { result.current.group.stopHere('person'); });
  act(() => { generalImageSessionSetup.set({ ...setup, sharePreviews: false }); });
  act(() => { result.current.group.offerAgain!(); });
  expect(result.current.group.card).toMatchObject({ phase: 'offered', sharePreviews: false, limitMicros: 1_000_000, mostMicros: left, nothingLeft });
  act(() => { result.current.group.approve(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  // Whatever goes, goes on the allowance the first photo went on.
  expect(seen.assignments).toHaveLength(nothingLeft === null ? 2 : 1);
  expect(new Set(seen.assignments).size).toBe(1);
});

describe('corrections in the grid', () => {
  type Controller = ReturnType<typeof useAskSetController>;
  function Grid({ actions, held }: { readonly actions: CanvasActions; readonly held: { current: Controller | null } }) {
    const controller = useAskSetController({ actions });
    const engineCost = useConfirmedCost();
    useLayoutEffect(() => { held.current = controller; });
    return <AskSetTileCorrections set={controller} engineCost={engineCost} group={null}>
      {controller.view.tiles.map(tile => <article key={tile.id} data-photo={tile.id}><AskSetTileCorrection tile={tile} /></article>)}
    </AskSetTileCorrections>;
  }

  /** A set in the grid whose first photo is back, with what is wrong with it written in its form. */
  async function writtenOn(seen: Seen) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    seen.left = 900_000;
    transport.worker = madeWorker(seen);
    const held = { current: null as Controller | null };
    render(<Grid actions={madeActions(seen)} held={held} />);
    const set = () => held.current!;
    await act(async () => { await set().repeatKeptFix(plan); });
    const [mine, other] = set().view.tiles.map(tile => tile.id);
    const start = (tileId: string) => act(() => set().startEngine(COST.consentKey!, new Set([tileId])));
    const photo = () => within(document.querySelector<HTMLElement>(`[data-photo="${mine!}"]`)!);
    const press = async (name: RegExp) => { await waitFor(() => { photo().getByRole('button', { name }); }); await passSwapHold(); fireEvent.click(photo().getByRole('button', { name })); };
    await start(mine!);
    await press(/^Say what’s wrong/);
    fireEvent.change(photo().getByRole('textbox'), { target: { value: 'the left edge is rough' } });
    return { set, mine, other, start, photo, press };
  }
  /** Its task's time runs out. */
  const late = () => act(async () => { await vi.advanceTimersByTimeAsync(18 * 60_000); });
  /** The engine turns the press down, so the photo waits in the queue with the words of that press. */
  const turnedDown = async ({ set, press }: Pick<Awaited<ReturnType<typeof writtenOn>>, 'set' | 'press'>) => {
    vi.mocked((transport.worker as GeneralImageWorkerPort).status).mockImplementationOnce(async () => ({ ...workerStatus, providerReady: false }));
    await press(/^Send It Again from the Start$/);
    await waitFor(() => expect([set().view.tiles[0]!.engineDraft, set().view.engineRunning]).toEqual([false, false]));
  };

  it('a photo sent again that what is left does not cover waits with its words, and goes with them once a higher limit is confirmed', { timeout: 30_000 }, async () => {
    const seen = nothingSeen();
    const { set, photo, press } = await writtenOn(seen);
    await late();
    // The record on screen still says enough is left.
    seen.left = 10_000;
    await press(/^Send It Again from the Start$/);
    const mine = () => set().view.tiles[0]!;
    await waitFor(() => { photo().getByText('What is left of your spending limit cannot cover another photo.'); });
    // The set's own prompt is open for it, and pressing that on the same limit does not end the photo either.
    expect([mine().status, set().view.engineStarted]).toEqual(['needs-engine', false]);
    await act(() => set().startEngine(COST.consentKey!));
    expect(mine().status).toBe('needs-engine');
    expect(seen.plans).toHaveLength(1);
    const higher = { ...setup, maxModelCostMicros: 2_000_000 };
    seen.left = null;
    generalImageSessionSetup.set(higher);
    await act(() => set().startEngine(askSetEngineConsentKey(higher, workerStatus)));
    expect(seen.plans.filter(sent => sent.photo === mine().name).map(told)).toEqual(['remove the price sticker', 'remove the price sticker\nthe left edge is rough']);
  });

  const beach = readAskSetRequest('replace the background in all photos with a beach', { hasOpenDocument: false, availableSetCount: 4 })!;
  // Reading a linked photo can take seconds, and Stop, the box and the engine's settings all stay in reach meanwhile.
  describe.each(['a correction', 'a photo sent again from the start', 'a photo waiting with its words'] as const)('%s, pressed and still being read', kind => {
    it.each(['Stop is pressed', 'a new request starts', 'a new request is still being read', 'another limit is confirmed'] as const)('%s: nothing goes for that press, and the photo’s tile says so', { timeout: 30_000 }, async meanwhile => {
      const photo2 = linkPhoto2();
      const seen = nothingSeen();
      const { set, mine, start, photo, press } = await writtenOn(seen);
      const tile = () => set().view.tiles.find(item => item.id === mine)!;
      const send = kind === 'a correction' ? /^Send Correction$/ : /^Send It Again from the Start$/;
      if (kind !== 'a correction') await late();
      if (kind === 'a photo waiting with its words') await turnedDown({ set, press });
      const before = seen.plans.length;
      const shown = tile().afterUrl;
      const read = photo2.hold();
      let show = () => undefined as void;
      await press(send);
      if (meanwhile === 'Stop is pressed') act(() => { set().stop(); });
      else if (meanwhile === 'another limit is confirmed') act(() => { generalImageSessionSetup.set({ ...setup, maxModelCostMicros: 2_000_000 }); });
      else {
        if (meanwhile === 'a new request is still being read') library.held = new Promise(resolve => { show = resolve; });
        await act(async () => { void set().startSetDraft(beach, 'project'); await vi.advanceTimersByTimeAsync(50); });
        expect(set().view.setKey).toBe(meanwhile === 'a new request starts' ? 2 : 1);
      }
      const says = () => { expect(seen.plans).toHaveLength(before); expect(photo().getByRole('status').textContent).toBe({
        'Stop is pressed': 'Stopped before anything was sent.',
        'a new request starts': 'Your correction was not sent, because a new request started.',
        'a new request is still being read': 'Your correction was not sent, because a new request started.',
        'another limit is confirmed': 'Nothing was sent, because the spending limit or the image engine connection changed.',
      }[meanwhile]); };
      await act(async () => { read(); await vi.advanceTimersByTimeAsync(2_000); });
      says();
      if (meanwhile === 'a new request starts' || meanwhile === 'a new request is still being read') {
        await act(async () => { show(); await vi.advanceTimersByTimeAsync(50); });
        expect(set().view.setKey).toBe(2);
        says();
        // It goes with the new request's words, and nothing more is said of the last one's once its result is here.
        await start(mine!);
        await waitFor(() => expect(tile()).toMatchObject({ engineResult: { draft: 1 }, afterUrl: expect.any(String) }));
        expect(seen.plans.slice(before).map(told)).toEqual([beach.engineStepWords]);
        expect(photo().queryByRole('status')).toBeNull();
        return;
      }
      // The result stays on screen where there was one.
      expect(tile().afterUrl).toBe(shown);
      if (meanwhile === 'another limit is confirmed') {
        expect(photo().queryByRole('button')).toBeNull();
        // Its task was opened for the limit before, and takes nothing more: the next offer is to send the photo again.
        if (kind === 'a correction') expect(tile().engineResult?.correctUntil).toBeNull();
        return;
      }
      // The words stay too, and only another press sends them.
      await press(/^Send (Correction|It Again from the Start)$/);
      await waitFor(() => expect(seen.plans.slice(before).map(told)).toEqual(['remove the price sticker\nthe left edge is rough']));
    });
  });

  // Two buttons send a waiting photo: its own in the grid, and the set's for every photo that waits.
  it.each(['Stop is pressed', 'a new request starts', 'its result is back'] as const)('the set’s own Run sends a photo that a press on it is still reading, and then %s: that press does not send it again', { timeout: 30_000 }, async then => {
    const photo2 = linkPhoto2();
    const seen = nothingSeen();
    const { set, mine, photo, press } = await writtenOn(seen);
    await late();
    await turnedDown({ set, press });
    const read = photo2.hold();
    await press(/^Send It Again from the Start$/);
    seen.hold = then !== 'its result is back';
    let ran = Promise.resolve();
    act(() => { ran = set().startEngine(COST.consentKey!, new Set([mine!])); });
    await waitFor(() => expect(seen.plans).toHaveLength(2));
    seen.hold = false;
    if (then === 'Stop is pressed') act(() => { set().stop(); });
    if (then === 'a new request starts') await act(async () => { void set().startSetDraft(beach, 'project'); await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { await ran; read(); await vi.advanceTimersByTimeAsync(2_000); });
    expect(seen.plans.map(told)).toEqual(['remove the price sticker', 'remove the price sticker\nthe left edge is rough']);
    // It did go, so nothing on it says that it did not.
    expect(photo().queryByRole('status')).toBeNull();
  });

  it('Stop once the photo has gone is not said to have kept it back', { timeout: 30_000 }, async () => {
    const seen = nothingSeen();
    const { set, photo, press } = await writtenOn(seen);
    await late();
    seen.hold = true;
    await press(/^Send It Again from the Start$/);
    await waitFor(() => expect(seen.plans).toHaveLength(2));
    act(() => { set().stop(); });
    await waitFor(() => { photo().getByRole('button', { name: 'Send It Again from the Start' }); });
    expect(photo().queryByRole('status')).toBeNull();
  });

  // A project photo is the same tile in every set it is in, and the grid stays mounted from one request to the next.
  it.each(['corrected', 'sent again from the start'] as const)('a photo %s in the last set starts the next one with no words, no report and nothing to send', { timeout: 30_000 }, async how => {
    const seen = nothingSeen();
    const { set, mine, other, start, photo, press } = await writtenOn(seen);
    if (how === 'sent again from the start') await late();
    await press(how === 'corrected' ? /^Send Correction$/ : /^Send It Again from the Start$/);
    await waitFor(() => expect(seen.plans.map(told)).toEqual(['remove the price sticker', 'remove the price sticker\nthe left edge is rough']));
    await waitFor(() => { photo().getByRole('button', { name: /^Say what’s wrong/ }); });

    await act(async () => { await set().repeatKeptFix({ ...plan, words: 'add a soft shadow' }); });
    await start(other!);
    await waitFor(() => expect(set().view.tiles[1]?.engineResult?.draft).toBe(1));
    // It waits for the engine: nothing of the last set is offered for it.
    expect(photo().queryByRole('button')).toBeNull();
    await start(mine!);
    await waitFor(() => expect(set().view.tiles[0]).toMatchObject({ engineResult: { draft: 1 }, afterUrl: expect.any(String) }));
    expect(photo().queryByText(/That correction gave no new result|Corrected/)).toBeNull();
    expect(photo().queryByRole('textbox')).toBeNull();
    fireEvent.click(photo().getByRole('button', { name: /^Say what’s wrong/ }));
    expect(photo().getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
    expect(seen.plans.slice(2).map(told)).toEqual(['add a soft shadow', 'add a soft shadow']);
  });
});
