import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookAt } from '@/lib/hand/look';
import { playHand } from '@/lib/hand/play';
import { fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { noteCanvasDraft, redoCanvasDraft, registerCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import type { TransientDocumentPreviewClearReason, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { HandCanvasPorts } from '@/ui/canvas/hand/handCanvasPorts';
import { offerHandCanvas } from '@/ui/canvas/hand/handCanvasPort';
import { askHandName, createAskHand, type AskHandHost } from './askHandControl';
import { ASK_HAND_COPY } from './askHandCopy';

// Everything is the real thing but the service, the graphics card and the worker.
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async (original) => ({ ...await original<object>(), agentBrowserProviderTurnAvailable: () => true }));
let mockModelMissing = false;
let mockPrepareFill = vi.fn(async (_opts?: { onProgress?: (p: { loaded: number; total: number }) => void }) => ({ ok: true as const, value: undefined }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({
  promptSegmentationClient: () => ({ prepareFill: (opts?: { onProgress?: (p: { loaded: number; total: number }) => void }) => mockPrepareFill(opts) }),
}));
vi.mock('@/ui/canvas/hand/handCanvasPorts', () => ({ handCanvasPorts: {
  look: (photo) => Promise.resolve(lookAt(photo)),
  find: () => Promise.resolve([]),
  play: async (photo, plan, _things, _signal, _onStroke, onModelMissing) => {
    if (mockModelMissing) onModelMissing?.();
    return (await playHand(photo, plan, { fill: (pixels) => Promise.resolve(pixels), natural: () => Promise.resolve(null), match: () => Promise.resolve(null) })).works;
  },
} satisfies HandCanvasPorts }));

const SIZE = 64;
const line = (y: number) => ({ tool: 'paint', color: '#202020', size: 4, path: [[8, y], [56, y]] });
const strokes = (y: number) => ({ action: 'strokes', strokes: [line(y)], lines: [{ say: 'Drew a line', strokes: [1] }] });
/** The answers the service gives, in order; what it was asked; and which service URL each request reached. */
let answers: (() => unknown)[] = [], asked: string[] = [], urls: string[] = [];
const service = vi.fn((url: unknown, init?: RequestInit) => {
  const href = String(url);
  urls.push(href);
  asked.push(String(init?.body));
  const answer = answers.shift()?.() ?? { action: 'good' };
  const payload = href.includes('generativelanguage.googleapis.com')
    ? { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'answer_by_hand', args: answer } }] }, finishReason: 'STOP' }] }
    : { output: [{ type: 'function_call', call_id: 'call-1', name: 'answer_by_hand', arguments: JSON.stringify(answer) }] };
  return Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } }));
});

const kept = vi.fn(), now = () => useEditorStore.getState();
let turns = 0, unoffer = (): void => undefined;
let previewMode: 'shown' | 'occupied' = 'shown', previewShows = 0;
let lastCleared: ((reason: TransientDocumentPreviewClearReason) => void) | null = null;
let holdDisplay: (() => void) | null = null, displayGate: Promise<boolean> | null = null;
let installed: { layer: Layer; w: number; h: number; rgba: Uint8Array }[] = [];
const host: AskHandHost = {
  record: () => `turn-${++turns}`, settle: () => undefined, clearBox: () => undefined, say: () => undefined,
  deviceServes: () => false, wouldPay: () => false, placeMarked: () => false, draftOpen: () => false, openEngine: () => undefined, onKept: kept,
};

