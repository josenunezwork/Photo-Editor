// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

// The real path from a mark on the photo to the network: overlay, pick, selector, client, worker module and runtime.
// Only LiteRT, the worker thread itself and `fetch` are stand-ins, so `fetch` sees exactly what the app would request.
const { workerSelf, createWorker, gpu, quickMask } = vi.hoisted(() => {
  type Port = { onmessage: ((event: unknown) => void) | null };
  const quickMask = new Float32Array(200 * 150).fill(0.25);
  const prompt = { onmessage: null, onerror: null, onmessageerror: null, terminate: () => undefined,
    postMessage: (data: unknown) => { setTimeout(() => workerSelf.onmessage?.({ data })); } } as Port;
  const workerSelf = { location: new URL(document.baseURI), onmessage: null as Port['onmessage'],
    postMessage: (data: unknown) => { setTimeout(() => prompt.onmessage?.({ data })); } };
  /** The bundled subject worker behind the quick pick: it answers every click with the same mask. */
  const quickWorker = () => {
    const port = { onmessage: null, onerror: null, terminate: () => undefined, postMessage: ({ id, kind }: { id: number; kind: string }) => {
      setTimeout(() => port.onmessage?.({ data: { id, ok: true, kind, prepared: true, pick: { mask: quickMask, fellBack: false } } }));
    } } as Port;
    return port;
  };
  return { workerSelf, quickMask, gpu: { supported: true }, createWorker: (url: string) => (url.includes('promptSegmentation') ? prompt : quickWorker()) };
});
vi.mock('@/ui/canvas/segmentation-lazy/createLiteRtWorker', () => ({ createLiteRtWorker: createWorker, loadWasmOnce: async () => undefined, compileForCpu: vi.fn() }));
vi.mock('@litertjs/core', () => ({ isWebGPUSupported: () => gpu.supported, loadLiteRt: async () => undefined, loadAndCompile: vi.fn(), Tensor: class {} }));

const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { AskAreaComposerBar, preloadAskMarkMenu } = await import('./AskAreaComposerBar');
const { ASK_AREA_CONTEXT_EVENT, resetAskAreaMenuForTests } = await import('./askAreaMenu');
const { beginAskAreaPendingRequest, getAskAreaRawState, clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskAreaToolMode, setAskMarkedArea, subscribeAskAreaPendingRequestComplete } = await import('./askAreaState');
const { prefetchAskAreaSelector, resetAskAreaSelectorPrefetchForTests } = await import('./askAreaSegmentation');
const { holdSendForWaitingMark } = await import('./askAreaFinderQuestion');
const { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } = await import('./askAreaSelectorDownload');
const { resetAskObjectSelectorForTests } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
const { promptObjectModelAllowed } = await import('@/lib/segmentation/promptObjectModelChoice');

const W = 200, H = 150;
const QUESTION = 'To outline the object you mark, Ask needs a one-time 97 MB download. It runs on this device.';
const WITHOUT = 'Without the download, Ask outlines objects less exactly. You can still brush over the part to change.';
const MODEL_URLS = Object.values(PROMPT_OBJECT_MODEL.files).map(file => file.url).sort();
const sample = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });
/** Answers nothing until the test ends it, as a slow download does; an abort rejects it. */
const fetchSpy = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')));
}));
let workspace: HTMLElement;
const composerRef = createRef<HTMLTextAreaElement>();

const pointer = (type: string, x: number, y: number) =>
  fireEvent(document.querySelector('[data-ask-area-surface]')!, new MouseEvent(type, { button: 0, clientX: x, clientY: y, bubbles: true }));
