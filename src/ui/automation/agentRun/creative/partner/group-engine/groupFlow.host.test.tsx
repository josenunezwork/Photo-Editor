// @vitest-environment jsdom
// The held-photo group flow end to end with no browser: the repeat offer, Try It, the first photo alone, a correction
// of it, Send the Other N, Stop, then Keep All, on the real chain the host wires (AskProjectNextStep → useDeferredAskSet →
// AskSetRuntime → useAskSetController → useGroupEngineRun → GroupEngineCard), mounted under StrictMode as the app
// mounts. Only the stored run, the photo reads and the engine transport are stand-ins. What "sent" means here is the
// worker's own call log (a photo is sent when the engine's first planning turn for it arrives), never a card sentence.
// A browser still decides what jsdom cannot (a picture really loading, real storage); this file holds the counts.
import { passSwapHold } from '@/test/passSwapHold';
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskProjectNextStep, type AskProjectNextStepSources } from '@/ui/automation/agentRun/creative/partner/AskProjectNextStep';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import { askSetEngineConsentKey } from '@/ui/automation/agentRun/creative/partner/askSetEngineConsent';
import { useDeferredAskSet } from '@/ui/automation/agentRun/creative/partner/useDeferredAskSet';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GROUP_ENGINE_COPY } from './groupEngineCopy';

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
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({ GeneralImageConnectionStatus: () => null }));
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => transport.worker,
}));

const SIZE = 'source-enlargement-required' as const;
/** Photo 1 is the kept one; photos 2 to 6 are held for the same reason, so the group is five. */
const REFS = ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5', 'photo-6'];
const GROUP = REFS.slice(1);
const project: LibraryProject = {
  id: 'project', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: REFS.map((id, index) => ({
    id, title: `Jar ${(index + 1).toString()}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${(index + 1).toString()}` },
  })),
};
const titleOf = (refId: string) => project.documents.find(ref => ref.id === refId)!.title;
const run = {
  id: 'run', createdAt: 5, plan: {
    kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: project.id },
    projectMethod: { projectCreatedAt: project.createdAt, targets: REFS.map(documentRefId => ({ documentRefId })) },
  },
} as unknown as AutomationJobRecord;
const note = (ordinal: number): ContextNoteV1 => ({
  jobId: 'run', ordinal, holdReason: SIZE, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'keep-size', reason: SIZE, photos: 0, runs: 0 } },
});
const sources: AskProjectNextStepSources = {
  database: { list: async () => ({ jobs: [run] }) } as unknown as NonNullable<AskProjectNextStepSources['database']>,
  notes: () => [{ jobId: 'run', notes: REFS.map((_, ordinal) => note(ordinal)) }],
  decisions: () => [], fixes: () => [],
};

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
const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'openai / model', sharePreviews: true, imageServiceEnabled: false, consentKey: askSetEngineConsentKey(setup, workerStatus),
};
const WORDS = 'Remove the white label band from the jar';
const WRONG = 'keep the reflection';

/** The made engine's own record of what reached it, and the one gate that holds answers back while a test looks. */
interface Log {
  /** Photos in the order the engine first saw each one (a planning turn after the photo was captured). */
  readonly photos: string[];
  /** Planning turns answered or waiting, so a test can tell the engine has gone quiet. */
  outstanding: number;
  /** Planning turns that reached the engine (reviews are the second half of a photo already sent). */
  turns: number;
  /** For each of those turns: the photo it was about, the request it carried and the corrections beside it. */
  readonly asked: { readonly photo: string; readonly goal: string; readonly directions: readonly string[] }[];
  /** While set, planning turns wait here; the first photo is let through before it is set. */
  gate: Promise<void> | null;
  /** When true, the next planning turn asks one question instead of planning, then clears itself. */
  askOnce?: boolean;
  /** Photos the set kept into the document: a Keep publishes through the canvas or applies at full size. */
  readonly applied: string[];
}

