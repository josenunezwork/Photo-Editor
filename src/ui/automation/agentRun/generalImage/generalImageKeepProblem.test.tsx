/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { bindGeneralImageCollectionRevisionSource, getGeneralImageCollectionRevisionSession } from '@/automationRuntime/generalImage/generalImageCollectionRevisionController';
import * as collectionEditionPixels from '@/lib/automation/generalImage/collection/collectionEditionPixels';
import * as collectionEditionPersistence from '@/lib/automation/generalImage/collection/collectionEditionPersistence';
import { sealCollectionEdition } from '@/lib/automation/generalImage/collection/collectionEditionProtocol';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { chooseAiMark } from '@/lib/layer/aiMark';
import type { PartRef } from '@/lib/automation/generalImage/layerProgramTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImagePublication, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { preloadEngineDoorBody } from './engineDoorSeat';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_FAILURE_CARD_COPY } from './generalImageFailureCardCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_KEEP_PROBLEM_COPY as KEEP_COPY, generalImageKeepProblem } from './generalImageKeepProblem';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
// Loaded with the file: these modules would otherwise load inside a test's own wait.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import '@/ui/automation/agentRun/generalImage/EngineDoor';

beforeAll(() => Promise.all([preloadEngineDoorBody()]));
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); localStorage.clear(); vi.restoreAllMocks(); });

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Result', hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null,
  requirementIds: [], metRequirementIds: [], measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 } };
const ready: GeneralImageTaskView = { ...initialGeneralImageTaskView(), taskId: 'task', assignmentId: 'a', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id };

async function openResult(keep: (set: (next: Partial<GeneralImageTaskView>) => void) => Promise<GeneralImagePublication>) {
  let view = ready;
  const listeners = new Set<() => void>();
  const set = (next: Partial<GeneralImageTaskView>, silent = false) => { view = { ...view, ...next }; if (!silent) listeners.forEach(listener => listener()); };
  const nothing = vi.fn(async () => {});
  const controller = { getSnapshot: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: nothing, answer: nothing, correct: nothing, steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: nothing,
    setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(() => keep(set)), proceed: nothing, continueAssignment: nothing, stop: vi.fn(), dispose: vi.fn() } as GeneralImageTaskController;
  const pairWorker = vi.fn(async () => ({ controller, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'openai' as const,
    model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null } }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)}
    captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep }).disabled).toBe(false));
  return { controller, set, press: () => act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.keep })); }) };
}
const said = () => screen.queryAllByRole('alert').map(element => element.textContent);

const REAL_BINDING = { documentId: 'doc', revision: 1, generation: 1 };
const PUBLISHED: GeneralImagePublication = { status: 'published', historyEntryId: 'h', layerId: 'l', form: 'overlay', binding: REAL_BINDING, sourceKey: 'k2' };