const point = () => { act(() => setAskAreaToolMode('point')); pointer('pointerdown', 20, 15); };
const stroke = () => {
  act(() => setAskAreaToolMode('brush'));
  pointer('pointerdown', 70, 75); pointer('pointermove', 130, 75); pointer('pointerup', 130, 75);
};
const liveClick = () => {
  for (const type of ['pointerdown', 'pointerup']) fireEvent(workspace, new MouseEvent(type, { button: 0, clientX: 20, clientY: 15, bubbles: true }));
};
const keyboardMark = () => {
  act(() => setAskAreaToolMode('point'));
  const surface = document.querySelector<HTMLElement>('[data-ask-area-surface]')!;
  act(() => surface.focus());
  fireEvent.keyDown(surface, { key: 'ArrowRight' });
  fireEvent.keyDown(surface, { key: 'Enter' });
};
const rightClick = () => act(() => {
  const documentId = useEditorStore.getState().document!.id;
  window.dispatchEvent(new CustomEvent(ASK_AREA_CONTEXT_EVENT, { cancelable: true, detail: { documentId, x: 20, y: 15, layerIds: ['a'], pickLayer: vi.fn() } }));
});
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const asked = () => screen.findByText(QUESTION, { selector: 'p' });
/** Long enough for the worker round trips a request would need. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });

beforeAll(async () => {
  vi.stubGlobal('self', workerSelf);
  await import('@/ui/canvas/segmentation-lazy/promptSegmentation.worker');
  await preloadAskMarkMenu();
});
beforeEach(() => {
  vi.stubGlobal('self', workerSelf);
  localStorage.clear();
  gpu.supported = true;
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, put: async () => undefined, delete: async () => false }) });
  vi.stubGlobal('navigator', { gpu: {}, platform: 'MacIntel', userAgent: 'test', onLine: true, maxTouchPoints: 0 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() => {
    useEditorStore.setState({ activeTool: 'move', viewport: { ...useEditorStore.getState().viewport, zoom: 1, panX: 0, panY: 0 } });
    useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo'));
  });
  render(<TooltipProvider><AskAreaComposerBar includeTools /><textarea data-ask-composer="true" ref={composerRef} /><AskAreaCanvasOverlay active composerRef={composerRef} sampleMergedPixels={sample} /></TooltipProvider>);
});
afterEach(async () => {
  cleanup();
  act(() => { resetAskAreaSelectorPrefetchForTests(); resetAskAreaState(); resetAskAreaMenuForTests(); });
  resetAskObjectSelectorForTests();
  await settle();
  workspace.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchSpy.mockClear();
  act(() => useEditorStore.getState().setDocument(null));
});

it.each([
  ['a Brush stroke', stroke], ['a Point click', point], ['a click on the photo with no tool armed', liveClick],
  ['Enter on the keyboard box', keyboardMark], ['a right-click on the photo', rightClick],
])('%s asks first; Download then requests only the three pinned files', async (_name, mark) => {
  mark();
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
  await asked();
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();

  press('Download');
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
  expect(fetchSpy.mock.calls.map(([url]) => url).sort()).toEqual(MODEL_URLS);
  for (const [, init] of fetchSpy.mock.calls) {
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  }
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
});

it('a clicked mark keeps its ring but shows no working light while the question waits for the person', async () => {
  point();
  await asked();
  expect(document.querySelector('[data-ask-area-finding="point"]')).not.toBeNull();
  expect(document.querySelector('[data-energy-live]')).toBeNull();
  press('Download');
  await waitFor(() => expect(document.querySelector('[data-energy-live]')).not.toBeNull());
});

it('arming Brush or Point, and the prefetch itself, request nothing and ask nothing', async () => {
  act(() => setAskAreaToolMode('brush'));
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
  act(() => setAskAreaToolMode('point'));
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
  await expect(prefetchAskAreaSelector()).resolves.toBe(false);
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(document.querySelector('[data-object-model-ask]')).toBeNull();
  expect(document.querySelector('[data-ask-area-selector-progress]')).toBeNull();
});

it('a brushed area is there while the question waits, and stays as brushed after Not Now', async () => {
  stroke();
  const brushed = getAskAreaRawState().entry!.featheredMask;
  await asked();
  press('Not Now');
  await settle();
  expect(getAskAreaRawState().entry!.featheredMask).toBe(brushed);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('Send is held for a click that marks nothing yet, not for a stroke that is already the area', async () => {
  stroke();
  await asked();
  expect(holdSendForWaitingMark(false)).toBe(false);
  act(() => clearAskMarkedArea(useEditorStore.getState().document));
  await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
  point();
  await asked();
  let held = false;
  act(() => { held = holdSendForWaitingMark(false); });
  expect(held).toBe(true);
  expect(getAskAreaRawState().entry).toBeNull();
  press('Not Now');
  await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask));
  expect(holdSendForWaitingMark(false)).toBe(false);
});

it('the way back opens the question again and downloads only on its own press', async () => {
  point();
  await asked();
  press('Not Now');
  await screen.findByText(WITHOUT);
  press('Download…');
  await asked();
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
  press('Download');
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
});

it('Cancel stops the download, takes the yes back, and arming a tool again requests nothing', async () => {
  point();
  await asked();
  press('Download');
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
  expect(promptObjectModelAllowed()).toBe(true);
  press('Cancel');
  await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask));
  expect(fetchSpy.mock.calls.every(([, init]) => init.signal!.aborted)).toBe(true);
  expect(promptObjectModelAllowed()).toBe(false);
  act(() => setAskAreaToolMode('brush'));
  await settle();
  expect(fetchSpy).toHaveBeenCalledTimes(3);
});

it('a saved yes is not asked again', async () => {
  localStorage.setItem('gimpshop.objectFinderAllowed.v1', '1');
  act(() => setAskAreaToolMode('point'));
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
  expect(screen.queryByText(QUESTION)).toBeNull();
});

it('the look model’s yes is not a yes to this one', async () => {
  localStorage.setItem('gimpshop.objectModelAllowed.v1', '1');
  point();
  await asked();
  await settle();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('Escape and Clear take the question away with the mark that needed it', async () => {
  point();
  await asked();
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
  stroke();
  await asked();
  act(() => clearAskMarkedArea(useEditorStore.getState().document));
  await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
  expect(fetchSpy).not.toHaveBeenCalled();
});

it.each([
  ['Point is turned off', () => setAskAreaToolMode('idle')],
  ['another photo opens', () => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Another photo'))],
])('the question goes when its click can no longer mark: %s', async (_name, change) => {
  point();
  await asked();
  act(change);
  await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
  await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));
  expect(getAskAreaRawState().entry).toBeNull();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('takes no answer from the second press of a double click on the way back', async () => {
  point();
  await asked();
  press('Not Now');
  await screen.findByText(WITHOUT);
  press('Download…');
  await asked();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }), { detail: 2 });
  await settle();
  expect(promptObjectModelAllowed()).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(screen.getByText(QUESTION, { selector: 'p' })).toBeTruthy();
});

it('a failed download says so, and Try Again is the person’s press', async () => {
  fetchSpy.mockImplementationOnce(async () => new Response('no', { status: 404 }));
  point();
  await asked();
  press('Download');
  await screen.findByRole('button', { name: 'Try Again' });
  const before = fetchSpy.mock.calls.length;
  await settle();
  expect(fetchSpy).toHaveBeenCalledTimes(before);
  expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask);
  press('Try Again');
  await waitFor(() => expect(fetchSpy.mock.calls.length).toBeGreaterThan(before));
});

const FINDING = 'Your mark is still being found, so it is not included yet. Wait a moment, or press Send again to send without it.';
const send = () => { let held = false; act(() => { held = holdSendForWaitingMark(false); }); return held; };
const activeArea = () => resolveActiveAskArea(useEditorStore.getState().document);
/** The next press comes well after the last one. */
const later = () => { const at = Date.now() + 1_000; vi.spyOn(Date, 'now').mockImplementation(() => at); };
/** A click whose object finder is on its way (its download never ends by itself), over an older mark. */
const findOverOldMark = async () => {
  localStorage.setItem('gimpshop.objectFinderAllowed.v1', '1');
  const { id, revision } = useEditorStore.getState().document!;
  const old = new Float32Array(W * H).fill(1, 0, 900);
  act(() => setAskMarkedArea({ documentId: id, revision, width: W, height: H }, old));
  liveClick();
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
  return old;
};

