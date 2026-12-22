// @vitest-environment jsdom
// The result is drawn over the capture read last. During Continue Request, and when an area is marked in answer to a
// question, it is the running task that reads the photo, not the follow-up session.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';
import { rememberGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { completeAskAreaMarkedGesture, resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { generalImageLiveCapture } from './generalImageAreaPreview';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';

const drawn = vi.hoisted(() => [] as { source: unknown; capture: unknown }[]);
vi.mock('./GeneralImageCanvasResult', async load => ({
  ...await load<typeof import('./GeneralImageCanvasResult')>(),
  GeneralImageCanvasProgress: (props: { sourceSize: unknown; sourceCapture: unknown }) => {
    drawn.push({ source: props.sourceSize, capture: props.sourceCapture });
    return null;
  },
}));

const STATUS: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };

function photo(red: number, width = 2, height = 1): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) bytes.set([red, 20, 30, 255], i);
  return { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, bytes)! };
}

function session() {
  let revision = 1, current = photo(10), plans = 0, tasks = 0;
  const read = (): GeneralImageCapture => {
    const capture = Object.freeze({ asset: current, binding: Object.freeze({ documentId: 'doc', revision, generation: 1 }), sourceKey: `key-${String(revision)}` });
    rememberGeneralImageInspectionCapture(capture);
    return capture;
  };
  const sent = read();
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(STATUS),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      plans += 1;
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', intent: [{ id: `int-${String(plans)}`, say: 'Brighten.', layerId: `l-${String(plans)}` }], queries: [],
        pre: [{ id: `l-${String(plans)}`, kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 + plans * 0.2 }, opacity: 1 } }],
        reframe: null, post: [], summary: 'Brighten.',
      });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => read()),
    registerCanonicalRegion: vi.fn(async () => 'region'),
    publish: vi.fn(async publication => {
      revision += 1;
      current = { ...current, ...publication.pixels };
      return { status: 'published' as const, historyEntryId: `h-${String(revision)}`, layerId: 'photo', form: publication.form, binding: { documentId: 'doc', revision, generation: 1 }, sourceKey: `key-${String(revision)}` };
    }),
  };
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(tasks += 1)}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  const input: GeneralImageTaskInput = { goal: 'Brighten photo', assets: [sent.asset], binding: sent.binding, sourceKey: sent.sourceKey, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 };
  const followups = generalImageFollowups(controller)!;
  const live = () => generalImageLiveCapture(followups, controller.getSnapshot().source, sent).binding.revision;
  /** The capture's revision at every change the screen hears of while a continued pass runs, with whether a draft shows. */
  const duringContinue = async (words: string) => {
    const before = controller.getSnapshot().taskId, seen: { draft: boolean; revision: number }[] = [];
    const stop = controller.subscribe(() => {
      const view = controller.getSnapshot();
      if (view.taskId !== before) seen.push({ draft: view.candidates.length > 0, revision: live() });
    });
    await controller.continueAssignment(words);
    stop();
    return seen;
  };
  return { controller, followups, input, live, duringContinue };
}

afterEach(() => { cleanup(); resetAskAreaState(); drawn.length = 0; act(() => useEditorStore.setState({ document: null })); });

describe('Continue Request', () => {
  it('uses the capture it starts from for the whole pass, after a Keep', async () => {
    const { controller, input, live, duringContinue } = session();
    await controller.start(input);
    expect((await controller.keep('human')).status).toBe('published');
    const seen = await duringContinue('Brighten again');
    expect(seen.some(entry => entry.draft)).toBe(true);
    expect(seen.filter(entry => entry.revision !== 2)).toEqual([]);
    expect(live()).toBe(2);
    controller.dispose();
  });

  it('uses it after a second request and a second Keep too, and for a refinement after it', async () => {
    const { controller, followups, input, live, duringContinue } = session();
    await controller.start(input);
    await controller.keep('human');
    await followups.send('Brighten more');
    expect(live()).toBe(2);
    expect((await controller.keep('human')).status).toBe('published');
    const seen = await duringContinue('Brighten once more');
    expect(seen.some(entry => entry.draft)).toBe(true);
    expect(seen.filter(entry => entry.revision !== 3)).toEqual([]);
    await followups.send('A little more');
    expect(live()).toBe(3);
    controller.dispose();
  });
});