/** The panel over the real task controller, directly or through the real revision session; the test ends each publish. */
async function openReal(kind: 'direct controller' | 'collection revision') {
  const size = 32;
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) rgba.set([80, 100, 120, 255], i * 4);
  const asset: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', ...encodeGeneralImagePixels(size, size, rgba)! };
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'openai' as const,
    model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
    propose: vi.fn(async req => req.layerProgram?.mode === 'review'
      ? generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : generalImageTestTurn(req, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Brighten.', layerId: 'l-1' }], queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Brighten.' })),
  };
  let finish: { resolve: (value: GeneralImagePublication) => void; reject: (error: Error) => void } | null = null;
  const publish = vi.fn(() => new Promise<GeneralImagePublication>((resolve, reject) => { finish = { resolve, reject }; }));
  const capture = { binding: REAL_BINDING, sourceKey: 'k1', asset };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(async () => capture), publish }, {
    createTaskId: (() => { let id = 0; return () => `task-${String(++id)}`; })(),
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    layerProgramHooks: {
      buildSceneAndAtlas: async (src, nativeSize) => {
        const working = { width: src.width, height: src.height };
        return {
          scene: { native: nativeSize, working, backdrop: 'plain' as const, subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
            parts: [{ id: 'whole-photo', kind: 'custom', label: 'Whole photo', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }],
            localSkills: 'evaluation' as const, localSkillSegmentation: true as const },
          atlas: { workingSize: working, nativeSize,
            getMask: (_part: PartRef, grid?: 'working' | 'native', roi?: { width: number; height: number }) => {
              const area = roi ?? (grid === 'native' ? nativeSize : working);
              return new Uint8Array(area.width * area.height).fill(255);
            },
            isReliable: () => true, listPicks: () => [], listParts: () => ['whole-photo'] },
        };
      },
    },
  } as Parameters<typeof createGeneralImageTaskController>[2]);
  const input = { goal: 'Brighten', assets: [asset], binding: REAL_BINDING, sourceKey: 'k1', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 20_000_000 };
  let session: ReturnType<typeof getGeneralImageCollectionRevisionSession> = null;
  let checkMs = 0;
  let handoff: unknown;
  if (kind === 'direct controller') await controller.start(input);
  else {
    vi.spyOn(collectionEditionPixels, 'reserveCollectionEditionPixels').mockResolvedValueOnce({ reservationId: 'res-1' } as never);
    vi.spyOn(collectionEditionPixels, 'cancelCollectionEditionPixelReservation').mockResolvedValue(undefined as never);
    const opened = {};
    const ports = { isCurrent: () => true, validateCurrent: async () => true, selectionIsCurrent: () => true, publicationIsCurrent: () => true,
      validateSelection: async () => { if (checkMs) await new Promise(done => setTimeout(done, checkMs)); return true; } };
    bindGeneralImageCollectionRevisionSource(opened, { ...ports, capture, memberId: 'm-1',
      edition: { schema: 'collection-edition-v1', editionId: 'ed-1', fence: 'f', manifestDigest: 'm', revision: 1, parentEditionDigest: null, state: 'draft', slots: [], contentDigest: 'cd-1' } as never,
      artifact: { artifactId: 'a-1', pngDigest: 'p-1', pngBytes: 16, pixelDigest: await digestGeneralImagePixelBytes(decodeGeneralImagePixels(asset)!), width: size, height: size } });
    session = getGeneralImageCollectionRevisionSession(opened)!;
    const store = { isCurrent: vi.fn(async () => true), commitTaskLink: vi.fn(async ({ link }: { link: unknown }) => link) } as never;
    expect(await session.start(controller, input, store)).toBe(true);
    handoff = { kind: 'revise-version', session, store, onAdded: vi.fn(), source: { ...ports, status: 'ready', capture, artifact: {}, memberId: 'm-1', edition: {} } };
    // A selection check that takes time, as the real lease check does.
    checkMs = 40;
  }
  expect(controller.getSnapshot().phase).toBe('ready');
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Brighten" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status }))}
    readAsset={vi.fn(async () => asset)} captureCurrentPhoto={vi.fn(async () => capture)} {...(handoff ? { collectionHandoff: handoff as never } : {})} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep }).disabled).toBe(false));
  const settle = (work: () => void) => act(async () => { work(); await new Promise(done => setTimeout(done, 5)); });
  return {
    controller, publish,
    /** Presses Keep when the panel offers it. */
    press: () => settle(() => { const button = screen.queryByRole<HTMLButtonElement>('button', { name: COPY.keep }); if (button) fireEvent.click(button); }),
    keep: async () => { let result!: GeneralImagePublication; await act(async () => { result = await (session ? session.keep(controller, 'human') : controller.keep('human')); }); return result; },
    publishing: () => waitFor(() => expect(finish).not.toBeNull()),
    stop: () => settle(() => { session?.stop(); controller.stop(); }),
    land: (publication: GeneralImagePublication) => settle(() => finish!.resolve(publication)),
    lose: () => settle(() => finish!.reject(new Error('lost after the write'))),
    close: () => { session?.dispose(); controller.dispose(); },
  };
}