function madeWorker(log: Log): GeneralImageWorkerPort {
  return {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      log.turns += 1;
      log.asked.push({ photo: request.assets[0]!.name, goal: request.goal, directions: request.userDirections });
      log.outstanding += 1;
      try {
        if (log.gate) await log.gate;
        if (log.askOnce) {
          log.askOnce = false;
          return generalImageTestTurn(request, { kind: 'question', question: 'Which sticker?', options: ['Top left', 'Bottom right'] });
        }
        const brighter = { id: 'l-1', kind: 'adjust' as const, where: { part: 'whole-photo' as const },
          node: { type: 'exposure' as const, params: { exposure: 0.2 + request.userDirections.length }, opacity: 1 } };
        const intent = [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }];
        return generalImageTestTurn(request, request.layerProgram?.mode === 'diff'
          ? { kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], upsertPre: [brighter], upsertPost: [], reframe: null, keepReframe: true, summary: 'Adjust.' }
          : { kind: 'layer-program-plan', intent, queries: [], pre: [brighter], reframe: null, post: [], summary: 'Adjust.' });
      } finally { log.outstanding -= 1; }
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const, pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' }, report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
}

function madeActions(log: Log): CanvasActions {
  const docs = project.documents.map(ref => {
    const doc = createBlankDocument(1, 1, ref.title);
    // The photo the set swaps in is the project's own, so the editor following the photo does not read it as another project.
    rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: ref.id, projectCreatedAt: project.createdAt });
    return doc;
  });
  return {
    applyAskSetFullSize: vi.fn(async () => { log.applied.push('applyAskSetFullSize'); }),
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
        if (!log.photos.includes(doc.name)) log.photos.push(doc.name);
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish: vi.fn(async () => { log.applied.push('publish'); }),
    },
  } as unknown as CanvasActions;
}

let log: Log;
let actions: CanvasActions;
let documentId = '';

function AskNote({ cost = engineCost }: { readonly cost?: AskSetEngineCostSummary }) {
  const { askSet, surface } = useDeferredAskSet({ actions, visible: true, onReply: () => undefined, engineCost: cost });
  return <>
    <AskProjectNextStep documentId={documentId} kept undone={false} onLeave={() => undefined} sources={sources}
      keptRequest={{ words: WORDS, madeBy: 'engine' }} onRepeat={askSet.repeatKeptFix} perPhotoCostMicros={40_000} />
    {surface}
  </>;
}

const OFFER = 'Try the Same on 5 Photos with the Image Engine…';
const card = () => document.querySelector<HTMLElement>('[data-group-engine-card]');
const phase = () => card()?.getAttribute('data-group-engine-card') ?? null;
const keepAll = () => document.querySelector<HTMLButtonElement>('[data-ask-set-keep-all]');
/** An image engine result ready in the set: its own Keep is the filled one. */
const engineKeep = () => [...document.querySelectorAll<HTMLButtonElement>('[data-ask-set-keep]')].find(button => button.className === ASK_PRIMARY_CLASS) ?? null;
/** The first result's picture on the card, once it is another one than `not`: its load is what the person seeing it is read from. */
const resultPicture = (not: string | null = null) => waitFor(() => {
  const image = card()!.querySelector<HTMLImageElement>('img[data-group-engine-result="after"]');
  expect(image?.getAttribute('src') ?? not).not.toBe(not);
  return image!;
}, { timeout: 8_000 });
/** Photos that have reached the engine; a copy, so a later assertion cannot be satisfied by the array growing under it. */
const sent = () => [...log.photos];

/**
 * Waits until nothing is waiting on the engine and nothing new has reached it over a run of turns of the event loop.
 * It waits on the engine's own record going still, never on a stretch of time, so a late send would be seen.
 */
async function settled(): Promise<void> {
  let steady = 0;
  let last = '';
  await waitFor(() => {
    const now = `${log.photos.join('|')}/${log.turns.toString()}/${log.outstanding.toString()}/${phase() ?? ''}`;
    steady = now === last && log.outstanding === 0 ? steady + 1 : 0;
    last = now;
    expect(steady).toBeGreaterThanOrEqual(8);
  }, { timeout: 8_000, interval: 5 });
}