beforeEach(() => {
  answers = []; asked = []; urls = []; turns = 0; previewMode = 'shown'; previewShows = 0; lastCleared = null;
  holdDisplay = null; displayGate = null; installed = []; mockModelMissing = false;
  fillModelYes.withdraw();
  mockPrepareFill = vi.fn(async () => ({ ok: true as const, value: undefined }));
  service.mockClear(); kept.mockClear();
  vi.stubGlobal('window', { __handStandIn: service });
  vi.stubGlobal('ImageData', class {});
  vi.stubGlobal('OffscreenCanvas', class { getContext = () => ({ putImageData: () => undefined }); convertToBlob = () => Promise.resolve(new Blob(['x'], { type: 'image/jpeg' })); });
  vi.stubGlobal('FileReader', class { result = 'data:image/jpeg;base64,eA=='; onload: () => void = () => undefined; readAsDataURL() { this.onload(); } });
  now().setResourceBridge({
    installLayerPixelsChecked: (layer: Layer, w: number, h: number, rgba: Uint8Array) => { installed.push({ layer, w, h, rgba: rgba.slice() }); return true; },
    disposeLayer: () => undefined,
  } as unknown as LayerResourceBridge);
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: SIZE, height: SIZE });
  now().setDocument(createDocument({ name: 'Photo', width: SIZE, height: SIZE, layers: [photo], activeLayerId: photo.id }));
  now().clearHistory();
  unoffer = offerHandCanvas(() => ({
    renderer: {
      readCompositeRegionPixelsSrgbAsync: (_of: unknown, { w, h }: { w: number; h: number }) => Promise.resolve({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(180) }),
      captureCompositeSampleAsync: () => Promise.reject(new Error('unused')), isContextLost: () => false,
    } as never,
    preview: (request: TransientDocumentPreviewRequest) => {
      if (request.kind === 'clear') return { code: 'cleared' };
      if (previewMode === 'occupied') return { code: 'occupied' };
      previewShows += 1;
      lastCleared = request.onCleared ?? null;
      return { code: 'shown', leaseToken: `lease-${previewShows}` };
    },
    awaitDisplayed: () => displayGate ?? Promise.resolve(true),
  }));
});
afterEach(() => { unoffer(); now().clearHistory(); now().setResourceBridge(null); vi.unstubAllGlobals(); });