const OUTCOMES: readonly (readonly [string, GeneralImagePublication, string])[] = [
  ['refused with no reason', { status: 'invalid' }, KEEP_COPY.invalid],
  ['refused outside the mark', { status: 'invalid', reason: PIXEL_LOCK_COPY.keepOutsideViolation }, `${PIXEL_LOCK_COPY.keepOutsideViolation} ${KEEP_COPY.next}`],
  ['refused without its area', { status: 'invalid', reason: PIXEL_LOCK_COPY.missingCanonicalRegion }, PIXEL_LOCK_COPY.missingCanonicalRegion],
  ['failed', { status: 'failed' }, KEEP_COPY.failed],
  ['stale', { status: 'stale' }, KEEP_COPY.stale],
  ['cancelled', { status: 'cancelled' }, KEEP_COPY.cancelled],
  ['unavailable', { status: 'unavailable' }, KEEP_COPY.unavailable],
  ['uncertain', { status: 'uncertain' }, KEEP_COPY.uncertain],
  ['kept before', { status: 'already-kept' }, KEEP_COPY.alreadyKept],
];

describe('a Keep that does not land says so', () => {
  it.each(OUTCOMES)('%s: one sentence beside the result', async (_name, publication, sentence) => {
    expect(generalImageKeepProblem(publication)).toBe(sentence);
    const task = await openResult(async () => publication);
    expect(said()).toEqual([]);
    await task.press();
    expect(task.controller.keep).toHaveBeenCalledTimes(1);
    expect(said()).toEqual([sentence]);
  });

  it('a Keep that throws is reported as unconfirmed, never as unchanged', async () => {
    const task = await openResult(async () => { throw new Error('lost'); });
    await task.press();
    expect(said()).toEqual([KEEP_COPY.uncertain]);
  });

  it('a press on a result that moved on says so and keeps nothing', async () => {
    const task = await openResult(async () => ({ status: 'invalid' }));
    task.set({ intentRevision: 1 }, true);
    await task.press();
    expect(task.controller.keep).not.toHaveBeenCalled();
    // The panel then draws the state the controller had already reached.
    act(() => task.set({}));
    expect(said()).toEqual([KEEP_COPY.moved]);
  });

  it('the sentence goes when the next Keep lands, and does not follow the person to another result', async () => {
    const answers: GeneralImagePublication[] = [{ status: 'failed' }, { status: 'failed' }, { status: 'published', historyEntryId: 'h', layerId: 'l', form: 'overlay',
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null }];
    const task = await openResult(async set => { const next = answers.shift()!; if (next.status === 'published') set({ phase: 'published' }); return next; });
    await task.press();
    expect(said()).toEqual([KEEP_COPY.failed]);
    act(() => task.set({ candidates: [{ ...candidate, id: 'candidate-2' }], selectedCandidateId: 'candidate-2' }));
    expect(said()).toEqual([]);
    await task.press();
    expect(said()).toEqual([KEEP_COPY.failed]);
    await task.press();
    expect(said()).toEqual([]);
  });

  it.each([
    ['stale', { terminalReason: 'source-changed' }],
    ['uncertain', { notice: { kind: 'publication-uncertain', text: 'Keep may have completed.' } }],
  ] as const)('%s: when the failure card already says it, it is said once', async (status, view) => {
    const task = await openResult(async set => { set({ phase: 'failed', ...view }); return { status }; });
    await task.press();
    expect(document.querySelector('[data-general-image-keep-problem]')).toBeNull();
    expect(document.querySelector('[data-general-image-failure-sentence],[data-general-image-failure]')?.textContent ?? document.body.textContent).toMatch(status === 'stale' ? /photo changed/iu : /History/u);
  });

  it('collection revision session: a throw from controller.keep reports uncertain, never failed', async () => {
    vi.spyOn(collectionEditionPixels, 'reserveCollectionEditionPixels').mockResolvedValueOnce({ reservationId: 'res-1' } as never);
    vi.spyOn(collectionEditionPixels, 'cancelCollectionEditionPixelReservation').mockResolvedValue(undefined as never);
    const srcPixels = encodeGeneralImagePixels(2, 2, new Uint8Array([10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255]))!;
    const srcAsset: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', ...srcPixels };
    const pixelDigest = await digestGeneralImagePixelBytes(decodeGeneralImagePixels(srcAsset)!);
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const opened = {};
    bindGeneralImageCollectionRevisionSource(opened, {
      capture: { binding, sourceKey: 'k1', asset: srcAsset },
      edition: { schema: 'collection-edition-v1', editionId: 'ed-1', fence: 'f', manifestDigest: 'm', revision: 1, parentEditionDigest: null, state: 'draft', slots: [], contentDigest: 'cd-1' } as never,
      memberId: 'm-1',
      artifact: { artifactId: 'a-1', pngDigest: 'p-1', pngBytes: 16, pixelDigest, width: 2, height: 2 },
      isCurrent: () => true,
      validateCurrent: async () => true,
      selectionIsCurrent: () => true,
      validateSelection: async () => true,
      publicationIsCurrent: () => true,
    });
    const session = getGeneralImageCollectionRevisionSession(opened)!;
    let view: GeneralImageTaskView = initialGeneralImageTaskView();
    const listeners = new Set<() => void>();
    const controller = {
      getSnapshot: () => view,
      subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
      start: vi.fn(async () => {
        view = { ...ready, taskId: 'task-rev', assignmentId: 'a-rev', source: srcAsset, candidates: [{ ...candidate, pixels: srcAsset }], selectedCandidateId: candidate.id };
        listeners.forEach(l => l());
      }),
      keep: vi.fn(async () => { throw new Error('keep threw during publish'); }),
      answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(),
      hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), proceed: vi.fn(async () => {}),
      continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn(),
    } as GeneralImageTaskController;
    const store = {
      isCurrent: vi.fn(async () => true),
      commitTaskLink: vi.fn(async ({ link }: { link: unknown }) => link),
    } as never;
    expect(await session.start(controller, { goal: 'Fix', assets: [srcAsset], binding, sourceKey: 'k1', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 }, store)).toBe(true);
    const publication = await session.keep(controller, 'human');
    expect(publication).toEqual({ status: 'uncertain' });
    expect(generalImageKeepProblem(publication)).toBe(KEEP_COPY.uncertain);
    expect(await session.keep(controller, 'human')).toEqual({ status: 'uncertain' });
    expect(controller.keep).toHaveBeenCalledTimes(1);
    expect(generalImageKeepProblem(publication)).not.toContain('Your photo has not changed');
    session.dispose();
  });

  it.each([true, false])('collection revision session: addReplacement keeps parent sourceAiMade on non-AI edits (switch=%s)', async (markOn) => {
    chooseAiMark(markOn);
    try {
      vi.spyOn(collectionEditionPixels, 'reserveCollectionEditionPixels').mockResolvedValueOnce({ reservationId: 'res-ai' } as never);
      vi.spyOn(collectionEditionPixels, 'retainCollectionEditionPixels').mockResolvedValueOnce(undefined);
      vi.spyOn(collectionEditionPixels, 'cancelCollectionEditionPixelReservation').mockResolvedValue(undefined as never);
      const srcPixels = encodeGeneralImagePixels(2, 2, new Uint8Array([10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255]))!;
      const srcAsset: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', ...srcPixels };
      const pixelDigest = await digestGeneralImagePixelBytes(decodeGeneralImagePixels(srcAsset)!);
      const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 };
      const artifact = { artifactId: 'a-1', pngDigest: 'a'.repeat(64), pngBytes: 16, pixelDigest, width: 2, height: 2 };
      const edition = await sealCollectionEdition({
        schema: 'collection-edition-v1', editionId: 'ed-1', fence, manifestDigest: 'b'.repeat(64), revision: 1, parentEditionDigest: null, state: 'draft',
        slots: [{ memberId: 'm-1', groupId: null, label: 'Photo', sourceDigest: 'c'.repeat(64), artifact: { identity: artifact, origin: { kind: 'collection-result', resultDigest: 'd'.repeat(64), deliveryIntentId: null } }, reviews: [], selectionReason: 'initial' }],
      });
      vi.spyOn(collectionEditionPersistence, 'collectionEditionAccessFence').mockReturnValue(fence);
      const binding = { documentId: 'doc', revision: 1, generation: 1 };
      const opened = {};
      bindGeneralImageCollectionRevisionSource(opened, {
        capture: { binding, sourceKey: 'k1', asset: srcAsset },
        edition, memberId: 'm-1', artifact, sourceAiMade: 'part',
        isCurrent: () => true, validateCurrent: async () => true,
        selectionIsCurrent: () => true, validateSelection: async () => true,
        publicationIsCurrent: () => true,
      });
      const session = getGeneralImageCollectionRevisionSession(opened)!;
      let view: GeneralImageTaskView = initialGeneralImageTaskView();
      const listeners = new Set<() => void>();
      const published: GeneralImagePublication = { status: 'published', historyEntryId: 'h-1', layerId: 'l-1', form: 'overlay', binding, sourceKey: 'k2' };
      const controller = {
        getSnapshot: () => view,
        subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
        start: vi.fn(async () => {
          view = { ...ready, taskId: 'task-rev', assignmentId: 'a-rev', source: srcAsset, candidates: [{ ...candidate, pixels: srcAsset }], selectedCandidateId: candidate.id };
          listeners.forEach(l => l());
        }),
        keep: vi.fn(async () => {
          view = { ...view, steps: [{ step: 1, taskId: 'task-rev', candidateId: candidate.id, historyEntryId: 'h-1', layerId: 'l-1', form: 'overlay', sourceKey: 'k2', binding, basis: 'human', candidateDigest: pixelDigest, requirementIds: [], changedPixels: 1, previewDataUrl: null }] };
          return published;
        }),
        answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(),
        hold: vi.fn(() => false), resume: vi.fn(async () => {}), setPace: vi.fn(), selectCandidate: vi.fn(), proceed: vi.fn(async () => {}),
        continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn(),
      } as GeneralImageTaskController;
      const store = {
        isCurrent: vi.fn(async () => true),
        commitTaskLink: vi.fn(async ({ link }: { link: unknown }) => link),
        read: vi.fn(async () => edition),
        commit: vi.fn(async ({ edition: next }: { edition: unknown }) => next),
      } as never;
      expect(await session.start(controller, { goal: 'Tone', assets: [srcAsset], binding, sourceKey: 'k1', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 }, store)).toBe(true);
      expect(await session.keep(controller, 'human')).toEqual(published);
      const added = await session.addReplacement(store, 'local tone adjustment');
      expect(added).not.toBeNull();
      const pngBytes = await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(added!.png);
      });
      expect(pngAiMark(pngBytes)).toBe(markOn ? 'part' : undefined);
      session.dispose();
    } finally {
      chooseAiMark(true);
    }
  });

  it('when Keep fails and moves to failed phase, does not tell the user to "Press Keep again" when no Keep button exists', async () => {
    const task = await openResult(async set => {
      set({ phase: 'failed', terminalReason: 'internal', error: 'The result could not be checked before it was kept.' });
      return { status: 'failed' };
    });
    await task.press();
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    const alerts = said();
    expect(alerts.length).toBe(1);
    expect(alerts[0]).not.toContain('Press Keep again');
  });

  it('typed "keep it" on a settled upscale result not on the photo does not falsely say "still changing"', async () => {
    const upscaleCandidate: GeneralImageCandidate = { ...candidate, upscale: true };
    const task = await openResult(async () => ({ status: 'invalid' }));
    act(() => task.set({ candidates: [upscaleCandidate], selectedCandidateId: upscaleCandidate.id, phase: 'ready' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'keep it' } });
    fireEvent.submit(input.closest('form')!);
    expect(task.controller.keep).not.toHaveBeenCalled();
    const alerts = said();
    expect(alerts.length).toBe(1);
    expect(alerts[0]).not.toContain('still changing');
  });
});