it('a press while the click is being found is held; the mark landing takes the sentence away', async () => {
  await findOverOldMark();
  expect(send()).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe(FINDING);
  expect(activeArea().hasArea).toBe(false);
  press('Cancel');
  await waitFor(() => expect(activeArea().featheredMask).toBe(quickMask));
  await waitFor(() => expect(screen.queryByText(FINDING)).toBeNull());
  // A press already on its way when the hold ended is not taken; the next one is.
  expect(send()).toBe(true);
  later();
  expect(send()).toBe(false);
});

it('the next deliberate press goes with no mark, and the stopped click never marks a later request', async () => {
  await findOverOldMark();
  expect(send()).toBe(true);
  expect(send()).toBe(true);
  later();
  expect(send()).toBe(false);
  expect(screen.queryByText(FINDING)).toBeNull();
  expect(getAskAreaRawState()).toMatchObject({ entry: null, finding: false, setAside: false });
  await settle();
  expect(activeArea().hasArea).toBe(false);
  expect(fetchSpy.mock.calls.every(([, init]) => init.signal!.aborted)).toBe(true);
});

it('Escape on the photo stops the find and the hold with it', async () => {
  await findOverOldMark();
  expect(send()).toBe(true);
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByText(FINDING)).toBeNull());
  // A press already on its way when the hold ended is not taken; the next one is.
  expect(send()).toBe(true);
  later();
  expect(send()).toBe(false);
});