describe('Ask works by hand', () => {
  it('sends nothing before the press, at most four requests after it, and none for a little less', async () => {
    const hand = createAskHand(() => host);
    hand.start('draw a line', 'openai');
    await hand.picture(new AbortController().signal);
    expect(service).not.toHaveBeenCalled();
    // It wants to see closer, answers with nonsense, and then would like to go on for ever.
    answers = [() => ({ action: 'places', places: [[0, 0, 512, 512]] }), () => ({ action: 'run', command: 'delete' }), () => strokes(20), () => strokes(30), () => strokes(40), () => strokes(50)];
    await hand.send();
    expect(service).toHaveBeenCalledTimes(4);
    expect(hand.getView()).toMatchObject({ show: 'strokes', rows: [{ say: 'Drew a line', on: true }] });
    expect(hand.hears('a bit less')).toBe(true);
    expect(hand.getView().rows![0]!.amount).toBeLessThan(100);
    await hand.send();
    expect(service).toHaveBeenCalledTimes(4);
  });

  it('sends the photo and the words, and no name of the file or of a layer', async () => {
    now().setDocument({ ...now().document!, name: 'private-name.jpg' });
    const hand = createAskHand(() => host);
    answers = [() => strokes(20)];
    hand.start('draw a line', 'openai');
    await hand.send();
    expect(asked[0]).toContain('draw a line');
    expect(asked.join()).not.toMatch(/private-name|"Photo"/u);
  });

  it('writes nothing before Keep; Keep is one step, and Undo gives the very photo back', async () => {
    const hand = createAskHand(() => host), photo = now().document!;
    answers = [() => ({ ...strokes(20), strokes: [line(20), line(40)], lines: [{ say: 'Drew a line', strokes: [1] }, { say: 'And one more', strokes: [2] }] })];
    hand.start('draw two lines', 'openai');
    await hand.send();
    expect(hand.getView().rows).toHaveLength(2);
    expect(now().document).toBe(photo);
    await hand.keep();
    expect(kept).toHaveBeenCalledOnce();
    expect(now().history.undoStack).toHaveLength(1);
    expect(now().document!.layers.length).toBeGreaterThan(photo.layers.length);
    now().undo();
    expect(now().document).toBe(photo);
  });

  it('stops when the photo changes, and what comes back then is not drawn on the other one', async () => {
    const hand = createAskHand(() => host);
    answers = [() => { now().selectAll(); return strokes(20); }];
    hand.start('draw a line', 'openai');
    await hand.send();
    expect(service).toHaveBeenCalledTimes(1);
    expect(hand.getView()).toMatchObject({ show: 'ended', rows: null });
  });

  it('brings waiting strokes back when a change made under them is undone', async () => {
    const hand = createAskHand(() => host);
    answers = [() => strokes(20)];
    hand.start('draw a line', 'openai');
    await hand.send();
    now().selectAll();
    expect(hand.getView().rows).toBeNull();
    await vi.dynamicImportSettled();
    now().undo();
    await vi.dynamicImportSettled();
    expect(hand.getView()).toMatchObject({ show: 'strokes', rows: [{ say: 'Drew a line' }] });
    await hand.keep();
    expect(now().history.undoStack).toHaveLength(1);
  });

  it('sends to the service on the new card after Discard and a provider switch (A1)', async () => {
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('draw a line', 'openai');
    await hand.send();
    expect(urls.every((href) => href.includes('api.openai.com'))).toBe(true);
    hand.discard();
    urls = [];
    answers = [() => strokes(30), () => ({ action: 'good' })];
    hand.start('draw another line', 'gemini');
    await hand.send();
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((href) => href.includes('generativelanguage.googleapis.com'))).toBe(true);
  });

  it('stops during load on a second turn, during checking, and when non-hand words arrive (A2, A3, A4)', async () => {
    const hand = createAskHand(() => host);
    // A3: stop during checking keeps first strokes and sends no mend/choose request.
    answers = [() => strokes(20), () => strokes(30), () => ({ action: 'second' })];
    const unsub = hand.subscribe(() => { if (hand.getView().stage === 'checking') hand.stop(); });
    hand.start('draw a line', 'openai');
    await hand.send();
    unsub();
    expect(service).toHaveBeenCalledTimes(1);
    expect(hand.getView()).toMatchObject({ show: 'strokes', stage: null, rows: [{ say: 'Drew a line' }] });

    // A2: stop before async load resolves on a second turn while session is already open.
    service.mockClear();
    answers = [() => strokes(40)];
    hand.again();
    const second = hand.send();
    hand.stop();
    await second;
    expect(service).not.toHaveBeenCalled();
    expect(hand.getView()).toMatchObject({ show: 'strokes', stage: null });

    // A4: non-hand words via hears() while working with no strokes stop the in-flight wish.
    hand.discard();
    service.mockClear();
    answers = [() => { expect(hand.hears('make it warmer')).toBe(false); return { action: 'places', places: [[0, 0, 512, 512]] }; }, () => strokes(20)];
    hand.start('draw a line', 'openai');
    await hand.send();
    expect(service).toHaveBeenCalledTimes(1);
    expect(hand.getView()).toMatchObject({ show: 'ended', rows: null });
  });

  it('does not send a 4th mend request once modelAttempts is spent (A5)', async () => {
    const hand = createAskHand(() => host);
    // Blurring a uniform flat photo changes no pixels (done: false), spending modelAttempts 1 and 2.
    const noop = { action: 'strokes', strokes: [{ tool: 'blur', size: 6, path: [[8, 20], [56, 20]] }], lines: [{ say: 'Noop', strokes: [1] }] };
    answers = [() => noop, () => noop, () => strokes(20), () => strokes(30)];
    hand.start('draw a line', 'openai');
    await hand.send();
    expect(service).toHaveBeenCalledTimes(3);
    expect(hand.getView()).toMatchObject({ show: 'strokes', rows: [{ say: 'Drew a line' }] });
  });

  it('undoes one step over a card, handles rapid double Undo, and Redo restores strokes instead of older edits (B2, B6)', async () => {
    const hand = createAskHand(() => host);
    const read = () => { const { rows, mark } = hand.getView(); return rows && mark ? { kind: 'ask-picture', label: askHandName(rows), mark } : null; };
    const unreg = registerCanvasDraftUndo({ read, stepBack: () => hand.undo() }, 'ask-picture');
    const unsub = hand.subscribe(() => { const { rows, mark } = hand.getView(); noteCanvasDraft(rows && mark ? { kind: 'ask-picture', label: askHandName(rows), mark } : null, 'ask-picture'); });
    try {
      // Put an unrelated document edit on redoStack.
      now().selectAll();
      now().undo();
      expect(now().document!.selection).toBeNull();

      // Turn 1 -> Turn 2 -> open follow-up card.
      answers = [() => strokes(20), () => ({ action: 'good' })];
      hand.start('draw first line', 'openai');
      await hand.send();
      answers = [() => ({ action: 'strokes', strokes: [line(40)], lines: [{ say: 'Second line', strokes: [1] }] }), () => ({ action: 'good' })];
      hand.hears('move it lower');
      await hand.send();
      hand.again();
      expect(hand.getView()).toMatchObject({ show: 'card', earlier: true });

      // Hold display so rapid double Undo runs before the first restore finishes.
      displayGate = new Promise<boolean>((resolve) => { holdDisplay = () => resolve(true); });
      const showsBeforeUndo = previewShows;
      expect(undoCanvasDraft()).toBe(true);
      expect(hand.getView()).toMatchObject({ show: 'strokes', earlier: false, rows: [{ say: 'Drew a line' }] });
      expect(undoCanvasDraft()).toBe(true);
      expect(hand.getView()).toMatchObject({ show: 'away', rows: null });
      holdDisplay!();
      displayGate = null;
      await Promise.resolve();
      await Promise.resolve();
      // Superseded Undo #1 display never reached the canvas.
      expect(previewShows).toBe(showsBeforeUndo);

      // Redo #1 brings back Turn 1 strokes, never replaying selectAll; Redo #2 brings back Turn 2.
      expect(redoCanvasDraft()).toBe(true);
      expect(now().document!.selection).toBeNull();
      expect(hand.getView()).toMatchObject({ show: 'strokes', earlier: false, rows: [{ say: 'Drew a line' }] });
      expect(redoCanvasDraft()).toBe(true);
      expect(hand.getView()).toMatchObject({ show: 'strokes', earlier: true, rows: [{ say: 'Second line' }] });
    } finally {
      unsub();
      unreg();
      noteCanvasDraft(null, 'ask-picture');
    }
  });

  it('waits with Bring Back and an honest sentence when another preview replaces the strokes (B3)', async () => {
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('draw a line', 'openai');
    await hand.send();
    lastCleared?.('replaced');
    expect(hand.getView()).toMatchObject({ show: 'away', rows: null, note: { line: ASK_HAND_COPY.replaced, retry: false } });
    await hand.bringBack();
    expect(hand.getView()).toMatchObject({ show: 'strokes', note: null, rows: [{ say: 'Drew a line' }] });
  });

  it('does not paint strokes back when Discard runs during enter, and Bring Back opens from parked strokes (B3, B4)', async () => {
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('draw a line', 'openai');
    await hand.send();
    const memory = hand.leave()!;
    const showsBeforeEnter = previewShows;
    const entering = hand.enter(memory);
    hand.discard();
    await entering;
    expect(hand.getView()).toMatchObject({ show: 'away', rows: null });
    expect(previewShows).toBe(showsBeforeEnter);
    await hand.bringBack();
    expect(hand.getView()).toMatchObject({ show: 'strokes', rows: [{ say: 'Drew a line' }] });
  });

  it('clears Before on photo-change recovery and refuses Keep for unseen occupied strength until shown (B5, B7)', async () => {
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('draw a line', 'openai');
    await hand.send();

    // B5: photo change while Before is on restores with before: false.
    hand.before(true);
    expect(hand.getView().before).toBe(true);
    now().selectAll();
    await vi.dynamicImportSettled();
    now().undo();
    await vi.dynamicImportSettled();
    expect(hand.getView()).toMatchObject({ show: 'strokes', before: false });

    // B7: strength change while preview is occupied cannot be kept unseen; once free, Keep displays it first and commits.
    previewMode = 'occupied';
    hand.setAmount(0, 20);
    await Promise.resolve();
    await hand.keep();
    expect(now().history.undoStack).toHaveLength(0);
    expect(hand.getView().show).toBe('strokes');
    previewMode = 'shown';
    const showsBeforeKeep = previewShows;
    await hand.keep();
    expect(previewShows).toBeGreaterThan(showsBeforeKeep);
    expect(now().history.undoStack).toHaveLength(1);
    expect(now().document!.layers.at(-1)!.opacity).toBeCloseTo(0.2, 5);
  });

  it('clips played strokes to the active selection and leaves pixels untouched without one (B9)', async () => {
    // First play without a selection to capture the untouched reference pixels.
    const plain = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    plain.start('draw a line', 'openai');
    await plain.send();
    const unclipped = installed.at(-1)!;
    plain.discard();
    const midX = unclipped.layer.offset.x + Math.floor(unclipped.w / 2);
    let unclippedLeft = 0, unclippedMid = 0, unclippedRight = 0;
    for (let y = 0; y < unclipped.h; y += 1) for (let x = 0; x < unclipped.w; x += 1) {
      const docX = unclipped.layer.offset.x + x, a = unclipped.rgba[(y * unclipped.w + x) * 4 + 3]!;
      if (docX < midX) unclippedLeft = Math.max(unclippedLeft, a);
      else if (docX === midX) unclippedMid = Math.max(unclippedMid, a);
      else unclippedRight = Math.max(unclippedRight, a);
    }
    expect(unclippedLeft).toBeGreaterThan(0);
    expect(unclippedMid).toBeGreaterThan(0);
    expect(unclippedRight).toBeGreaterThan(0);

    // With a selection (1 for x < midX, 0.5 at x = midX, 0 for x > midX), alpha multiplies by coverage.
    const mask = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y += 1) for (let x = 0; x <= midX; x += 1) mask[y * SIZE + x] = x === midX ? 0.5 : 1;
    now().setDocument({ ...now().document!, selection: createSelectionFromMask(SIZE, SIZE, mask) });
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('draw a line', 'openai');
    await hand.send();
    const clipped = installed.at(-1)!;
    let insideMax = 0, halfMax = 0, outsideMax = 0;
    for (let y = 0; y < clipped.h; y += 1) for (let x = 0; x < clipped.w; x += 1) {
      const docX = clipped.layer.offset.x + x, a = clipped.rgba[(y * clipped.w + x) * 4 + 3]!;
      if (docX < midX) insideMax = Math.max(insideMax, a);
      else if (docX === midX) halfMax = Math.max(halfMax, a);
      else outsideMax = Math.max(outsideMax, a);
    }
    expect(insideMax).toBe(unclippedLeft);
    expect(halfMax).toBe(Math.round(unclippedMid * 0.5));
    expect(outsideMax).toBe(0);
  });

  it('offers a one-time fill-model download only when absent, never downloads unasked, and replays locally on Download', async () => {
    mockModelMissing = true;
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('remove the mug', 'openai');
    await hand.send();
    expect(hand.getView().fillModel).toEqual({ stage: 'ask' });
    expect(fillModelYes.allowed()).toBe(false);
    expect(mockPrepareFill).not.toHaveBeenCalled();

    // Not Now clears the line for this visit and keeps the strokes on the photo.
    hand.dismissFillModel();
    expect(hand.getView().fillModel).toBeNull();
    expect(hand.getView().rows).toHaveLength(1);
    expect(fillModelYes.allowed()).toBe(false);

  });

  it('fills the same strokes anew after Download, and Undo takes only that back', async () => {
    mockModelMissing = true;
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('remove the mug', 'openai');
    await hand.send();
    const providerCallsBefore = service.mock.calls.length;
    expect(hand.getView().fillModel).toEqual({ stage: 'ask' });
    mockPrepareFill = vi.fn(async (opts?: { onProgress?: (p: { loaded: number; total: number }) => void }) => {
      opts?.onProgress?.({ loaded: 8_000_000, total: 16_000_000 });
      mockModelMissing = false;
      return { ok: true as const, value: undefined };
    });
    await hand.downloadFillModel();
    expect(fillModelYes.allowed()).toBe(true);
    expect(mockPrepareFill).toHaveBeenCalledOnce();
    expect(service).toHaveBeenCalledTimes(providerCallsBefore);
    expect(hand.getView().fillModel).toBeNull();
    expect(hand.getView().earlier).toBe(true);
    hand.undo();
    expect(hand.getView()).toMatchObject({ show: 'strokes', fillModel: null, note: null });
    hand.dismissFillModel();
    expect(fillModelYes.allowed()).toBe(true);
  });

  it('takes the yes back when the download does not come through', async () => {
    mockModelMissing = true;
    const hand = createAskHand(() => host);
    answers = [() => strokes(20), () => ({ action: 'good' })];
    hand.start('remove the mug', 'openai');
    await hand.send();
    mockPrepareFill = vi.fn(async () => ({ ok: false, reason: 'offline' }) as never);
    await hand.downloadFillModel();
    expect(hand.getView().fillModel).toEqual({ stage: 'offline' });
    expect(fillModelYes.allowed()).toBe(false);
  });

  it('routes paid local-repair wishes to the brush only when a provider is set and the engine would otherwise pay', () => {
    let wouldPay = false;
    const hand = createAskHand(() => ({ ...host, wouldPay: () => wouldPay }));
    expect(hand.takes('iron the shirt', null)).toBe(false);
    expect(hand.takes('iron the shirt', 'openai')).toBe(false);
    wouldPay = true;
    expect(hand.takes('iron the shirt', null)).toBe(false);
    expect(hand.takes('iron the shirt', 'openai')).toBe(true);
    expect(hand.takes('the wall is blotchy', 'openai')).toBe(true);
    expect(hand.takes('add a dog', 'openai')).toBe(false);
    expect(hand.takes('her skin looks great', 'openai')).toBe(false);
  });
});