beforeEach(async () => {
  log = { photos: [], outstanding: 0, turns: 0, asked: [], gate: null, applied: [] };
  transport.worker = madeWorker(log);
  actions = madeActions(log);
  useAgentWorkspaceStore.setState({ projectScopeId: project.id, hubAskProjectId: null, editorAskBeforeHub: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id, hubSection: 'projects' });
  rememberProjectPhotoSelection(project.id, []);
  const doc = createBlankDocument(360, 360, 'Jar 1');
  documentId = doc.id;
  useEditorStore.setState({ document: doc, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab(`tab-${doc.id}`), kind: 'document', title: doc.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document: doc } }], activeTabId: `tab-${doc.id}` });
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1', projectCreatedAt: project.createdAt });
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${String(next)}`; }
    static revokeObjectURL() {}
  });
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);
  // The modules a Run loads first, loaded now, so the waits below are the controller's, not the module loader's.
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
  log.gate = null;
  cleanup();
  generalImageSessionSetup.clear();
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('offer, approve, first photo alone, its correction, release, Stop, Keep All: sends only what was agreed and keeps no engine result', { timeout: 60_000 }, async () => {
  render(<StrictMode><AskNote /></StrictMode>);
  const user = userEvent.setup();

  // The offer, and the card it opens: nothing has reached the engine, and none of it was asked for.
  await user.click(await screen.findByRole('button', { name: OFFER }));
  await waitFor(() => expect(phase()).toBe('offered'), { timeout: 8_000 });
  expect(card()!.textContent).toContain(GROUP_ENGINE_COPY.heading(5));
  const approve = screen.getByRole('button', { name: GROUP_ENGINE_COPY.approve(5) });
  await settled();
  expect(sent()).toEqual([]);
  expect(log.turns).toBe(0);

  // Approve: the first photo goes, alone. It is shown (its picture loads), and still nothing else is sent.
  await user.click(approve);
  await waitFor(() => expect(phase()).toBe('first-shown'), { timeout: 15_000 });
  const first = sent();
  expect(first).toHaveLength(1);
  expect(GROUP.map(titleOf)).toContain(first[0]);
  const picture = await resultPicture();
  fireEvent.load(picture);
  await screen.findByRole('button', { name: GROUP_ENGINE_COPY.release(4) });
  await settled();
  expect(sent()).toEqual(first);
  expect(log.turns).toBe(1);

  // Say what is wrong with it: writing sends nothing, the press sends that photo's own task the words, and no other
  // photo goes. Its new picture has to be shown before the rest can be sent.
  const beforeSrc = picture.getAttribute('src');
  await user.click(screen.getByRole('button', { name: GROUP_ENGINE_COPY.sayWrongButton }));
  await user.type(screen.getByRole('textbox', { name: GROUP_ENGINE_COPY.sayWrong }), WRONG);
  await passSwapHold();
  expect(log.turns).toBe(1);
  await user.click(screen.getByRole('button', { name: GROUP_ENGINE_COPY.sendCorrection }));
  const corrected = await resultPicture(beforeSrc);
  expect(screen.queryByRole('button', { name: GROUP_ENGINE_COPY.release(4) })).toBeNull();
  fireEvent.load(corrected);
  const releaseButton = await screen.findByRole('button', { name: GROUP_ENGINE_COPY.release(4) });
  await settled();
  expect(sent()).toEqual(first);
  expect(log.asked).toEqual([{ photo: first[0], goal: WORDS, directions: [] }, { photo: first[0], goal: WORDS, directions: [WRONG] }]);
  // The yes for the rest shows the corrected words, and the person can still change them.
  const words = screen.getByRole<HTMLTextAreaElement>('textbox', { name: GROUP_ENGINE_COPY.wordsForRest(4) });
  expect(words.value).toBe(`${WORDS}\n${WRONG}`);
  await user.type(words, ' and the lid');

  // Release: two at a time. Their answers are held, so both are in flight when Stop is pressed.
  let letGo!: () => void;
  log.gate = new Promise<void>(resolve => { letGo = resolve; });
  await passSwapHold();
  await user.click(releaseButton);
  await waitFor(() => expect(sent()).toHaveLength(3), { timeout: 15_000 });
  await waitFor(() => expect(phase()).toBe('rest-sending'));
  await waitFor(() => expect(log.outstanding).toBe(2));
  const atStop = sent();
  expect(atStop.slice(0, 1)).toEqual(first);

  // Stop: the two in flight may come back, but nothing new goes after it.
  await user.click(within(card()!).getByRole('button', { name: GROUP_ENGINE_COPY.stopRest }));
  await waitFor(() => expect(phase()).toBe('stopped'));
  letGo();
  log.gate = null;
  await settled();
  expect(sent()).toEqual(atStop);
  expect(log.asked.slice(2)).toEqual(atStop.slice(1).map(photo => ({ photo, goal: `${WORDS}\n${WRONG} and the lid`, directions: [] })));

  // Keep All: the person looks at what came back (its picture loads in the set), so it is a draft ready to keep from its
  // own opened view. Keep All still never takes it: with the engine's draft ready, its count stays none.
  await waitFor(() => expect(keepAll()).not.toBeNull(), { timeout: 8_000 });
  const pictures = document.querySelectorAll<HTMLImageElement>('[data-ask-set-tile] img');
  expect(pictures.length).toBeGreaterThan(0);
  for (const image of pictures) fireEvent.load(image);
  await waitFor(() => expect(engineKeep()).not.toBeNull(), { timeout: 8_000 });
  const keep = keepAll()!;
  expect(keep.disabled).toBe(true);
  expect(keep.textContent).toBe('Keep');
  fireEvent.click(keep);
  await settled();
  expect(log.applied).toEqual([]);
  expect(engineKeep()).not.toBeNull();
  expect(sent()).toEqual(atStop);
});

it('first photo asking an engine question: card and header report waiting on your answer, jump focuses the tile input, and answering finishes the first photo alone', { timeout: 60_000 }, async () => {
  const questionSetup = { ...setup, pace: 'until-accepted' as const };
  generalImageSessionSetup.set(questionSetup);
  const questionCost: AskSetEngineCostSummary = {
    ...engineCost,
    consentKey: askSetEngineConsentKey(questionSetup, workerStatus),
  };
  log.askOnce = true;
  render(<StrictMode><AskNote cost={questionCost} /></StrictMode>);
  const user = userEvent.setup();

  await user.click(await screen.findByRole('button', { name: OFFER }));
  await waitFor(() => expect(phase()).toBe('offered'), { timeout: 8_000 });
  await user.click(screen.getByRole('button', { name: GROUP_ENGINE_COPY.approve(5) }));

  // The first photo asks a question: the card and header pause on "1 waiting on your answer" with a jump to that tile.
  const jump = await waitFor(() => {
    const button = card()?.querySelector<HTMLButtonElement>('[data-group-engine-jump]');
    expect(button).not.toBeNull();
    return button!;
  }, { timeout: 15_000 });
  expect(phase()).toBe('first-sending');
  expect(card()!.querySelectorAll('[data-energy-mark]')).toHaveLength(0);
  expect(within(card()!).getByRole('status').textContent).toMatch(/^1 waiting on your answer: #\d+ Jar \d\.$/);
  expect(document.querySelector('[data-ask-set-review] header [role="status"]')?.textContent).toBe('1 waiting on your answer');
  const ordinal = jump.getAttribute('data-group-engine-jump')!;
  const tile = document.querySelector<HTMLElement>(`[data-ask-set-tile="${ordinal}"]`)!;
  const scrollIntoView = vi.fn();
  tile.scrollIntoView = scrollIntoView;
  const first = sent();
  expect(first).toHaveLength(1);

  // Clicking Go to #N scrolls the tile into view and focuses its answer input without sending any other photo.
  await user.click(jump);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  const input = tile.querySelector<HTMLInputElement>('input[name="answer"]')!;
  expect(document.activeElement).toBe(input);
  expect(sent()).toEqual(first);

  // Answering resumes only that first photo and moves to first-shown; the rest remain unsent.
  await user.type(input, 'Top left');
  await user.click(within(tile).getByRole('button', { name: 'Send Answer' }));
  await waitFor(() => expect(phase()).toBe('first-shown'), { timeout: 15_000 });
  expect(card()!.querySelector('[data-group-engine-jump]')).toBeNull();
  await settled();
  expect(sent()).toEqual(first);
});