it('a held press takes over from the request the click was answering: the mark lands and nothing is sent', async () => {
  localStorage.setItem('gimpshop.objectFinderAllowed.v1', '1');
  const completed = vi.fn();
  const stop = subscribeAskAreaPendingRequestComplete(completed);
  act(() => beginAskAreaPendingRequest({ key: 'r1', text: 'make the box red', prompt: 'Click the box', mode: 'brush' }));
  act(() => setAskAreaToolMode('point'));
  pointer('pointerdown', 20, 15);
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
  expect(send()).toBe(true);
  expect(getAskAreaRawState()).toMatchObject({ pendingRequest: null, finding: true });
  press('Cancel');
  await waitFor(() => expect(activeArea().featheredMask).toBe(quickMask));
  expect(completed).not.toHaveBeenCalled();
  stop();
});

it('sending past the open question stops the waiting click too', async () => {
  liveClick();
  await asked();
  expect(send()).toBe(true);
  later();
  expect(send()).toBe(false);
  await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
  await settle();
  expect(activeArea().hasArea).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('says Downloading only while bytes are on their way', () => {
  const said = (loaded: number) => {
    act(() => noteAskAreaSelectorProgress(said, { loaded, total: 100 }, vi.fn()));
    return document.querySelector('[data-ask-area-hint]')?.textContent;
  };
  try {
    // Files that were on this device all along, then a download with its last byte.
    expect(said(100)).toBeUndefined();
    expect(said(40)).toBe('Downloading the object finder · 40%');
    expect(said(100)).toBe('Getting the object finder ready…');
  } finally { act(() => endAskAreaSelectorDownload(said)); }
});

it('clicking on Ask numbered places never marks an object or asks for the download', async () => {
  const overlay = workspace.appendChild(document.createElement('div'));
  overlay.dataset.askNumbers = 'true';
  try {
    for (const type of ['pointerdown', 'pointerup']) fireEvent(overlay, new MouseEvent(type, { button: 0, clientX: 20, clientY: 15, bubbles: true }));
    await settle();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { overlay.remove(); }
});

// Last: the client remembers a computer that cannot run the model.
it('never asks on a computer that could not run the model', async () => {
  gpu.supported = false;
  point();
  await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask));
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('an object found late leaves the keyboard with the text being typed, and takes it to Ask when nobody is typing', async () => {
  gpu.supported = false;
  const edit = document.body.appendChild(document.createElement('div'));
  edit.dataset.inlineTextEditor = 'true';
  const typing = edit.appendChild(document.createElement('textarea'));
  // A double-click on text with Move: its first click asks Ask what is there, and the edit opens before the answer.
  liveClick();
  typing.focus();
  await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask));
  await settle();
  expect(document.activeElement).toBe(typing);

  edit.remove();
  act(() => clearAskMarkedArea(useEditorStore.getState().document));
  liveClick();
  await waitFor(() => expect(document.activeElement).toBe(composerRef.current));
});