describe('an area marked in answer to a question', () => {
  it('is drawn as an area from the first moment its pass shows', async () => {
    const doc = { ...createBlankDocument(4, 4, 'Photo'), id: 'doc', revision: 1 };
    act(() => useEditorStore.setState({ document: doc }));
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const whole: GeneralImageCapture = { binding, sourceKey: 'key', asset: photo(10, 4, 4) };
    const area: GeneralImageCapture = { binding, sourceKey: 'key', asset: photo(10, 1, 1), selectionMask: { ...photo(0, 1, 1), id: 'selection', role: 'mask' },
      areaEdit: { documentWidth: 4, documentHeight: 4, requestWidth: 1, requestHeight: 1, cropped: true, cropRect: { x: 1, y: 1, width: 1, height: 1 }, maskBounds: { x: 1, y: 1, width: 1, height: 1 },
        scaleX: 1, scaleY: 1, linearScale: 1, pixelRetention: 1, sourceAreaPixels: 1, effectiveAreaPixels: 1, effectiveAreaWidth: 1, effectiveAreaHeight: 1 } };
    rememberGeneralImageInspectionCapture(whole); rememberGeneralImageInspectionCapture(area);
    let view: GeneralImageTaskView = { ...initialGeneralImageTaskView(), source: whole.asset };
    const listeners = new Set<() => void>();
    const set = (patch: Partial<GeneralImageTaskView>) => { view = { ...view, ...patch }; for (const listener of listeners) listener(); };
    const task = { getSnapshot: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      setPace: vi.fn(), stop: vi.fn(), dispose: vi.fn(),
      // As the task controller does: the pass on the area starts, and the answer settles without waiting for it.
      answer: vi.fn(async () => { set({ taskId: 'task-2', intentRevision: view.intentRevision + 1, phase: 'planning', question: null, source: area.asset }); }),
    } as unknown as GeneralImageTaskController;
    const controller = createGeneralImageFollowupController(() => task, {} as GeneralImageCanvasPort);
    set({ taskId: 'task-1', phase: 'needs-input', question: { text: PIXEL_LOCK_COPY.showAreaHeadline, needsArea: true, options: [] } });
    render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" onClose={vi.fn()} readAsset={vi.fn(async () => whole.asset)}
      captureCurrentPhoto={vi.fn().mockResolvedValueOnce(whole).mockResolvedValue(area)} pairWorker={vi.fn(async () => ({ controller, status: STATUS }))} /></TooltipProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto })); });
    fireEvent.change(await screen.findByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByText(PIXEL_LOCK_COPY.showAreaHeadline)).toBeTruthy());
    const alpha = new Float32Array(16); alpha[5] = 1;
    act(() => completeAskAreaMarkedGesture({ documentId: 'doc', revision: 1, width: 4, height: 4 }, alpha));
    drawn.length = 0;
    // Outside act, so React draws when it would in the browser.
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      screen.getByRole('button', { name: PIXEL_LOCK_COPY.useMarkedArea }).click();
      await vi.waitFor(() => expect(drawn.length).toBeGreaterThan(0));
      await new Promise(resolve => { setTimeout(resolve, 50); });
    } finally { environment.IS_REACT_ACT_ENVIRONMENT = true; }
    const onArea = drawn.filter(entry => entry.source === area.asset);
    expect(onArea.length).toBeGreaterThan(0);
    expect(onArea.filter(entry => entry.capture !== area).length).toBe(0);
  });
});