describe.each(['direct controller', 'collection revision'] as const)('"Your photo has not changed" needs proof: %s', kind => {
  const unchanged = 'Your photo has not changed';

  it('a double press says nothing while the first Keep runs, and a press after it landed says it was kept', async () => {
    const task = await openReal(kind);
    await task.press();
    await task.press();
    expect(said()).toEqual([]);
    // The Keep itself names the case, whoever asks.
    expect(await task.keep()).toEqual({ status: 'running' });
    await task.publishing();
    await task.press();
    expect(said()).toEqual([]);
    expect(await task.keep()).toEqual({ status: 'running' });
    await task.land(PUBLISHED);
    await waitFor(() => expect(task.controller.getSnapshot().phase).toBe('published'));
    expect(said()).toEqual([]);
    await waitFor(async () => expect(await task.keep()).toEqual({ status: 'already-kept' }));
    expect(task.publish).toHaveBeenCalledTimes(1);
    task.close();
  });

  it('Stop during publish: a press says nothing until the outcome is known, then the outcome', async () => {
    const task = await openReal(kind);
    await task.press();
    await task.publishing();
    await task.stop();
    await task.press();
    expect(said()).toEqual([]);
    expect(await task.keep()).toEqual({ status: 'running' });
    await task.land(PUBLISHED);
    await waitFor(async () => expect(await task.keep()).toEqual({ status: 'already-kept' }));
    await task.press();
    expect(document.body.textContent).not.toContain(unchanged);
    expect(task.publish).toHaveBeenCalledTimes(1);
    task.close();
  });

  it('Stop during publish that the photo refused in time may say it, because nothing landed', async () => {
    const task = await openReal(kind);
    await task.press();
    await task.publishing();
    await task.stop();
    await task.land({ status: 'cancelled' });
    await waitFor(() => expect(said().join(' ')).toContain(unchanged));
    task.close();
  });

  it.each(['before', 'after'] as const)('publish throws %s Stop: unconfirmed on this press and on every later one', async order => {
    const task = await openReal(kind);
    await task.press();
    await task.publishing();
    if (order === 'before') { await task.lose(); await task.stop(); } else { await task.stop(); await task.lose(); }
    await waitFor(() => expect(task.controller.getSnapshot().notice?.kind).toBe('publication-uncertain'));
    for (let press = 0; press < 2; press += 1) {
      await task.press();
      expect(await task.keep()).toEqual({ status: 'uncertain' });
      expect(document.body.textContent).toMatch(/History/u);
      expect(document.body.textContent).not.toContain(unchanged);
    }
    expect(task.publish).toHaveBeenCalledTimes(1);
    task.close();
  });
});

