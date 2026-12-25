// @vitest-environment jsdom
// The result is drawn over the capture read last. During Continue Request, and when an area is marked in answer to a
// question, it is the running task that reads the photo, not the follow-up session.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups, type GeneralImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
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
import { generalImageLiveCapture, generalImageShownPixels } from './generalImageAreaPreview';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
// Loaded with the file: these modules would otherwise load inside a test's own wait.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import '@/ui/automation/agentRun/generalImage/EngineDoor';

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
  let plans = 0, tasks = 0, keys = 1;
  // As in the editor: Undo brings the old revision number back, and every step, Undo and Redo included, makes earlier captures unreadable.
  let now = { revision: 1, pixels: photo(10) }, key = 'key-1';
  const undone: (typeof now)[] = [], done: (typeof now)[] = [];
  const move = (next: typeof now) => { now = next; key = `key-${String(keys += 1)}`; };
  const read = (): GeneralImageCapture => {
    const capture = Object.freeze({ asset: { ...now.pixels }, binding: Object.freeze({ documentId: 'doc', revision: now.revision, generation: 1 }), sourceKey: key });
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
      done.push(now);
      move({ revision: now.revision + 1, pixels: { ...now.pixels, ...publication.pixels } });
      return { status: 'published' as const, historyEntryId: key, layerId: 'photo', form: publication.form, binding: { documentId: 'doc', revision: now.revision, generation: 1 }, sourceKey: key };
    }),
  };
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(tasks += 1)}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  const input: GeneralImageTaskInput = { goal: 'Brighten photo', assets: [sent.asset], binding: sent.binding, sourceKey: sent.sourceKey, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 };
  const followups = generalImageFollowups(controller)!;
  const live = () => generalImageLiveCapture(followups, controller.getSnapshot().source, sent).sourceKey;
  /** The capture's key at every change the screen hears of while a continued pass runs, with whether a draft shows. */
  const duringContinue = async (words: string) => {
    const before = controller.getSnapshot().taskId, seen: { draft: boolean; key: string | null }[] = [];
    const stop = controller.subscribe(() => {
      const view = controller.getSnapshot();
      if (view.taskId !== before) seen.push({ draft: view.candidates.length > 0, key: live() });
    });
    await controller.continueAssignment(words);
    stop();
    return seen;
  };
  const undo = () => { undone.push(now); move(done.pop()!); };
  const redo = () => { done.push(now); move(undone.pop()!); };
  const edit = () => { move({ revision: now.revision + 1, pixels: photo(77) }); };
  return { controller, followups, input, live, duringContinue, undo, redo, edit, worker, canvas, key: () => key };
}

afterEach(() => { cleanup(); resetAskAreaState(); drawn.length = 0; act(() => useEditorStore.setState({ document: null })); });

describe('Continue Request', () => {
  it('uses the capture it starts from for the whole pass, after a Keep', async () => {
    const { controller, input, live, duringContinue } = session();
    await controller.start(input);
    expect((await controller.keep('human')).status).toBe('published');
    const seen = await duringContinue('Brighten again');
    expect(seen.some(entry => entry.draft)).toBe(true);
    expect(seen.filter(entry => entry.key !== 'key-2')).toEqual([]);
    expect(live()).toBe('key-2');
    controller.dispose();
  });

  it('uses it after a second request and a second Keep too, and for a refinement after it', async () => {
    const { controller, followups, input, live, duringContinue } = session();
    await controller.start(input);
    await controller.keep('human');
    await followups.send('Brighten more');
    expect(live()).toBe('key-2');
    expect((await controller.keep('human')).status).toBe('published');
    const seen = await duringContinue('Brighten once more');
    expect(seen.some(entry => entry.draft)).toBe(true);
    expect(seen.filter(entry => entry.key !== 'key-3')).toEqual([]);
    await followups.send('A little more');
    expect(live()).toBe('key-3');
    controller.dispose();
  });
});

