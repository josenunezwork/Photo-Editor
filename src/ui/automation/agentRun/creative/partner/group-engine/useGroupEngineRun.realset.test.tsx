// @vitest-environment jsdom
// The driver against Ask's real set controller, not a made port: the controller decides what startEngine sends, when
// a draft lands and when its picture arrives. A made worker answers; nothing leaves the test and nothing is spent.
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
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
import { useGroupEngineRun } from './useGroupEngineRun';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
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

/** What left the set: the photos captured for the engine, and the assignment each plan request ran under. */
interface Seen { readonly photos: string[]; readonly assignments: (string | null)[] }

function madeWorker(seen: Seen): GeneralImageWorkerPort {
  return {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      seen.assignments.push(request.assignmentId ?? null);
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }], queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }],
        reframe: null, post: [], summary: 'Adjust.',
      });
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
  return {
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(async (source: { tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
      const doc = docs[Number(source.tileDocumentId.replace('tile-', '')) - 1]!;
      const editor = useEditorStore.getState();
      const previous = editor.captureDocumentSession();
      editor.setDocument(doc);
      try { return await visit({ documentId: doc.id, assertActive: () => {} }); } finally {
        if (previous) editor.restoreDocumentSession(previous); else editor.setDocument(null);
      }
    }),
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

const plan = askProjectRepeatFix({
  projectId: project.id, jobId: 'job', keptRefId: 'photo-1', reason: 'overlay-text',
  held: GROUP.map(refId => ({ refId, reason: 'overlay-text' as const })),
  kept: { words: 'remove the price sticker', madeBy: 'engine' }, perPhotoCostMicros: 40_000,
})!;

async function mountBoth() {
  const seen: Seen = { photos: [], assignments: [] };
  transport.worker = madeWorker(seen);
  const actions = madeActions(seen);
  const sent: string[] = [];
  const hook = renderHook(() => {
    const controller = useAskSetController({ actions });
    const group = useGroupEngineRun({ plan, set: controller, engineCost: COST, headKeyOf: refId => `head-${refId}`,
      sink: { sent: input => { sent.push(input.refId); }, spent: () => undefined } });
    return { controller, group };
  });
  await act(async () => { await hook.result.current.controller.repeatKeptFix(plan); });
  return { hook, seen, sent, actions };
}

const titleOf = (refId: string) => project.documents.find(ref => ref.id === refId)!.title;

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
  expect(seen).toEqual({ photos: [], assignments: [] });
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
  expect(seen).toEqual({ photos: [], assignments: [] });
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