it('a press the panel refuses itself stays unconfirmed after an unconfirmed Keep', async () => {
  const task = await openResult(async () => ({ status: 'uncertain' }));
  await task.press();
  for (let press = 0; press < 2; press += 1) {
    task.set({ intentRevision: press + 1 }, true);
    await task.press();
    act(() => task.set({}));
    expect(said()).toEqual([KEEP_COPY.uncertain]);
  }
  expect(task.controller.keep).toHaveBeenCalledTimes(1);
});

describe.each([['no Keep before', false], ['an unconfirmed Keep before', true]] as const)('a press the panel refuses, with %s', (_name, before) => {
  const expected = before ? KEEP_COPY.uncertain : KEEP_COPY.invalid;

  it('typed "keep it" on an enlarge result that cannot be kept', async () => {
    const enlarged: GeneralImageCandidate = { ...candidate, upscale: true };
    const task = await openResult(async () => ({ status: 'uncertain' }));
    act(() => task.set({ candidates: [enlarged] }));
    if (before) await task.press();
    act(() => task.set({ candidates: [{ ...enlarged, hardChecks: 'failed' }] }));
    for (let press = 0; press < 2; press += 1) {
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'keep it' } });
      fireEvent.submit(input.closest('form')!);
      expect(said()).toEqual([expected]);
    }
  });

  it('Keep and Finish on a result that is no longer a partial one', async () => {
    useEditorStore.setState({ document: createBlankDocument(1, 1, 'Photo') });
    try {
      const task = await openResult(async () => ({ status: 'uncertain' }));
      act(() => task.set({ phase: 'partial' }));
      if (before) await task.press();
      task.set({ phase: 'ready' }, true);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_FAILURE_CARD_COPY.keepAndHeal })); });
      expect(said()).toEqual([expected]);
      expect(task.controller.keep).toHaveBeenCalledTimes(before ? 1 : 0);
    } finally { useEditorStore.setState({ document: null }); }
  });
});