describe('Undo lowers the revision number', () => {
  type Session = ReturnType<typeof session>;
  const twoKeeps = async (x: Session) => {
    await x.controller.start(x.input); await x.controller.keep('human');
    await x.followups.send('Brighten more'); await x.controller.keep('human');
  };
  it.each<[string, (x: Session) => Promise<void>, ((x: Session) => void)[]]>([
    ['one Keep undone', async x => { await x.controller.start(x.input); await x.controller.keep('human'); }, [x => x.undo()]],
    ['the second of two undone', twoKeeps, [x => x.undo()]],
    ['both undone', twoKeeps, [x => x.undo(), x => x.undo()]],
    ['both undone and one redone', twoKeeps, [x => x.undo(), x => x.undo(), x => x.redo()]],
    ['both undone, then an edit', twoKeeps, [x => x.undo(), x => x.undo(), x => x.edit()]],
  ])('Continue uses the capture it starts from: %s', async (_name, before, steps) => {
    const x = session();
    await before(x);
    for (const step of steps) step(x);
    const seen = await x.duringContinue('Again');
    expect(seen.some(entry => entry.draft)).toBe(true);
    expect(seen.filter(entry => entry.key !== x.key())).toEqual([]);
    expect(x.live()).toBe(x.key());
    x.controller.dispose();
  });

  it('keeps the newest capture when Continue stops before it reads the photo', async () => {
    const x = session();
    await x.controller.start(x.input);
    await x.controller.keep('human');
    await x.followups.strength(0.5);
    expect(x.live()).toBe('key-2');
    expect((await x.controller.keep('human')).status).toBe('published');
    const task = x.controller.getSnapshot().taskId;
    vi.mocked(x.canvas.capture).mockResolvedValueOnce(null);
    await x.controller.continueAssignment('Again');
    expect(x.controller.getSnapshot().taskId).toBe(task);
    expect(x.live()).toBe('key-2');
    x.controller.dispose();
  });

  it('stays on the capture of the running pass when the photo is undone under it, and takes a new one after', async () => {
    const x = session();
    await x.controller.start(x.input);
    await x.controller.keep('human');
    const plan = vi.mocked(x.worker.propose).getMockImplementation()!;
    vi.mocked(x.worker.propose).mockImplementationOnce((request, signal) => { x.undo(); return plan(request, signal); });
    const seen = await x.duringContinue('Again');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter(entry => entry.key !== 'key-2')).toEqual([]);
    expect(x.key()).toBe('key-3');
    x.controller.stop();
    expect((await x.duringContinue('Once more')).filter(entry => entry.key !== 'key-3')).toEqual([]);
    x.controller.dispose();
  });

  it('does not go back to an earlier capture when a request is tried again', async () => {
    const x = session();
    await x.controller.start(x.input);
    await x.controller.keep('human');
    await x.followups.strength(0.5);
    await x.followups.send('try again');
    expect(x.live()).toBe('key-2');
    x.controller.dispose();
  });
});

describe('the capture and pixels the photo is drawn from', () => {
  const read = (revision: number, documentId = 'doc'): GeneralImageCapture => ({ binding: { documentId, revision, generation: 1 }, sourceKey: `key-${String(revision)}`, asset: photo(10) });
  const full = photo(1), own = photo(2);
  const sessionWith = (capture: GeneralImageCapture | null) => ({ capture: () => capture, pixels: () => full }) as unknown as GeneralImageFollowups;

  it('never takes another document, and does not prepare the same reading twice', () => {
    const sent = read(1), again = read(2);
    expect(generalImageLiveCapture(sessionWith(again), null, sent)).toBe(again);
    expect(generalImageLiveCapture(sessionWith(read(1)), null, sent)).toBe(sent);
    expect(generalImageLiveCapture(sessionWith(read(2, 'other')), null, sent)).toBe(sent);
  });

  it('shows the session result as it is, and a reframed or enlarged result as it was made', () => {
    expect(generalImageShownPixels({ pixels: own }, sessionWith(null))).toBe(full);
    expect(generalImageShownPixels({ pixels: own }, null)).toBe(own);
    expect(generalImageShownPixels({ pixels: own, upscale: {} } as never, sessionWith(null))).toBe(own);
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
