import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookAt } from '@/lib/hand/look';
import { playHand } from '@/lib/hand/play';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { HandCanvasPorts } from '@/ui/canvas/hand/handCanvasPorts';
import { offerHandCanvas } from '@/ui/canvas/hand/handCanvasPort';
import { createAskHand, type AskHandHost } from './askHandControl';

// Everything is the real thing but the service, the graphics card and the worker.
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async (original) => ({ ...await original<object>(), agentBrowserProviderTurnAvailable: () => true }));
vi.mock('@/ui/canvas/hand/handCanvasPorts', () => ({ handCanvasPorts: {
  look: (photo) => Promise.resolve(lookAt(photo)),
  find: () => Promise.resolve([]),
  play: async (photo, plan) => (await playHand(photo, plan, { fill: (pixels) => Promise.resolve(pixels) })).works,
} satisfies HandCanvasPorts }));

const SIZE = 64;
const line = (y: number) => ({ tool: 'paint', color: '#202020', size: 4, path: [[8, y], [56, y]] });
const strokes = (y: number) => ({ action: 'strokes', strokes: [line(y)], lines: [{ say: 'Drew a line', strokes: [1] }] });
/** The answers the service gives, in order; and what it was asked. */
let answers: (() => unknown)[] = [], asked: string[] = [];
const service = vi.fn((_url: unknown, init?: RequestInit) => {
  asked.push(String(init?.body));
  const answer = answers.shift()?.() ?? { action: 'good' };
  return Promise.resolve(new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: 'answer_by_hand', arguments: JSON.stringify(answer) }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
});

const kept = vi.fn(), now = () => useEditorStore.getState();
let turns = 0, unoffer = (): void => undefined;
const host: AskHandHost = {
  record: () => `turn-${++turns}`, settle: () => undefined, clearBox: () => undefined, say: () => undefined,
  deviceServes: () => false, placeMarked: () => false, draftOpen: () => false, openEngine: () => undefined, onKept: kept,
};

beforeEach(() => {
  answers = []; asked = []; turns = 0; service.mockClear(); kept.mockClear();
  vi.stubGlobal('window', { __handStandIn: service });
  vi.stubGlobal('ImageData', class {});
  vi.stubGlobal('OffscreenCanvas', class { getContext = () => ({ putImageData: () => undefined }); convertToBlob = () => Promise.resolve(new Blob(['x'], { type: 'image/jpeg' })); });
  vi.stubGlobal('FileReader', class { result = 'data:image/jpeg;base64,eA=='; onload: () => void = () => undefined; readAsDataURL() { this.onload(); } });
  now().setResourceBridge({ installLayerPixelsChecked: () => true, disposeLayer: () => undefined } as unknown as LayerResourceBridge);
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: SIZE, height: SIZE });
  now().setDocument(createDocument({ name: 'Photo', width: SIZE, height: SIZE, layers: [photo], activeLayerId: photo.id }));
  now().clearHistory();
  unoffer = offerHandCanvas(() => ({
    renderer: {
      readCompositeRegionPixelsSrgbAsync: (_of: unknown, { w, h }: { w: number; h: number }) => Promise.resolve({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(180) }),
      captureCompositeSampleAsync: () => Promise.reject(new Error('unused')), isContextLost: () => false,
    } as never,
    preview: (request) => (request.kind === 'show' ? { code: 'shown', leaseToken: 'lease' } : { code: 'cleared' }) as never,
    awaitDisplayed: () => Promise.resolve(true),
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
});
